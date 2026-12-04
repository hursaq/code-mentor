using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading.Tasks;

namespace CodeMentor.VS
{
    public sealed class AnalyzeResultSummary
    {
        public string PlainTranslation { get; set; }
        public string MistakeId { get; set; }
    }

    [DataContract]
    internal sealed class AnalyzeRequestDto
    {
        [DataMember(Name = "language")] public string Language { get; set; }
        [DataMember(Name = "filePath")] public string FilePath { get; set; }
        [DataMember(Name = "line", EmitDefaultValue = false)] public int? Line { get; set; }
        [DataMember(Name = "column", EmitDefaultValue = false)] public int? Column { get; set; }
        [DataMember(Name = "errorMessage")] public string ErrorMessage { get; set; }
        [DataMember(Name = "codeContext")] public string CodeContext { get; set; }
        [DataMember(Name = "source")] public string Source { get; set; }
        [DataMember(Name = "editor")] public string Editor { get; set; }
        [DataMember(Name = "forceRefresh")] public bool ForceRefresh { get; set; }
    }

    [DataContract]
    internal sealed class CleanCompileRequestDto
    {
        [DataMember(Name = "language")] public string Language { get; set; }
        [DataMember(Name = "filePath")] public string FilePath { get; set; }
        [DataMember(Name = "editor")] public string Editor { get; set; }
    }

    [DataContract]
    internal sealed class AnalyzeResponseDto
    {
        [DataMember(Name = "mistake")] public MistakeDto Mistake { get; set; }
    }

    [DataContract]
    internal sealed class MistakeDto
    {
        [DataMember(Name = "id")] public string Id { get; set; }
        [DataMember(Name = "explanation")] public ExplanationDto Explanation { get; set; }
    }

    [DataContract]
    internal sealed class ExplanationDto
    {
        [DataMember(Name = "plainTranslation")] public string PlainTranslation { get; set; }
    }

    /// <summary>
    /// 负责检测/拉起本地 CodeMentor Core 服务并与其 HTTP API 通信（与 VS Code / CLI 共享同一份学习记忆）
    /// </summary>
    public sealed class CoreBridgeService : IDisposable
    {
        public const int DefaultPort = 4789;
        private const string TokenHeader = "x-mentor-token";

        private readonly HttpClient _http = new HttpClient { Timeout = TimeSpan.FromSeconds(45) };
        private readonly string _extensionDir;
        private Process _coreProcess;
        private string _cachedToken;

        public CoreBridgeService(string extensionDir)
        {
            _extensionDir = extensionDir ?? AppDomain.CurrentDomain.BaseDirectory;
        }

        public string BaseUrl => $"http://127.0.0.1:{DefaultPort}";

        private static string SerializeJson<T>(T obj)
        {
            var ser = new DataContractJsonSerializer(typeof(T));
            using (var ms = new MemoryStream())
            {
                ser.WriteObject(ms, obj);
                return Encoding.UTF8.GetString(ms.ToArray());
            }
        }

        private static T DeserializeJson<T>(string json) where T : class
        {
            if (string.IsNullOrWhiteSpace(json)) return null;
            var ser = new DataContractJsonSerializer(typeof(T));
            using (var ms = new MemoryStream(Encoding.UTF8.GetBytes(json)))
            {
                return ser.ReadObject(ms) as T;
            }
        }

        public string GetAuthToken()
        {
            if (!string.IsNullOrEmpty(_cachedToken))
            {
                return _cachedToken;
            }

            var customHome = Environment.GetEnvironmentVariable("CODE_MENTOR_HOME");
            var homeDir = !string.IsNullOrWhiteSpace(customHome)
                ? customHome.Trim()
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".code-mentor");

            var tokenPath = Path.Combine(homeDir, "auth.token");
            if (File.Exists(tokenPath))
            {
                _cachedToken = File.ReadAllText(tokenPath, Encoding.UTF8).Trim();
            }
            return _cachedToken ?? string.Empty;
        }

        public async Task<bool> IsHealthyAsync()
        {
            try
            {
                using (var resp = await _http.GetAsync($"{BaseUrl}/api/health").ConfigureAwait(false))
                {
                    return resp.IsSuccessStatusCode;
                }
            }
            catch
            {
                return false;
            }
        }

