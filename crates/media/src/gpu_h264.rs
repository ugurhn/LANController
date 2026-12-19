use crate::fmp4::annexb_to_avcc;
use crate::h264::{even_dim, EncodedH264Frame};
use crate::screen::{enumerate_monitors, RawFrameMeta};
use serde_json::json;
use windows::core::{Interface, BOOL};
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_FEATURE_LEVEL_11_0};
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Multithread, ID3D11Texture2D,
    ID3D11VideoContext, ID3D11VideoDevice, ID3D11VideoProcessor, ID3D11VideoProcessorEnumerator,
    ID3D11VideoProcessorInputView, ID3D11VideoProcessorOutputView, D3D11_BIND_RENDER_TARGET,
    D3D11_BIND_SHADER_RESOURCE, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
    D3D11_CREATE_DEVICE_VIDEO_SUPPORT, D3D11_SDK_VERSION, D3D11_TEX2D_VPIV, D3D11_TEX2D_VPOV,
    D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT, D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
    D3D11_VIDEO_PROCESSOR_CONTENT_DESC, D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC,
    D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0, D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC,
    D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0, D3D11_VIDEO_PROCESSOR_STREAM,
    D3D11_VIDEO_USAGE_OPTIMAL_SPEED, D3D11_VPIV_DIMENSION_TEXTURE2D,
    D3D11_VPOV_DIMENSION_TEXTURE2D,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_NV12, DXGI_RATIONAL, DXGI_SAMPLE_DESC,
};
use windows::Win32::Graphics::Dxgi::{
    IDXGIAdapter, IDXGIDevice, IDXGIOutput1, IDXGIOutputDuplication, DXGI_ERROR_WAIT_TIMEOUT,
    DXGI_OUTDUPL_FRAME_INFO,
};
use windows::Win32::Media::MediaFoundation::{
    eAVEncCommonRateControlMode_CBR, eAVEncH264VProfile_Base, ICodecAPI, IMFActivate,
    IMFDXGIDeviceManager, IMFMediaEventGenerator, IMFMediaType, IMFTransform,
    MEDIA_EVENT_GENERATOR_GET_EVENT_FLAGS, METransformHaveOutput, METransformNeedInput,
    MFCreateDXGIDeviceManager, MFCreateDXGISurfaceBuffer, MFCreateMediaType,
    MFCreateMemoryBuffer, MFCreateSample, MFMediaType_Video, MFStartup, MFTEnumEx,
    MFVideoFormat_H264, MFVideoFormat_NV12, MFVideoInterlace_Progressive, MFSTARTUP_NOSOCKET,
    MFT_CATEGORY_VIDEO_ENCODER, MFT_ENUM_FLAG, MFT_ENUM_FLAG_ASYNCMFT, MFT_ENUM_FLAG_HARDWARE,
    MFT_ENUM_FLAG_SORTANDFILTER, MFT_MESSAGE_COMMAND_FLUSH, MFT_MESSAGE_NOTIFY_BEGIN_STREAMING,
    MFT_MESSAGE_NOTIFY_END_OF_STREAM, MFT_MESSAGE_NOTIFY_START_OF_STREAM,
    MFT_MESSAGE_SET_D3D_MANAGER, MFT_OUTPUT_DATA_BUFFER, MFT_REGISTER_TYPE_INFO,
    MF_E_TRANSFORM_NEED_MORE_INPUT, MF_MT_AVG_BITRATE, MF_MT_FRAME_RATE, MF_MT_FRAME_SIZE,
    MF_MT_INTERLACE_MODE, MF_MT_MAJOR_TYPE, MF_MT_MPEG2_PROFILE, MF_MT_MPEG_SEQUENCE_HEADER,
    MF_MT_PIXEL_ASPECT_RATIO, MF_MT_SUBTYPE, MF_SA_D3D11_AWARE, MF_TRANSFORM_ASYNC,
    MF_TRANSFORM_ASYNC_UNLOCK, MF_VERSION, CODECAPI_AVEncCommonMeanBitRate,
    CODECAPI_AVEncCommonRateControlMode, CODECAPI_AVEncMPVDefaultBPictureCount,
    CODECAPI_AVEncMPVGOPSize, CODECAPI_AVEncVideoForceKeyFrame, CODECAPI_AVLowLatencyMode,
};
use windows::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_MULTITHREADED,
};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

