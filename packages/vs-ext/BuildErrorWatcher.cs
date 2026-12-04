using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using EnvDTE;
using EnvDTE80;
using Microsoft.VisualStudio.Shell;

namespace CodeMentor.VS
{
    /// <summary>
    /// 仅在「编译完成出错」「运行调试异常中断」或「保存文件出错」时触发识别与新手讲解，不在敲字过程中打扰
    /// </summary>
    public sealed class BuildErrorWatcher : IDisposable
    {
        private readonly CodeMentorPackage _package;
        private readonly CoreBridgeService _bridge;
        private readonly DTE2 _dte;
        private readonly BuildEvents _buildEvents;
        private readonly DocumentEvents _documentEvents;
        private readonly DebuggerEvents _debuggerEvents;

        private bool _lastBuildHadErrors;
        private string _lastFailedLanguage = "c";
        private string _lastFailedFile = "solution";
        private readonly HashSet<string> _failedSavedFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        public BuildErrorWatcher(CodeMentorPackage package, CoreBridgeService bridge, DTE2 dte)
        {
            _package = package;
            _bridge = bridge;
            _dte = dte;

            ThreadHelper.ThrowIfNotOnUIThread();
            var events = _dte.Events;
            _buildEvents = events.BuildEvents;
            _documentEvents = events.DocumentEvents;
            _debuggerEvents = events.DebuggerEvents;

            _buildEvents.OnBuildDone += OnBuildDone;
            _documentEvents.DocumentSaved += OnDocumentSaved;
            _debuggerEvents.OnEnterBreakMode += OnEnterBreakMode;
        }

        private void OnBuildDone(vsBuildScope scope, vsBuildAction action)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (action == vsBuildAction.vsBuildActionClean) return;

            var firstError = FindFirstErrorItem(null);
            if (firstError != null)
            {
                _lastBuildHadErrors = true;
                _lastFailedLanguage = firstError.Language;
                _lastFailedFile = firstError.FilePath;
                _ = AnalyzeAndNotifyAsync(firstError, "compile", false);
            }
            else if (_lastBuildHadErrors)
            {
                _lastBuildHadErrors = false;
                _ = _bridge.ReportCleanCompileAsync(_lastFailedLanguage, _lastFailedFile);
            }
        }

        private void OnDocumentSaved(Document document)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            if (document == null || string.IsNullOrEmpty(document.FullName)) return;

            var lang = DetectLanguage(document.FullName);
            if (lang == null) return;

