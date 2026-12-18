pub mod audio_capture;
pub mod diagnostics;
pub mod screen;

#[cfg(test)]
mod tests {
    use super::audio_capture::{decode_ulaw, encode_ulaw, float32_to_pcm16, mix_pcm16, resample_stereo_pcm16};
    use super::diagnostics::TelemetryStore;
    use super::screen::{encode_bgra_to_jpeg, fast_hash_bgra};

    #[test]
    fn float32_clamps_without_wraparound() {
        let mut raw = Vec::new();
        for v in [-1.5f32, -0.5, 0.5, 1.8] {
            raw.extend_from_slice(&v.to_le_bytes());
        }
        let pcm = float32_to_pcm16(&raw);
        let s: Vec<i16> = pcm
            .chunks_exact(2)
            .map(|p| i16::from_le_bytes([p[0], p[1]]))
            .collect();
        assert_eq!(s[0], -32767);
        assert!((-16500..=-16200).contains(&s[1]));
        assert!((16200..=16500).contains(&s[2]));
        assert_eq!(s[3], 32767);
    }

    #[test]
    fn ulaw_roundtrip_and_mix_clamp() {
        let mut pcm = Vec::new();
        for v in [0i16, 16000, -16000, 32000] {
            pcm.extend_from_slice(&v.to_le_bytes());
        }
        let enc = encode_ulaw(&pcm);
        assert_eq!(enc.len(), 4);
        assert_eq!(enc[0], 0xFF);
        let dec = decode_ulaw(&enc);
        let s: Vec<i16> = dec
            .chunks_exact(2)
            .map(|p| i16::from_le_bytes([p[0], p[1]]))
            .collect();
        assert!(s[0].abs() < 64);
        assert!((14500..=17500).contains(&s[1]));
        assert!((-17500..=-14500).contains(&s[2]));
        assert!(s[3] > 30000);

        let a = [20000i16.to_le_bytes(), (-25000i16).to_le_bytes()].concat();
        let b = [20000i16.to_le_bytes(), (-15000i16).to_le_bytes()].concat();
        let mixed = mix_pcm16(&a, &b);
        assert_eq!(i16::from_le_bytes([mixed[0], mixed[1]]), 32767);
        assert_eq!(i16::from_le_bytes([mixed[2], mixed[3]]), -32768);
    }

    #[test]
    fn resample_96k_to_48k_halves_frames() {
        let src: Vec<u8> = [0x10u8, 0x00, 0x20, 0x00].repeat(960); // 960 stereo frames @ 96kHz
        let out = resample_stereo_pcm16(&src, 96000, 2, 48000);
        assert_eq!(out.len(), 480 * 4);
        // Verify 2:1 box averaging prevents harsh aliasing
        let pair = [
            1000i16.to_le_bytes(),
            (-1000i16).to_le_bytes(),
            3000i16.to_le_bytes(),
            (-3000i16).to_le_bytes(),
        ]
        .concat();
        let avg = resample_stereo_pcm16(&pair, 96000, 2, 48000);
        assert_eq!(i16::from_le_bytes([avg[0], avg[1]]), 2000);
        assert_eq!(i16::from_le_bytes([avg[2], avg[3]]), -2000);
    }

    #[test]
    fn jpeg_encode_and_hash_skip_work() {
        let bgra = vec![40u8; 320 * 180 * 4];
        let mut bgra2 = bgra.clone();
        bgra2[100] = 200;
        assert_eq!(fast_hash_bgra(&bgra), fast_hash_bgra(&bgra));
        assert_ne!(fast_hash_bgra(&bgra), fast_hash_bgra(&bgra2));

        let (jpeg, w, h) = encode_bgra_to_jpeg(&bgra, 320, 180, 160, 75).unwrap();
        assert!(jpeg.starts_with(&[0xFF, 0xD8, 0xFF]));
        assert_eq!((w, h), (160, 90));

        let store = TelemetryStore::new();
        store.record_screen_frame("DXGI", jpeg.len(), 3.2, w, h);
        store.record_screen_skipped("DXGI");
        let snap = store.snapshot();
        assert_eq!(snap.screen.capture_backend, "DXGI");
        assert_eq!(snap.screen.unchanged_skipped, 1);
    }
}
