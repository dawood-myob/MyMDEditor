import { lazy, Suspense, type ReactElement } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './app/auth';
import { Forbidden, RedirectIfSignedIn, RequireAuth } from './app/guards';
import { Splash } from './app/Splash';
import LandingPage from './site/LandingPage';
import AdminUsersPage from './pages/AdminUsersPage';
import ChangePasswordPage from './pages/ChangePasswordPage';
import CompanyDetailPage from './pages/CompanyDetailPage';
import LoginPage from './pages/LoginPage';
import NotFoundPage from './pages/NotFoundPage';
import PlatformPage from './pages/PlatformPage';

const WorkspacePage = lazy(() => import('./workspace/WorkspacePage'));
const AdminAiPage = lazy(() => import('./pages/AdminAiPage'));
const SharedAiPage = lazy(() => import('./pages/SharedAiPage'));
const AdminApiPage = lazy(() => import('./pages/AdminApiPage'));
const AdminStoragePage = lazy(() => import('./pages/AdminStoragePage'));
const DevelopersPage = lazy(() => import('./site/DevelopersPage'));
const AboutPage = lazy(() => import('./site/ContentPages').then((m) => ({ default: m.AboutPage })));
const PrivacyPage = lazy(() => import('./site/ContentPages').then((m) => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => import('./site/ContentPages').then((m) => ({ default: m.TermsPage })));
const HowToUsePage = lazy(() => import('./site/HowToUsePage'));
const RequestAccessPage = lazy(() => import('./site/RequestAccessPage'));

/** Signed-out visitors see the public home page; signed-in users go straight to their workspace (the home page stays reachable at /home). */
function HomeRoute({ workspace }: { workspace: ReactElement }) {
  const { user } = useAuth();
  if (user === undefined) {
    return <Splash />;
  }

  return user === null ? <LandingPage /> : workspace;
}

export default function App() {
  const publicPage = (page: ReactElement) => <Suspense fallback={<Splash />}>{page}</Suspense>;
  const workspace = (
    <RequireAuth roles={['admin', 'editor', 'viewer']}>
      <Suspense fallback={<Splash label="Opening workspace…" />}>
        <WorkspacePage />
      </Suspense>
    </RequireAuth>
  );

  return (
    <Routes>
      <Route path="/login" element={<RedirectIfSignedIn><LoginPage /></RedirectIfSignedIn>} />
      <Route path="/change-password" element={<RequireAuth><ChangePasswordPage /></RequireAuth>} />
      <Route path="/platform" element={<RequireAuth roles={['superadmin']}><PlatformPage /></RequireAuth>} />
      <Route
        path="/platform/ai"
        element={
          <RequireAuth roles={['superadmin']}>
            <Suspense fallback={<Splash label="Loading shared AI…" />}>
              <SharedAiPage />
            </Suspense>
          </RequireAuth>
        }
      />
      <Route
        path="/platform/companies/:companyId"
        element={<RequireAuth roles={['superadmin']}><CompanyDetailPage /></RequireAuth>}
      />
      <Route path="/admin/users" element={<RequireAuth roles={['admin']}><AdminUsersPage /></RequireAuth>} />
      <Route
        path="/admin/ai"
        element={
          <RequireAuth roles={['admin']}>
            <Suspense fallback={<Splash label="Loading AI settings…" />}>
              <AdminAiPage />
            </Suspense>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/api"
        element={
          <RequireAuth roles={['admin']}>
            <Suspense fallback={<Splash label="Loading API access…" />}>
              <AdminApiPage />
            </Suspense>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/files"
        element={
          <RequireAuth roles={['admin']}>
            <Suspense fallback={<Splash label="Loading files…" />}>
              <AdminStoragePage />
            </Suspense>
          </RequireAuth>
        }
      />
      <Route path="/" element={<HomeRoute workspace={workspace} />} />
      <Route path="/home" element={<LandingPage />} />
      <Route path="/about" element={publicPage(<AboutPage />)} />
      <Route path="/how-to-use" element={publicPage(<HowToUsePage />)} />
      <Route path="/developers" element={publicPage(<DevelopersPage />)} />
      <Route path="/privacy" element={publicPage(<PrivacyPage />)} />
      <Route path="/terms" element={publicPage(<TermsPage />)} />
      <Route path="/request-access" element={publicPage(<RequestAccessPage />)} />
      <Route path="/d/:documentId" element={workspace} />
      <Route path="/forbidden" element={<Forbidden />} />
      <Route path="/index.html" element={<Navigate to="/" replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
