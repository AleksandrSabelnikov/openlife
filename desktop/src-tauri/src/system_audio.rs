//! Audio-only loopback. A pull returns the sample rate followed by mono f32 LE.
//! Only the local main webview has this capability. No file or network transport.
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{ipc::Response, State};

#[derive(Default)]
struct Buffer {
    rate: u32,
    pcm: Vec<u8>,
    muted: bool,
    failed: bool,
}

impl Buffer {
    fn push(&mut self, data: &[u8]) {
        if self.muted {
            return;
        }
        // Never replay more than a quarter second after a stalled webview.
        let limit = self.rate as usize;
        self.pcm.extend_from_slice(data);
        if self.pcm.len() > limit {
            let excess = (self.pcm.len() - limit).next_multiple_of(4);
            self.pcm.drain(..excess);
        }
    }

    fn mute(&mut self, muted: bool) {
        self.pcm.clear();
        self.muted = muted;
    }

    fn read(&mut self) -> Vec<u8> {
        let mut data = self.rate.to_le_bytes().to_vec();
        data.append(&mut self.pcm);
        data
    }
}

type Shared = Arc<Mutex<Buffer>>;

struct Session {
    id: String,
    buffer: Shared,
    last: Instant,
    #[cfg(not(windows))]
    child: std::process::Child,
    #[cfg(windows)]
    _lifetime: std::sync::mpsc::Sender<()>,
}

#[cfg(not(windows))]
impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(not(windows))]
fn begin(id: String) -> Result<Session, &'static str> {
    use std::{
        io::Read,
        process::{Command, Stdio},
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let exe = std::env::current_exe().map_err(|_| "unavailable")?;
        Command::new(exe.parent().ok_or("unavailable")?.join("OpenLifeAudio"))
    };
    #[cfg(target_os = "linux")]
    let mut command = {
        let mut cmd = Command::new("/usr/bin/parec");
        cmd.args([
            "--device=@DEFAULT_MONITOR@",
            "--raw",
            "--format=float32le",
            "--channels=1",
            "--rate=48000",
            "--latency-msec=40",
            "--client-name=OpenLife",
        ]);
        cmd
    };
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "unavailable")?;
    let mut pipe = child.stdout.take().unwrap();
    let buffer = Shared::default();
    let output = buffer.clone();
    std::thread::spawn(move || {
        #[cfg(target_os = "macos")]
        {
            let mut ready = [0; 4];
            if pipe.read_exact(&mut ready).is_err() || &ready != b"OL01" {
                output.lock().unwrap().failed = true;
                return;
            }
            output.lock().unwrap().rate = 48000;
        }
        let mut bytes = [0; 3840];
        while pipe.read_exact(&mut bytes).is_ok() {
            let mut queue = output.lock().unwrap();
            queue.rate = 48000;
            queue.push(&bytes);
        }
        output.lock().unwrap().failed = true;
    });
    Ok(Session {
        id,
        buffer,
        last: Instant::now(),
        child,
    })
}

#[cfg(windows)]
fn begin(id: String) -> Result<Session, &'static str> {
    let buffer = Shared::default();
    let output = buffer.clone();
    let (lifetime, stop) = std::sync::mpsc::channel();
    // Keep creation, use and destruction of the WASAPI stream on one thread.
    std::thread::spawn(move || match loopback(&output) {
        Ok(_stream) => {
            let _ = stop.recv();
        }
        Err(_) => output.lock().unwrap().failed = true,
    });
    Ok(Session {
        id,
        buffer,
        last: Instant::now(),
        _lifetime: lifetime,
    })
}

#[cfg(windows)]
fn loopback(buffer: &Shared) -> Result<cpal::Stream, &'static str> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    // WASAPI opens a render endpoint as input with AUDCLNT_STREAMFLAGS_LOOPBACK.
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("unavailable")?;
    let config = device.default_output_config().map_err(|_| "unavailable")?;
    if config.sample_format() != cpal::SampleFormat::F32 {
        return Err("unavailable");
    }
    let channels = config.channels() as usize;
    let output = buffer.clone();
    let errors = buffer.clone();
    let mut mono = Vec::new();
    let stream = device
        .build_input_stream(
            &config.config(),
            move |data: &[f32], _| {
                mono.clear();
                for frame in data.chunks_exact(channels) {
                    let sample = frame.iter().sum::<f32>() / channels as f32;
                    mono.extend_from_slice(&sample.to_le_bytes());
                }
                output.lock().unwrap().push(&mono);
            },
            move |_| errors.lock().unwrap().failed = true,
            None,
        )
        .map_err(|_| "unavailable")?;
    stream.play().map_err(|_| "unavailable")?;
    buffer.lock().unwrap().rate = config.sample_rate().0;
    Ok(stream)
}

#[derive(Default)]
pub struct Capture(Mutex<Option<Session>>);

impl Capture {
    pub fn stop(&self) {
        self.0.lock().unwrap().take();
    }

    pub fn expire(&self) {
        let mut slot = self.0.lock().unwrap();
        if slot
            .as_ref()
            .is_some_and(|s| s.last.elapsed() > Duration::from_secs(8))
        {
            slot.take();
        }
    }
}

#[tauri::command]
pub fn system_audio(
    capture: State<Capture>,
    action: &str,
    id: String,
) -> Result<Response, &'static str> {
    let mut slot = capture.0.lock().unwrap();
    if action == "start" {
        if slot.is_some() {
            return Err("busy");
        }
        *slot = Some(begin(id)?);
        return Ok(Response::new(Vec::new()));
    }
    let session = slot.as_mut().filter(|s| s.id == id).ok_or("closed")?;
    session.last = Instant::now();
    if action == "stop" {
        slot.take();
        return Ok(Response::new(Vec::new()));
    }
    let mut queue = session.buffer.lock().unwrap();
    if queue.failed {
        return Err("disconnected");
    }
    match action {
        "read" => return Ok(Response::new(queue.read())),
        "pause" | "resume" => queue.mute(action == "pause"),
        _ => return Err("unknown"),
    }
    Ok(Response::new(Vec::new()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_queue_discards_paused_audio_and_preserves_frame_alignment() {
        let mut queue = Buffer {
            rate: 48000,
            ..Default::default()
        };
        for sample in 0..16000_u32 {
            queue.push(&sample.to_le_bytes());
        }
        let packet = queue.read();
        assert_eq!(packet.len(), 48004);
        assert_eq!(packet[..4], 48000_u32.to_le_bytes());
        assert_eq!(packet[4..8], 4000_u32.to_le_bytes());
        queue.push(&0.25_f32.to_le_bytes());
        queue.mute(true);
        queue.push(&0.5_f32.to_le_bytes());
        queue.mute(false);
        queue.push(&0.75_f32.to_le_bytes());
        assert_eq!(queue.read()[4..], 0.75_f32.to_le_bytes());
        assert_eq!(queue.read().len(), 4);
    }
}
