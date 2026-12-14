import { useCallback, useEffect, useRef, useState } from "react";
import type { ControllerSnapshot, WindowInfo } from "../types/protocol";

const TOKEN_KEY = "lc_device_token";
const INVALIDATED_KEY = "lc_invalidated_token";
const COOKIE_KEY = "lc_token";

function readCookie(name: string): string {
  const parts = document.cookie.split(";").map((c) => c.trim());
  for (const part of parts) {
    if (part.startsWith(`${name}=`)) {
      return decodeURIComponent(part.slice(name.length + 1));
    }
  }
  return "";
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
  const [connected, setConnected] = useState(false);
  const [authError, setAuthError] = useState(false);
  const [state, setState] = useState<ControllerSnapshot>(DEFAULT_STATE);
  const [windows, setWindows] = useState<WindowInfo[]>([]);
  const [clipboardText, setClipboardText] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

  const handleRejectedAuth = useCallback((badToken: string) => {
    invalidateAuthToken(badToken);
    setAuthError(true);
    setToken("");
  }, []);

  const connect = useCallback(() => {
    if (!token) return;
    if (wsRef.current && wsRef.current.readyState <= WebSocket.OPEN) return;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${window.location.host}/ws/client?token=${encodeURIComponent(token)}`);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      setAuthError(false);
    };
    ws.onclose = (ev) => {
      setConnected(false);
      wsRef.current = null;
      if (ev.code === 4403) {
        handleRejectedAuth(token);
        return;
      }
      if (ev.code === 1006) {
        void fetch(`/api/auth/check?pin=${encodeURIComponent(token)}`)
          .then((res) => {
            if (res.status === 403) {
              handleRejectedAuth(token);
              return;
            }
            if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = window.setTimeout(connect, 900);
          })
          .catch(() => {
            if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = window.setTimeout(connect, 1200);
          });
        return;
      }
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = window.setTimeout(connect, 900);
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
  }, [handleRejectedAuth, token]);

  useEffect(() => {
    connect();
    const onVis = () => {
      if (document.visibilityState === "visible") connect();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pageshow", connect);
    return () => {
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pageshow", connect);
      wsRef.current?.close();
    };
  }, [connect]);

  const send = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type, payload }));
    }
  }, []);

  const updateToken = useCallback((newToken: string) => {
    persistAuthToken(newToken);
    setAuthError(false);
    setToken(newToken);
  }, []);

  return { token, authError, updateToken, connected, state, windows, clipboardText, send };
}
