import type { ReactNode } from "react";
import { DirectionProvider } from "@radix-ui/react-direction";
import { WorkspaceLocaleProvider, useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

function AgentDirection({ children }: { children: ReactNode }) {
  const { isRtl } = useWorkspaceLanguage();
  return <DirectionProvider dir={isRtl ? "rtl" : "ltr"}>{children}</DirectionProvider>;
}

/** Presentation boundary only. Existing agent session, routes and API guards stay in the page. */
export function AgentWorkspaceLocale({ children }: { children: ReactNode }) {
  return <WorkspaceLocaleProvider><AgentDirection>{children}</AgentDirection></WorkspaceLocaleProvider>;
}
