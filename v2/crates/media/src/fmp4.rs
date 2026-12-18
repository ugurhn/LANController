/// Pure-Rust Annex-B H.264 parser and ISO BMFF fragmented MP4 (fMP4) muxer.
/// Produces initialization segments (`ftyp` + `moov`) and per-frame media segments
/// (`moof` + `mdat`) compatible with browser MediaSource / ManagedMediaSource APIs.

pub fn parse_annexb_nals(data: &[u8]) -> Vec<&[u8]> {
    let mut starts: Vec<(usize, usize)> = Vec::new();
    let mut i = 0usize;
    let len = data.len();
    while i + 3 <= len {
        if data[i] == 0 && data[i + 1] == 0 {
            if data[i + 2] == 1 {
                starts.push((i, i + 3));
                i += 3;
                continue;
            }
            if i + 4 <= len && data[i + 2] == 0 && data[i + 3] == 1 {
                starts.push((i, i + 4));
                i += 4;
                continue;
            }
        }
        i += 1;
    }

    let mut nals = Vec::with_capacity(starts.len());
    for (idx, &(_, payload_start)) in starts.iter().enumerate() {
        let end = if idx + 1 < starts.len() {
            starts[idx + 1].0
        } else {
            len
        };
        let mut nal = &data[payload_start..end];
        while let Some(&0) = nal.last() {
            // Preserve trailing zero bytes only if part of slice; trim padding zeroes before EOF/start code
            if nal.len() <= 1 {
                break;
            }
            nal = &nal[..nal.len() - 1];
        }
        if !nal.is_empty() {
            nals.push(nal);
        }
    }
    nals
}

pub struct ParsedAccessUnit {
    pub avcc_sample: Vec<u8>,
    pub sps: Option<Vec<u8>>,
    pub pps: Option<Vec<u8>>,
    pub is_keyframe: bool,
}

/// Converts an Annex-B H.264 access unit into 4-byte length-prefixed AVCC format,
/// extracting SPS/PPS NAL units and identifying IDR keyframes.
pub fn annexb_to_avcc(data: &[u8]) -> ParsedAccessUnit {
    let nals = parse_annexb_nals(data);
    let mut avcc = Vec::with_capacity(data.len() + 16);
    let mut sps = None;
    let mut pps = None;
    let mut is_keyframe = false;

    for nal in nals {
        if nal.is_empty() {
            continue;
        }
        let nal_type = nal[0] & 0x1F;
        match nal_type {
            7 => sps = Some(nal.to_vec()),
            8 => pps = Some(nal.to_vec()),
            9 => continue, // AUD not needed in fMP4 AVCC samples
            5 => {
                is_keyframe = true;
                let sz = nal.len() as u32;
                avcc.extend_from_slice(&sz.to_be_bytes());
                avcc.extend_from_slice(nal);
            }
            _ => {
                let sz = nal.len() as u32;
                avcc.extend_from_slice(&sz.to_be_bytes());
                avcc.extend_from_slice(nal);
            }
        }
    }

    ParsedAccessUnit {
        avcc_sample: avcc,
        sps,
        pps,
        is_keyframe,
    }
}

pub fn avc1_codec_string(sps: &[u8]) -> String {
    if sps.len() >= 4 {
        format!("avc1.{:02x}{:02x}{:02x}", sps[1], sps[2], sps[3])
    } else {
        "avc1.42e01f".to_string()
    }
}

fn write_box(out: &mut Vec<u8>, box_type: &[u8; 4], payload: &[u8]) {
    let size = (8 + payload.len()) as u32;
    out.extend_from_slice(&size.to_be_bytes());
    out.extend_from_slice(box_type);
    out.extend_from_slice(payload);
}

fn write_full_box(out: &mut Vec<u8>, box_type: &[u8; 4], version: u8, flags: u32, payload: &[u8]) {
    let size = (12 + payload.len()) as u32;
    out.extend_from_slice(&size.to_be_bytes());
    out.extend_from_slice(box_type);
    let vf = ((version as u32) << 24) | (flags & 0x00FF_FFFF);
    out.extend_from_slice(&vf.to_be_bytes());
    out.extend_from_slice(payload);
}

