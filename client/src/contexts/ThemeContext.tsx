import React, { createContext, useContext, useEffect, useState, useRef } from "react";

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

  // Track whether theme is temporarily overridden (e.g., login page forcing dark)
  const isTemporaryRef = useRef(false);

  useEffect(() => {
    const root = document.documentElement;
    
    // Add transition class for smooth theme switching
    root.classList.add("theme-transition");
    
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }

    // Only persist to localStorage when NOT in temporary mode
    if (switchable && !isTemporaryRef.current) {
      localStorage.setItem("theme", theme);
    }
    
    // Remove transition class after animation completes to avoid interfering with other transitions
    const timeout = setTimeout(() => {
      root.classList.remove("theme-transition");
    }, 600);
    
    return () => clearTimeout(timeout);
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
