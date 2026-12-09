import { Link } from 'react-router-dom';
import { useAuth } from '../app/auth';
import { homeFor } from '../app/nav';
import { BRAND } from '../brand';
import { m, Reveal, soft } from '../motion';
import { HeroGraphic, MemoryModel, StepsFlow, WorkspaceMock } from './graphics';
import {
  IconAi,
  IconArrowRight,
  IconBuildingOffice,
  IconCode,
  IconCompass,
  IconDiagram,
  IconDownload,
  IconFileText,
  IconFind,
  IconHistoryClock,
  IconLinkedIn,
  IconLock,
  IconPanels,
  IconRobot,
  IconShieldCheck,
  IconSupport,
  IconTick,
  IconUsersGroup,
} from './icons';
import { SiteLayout } from './SiteLayout';

const FEATURES = [
  { icon: IconUsersGroup, title: 'Real-time co-editing', text: 'Work in the same document at the same time with live cursors, presence and no overwritten changes.' },
  { icon: IconAi, title: 'AI co-author', text: 'Chat with OpenAI, Claude or Microsoft Copilot to draft, refine and summarise. Changes arrive as a diff and only land when you approve.' },
  { icon: IconDiagram, title: 'Diagrams inside your notes', text: 'Sketch flows, systems and ideas with Mermaid code blocks that render live in the preview, right beside the words.' },
  { icon: IconHistoryClock, title: 'Version history', text: 'Automatic snapshots, labelled versions, side-by-side differences and one-click restore. Nothing is ever lost.' },
  { icon: IconFind, title: 'Find anything fast', text: 'Full-text search across every document, plus an outline that jumps you to the exact heading.' },
  { icon: IconBuildingOffice, title: 'Many companies, one login', text: 'Every company is fully isolated. If you belong to more than one, link them and switch from a menu.' },
  { icon: IconDownload, title: 'Import and export', text: 'Bring in .md files, folders or ZIPs. Take out Markdown, HTML, PDF, Word or a ZIP of any folder.' },
  { icon: IconPanels, title: 'A workspace that adapts', text: 'Dock, float, minimise or maximise panels, pick a layout preset, switch to dark mode, or use the tabbed layout on a phone.' },
  { icon: IconFileText, title: 'Plain Markdown, always', text: 'Your knowledge is stored as readable .md files, mirrored to disk, so it never gets locked into a format.' },
] as const;

const USES = [
  { icon: IconSupport, title: 'Support and troubleshooting', text: 'Runbooks, known issues and fix steps that teams and AI assistants can trust.' },
  { icon: IconCode, title: 'Engineering and product', text: 'Architecture notes, decision records, specs and diagrams next to the reasoning.' },
  { icon: IconShieldCheck, title: 'Operations and compliance', text: 'Policies and procedures with an audit-friendly history of every change.' },
  { icon: IconCompass, title: 'Onboarding and leadership', text: 'Give every new joiner the same clear map of how the organisation works.' },
  { icon: IconRobot, title: 'AI agents', text: 'Plain, structured Markdown is the ideal context for agents that build, support and diagnose.' },
] as const;

const TRUST = [
  'Each company is isolated from every other',
  'Admin, Editor and Viewer roles',
  'Sign-in lockout and enforced password changes',
  'AI provider keys encrypted at rest',
  'You approve every AI change',
  'Full version history and easy restore',
] as const;

