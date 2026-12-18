use tauri::{Manager, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

// Only query activity metadata. Never open an input device for reminders.
#[cfg(target_os = "macos")]
fn input_active() -> Option<bool> {
    #[repr(C)]
    struct Address {
        selector: u32,
        scope: u32,
        element: u32,
    }
    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectGetPropertyData(
            object: u32,
            address: *const Address,
            qualifier_size: u32,
            qualifier: *const std::ffi::c_void,
            size: *mut u32,
            output: *mut u32,
        ) -> i32;
    }
    fn read(object: u32, selector: &[u8; 4], data: &mut [u32]) -> Option<usize> {
        let address = Address {
            selector: u32::from_be_bytes(*selector),
            scope: u32::from_be_bytes(*b"glob"),
            element: 0,
        };
        let mut size = std::mem::size_of_val(data) as u32;
        // SAFETY: both selectors return UInt32 values, and size bounds the writable slice.
        let status = unsafe {
            AudioObjectGetPropertyData(
                object,
                &address,
                0,
                std::ptr::null(),
                &mut size,
                data.as_mut_ptr(),
            )
        };
        (status == 0).then_some(size as usize / 4)
    }
    // macOS 14.2+: query input activity, not whether a duplex device is playing sound.
    let mut processes = [0; 1024];
    let count = read(1, b"prs#", &mut processes)?;
    Some(processes.get(..count)?.iter().any(|&process| {
        let mut active = [0];
        read(process, b"piri", &mut active) == Some(1) && active[0] != 0
    }))
}

#[cfg(windows)]
fn input_active() -> Option<bool> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    fn active(key: &RegKey) -> bool {
        key.get_value::<u64, _>("LastUsedTimeStart").unwrap_or(0) > 0
            && matches!(key.get_value::<u64, _>("LastUsedTimeStop"), Ok(0))
    }
    let root = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone").ok()?;
    for name in root.enum_keys().flatten() {
        let Ok(key) = root.open_subkey(&name) else {
            continue;
        };
        if name == "NonPackaged" {
            if key
                .enum_keys()
                .flatten()
                .any(|item| key.open_subkey(item).is_ok_and(|app| active(&app)))
            {
                return Some(true);
            }
        } else if active(&key) {
            return Some(true);
        }
    }
    Some(false)
}

#[cfg(target_os = "linux")]
fn input_active() -> Option<bool> {
    let result = std::process::Command::new("/usr/bin/pactl")
        .args(["--format=json", "list", "source-outputs"])
        .output()
        .ok()?;
    if !result.status.success() {
        return None;
    }
    let streams: serde_json::Value = serde_json::from_slice(&result.stdout).ok()?;
    Some(
        streams
            .as_array()?
            .iter()
            .any(|s| s["corked"] == false && s["properties"]["application.name"] != "OpenLife"),
    )
}

#[tauri::command]
pub async fn background(window: WebviewWindow, action: String) -> Result<bool, String> {
    let launch = window.autolaunch();
    match action.as_str() {
        "status" => (),
        "enable" => launch.enable().map_err(|e| e.to_string())?,
        "disable" => launch.disable().map_err(|e| e.to_string())?,
        "activity" => {
            return tauri::async_runtime::spawn_blocking(input_active)
                .await
                .map_err(|e| e.to_string())?
                .ok_or_else(|| "unavailable".into())
        }
        "notify" => {
            if window
                .state::<super::Layout>()
                .capturing
                .load(std::sync::atomic::Ordering::Acquire)
            {
                return Ok(false);
            }
            if !window.is_focused().unwrap_or(false) {
                window
                    .notification()
                    .builder()
                    .title("Микрофон активен")
                    .body("Началась встреча? Откройте Mini OpenLife в системном меню для записи")
                    .show()
                    .map_err(|e| e.to_string())?;
            }
            return Ok(true);
        }
        _ => return Err("unknown".into()),
    }
    launch.is_enabled().map_err(|e| e.to_string())
}
