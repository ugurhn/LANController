from __future__ import annotations

import warnings
from comtypes import CoInitialize, CoUninitialize
from pycaw.constants import ERole
from pycaw.pycaw import AudioUtilities
from server.protocol import AudioOutputDevice, AudioSessionInfo, AudioState


def clamp_volume(value: float) -> float:
    return max(0.0, min(1.0, float(value)))


def normalize_process_label(proc_name: str) -> str:
    clean = proc_name.removesuffix(".exe").removesuffix(".EXE")
    if clean.lower() == "opera":
        return "Opera GX"
    return clean[:1].upper() + clean[1:] if clean else "System"


class WindowsAudioEngine:
    def _with_com(self, fn):
        CoInitialize()
        try:
            return fn()
        finally:
            CoUninitialize()

    def get_state(self) -> AudioState:
        def _read():
            master_vol = 1.0
            master_muted = False
            default_id = ""
            try:
                speakers = AudioUtilities.GetSpeakers()
                default_id = speakers.id
                ep = speakers.EndpointVolume
                master_vol = float(ep.GetMasterVolumeLevelScalar())
                master_muted = bool(ep.GetMute())
            except Exception:
                pass

            sessions_out: list[AudioSessionInfo] = []
            seen_pids: set[int] = set()
            try:
                for session in AudioUtilities.GetAllSessions():
                    if not session.Process or session.ProcessId in seen_pids:
                        continue
                    seen_pids.add(session.ProcessId)
                    vol_ctrl = session.SimpleAudioVolume
                    sessions_out.append(
                        AudioSessionInfo(
                            pid=int(session.ProcessId),
                            name=normalize_process_label(session.Process.name()),
                            volume=float(vol_ctrl.GetMasterVolume()),
                            muted=bool(vol_ctrl.GetMute()),
                        )
                    )
            except Exception:
                pass

            outputs_out: list[AudioOutputDevice] = []
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", UserWarning)
                    devices = AudioUtilities.GetAllDevices()
                for dev in devices:
                    if getattr(dev.state, "name", "") == "Active" and dev.id and dev.id.startswith("{0.0.0."):
                        outputs_out.append(
                            AudioOutputDevice(
                                id=dev.id,
                                name=dev.FriendlyName or dev.id,
                                active=(dev.id == default_id),
                            )
                        )
            except Exception:
                pass

            return AudioState(
                masterVolume=master_vol,
                masterMuted=master_muted,
                sessions=sessions_out,
                outputs=outputs_out,
            )

        return self._with_com(_read)

    def set_master_volume(self, value: float) -> None:
        v = clamp_volume(value)

        def _set():
            AudioUtilities.GetSpeakers().EndpointVolume.SetMasterVolumeLevelScalar(v, None)

        self._with_com(_set)

    def set_master_mute(self, muted: bool) -> None:
        def _set():
            AudioUtilities.GetSpeakers().EndpointVolume.SetMute(1 if muted else 0, None)

        self._with_com(_set)

    def set_session_volume(self, pid: int, value: float) -> None:
        v = clamp_volume(value)

        def _set():
            for session in AudioUtilities.GetAllSessions():
                if session.ProcessId == pid:
                    session.SimpleAudioVolume.SetMasterVolume(v, None)

        self._with_com(_set)

    def set_session_mute(self, pid: int, muted: bool) -> None:
        def _set():
            for session in AudioUtilities.GetAllSessions():
                if session.ProcessId == pid:
                    session.SimpleAudioVolume.SetMute(1 if muted else 0, None)

        self._with_com(_set)

    def switch_output_device(self, device_id: str) -> bool:
        def _switch():
            try:
                AudioUtilities.SetDefaultDevice(
                    device_id,
                    roles=[ERole.eConsole, ERole.eMultimedia, ERole.eCommunications],
                )
                return True
            except Exception:
                return False

        return self._with_com(_switch)
