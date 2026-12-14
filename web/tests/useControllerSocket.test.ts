import { describe, it, expect, beforeEach } from "vitest";
import { resolveAuthToken } from "../src/hooks/useControllerSocket";

describe("PWA Auth Token Persistence", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("extracts token from query param and persists to localStorage", () => {
    const tok = resolveAuthToken("?token=abc-xyz");
    expect(tok).toBe("abc-xyz");
    expect(localStorage.getItem("lc_device_token")).toBe("abc-xyz");
  });

  it("falls back to localStorage when launched from Home Screen", () => {
    localStorage.setItem("lc_device_token", "saved-tok");
    expect(resolveAuthToken("")).toBe("saved-tok");
  });
});