fn pack_u32_pair(hi: u32, lo: u32) -> u64 {
    ((hi as u64) << 32) | (lo as u64)
}

unsafe fn set_codec_u32(api: &ICodecAPI, key: &windows::core::GUID, value: u32) {
    let var = VARIANT::from(value);
    let _ = api.SetValue(key, &var);
}

unsafe fn set_codec_bool(api: &ICodecAPI, key: &windows::core::GUID, value: bool) {
    let var = VARIANT::from(value);
    let _ = api.SetValue(key, &var);
}

fn current_meta(monitor_idx: usize) -> Option<(RawFrameMeta, usize)> {
    let monitors = enumerate_monitors();
    if monitors.is_empty() {
        return None;
    }
    let safe_idx = monitor_idx.min(monitors.len() - 1);
    let cur = monitors[safe_idx];
    let mut pt = windows::Win32::Foundation::POINT::default();
    let (cx, cy) = unsafe {
        if GetCursorPos(&mut pt).is_ok() {
            (pt.x, pt.y)
        } else {
            (0, 0)
        }
    };
    let inside =
        cx >= cur.left && cx < cur.left + cur.width && cy >= cur.top && cy < cur.top + cur.height;
    let norm_x = ((cx - cur.left) as f64 / (cur.width as f64)).clamp(0.0, 1.0);
    let norm_y = ((cy - cur.top) as f64 / (cur.height as f64)).clamp(0.0, 1.0);
    Some((
        RawFrameMeta {
            monitors: json!(monitors
                .iter()
                .map(|m| json!({
                    "index": m.index,
                    "left": m.left,
                    "top": m.top,
                    "width": m.width,
                    "height": m.height,
                }))
                .collect::<Vec<_>>()),
            monitor: json!({
                "index": cur.index,
                "left": cur.left,
                "top": cur.top,
                "width": cur.width,
                "height": cur.height,
            }),
            cursor: json!({
                "x": (norm_x * 10000.0).round() / 10000.0,
                "y": (norm_y * 10000.0).round() / 10000.0,
                "inside": inside,
            }),
        },
        safe_idx,
    ))
}

