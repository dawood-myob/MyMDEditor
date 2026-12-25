import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BRAND } from '../brand';
import { ApiReference } from './ApiReference';
import { IconArrowRight } from './icons';
import { DocLayout, Section, type TocItem } from './ContentPages';
import { PageHero, SiteLayout } from './SiteLayout';

const TOC: TocItem[] = [
  { id: 'start', label: 'Getting started' },
  { id: 'dashboard', label: 'Your dashboard' },
  { id: 'workspace', label: 'The workspace' },
  { id: 'writing', label: 'Writing in Markdown' },
  { id: 'files', label: 'Images, files and embeds' },
  { id: 'diagrams', label: 'Drawing ideas with diagrams' },
  { id: 'collab', label: 'Working together' },
  { id: 'ai', label: 'The AI assistant' },
  { id: 'versions', label: 'Versions, import and export' },
  { id: 'roles', label: 'Roles and administration' },
  { id: 'api', label: 'API and MCP for agents and integrations' },
  { id: 'companies', label: 'More than one company' },
  { id: 'structure', label: 'Structuring your memory' },
  { id: 'shortcuts', label: 'Keyboard shortcuts' },
  { id: 'faq', label: 'Questions' },
];

const SHORTCUTS: Array<[string, string]> = [
  ['Ctrl+K', 'Search documents (inside the editor: insert a link)'],
  ['Ctrl+B / Ctrl+I', 'Bold / italic'],
  ['Ctrl+F / Ctrl+H', 'Find / replace'],
  ['Ctrl+Shift+A', 'Show or hide the AI assistant'],
  ['Ctrl+Alt+1…3', 'Heading 1 to 3'],
  ['Double-click a tab', 'Maximise or restore a panel'],
];

const DIAGRAM = '```mermaid\nflowchart LR\n  Idea --> Draft --> Review --> Published\n```';

const FILES = '![screenshot](/api/attachments/…)\n[price-list.xlsx](/api/attachments/…)\n\n@[video](/api/attachments/…)\n\n@[embed](https://www.youtube.com/watch?v=…)';

const FAQ: Array<[string, ReactNode]> = [
  ['Do I have to sign in every time?', 'No. This browser remembers you for 7 days after your last visit, also when you close it, and asks again after 30 days at the latest. On a shared computer, sign out when you are done.'],
  ['Can I put it on the home screen of my phone?', `Yes. On an iPhone, open ${BRAND.name} in Safari, tap Share and then Add to Home Screen. On Android, open the Chrome menu and choose Add to Home screen. If you see an old icon or only a letter, remove it and add it again. You may have to sign in once after opening it from there.`],
  ['I forgot my password.', 'Ask your company administrator to reset it. You will be given a temporary password and asked to choose a new one when you sign in.'],
  ['Why can I read a document but not edit it?', 'Your role is Viewer. Ask an administrator if you need Editor access.'],
  ['Two people edited the same paragraph. What happens?', 'Edits are merged automatically as you type, and everyone sees them live. If something goes wrong, restore an earlier version from the history.'],
  ['Can the AI change my document without asking?', 'No. It proposes a change as a before/after difference. Nothing is applied until you press Apply, and Undo restores the previous text.'],
  ['The AI panel says it is not configured.', 'A company administrator needs to add a provider key under Admin, AI settings, and test the connection.'],
  ['Do diagrams appear in exported files?', 'Diagrams are stored as text inside the Markdown, so MD and ZIP exports keep the source. They are drawn in the preview. HTML, PDF and Word exports show the diagram source as a code block.'],
  ['Where is my data?', <>Read the <Link to="/privacy">privacy page</Link> for what is stored and how it is protected.</>],
];

