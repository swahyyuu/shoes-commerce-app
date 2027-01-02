import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { buildSessionExpiredLoginPath } from "../components/RequireCustomerAuth";
import { useCustomer } from "../context/CustomerContext";
import { CUSTOMER_SESSION_POLICY } from "../data/mockData";
import { subscribeCustomerUnauthorized } from "../services/liveClient";

const ACTIVITY_EVENTS = ["click", "keydown", "pointerdown", "scroll"] as const;
const HEARTBEAT_THROTTLE_MS = CUSTOMER_SESSION_POLICY.heartbeatThrottleSeconds * 1000;
const CAP_WARNING_COPY =
  "Your 24-hour maximum session limit has been reached. Save any work and sign in again to continue.";

export interface SessionTimeoutState {
  warningOpen: boolean;
  secondsLeft: number;
  refreshing: boolean;
  capWarning: string | null;
  handleStaySignedIn: () => void;
  handleLogOut: () => void;
}

/**
 * Pure decision helper for whether an activity event should fire a keep-alive refresh.
 * Enforces the <= 1 refresh per 5 minutes throttle while authenticated and outside the warning modal.
 */
export function shouldTriggerActivityRefresh(input: {
  nowMs: number;
  lastRefreshAtMs: number;
  warningOpen: boolean;
  inFlight: boolean;
  expiresAtMs: number;
  absoluteExpiresAtMs: number;
  throttleMs?: number;
}): boolean {
  const throttleMs = input.throttleMs ?? HEARTBEAT_THROTTLE_MS;
  if (input.warningOpen || input.inFlight) return false;
  if (input.nowMs >= input.expiresAtMs || input.nowMs >= input.absoluteExpiresAtMs) {
    return false;
  }
  return input.nowMs - input.lastRefreshAtMs >= throttleMs;
}

/**
 * Manages authenticated customer session keep-alive heartbeat, 2-minute pre-expiry warning modal,
 * 24-hour hard absolute cap handling, and single-shot 401/expiry redirect without redirect loops.
 */
