import { AdminTabs } from '../app/AdminTabs';
import { PageShell } from '../app/AppHeader';
import { useAuth } from '../app/auth';
import { Forbidden } from '../app/guards';
import { IconInfo, IconSparkles } from '../app/ui/icons';
import { AiSettingsManager } from './AiSettingsManager';

export default function AdminAiPage() {
  const { user } = useAuth();
  if (!user || !user.companyId || user.role !== 'admin') {
    return <Forbidden />;
  }

  return (
    <PageShell crumbs={[{ label: user.companyName ?? 'Workspace', to: '/' }, { label: 'AI Assistant' }]}>
      <AdminTabs />
      <div className="app-page__head">
        <div>
          <p className="app-eyebrow">{user.companyName}</p>
          <h1 className="app-page__title">
            <IconSparkles size={24} /> AI Assistant
          </h1>
          <p className="muted">Connect your company’s own AI provider so people can draft and improve documents with an assistant.</p>
        </div>
      </div>
      <p className="app-alert app-alert--info ai-explainer">
        <IconInfo size={16} />
        <span>
          API keys are encrypted at rest and never shown again. The AI only proposes edits - nothing in a document changes
          until someone clicks Apply.
        </span>
      </p>
      <AiSettingsManager />
    </PageShell>
  );
}
