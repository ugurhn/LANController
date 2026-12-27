import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TabsView } from "../src/components/TabsView";
import { SystemView } from "../src/components/SystemView";
import { TrackpadView } from "../src/components/TrackpadView";
import { ScreenView } from "../src/components/ScreenView";
import { SettingsModal } from "../src/components/SettingsModal";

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

  it("triggers right-click once on crisp two-finger tap and cancels it when scrolling", () => {
    const send = vi.fn();
    render(<TrackpadView token="tok" windows={[]} send={send} locale="en" />);
    const pad = screen.getByText(/TRACKPAD/i).parentElement!;
    pad.setPointerCapture = vi.fn();

    // Crisp 2-finger tap -> exactly one right click, no left click
    send.mockClear();
    fireEvent.pointerDown(pad, { pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerDown(pad, { pointerId: 2, clientX: 70, clientY: 50 });
    fireEvent.pointerUp(pad, { pointerId: 2, clientX: 70, clientY: 50 });
    fireEvent.pointerUp(pad, { pointerId: 1, clientX: 50, clientY: 50 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("input:mouse_click", { button: "right" });

    // 2-finger scroll (>=10px centroid movement) -> scrolls and does NOT right click
    send.mockClear();
    fireEvent.pointerDown(pad, { pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerDown(pad, { pointerId: 2, clientX: 70, clientY: 50 });
    fireEvent.pointerMove(pad, { pointerId: 1, clientX: 50, clientY: 80 });
    fireEvent.pointerMove(pad, { pointerId: 2, clientX: 70, clientY: 80 });
    fireEvent.pointerUp(pad, { pointerId: 2, clientX: 70, clientY: 80 });
    fireEvent.pointerUp(pad, { pointerId: 1, clientX: 50, clientY: 80 });
    expect(send).toHaveBeenCalledWith("input:scroll", expect.anything());
    expect(send).not.toHaveBeenCalledWith("input:mouse_click", expect.anything());
  });

  it("accumulates sub-pixel moves, suppresses tap-click while dragLock is on, and releases on unmount", () => {
    const send = vi.fn();
    const { unmount } = render(
      <TrackpadView token="tok" windows={[]} sensitivity={0.5} send={send} locale="en" />,
    );
    const pad = screen.getByText(/TRACKPAD/i).parentElement!;
    pad.setPointerCapture = vi.fn();

    // Engage Drag lock
    fireEvent.click(screen.getByRole("button", { name: /^Drag$/i }));
    expect(send).toHaveBeenCalledWith("input:mouse_down", { button: "left" });

    // Light tap on pad while dragLock is ON must NOT emit mouse_click (would drop drag!)
    send.mockClear();
    fireEvent.pointerDown(pad, { pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(pad, { pointerId: 1, clientX: 50, clientY: 50 });
    expect(send).not.toHaveBeenCalledWith("input:mouse_click", expect.anything());

    // Two small 1px moves at 0.5 sensitivity accumulate to dx: 1 (previously dropped to 0!)
    fireEvent.pointerDown(pad, { pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(pad, { pointerId: 1, clientX: 51, clientY: 50 });
    fireEvent.pointerMove(pad, { pointerId: 1, clientX: 52, clientY: 50 });
    fireEvent.pointerUp(pad, { pointerId: 1, clientX: 52, clientY: 50 });
    expect(send).toHaveBeenCalledWith("input:mouse_move", { dx: 1, dy: 0 });

    // Unmounting while dragLock is held must release left mouse button
    send.mockClear();
    unmount();
    expect(send).toHaveBeenCalledWith("input:mouse_up", { button: "left" });
  });

  it("never triggers drag on rapid tap-then-move; only the explicit Drag button engages mouse_down", () => {
    const send = vi.fn();
    render(<TrackpadView token="tok" windows={[]} sensitivity={2.0} send={send} locale="en" />);
    const pad = screen.getByText(/TRACKPAD/i).parentElement!;
    pad.setPointerCapture = vi.fn();

    // Quick tap followed immediately by moving cursor must NEVER press mouse_down
    fireEvent.pointerDown(pad, { pointerId: 1, clientX: 40, clientY: 40 });
    fireEvent.pointerUp(pad, { pointerId: 1, clientX: 40, clientY: 40 });
    expect(send).toHaveBeenCalledWith("input:mouse_click", { button: "left" });

    send.mockClear();
    fireEvent.pointerDown(pad, { pointerId: 2, clientX: 40, clientY: 40 });
    fireEvent.pointerMove(pad, { pointerId: 2, clientX: 60, clientY: 50 });
    fireEvent.pointerUp(pad, { pointerId: 2, clientX: 60, clientY: 50 });
    expect(send).toHaveBeenCalledWith("input:mouse_move", { dx: 40, dy: 20 });
    expect(send).not.toHaveBeenCalledWith("input:mouse_down", expect.anything());
    expect(send).not.toHaveBeenCalledWith("input:mouse_up", expect.anything());
  });

  it("expands trackpad to fullscreen with bottom click, drag, and keyboard toggle controls", () => {
    const send = vi.fn();
    render(<TrackpadView token="tok" windows={[]} sensitivity={2.0} send={send} locale="en" />);

    fireEvent.click(screen.getByRole("button", { name: /Expand Trackpad/i }));
    expect(screen.getByRole("button", { name: /Exit Fullscreen/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Left Click/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Right Click/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Drag$/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Live Keyboard/i }));
    const kb = screen.getByPlaceholderText(/Live Keyboard/i);
    fireEvent.change(kb, { target: { value: "a" } });
    expect(send).toHaveBeenCalledWith("input:text", { text: "a" });

    fireEvent.click(screen.getByRole("button", { name: /Exit Fullscreen/i }));
    expect(screen.getByRole("button", { name: /Expand Trackpad/i })).toBeInTheDocument();
  });

  it("focuses Opera on header click, switches Opera tabs, and collapses sections without duplicate Eye toggle", () => {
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
        windows={[{ hwnd: 99, title: "Antigravity Workspace", active: true, process: "Antigravity" }]}
        popupCount={0}
        showOperaTabs={true}
        showDesktopWindows={true}
        send={send}
        locale="en"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Opera GX Tabs/i }));
    expect(send).toHaveBeenCalledWith("system:focus_opera");
    fireEvent.click(screen.getByText("YouTube"));
    expect(send).toHaveBeenCalledWith("tabs:switch", { tabId: 7 });
    fireEvent.click(screen.getByText("Antigravity Workspace"));
    expect(send).toHaveBeenCalledWith("system:window_focus", { hwnd: 99 });
    expect(screen.queryByRole("button", { name: /Hide/i })).not.toBeInTheDocument();
  });

  it("renders SettingsModal and adjusts trackpad sensitivity", () => {
    const onSens = vi.fn();
    render(
      <SettingsModal
        open={true}
        onClose={vi.fn()}
        sensitivity={1.8}
        onChangeSensitivity={onSens}
        showOperaTabs={true}
        showDesktopWindows={true}
        onToggleShowOpera={vi.fn()}
        onToggleShowDesktop={vi.fn()}
        locale="en"
        onToggleLocale={vi.fn()}
      />,
    );
    const slider = screen.getByLabelText(/Trackpad Sensitivity/i);
    fireEvent.change(slider, { target: { value: "2.8" } });
    expect(onSens).toHaveBeenCalledWith(2.8);
  });

  it("renders ScreenView with Live Keyboard, Cinema Mode ±10s transport, unified Settings sheet, and Screen Lock", () => {
    localStorage.clear();
    const send = vi.fn();
    render(<ScreenView token="tok" send={send} locale="en" sensitivity={2.0} mediaPaused={false} />);
    expect(screen.getByRole("button", { name: /Cinema Mode/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Audio Off/i })).toBeInTheDocument();
    const kb = screen.getByLabelText(/Live Keyboard/i);
    fireEvent.focus(kb);
    fireEvent.change(kb, { target: { value: "m" } });
    expect(send).toHaveBeenCalledWith("input:text", { text: "m" });
    fireEvent.change(kb, { target: { value: "me" } });
    expect(send).toHaveBeenCalledWith("input:text", { text: "e" });
    fireEvent.change(kb, { target: { value: "m" } });
    expect(send).toHaveBeenCalledWith("input:hotkey", { keys: ["backspace"] });
    fireEvent.keyDown(kb, { key: "Backspace" });
    expect(send).toHaveBeenCalledWith("input:hotkey", { keys: ["backspace"] });
    fireEvent.keyDown(kb, { key: "Enter" });
    expect(send).toHaveBeenCalledWith("input:hotkey", { keys: ["enter"] });

    // Unified settings sheet holds presets, codec/quality, FPS, and display/input options
    fireEvent.click(screen.getByRole("button", { name: /Quality Settings/i }));
    expect(screen.getByText(/Full HD/i)).toBeInTheDocument();
    const qSlider = screen.getByLabelText(/JPEG Quality/i);
    fireEvent.change(qSlider, { target: { value: "95" } });
    expect(screen.getByText(/95%/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /60 FPS/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Close/i }));

    // Mouse mode defaults to Pad and cycles cleanly between Pad -> Touch -> Off
    const mouseBtn = screen.getByRole("button", { name: /Mouse: Pad/i });
    fireEvent.click(mouseBtn);
    expect(screen.getByRole("button", { name: /Mouse: Touch/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Mouse: Touch/i }));
    expect(screen.getByRole("button", { name: /Mouse: Off/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Left Click/i })).not.toBeInTheDocument();
    expect(localStorage.getItem("lc_screen_mouse_mode")).toBe("off");

    // Enter Netflix-style Cinema Mode -> center button reflects mediaPaused=false (Pause) and toggles to Play
    fireEvent.click(screen.getByRole("button", { name: /Cinema Mode/i }));
    expect(screen.getByRole("button", { name: /Exit Full/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Rotate 90/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Fill/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Seek back 10s/i }));
    expect(send).toHaveBeenCalledWith("media:command", { action: "seekDelta", value: -10 });
    fireEvent.click(screen.getByRole("button", { name: /Seek forward 10s/i }));
    expect(send).toHaveBeenCalledWith("media:command", { action: "seekDelta", value: 10 });
    fireEvent.click(screen.getByRole("button", { name: /^Pause$/i }));
    expect(send).toHaveBeenCalledWith("media:command", { action: "toggle" });
    expect(screen.getByRole("button", { name: /^Play$/i })).toBeInTheDocument();

    // Easy PC volume slider right inside Cinema Mode
    const volSlider = screen.getByRole("slider", { name: /Master Volume/i });
    fireEvent.change(volSlider, { target: { value: "0.42" } });
    expect(send).toHaveBeenCalledWith("audio:master_volume", { value: 0.42 });
    fireEvent.click(screen.getByRole("button", { name: /Master Volume/i }));
    expect(send).toHaveBeenCalledWith("audio:master_mute", { muted: true });

    const lockBtn = screen.getByRole("button", { name: /Lock Screen/i });
    fireEvent.click(lockBtn);
    expect(screen.getByRole("button", { name: /Unlock Screen/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Rotate 90/i })).not.toBeInTheDocument();
  });

  it("pauses /ws/screen on manual pause button and document visibilitychange, and renders canvas surface", () => {
    const origWs = globalThis.WebSocket;
    const origVisDesc = Object.getOwnPropertyDescriptor(document, "visibilityState");
    const sentPayloads: string[] = [];

    class MockScreenWs {
      static OPEN = 1;
      readyState = 1;
      binaryType = "blob";
      onmessage: ((ev: MessageEvent) => void) | null = null;
      send = (data: string) => {
        sentPayloads.push(data);
      };
      close = () => {};
    }

    globalThis.WebSocket = MockScreenWs as unknown as typeof WebSocket;
    try {
      const send = vi.fn();
      const { container } = render(<ScreenView token="tok" send={send} locale="en" sensitivity={2.0} />);
      expect(container.querySelector("canvas")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /Quality Settings/i }));
      const pauseBtn = screen.getByRole("button", { name: /Pause Screen/i });
      fireEvent.click(pauseBtn);
      expect(sentPayloads.some((p) => JSON.parse(p).type === "pause")).toBe(true);
      expect(screen.getByText(/Screen stream paused/i)).toBeInTheDocument();

      const resumeBtn = screen.getAllByRole("button", { name: /Resume Screen/i })[0];
      fireEvent.click(resumeBtn);
      expect(sentPayloads.some((p) => JSON.parse(p).type === "resume")).toBe(true);

      sentPayloads.length = 0;
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      fireEvent(document, new Event("visibilitychange"));
      expect(sentPayloads.some((p) => JSON.parse(p).type === "pause")).toBe(true);

      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      fireEvent(document, new Event("visibilitychange"));
      expect(sentPayloads.some((p) => JSON.parse(p).type === "resume")).toBe(true);
    } finally {
      globalThis.WebSocket = origWs;
      if (origVisDesc) {
        Object.defineProperty(document, "visibilityState", origVisDesc);
      } else {
        delete (document as unknown as Record<string, unknown>).visibilityState;
      }
    }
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
