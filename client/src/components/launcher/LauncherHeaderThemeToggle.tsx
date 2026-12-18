import { Moon, Sun } from "lucide-react";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useTheme } from "@/contexts/ThemeContext";

export function LauncherHeaderThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const { text } = useWorkspaceLanguage();
  if (!toggleTheme) return null;
  return <button
    type="button"
    className="launcher-utility-button launcher-theme-toggle"
    onClick={toggleTheme}
    aria-label={theme === "dark" ? text("تفعيل الوضع النهاري", "Enable light mode") : text("تفعيل الوضع الليلي", "Enable dark mode")}
    aria-pressed={theme === "dark"}
  >{theme === "dark" ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}</button>;
}
