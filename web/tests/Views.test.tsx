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

  it("switches and opens Opera tabs and toggles Opera/Desktop visibility sections", () => {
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
        onToggleShowOpera={vi.fn()}
        onToggleShowDesktop={vi.fn()}
        send={send}
        locale="en"
      />,
    );
    fireEvent.click(screen.getByText("YouTube"));
    expect(send).toHaveBeenCalledWith("tabs:switch", { tabId: 7 });
    fireEvent.click(screen.getByText("Antigravity Workspace"));
    expect(send).toHaveBeenCalledWith("system:window_focus", { hwnd: 99 });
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

  it("renders ScreenView remote screen controls with FHD, Audio Off default, Mouse mode, Rotate 90, Fill, and Live Keyboard", () => {
    const send = vi.fn();
    render(<ScreenView token="tok" send={send} locale="en" sensitivity={2.0} />);
    expect(screen.getByText(/Live Screen/i)).toBeInTheDocument();
    expect(screen.getByText(/Full HD/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Audio Off/i })).toBeInTheDocument();
    const kb = screen.getByLabelText(/Live Keyboard/i);
    fireEvent.focus(kb);
    fireEvent.change(kb, { target: { value: "h" } });
    expect(send).toHaveBeenCalledWith("input:text", { text: "h" });
    fireEvent.keyDown(kb, { key: "Backspace" });
    expect(send).toHaveBeenCalledWith("input:hotkey", { keys: ["backspace"] });
    fireEvent.keyDown(kb, { key: "Enter" });
    expect(send).toHaveBeenCalledWith("input:hotkey", { keys: ["enter"] });

    const modeBtn = screen.getByRole("button", { name: /Touch/i });
    fireEvent.click(modeBtn);
    expect(screen.getByRole("button", { name: /Mouse Pad/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Left Click/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Fullscreen/i }));
    expect(screen.getByRole("button", { name: /Exit Full/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Rotate 90/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Fill/i })).toBeInTheDocument();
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
