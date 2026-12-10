//! Remote product WebView has no privileged IPC. Only the native menu can open a microphone.
use openlife_capture_core as capture;
use std::{
    fs,
    io::{self, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

struct Take {
    child: Child,
    drain: thread::JoinHandle<io::Result<u64>>,
    raw: PathBuf,
}
#[derive(Default)]
struct Recorder(Mutex<Option<Take>>);

fn key_path() -> io::Result<PathBuf> {
    std::env::var_os("OPENLIFE_DESKTOP_KEY_FILE")
        .map(PathBuf::from)
        .ok_or_else(|| io::ErrorKind::NotFound.into())
}
fn launch_capture(dir: PathBuf, device: &str) -> io::Result<Take> {
    let key = capture::key_from_file(&key_path()?)?;
    fs::create_dir_all(&dir)?;
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let raw = dir.join(format!("take-{nonce}.olc"));
    let file = capture::create(&raw)?;
    let format = if cfg!(target_os = "macos") {
        "avfoundation"
    } else if cfg!(windows) {
        "dshow"
    } else {
        "pulse"
    };
    let mut ffmpeg = Command::new("ffmpeg");
    ffmpeg.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-thread_queue_size",
        "64",
        "-f",
        format,
        "-i",
        device,
    ]);
    if let Some(system) = std::env::var_os("OPENLIFE_SYSTEM_DEVICE") {
        ffmpeg.args(["-thread_queue_size","64","-f",format,"-i"]).arg(system)
            .args(["-filter_complex","[0:a]aresample=16000:async=1:first_pts=0[a];[1:a]aresample=16000:async=1:first_pts=0[b];[a][b]amix=inputs=2:duration=longest:normalize=1[m]","-map","[m]"]);
    }
    let child = ffmpeg
        .args([
            "-vn", "-t", "3900", "-ar", "16000", "-ac", "1", "-f", "s16le", "pipe:1",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(e) => {
            drop(file);
            fs::remove_file(raw)?;
            return Err(e);
        }
    };
    let stdout = child.stdout.take().unwrap();
    let drain = thread::spawn(move || capture::seal(stdout, file, &key));
    Ok(Take { child, drain, raw })
}
fn finish(mut take: Take, export: bool) -> io::Result<PathBuf> {
    if let Some(mut stdin) = take.child.stdin.take() {
        let _ = stdin.write_all(b"q\n");
    }
    for _ in 0..20 {
        if take.child.try_wait()?.is_some() {
            break;
        }
        thread::sleep(Duration::from_millis(50))
    }
    if take.child.try_wait()?.is_none() {
        let _ = take.child.kill();
    }
    take.child.wait()?;
    take.drain
        .join()
        .map_err(|_| io::Error::other("writer stopped"))??;
    if !export {
        return Ok(take.raw);
    }
    let out = take.raw.with_extension("wav");
    let key = capture::key_from_file(&key_path()?)?;
    capture::finalize(&take.raw, &out, &key)?;
    fs::remove_file(take.raw)?;
    Ok(out)
}
fn main() {
    let origin: tauri::Url = std::env::var("OPENLIFE_DESKTOP_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:8080".into())
        .parse()
        .expect("Invalid OpenLife URL");
    assert!(
        origin.username().is_empty()
            && origin.password().is_none()
            && origin.query().is_none()
            && origin.fragment().is_none()
    );
    assert!(
        origin.scheme() == "https"
            || (origin.scheme() == "http" && origin.host_str() == Some("127.0.0.1"))
    );
    let trusted = origin.origin();
    let app = tauri::Builder::default()
        .manage(Recorder::default())
        .setup(move |app| {
            let menu = tauri::menu::MenuBuilder::new(app)
                .item(&tauri::menu::MenuItemBuilder::with_id("start","Записать с выбранного устройства").accelerator("CmdOrCtrl+Alt+R").build(app)?)
                .item(&tauri::menu::MenuItemBuilder::with_id("stop","Остановить и сохранить WAV").accelerator("CmdOrCtrl+Alt+S").build(app)?)
                .text("recovery", "Восстановить незавершённые WAV")
                .build()?;
            let mut tray=tauri::tray::TrayIconBuilder::with_id("capture").tooltip("OpenLife").menu(&menu);
            if let Some(icon)=app.default_window_icon(){tray=tray.icon(icon.clone())}
            tray.build(app)?;
            app.set_menu(menu)?;
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(origin.join("/app")?))
                .title("OpenLife")
                .on_navigation(move |url| url.origin() == trusted)
                .build()?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            let Some(window) = app.get_webview_window("main") else {
                return;
            };
            let state = app.state::<Recorder>();
            let Ok(mut guard) = state.0.lock() else {
                return;
            };
            let Ok(dir) = app.path().app_local_data_dir().map(|p| p.join("captures")) else {
                return;
            };
            match event.id().as_ref() {
                "start" if guard.is_none() => {
                    let Ok(device) = std::env::var("OPENLIFE_CAPTURE_DEVICE") else {
                        let _ =
                            window.set_title("OpenLife — сначала выберите OPENLIFE_CAPTURE_DEVICE");
                        return;
                    };
                    match launch_capture(dir, &device) {
                        Ok(t) => {
                            let path=t.raw.clone();
                            *guard = Some(t);
                            let _ = window.set_title("OpenLife — открываем устройство");
                            let handle=app.clone();
                            thread::spawn(move || {
                                let mut indicated=false;
                                loop {
                                    thread::sleep(Duration::from_secs(1));
                                    let recorder=handle.state::<Recorder>();
                                    let Ok(mut state)=recorder.0.lock() else{break};
                                    let Some(t)=state.as_mut() else{break};
                                    if t.raw!=path {break}
                                    if t.child.try_wait().ok().flatten().is_some(){
                                        let _=finish(state.take().unwrap(),false);
                                        if let Some(w)=handle.get_webview_window("main"){let _=w.set_title("OpenLife — захват остановлен; проверьте восстановление WAV");}
                                        if let Some(tray)=handle.tray_by_id("capture"){let _=tray.set_tooltip(Some("OpenLife"));}
                                        break
                                    }
                                    if !indicated && fs::metadata(&path).map(|m|m.len()>20).unwrap_or(false){
                                        indicated=true;
                                        if let Some(w)=handle.get_webview_window("main"){let _=w.set_title("● OpenLife — идёт запись");}
                                        if let Some(tray)=handle.tray_by_id("capture"){let _=tray.set_tooltip(Some("OpenLife — идёт запись"));}
                                    }
                                }
                            });
                        }
                        Err(_) => {
                            let _ = window.set_title("OpenLife — не удалось запустить захват");
                        }
                    }
                }
                "stop" => {
                    if let Some(t) = guard.take() {
                        if let Some(tray)=app.tray_by_id("capture"){let _=tray.set_tooltip(Some("OpenLife"));}
                        match finish(t, true) {
                            Ok(p) => {
                                let _ =
                                    window.set_title(&format!("OpenLife — WAV: {}", p.display()));
                            }
                            Err(_) => {
                                let _ = window.set_title(
                                    "OpenLife — WAV не сохранён; проверьте устройство и recovery",
                                );
                            }
                        }
                    }
                }
                "recovery" if guard.is_none() => {
                    let Ok(key) = key_path().and_then(|p| capture::key_from_file(&p)) else {
                        let _ = window.set_title("OpenLife — ключ восстановления недоступен");
                        return;
                    };
                    let mut count = 0;
                    if let Ok(files) = fs::read_dir(dir) {
                        for entry in files.flatten() {
                            let p = entry.path();
                            if p.extension().and_then(|x| x.to_str()) == Some("olc")
                                && capture::finalize(&p, &p.with_extension("wav"), &key).is_ok()
                            {
                                count += 1;
                            }
                        }
                    }
                    let _ = window.set_title(&format!("OpenLife — восстановлено WAV: {count}"));
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("Desktop initialization failed");
    app.run(|handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Ok(mut state) = handle.state::<Recorder>().0.lock() {
                if let Some(t) = state.take() {
                    let _ = finish(t, false);
                }
            }
        }
    });
}
