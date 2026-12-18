use lancontroller_core::protocol::{AudioOutputDevice, AudioSessionInfo, AudioState};
use std::collections::HashSet;
use windows::core::{GUID, HRESULT, PCWSTR};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    eCommunications, eConsole, eMultimedia, eRender, IAudioSessionControl2, IAudioSessionManager2,
    IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator, DEVICE_STATE_ACTIVE, ERole,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    STGM_READ,
};
use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::Foundation::CloseHandle;
use windows::core::PWSTR;

#[windows_core::interface("f8679f50-850a-41cf-9c72-430f290290c8")]
unsafe trait IPolicyConfig: windows_core::IUnknown {
    fn get_mix_format(&self) -> HRESULT;
    fn get_device_format(&self) -> HRESULT;
    fn reset_device_format(&self) -> HRESULT;
    fn set_device_format(&self) -> HRESULT;
    fn get_processing_period(&self) -> HRESULT;
    fn set_processing_period(&self) -> HRESULT;
    fn get_share_mode(&self) -> HRESULT;
    fn set_share_mode(&self) -> HRESULT;
    fn get_property_value(&self) -> HRESULT;
    fn set_property_value(&self) -> HRESULT;
    fn set_default_endpoint(&self, device_id: PCWSTR, role: ERole) -> HRESULT;
}

const CLSID_POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

pub fn clamp_volume(value: f32) -> f32 {
    value.clamp(0.0, 1.0)
}

pub fn normalize_process_label(proc_name: &str) -> String {
    let clean = proc_name
        .trim_end_matches(".exe")
        .trim_end_matches(".EXE");
    if clean.eq_ignore_ascii_case("opera") {
        return "Opera GX".to_string();
    }
    let mut chars = clean.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => "System".to_string(),
    }
}

fn with_com<T, F: FnOnce() -> T>(f: F) -> T {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let res = f();
        CoUninitialize();
        res
    }
}

fn get_process_label(pid: u32) -> String {
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return format!("PID {pid}");
        };
        let mut buf = vec![0u16; 260];
        let mut size = buf.len() as u32;
        let label = if QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut size).is_ok() {
            let full = String::from_utf16_lossy(&buf[..size as usize]);
            let base = full.rsplit('\\').next().unwrap_or(&full);
            normalize_process_label(base)
        } else {
            format!("PID {pid}")
        };
        let _ = CloseHandle(handle);
        label
    }
}

pub fn get_audio_state() -> AudioState {
    with_com(|| {
        let mut state = AudioState::default();
        unsafe {
            let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
            else {
                return state;
            };

            let mut default_id = String::new();
            if let Ok(speakers) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) {
                if let Ok(id_pw) = speakers.GetId() {
                    default_id = id_pw.to_string().unwrap_or_default();
                    CoTaskMemFree(Some(id_pw.0 as _));
                }
                if let Ok(ep_vol) = speakers.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) {
                    state.master_volume = ep_vol.GetMasterVolumeLevelScalar().unwrap_or(1.0);
                    state.master_muted = ep_vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);
                }
                if let Ok(mgr) = speakers.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) {
                    if let Ok(sessions) = mgr.GetSessionEnumerator() {
                        let count = sessions.GetCount().unwrap_or(0);
                        let mut seen = HashSet::new();
                        for i in 0..count {
                            let Ok(ctrl) = sessions.GetSession(i) else { continue };
                            let Ok(ctrl2): windows::core::Result<IAudioSessionControl2> =
                                windows::core::Interface::cast(&ctrl)
                            else {
                                continue;
                            };
                            let pid = ctrl2.GetProcessId().unwrap_or(0);
                            if pid == 0 || !seen.insert(pid) {
                                continue;
                            }
                            let Ok(vol_ctrl): windows::core::Result<ISimpleAudioVolume> =
                                windows::core::Interface::cast(&ctrl)
                            else {
                                continue;
                            };
                            state.sessions.push(AudioSessionInfo {
                                pid,
                                name: get_process_label(pid),
                                volume: vol_ctrl.GetMasterVolume().unwrap_or(1.0),
                                muted: vol_ctrl.GetMute().map(|b| b.as_bool()).unwrap_or(false),
                            });
                        }
                    }
                }
            }

            if let Ok(collection) = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) {
                let count = collection.GetCount().unwrap_or(0);
                for i in 0..count {
                    let Ok(dev) = collection.Item(i) else { continue };
                    let id = if let Ok(id_pw) = dev.GetId() {
                        let s = id_pw.to_string().unwrap_or_default();
                        CoTaskMemFree(Some(id_pw.0 as _));
                        s
                    } else {
                        continue;
                    };
                    let mut name = id.clone();
                    if let Ok(store) = dev.OpenPropertyStore(STGM_READ) {
                        if let Ok(val) = store.GetValue(&PKEY_Device_FriendlyName) {
                            if let Ok(pw) = PropVariantToStringAlloc(&val) {
                                let s = pw.to_string().unwrap_or_default();
                                if !s.trim().is_empty() {
                                    name = s;
                                }
                                CoTaskMemFree(Some(pw.0 as _));
                            }
                        }
                    }
                    state.outputs.push(AudioOutputDevice {
                        active: id == default_id,
                        id,
                        name,
                    });
                }
            }
        }
        state
    })
}

