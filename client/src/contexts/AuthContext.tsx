/*
 * Authentication Context
 * Manages user authentication state across the app
 */

import { createContext, useContext, useState, useEffect, ReactNode } from "react";

interface AuthContextType {
  isAuthenticated: boolean;
  user: string | null;
  login: (username: string) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState<string | null>(null);

  // Check localStorage on mount
  useEffect(() => {
    const authState = sessionStorage.getItem("isAuthenticated");
    const authUser = sessionStorage.getItem("authUser");
    if (authState === "true" && authUser) {
      setIsAuthenticated(true);
      setUser(authUser);
    }
  }, []);

  const login = (username: string) => {
    sessionStorage.setItem("isAuthenticated", "true");
    sessionStorage.setItem("authUser", username);
    setIsAuthenticated(true);
    setUser(username);
  };

  const logout = () => {
    sessionStorage.removeItem("isAuthenticated");
    sessionStorage.removeItem("authUser");
    setIsAuthenticated(false);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ isAuthenticated, user, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