fn build_avcc_box(sps: &[u8], pps: &[u8]) -> Vec<u8> {
    let profile = *sps.get(1).unwrap_or(&0x42);
    let compat = *sps.get(2).unwrap_or(&0xE0);
    let level = *sps.get(3).unwrap_or(&0x1F);

    let mut payload = Vec::with_capacity(11 + sps.len() + pps.len());
    payload.push(1); // configurationVersion
    payload.push(profile); // AVCProfileIndication
    payload.push(compat); // profile_compatibility
    payload.push(level); // AVCLevelIndication
    payload.push(0xFF); // lengthSizeMinusOne = 3 (4-byte NAL lengths)
    payload.push(0xE1); // numOfSequenceParameterSets = 1
    payload.extend_from_slice(&(sps.len() as u16).to_be_bytes());
    payload.extend_from_slice(sps);
    payload.push(1); // numOfPictureParameterSets = 1
    payload.extend_from_slice(&(pps.len() as u16).to_be_bytes());
    payload.extend_from_slice(pps);

    let mut out = Vec::new();
    write_box(&mut out, b"avcC", &payload);
    out
}

pub struct Fmp4Muxer {
    width: u16,
    height: u16,
    timescale: u32,
    sps: Vec<u8>,
    pps: Vec<u8>,
    sequence_number: u32,
    base_decode_time: u64,
}

impl Fmp4Muxer {
    pub fn new(width: u32, height: u32, timescale: u32, sps: Vec<u8>, pps: Vec<u8>) -> Self {
        Self {
            width: width.clamp(2, u16::MAX as u32) as u16,
            height: height.clamp(2, u16::MAX as u32) as u16,
            timescale: timescale.max(1),
            sps,
            pps,
            sequence_number: 1,
            base_decode_time: 0,
        }
    }

    pub fn codec_string(&self) -> String {
        avc1_codec_string(&self.sps)
    }

    pub fn mime_type(&self) -> String {
        format!("video/mp4; codecs=\"{}\"", self.codec_string())
    }

