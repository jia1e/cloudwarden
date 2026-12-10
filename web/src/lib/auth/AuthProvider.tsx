import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  TwoFactorRequiredError,
  completeTwoFactor as completeTwoFactorRequest,
  getProfile,
  login as loginRequest,
  recoverTwoFactor as recoverTwoFactorRequest,
  refreshToken,
  type LoginInput,
  type LoginSuccess,
  type PendingTwoFactor,
} from "../api/auth";
import type { Profile, TokenResponse } from "../api/types";
import type { Kdf } from "../crypto";

const SESSION_KEY = "cloudwarden.session";
const SESSION_CHANNEL = "cloudwarden.session";

type StoredSession = {
  accessToken: string;
  refreshToken: string;
  kdf: Kdf;
};

type AuthContextValue = {
  status: "loading" | "anonymous" | "authenticated";
  profile: Profile | null;
  accessToken: string | null;
  kdf: Kdf | null;
  pendingTwoFactor: PendingTwoFactor | null;
  login: (input: LoginInput) => Promise<boolean>;
  completeTwoFactor: (code: string, remember: boolean) => Promise<void>;
  recoverTwoFactor: (email: string, recoveryCode: string) => Promise<void>;
  logout: () => void;
  setProfile: (profile: Profile) => void;
  refresh: () => Promise<string | null>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function readSession(): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed.accessToken && parsed.refreshToken && parsed.kdf ? parsed : null;
  } catch {
    return null;
  }
}

function persistSession(session: StoredSession | null): void {
  if (!session) sessionStorage.removeItem(SESSION_KEY);
  else sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function fromLoginSuccess(success: LoginSuccess): StoredSession {
  return {
    accessToken: success.token.access_token,
    refreshToken: success.token.refresh_token,
    kdf: success.kdf,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthContextValue["status"]>("loading");
  const [profile, setProfileState] = useState<Profile | null>(null);
  const [session, setSession] = useState<StoredSession | null>(() => readSession());
  const [pendingTwoFactor, setPendingTwoFactor] = useState<PendingTwoFactor | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const saveSession = useCallback((next: StoredSession) => {
    persistSession(next);
    setSession(next);
    setStatus("authenticated");
  }, []);

  const logout = useCallback(() => {
    persistSession(null);
    setSession(null);
    setProfileState(null);
    setPendingTwoFactor(null);
    setStatus("anonymous");
    channelRef.current?.postMessage({ type: "logout" });
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(SESSION_CHANNEL);
    channelRef.current = channel;
    channel.onmessage = (event: MessageEvent<{ type?: string }>) => {
      if (event.data?.type !== "logout") return;
      persistSession(null);
      setSession(null);
      setProfileState(null);
      setPendingTwoFactor(null);
      setStatus("anonymous");
    };
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, []);

  const refresh = useCallback(async (): Promise<string | null> => {
    if (!session?.refreshToken) return null;
    try {
      const token: TokenResponse = await refreshToken(session.refreshToken);
      const next = { ...session, accessToken: token.access_token, refreshToken: token.refresh_token };
      persistSession(next);
      setSession(next);
      return token.access_token;
    } catch {
      logout();
      return null;
    }
  }, [session, logout]);

  useEffect(() => {
    let cancelled = false;
    if (!session) {
      setStatus("anonymous");
      return;
    }

    void (async () => {
      try {
        const current = await getProfile(session.accessToken);
        if (cancelled) return;
        setProfileState(current);
        setStatus("authenticated");
      } catch {
        const nextToken = await refresh();
        if (cancelled) return;
        if (!nextToken) return;
        try {
          const current = await getProfile(nextToken);
          if (cancelled) return;
          setProfileState(current);
          setStatus("authenticated");
        } catch {
          if (!cancelled) logout();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // refresh/logout are stable enough for initial session bootstrap; avoid loops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const login = useCallback(
    async (input: LoginInput) => {
      try {
        const success = await loginRequest(input);
        setProfileState(success.profile);
        setPendingTwoFactor(null);
        saveSession(fromLoginSuccess(success));
        return true;
      } catch (error) {
        if (error instanceof TwoFactorRequiredError) {
          setPendingTwoFactor(error.pending);
          return false;
        }
        throw error;
      }
    },
    [saveSession]
  );

  const completeTwoFactor = useCallback(
    async (code: string, remember: boolean) => {
      if (!pendingTwoFactor) throw new Error("No pending two-factor challenge");
      const success = await completeTwoFactorRequest(pendingTwoFactor, code, remember);
      setProfileState(success.profile);
      setPendingTwoFactor(null);
      saveSession(fromLoginSuccess(success));
    },
    [pendingTwoFactor, saveSession]
  );

  const recoverTwoFactor = useCallback(
    async (email: string, recoveryCode: string) => {
      const success = await recoverTwoFactorRequest({ email, recoveryCode });
      setProfileState(success.profile);
      saveSession(fromLoginSuccess(success));
    },
    [saveSession]
  );

  const setProfile = useCallback((next: Profile) => setProfileState(next), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      profile,
      accessToken: session?.accessToken ?? null,
      kdf: session?.kdf ?? null,
      pendingTwoFactor,
      login,
      completeTwoFactor,
      recoverTwoFactor,
      logout,
      setProfile,
      refresh,
    }),
    [status, profile, session, pendingTwoFactor, login, completeTwoFactor, recoverTwoFactor, logout, setProfile, refresh]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
