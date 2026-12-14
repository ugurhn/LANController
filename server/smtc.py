from __future__ import annotations

import asyncio
from server.protocol import MediaState


def _read_smtc_in_clean_thread() -> MediaState:
    async def _query() -> MediaState:
        from winrt.windows.media.control import (
            GlobalSystemMediaTransportControlsSessionManager as Manager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
        )

        mgr = await Manager.request_async()
        session = mgr.get_current_session()
        if not session:
            return MediaState(source="none")
        props = await session.try_get_media_properties_async()
        pb = session.get_playback_info()
        tl = session.get_timeline_properties()
        paused = pb.playback_status != Status.PLAYING
        duration = max(0.0, tl.end_time.total_seconds() - tl.start_time.total_seconds()) if tl else 0.0
        pos = max(0.0, tl.position.total_seconds() - tl.start_time.total_seconds()) if tl else 0.0
        return MediaState(
            source="smtc",
            title=(props.title if props else "") or session.source_app_user_model_id or "System Media",
            site=session.source_app_user_model_id or "Windows",
            paused=paused,
            currentTime=pos,
            duration=duration,
            canSeek=bool(duration > 0),
        )

    return asyncio.run(_query())


async def read_smtc_state() -> MediaState:
    try:
        return await asyncio.to_thread(_read_smtc_in_clean_thread)
    except Exception:
        return MediaState(source="none")
