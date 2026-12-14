import asyncio
from server.audio import WindowsAudioEngine, clamp_volume, normalize_process_label
from server.smtc import read_smtc_state


def test_clamp_volume_and_process_label():
    assert clamp_volume(-0.2) == 0.0
    assert clamp_volume(1.5) == 1.0
    assert clamp_volume(0.45) == 0.45
    assert normalize_process_label("opera.exe") == "Opera GX"
    assert normalize_process_label("Discord.exe") == "Discord"


def test_audio_engine_reads_live_state_cleanly():
    engine = WindowsAudioEngine()
    state = engine.get_state()
    assert 0.0 <= state.masterVolume <= 1.0
    assert isinstance(state.sessions, list)
    assert isinstance(state.outputs, list)


def test_smtc_reader_returns_valid_media_state():
    state = asyncio.run(read_smtc_state())
    assert state.source in ("smtc", "none")
