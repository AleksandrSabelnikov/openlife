#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod background;
mod system_audio;

use std::{
    io::{BufRead, BufReader},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;

const ORIGIN: &str = "http://127.0.0.1:18083";

struct Service {
    child: Mutex<Child>,
    dir: tempfile::TempDir,
}

impl Service {
    fn start(smoke: bool) -> Result<(Self, tauri::Url), Box<dyn std::error::Error>> {
        let exe = std::env::current_exe()?;
        let binary = exe.parent().unwrap().join("server").join(if cfg!(windows) {
            "OpenLife.exe"
        } else {
            "OpenLife"
        });
        let dir = tempfile::tempdir()?;
        let mut cmd = Command::new(binary);
        if smoke {
            cmd.arg("--data-dir").arg(dir.path().join("test"));
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd
            .args(["--headless", "--stop-file"])
            .arg(dir.path().join("stop"))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .spawn()?;
        let pipe = child.stdout.take().unwrap();
        let service = Self {
            child: Mutex::new(child),
            dir,
        };
        let (tx, rx) = std::sync::mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                if let Some(url) = line.strip_prefix("OpenLife: ") {
                    let _ = tx.send(url.to_owned());
                }
            }
        });
        let url = rx.recv_timeout(Duration::from_secs(120))?;
        if url != format!("{ORIGIN}/app") && url != format!("{ORIGIN}/register") {
            return Err("Unexpected desktop endpoint".into());
        }
        Ok((service, url.parse()?))
    }

    fn stop(&self) {
        let mut child = self.child.lock().unwrap();
        if child.try_wait().ok().flatten().is_some() {
            return;
        }
        let _ = std::fs::write(self.dir.path().join("stop"), b"");
        let deadline = Instant::now() + Duration::from_secs(30);
        while Instant::now() < deadline {
            if child.try_wait().ok().flatten().is_some() {
                return;
            }
            thread::sleep(Duration::from_millis(100));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

impl Drop for Service {
    fn drop(&mut self) {
        self.stop()
    }
}

struct Bounds {
    size: PhysicalSize<u32>,
    position: PhysicalPosition<i32>,
    maximized: bool,
}

#[derive(Default)]
struct Layout {
    main: Mutex<Option<Bounds>>,
    capturing: AtomicBool,
}

struct RecorderMenu {
    state: Mutex<String>,
    toggle: MenuItem<tauri::Wry>,
    mark: MenuItem<tauri::Wry>,
    stop: MenuItem<tauri::Wry>,
}

fn recorder_status(window: &WebviewWindow, state: &str, seconds: u32) -> tauri::Result<()> {
    let active = matches!(state, "recording" | "paused");
    let paused = state == "paused";
    window
        .state::<Layout>()
        .capturing
        .store(state != "idle", Ordering::Release);
    let clock = if seconds >= 3600 {
        format!(
            "{}:{:02}:{:02}",
            seconds / 3600,
            seconds / 60 % 60,
            seconds % 60
        )
    } else {
        format!("{:02}:{:02}", seconds / 60, seconds % 60)
    };
    let label = match state {
        "recording" => format!("Запись · {clock}"),
        "paused" => format!("На паузе · {clock}"),
        "review" => "Несохранённая запись".into(),
        "uploading" => "Сохранение записи".into(),
        _ => "Mini OpenLife".into(),
    };
    let Some(controls) = window.try_state::<RecorderMenu>() else {
        return Ok(());
    };
    let mut previous = controls.state.lock().unwrap();
    if *previous != state {
        controls.toggle.set_text(if paused {
            "Продолжить запись"
        } else {
            "Приостановить запись"
        })?;
        controls.toggle.set_enabled(active)?;
        controls.mark.set_enabled(state == "recording")?;
        controls.stop.set_enabled(active)?;
        state.clone_into(&mut previous);
    }
    if let Some(tray) = window.app_handle().tray_by_id("openlife") {
        let _ = tray.set_tooltip(Some(format!("OpenLife · {label}")));
        #[cfg(target_os = "macos")]
        {
            let title = match state {
                "recording" => format!("● {clock}"),
                "paused" => format!("Ⅱ {clock}"),
                _ => String::new(),
            };
            tray.set_title(Some(title))?;
        }
    }
    Ok(())
}

fn display(window: &WebviewWindow, mini: bool) -> tauri::Result<()> {
    let layout = window.state::<Layout>();
    let mut previous = layout.main.lock().unwrap();
    if mini && previous.is_none() {
        let cursor = window.cursor_position()?;
        let monitor = window
            .monitor_from_point(cursor.x, cursor.y)?
            .or(window.current_monitor()?);
        let maximized = window.is_maximized()?;
        if maximized {
            window.unmaximize()?;
        }
        *previous = Some(Bounds {
            size: window.inner_size()?,
            position: window.outer_position()?,
            maximized,
        });
        window.set_min_size(None::<LogicalSize<f64>>)?;
        window.set_resizable(false)?;
        window.set_decorations(false)?;
        window.set_always_on_top(true)?;
        let size = LogicalSize::new(360., 520.);
        window.set_size(size)?;
        if let Some(screen) = monitor {
            let area = screen.work_area();
            let scale = screen.scale_factor();
            let x = area.position.x;
            let y = area.position.y;
            let right = x + area.size.width as i32;
            let bottom = y + area.size.height as i32;
            let width = (size.width * scale) as i32;
            let height = (size.height * scale) as i32;
            let left = (cursor.x as i32 - width / 2)
                .min(right - width - 8)
                .max(x + 8);
            let top = if cursor.y as i32 > y + (bottom - y) / 2 {
                (bottom - height - 8).max(y)
            } else {
                y + 8
            };
            window.set_position(PhysicalPosition::new(left, top))?;
        }
    } else if !mini {
        if let Some(bounds) = previous.take() {
            window.set_always_on_top(false)?;
            window.set_decorations(true)?;
            window.set_resizable(true)?;
            window.set_size(bounds.size)?;
            window.set_position(bounds.position)?;
            window.set_min_size(Some(LogicalSize::new(760., 560.)))?;
            if bounds.maximized {
                window.maximize()?;
            }
        }
    }
    window.unminimize()?;
    window.show()?;
    window.set_focus()
}

#[tauri::command]
async fn desktop_mode(
    window: WebviewWindow,
    action: String,
    seconds: Option<u32>,
) -> Result<(), String> {
    match action.as_str() {
        "main" => display(&window, false),
        "mini" => display(&window, true),
        "hide" => window.hide(),
        "idle" | "recording" | "paused" | "review" | "uploading" => {
            recorder_status(&window, &action, seconds.unwrap_or_default())
        }
        _ => return Err("Unknown desktop action".into()),
    }
    .map_err(|e| {
        eprintln!("Desktop window error: {e}");
        e.to_string()
    })
}

fn show(app: &AppHandle, mode: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = window.eval(format!(
            "window.dispatchEvent(new CustomEvent('openlife:desktop',{{detail:'{mode}'}}))"
        ));
    }
}

fn main() {
    let hidden = std::env::args_os()
        .nth(1)
        .is_some_and(|s| s == "--background");
    let smoke = std::env::args_os()
        .nth(1)
        .is_some_and(|s| s == "--smoke-window");
    let builder = tauri::Builder::default();
    // WebKitGTK otherwise denies microphone requests without prompting.
    #[cfg(target_os = "linux")]
    let builder = builder.on_permission_request(|_, kind| {
        use gtk::prelude::*;
        use tauri::webview::{PermissionKind, PermissionResponse};
        if !matches!(kind, PermissionKind::Microphone) {
            return PermissionResponse::Deny;
        }
        let dialog = gtk::MessageDialog::builder()
            .modal(true)
            .text("Разрешить OpenLife доступ к микрофону?")
            .buttons(gtk::ButtonsType::YesNo)
            .build();
        let response = dialog.run();
        dialog.close();
        if response == gtk::ResponseType::Yes {
            PermissionResponse::Allow
        } else {
            PermissionResponse::Deny
        }
    });
    let app = builder
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !args.iter().any(|arg| arg == "--background") {
                show(app, "main")
            }
        }))
        .plugin(tauri_plugin_autostart::Builder::new().app_name("OpenLife").arg("--background").build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Layout::default())
        .manage(system_audio::Capture::default())
        .invoke_handler(tauri::generate_handler![desktop_mode, system_audio::system_audio, background::background])
        .setup(move |app| {
            let (service, url) = Service::start(smoke)?;
            app.manage(service);
            let handle = app.handle().clone();
            app.notification().on_action(move |_| show(&handle, "mini"))?;
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .on_page_load(|window, payload| {
                    if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                        window.state::<system_audio::Capture>().stop();
                    }
                })
                .title("OpenLife")
                .visible(!hidden)
                .focused(!hidden)
                .inner_size(1180., 800.)
                .min_inner_size(760., 560.)
                .center()
                .incognito(smoke)
                .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
                .on_document_title_changed(move |window, title| {
                    if smoke && title.starts_with("OpenLife probe:") {
                        println!("{title}");
                    }
                    if smoke && title == "OpenLife IPC OK" {
                        println!("OpenLife window and Mini IPC OK");
                        window.app_handle().exit(0);
                    }
                })
                .on_navigation(|url| url.origin().ascii_serialization() == ORIGIN)
                .initialization_script("window.__OPENLIFE_DESKTOP__=true")
                .build()?;
            if smoke {
                let probe = window.clone();
                thread::spawn(move || {
                    for _ in 0..120 {
                        thread::sleep(Duration::from_millis(250));
                        let _ = probe.eval(include_str!("smoke.js"));
                    }
                    probe.app_handle().exit(2);
                });
            }
            let mini = MenuItem::with_id(app, "mini", "Mini OpenLife", true, None::<&str>)?;
            let toggle = MenuItem::with_id(app, "toggle", "Приостановить запись", false, None::<&str>)?;
            let mark = MenuItem::with_id(app, "mark", "Добавить метку", false, None::<&str>)?;
            let stop = MenuItem::with_id(app, "stop", "Завершить запись", false, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let open = MenuItem::with_id(app, "main", "Открыть OpenLife", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Завершить OpenLife", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&mini, &toggle, &mark, &stop, &separator, &open, &quit])?;
            app.manage(RecorderMenu { state: Mutex::new(String::new()), toggle, mark, stop });
            let icon = if cfg!(target_os = "macos") {
                include_bytes!("../icons/tray.png").as_slice()
            } else {
                include_bytes!("../icons/icon.png").as_slice()
            };
            TrayIconBuilder::with_id("openlife")
                .icon_templated(Image::from_bytes(icon)?)
                .tooltip("OpenLife")
                .menu(&menu)
                .show_menu_on_left_click(cfg!(target_os = "linux"))
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "mini" => show(app, "mini"),
                    "toggle" | "mark" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let action = event.id().as_ref();
                            let _ = window.eval(format!(
                                "window.dispatchEvent(new CustomEvent('openlife:desktop',{{detail:'{action}'}}))"
                            ));
                        }
                    }
                    "stop" => show(app, "stop"),
                    "main" => show(app, "main"),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show(tray.app_handle(), "mini");
                    }
                })
                .build(app)?;
            let _ = app.global_shortcut().on_shortcut(
                "CommandOrControl+Shift+Space",
                |app, _, event| {
                    if event.state == ShortcutState::Pressed {
                        show(app, "mini");
                    }
                },
            );
            let handle = app.handle().clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    if let Some(w) = handle.get_webview_window("main") {
                        let _ = w.eval("window.dispatchEvent(new Event('openlife:hide'))");
                        let _ = w.hide();
                    }
                }
            });
            let handle = app.handle().clone();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_secs(1));
                handle.state::<system_audio::Capture>().expire();
                if handle
                    .state::<Service>()
                    .child
                    .lock()
                    .unwrap()
                    .try_wait()
                    .ok()
                    .flatten()
                    .is_some()
                {
                    handle.exit(1);
                    break;
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("OpenLife desktop startup failed");
    app.run(|handle, event| match event {
        RunEvent::ExitRequested { api, code, .. }
            if code != Some(1) && handle.state::<Layout>().capturing.load(Ordering::Acquire) =>
        {
            api.prevent_exit();
            show(handle, "finish");
        }
        RunEvent::Exit => {
            handle.state::<system_audio::Capture>().stop();
            handle.state::<Service>().stop();
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(handle, "main"),
        _ => {}
    });
}
