import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BRAND } from '../brand';
import { Reveal } from '../motion';
import { IconArrowRight, IconExternal, IconLinkedIn } from './icons';
import { PageHero, SiteLayout } from './SiteLayout';

export interface TocItem { id: string; label: string }

/** Two-column layout: a sticky table of contents and a readable column of prose. */
export function DocLayout({ toc, children }: { toc: TocItem[]; children: ReactNode }) {
  return (
    <section className="site-section site-section--flush">
      <div className="site-container site-doc">
        <nav className="site-toc" aria-label="On this page">
          <p>On this page</p>
          <ol>
            {toc.map((t) => (
              <li key={t.id}><a href={`#${t.id}`} onClick={(e) => jumpTo(e, t.id)}>{t.label}</a></li>
            ))}
          </ol>
        </nav>
        <div className="site-prose">{children}</div>
      </div>
    </section>
  );
}

function jumpTo(e: React.MouseEvent<HTMLAnchorElement>, id: string) {
  const el = document.getElementById(id);
  if (!el) {
    return;
  }

  e.preventDefault();
  el.scrollIntoView({ block: 'start' });
  history.replaceState(null, '', `#${id}`);
}

export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="site-prose__section" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>{title}</h2>
      {children}
    </section>
  );
}

const CONTACT = (
  <a href={BRAND.linkedIn} target="_blank" rel="noopener noreferrer">
    {BRAND.owner} on LinkedIn <IconExternal size={13} />
  </a>
);

/* ------------------------------------------------------------------------------------------------ Privacy */

const PRIVACY_TOC: TocItem[] = [
  { id: 'who', label: 'Who we are' },
  { id: 'collect', label: 'What we collect' },
  { id: 'ai', label: 'AI features and your content' },
  { id: 'storage', label: 'Cookies and browser storage' },
  { id: 'use', label: 'How we use information' },
  { id: 'sharing', label: 'Who sees your information' },
  { id: 'security', label: 'How we protect it' },
  { id: 'retention', label: 'Retention and deletion' },
  { id: 'rights', label: 'Your choices and rights' },
  { id: 'contact', label: 'Contact and changes' },
];