pub fn set_master_volume(value: f32) {
    let v = clamp_volume(value);
    with_com(|| unsafe {
        if let Ok(enumerator) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) {
            if let Ok(speakers) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) {
                if let Ok(ep) = speakers.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) {
                    let _ = ep.SetMasterVolumeLevelScalar(v, std::ptr::null());
                }
            }
        }
    });
}

pub fn set_master_mute(muted: bool) {
    with_com(|| unsafe {
        if let Ok(enumerator) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) {
            if let Ok(speakers) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) {
                if let Ok(ep) = speakers.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) {
                    let _ = ep.SetMute(muted, std::ptr::null());
                }
            }
        }
    });
}

pub fn set_session_volume(pid: u32, value: f32) {
    let v = clamp_volume(value);
    with_com(|| unsafe {
        if let Ok(enumerator) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) {
            if let Ok(speakers) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) {
                if let Ok(mgr) = speakers.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) {
                    if let Ok(sessions) = mgr.GetSessionEnumerator() {
                        for i in 0..sessions.GetCount().unwrap_or(0) {
                            if let Ok(ctrl) = sessions.GetSession(i) {
                                if let Ok(ctrl2) = windows::core::Interface::cast::<IAudioSessionControl2>(&ctrl) {
                                    if ctrl2.GetProcessId().unwrap_or(0) == pid {
                                        if let Ok(vol) = windows::core::Interface::cast::<ISimpleAudioVolume>(&ctrl) {
                                            let _ = vol.SetMasterVolume(v, std::ptr::null());
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    });
}

pub fn set_session_mute(pid: u32, muted: bool) {
    with_com(|| unsafe {
        if let Ok(enumerator) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) {
            if let Ok(speakers) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) {
                if let Ok(mgr) = speakers.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) {
                    if let Ok(sessions) = mgr.GetSessionEnumerator() {
                        for i in 0..sessions.GetCount().unwrap_or(0) {
                            if let Ok(ctrl) = sessions.GetSession(i) {
                                if let Ok(ctrl2) = windows::core::Interface::cast::<IAudioSessionControl2>(&ctrl) {
                                    if ctrl2.GetProcessId().unwrap_or(0) == pid {
                                        if let Ok(vol) = windows::core::Interface::cast::<ISimpleAudioVolume>(&ctrl) {
                                            let _ = vol.SetMute(muted, std::ptr::null());
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    });
}

pub fn switch_output_device(device_id: &str) -> bool {
    let wide: Vec<u16> = device_id.encode_utf16().chain(std::iter::once(0)).collect();
    with_com(|| unsafe {
        let Ok(policy): windows::core::Result<IPolicyConfig> =
            CoCreateInstance(&CLSID_POLICY_CONFIG, None, CLSCTX_ALL)
        else {
            return false;
        };
        let mut ok = true;
        for role in [eConsole, eMultimedia, eCommunications] {
            if policy.set_default_endpoint(PCWSTR(wide.as_ptr()), role).is_err() {
                ok = false;
            }
        }
        ok
    })
}