export default function HowToUsePage() {
  return (
    <SiteLayout title="How to use" description={`A friendly guide to ${BRAND.name}: sign in, write, draw, collaborate and use AI.`}>
      <PageHero
        eyebrow="How to use"
        title={`A quick tour of ${BRAND.name}`}
        lead="Everything you need to start capturing and sharing knowledge in a few minutes."
      />
      <DocLayout toc={TOC}>
        <Section id="start" title="Getting started">
          <ol>
            <li><strong>Request access</strong> using the <Link to="/request-access">request page</Link>. You will receive a company name, username and temporary password.</li>
            <li><strong>Sign in</strong> on the <Link to="/login">sign-in page</Link> and choose your own password when asked.</li>
            <li><strong>Create a folder and a document</strong> from the Explorer, then start typing.</li>
          </ol>
        </Section>

        <Section id="dashboard" title="Your dashboard">
          <p>When you sign in, and whenever no document is open, you land on the dashboard. Press the Dashboard tab in the header (the Home tab on a phone) to come back to it at any time. To browse your files without opening a document, use the Explorer tab next to it, the Browse files button on the dashboard, or click the centre of the knowledge map. Alt+1 and Alt+2 switch between the two.</p>
          <ul>
            <li><strong>Continue where you left off</strong> reopens the last document you worked on.</li>
            <li><strong>Recent work</strong> shows what changed lately in your company, who changed it and a short excerpt.</li>
            <li><strong>Knowledge map</strong> draws your folders and documents as a mind map. Click a folder to open or close it, click a document to open it, drag to pan and hold Ctrl (or Cmd) while scrolling to zoom. Dashed lines show notes that link to each other, and a glow marks documents edited in the last week.</li>
            <li><strong>Activity</strong> and <strong>Latest changes</strong> show how much is being written and by whom.</li>
            <li><strong>What you know about</strong> lists recurring topics. Click one to search for it.</li>
            <li><strong>Knowledge health</strong> points out empty documents, notes nothing links to and pages not touched for 90 days.</li>
          </ul>
          <p>Link notes together with <code>[text](other.md)</code> or <code>[[Note name]]</code> and the map grows connections as you write.</p>
        </Section>

        <Section id="workspace" title="The workspace">
          <p>The workspace is made of panels you can arrange to suit you.</p>
          <ul>
            <li><strong>Explorer</strong> holds folders and documents. Right-click, or press Shift+F10, for actions such as rename and delete.</li>
            <li><strong>Editor</strong> is where you write. Open several documents as tabs.</li>
            <li><strong>Preview</strong> shows the formatted result and scrolls together with the editor.</li>
            <li><strong>Outline</strong> lists the headings. Click one to jump straight to it.</li>
            <li><strong>AI assistant</strong> is your writing partner (see below).</li>
          </ul>
          <p>Drag a tab to rearrange panels, double-click a tab to maximise it, and use the theme button in the header to switch between light and dark. Your layout is remembered.</p>
        </Section>

        <Section id="writing" title="Writing in Markdown">
          <p>Use the toolbar or type Markdown directly. A few essentials:</p>
          <pre tabIndex={0}><code>{'# Heading\n**bold**  *italic*  `code`\n- list item\n- [ ] task\n[link text](https://example.com)\n| Name | Role |\n| ---- | ---- |'}</code></pre>
          <p>Link to another document with Ctrl+K, and find text with Ctrl+F.</p>
        </Section>

        <Section id="files" title="Images, files and embeds">
          <p>You need Editor access to add files. Each one is stored with your company and shown in the preview.</p>
          <ul>
            <li><strong>Paste a screenshot:</strong> copy a picture and press Ctrl+V in the editor, or use <strong>Paste image from clipboard</strong> in the toolbar. If the clipboard also holds text, for example after copying cells from a spreadsheet, the text is pasted instead.</li>
            <li><strong>Drag and drop:</strong> drop one or more files on the editor.</li>
            <li><strong>Insert image from file</strong> and <strong>Attach file</strong> in the toolbar open a file picker.</li>
            <li><strong>Pictures</strong> are PNG, JPEG, GIF, WebP or AVIF. <strong>Audio and video</strong> files get a player. Every other type becomes a download link.</li>
            <li><strong>Size:</strong> up to 25 MB per file, unless your administrator changed it. Administrators see and delete stored files under Admin → Files.</li>
            <li><strong>Embed a web page or video</strong> in the toolbar takes a link, or the <code>&lt;iframe&gt;</code> code a site gives you. YouTube, Vimeo and Loom share links work as they are. Only https sites on your server’s list are shown; an administrator of the server can add more.</li>
          </ul>
          <p>This is what the editor writes for you. Players and embeds go on a line of their own:</p>
          <pre tabIndex={0}><code>{FILES}</code></pre>
          <p>HTML, PDF and Word exports include the pictures. A ZIP export contains only the Markdown files.</p>
        </Section>

        <Section id="diagrams" title="Drawing ideas with diagrams">
          <p>
            Turn ideas into pictures with a <code>mermaid</code> code block. The diagram is drawn in the preview and stays as editable text
            in your document, so it is versioned and searchable like the rest of it.
          </p>
          <pre tabIndex={0}><code>{DIAGRAM}</code></pre>
          <p>Flowcharts, sequence diagrams, mind maps, timelines and more are supported. You can also ask the AI assistant to draw one for you.</p>
        </Section>

        <Section id="collab" title="Working together">
          <p>
            When colleagues open the same document you see their coloured cursors and edits as they happen. Changes are saved automatically.
            Avatars in the header show who is online.
          </p>
        </Section>

        <Section id="ai" title="The AI assistant">
          <p>Open it with Ctrl+Shift+A. Ask it to draft, restructure or explain, or pick a quick action by typing <kbd>/</kbd> at the start of a message:</p>
          <p>Improve writing, Fix grammar, Make shorter, Expand, Simplify, Professional or Friendly tone, Summarise, Generate outline, Translate, Continue writing and Turn into table.</p>
          <ul>
            <li>Select text first to work on just that part, or leave nothing selected to work on the whole document.</li>
            <li>Suggestions arrive as a difference. Press <strong>Apply</strong> to accept, or ignore it. <strong>Undo</strong> restores the text and a version is saved before every AI edit.</li>
            <li>Your administrator chooses the provider (OpenAI, Claude or Microsoft Copilot).</li>
          </ul>
        </Section>

        <Section id="versions" title="Versions, import and export">
          <ul>
            <li><strong>Versions:</strong> open the history to compare and restore earlier copies.</li>
            <li><strong>Import:</strong> bring in existing <code>.md</code> files.</li>
            <li><strong>Export:</strong> Markdown, HTML, PDF, Word (DOCX) or a ZIP of a whole folder.</li>
          </ul>
        </Section>

        <Section id="roles" title="Roles and administration">
          <ul>
            <li><strong>Viewer</strong> reads documents.</li>
            <li><strong>Editor</strong> reads and writes documents.</li>
            <li><strong>Admin</strong> also manages users, resets passwords and configures AI under the Admin menu, including a Test connection button.</li>
          </ul>
        </Section>

        <Section id="api" title="API and MCP for agents and integrations">
          <p>
            Administrators can create an <strong>API client</strong> under Admin, API access. It gives a script, an integration or an AI agent its own
            Client ID and secret, with read, write or full access to your company’s documents and nothing else. Agents can also connect through the built-in
            MCP server. This is the full reference; for safe writing, errors and agent configuration see the <Link to="/developers">developer guide</Link>.
          </p>
          <ApiReference />
        </Section>

        <Section id="companies" title="More than one company">
          <p>If you belong to several companies, sign in to each one and switch from the account menu without signing in again.</p>
        </Section>

        <Section id="structure" title="Structuring your memory">
          <ul>
            <li>Use one folder per area: products, processes, customers, decisions, troubleshooting.</li>
            <li>Give each document one clear purpose and a descriptive title.</li>
            <li>Start with a short summary so people and AI can tell at a glance what it covers.</li>
            <li>Record the why behind decisions, not just the outcome.</li>
            <li>Link related documents to each other and keep them up to date.</li>
          </ul>
        </Section>

        <Section id="shortcuts" title="Keyboard shortcuts">
          <p>On a Mac use Cmd instead of Ctrl. The full list is in the workspace under the keyboard icon.</p>
          <div className="site-scroll" role="region" tabIndex={0} aria-label="Keyboard shortcuts table">
            <table>
              <thead><tr><th scope="col">Shortcut</th><th scope="col">Action</th></tr></thead>
              <tbody>
                {SHORTCUTS.map(([k, v]) => (
                  <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="faq" title="Questions">
          <div className="site-faq">
            {FAQ.map(([q, a]) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
          <p className="site-prose__next"><Link to="/request-access">Request access <IconArrowRight size={14} /></Link></p>
        </Section>
      </DocLayout>
    </SiteLayout>
  );
}
