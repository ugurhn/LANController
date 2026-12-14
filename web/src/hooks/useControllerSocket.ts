import { useCallback, useEffect, useRef, useState } from "react";
import type { ControllerSnapshot, WindowInfo } from "../types/protocol";

const TOKEN_KEY = "lc_device_token";
const INVALIDATED_KEY = "lc_invalidated_token";
const COOKIE_KEY = "lc_token";
const DEVICE_ID_KEY = "lc_device_id";
const DEVICE_SECRET_KEY = "lc_device_secret";

function readCookie(name: string): string {
  const parts = document.cookie.split(";").map((c) => c.trim());
  for (const part of parts) {
    if (part.startsWith(`${name}=`)) {
      return decodeURIComponent(part.slice(name.length + 1));
    }
  }
  return "";
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `dev-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `dev-${Date.now().toString(36)}`;
  }
}

export function getDeviceName(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const os = /iPhone/i.test(ua)
    ? "iPhone"
    : /iPad/i.test(ua)
      ? "iPad"
      : /Android/i.test(ua)
        ? "Android"
        : /Windows/i.test(ua)
          ? "Windows"
          : "Device";
  const browser = /OPR|Opera/i.test(ua)
    ? "Opera"
    : /CriOS|Chrome/i.test(ua)
      ? "Chrome"
      : /Safari/i.test(ua)
        ? "Safari"
        : "Browser";
  return `${os} ${browser}`;
}

export function getDeviceSecret(): string {
  try {
    return localStorage.getItem(DEVICE_SECRET_KEY) || "";
  } catch {
    return "";
  }
}

export function persistDeviceSecret(secret: string): void {
  if (!secret) return;
  try {
    localStorage.setItem(DEVICE_SECRET_KEY, secret);
  } catch {
    // ignore storage errors
  }
}

export function clearDeviceSecret(): void {
  try {
    localStorage.removeItem(DEVICE_SECRET_KEY);
  } catch {
    // ignore storage errors
  }
}

export function persistAuthToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
  document.cookie = `${COOKIE_KEY}=${encodeURIComponent(token)}; Max-Age=31536000; path=/; SameSite=Lax`;
  const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (manifestLink) {
    manifestLink.href = `/manifest.webmanifest?token=${encodeURIComponent(token)}`;
  }
}

export function invalidateAuthToken(rejectedToken: string, search: string = window.location.search): void {
  localStorage.removeItem(TOKEN_KEY);
  document.cookie = `${COOKIE_KEY}=; Max-Age=0; path=/`;
  const fromQuery = new URLSearchParams(search).get("token");
  if (fromQuery === rejectedToken) {
    localStorage.setItem(INVALIDATED_KEY, rejectedToken);
  }
}

export function resolveAuthToken(search: string): string {
  const params = new URLSearchParams(search);
  const fromQuery = params.get("token");
  const invalidated = localStorage.getItem(INVALIDATED_KEY);
  if (fromQuery && fromQuery !== invalidated) {
    persistAuthToken(fromQuery);
    return fromQuery;
  }
  const stored = localStorage.getItem(TOKEN_KEY) || readCookie(COOKIE_KEY);
  if (stored) {
    persistAuthToken(stored);
  }
  return stored;
}

const DEFAULT_STATE: ControllerSnapshot = {
  extensionConnected: false,
  media: {
    source: "none",
    title: "",
    site: "",
    paused: true,
    currentTime: 0,
    duration: 0,
    playbackRate: 1,
    volume: 1,
    muted: false,
    canSeek: false,
    skipAdAvailable: false,
    episodes: [],
    sources: [],
    subtitles: [],
    qualities: [],
    chapters: [],
    hasNextEpisode: false,
    hasPrevEpisode: false,
    playerKind: "html5",
  },
  tabs: [],
  popupCount: 0,
  audio: { masterVolume: 1, masterMuted: false, sessions: [], outputs: [] },
  sleepTimer: { active: false, remainingSeconds: 0, action: "monitor_off" },
};

export function useControllerSocket() {
  const [token, setToken] = useState<string>(() => resolveAuthToken(window.location.search));
  const [deviceId] = useState<string>(() => getOrCreateDeviceId());
  const [deviceSecret, setDeviceSecret] = useState<string>(() => getDeviceSecret());
  const deviceSecretRef = useRef<string>(deviceSecret);
  const [connected, setConnected] = useState(false);
  const [authError, setAuthError] = useState(false);
  const [approvalPending, setApprovalPending] = useState(false);
  const [approvalDenied, setApprovalDenied] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const [state, setState] = useState<ControllerSnapshot>(DEFAULT_STATE);
  const [windows, setWindows] = useState<WindowInfo[]>([]);
  const [clipboardText, setClipboardText] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const handleRejectedAuth = useCallback((badToken: string, denied = false) => {
    invalidateAuthToken(badToken);
    if (denied) clearDeviceSecret();
    setAuthError(true);
    setApprovalDenied(denied);
    setApprovalPending(false);
    setToken("");
  }, []);

  const openSocket = useCallback(
    (tok: string, devSec: string) => {
      if (!tok) return;
      if (wsRef.current && wsRef.current.readyState <= WebSocket.OPEN) return;
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      const qs = new URLSearchParams({ token: tok, device_id: deviceId });
      if (devSec) qs.set("device_secret", devSec);
      const ws = new WebSocket(`${proto}://${window.location.host}/ws/client?${qs.toString()}`);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        setAuthError(false);
        setApprovalPending(false);
        setApprovalDenied(false);
        setRateLimited(false);
      };
      ws.onclose = (ev) => {
        setConnected(false);
        wsRef.current = null;
        if (ev.code === 4403) {
          clearDeviceSecret();
          setDeviceSecret("");
          // Re-verify through /api/auth/check in case approval is required (or PIN expired)
          void fetch(
            `/api/auth/check?pin=${encodeURIComponent(tok)}&device_id=${encodeURIComponent(deviceId)}&device_name=${encodeURIComponent(getDeviceName())}`,
          )
            .then(async (res) => {
              if (res.status === 202) {
                const data = await res.json();
                setApprovalPending(true);
                startApprovalPoll(tok, String(data.requestId || ""));
                return;
              }
              if (res.status === 429) {
                setRateLimited(true);
                handleRejectedAuth(tok);
                return;
              }
              handleRejectedAuth(tok);
            })
            .catch(() => handleRejectedAuth(tok));
          return;
        }
        if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = window.setTimeout(() => openSocket(tok, getDeviceSecret()), 1000);
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === "state:snapshot") setState(msg.payload);
        else if (msg.type === "state:media") setState((s) => ({ ...s, media: msg.payload }));
        else if (msg.type === "state:tabs")
          setState((s) => ({ ...s, tabs: msg.payload.tabs, popupCount: msg.payload.popupCount }));
        else if (msg.type === "state:audio") setState((s) => ({ ...s, audio: msg.payload }));
        else if (msg.type === "state:sleep_timer") setState((s) => ({ ...s, sleepTimer: msg.payload }));
        else if (msg.type === "state:extension")
          setState((s) => ({ ...s, extensionConnected: msg.payload.connected }));
        else if (msg.type === "state:windows") setWindows(msg.payload.windows || []);
        else if (msg.type === "state:clipboard") setClipboardText(String(msg.payload.text ?? ""));
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deviceId, handleRejectedAuth],
  );

  const startApprovalPoll = useCallback(
    (tok: string, requestId: string) => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      if (!requestId) return;
      pollTimerRef.current = window.setInterval(() => {
        void fetch(`/api/auth/status?request_id=${encodeURIComponent(requestId)}`)
          .then(async (res) => {
            const data = await res.json();
            if (res.ok && data.status === "approved") {
              if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
              const sec = String(data.deviceSecret || "");
              if (sec) {
                persistDeviceSecret(sec);
                deviceSecretRef.current = sec;
                setDeviceSecret(sec);
              }
              setApprovalPending(false);
              setApprovalDenied(false);
              openSocket(tok, sec);
            } else if (res.status === 403 || data.status === "denied") {
              if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
              handleRejectedAuth(tok, true);
            }
          })
          .catch(() => undefined);
      }, 1200);
    },
    [handleRejectedAuth, openSocket],
  );

  const verifyAndConnect = useCallback(
    (tok: string, sec: string) => {
      if (!tok) return;
      const qs = new URLSearchParams({
        pin: tok,
        device_id: deviceId,
        device_name: getDeviceName(),
      });
      if (sec) qs.set("device_secret", sec);
      void fetch(`/api/auth/check?${qs.toString()}`)
        .then(async (res) => {
          if (res.status === 200) {
            const data = await res.json();
            const nextSec = String(data.deviceSecret || sec || "");
            if (nextSec) {
              persistDeviceSecret(nextSec);
              deviceSecretRef.current = nextSec;
              setDeviceSecret(nextSec);
            }
            setAuthError(false);
            setApprovalPending(false);
            setRateLimited(false);
            openSocket(tok, nextSec);
            return;
          }
          if (res.status === 202) {
            const data = await res.json();
            setApprovalPending(true);
            setApprovalDenied(false);
            startApprovalPoll(tok, String(data.requestId || ""));
            return;
          }
          if (res.status === 429) {
            setRateLimited(true);
            handleRejectedAuth(tok);
            return;
          }
          handleRejectedAuth(tok);
        })
        .catch(() => {
          openSocket(tok, sec);
        });
    },
    [deviceId, handleRejectedAuth, openSocket, startApprovalPoll],
  );

  useEffect(() => {
    if (!token) return;
    verifyAndConnect(token, deviceSecretRef.current);
    const onVis = () => {
      if (document.visibilityState === "visible") {
        verifyAndConnect(token, deviceSecretRef.current);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pageshow", onVis);
    return () => {
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pageshow", onVis);
      wsRef.current?.close();
    };
  }, [token, verifyAndConnect]);

  const send = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type, payload }));
    }
  }, []);

  const updateToken = useCallback((newToken: string) => {
    persistAuthToken(newToken);
    setAuthError(false);
    setApprovalDenied(false);
    setRateLimited(false);
    setToken(newToken);
  }, []);

  const cancelApproval = useCallback(() => {
    if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    setApprovalPending(false);
    if (token) invalidateAuthToken(token);
    setToken("");
  }, [token]);

  return {
    token,
    deviceId,
    deviceSecret,
    authError,
    approvalPending,
    approvalDenied,
    rateLimited,
    updateToken,
    cancelApproval,
    connected,
    state,
    windows,
    clipboardText,
    send,
  };
}
