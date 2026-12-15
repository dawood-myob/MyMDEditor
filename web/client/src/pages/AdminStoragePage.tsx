import { AdminTabs } from '../app/AdminTabs';
import { PageShell } from '../app/AppHeader';
import { useAuth } from '../app/auth';
import { Forbidden } from '../app/guards';
import { IconFiles } from '../app/ui/icons';
import { StorageManager } from './StorageManager';

export default function AdminStoragePage() {
  const { user } = useAuth();
  if (!user || !user.companyId || user.role !== 'admin') {
    return <Forbidden />;
  }

  return (
    <PageShell crumbs={[{ label: user.companyName ?? 'Workspace', to: '/' }, { label: 'Files' }]}>
      <AdminTabs />
      <div className="app-page__head">
        <div>
          <p className="app-eyebrow">{user.companyName}</p>
          <h1 className="app-page__title">
            <IconFiles size={24} /> Files
          </h1>
          <p className="muted">
            Everything uploaded to {user.companyName}’s documents: pasted screenshots, images, audio, video and attachments. See how much space is used and delete files you no longer need.
          </p>
        </div>
      </div>
      <StorageManager />
    </PageShell>
  );
}
