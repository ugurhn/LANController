import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TabsView } from "../src/components/TabsView";
import { SystemView } from "../src/components/SystemView";
import { TrackpadView } from "../src/components/TrackpadView";

describe("TrackpadView, TabsView and SystemView", () => {
  it("toggles Sniper precision mode and sends Unicode text", () => {
    const send = vi.fn();
    render(<TrackpadView token="tok" send={send} />);
    fireEvent.click(screen.getByRole("button", { name: /Hassas/i }));
    expect(screen.getByText(/HASSAS MOD/i)).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/Yaz veya dikte/i);
    fireEvent.change(input, { target: { value: "ğüşiöç film" } });
    fireEvent.click(screen.getByRole("button", { name: /Metni Gönder/i }));
    expect(send).toHaveBeenCalledWith("input:text", { text: "ğüşiöç film" });
  });

  it("does not fire left click after two-finger interaction on trackpad", () => {
    const send = vi.fn();
    render(<TrackpadView token="tok" send={send} />);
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
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /30 dk/i }));
    expect(send).toHaveBeenCalledWith("sleep_timer:start", { seconds: 1800, action: "monitor_off" });
  });
});
