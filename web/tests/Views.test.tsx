import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TabsView } from "../src/components/TabsView";
import { SystemView } from "../src/components/SystemView";
import { TrackpadView } from "../src/components/TrackpadView";

describe("TrackpadView, TabsView and SystemView", () => {
  it("toggles Sniper precision mode, selects target window, and sends multiline prompt", () => {
    const send = vi.fn();
    render(
      <TrackpadView
        token="tok"
        windows={[{ hwnd: 42, title: "Antigravity", active: true, process: "Antigravity" }]}
        send={send}
        locale="tr"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Hassas/i }));
    expect(screen.getByText(/HASSAS MOD/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Antigravity/i }));
    expect(send).toHaveBeenCalledWith("system:window_focus", { hwnd: 42 });

    const input = screen.getByPlaceholderText(/Sesli dikte veya prompt yaz/i);
    fireEvent.change(input, { target: { value: "ğüşiöç film\n2. satır" } });
    fireEvent.click(screen.getByRole("button", { name: /Prompt Gönder/i }));
    expect(send).toHaveBeenCalledWith("input:paste_prompt", {
      text: "ğüşiöç film\n2. satır",
      hwnd: 42,
      submit: true,
    });
  });

  it("renders English UI cleanly when locale is en", () => {
    const send = vi.fn();
    render(<TrackpadView token="tok" windows={[]} send={send} locale="en" />);
    expect(screen.getByPlaceholderText(/Voice dictate or type a prompt/i)).toBeInTheDocument();
  });

  it("does not fire left click after two-finger interaction on trackpad", () => {
    const send = vi.fn();
    render(<TrackpadView token="tok" windows={[]} send={send} locale="en" />);
    const pad = screen.getByText(/TRACKPAD/i).parentElement!;
    pad.setPointerCapture = vi.fn();
    fireEvent.pointerDown(pad, { pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerDown(pad, { pointerId: 2, clientX: 70, clientY: 50 });
    fireEvent.pointerUp(pad, { pointerId: 2, clientX: 70, clientY: 50 });
    fireEvent.pointerUp(pad, { pointerId: 1, clientX: 50, clientY: 50 });
    expect(send).not.toHaveBeenCalledWith("input:mouse_click", expect.anything());
  });

  it("switches and opens Opera tabs", () => {
    const send = vi.fn();
    render(
      <TabsView
        tabs={[
          {
            id: 7,
            title: "YouTube",
            url: "https://youtube.com",
            active: true,
            audible: true,
            muted: false,
            isPopupCandidate: false,
          },
        ]}
        popupCount={0}
        send={send}
        locale="en"
      />,
    );
    fireEvent.click(screen.getByText("YouTube"));
    expect(send).toHaveBeenCalledWith("tabs:switch", { tabId: 7 });
  });

  it("triggers sleep timer start", () => {
    const send = vi.fn();
    render(
      <SystemView
        audio={{ masterVolume: 0.7, masterMuted: false, sessions: [], outputs: [] }}
        sleepTimer={{ active: false, remainingSeconds: 0, action: "monitor_off" }}
        windows={[]}
        send={send}
        locale="en"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /30 m/i }));
    expect(send).toHaveBeenCalledWith("sleep_timer:start", { seconds: 1800, action: "monitor_off" });
  });
});