unsafe fn create_d3d11_hw_h264_mft(
    dxgi_mgr: &IMFDXGIDeviceManager,
    width: u32,
    height: u32,
    fps: u32,
    bitrate_kbps: u32,
) -> Result<(IMFTransform, Option<IMFMediaEventGenerator>, Option<ICodecAPI>, bool, u32, Option<Vec<u8>>, Option<Vec<u8>>), String> {
    let out_info = MFT_REGISTER_TYPE_INFO {
        guidMajorType: MFMediaType_Video,
        guidSubtype: MFVideoFormat_H264,
    };
    let flags = MFT_ENUM_FLAG(
        (MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_ASYNCMFT | MFT_ENUM_FLAG_SORTANDFILTER).0,
    );
    let mut pp_activates: *mut Option<IMFActivate> = std::ptr::null_mut();
    let mut count: u32 = 0;
    MFTEnumEx(
        MFT_CATEGORY_VIDEO_ENCODER,
        flags,
        None,
        Some(&out_info),
        &mut pp_activates,
        &mut count,
    )
    .map_err(|e| format!("MFTEnumEx hardware failed: {e}"))?;
    if count == 0 || pp_activates.is_null() {
        return Err("No async hardware H.264 encoder MFT found".to_string());
    }

    let mut chosen: Option<IMFTransform> = None;
    let slice = std::slice::from_raw_parts(pp_activates, count as usize);
    for act_opt in slice {
        if let Some(act) = act_opt {
            if chosen.is_none() {
                if let Ok(mft) = act.ActivateObject::<IMFTransform>() {
                    if let Ok(attrs) = mft.GetAttributes() {
                        let d3d_aware = attrs.GetUINT32(&MF_SA_D3D11_AWARE).unwrap_or(0) != 0;
                        let is_async = attrs.GetUINT32(&MF_TRANSFORM_ASYNC).unwrap_or(0) != 0;
                        if d3d_aware {
                            if is_async {
                                let _ = attrs.SetUINT32(&MF_TRANSFORM_ASYNC_UNLOCK, 1);
                            }
                            if mft
                                .ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, dxgi_mgr.as_raw() as usize)
                                .is_ok()
                            {
                                chosen = Some(mft);
                            }
                        }
                    }
                }
            }
        }
    }
    for i in 0..count as usize {
        std::ptr::drop_in_place(pp_activates.add(i));
    }
    CoTaskMemFree(Some(pp_activates as _));

    let transform = chosen.ok_or_else(|| "Hardware MFT rejected D3D11 device manager".to_string())?;

    let codec_api = transform.cast::<ICodecAPI>().ok();
    if let Some(ref api) = codec_api {
        set_codec_bool(api, &CODECAPI_AVLowLatencyMode, true);
        set_codec_u32(
            api,
            &CODECAPI_AVEncCommonRateControlMode,
            eAVEncCommonRateControlMode_CBR.0 as u32,
        );
        set_codec_u32(api, &CODECAPI_AVEncCommonMeanBitRate, bitrate_kbps * 1000);
        set_codec_u32(api, &CODECAPI_AVEncMPVDefaultBPictureCount, 0);
        set_codec_u32(api, &CODECAPI_AVEncMPVGOPSize, fps);
    }

    let out_type: IMFMediaType = MFCreateMediaType().map_err(|e| e.to_string())?;
    out_type.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video).map_err(|e| e.to_string())?;
    out_type.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264).map_err(|e| e.to_string())?;
    out_type.SetUINT32(&MF_MT_AVG_BITRATE, bitrate_kbps * 1000).map_err(|e| e.to_string())?;
    out_type
        .SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)
        .map_err(|e| e.to_string())?;
    out_type
        .SetUINT64(&MF_MT_FRAME_SIZE, pack_u32_pair(width, height))
        .map_err(|e| e.to_string())?;
    out_type
        .SetUINT64(&MF_MT_FRAME_RATE, pack_u32_pair(fps, 1))
        .map_err(|e| e.to_string())?;
    out_type
        .SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack_u32_pair(1, 1))
        .map_err(|e| e.to_string())?;
    out_type
        .SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_Base.0 as u32)
        .map_err(|e| e.to_string())?;
    transform
        .SetOutputType(0, &out_type, 0)
        .map_err(|e| format!("GPU MFT SetOutputType failed: {e}"))?;

    let in_type: IMFMediaType = MFCreateMediaType().map_err(|e| e.to_string())?;
    in_type.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video).map_err(|e| e.to_string())?;
    in_type.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12).map_err(|e| e.to_string())?;
    in_type
        .SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)
        .map_err(|e| e.to_string())?;
    in_type
        .SetUINT64(&MF_MT_FRAME_SIZE, pack_u32_pair(width, height))
        .map_err(|e| e.to_string())?;
    in_type
        .SetUINT64(&MF_MT_FRAME_RATE, pack_u32_pair(fps, 1))
        .map_err(|e| e.to_string())?;
    in_type
        .SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack_u32_pair(1, 1))
        .map_err(|e| e.to_string())?;
    transform
        .SetInputType(0, &in_type, 0)
        .map_err(|e| format!("GPU MFT SetInputType failed: {e}"))?;

    let (mut cached_sps, mut cached_pps) = (None, None);
    if let Ok(cur_out) = transform.GetOutputCurrentType(0) {
        if let Ok(size) = cur_out.GetBlobSize(&MF_MT_MPEG_SEQUENCE_HEADER) {
            if size > 0 {
                let mut hdr = vec![0u8; size as usize];
                if cur_out.GetBlob(&MF_MT_MPEG_SEQUENCE_HEADER, &mut hdr, None).is_ok() {
                    let parsed = annexb_to_avcc(&hdr);
                    cached_sps = parsed.sps;
                    cached_pps = parsed.pps;
                }
            }
        }
    }

    let out_stream = transform.GetOutputStreamInfo(0).map_err(|e| e.to_string())?;
    let output_provides_samples = (out_stream.dwFlags & 0x0000_0100) != 0;
    let output_buf_size = out_stream.cbSize.max(width * height);
    let event_gen = transform.cast::<IMFMediaEventGenerator>().ok();

    let _ = transform.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0);
    let _ = transform.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0);

    Ok((
        transform,
        event_gen,
        codec_api,
        output_provides_samples,
        output_buf_size,
        cached_sps,
        cached_pps,
    ))
}

