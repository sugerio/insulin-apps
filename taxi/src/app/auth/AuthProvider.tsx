import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { routes, type Me } from "#shared";
import { ApiError, apiRequest, onUnauthorized } from "../api/client.ts";
import { chosenProfile, rememberProfile } from "../lib/profile.ts";
import { openForTests } from "../shared/rules/index.ts";

// Who is using the app comes from the platform: the server reads its identity on every request and answers `/api/me`
// with the person, the profile open (lib/profile.ts), their role on it and its permissions. There is no sign-in of the
// app's own; a 401 (on /api/me or any later call) means the app was opened outside Insulin Apps. A profile chosen in
// this browser that is no longer shared with them is let go, and their own opens instead. A local or test stack's
// server also names the years it opened besides those Taxi offers (server/lib/test-years.ts), which the browser opens
// too before any page checks a year.

type AuthState =
  | { status: "loading" }
  | { status: "authenticated"; me: Me }
  | { status: "unauthenticated" }
  | { status: "error"; error: unknown };
interface AuthValue {
  state: AuthState;
  refresh(): Promise<void>;
}
const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const me = await apiRequest(routes.getMe, { signal });
      openForTests(me.openedForTests ?? []);
      setState({ status: "authenticated", me });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (error instanceof ApiError && error.status === 404 && chosenProfile()) {
        rememberProfile(null);
        return load(signal);
      }
      setState(error instanceof ApiError && error.status === 401 ? { status: "unauthenticated" } : { status: "error", error });
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  useEffect(() => onUnauthorized(() => setState({ status: "unauthenticated" })), []);
  const value = useMemo<AuthValue>(() => ({ state, refresh: () => load() }), [state, load]);
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

export function useMe(): Me {
  const { state } = useAuth();
  if (state.status !== "authenticated") throw new Error("useMe requires an authenticated route");
  return state.me;
}
