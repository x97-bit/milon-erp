import React, { createContext, useContext, useEffect, useLayoutEffect, useState, useRef } from "react";

type Theme = "light" | "dark";

interface ThemeContextType {
  theme: Theme;
  toggleTheme?: () => void;
  setTheme: (theme: Theme) => void;
  setTemporaryTheme: (theme: Theme) => void;
  restoreTheme: () => void;
  switchable: boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: Theme;
  switchable?: boolean;
}

export function ThemeProvider({
  children,
  defaultTheme = "light",
  switchable = false,
}: ThemeProviderProps) {
  const [theme, setThemeState] = useState<Theme>(() => {
    if (switchable) {
      const stored = localStorage.getItem("theme");
      return (stored as Theme) || defaultTheme;
    }
    return defaultTheme;
  });

  // A public sign-in page can override the workspace preference temporarily.
  const isTemporaryRef = useRef(false);

  // Commit one palette before the browser paints this React update. Components
  // keep their own interaction transitions instead of animating every table cell.
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  useEffect(() => {
    // Only persist to localStorage when NOT in temporary mode
    if (switchable && !isTemporaryRef.current) {
      localStorage.setItem("theme", theme);
    }
  }, [theme, switchable]);

  // Normal setTheme that persists
  const setTheme = (newTheme: Theme) => {
    isTemporaryRef.current = false;
    setThemeState(newTheme);
  };

  // Set a temporary theme override (does NOT persist to localStorage)
  const setTemporaryTheme = (newTheme: Theme) => {
    isTemporaryRef.current = true;
    setThemeState(newTheme);
  };

  // Restore the persisted theme from localStorage (or default)
  const restoreTheme = () => {
    isTemporaryRef.current = false;
    if (switchable) {
      const stored = localStorage.getItem("theme");
      setThemeState((stored as Theme) || defaultTheme);
    } else {
      setThemeState(defaultTheme);
    }
  };

  const toggleTheme = switchable
    ? () => {
        isTemporaryRef.current = false;
        setThemeState(prev => (prev === "light" ? "dark" : "light"));
      }
    : undefined;

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme, setTemporaryTheme, restoreTheme, switchable }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}
