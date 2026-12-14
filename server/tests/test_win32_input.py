import ctypes
from server.win32_input import (
    INPUT,
    KEYEVENTF_KEYUP,
    KEYEVENTF_UNICODE,
    VK_MAP,
    Win32Controller,
    build_unicode_inputs,
    get_clipboard_text,
    is_noise_window_title,
    set_clipboard_text,
)


def test_noise_window_titles_filtered():
    assert is_noise_window_title("Program Manager") is True
    assert is_noise_window_title("NVIDIA GeForce Overlay DT") is True
    assert is_noise_window_title("YouTube - Opera") is False


def test_input_struct_size_matches_win32_abi():
    expected = 40 if ctypes.sizeof(ctypes.c_void_p) == 8 else 28
    assert ctypes.sizeof(INPUT) == expected


def test_build_unicode_inputs_supports_turkish_chars():
    inputs = build_unicode_inputs("ğüşiöçİĞÜŞÖÇ")
    assert len(inputs) == 24
    assert inputs[0].ki.dwFlags == KEYEVENTF_UNICODE
    assert inputs[0].ki.wScan == ord("ğ")
    assert inputs[1].ki.dwFlags == (KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)


def test_mouse_move_and_hotkey_invoke_sender():
    sent = []
    ctrl = Win32Controller(sender=lambda arr: sent.extend(arr))
    ctrl.move_mouse(12, -8)
    assert len(sent) == 1
    assert sent[0].mi.dx == 12
    assert sent[0].mi.dy == -8

    sent.clear()
    ctrl.press_hotkey(["ctrl", "w"])
    assert len(sent) == 4
    assert sent[0].ki.wVk == VK_MAP["ctrl"]
    assert sent[1].ki.wVk == VK_MAP["w"]
    assert sent[2].ki.dwFlags == KEYEVENTF_KEYUP
    assert sent[3].ki.dwFlags == KEYEVENTF_KEYUP

    for k in ("a", "c", "e", "v", "z", "f4", "f5", "up", "down", "left", "right"):
        assert k in VK_MAP


def test_open_opera_extensions_focuses_and_sends_ctrl_shift_e(monkeypatch):
    sent = []
    ctrl = Win32Controller(sender=lambda arr: sent.extend(arr))
    monkeypatch.setattr(ctrl, "focus_opera", lambda: True)
    ok = ctrl.open_opera_extensions()
    assert ok is True
    assert len(sent) == 6
    assert [ev.ki.wVk for ev in sent[:3]] == [VK_MAP["ctrl"], VK_MAP["shift"], VK_MAP["e"]]
    assert [ev.ki.dwFlags for ev in sent[3:]] == [KEYEVENTF_KEYUP, KEYEVENTF_KEYUP, KEYEVENTF_KEYUP]


def test_clipboard_roundtrip_and_paste_prompt():
    sample = "Antigravity Türkçe test: ğüşiöç\nİkinci satır!"
    assert set_clipboard_text(sample) is True
    assert get_clipboard_text() == sample

    sent = []
    ctrl = Win32Controller(sender=lambda arr: sent.extend(arr))
    ok = ctrl.paste_prompt("Sesli prompt\ndetayı", submit=True)
    assert ok is True
    assert get_clipboard_text() == "Sesli prompt\ndetayı"
    # Ctrl+V (4 events) + Enter (2 events)
    assert len(sent) == 6
    assert sent[0].ki.wVk == VK_MAP["ctrl"]
    assert sent[1].ki.wVk == VK_MAP["v"]
    assert sent[4].ki.wVk == VK_MAP["enter"]