        public async Task<bool> EnsureStartedAsync()
        {
            if (await IsHealthyAsync().ConfigureAwait(false))
            {
                return true;
            }

            var coreScript = Path.Combine(_extensionDir, "Resources", "core", "core-server.mjs");
            var webDir = Path.Combine(_extensionDir, "Resources", "web");
            if (!File.Exists(coreScript))
            {
                return false;
            }

            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = "node",
                    Arguments = $"\"{coreScript}\"",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WorkingDirectory = _extensionDir,
                };
                psi.EnvironmentVariables["CODE_MENTOR_HOST"] = "127.0.0.1";
                psi.EnvironmentVariables["CODE_MENTOR_PORT"] = DefaultPort.ToString();
                if (Directory.Exists(webDir))
                {
                    psi.EnvironmentVariables["CODE_MENTOR_WEB_DIR"] = webDir;
                }

                _coreProcess = Process.Start(psi);
            }
            catch
            {
                return false;
            }

            for (var i = 0; i < 25; i++)
            {
                await Task.Delay(200).ConfigureAwait(false);
                if (await IsHealthyAsync().ConfigureAwait(false))
                {
                    _cachedToken = null;
                    return true;
                }
            }
            return false;
        }

        public async Task<AnalyzeResultSummary> AnalyzeErrorAsync(
            string language,
            string filePath,
            int? line,
            int? column,
            string errorMessage,
            string codeContext,
            string source,
            bool forceRefresh = false)
        {
            if (!await EnsureStartedAsync().ConfigureAwait(false))
            {
                return null;
            }

            var token = GetAuthToken();
            var payload = new AnalyzeRequestDto
            {
                Language = string.IsNullOrEmpty(language) ? "c" : language,
                FilePath = string.IsNullOrEmpty(filePath) ? "untitled" : filePath,
                Line = line.HasValue && line.Value > 0 ? line : null,
                Column = column.HasValue && column.Value > 0 ? column : null,
                ErrorMessage = errorMessage ?? string.Empty,
                CodeContext = codeContext ?? string.Empty,
                Source = source ?? "compile",
                Editor = "vs",
                ForceRefresh = forceRefresh,
            };

            using (var req = new HttpRequestMessage(HttpMethod.Post, $"{BaseUrl}/api/errors/analyze"))
            {
                if (!string.IsNullOrEmpty(token))
                {
                    req.Headers.Add(TokenHeader, token);
                }
                req.Content = new StringContent(SerializeJson(payload), Encoding.UTF8, "application/json");

                using (var resp = await _http.SendAsync(req).ConfigureAwait(false))
                {
                    if (!resp.IsSuccessStatusCode)
                    {
                        return null;
                    }
                    var body = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
                    var dto = DeserializeJson<AnalyzeResponseDto>(body);
                    if (dto?.Mistake != null)
                    {
                        return new AnalyzeResultSummary
                        {
                            MistakeId = dto.Mistake.Id,
                            PlainTranslation = dto.Mistake.Explanation?.PlainTranslation,
                        };
                    }
                }
            }
            return null;
        }

        public async Task ReportCleanCompileAsync(string language, string filePath)
        {
            var token = GetAuthToken();
            if (string.IsNullOrEmpty(token)) return;

            try
            {
                var payload = new CleanCompileRequestDto
                {
                    Language = string.IsNullOrEmpty(language) ? "c" : language,
                    FilePath = string.IsNullOrEmpty(filePath) ? "solution" : filePath,
                    Editor = "vs",
                };
                using (var req = new HttpRequestMessage(HttpMethod.Post, $"{BaseUrl}/api/errors/clean-compile"))
                {
                    req.Headers.Add(TokenHeader, token);
                    req.Content = new StringContent(SerializeJson(payload), Encoding.UTF8, "application/json");
                    using (await _http.SendAsync(req).ConfigureAwait(false)) { }
                }
            }
            catch
            {
                // 忽略瞬时网络错误
            }
        }

        public void Dispose()
        {
            try
            {
                if (_coreProcess != null && !_coreProcess.HasExited)
                {
                    _coreProcess.Kill();
                }
            }
            catch
            {
                // ignore
            }
            _coreProcess?.Dispose();
            _http.Dispose();
        }
    }
}
