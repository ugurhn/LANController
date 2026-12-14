import ctypes
from server.win32_input import (
    INPUT,
    KEYEVENTF_KEYUP,
    KEYEVENTF_UNICODE,
    Win32Controller,
    build_unicode_inputs,
    is_noise_window_title,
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
    assert sent[0].ki.wVk == 0x11
    assert sent[1].ki.wVk == 0x57
    assert sent[2].ki.dwFlags == KEYEVENTF_KEYUP
    assert sent[3].ki.dwFlags == KEYEVENTF_KEYUP
