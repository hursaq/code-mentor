using System;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Shell;

namespace CodeMentor.VS
{
    [Guid("D17B603F-7C39-4E53-9F93-7B08A6C73102")]
    public sealed class MentorToolWindow : ToolWindowPane
    {
        private readonly MentorToolWindowControl _control;

        public MentorToolWindow() : base(null)
        {
            Caption = "CodeMentor 新手导师与知识图谱";
            _control = new MentorToolWindowControl();
            Content = _control;
        }

        public void AttachBridge(CoreBridgeService bridge)
        {
            _control.AttachBridge(bridge);
        }

        public Task NavigateToTabAsync(string tab)
        {
            return _control.NavigateToTabAsync(tab);
        }
    }
}
