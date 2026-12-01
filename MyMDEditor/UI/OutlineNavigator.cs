namespace MyMDEditor.UI
{
    /// <summary>
    /// Navigates from the outline tree to the document on deliberate user actions only: a left click (also on the node
    /// that is already selected, which <see cref="TreeView.AfterSelect"/> never reports) or Enter. Selecting nodes in code,
    /// as done to follow the caret, never navigates, so the caret is not pulled back to a heading.
    /// </summary>
    internal sealed class OutlineNavigator
    {
        private readonly Action<int> _navigate;
        private readonly TreeView _tree;

        public OutlineNavigator(TreeView tree, Action<int> navigate)
        {
            _tree = tree;
            _navigate = navigate;
            tree.NodeMouseClick += OnNodeMouseClick;
            tree.KeyDown += OnKeyDown;
        }

        /// <summary>Invokes the navigation callback with the outline index stored in the node's tag.</summary>
        public bool Activate(TreeNode? node)
        {
            if (node?.Tag is not int index)
            {
                return false;
            }

            _navigate(index);
            return true;
        }

        private void OnNodeMouseClick(object? sender, TreeNodeMouseClickEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                Activate(e.Node);
            }
        }

        private void OnKeyDown(object? sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Enter && !e.Alt && !e.Control && Activate(_tree.SelectedNode))
            {
                e.Handled = true;
                e.SuppressKeyPress = true;
            }
        }
    }
}