            var matchError = FindFirstErrorItem(document.FullName);
            if (matchError != null)
            {
                _failedSavedFiles.Add(document.FullName);
                _ = AnalyzeAndNotifyAsync(matchError, "diagnostic", false);
            }
            else if (_failedSavedFiles.Remove(document.FullName))
            {
                _ = _bridge.ReportCleanCompileAsync(lang, document.FullName);
            }
        }

        private void OnEnterBreakMode(dbgEventReason reason, ref dbgExecutionAction executionAction)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            // 仅在运行时抛出未处理/触发异常时自动捕获讲解（普通断点不打扰）
            if (reason != dbgEventReason.dbgEventReasonExceptionNotHandled &&
                reason != dbgEventReason.dbgEventReasonExceptionThrown)
            {
                return;
            }

            var activeFile = _dte.ActiveDocument?.FullName ?? "runtime";
            var lang = DetectLanguage(activeFile) ?? "c";
            int? line = null;
            try
            {
                var sel = _dte.ActiveDocument?.Selection as TextSelection;
                if (sel != null) line = sel.CurrentLine;
            }
            catch { }

            var item = new CapturedError
            {
                Language = lang,
                FilePath = activeFile,
                Line = line,
                Column = null,
                Message = reason == dbgEventReason.dbgEventReasonExceptionNotHandled
                    ? "程序运行时触发未处理异常（请结合当前中断行排查空指针、越界或非法内存访问）"
                    : "程序运行时抛出异常并中断",
                CodeContext = ReadCodeContext(activeFile, line),
            };
            _ = AnalyzeAndNotifyAsync(item, "runtime", false);
        }

        /// <summary>供菜单命令手动触发讲解当前错误列表或活动文件报错</summary>
        public async Task AnalyzeCurrentErrorManuallyAsync()
        {
            await ThreadHelper.JoinableTaskFactory.SwitchToMainThreadAsync();
            var activePath = _dte.ActiveDocument?.FullName;
            var err = FindFirstErrorItem(activePath) ?? FindFirstErrorItem(null);
            if (err == null)
            {
                await _package.ShowToolWindowAsync("explain");
                return;
            }
            await AnalyzeAndNotifyAsync(err, "manual", true);
        }

        private async Task AnalyzeAndNotifyAsync(CapturedError err, string source, bool forceRefresh)
        {
            var result = await _bridge.AnalyzeErrorAsync(
                err.Language,
                err.FilePath,
                err.Line,
                err.Column,
                err.Message,
                err.CodeContext,
                source,
                forceRefresh).ConfigureAwait(false);

            if (result != null)
            {
                await _package.ShowToolWindowAsync("explain").ConfigureAwait(false);
            }
        }

        private CapturedError FindFirstErrorItem(string filterFilePath)
        {
            ThreadHelper.ThrowIfNotOnUIThread();
            try
            {
                var errorItems = _dte.ToolWindows?.ErrorList?.ErrorItems;
                if (errorItems == null || errorItems.Count == 0) return null;

                for (var i = 1; i <= errorItems.Count; i++)
                {
                    var item = errorItems.Item(i);
                    if (item.ErrorLevel != vsBuildErrorLevel.vsBuildErrorLevelHigh)
                    {
                        continue;
                    }

                    var filePath = item.FileName ?? string.Empty;
                    if (!string.IsNullOrEmpty(filterFilePath) &&
                        !string.Equals(filePath, filterFilePath, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    var lang = DetectLanguage(filePath) ?? "c";
                    var line = item.Line > 0 ? (int?)item.Line : null;
                    var col = item.Column > 0 ? (int?)item.Column : null;
                    return new CapturedError
                    {
                        Language = lang,
                        FilePath = string.IsNullOrEmpty(filePath) ? "solution" : filePath,
                        Line = line,
                        Column = col,
                        Message = item.Description ?? "编译错误",
                        CodeContext = ReadCodeContext(filePath, line),
                    };
                }
            }
            catch
            {
                // ErrorList 瞬时不可用时静默跳过
            }
            return null;
        }

        private static string DetectLanguage(string filePath)
        {
            if (string.IsNullOrEmpty(filePath)) return null;
            var ext = Path.GetExtension(filePath).ToLowerInvariant();
            switch (ext)
            {
                case ".c":
                case ".cpp":
                case ".cc":
                case ".cxx":
                case ".h":
                case ".hpp":
                    return "c";
                case ".py":
                case ".pyw":
                    return "python";
                case ".java":
                    return "java";
                default:
                    return null;
            }
        }

        private static string ReadCodeContext(string filePath, int? line)
        {
            try
            {
                if (string.IsNullOrEmpty(filePath) || !File.Exists(filePath)) return string.Empty;
                var lines = File.ReadAllLines(filePath, Encoding.UTF8);
                var target = (line ?? 1) - 1;
                var start = Math.Max(0, target - 16);
                var end = Math.Min(lines.Length - 1, target + 16);
                var sb = new StringBuilder();
                for (var i = start; i <= end; i++)
                {
                    sb.Append(i + 1).Append(": ").AppendLine(lines[i]);
                }
                return sb.ToString();
            }
            catch
            {
                return string.Empty;
            }
        }

        public void Dispose()
        {
            ThreadHelper.JoinableTaskFactory.Run(async () =>
            {
                await ThreadHelper.JoinableTaskFactory.SwitchToMainThreadAsync();
                try
                {
                    if (_buildEvents != null) _buildEvents.OnBuildDone -= OnBuildDone;
                    if (_documentEvents != null) _documentEvents.DocumentSaved -= OnDocumentSaved;
                    if (_debuggerEvents != null) _debuggerEvents.OnEnterBreakMode -= OnEnterBreakMode;
                }
                catch { }
            });
        }

        private sealed class CapturedError
        {
            public string Language { get; set; }
            public string FilePath { get; set; }
            public int? Line { get; set; }
            public int? Column { get; set; }
            public string Message { get; set; }
            public string CodeContext { get; set; }
        }
    }
}
