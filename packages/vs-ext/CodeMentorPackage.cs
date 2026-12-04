using System;
using System.ComponentModel.Design;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using EnvDTE;
using EnvDTE80;
using Microsoft.VisualStudio.Shell;
using Microsoft.VisualStudio.Shell.Interop;

namespace CodeMentor.VS
{
    [PackageRegistration(UseManagedResourcesOnly = true, AllowsBackgroundLoading = true)]
    [InstalledProductRegistration("CodeMentor 新手导师", "面向编程新手的 AI 错题讲解、知识图谱与间隔重复复习扩展", "0.1.0")]
    [ProvideMenuResource("Menus.ctmenu", 1)]
    [ProvideToolWindow(typeof(MentorToolWindow), Style = VsDockStyle.Tabbed, DockedWidth = 420, Window = "3ae79031-e1bc-11d0-8f78-00a0c9110057")]
    [ProvideAutoLoad(UIContextGuids80.SolutionExists, PackageAutoLoadFlags.BackgroundLoad)]
    [Guid(PackageGuidString)]
    public sealed class CodeMentorPackage : AsyncPackage
    {
        public const string PackageGuidString = "8f2a91b4-4e53-4c1a-9e32-27a6c1d0b411";
        private static readonly Guid CommandSetGuid = new Guid("5a71d833-2e4c-4f92-88b7-69e4a03c1d72");

        private const int CmdOpenToolWindow = 0x0100;
        private const int CmdOpenGraph = 0x0101;
        private const int CmdExplainCurrent = 0x0102;
        private const int CmdOpenReview = 0x0103;
        private const int CmdOpenSettings = 0x0104;

        private CoreBridgeService _bridge;
        private BuildErrorWatcher _watcher;

        protected override async Task InitializeAsync(
            CancellationToken cancellationToken,
            IProgress<ServiceProgressData> progress)
        {
            var extDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            _bridge = new CoreBridgeService(extDir);

            await JoinableTaskFactory.SwitchToMainThreadAsync(cancellationToken);

            var commandService = await GetServiceAsync(typeof(IMenuCommandService)) as OleMenuCommandService;
            if (commandService != null)
            {
                RegisterCommand(commandService, CmdOpenToolWindow, () => _ = ShowToolWindowAsync("graph"));
                RegisterCommand(commandService, CmdOpenGraph, () => _ = ShowToolWindowAsync("graph"));
                RegisterCommand(commandService, CmdOpenReview, () => _ = ShowToolWindowAsync("review"));
                RegisterCommand(commandService, CmdOpenSettings, () => _ = ShowToolWindowAsync("settings"));
                RegisterCommand(commandService, CmdExplainCurrent, () =>
                {
                    if (_watcher != null)
                    {
                        _ = _watcher.AnalyzeCurrentErrorManuallyAsync();
                    }
                    else
                    {
                        _ = ShowToolWindowAsync("explain");
                    }
                });
            }

            var dte = await GetServiceAsync(typeof(DTE)) as DTE2;
            if (dte != null)
            {
                _watcher = new BuildErrorWatcher(this, _bridge, dte);
            }

            // 后台检测/预热本地核心引擎，不阻塞 Visual Studio 启动
            _ = _bridge.EnsureStartedAsync();
        }

        private static void RegisterCommand(OleMenuCommandService service, int cmdId, Action handler)
        {
            var id = new CommandID(CommandSetGuid, cmdId);
            service.AddCommand(new MenuCommand((s, e) => handler(), id));
        }

        public async Task ShowToolWindowAsync(string tab)
        {
            await JoinableTaskFactory.SwitchToMainThreadAsync(DisposalToken);
            var window = await ShowToolWindowAsync(typeof(MentorToolWindow), 0, true, DisposalToken) as MentorToolWindow;
            if (window != null)
            {
                window.AttachBridge(_bridge);
                await window.NavigateToTabAsync(tab);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _watcher?.Dispose();
                _bridge?.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
