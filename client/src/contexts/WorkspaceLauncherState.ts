import { createContext } from "react";

/** In-memory only, lifetime of the authenticated workspace (including kiosk).
 * No account data, credentials, or search terms are written to web storage.
 */
export type WorkspaceLauncherSnapshot = {
  query: string;
  category: string;
  openerHref: string | null;
  scrollX: number;
  scrollY: number;
};
export const emptyLauncherSnapshot = (): WorkspaceLauncherSnapshot => ({ query: "", category: "all", openerHref: null, scrollX: 0, scrollY: 0 });
export const WorkspaceLauncherState = createContext<{ current: WorkspaceLauncherSnapshot } | null>(null);