export function useCustomerSessionTimeout(): SessionTimeoutState {
  const {
    authStatus,
    user,
    sessionTiming,
    refreshSession,
    clearSessionOnExpiry,
    signOut,
  } = useCustomer();
  const location = useLocation();
  const navigate = useNavigate();

  const isAuthenticated = authStatus === "authenticated" && user !== null;

  const [warningOpen, setWarningOpen] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [capWarning, setCapWarning] = useState<string | null>(null);

  const sessionTimingRef = useRef(sessionTiming);
  sessionTimingRef.current = sessionTiming;
  const warningOpenRef = useRef(warningOpen);
  warningOpenRef.current = warningOpen;
  const locationRef = useRef(location);
  locationRef.current = location;

  const lastRefreshAtRef = useRef<number>(Date.now());
  const inFlightRefreshRef = useRef(false);
  const expiryHandledRef = useRef(false);

  // Reset guards whenever a new customer signs in or logs out
  useEffect(() => {
    if (isAuthenticated) {
      lastRefreshAtRef.current = Date.now();
      expiryHandledRef.current = false;
      setCapWarning(null);
      setWarningOpen(false);
    } else {
      setWarningOpen(false);
      setSecondsLeft(0);
      setRefreshing(false);
      setCapWarning(null);
    }
  }, [isAuthenticated, user?.id]);

  const handleSessionExpired = useCallback(() => {
    if (expiryHandledRef.current) return;
    expiryHandledRef.current = true;
    setWarningOpen(false);
    setRefreshing(false);
    setCapWarning(null);

    const loc = locationRef.current;
    const isAlreadyExpiredLogin =
      loc.pathname === "/login" &&
      new URLSearchParams(loc.search).get("reason") === "session_expired";

    clearSessionOnExpiry();
    if (!isAlreadyExpiredLogin) {
      const target = buildSessionExpiredLoginPath(loc.pathname, loc.search);
      navigate(target, { replace: true });
    }
  }, [clearSessionOnExpiry, navigate]);

  const handleSessionExpiredRef = useRef(handleSessionExpired);
  handleSessionExpiredRef.current = handleSessionExpired;

  // Global 401 listener for authenticated customer API calls
  useEffect(() => {
    if (!isAuthenticated) return;
    return subscribeCustomerUnauthorized(() => {
      handleSessionExpiredRef.current();
    });
  }, [isAuthenticated]);

  // Passive activity listeners (click, keydown, pointerdown, scroll) — cleaned up on logout/unmount
  useEffect(() => {
    if (!isAuthenticated) return;

    const onActivity = () => {
      const timing = sessionTimingRef.current;
      if (!timing) return;
      const nowMs = Date.now();
      const expiresAtMs = new Date(timing.expiresAt).getTime();
      const absoluteExpiresAtMs = new Date(timing.absoluteExpiresAt).getTime();
      if (
        !shouldTriggerActivityRefresh({
          nowMs,
          lastRefreshAtMs: lastRefreshAtRef.current,
          warningOpen: warningOpenRef.current,
          inFlight: inFlightRefreshRef.current,
          expiresAtMs,
          absoluteExpiresAtMs,
        })
      ) {
        return;
      }
      inFlightRefreshRef.current = true;
      lastRefreshAtRef.current = nowMs;
      void refreshSession()
        .then((next) => {
          if (!next) {
            handleSessionExpiredRef.current();
          }
        })
        .catch(() => {
          // 401 is handled by subscribeCustomerUnauthorized; transient network errors retry on next throttle window
        })
        .finally(() => {
          inFlightRefreshRef.current = false;
        });
    };

    for (const evt of ACTIVITY_EVENTS) {
      window.addEventListener(evt, onActivity, { passive: true });
    }
    return () => {
      for (const evt of ACTIVITY_EVENTS) {
        window.removeEventListener(evt, onActivity);
      }
    };
  }, [isAuthenticated, refreshSession]);

  // 1-second session expiry & 2-minute pre-expiry warning countdown loop
  useEffect(() => {
    if (!isAuthenticated) return;

    const evaluate = () => {
      const timing = sessionTimingRef.current;
      if (!timing) return;
      const nowMs = Date.now();
      const expiresAtMs = new Date(timing.expiresAt).getTime();
      const absoluteExpiresAtMs = new Date(timing.absoluteExpiresAt).getTime();
      const effectiveExpiryMs = Math.min(expiresAtMs, absoluteExpiresAtMs);
      const remMs = effectiveExpiryMs - nowMs;

      if (remMs <= 0) {
        handleSessionExpiredRef.current();
        return;
      }

      const remSecs = Math.ceil(remMs / 1000);
      if (remSecs <= timing.warningWindowSeconds) {
        setSecondsLeft(remSecs);
        setWarningOpen(true);
      } else if (warningOpenRef.current) {
        setWarningOpen(false);
        setCapWarning(null);
      }
    };

    evaluate();
    const timer = window.setInterval(evaluate, 1000);
    return () => window.clearInterval(timer);
  }, [isAuthenticated]);

  const handleStaySignedIn = useCallback(() => {
    if (inFlightRefreshRef.current) return;
    const timing = sessionTimingRef.current;
    const prevEffectiveMs = timing
      ? Math.min(
          new Date(timing.expiresAt).getTime(),
          new Date(timing.absoluteExpiresAt).getTime()
        )
      : 0;

    inFlightRefreshRef.current = true;
    setRefreshing(true);
    setCapWarning(null);

    void refreshSession()
      .then((next) => {
        if (!next) {
          handleSessionExpiredRef.current();
          return;
        }
        lastRefreshAtRef.current = Date.now();
        const nextExpiresMs = new Date(next.expiresAt).getTime();
        const nextAbsoluteMs = new Date(next.absoluteExpiresAt).getTime();
        const effectiveNextMs = Math.min(nextExpiresMs, nextAbsoluteMs);
        const remainingSecs = Math.ceil((effectiveNextMs - Date.now()) / 1000);

        if (remainingSecs <= 0) {
          handleSessionExpiredRef.current();
          return;
        }

        // If 24-hour absolute cap prevented extending past the warning window, keep modal open & warn clearly
        if (
          remainingSecs <= next.warningWindowSeconds &&
          effectiveNextMs <= prevEffectiveMs + 1000
        ) {
          setSecondsLeft(remainingSecs);
          setCapWarning(CAP_WARNING_COPY);
          setWarningOpen(true);
          return;
        }

        setCapWarning(null);
        setWarningOpen(false);
      })
      .catch(() => {
        // 401 handled by subscribeCustomerUnauthorized
      })
      .finally(() => {
        inFlightRefreshRef.current = false;
        setRefreshing(false);
      });
  }, [refreshSession]);

  const handleLogOut = useCallback(() => {
    expiryHandledRef.current = true;
    setWarningOpen(false);
    setCapWarning(null);
    signOut();
    navigate("/login", { replace: true });
  }, [signOut, navigate]);

  return {
    warningOpen,
    secondsLeft,
    refreshing,
    capWarning,
    handleStaySignedIn,
    handleLogOut,
  };
}
