use crate::protocol::SleepTimerState;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::task::JoinHandle;

#[derive(Clone)]
pub struct SleepTimerScheduler {
    task: Arc<Mutex<Option<JoinHandle<()>>>>,
    state: Arc<Mutex<SleepTimerState>>,
}

impl Default for SleepTimerScheduler {
    fn default() -> Self {
        Self::new()
    }
}

impl SleepTimerScheduler {
    pub fn new() -> Self {
        Self {
            task: Arc::new(Mutex::new(None)),
            state: Arc::new(Mutex::new(SleepTimerState::default())),
        }
    }

    pub fn current(&self) -> SleepTimerState {
        self.state.lock().unwrap().clone()
    }

    pub fn start<FTick, FExpire>(&self, seconds: u64, action: String, on_tick: FTick, on_expire: FExpire)
    where
        FTick: Fn(SleepTimerState) + Send + Sync + 'static,
        FExpire: Fn(String) + Send + Sync + 'static,
    {
        self.cancel_internal(false, &on_tick);
        let total = seconds.max(1);
        let st = SleepTimerState {
            active: true,
            remaining_seconds: total,
            action: action.clone(),
        };
        *self.state.lock().unwrap() = st.clone();
        on_tick(st);

        let state_ref = self.state.clone();
        let task_ref = self.task.clone();
        let handle = tokio::spawn(async move {
            let mut remaining = total;
            while remaining > 0 {
                tokio::time::sleep(Duration::from_secs(1)).await;
                remaining = remaining.saturating_sub(1);
                let snap = SleepTimerState {
                    active: remaining > 0,
                    remaining_seconds: remaining,
                    action: action.clone(),
                };
                *state_ref.lock().unwrap() = snap.clone();
                on_tick(snap);
            }
            *task_ref.lock().unwrap() = None;
            on_expire(action);
        });
        *self.task.lock().unwrap() = Some(handle);
    }

    pub fn cancel<FTick>(&self, on_tick: FTick)
    where
        FTick: Fn(SleepTimerState) + Send + Sync + 'static,
    {
        self.cancel_internal(true, &on_tick);
    }

    fn cancel_internal<FTick>(&self, emit: bool, on_tick: &FTick)
    where
        FTick: Fn(SleepTimerState) + Send + Sync + 'static,
    {
        if let Some(handle) = self.task.lock().unwrap().take() {
            handle.abort();
        }
        let idle = SleepTimerState::default();
        *self.state.lock().unwrap() = idle.clone();
        if emit {
            on_tick(idle);
        }
    }
}
