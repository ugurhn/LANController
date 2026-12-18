pub mod audio;
pub mod autostart;
pub mod input;
pub mod smtc;

#[cfg(test)]
mod tests {
    use super::audio::{clamp_volume, normalize_process_label};
    use super::input::{build_unicode_inputs, is_noise_window_title, lookup_vk};

    #[test]
    fn volume_and_labels_behave_correctly() {
        assert_eq!(clamp_volume(1.5), 1.0);
        assert_eq!(clamp_volume(-0.2), 0.0);
        assert_eq!(normalize_process_label("opera.exe"), "Opera GX");
        assert_eq!(normalize_process_label("spotify.EXE"), "Spotify");
    }

    #[test]
    fn input_helpers_filter_noise_and_support_turkish_unicode() {
        assert!(is_noise_window_title(""));
        assert!(is_noise_window_title("Program Manager"));
        assert!(!is_noise_window_title("Opera GX"));
        assert_eq!(lookup_vk("enter"), Some(0x0D));
        assert_eq!(lookup_vk("media_play_pause"), Some(0xB3));
        // "ğüşiöç" = 6 BMP chars -> 12 key events (down+up each)
        assert_eq!(build_unicode_inputs("ğüşiöç").len(), 12);
    }
}