pub enum GpuStepResult {
    Frames {
        frames: Vec<EncodedH264Frame>,
        meta: RawFrameMeta,
        encode_ms: f32,
    },
    Unchanged {
        meta: RawFrameMeta,
    },
    Reacquire,
}

/// Zero-copy DXGI Desktop Duplication -> D3D11 VideoProcessor (BGRA->NV12) ->
/// IMFDXGIDeviceManager -> Hardware H.264 MFT (NVENC/QSV/AMF).
pub struct GpuH264Session {
    device: ID3D11Device,
    _context: ID3D11DeviceContext,
    video_device: ID3D11VideoDevice,
    video_context: ID3D11VideoContext,
    duplication: IDXGIOutputDuplication,
    _dxgi_mgr: IMFDXGIDeviceManager,
    transform: IMFTransform,
    event_gen: Option<IMFMediaEventGenerator>,
    codec_api: Option<ICodecAPI>,
    output_provides_samples: bool,
    output_buf_size: u32,
    vp_enum: Option<ID3D11VideoProcessorEnumerator>,
    vp: Option<ID3D11VideoProcessor>,
    src_bgra_copy: Option<ID3D11Texture2D>,
    vp_in_view: Option<ID3D11VideoProcessorInputView>,
    src_w: u32,
    src_h: u32,
    nv12_ring: [ID3D11Texture2D; 2],
    nv12_views: [ID3D11VideoProcessorOutputView; 2],
    ring_idx: usize,
    pub monitor_idx: usize,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub bitrate_kbps: u32,
    pub cached_sps: Option<Vec<u8>>,
    pub cached_pps: Option<Vec<u8>>,
    frame_index: u64,
    need_input_credits: u32,
    pending_force_keyframe: bool,
}

