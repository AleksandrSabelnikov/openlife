#!/usr/bin/env bash
# Only for the isolated container and its own PulseAudio null sink.
set -euo pipefail
export XDG_RUNTIME_DIR="$(mktemp -d)"
export XDG_DATA_HOME="$(mktemp -d)"
export OPENLIFE_DESKTOP_KEY_FILE="$XDG_RUNTIME_DIR/key"
export OPENLIFE_DESKTOP_URL=http://127.0.0.1:8080
export OPENLIFE_CAPTURE_DEVICE=qa.monitor
umask 077
head -c 32 /dev/urandom > "$OPENLIFE_DESKTOP_KEY_FILE"
pulseaudio --start --exit-idle-time=-1
pactl load-module module-null-sink sink_name=qa rate=16000 channels=1 >/dev/null
ffmpeg -v error -re -f lavfi -i 'sine=frequency=350:sample_rate=16000' -t 45 -f pulse -device qa qa >/dev/null 2>&1 &
if [[ ${OPENLIFE_E2E_DUAL:-0} == 1 ]]; then
    pactl load-module module-null-sink sink_name=systemqa rate=48000 channels=2 >/dev/null
    export OPENLIFE_SYSTEM_DEVICE=systemqa.monitor
    ffmpeg -v error -re -f lavfi -i 'sine=frequency=780:sample_rate=48000' -t 45 -f pulse -device systemqa qa2 >/dev/null 2>&1 &
fi
python3 -m http.server 8080 --bind 127.0.0.1 --directory /work/src >/dev/null 2>&1 &
/work/src-tauri/target/debug/openlife-desktop &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
window="$(timeout 20 xdotool search --sync --onlyvisible --name '^OpenLife' | head -1)"
wait_title() {
    local until=$((SECONDS+20))
    while ((SECONDS < until)); do
        [[ $(xdotool getwindowname "$window") == *"$1"* ]] && return 0
        sleep .2
    done
    xdotool getwindowname "$window" >&2
    return 1
}
xdotool windowfocus "$window" key ctrl+alt+r
wait_title 'идёт запись'
xdotool key ctrl+alt+s
wait_title 'WAV:'
python3 - "$XDG_DATA_HOME" <<'PY'
import array,math,os,pathlib,sys,wave
files=list(pathlib.Path(sys.argv[1]).rglob('take-*.wav'))
assert len(files)==1
with wave.open(str(files[0])) as f:
    assert (f.getframerate(),f.getsampwidth(),f.getnchannels())==(16000,2,1)
    samples=array.array('h',f.readframes(f.getnframes()))
    assert len(samples)>=16000 and max(samples)>500
    if os.getenv('OPENLIFE_E2E_DUAL')=='1':
        for hz in (350,780):
            amp=2*abs(sum(v*complex(math.cos(i*2*math.pi*hz/16000),math.sin(i*2*math.pi*hz/16000))
                          for i,v in enumerate(samples)))/len(samples)
            assert amp>80,(hz,amp)
        print('Two independent sources present after 48k/16k mixing')
    print('Linux GTK native menu → Pulse monitor → encrypted checkpoints → WAV:',len(samples),'samples')
PY
