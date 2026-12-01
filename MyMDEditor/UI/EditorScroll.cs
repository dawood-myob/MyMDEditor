using System.Runtime.InteropServices;

namespace MyMDEditor.UI
{
    /// <summary>Scrolling helpers for the editor's <see cref="RichTextBox"/> that the framework does not offer.</summary>
    internal static class EditorScroll
    {
        private const int EM_LINESCROLL = 0x00B6;
        private const int EM_LINEFROMCHAR = 0x00C9;
        private const int EM_GETFIRSTVISIBLELINE = 0x00CE;

        /// <summary>
        /// Scrolls so the line containing <paramref name="charIndex"/> is the first visible line (as far as the document
        /// length allows). <see cref="TextBoxBase.ScrollToCaret"/> alone only brings a far-away line in at the bottom edge.
        /// </summary>
        public static void ScrollLineToTop(RichTextBox box, int charIndex)
        {
            if (!box.IsHandleCreated)
            {
                return;
            }

            var target = SendMessage(box.Handle, EM_LINEFROMCHAR, charIndex, 0);
            var first = SendMessage(box.Handle, EM_GETFIRSTVISIBLELINE, 0, 0);
            if (target != first)
            {
                SendMessage(box.Handle, EM_LINESCROLL, 0, target - first);
            }
        }

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern int SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);
    }
}
