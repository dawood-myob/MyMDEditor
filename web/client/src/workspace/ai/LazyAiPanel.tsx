import { lazy, Suspense } from 'react';

const AiPanel = lazy(() => import('./AiPanel'));

/** The chat code is a separate chunk; it is only fetched when the panel is first shown. */
export default function LazyAiPanel() {
  return (
    <Suspense
      fallback={
        <div className="ws-empty" role="status">
          <p className="muted">Loading AI Assistant…</p>
        </div>
      }
    >
      <AiPanel />
    </Suspense>
  );
}
