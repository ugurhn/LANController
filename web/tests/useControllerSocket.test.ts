import { describe, it, expect, beforeEach } from "vitest";
import { persistAuthToken, resolveAuthToken } from "../src/hooks/useControllerSocket";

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
});
