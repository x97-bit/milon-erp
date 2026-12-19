import { useEffect, useState } from 'react';
import { businessDate, businessDayEndUtcExclusive } from '@shared/businessDate';

/** Re-key rolling reports at the Baghdad boundary, including tabs resumed after sleep. */
export function useFinancialDay() {
  const [day, setDay] = useState(() => businessDate());
  useEffect(() => {
    let timer: number;
    function sync() {
      window.clearTimeout(timer);
      const now = Date.now();
      const current = businessDate(now);
      setDay(current);
      timer = window.setTimeout(sync, Math.max(100, businessDayEndUtcExclusive(current).getTime() - now + 50));
    }
    sync();
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);
  return day;
}
