import { describe, it, expect, beforeEach } from "vitest";
import {
  clearDeviceSecret,
  getDeviceSecret,
  getOrCreateDeviceId,
  invalidateAuthToken,
  persistAuthToken,
  persistDeviceSecret,
  resolveAuthToken,
} from "../src/hooks/useControllerSocket";

describe("PWA Auth Token Persistence", () => {
  beforeEach(() => {
    localStorage.clear();
    document.cookie = "lc_token=; Max-Age=0; path=/";
  });

  it("extracts token from query param and persists to localStorage and cookie", () => {
    const tok = resolveAuthToken("?token=482910");
    expect(tok).toBe("482910");
    expect(localStorage.getItem("lc_device_token")).toBe("482910");
    expect(document.cookie).toContain("lc_token=482910");
  });

  it("falls back to localStorage or cookie when launched from Home Screen", () => {
    persistAuthToken("918273");
    localStorage.clear();
    expect(resolveAuthToken("")).toBe("918273");
  });

  it("ignores stale baked-in Home Screen query token after invalidation and uses new PIN", () => {
    // Old Home Screen bookmark opens with ?token=111111, which server rejected
    invalidateAuthToken("111111", "?token=111111");
    expect(resolveAuthToken("?token=111111")).toBe("");

    // User types new PIN 222222; next Home Screen launch still passes ?token=111111 in start_url
    persistAuthToken("222222");
    expect(resolveAuthToken("?token=111111")).toBe("222222");
  });

  it("persists device id and device secret for PC approval", () => {
    const id1 = getOrCreateDeviceId();
    const id2 = getOrCreateDeviceId();
    expect(id1.length).toBeGreaterThan(8);
    expect(id2).toBe(id1);

    persistDeviceSecret("sec-xyz-123");
    expect(getDeviceSecret()).toBe("sec-xyz-123");
    clearDeviceSecret();
    expect(getDeviceSecret()).toBe("");
  });
});