export function PrivacyPage() {
  return (
    <SiteLayout title="Privacy" description={`How ${BRAND.name} handles your information: what we collect, why, and the choices you have.`}>
      <PageHero
        eyebrow="Privacy"
        title="Your knowledge and your data stay in your control"
        lead={`This page explains in plain language what ${BRAND.name} stores, why, and what you can do about it. Last updated ${BRAND.updated}.`}
      />
      <DocLayout toc={PRIVACY_TOC}>
        <Section id="who" title="Who we are">
          <p>
            {BRAND.name} is a collaborative Markdown workspace operated by {BRAND.owner}. Each company that uses it has its own private
            workspace. If you use a workspace run by your employer or another organisation, that organisation decides who gets an
            account and what is written in it.
          </p>
        </Section>

        <Section id="collect" title="What we collect">
          <ul>
            <li><strong>Account details.</strong> Company name, your username, display name and role. Passwords are never stored: only a salted one-way scrypt hash is kept.</li>
            <li><strong>Your content.</strong> Folders, documents and their version history. Content is stored in the database and mirrored as plain <code>.md</code> files on the server.</li>
            <li><strong>Sessions and security data.</strong> A hashed session token, session expiry, and counters used to lock an account after repeated failed sign-ins.</li>
            <li><strong>Operational logs.</strong> Standard server logs (for example request times and errors) used to keep the service running and to investigate problems.</li>
            <li><strong>AI usage records.</strong> If AI is enabled for your company: who used it, which provider and model, when, whether it succeeded, and the length of the request and response in characters. These records do not contain the text of your messages.</li>
          </ul>
          <p>We do not use advertising or analytics trackers, and we do not load third-party scripts, fonts or tracking pixels.</p>
        </Section>

        <Section id="ai" title="AI features and your content">
          <p>
            AI is optional and is configured by your company administrator with your company's own API key for OpenAI, Anthropic
            (Claude) or Microsoft Azure OpenAI (Copilot).
          </p>
          <ul>
            <li>Nothing is sent to an AI provider unless a signed-in person sends a message in the AI panel.</li>
            <li>When you do, your message, and the document text or selection you choose to include, is sent to your company's chosen provider so it can respond. The provider's own terms and privacy policy apply to that processing.</li>
            <li>The conversation itself is kept in your own browser, not on our server, and you can clear it at any time.</li>
            <li>API keys are encrypted at rest with AES-256-GCM and are never shown again after they are saved.</li>
            <li>AI never edits a document on its own. Proposed changes are shown as a difference and only applied when you choose to.</li>
          </ul>
        </Section>

        <Section id="storage" title="Cookies and browser storage">
          <p>One cookie is used, and it is strictly necessary: the session cookie that keeps you signed in. It is HttpOnly (scripts cannot read it), SameSite=Strict, and marked Secure when the site is served over HTTPS. By default it is kept for 7 days after your last visit and for 30 days after you sign in at most, also when you close the browser; signing out ends it at once.</p>
          <p>Your browser's local storage keeps a few preferences on your device only:</p>
          <ul>
            <li>your theme (light or dark);</li>
            <li>the company you last used and companies you have used on this device, to pre-fill the sign-in form;</li>
            <li>your panel layout and editor preferences;</li>
            <li>your AI conversations and chosen AI provider.</li>
          </ul>
          <p>Clearing your browser data removes all of this. Signing in again simply starts from defaults.</p>
        </Section>

        <Section id="use" title="How we use information">
          <p>
            Only to provide and secure the service: signing you in, showing and saving your documents, enabling collaboration,
            enforcing roles, applying rate limits and lockouts, and diagnosing faults. We do not sell personal information and we do
            not use your content to train AI models.
          </p>
        </Section>

        <Section id="sharing" title="Who sees your information">
          <ul>
            <li><strong>People in your company.</strong> Documents are visible to members of your company according to their role (Admin, Editor or Viewer). Company administrators manage users and can see AI usage counts for their company.</li>
            <li><strong>Platform administration.</strong> The platform administrator manages companies and accounts. Workspaces are isolated from each other.</li>
            <li><strong>Your AI provider.</strong> Only as described above, and only when AI is used.</li>
            <li><strong>Hosting and infrastructure.</strong> The service runs on infrastructure operated for {BRAND.name}. Where the law requires it, information may be disclosed to authorities.</li>
          </ul>
        </Section>

        <Section id="security" title="How we protect it">
          <ul>
            <li>Passwords hashed with scrypt; sign-in lockout after repeated failures and rate limiting.</li>
            <li>Company data is isolated: every request is checked against the company in your session.</li>
            <li>Content is rendered with raw HTML disabled and sanitised before it is shown, and a strict content security policy is applied.</li>
            <li>AI provider keys encrypted at rest. We recommend serving the site over HTTPS (TLS) at all times.</li>
            <li>Version history and backups so that mistakes can be undone.</li>
          </ul>
          <p>No system is perfectly secure. If you believe your account has been compromised, change your password and tell your administrator straight away.</p>
        </Section>

        <Section id="retention" title="Retention and deletion">
          <ul>
            <li>Documents and their versions are kept until you or an administrator delete them.</li>
            <li>AI usage records are deleted after 90 days.</li>
            <li>Sessions expire automatically and are removed after they end.</li>
            <li>A company administrator can disable or delete a user. To close a whole workspace or have data erased, contact us using the details below.</li>
          </ul>
        </Section>

        <Section id="rights" title="Your choices and rights">
          <p>
            You can ask to see, correct or delete personal information we hold about you. For a workspace run by an organisation, please
            start with your company administrator, who controls the content. We aim to handle personal information in line with the New
            Zealand Privacy Act 2020 and to respect equivalent rights in other places. The service is not intended for children under 16.
          </p>
        </Section>

        <Section id="contact" title="Contact and changes">
          <p>Questions or requests: contact {CONTACT}. If this page changes in a meaningful way we will update the date at the top.</p>
          <p className="site-prose__next"><Link to="/terms">Read the terms of use <IconArrowRight size={14} /></Link></p>
        </Section>
      </DocLayout>
    </SiteLayout>
  );
}

/* -------------------------------------------------------------------------------------------------- Terms */

const TERMS_TOC: TocItem[] = [
  { id: 'agree', label: 'Using the service' },
  { id: 'accounts', label: 'Accounts and access' },
  { id: 'content', label: 'Your content' },
  { id: 'ai', label: 'AI-assisted writing' },
  { id: 'conduct', label: 'Acceptable use' },
  { id: 'availability', label: 'Availability and changes' },
  { id: 'liability', label: 'Warranty and liability' },
  { id: 'ending', label: 'Ending access' },
  { id: 'contact', label: 'Contact' },
];

