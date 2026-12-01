using MyMDEditor.UI;

namespace MyMDEditor.Tests
{
    [TestClass]
    public sealed class OutlineNavigatorTests
    {
        private sealed class TestTree : TreeView
        {
            public void RaiseClick(TreeNode node, MouseButtons button) => OnNodeMouseClick(new TreeNodeMouseClickEventArgs(node, button, 1, 0, 0));

            public KeyEventArgs Press(Keys key)
            {
                var args = new KeyEventArgs(key);
                OnKeyDown(args);
                return args;
            }
        }

        private static (TestTree Tree, List<int> Visited, TreeNode First, TreeNode Second) Create()
        {
            var tree = new TestTree();
            var first = new TreeNode("Intro") { Tag = 0 };
            var second = new TreeNode("Usage") { Tag = 1 };
            tree.Nodes.Add(first);
            tree.Nodes.Add(second);
            var visited = new List<int>();
            _ = new OutlineNavigator(tree, visited.Add);
            return (tree, visited, first, second);
        }

        [TestMethod]
        public void LeftClick_Navigates()
        {
            var (tree, visited, _, second) = Create();

            tree.RaiseClick(second, MouseButtons.Left);

            CollectionAssert.AreEqual(new[] { 1 }, visited);
        }

        [STATestMethod]
        public void LeftClick_OnAlreadySelectedNode_StillNavigates()
        {
            var (tree, visited, first, _) = Create();
            _ = tree.Handle;
            tree.SelectedNode = first;
            visited.Clear();

            tree.RaiseClick(first, MouseButtons.Left);
            tree.RaiseClick(first, MouseButtons.Left);

            CollectionAssert.AreEqual(new[] { 0, 0 }, visited);
        }

        [STATestMethod]
        public void SelectingNodesInCode_DoesNotNavigate()
        {
            var (tree, visited, first, second) = Create();
            _ = tree.Handle;

            tree.SelectedNode = first;
            tree.SelectedNode = second;

            Assert.IsEmpty(visited);
        }

        [TestMethod]
        public void RightClick_DoesNotNavigate()
        {
            var (tree, visited, first, _) = Create();

            tree.RaiseClick(first, MouseButtons.Right);

            Assert.IsEmpty(visited);
        }

        [TestMethod]
        public void Enter_NavigatesToSelectedNodeAndIsHandled()
        {
            var (tree, visited, _, second) = Create();
            tree.SelectedNode = second;

            var args = tree.Press(Keys.Enter);

            CollectionAssert.AreEqual(new[] { 1 }, visited);
            Assert.IsTrue(args.Handled);
            Assert.IsTrue(args.SuppressKeyPress);
        }

        [TestMethod]
        public void ArrowKeys_DoNotNavigate()
        {
            var (tree, visited, first, _) = Create();
            tree.SelectedNode = first;

            tree.Press(Keys.Down);
            tree.Press(Keys.Up);

            Assert.IsEmpty(visited);
        }

        [TestMethod]
        public void Enter_WithNothingSelected_IsIgnored()
        {
            var (tree, visited, _, _) = Create();

            var args = tree.Press(Keys.Enter);

            Assert.IsEmpty(visited);
            Assert.IsFalse(args.Handled);
        }

        [TestMethod]
        public void Activate_IgnoresNodesWithoutIndex()
        {
            var tree = new TestTree();
            var visited = new List<int>();
            var navigator = new OutlineNavigator(tree, visited.Add);

            Assert.IsFalse(navigator.Activate(new TreeNode("plain")));
            Assert.IsFalse(navigator.Activate(null));
            Assert.IsEmpty(visited);
        }
    }

    [TestClass]
    public sealed class EditorScrollTests
    {
        private const int EM_GETFIRSTVISIBLELINE = 0x00CE;

        [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Auto)]
        private static extern int SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

        private static RichTextBox CreateBox(int lines)
        {
            var box = new RichTextBox { Multiline = true, WordWrap = false, Size = new Size(300, 120), Text = string.Join('\n', Enumerable.Range(0, lines).Select(i => $"line {i}")) };
            var form = new Form { ShowInTaskbar = false, Size = new Size(400, 300) };
            form.Controls.Add(box);
            _ = form.Handle;
            _ = box.Handle;
            return box;
        }

        [STATestMethod]
        public void ScrollLineToTop_MakesTheLineTheFirstVisibleOne()
        {
            using var box = CreateBox(300);
            var charIndex = box.GetFirstCharIndexFromLine(150);

            EditorScroll.ScrollLineToTop(box, charIndex);

            Assert.AreEqual(150, SendMessage(box.Handle, EM_GETFIRSTVISIBLELINE, 0, 0));
        }

        [STATestMethod]
        public void ScrollLineToTop_CanScrollBackUp()
        {
            using var box = CreateBox(300);
            EditorScroll.ScrollLineToTop(box, box.GetFirstCharIndexFromLine(200));

            EditorScroll.ScrollLineToTop(box, box.GetFirstCharIndexFromLine(10));

            Assert.AreEqual(10, SendMessage(box.Handle, EM_GETFIRSTVISIBLELINE, 0, 0));
        }

        [STATestMethod]
        public void ScrollLineToTop_WithoutHandle_DoesNothing()
        {
            using var box = new RichTextBox { Text = "a\nb\nc" };

            EditorScroll.ScrollLineToTop(box, 2);

            Assert.IsFalse(box.IsHandleCreated);
        }
    }
}
