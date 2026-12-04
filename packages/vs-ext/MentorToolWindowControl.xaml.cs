using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using Microsoft.VisualStudio.PlatformUI;
using Microsoft.VisualStudio.Shell;
using Microsoft.Web.WebView2.Core;

namespace CodeMentor.VS
{
    public partial class MentorToolWindowControl : UserControl
    {
        private CoreBridgeService _bridge;
        private bool _webViewReady;
        private string _pendingTab = "graph";

        public MentorToolWindowControl()
        {
            InitializeComponent();
            Loaded += OnLoaded;
            Unloaded += OnUnloaded;
            VSColorTheme.ThemeChanged += OnVsThemeChanged;
        }

        private static string GetCurrentVsThemeMode()
        {
            try
            {
                var bg = VSColorTheme.GetThemedColor(EnvironmentColors.ToolWindowBackgroundColorKey);
                var luminance = 0.299 * bg.R + 0.587 * bg.G + 0.114 * bg.B;
                return luminance > 135 ? "light" : "dark";
            }
            catch
            {
                return "dark";
            }
        }

        private void OnVsThemeChanged(ThemeChangedEventArgs e)
        {
            _ = ThreadHelper.JoinableTaskFactory.RunAsync(async () =>
            {
                await ThreadHelper.JoinableTaskFactory.SwitchToMainThreadAsync();
                if (_webViewReady && Browser.CoreWebView2 != null)
                {
                    var mode = GetCurrentVsThemeMode();
                    await Browser.CoreWebView2.ExecuteScriptAsync($"window.__setMentorTheme && window.__setMentorTheme('{mode}');");
                }
            });
        }

        private void OnUnloaded(object sender, RoutedEventArgs e)
        {
            VSColorTheme.ThemeChanged -= OnVsThemeChanged;
        }

        public void AttachBridge(CoreBridgeService bridge)
        {
            _bridge = bridge;
        }

        public async Task NavigateToTabAsync(string tab)
        {
            _pendingTab = string.IsNullOrEmpty(tab) ? "graph" : tab;
            if (!IsLoaded) return;
            await EnsureAndNavigateAsync();
        }

        private void OnLoaded(object sender, RoutedEventArgs e)
        {
            _ = Microsoft.VisualStudio.Shell.ThreadHelper.JoinableTaskFactory.RunAsync(() => EnsureAndNavigateAsync());
        }

        private async Task EnsureAndNavigateAsync()
        {
            if (_bridge == null)
            {
                ShowFallback("CodeMentor 核心桥接服务尚未初始化，请稍后重试。");
                return;
            }

            ShowFallback("正在连接本地 CodeMentor 引擎...");
            var ok = await _bridge.EnsureStartedAsync();
            if (!ok)
            {
                ShowFallback($"未能连接到本地 CodeMentor 核心引擎（{_bridge.BaseUrl}）。\n请确认本机已安装 Node.js 24+，或点击下方按钮重试。");
                return;
            }

            try
            {
                if (!_webViewReady)
                {
                    var userDataDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "CodeMentor",
                        "VSWebView2");
                    Directory.CreateDirectory(userDataDir);
                    var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
                    await Browser.EnsureCoreWebView2Async(env);
                    _webViewReady = true;
                }

                FallbackPanel.Visibility = Visibility.Collapsed;
                Browser.Visibility = Visibility.Visible;
                var themeMode = GetCurrentVsThemeMode();
                var targetUrl = $"{_bridge.BaseUrl}/?tab={Uri.EscapeDataString(_pendingTab)}&theme={themeMode}";
                Browser.CoreWebView2.Navigate(targetUrl);
            }
            catch (Exception ex)
            {
                ShowFallback($"当前环境未能初始化内置 WebView2（{ex.Message}）。\n本地引擎已正常运行，点击下方「用浏览器打开看板」即可完整使用。");
            }
        }

        private void ShowFallback(string message)
        {
            FallbackMessage.Text = message;
            Browser.Visibility = Visibility.Collapsed;
            FallbackPanel.Visibility = Visibility.Visible;
        }

        private void OnRefreshClick(object sender, RoutedEventArgs e)
        {
            _ = Microsoft.VisualStudio.Shell.ThreadHelper.JoinableTaskFactory.RunAsync(() => EnsureAndNavigateAsync());
        }

        private void OnOpenExternalClick(object sender, RoutedEventArgs e)
        {
            if (_bridge == null) return;
            try
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = $"{_bridge.BaseUrl}/?tab={Uri.EscapeDataString(_pendingTab)}",
                    UseShellExecute = true,
                });
            }
            catch { }
        }
    }
}
