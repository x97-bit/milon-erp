import { useEffect, useRef, useState } from "react";

/** React Query publishes isPending on a later render; this ref closes that gap. */
export function useFrontSubmissionLock() {
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const begin = () => {
    if (!mounted.current || inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    return true;
  };
  const finish = () => {
    inFlight.current = false;
    if (mounted.current) setBusy(false);
  };
  const run = async (operation: () => unknown | Promise<unknown>) => {
    if (!begin()) return;
    try { await operation(); } finally { finish(); }
  };
  return { busy, inFlight, begin, finish, run };
}
