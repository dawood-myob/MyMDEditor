import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BRAND } from '../brand';
import { IconArrowRight, IconCopyDoc, IconExternal, IconLinkedIn, IconTick } from './icons';
import { PageHero, SiteLayout } from './SiteLayout';

export const REQUEST_TEMPLATE = `Hi ${BRAND.owner.split(' ')[0]},

I'd like to request access to ${BRAND.name}.

Name:
Company / team:
Role:
What we'd like to use it for:
Roughly how many people:

Thanks!`;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const STEPS = [
  { title: 'Copy the message', text: 'Use the template below and fill in a few details about you and your team.' },
  { title: 'Send it on LinkedIn', text: `Open ${BRAND.owner}'s LinkedIn profile and send the message. A connection request with a note works too.` },
  { title: 'Get your sign-in details', text: 'You will be sent your company name, a username and a temporary password. You choose your own password the first time you sign in.' },
] as const;

export default function RequestAccessPage() {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const area = useRef<HTMLTextAreaElement>(null);

  const copy = async () => {
    if (await copyText(REQUEST_TEMPLATE)) {
      setState('copied');
      window.setTimeout(() => setState('idle'), 3000);
      return;
    }

    // Clipboard access can be blocked: select the text so the user can copy it by hand
    area.current?.focus();
    area.current?.select();
    setState('failed');
  };

  return (
    <SiteLayout title="Request access" description={`${BRAND.name} is invitation-only. Request access by sending a short message on LinkedIn.`}>
      <PageHero
        eyebrow="Request access"
        title={`Get your team into ${BRAND.name}`}
        lead={`${BRAND.name} is invitation-only while it grows. Access is arranged personally, so a short message is all it takes.`}
      />
      <section className="site-section site-section--flush">
        <div className="site-container">
          <h2 className="sr-only">How access works</h2>
          <ol className="cx-steps cx-steps--three">
            {STEPS.map((s, i) => (
              <li key={s.title} className="cx-step">
                <span className="cx-step__n" aria-hidden="true">{i + 1}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>

          <div className="cx-request">
            <div className="cx-request__card">
              <h2>Your message</h2>
              <p className="muted">Edit it freely. Please don't include passwords or confidential information.</p>
              <label htmlFor="request-message" className="sr-only">Message template</label>
              <textarea ref={area} id="request-message" className="cx-request__text" readOnly value={REQUEST_TEMPLATE} rows={10} />
              <div className="cx-request__actions">
                <button type="button" className="btn btn-lg" onClick={() => void copy()}>
                  {state === 'copied' ? <IconTick size={18} /> : <IconCopyDoc size={18} />}
                  {state === 'copied' ? 'Copied' : 'Copy message'}
                </button>
                <a className="btn btn-primary btn-lg" href={BRAND.linkedIn} target="_blank" rel="noopener noreferrer">
                  <IconLinkedIn size={18} /> Message on LinkedIn <IconExternal size={15} />
                </a>
              </div>
              <p className="cx-request__status" role="status" aria-live="polite">
                {state === 'copied' && 'Message copied to your clipboard.'}
                {state === 'failed' && 'Copying was blocked by your browser. The text is selected, so press Ctrl+C (or Cmd+C).'}
              </p>
            </div>

            <aside className="cx-request__side">
              <h2>Good to know</h2>
              <ul className="cx-checks">
                <li><IconTick size={16} /> Every company gets its own private, isolated workspace.</li>
                <li><IconTick size={16} /> You decide who joins and whether they can edit or only read.</li>
                <li><IconTick size={16} /> AI features are optional and use your own provider key.</li>
                <li><IconTick size={16} /> Already working with a colleague? Ask them to add you instead.</li>
              </ul>
              <p>
                Already have an account? <Link to="/login">Sign in</Link>. Curious first? Read <Link to="/how-to-use">how to use {BRAND.name}</Link>{' '}
                <IconArrowRight size={14} />
              </p>
            </aside>
          </div>
        </div>
      </section>
    </SiteLayout>
  );
}