    pub fn build_init_segment(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(640);

        // ftyp
        let mut ftyp = Vec::with_capacity(20);
        ftyp.extend_from_slice(b"isom");
        ftyp.extend_from_slice(&512u32.to_be_bytes());
        ftyp.extend_from_slice(b"isom");
        ftyp.extend_from_slice(b"iso6");
        ftyp.extend_from_slice(b"avc1");
        ftyp.extend_from_slice(b"mp41");
        write_box(&mut out, b"ftyp", &ftyp);

        // moov
        let mut moov = Vec::new();

        // mvhd (version 0)
        let mut mvhd = Vec::with_capacity(96);
        mvhd.extend_from_slice(&0u32.to_be_bytes()); // creation_time
        mvhd.extend_from_slice(&0u32.to_be_bytes()); // modification_time
        mvhd.extend_from_slice(&self.timescale.to_be_bytes());
        mvhd.extend_from_slice(&0u32.to_be_bytes()); // duration
        mvhd.extend_from_slice(&0x0001_0000u32.to_be_bytes()); // rate 1.0
        mvhd.extend_from_slice(&0x0100u16.to_be_bytes()); // volume 1.0
        mvhd.extend_from_slice(&[0u8; 10]); // reserved
        let identity_matrix: [u32; 9] = [
            0x0001_0000, 0, 0,
            0, 0x0001_0000, 0,
            0, 0, 0x4000_0000,
        ];
        for v in identity_matrix {
            mvhd.extend_from_slice(&v.to_be_bytes());
        }
        mvhd.extend_from_slice(&[0u8; 24]); // pre_defined
        mvhd.extend_from_slice(&2u32.to_be_bytes()); // next_track_ID
        write_full_box(&mut moov, b"mvhd", 0, 0, &mvhd);

        // trak
        let mut trak = Vec::new();

        // tkhd (version 0, flags = 3 enabled | in_movie)
        let mut tkhd = Vec::with_capacity(80);
        tkhd.extend_from_slice(&0u32.to_be_bytes()); // creation
        tkhd.extend_from_slice(&0u32.to_be_bytes()); // modification
        tkhd.extend_from_slice(&1u32.to_be_bytes()); // track_ID
        tkhd.extend_from_slice(&0u32.to_be_bytes()); // reserved
        tkhd.extend_from_slice(&0u32.to_be_bytes()); // duration
        tkhd.extend_from_slice(&[0u8; 8]); // reserved
        tkhd.extend_from_slice(&0u16.to_be_bytes()); // layer
        tkhd.extend_from_slice(&0u16.to_be_bytes()); // alternate_group
        tkhd.extend_from_slice(&0u16.to_be_bytes()); // volume
        tkhd.extend_from_slice(&0u16.to_be_bytes()); // reserved
        for v in identity_matrix {
            tkhd.extend_from_slice(&v.to_be_bytes());
        }
        tkhd.extend_from_slice(&((self.width as u32) << 16).to_be_bytes());
        tkhd.extend_from_slice(&((self.height as u32) << 16).to_be_bytes());
        write_full_box(&mut trak, b"tkhd", 0, 3, &tkhd);

        // mdia
        let mut mdia = Vec::new();

        // mdhd
        let mut mdhd = Vec::with_capacity(20);
        mdhd.extend_from_slice(&0u32.to_be_bytes());
        mdhd.extend_from_slice(&0u32.to_be_bytes());
        mdhd.extend_from_slice(&self.timescale.to_be_bytes());
        mdhd.extend_from_slice(&0u32.to_be_bytes());
        mdhd.extend_from_slice(&0x55C4u16.to_be_bytes()); // 'und'
        mdhd.extend_from_slice(&0u16.to_be_bytes());
        write_full_box(&mut mdia, b"mdhd", 0, 0, &mdhd);

        // hdlr
        let mut hdlr = Vec::with_capacity(32);
        hdlr.extend_from_slice(&0u32.to_be_bytes()); // pre_defined
        hdlr.extend_from_slice(b"vide");
        hdlr.extend_from_slice(&[0u8; 12]);
        hdlr.extend_from_slice(b"VideoHandler\0");
        write_full_box(&mut mdia, b"hdlr", 0, 0, &hdlr);

        // minf
        let mut minf = Vec::new();
        let vmhd = [0u8; 8];
        write_full_box(&mut minf, b"vmhd", 0, 1, &vmhd);

        // dinf -> dref -> url
        let mut url_box = Vec::new();
        write_full_box(&mut url_box, b"url ", 0, 1, &[]);
        let mut dref = Vec::new();
        dref.extend_from_slice(&1u32.to_be_bytes());
        dref.extend_from_slice(&url_box);
        let mut dref_box = Vec::new();
        write_full_box(&mut dref_box, b"dref", 0, 0, &dref);
        write_box(&mut minf, b"dinf", &dref_box);

        // stbl
        let mut stbl = Vec::new();

        // avc1 visual sample entry
        let mut avc1 = Vec::with_capacity(128);
        avc1.extend_from_slice(&[0u8; 6]); // reserved
        avc1.extend_from_slice(&1u16.to_be_bytes()); // data_reference_index
        avc1.extend_from_slice(&[0u8; 16]); // pre_defined + reserved
        avc1.extend_from_slice(&self.width.to_be_bytes());
        avc1.extend_from_slice(&self.height.to_be_bytes());
        avc1.extend_from_slice(&0x0048_0000u32.to_be_bytes()); // horizresolution 72 dpi
        avc1.extend_from_slice(&0x0048_0000u32.to_be_bytes()); // vertresolution 72 dpi
        avc1.extend_from_slice(&0u32.to_be_bytes()); // reserved
        avc1.extend_from_slice(&1u16.to_be_bytes()); // frame_count
        avc1.extend_from_slice(&[0u8; 32]); // compressorname
        avc1.extend_from_slice(&0x0018u16.to_be_bytes()); // depth = 24
        avc1.extend_from_slice(&(-1i16).to_be_bytes()); // pre_defined
        avc1.extend_from_slice(&build_avcc_box(&self.sps, &self.pps));

        let mut avc1_box = Vec::new();
        write_box(&mut avc1_box, b"avc1", &avc1);
        let mut stsd = Vec::new();
        stsd.extend_from_slice(&1u32.to_be_bytes());
        stsd.extend_from_slice(&avc1_box);
        write_full_box(&mut stbl, b"stsd", 0, 0, &stsd);

        // Empty sample tables required for fragmented MP4 init segment
        write_full_box(&mut stbl, b"stts", 0, 0, &0u32.to_be_bytes());
        write_full_box(&mut stbl, b"stsc", 0, 0, &0u32.to_be_bytes());
        write_full_box(&mut stbl, b"stsz", 0, 0, &[0u8; 8]);
        write_full_box(&mut stbl, b"stco", 0, 0, &0u32.to_be_bytes());

        write_box(&mut minf, b"stbl", &stbl);
        write_box(&mut mdia, b"minf", &minf);
        write_box(&mut trak, b"mdia", &mdia);
        write_box(&mut moov, b"trak", &trak);

        // mvex -> trex
        let mut trex = Vec::with_capacity(20);
        trex.extend_from_slice(&1u32.to_be_bytes()); // track_ID
        trex.extend_from_slice(&1u32.to_be_bytes()); // default_sample_description_index
        trex.extend_from_slice(&0u32.to_be_bytes()); // default_sample_duration
        trex.extend_from_slice(&0u32.to_be_bytes()); // default_sample_size
        trex.extend_from_slice(&0u32.to_be_bytes()); // default_sample_flags
        let mut mvex = Vec::new();
        write_full_box(&mut mvex, b"trex", 0, 0, &trex);
        write_box(&mut moov, b"mvex", &mvex);

        write_box(&mut out, b"moov", &moov);
        out
    }

