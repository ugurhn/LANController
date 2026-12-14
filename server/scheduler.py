from __future__ import annotations

import asyncio
from typing import Awaitable, Callable, Literal
from server.protocol import SleepTimerState


class SleepTimerScheduler:
    def __init__(
        self,
        on_expire: Callable[[str], Awaitable[None]],
        on_tick: Callable[[SleepTimerState], Awaitable[None]],
    ) -> None:
        self._on_expire = on_expire
        self._on_tick = on_tick
        self._task: asyncio.Task | None = None
        self.state = SleepTimerState()

    async def start(self, seconds: int, action: Literal["monitor_off", "lock", "sleep"] = "monitor_off") -> None:
        await self.cancel(notify=False)
        self.state = SleepTimerState(active=True, remainingSeconds=max(1, seconds), action=action)
        await self._on_tick(self.state)
        self._task = asyncio.create_task(self._loop())

    async def cancel(self, notify: bool = True) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None
        self.state = SleepTimerState(active=False, remainingSeconds=0, action=self.state.action)
        if notify:
            await self._on_tick(self.state)

    async def _loop(self) -> None:
        try:
            while self.state.remainingSeconds > 0:
                await asyncio.sleep(1)
                self.state.remainingSeconds -= 1
                await self._on_tick(self.state)
            action = self.state.action
            self.state.active = False
            await self._on_tick(self.state)
            await self._on_expire(action)
        except asyncio.CancelledError:
            raise