export function TermsPage() {
  return (
    <SiteLayout title="Terms of use" description={`The terms for using ${BRAND.name}.`}>
      <PageHero eyebrow="Terms of use" title="Simple, fair terms" lead={`These terms apply when you use ${BRAND.name}. Last updated ${BRAND.updated}.`} />
      <DocLayout toc={TERMS_TOC}>
        <Section id="agree" title="Using the service">
          <p>
            By signing in to {BRAND.name} you agree to these terms. If you use it on behalf of an organisation, you confirm that you are
            allowed to do so and that the organisation's own policies also apply.
          </p>
        </Section>
        <Section id="accounts" title="Accounts and access">
          <ul>
            <li>{BRAND.name} is invitation-only. Accounts are created by a platform or company administrator.</li>
            <li>Keep your password private, use a strong one, and do not share your account. You are responsible for activity under it.</li>
            <li>Tell your administrator promptly if you suspect unauthorised access.</li>
          </ul>
        </Section>
        <Section id="content" title="Your content">
          <p>
            You and your organisation own what you write. You give {BRAND.name} permission to store, process and display your content only as
            needed to run the service for you. Make sure you have the right to store anything you upload, and avoid storing information
            you are not permitted to keep in a shared workspace.
          </p>
        </Section>
        <Section id="ai" title="AI-assisted writing">
          <p>
            AI output can be inaccurate, incomplete or out of date. Review every suggestion before you apply it. You are responsible for
            the content you publish, including content drafted with AI, and for complying with your AI provider's terms.
          </p>
        </Section>
        <Section id="conduct" title="Acceptable use">
          <ul>
            <li>Do not break the law, infringe others' rights or store malicious content.</li>
            <li>Do not probe, overload or attempt to bypass the security or isolation of the service, or access another company's data.</li>
            <li>Do not use the service to harass others or to generate harmful content.</li>
          </ul>
        </Section>
        <Section id="availability" title="Availability and changes">
          <p>
            We work to keep {BRAND.name} reliable, but it may be unavailable from time to time for maintenance or reasons beyond our
            control. Features may change or be removed as the product evolves. Keep your own exports of anything that is critical.
          </p>
        </Section>
        <Section id="liability" title="Warranty and liability">
          <p>
            The service is provided "as is", without warranties of any kind to the extent the law allows. To the extent permitted by law,
            {' '}{BRAND.owner} is not liable for indirect or consequential loss, or for loss of data, profits or business arising from use of the service. Nothing in
            these terms limits rights you have under consumer law that cannot be excluded.
          </p>
        </Section>
        <Section id="ending" title="Ending access">
          <p>
            You may stop using the service at any time. Access may be suspended or ended if these terms are breached or the security of
            the service is at risk. Administrators can export a workspace before it is closed.
          </p>
        </Section>
        <Section id="contact" title="Contact">
          <p>Questions about these terms: contact {CONTACT}. See also the <Link to="/privacy">privacy page</Link>.</p>
        </Section>
      </DocLayout>
    </SiteLayout>
  );
}

/* ------------------------------------------------------------------------------------------------- About */

const PRINCIPLES = [
  { title: 'Markdown is the memory', text: 'Plain text is readable by people, diffable by tools and understood by every AI model. It outlives any application.' },
  { title: 'Humans and AI as co-authors', text: 'AI proposes, people decide. Every change is visible, reviewable and reversible.' },
  { title: 'Structure over sprawl', text: 'Folders, headings and an outline give knowledge a shape, so finding it is as natural as remembering it.' },
  { title: 'Ideas deserve pictures', text: 'Diagrams belong inside the document, written as text, so they are versioned and searchable like everything else.' },
  { title: 'Privacy by design', text: 'Isolated workspaces, encrypted keys and no tracking. Your knowledge is yours.' },
  { title: 'Calm, simple, inclusive', text: 'A tidy interface that adapts to the device, the theme and the person using it.' },
] as const;

export function AboutPage() {
  return (
    <SiteLayout title="About" description={`The story and principles behind ${BRAND.name}.`}>
      <PageHero
        eyebrow="About"
        title={`Giving every organisation a brain that remembers`}
        lead={`${BRAND.name} began with a simple belief: the most valuable thing an organisation owns is what it knows, and most of it is lost every day.`}
      />
      <section className="site-section site-section--flush">
        <div className="site-container site-narrow site-prose">
          <h2>The idea</h2>
          <p>
            A brain does not store information in one drawer. It connects facts, experiences and ideas so they can be recalled when they are
            needed. {BRAND.name} applies that thinking to organisations. Teams write down what they know as Markdown, draw the ideas that
            are hard to put in words, and let AI help them draft, refine and connect it all.
          </p>
          <p>
            The result is a living memory that new colleagues can learn from, support teams can troubleshoot with, and AI agents can read
            as trusted context to help build new products.
          </p>

          <h2>Principles</h2>
        </div>
        <div className="site-container">
          <div className="cx-grid cx-grid--three">
            {PRINCIPLES.map((p, i) => (
              <Reveal as="article" className="cx-feature" key={p.title} delay={(i % 3) * 0.07}>
                <h3>{p.title}</h3>
                <p>{p.text}</p>
              </Reveal>
            ))}
          </div>
        </div>
        <div className="site-container site-narrow site-prose">
          <h2>Why Markdown?</h2>
          <p>
            It is simple enough for anyone to learn in minutes, structured enough for machines to parse, and portable enough to move
            anywhere. {BRAND.name} keeps documents as <code>.md</code> files, so you can always export or take them with you.
          </p>

          <h2>Built by</h2>
          <p>
            {BRAND.name} is designed and built by <a href={BRAND.ownerSite} target="_blank" rel="noopener noreferrer">{BRAND.owner}</a>, who
            continues to shape it with feedback from the teams who use it. It grew out of a desktop Markdown editor and has become a
            collaborative, AI-assisted platform.
          </p>
          <p>
            <a className="btn" href={BRAND.linkedIn} target="_blank" rel="noopener noreferrer">
              <IconLinkedIn size={18} /> Connect on LinkedIn
            </a>{' '}
            <Link className="btn btn-primary" to="/request-access">Request access</Link>
          </p>
        </div>
      </section>
    </SiteLayout>
  );
}
