import { useEffect, useState } from 'react';

/** Re-render every `ms` milliseconds (panels read mutable agent/telemetry data). */
export function useTick(ms: number): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN(x => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  return n;
}
