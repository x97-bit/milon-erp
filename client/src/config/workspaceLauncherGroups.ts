import { pearlNavigationGroupDefinitions } from "@/lib/pearlNavigation";

/**
 * The workspace and top navigation share group identity and logical reading/Tab order.
 * Navigation labels, icons and access rules remain owned by storeNavigation.
 * This adapter preserves the launcher's existing title/titleEn interface.
 */
export interface WorkspaceLauncherGroup {
  id: string;
  title: string;
  titleEn: string;
  hrefs: readonly string[];
}

export const workspaceLauncherGroups: WorkspaceLauncherGroup[] =
  pearlNavigationGroupDefinitions.map(({ id, label, labelEn, hrefs }) => ({
    id,
    title: label,
    titleEn: labelEn,
    hrefs,
  }));