export default function LandingPage() {
  const { user } = useAuth();
  const workspaceLink = user ? homeFor(user) : null;
  return (
    <SiteLayout>
      <section className="cx-hero">
        <div className="site-container cx-hero__grid">
          <m.div className="cx-hero__copy" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={soft}>
            <p className="site-eyebrow">Organisational memory, written in Markdown</p>
            <h1>
              The living <span className="cx-gradient-text">memory</span> of your organisation.
            </h1>
            <p className="site-lead">
              {BRAND.name} is where people and AI co-create the knowledge your organisation runs on. Capture facts, sketch ideas
              as diagrams and keep every decision in one structured, searchable brain that humans and AI agents can both trust.
            </p>
            <div className="cx-hero__cta">
              {workspaceLink ? (
                <Link className="btn btn-primary btn-lg" to={workspaceLink}>
                  Open workspace <IconArrowRight size={18} />
                </Link>
              ) : (
                <>
                  <Link className="btn btn-primary btn-lg" to="/request-access">
                    Request access <IconArrowRight size={18} />
                  </Link>
                  <Link className="btn btn-lg" to="/login">Sign in</Link>
                </>
              )}
            </div>
            <ul className="cx-hero__proof" aria-label="Highlights">
              <li><IconTick size={16} /> Invitation-only workspaces</li>
              <li><IconTick size={16} /> Plain Markdown you own</li>
              <li><IconTick size={16} /> OpenAI, Claude and Microsoft Copilot</li>
            </ul>
          </m.div>
          <m.div className="cx-hero__art" initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ ...soft, delay: 0.12 }}>
            <HeroGraphic />
          </m.div>
        </div>
      </section>

      <section className="site-section site-section--tint" aria-labelledby="vision-title">
        <div className="site-container">
          <div className="site-sectionhead">
            <p className="site-eyebrow">Why it exists</p>
            <h2 id="vision-title">Knowledge is scattered. Your people and your AI deserve one brain.</h2>
            <p className="site-lead">
              Answers live in chats, slides, personal notes and people's heads. Every new teammate, support case and AI agent starts
              from scratch. {BRAND.name} gives your organisation a single, living memory that grows with every conversation.
            </p>
          </div>
          <div className="cx-trio">
            <Reveal as="article" className="cx-card">
              <h3>Remember</h3>
              <p>Facts, decisions and procedures are stored once, in a structure everyone understands.</p>
            </Reveal>
            <Reveal as="article" className="cx-card" delay={0.08}>
              <h3>Reason</h3>
              <p>Diagrams and written explanations sit together, so the why travels with the what.</p>
            </Reveal>
            <Reveal as="article" className="cx-card" delay={0.16}>
              <h3>Reuse</h3>
              <p>Humans and AI agents draw on the same trusted context to build, support and troubleshoot.</p>
            </Reveal>
          </div>
        </div>
      </section>

      <section id="how" className="site-section" aria-labelledby="how-title">
        <div className="site-container">
          <div className="site-sectionhead">
            <p className="site-eyebrow">How it works</p>
            <h2 id="how-title">From scattered notes to a shared brain in four steps</h2>
          </div>
          <StepsFlow />
          <div className="cx-model-wrap">
            <MemoryModel />
          </div>
        </div>
      </section>

      <section className="site-section site-section--tint" aria-labelledby="peek-title">
        <div className="site-container cx-peek">
          <div className="cx-peek__copy">
            <p className="site-eyebrow">The workspace</p>
            <h2 id="peek-title">Write, draw and review side by side</h2>
            <p className="site-lead">
              A calm, focused editor with a live preview, an outline, version history and an AI panel. Arrange it the way you think,
              or pick a ready-made layout.
            </p>
            <ul className="cx-checks">
              <li><IconTick size={16} /> Explorer, outline, editor, preview and history in one view</li>
              <li><IconTick size={16} /> A dashboard with recent work, activity and a mind map of your documents</li>
              <li><IconTick size={16} /> Light and dark themes, keyboard friendly and screen-reader aware</li>
              <li><IconTick size={16} /> A tabbed layout that works well on phones and tablets</li>
            </ul>
            <Link className="btn" to="/how-to-use">Take the quick tour <IconArrowRight size={16} /></Link>
          </div>
          <WorkspaceMock />
        </div>
      </section>

      <section id="features" className="site-section" aria-labelledby="features-title">
        <div className="site-container">
          <div className="site-sectionhead">
            <p className="site-eyebrow">Features</p>
            <h2 id="features-title">Everything a team needs to build a lasting memory</h2>
          </div>
          <div className="cx-grid">
            {FEATURES.map((f, i) => (
              <Reveal as="article" className="cx-feature" key={f.title} delay={(i % 3) * 0.07}>
                <span className="cx-feature__icon" aria-hidden="true"><f.icon size={22} /></span>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="site-section site-section--tint" aria-labelledby="uses-title">
        <div className="site-container">
          <div className="site-sectionhead">
            <p className="site-eyebrow">Who it's for</p>
            <h2 id="uses-title">Built for the way real teams work</h2>
          </div>
          <div className="cx-uses">
            {USES.map((u, i) => (
              <Reveal as="article" className="cx-use" key={u.title} delay={(i % 2) * 0.07}>
                <span className="cx-use__icon" aria-hidden="true"><u.icon size={22} /></span>
                <div>
                  <h3>{u.title}</h3>
                  <p>{u.text}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="site-section" aria-labelledby="trust-title">
        <div className="site-container cx-trust">
          <div>
            <p className="site-eyebrow">Trust and control</p>
            <h2 id="trust-title">Your knowledge stays yours</h2>
            <p className="site-lead">
              Privacy and safety are part of the design, not an afterthought. Read exactly what we store and why on the{' '}
              <Link to="/privacy">privacy page</Link>.
            </p>
          </div>
          <ul className="cx-trust__list">
            {TRUST.map((t) => (
              <li key={t}><IconLock size={18} /> {t}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="site-cta" aria-labelledby="cta-title">
        <div className="site-container site-cta__inner">
          <div>
            <h2 id="cta-title">Ready to build your organisation's memory?</h2>
            <p>{BRAND.name} is invitation-only. Send a short message on LinkedIn and you'll get a workspace for your team.</p>
          </div>
          <div className="site-cta__actions">
            {workspaceLink ? (
              <Link className="btn btn-lg site-cta__primary" to={workspaceLink}>Open workspace</Link>
            ) : (
              <>
                <Link className="btn btn-lg site-cta__primary" to="/request-access">
                  <IconLinkedIn size={18} /> Request access
                </Link>
                <Link className="btn btn-lg site-cta__ghost" to="/login">Sign in</Link>
              </>
            )}
          </div>
        </div>
      </section>
    </SiteLayout>
  );
}
