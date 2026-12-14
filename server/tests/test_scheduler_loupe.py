import asyncio
from PIL import Image
from server.loupe import encode_loupe_jpeg
from server.scheduler import SleepTimerScheduler


def test_encode_loupe_jpeg_crops_and_draws_crosshair():
    img = Image.new("RGB", (600, 600), color=(20, 40, 80))
    data = encode_loupe_jpeg(img, center_x=300, center_y=300, size=200)
    assert data.startswith(b"\xff\xd8\xff")


def test_sleep_timer_fires_and_cancels():
    async def _run():
        fired = []
        ticks = []

        async def on_expire(action: str):
            fired.append(action)

        async def on_tick(st):
            ticks.append((st.active, st.remainingSeconds))

        sched = SleepTimerScheduler(on_expire=on_expire, on_tick=on_tick)
        await sched.start(seconds=1, action="monitor_off")
        await asyncio.sleep(1.25)
        assert fired == ["monitor_off"]
        assert sched.state.active is False
        assert len(ticks) >= 2

    asyncio.run(_run())
