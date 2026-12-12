import { useEffect, useState } from 'react';

/** A local model can take a long time to load before it answers; says so after a few seconds instead of looking frozen. */
export function SlowStartHint({ afterMs = 8000 }: { afterMs?: number }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setShow(true), afterMs);
    return () => window.clearTimeout(id);
  }, [afterMs]);

  if (!show) {
    return null;
  }

  return (
    <p className="ai-slowhint muted" role="status">
      Waiting for the model to start… a local model can take a while to load. You can stop at any time; nothing is charged to your key.
    </p>
  );
}
