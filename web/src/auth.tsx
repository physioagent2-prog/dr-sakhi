import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, endSession, refreshSession, setUnauthorizedHandler, tokenStore } from "./api";
import type { TokenResponse, User } from "./types";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (body: { email: string; password: string; full_name: string; phone: string }) => Promise<void>;
  logout: () => void;
  setUser: (u: User) => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const signedOut = useCallback(() => {
    tokenStore.clear();
    setUser(null);
  }, []);

  const logout = useCallback(() => {
    void endSession();
    signedOut();
  }, [signedOut]);

  useEffect(() => {
    setUnauthorizedHandler(signedOut);
    localStorage.removeItem("drsakhi.token"); // tokens from older versions are never kept
    // Page load or browser restart: the HttpOnly refresh cookie restores the sign-in.
    refreshSession()
      .then((r) => setUser(r.user))
      .catch(() => tokenStore.clear())
      .finally(() => setLoading(false));
  }, [signedOut]);

  const accept = (r: TokenResponse) => {
    tokenStore.set(r.access_token);
    setUser(r.user);
  };

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      login: async (email, password) => accept(await api.login(email, password)),
      signup: async (body) => accept(await api.signup(body)),
      logout,
      setUser,
    }),
    [user, loading, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