impl GpuH264Session {
    pub fn encoder_name(&self) -> &'static str {
        "MF H.264 (GPU 0-copy)"
    }

    pub fn new(
        monitor_idx: usize,
        max_width: i32,
        fps: u32,
        bitrate_kbps: u32,
    ) -> Result<Self, String> {
        let monitors = enumerate_monitors();
        if monitors.is_empty() {
            return Err("No display monitors enumerated".to_string());
        }
        let safe_idx = monitor_idx.min(monitors.len() - 1);
        let mon = monitors[safe_idx];
        let src_w = mon.width as u32;
        let src_h = mon.height as u32;
        let dst_w = even_dim(if max_width > 0 && src_w > max_width as u32 {
            max_width as u32
        } else {
            src_w
        });
        let dst_h = even_dim(((src_h as f64 * (dst_w as f64 / src_w as f64)).round() as u32).max(2));
        let fps = fps.clamp(5, 120);
        let bitrate_kbps = bitrate_kbps.clamp(1000, 25000);

        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET).map_err(|e| format!("MFStartup failed: {e}"))?;

            let mut device: Option<ID3D11Device> = None;
            let mut context: Option<ID3D11DeviceContext> = None;
            let levels = [D3D_FEATURE_LEVEL_11_0];
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                windows::Win32::Foundation::HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                Some(&levels),
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
            .map_err(|e| format!("D3D11CreateDevice failed: {e}"))?;
            let device = device.ok_or_else(|| "D3D11 device missing".to_string())?;
            let context = context.ok_or_else(|| "D3D11 context missing".to_string())?;

            if let Ok(mt) = device.cast::<ID3D11Multithread>() {
                let _ = mt.SetMultithreadProtected(true);
            }

            let video_device: ID3D11VideoDevice = device
                .cast()
                .map_err(|e| format!("ID3D11VideoDevice unsupported: {e}"))?;
            let video_context: ID3D11VideoContext = context
                .cast()
                .map_err(|e| format!("ID3D11VideoContext unsupported: {e}"))?;

            let dxgi_dev: IDXGIDevice = device.cast().map_err(|e| e.to_string())?;
            let adapter: IDXGIAdapter = dxgi_dev.GetAdapter().map_err(|e| e.to_string())?;
            let output = adapter.EnumOutputs(safe_idx as u32).map_err(|e| e.to_string())?;
            let output1: IDXGIOutput1 = output.cast().map_err(|e| e.to_string())?;
            let duplication = output1
                .DuplicateOutput(&device)
                .map_err(|e| format!("DuplicateOutput failed: {e}"))?;

            let mut reset_token = 0u32;
            let mut dxgi_mgr: Option<IMFDXGIDeviceManager> = None;
            MFCreateDXGIDeviceManager(&mut reset_token, &mut dxgi_mgr)
                .map_err(|e| format!("MFCreateDXGIDeviceManager failed: {e}"))?;
            let dxgi_mgr = dxgi_mgr.ok_or_else(|| "DXGI device manager null".to_string())?;
            dxgi_mgr
                .ResetDevice(&device, reset_token)
                .map_err(|e| format!("DXGI manager ResetDevice failed: {e}"))?;

            let (transform, event_gen, codec_api, output_provides_samples, output_buf_size, cached_sps, cached_pps) =
                create_d3d11_hw_h264_mft(&dxgi_mgr, dst_w, dst_h, fps, bitrate_kbps)?;

            // Build initial VideoProcessor matching monitor dimensions -> encoded dimensions
            let content_desc = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
                InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
                InputFrameRate: DXGI_RATIONAL {
                    Numerator: fps,
                    Denominator: 1,
                },
                InputWidth: src_w,
                InputHeight: src_h,
                OutputFrameRate: DXGI_RATIONAL {
                    Numerator: fps,
                    Denominator: 1,
                },
                OutputWidth: dst_w,
                OutputHeight: dst_h,
                Usage: D3D11_VIDEO_USAGE_OPTIMAL_SPEED,
            };
            let vp_enum = video_device
                .CreateVideoProcessorEnumerator(&content_desc)
                .map_err(|e| format!("CreateVideoProcessorEnumerator failed: {e}"))?;
            let vp = video_device
                .CreateVideoProcessor(&vp_enum, 0)
                .map_err(|e| format!("CreateVideoProcessor failed: {e}"))?;

            let make_nv12 = || -> Result<(ID3D11Texture2D, ID3D11VideoProcessorOutputView), String> {
                let desc = D3D11_TEXTURE2D_DESC {
                    Width: dst_w,
                    Height: dst_h,
                    MipLevels: 1,
                    ArraySize: 1,
                    Format: DXGI_FORMAT_NV12,
                    SampleDesc: DXGI_SAMPLE_DESC {
                        Count: 1,
                        Quality: 0,
                    },
                    Usage: D3D11_USAGE_DEFAULT,
                    BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32,
                    CPUAccessFlags: 0,
                    MiscFlags: 0,
                };
                let mut tex = None;
                device
                    .CreateTexture2D(&desc, None, Some(&mut tex))
                    .map_err(|e| format!("Create NV12 texture failed: {e}"))?;
                let tex = tex.ok_or_else(|| "NV12 texture null".to_string())?;
                let vp_out_desc = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
                    ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
                    Anonymous: D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0 {
                        Texture2D: D3D11_TEX2D_VPOV { MipSlice: 0 },
                    },
                };
                let mut ov = None;
                video_device
                    .CreateVideoProcessorOutputView(&tex, &vp_enum, &vp_out_desc, Some(&mut ov))
                    .map_err(|e| format!("CreateVideoProcessorOutputView failed: {e}"))?;
                Ok((tex, ov.ok_or_else(|| "NV12 output view null".to_string())?))
            };

            let (nv12_0, ov_0) = make_nv12()?;
            let (nv12_1, ov_1) = make_nv12()?;

            // Disable DXGI color-space surprises by setting source/dest rects explicitly
            let src_rect = RECT {
                left: 0,
                top: 0,
                right: src_w as i32,
                bottom: src_h as i32,
            };
            let dst_rect = RECT {
                left: 0,
                top: 0,
                right: dst_w as i32,
                bottom: dst_h as i32,
            };
            video_context.VideoProcessorSetStreamSourceRect(&vp, 0, true, Some(&src_rect));
            video_context.VideoProcessorSetStreamDestRect(&vp, 0, true, Some(&dst_rect));
            video_context.VideoProcessorSetOutputTargetRect(&vp, true, Some(&dst_rect));

            Ok(Self {
                device,
                _context: context,
                video_device,
                video_context,
                duplication,
                _dxgi_mgr: dxgi_mgr,
                transform,
                event_gen,
                codec_api,
                output_provides_samples,
                output_buf_size,
                vp_enum: Some(vp_enum),
                vp: Some(vp),
                src_bgra_copy: None,
                vp_in_view: None,
                src_w,
                src_h,
                nv12_ring: [nv12_0, nv12_1],
                nv12_views: [ov_0, ov_1],
                ring_idx: 0,
                monitor_idx: safe_idx,
                width: dst_w,
                height: dst_h,
                fps,
                bitrate_kbps,
                cached_sps,
                cached_pps,
                frame_index: 0,
                need_input_credits: 0,
                pending_force_keyframe: true,
            })
        }
    }

    pub fn request_keyframe(&mut self) {
        self.pending_force_keyframe = true;
    }

    unsafe fn ensure_src_input_view(
        &mut self,
        src_desc: &D3D11_TEXTURE2D_DESC,
    ) -> Result<(), String> {
        if self.src_bgra_copy.is_some()
            && self.vp_in_view.is_some()
            && self.src_w == src_desc.Width
            && self.src_h == src_desc.Height
        {
            return Ok(());
        }
        let vp_enum = self
            .vp_enum
            .as_ref()
            .ok_or_else(|| "Missing VideoProcessorEnumerator".to_string())?;
        let copy_desc = D3D11_TEXTURE2D_DESC {
            Width: src_desc.Width,
            Height: src_desc.Height,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32,
            CPUAccessFlags: 0,
            MiscFlags: 0,
        };
        let mut tex = None;
        self.device
            .CreateTexture2D(&copy_desc, None, Some(&mut tex))
            .map_err(|e| format!("Create BGRA GPU copy tex failed: {e}"))?;
        let tex = tex.ok_or_else(|| "BGRA GPU copy tex null".to_string())?;

        let in_desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
            FourCC: 0,
            ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
            Anonymous: D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0 {
                Texture2D: D3D11_TEX2D_VPIV {
                    MipSlice: 0,
                    ArraySlice: 0,
                },
            },
        };
        let mut iv = None;
        self.video_device
            .CreateVideoProcessorInputView(&tex, vp_enum, &in_desc, Some(&mut iv))
            .map_err(|e| format!("CreateVideoProcessorInputView failed: {e}"))?;
        self.src_bgra_copy = Some(tex);
        self.vp_in_view = iv;
        self.src_w = src_desc.Width;
        self.src_h = src_desc.Height;
        Ok(())
    }

    unsafe fn drain_one_output(&mut self) -> Result<Option<EncodedH264Frame>, String> {
        let provided_sample = if self.output_provides_samples {
            None
        } else {
            let s = MFCreateSample().map_err(|e| e.to_string())?;
            let b = MFCreateMemoryBuffer(self.output_buf_size).map_err(|e| e.to_string())?;
            s.AddBuffer(&b).map_err(|e| e.to_string())?;
            Some(s)
        };

        let mut out_buf = MFT_OUTPUT_DATA_BUFFER {
            dwStreamID: 0,
            pSample: std::mem::ManuallyDrop::new(provided_sample),
            dwStatus: 0,
            pEvents: std::mem::ManuallyDrop::new(None),
        };
        let mut status = 0u32;
        let hr = self
            .transform
            .ProcessOutput(0, std::slice::from_mut(&mut out_buf), &mut status);
        let sample_opt = std::mem::ManuallyDrop::take(&mut out_buf.pSample);
        let _ = std::mem::ManuallyDrop::take(&mut out_buf.pEvents);

        if let Err(err) = hr {
            if err.code() == MF_E_TRANSFORM_NEED_MORE_INPUT {
                return Ok(None);
            }
            return Err(format!("GPU ProcessOutput failed: {err}"));
        }
        let Some(sample) = sample_opt else {
            return Ok(None);
        };
        let buf = sample.ConvertToContiguousBuffer().map_err(|e| e.to_string())?;
        let mut ptr: *mut u8 = std::ptr::null_mut();
        let mut cur_len = 0u32;
        buf.Lock(&mut ptr, None, Some(&mut cur_len))
            .map_err(|e| e.to_string())?;
        let mut data = std::slice::from_raw_parts(ptr, cur_len as usize).to_vec();
        let _ = buf.Unlock();

        let parsed = annexb_to_avcc(&data);
        if let Some(ref s) = parsed.sps {
            self.cached_sps = Some(s.clone());
        }
        if let Some(ref p) = parsed.pps {
            self.cached_pps = Some(p.clone());
        }

        if parsed.is_keyframe && (parsed.sps.is_none() || parsed.pps.is_none()) {
            if let (Some(ref sps), Some(ref pps)) = (&self.cached_sps, &self.cached_pps) {
                let mut prefixed = Vec::with_capacity(8 + sps.len() + pps.len() + data.len());
                prefixed.extend_from_slice(&[0, 0, 0, 1]);
                prefixed.extend_from_slice(sps);
                prefixed.extend_from_slice(&[0, 0, 0, 1]);
                prefixed.extend_from_slice(pps);
                prefixed.extend_from_slice(&data);
                data = prefixed;
            }
        }

        Ok(Some(EncodedH264Frame {
            annexb: data,
            is_keyframe: parsed.is_keyframe,
            sps: parsed.sps.or_else(|| self.cached_sps.clone()),
            pps: parsed.pps.or_else(|| self.cached_pps.clone()),
        }))
    }

    unsafe fn encode_nv12_slot(&mut self, slot: usize) -> Result<Vec<EncodedH264Frame>, String> {
        if self.pending_force_keyframe {
            if let Some(ref api) = self.codec_api {
                set_codec_u32(api, &CODECAPI_AVEncVideoForceKeyFrame, 1);
            }
            self.pending_force_keyframe = false;
        }

        let out_nv12_tex = &self.nv12_ring[slot];
        let mf_buf = MFCreateDXGISurfaceBuffer(&ID3D11Texture2D::IID, out_nv12_tex, 0, false)
            .map_err(|e| format!("MFCreateDXGISurfaceBuffer failed: {e}"))?;
        let sample = MFCreateSample().map_err(|e| e.to_string())?;
        sample.AddBuffer(&mf_buf).map_err(|e| e.to_string())?;
        let dur_100ns = 10_000_000u64 / self.fps.max(1) as u64;
        let ts_100ns = self.frame_index.saturating_mul(dur_100ns);
        sample.SetSampleTime(ts_100ns as i64).map_err(|e| e.to_string())?;
        sample
            .SetSampleDuration(dur_100ns as i64)
            .map_err(|e| e.to_string())?;
        self.frame_index += 1;

        let Some(ev_gen) = self.event_gen.clone() else {
            return Err("GPU async MFT missing IMFMediaEventGenerator".to_string());
        };
        let mut outputs = Vec::new();
        let mut fed = false;
        if self.need_input_credits > 0 {
            self.transform
                .ProcessInput(0, &sample, 0)
                .map_err(|e| format!("GPU ProcessInput failed: {e}"))?;
            self.need_input_credits -= 1;
            fed = true;
        }
        for _ in 0..32 {
            let event = ev_gen
                .GetEvent(MEDIA_EVENT_GENERATOR_GET_EVENT_FLAGS(0))
                .map_err(|e| format!("GPU GetEvent failed: {e}"))?;
            let ev_type = event.GetType().map_err(|e| e.to_string())?;
            if ev_type == METransformNeedInput.0 as u32 {
                if !fed {
                    self.transform
                        .ProcessInput(0, &sample, 0)
                        .map_err(|e| format!("GPU ProcessInput failed: {e}"))?;
                    fed = true;
                } else {
                    self.need_input_credits += 1;
                    break;
                }
            } else if ev_type == METransformHaveOutput.0 as u32 {
                if let Some(frame) = self.drain_one_output()? {
                    outputs.push(frame);
                }
                if fed {
                    break;
                }
            }
        }
        Ok(outputs)
    }

    /// Re-encodes the last GPU NV12 texture as a tiny P-skip keepalive frame so MSE `<video>`
    /// never starves or stalls during static / low-motion scenes.
    pub fn encode_keepalive(&mut self) -> Result<(Vec<EncodedH264Frame>, f32), String> {
        if self.frame_index == 0 {
            return Ok((Vec::new(), 0.0));
        }
        let last_slot = (self.ring_idx + 1) % 2;
        let t0 = std::time::Instant::now();
        let frames = unsafe { self.encode_nv12_slot(last_slot)? };
        Ok((frames, t0.elapsed().as_secs_f32() * 1000.0))
    }

    pub fn grab_and_encode(
        &mut self,
        timeout_ms: u32,
        force_frame: bool,
    ) -> Result<GpuStepResult, String> {
        let Some((meta, _)) = current_meta(self.monitor_idx) else {
            return Err("Monitor metadata unavailable".to_string());
        };

        unsafe {
            let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut resource = None;
            let hr = self
                .duplication
                .AcquireNextFrame(timeout_ms, &mut info, &mut resource);
            if let Err(err) = hr {
                if err.code() == DXGI_ERROR_WAIT_TIMEOUT {
                    return Ok(GpuStepResult::Unchanged { meta });
                }
                return Ok(GpuStepResult::Reacquire);
            }

            // Skip pure cursor-only updates (no frame present and no accumulated video frames)
            if info.LastPresentTime == 0
                && info.AccumulatedFrames == 0
                && !force_frame
                && self.frame_index > 0
            {
                let _ = self.duplication.ReleaseFrame();
                return Ok(GpuStepResult::Unchanged { meta });
            }

            let Some(res) = resource else {
                let _ = self.duplication.ReleaseFrame();
                return Ok(GpuStepResult::Unchanged { meta });
            };
            let Ok(tex) = res.cast::<ID3D11Texture2D>() else {
                let _ = self.duplication.ReleaseFrame();
                return Ok(GpuStepResult::Reacquire);
            };

            let t0 = std::time::Instant::now();
            let mut src_desc = D3D11_TEXTURE2D_DESC::default();
            tex.GetDesc(&mut src_desc);
            if self.ensure_src_input_view(&src_desc).is_err() {
                let _ = self.duplication.ReleaseFrame();
                return Ok(GpuStepResult::Reacquire);
            }

            let copy_tex = self.src_bgra_copy.as_ref().unwrap();
            let iv = self.vp_in_view.as_ref().unwrap();
            let vp = self.vp.as_ref().unwrap();
            let idx = self.ring_idx;
            self.ring_idx = (self.ring_idx + 1) % 2;
            let ov = &self.nv12_views[idx];

            // GPU-only copy + BGRA->NV12 scale/colorspace conversion (0 bytes on CPU)
            self._context.CopyResource(copy_tex, &tex);
            let _ = self.duplication.ReleaseFrame();

            let stream = D3D11_VIDEO_PROCESSOR_STREAM {
                Enable: BOOL(1),
                OutputIndex: 0,
                InputFrameOrField: 0,
                PastFrames: 0,
                FutureFrames: 0,
                ppPastSurfaces: std::ptr::null_mut(),
                pInputSurface: std::mem::ManuallyDrop::new(Some(iv.clone())),
                ppFutureSurfaces: std::ptr::null_mut(),
                ppPastSurfacesRight: std::ptr::null_mut(),
                pInputSurfaceRight: std::mem::ManuallyDrop::new(None),
                ppFutureSurfacesRight: std::ptr::null_mut(),
            };
            let blt_res = self
                .video_context
                .VideoProcessorBlt(vp, ov, 0, std::slice::from_ref(&stream));
            let _ = std::mem::ManuallyDrop::into_inner(stream.pInputSurface);
            let _ = std::mem::ManuallyDrop::into_inner(stream.pInputSurfaceRight);
            blt_res.map_err(|e| format!("VideoProcessorBlt failed: {e}"))?;

            let outputs = self.encode_nv12_slot(idx)?;
            let encode_ms = t0.elapsed().as_secs_f32() * 1000.0;
            Ok(GpuStepResult::Frames {
                frames: outputs,
                meta,
                encode_ms,
            })
        }
    }
}

impl Drop for GpuH264Session {
    fn drop(&mut self) {
        unsafe {
            let _ = self.transform.ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0);
            let _ = self.transform.ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0);
            CoUninitialize();
        }
    }
}
