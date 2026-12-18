import { createContext } from "react";

// Ephemeral, scoped to this mounted store frame; never persisted or shared across tabs.
export type WorkspaceMotionIntent = { href: string; at: number; direction: "enter" | "back" | "dock" };
export const LauncherEntryIntent = createContext<{ current: WorkspaceMotionIntent | null } | null>(null);
