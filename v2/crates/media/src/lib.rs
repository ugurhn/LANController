pub mod audio_capture;
pub mod diagnostics;
pub mod fmp4;
pub mod gpu_h264;
pub mod h264;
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

    #[test]
    fn fmp4_muxer_produces_valid_init_and_media_segments() {
        use super::fmp4::{annexb_to_avcc, avc1_codec_string, Fmp4Muxer};
        // Synthetic Annex-B keyframe: SPS + PPS + IDR slice
        let mut annexb = Vec::new();
        annexb.extend_from_slice(&[0, 0, 0, 1, 0x67, 0x42, 0xE0, 0x1F, 0x8D]);
        annexb.extend_from_slice(&[0, 0, 0, 1, 0x68, 0xCE, 0x3C, 0x80]);
        annexb.extend_from_slice(&[0, 0, 1, 0x65, 0x88, 0x84, 0x00, 0x10]);

        let parsed = annexb_to_avcc(&annexb);
        assert!(parsed.is_keyframe);
        let sps = parsed.sps.unwrap();
        let pps = parsed.pps.unwrap();
        assert_eq!(avc1_codec_string(&sps), "avc1.42e01f");
        assert_eq!(parsed.avcc_sample.len(), 4 + 5);

        let mut muxer = Fmp4Muxer::new(1280, 720, 90_000, sps, pps);
        let init = muxer.build_init_segment();
        assert_eq!(&init[4..8], b"ftyp");
        assert!(init.windows(4).any(|w| w == b"moov"));
        assert!(init.windows(4).any(|w| w == b"avcC"));
        assert!(init.windows(4).any(|w| w == b"mvex"));

        let seg = muxer.build_media_segment(&parsed.avcc_sample, true, 1500);
        assert_eq!(&seg[4..8], b"moof");
        assert!(seg.windows(4).any(|w| w == b"tfdt"));
        assert!(seg.windows(4).any(|w| w == b"mdat"));
    }

    #[test]
    fn bgra_to_nv12_converts_pure_white_and_sizes_correctly() {
        use super::h264::bgra_to_nv12;
        let bgra = vec![255u8; 320 * 180 * 4];
        let mut nv12 = Vec::new();
        bgra_to_nv12(&bgra, 320, 180, 160, 90, &mut nv12);
        assert_eq!(nv12.len(), 160 * 90 * 3 / 2);
        assert_eq!(nv12[0], 235); // limited-range BT.601 Y for white
        assert_eq!(nv12[160 * 90], 128); // neutral U
        assert_eq!(nv12[160 * 90 + 1], 128); // neutral V
    }

    #[test]
    fn mf_h264_encoder_smoke_test() {
        use super::h264::{bgra_to_nv12, MfH264Encoder};
        let mut enc = MfH264Encoder::new(1280, 720, 60, 6000).expect("MF H.264 encoder init");
        let mut nv12 = Vec::new();
        let mut bgra = vec![32u8; 1280 * 720 * 4];
        let mut got_frames = 0usize;
        let mut got_keyframe = false;
        let t0 = std::time::Instant::now();
        for i in 0..30 {
            // Simple moving luma pattern so encoder sees real frame delta
            bgra[i * 4000..i * 4000 + 2000].fill(220);
            bgra_to_nv12(&bgra, 1280, 720, 1280, 720, &mut nv12);
            let outs = enc.encode_nv12(&nv12).expect("encode_nv12");
            for f in outs {
                got_frames += 1;
                if f.is_keyframe {
                    got_keyframe = true;
                }
            }
        }
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        eprintln!(
            "MF_BENCH encoder={} is_hw={} frames={got_frames} keyframe={got_keyframe} total_ms={elapsed_ms:.1} avg_ms={:.2}",
            enc.encoder_name,
            enc.is_hardware(),
            elapsed_ms / 30.0
        );
        assert!(got_frames > 0, "expected at least one H.264 output frame");
        assert!(got_keyframe, "expected keyframe from H.264 encoder");
        assert!(enc.cached_sps.is_some() && enc.cached_pps.is_some(), "expected SPS/PPS");
    }

    #[test]
    fn gpu_zero_copy_h264_smoke_test() {
        use super::gpu_h264::{GpuH264Session, GpuStepResult};
        let mut session = match GpuH264Session::new(0, 1920, 120, 10_000) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("GPU_0COPY_SKIPPED reason={e}");
                return;
            }
        };
        let mut total_ms = 0.0f64;
        let mut got_frames = 0usize;
        let mut got_key = false;
        let mut skipped = 0usize;
        for i in 0..20 {
            match session.grab_and_encode(16, i == 0) {
                Ok(GpuStepResult::Frames { frames, encode_ms, .. }) => {
                    total_ms += encode_ms as f64;
                    for f in frames {
                        got_frames += 1;
                        if f.is_keyframe {
                            got_key = true;
                        }
                    }
                }
                Ok(GpuStepResult::Unchanged { .. }) => skipped += 1,
                Ok(GpuStepResult::Reacquire) => {
                    eprintln!("GPU_0COPY_REACQUIRE at i={i}");
                    break;
                }
                Err(e) => panic!("gpu grab_and_encode error: {e}"),
            }
        }
        let avg = if got_frames > 0 { total_ms / got_frames as f64 } else { 0.0 };
        eprintln!(
            "GPU_0COPY_BENCH encoder={} {}x{} frames={got_frames} key={got_key} skipped={skipped} avg_ms={avg:.2}",
            session.encoder_name(),
            session.width,
            session.height
        );
        assert!(got_frames > 0 || skipped > 0);
    }
}
