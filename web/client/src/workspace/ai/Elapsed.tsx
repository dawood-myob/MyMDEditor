import { useEffect, useState } from 'react';

/** Seconds since it mounted, e.g. "12s": shows that a long answer is still in progress. */
export function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const id = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);

  return <span className="ai-elapsed">{seconds}s</span>;
}
