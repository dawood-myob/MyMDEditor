import { AdminTabs } from '../app/AdminTabs';
import { PageShell } from '../app/AppHeader';
import { useAuth } from '../app/auth';
import { Forbidden } from '../app/guards';
import { IconCode } from '../app/ui/icons';
import { ApiAccessManager } from './ApiAccessManager';

export default function AdminApiPage() {
  const { user } = useAuth();
  if (!user || !user.companyId || user.role !== 'admin') {
    return <Forbidden />;
  }

  return (
    <PageShell crumbs={[{ label: user.companyName ?? 'Workspace', to: '/' }, { label: 'API access' }]}>
      <AdminTabs />
      <div className="app-page__head">
        <div>
          <p className="app-eyebrow">{user.companyName}</p>
          <h1 className="app-page__title">
            <IconCode size={24} /> API access
          </h1>
          <p className="muted">
            Let your own tools and AI agents read and update this company’s knowledge, through a REST API or the built-in MCP server. Access is limited to{' '}
            {user.companyName}.
          </p>
        </div>
      </div>
      <ApiAccessManager />
    </PageShell>
  );
}