    pub fn build_media_segment(
        &mut self,
        avcc_sample: &[u8],
        is_keyframe: bool,
        duration_ticks: u32,
    ) -> Vec<u8> {
        let dur = duration_ticks.max(1);
        let sample_flags: u32 = if is_keyframe { 0x0200_0000 } else { 0x0101_0000 };

        // Precompute exact moof size so trun data_offset points right to mdat payload
        let mut mfhd = Vec::new();
        write_full_box(&mut mfhd, b"mfhd", 0, 0, &self.sequence_number.to_be_bytes());

        // tfhd flags = default-base-is-moof (0x020000)
        let mut tfhd_payload = Vec::with_capacity(4);
        tfhd_payload.extend_from_slice(&1u32.to_be_bytes()); // track_ID
        let mut tfhd = Vec::new();
        write_full_box(&mut tfhd, b"tfhd", 0, 0x020000, &tfhd_payload);

        // tfdt version 1 (64-bit baseMediaDecodeTime)
        let mut tfdt = Vec::new();
        write_full_box(&mut tfdt, b"tfdt", 1, 0, &self.base_decode_time.to_be_bytes());

        // trun flags: data_offset (0x001) | duration (0x100) | size (0x200) | flags (0x400)
        let trun_flags = 0x000701u32;
        let build_trun = |data_offset: i32| -> Vec<u8> {
            let mut p = Vec::with_capacity(20);
            p.extend_from_slice(&1u32.to_be_bytes()); // sample_count
            p.extend_from_slice(&data_offset.to_be_bytes());
            p.extend_from_slice(&dur.to_be_bytes());
            p.extend_from_slice(&(avcc_sample.len() as u32).to_be_bytes());
            p.extend_from_slice(&sample_flags.to_be_bytes());
            let mut box_bytes = Vec::new();
            write_full_box(&mut box_bytes, b"trun", 0, trun_flags, &p);
            box_bytes
        };

        let trun_placeholder = build_trun(0);
        let traf_len = 8 + tfhd.len() + tfdt.len() + trun_placeholder.len();
        let moof_len = 8 + mfhd.len() + traf_len;
        let data_offset = (moof_len + 8) as i32; // +8 for mdat box header

        let mut traf_payload = Vec::with_capacity(traf_len);
        traf_payload.extend_from_slice(&tfhd);
        traf_payload.extend_from_slice(&tfdt);
        traf_payload.extend_from_slice(&build_trun(data_offset));
        let mut traf = Vec::new();
        write_box(&mut traf, b"traf", &traf_payload);

        let mut moof_payload = Vec::with_capacity(moof_len);
        moof_payload.extend_from_slice(&mfhd);
        moof_payload.extend_from_slice(&traf);

        let mut out = Vec::with_capacity(moof_len + 8 + avcc_sample.len());
        write_box(&mut out, b"moof", &moof_payload);
        write_box(&mut out, b"mdat", avcc_sample);

        self.sequence_number += 1;
        self.base_decode_time += dur as u64;
        out
    }
}
