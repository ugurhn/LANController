use lancontroller_core::protocol::MediaState;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};

pub fn read_smtc_state() -> MediaState {
    let result = (|| -> windows::core::Result<MediaState> {
        let mgr = Manager::RequestAsync()?.get()?;
        let session = match mgr.GetCurrentSession() {
            Ok(s) => s,
            Err(_) => return Ok(MediaState::default()),
        };
        let pb = session.GetPlaybackInfo()?;
        let paused = pb.PlaybackStatus()? != Status::Playing;

        let mut title = session
            .SourceAppUserModelId()
            .map(|s| s.to_string_lossy())
            .unwrap_or_else(|_| "System Media".to_string());
        let site = title.clone();

        if let Ok(props_op) = session.TryGetMediaPropertiesAsync() {
            if let Ok(props) = props_op.get() {
                if let Ok(t) = props.Title() {
                    let ts = t.to_string_lossy();
                    if !ts.trim().is_empty() {
                        title = ts;
                    }
                }
            }
        }

        let (current_time, duration) = if let Ok(tl) = session.GetTimelineProperties() {
            let start = tl.StartTime().map(|d| d.Duration as f64 / 10_000_000.0).unwrap_or(0.0);
            let end = tl.EndTime().map(|d| d.Duration as f64 / 10_000_000.0).unwrap_or(0.0);
            let pos = tl.Position().map(|d| d.Duration as f64 / 10_000_000.0).unwrap_or(0.0);
            ((pos - start).max(0.0), (end - start).max(0.0))
        } else {
            (0.0, 0.0)
        };

        Ok(MediaState {
            source: "smtc".to_string(),
            title,
            site,
            paused,
            current_time,
            duration,
            can_seek: duration > 0.0,
            ..MediaState::default()
        })
    })();

    result.unwrap_or_default()
}
