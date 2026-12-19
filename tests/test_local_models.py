import hashlib
import io
import tarfile
import wave
from contextlib import nullcontext
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

from openlife import local_models
from openlife.audio_cache import AudioModel
from openlife.local_speech import speech_ranges, timed_phrases
from openlife.remote_asr import GROQ_URL, LOCAL_MODELS, consent_scope


def test_audio_model_idle_deadline_moves_on_use_and_reloads_after_expiry(monkeypatch):
    clock = 0
    monkeypatch.setattr("openlife.audio_cache.monotonic", lambda: clock)

    @AudioModel
    def load(variant):
        return SimpleNamespace(variant=variant)

    first = load("small")
    clock = 50
    assert load("small") is first
    clock = 65
    load.expire(clock)
    assert load("small") is first
    clock = 126
    load.expire(clock)
    assert load("small") is not first
    assert first.variant == "small"


def test_audio_model_switch_releases_old_weights_before_load_and_can_retry():
    import weakref

    class Model:
        pass

    @AudioModel
    def load(variant):
        if variant == "missing":
            assert previous() is None
            raise OSError("missing weights")
        return Model()

    previous = weakref.ref(load("tiny"))
    with pytest.raises(OSError):
        load("missing")
    assert isinstance(load("tiny"), Model)


def test_speaker_input_keeps_pcm_at_block_boundaries_and_rejects_truncation(tmp_path):
    np = pytest.importorskip("numpy")
    from openlife.diarization import SherpaDiarization

    path = tmp_path / "conversation.wav"
    values = np.zeros(65539, dtype="<i2")
    values[-4:] = [-32768, 32767, -1, 1]
    with wave.open(str(path), "wb") as target:
        target.setparams((1, 2, 16000, 0, "NONE", ""))
        target.writeframes(values.tobytes())
    samples = SherpaDiarization._samples(path)
    assert samples.dtype == np.float32
    np.testing.assert_array_equal(samples, values.astype(np.float32) / 32768)
    path.write_bytes(path.read_bytes()[:-2])
    with pytest.raises(ValueError, match="truncated"):
        SherpaDiarization._samples(path)


def test_whisper_times_preserve_full_phrases_and_stay_inside_speaker_turn():
    result = SimpleNamespace(
        text="Мы решили продолжить. Какие сроки?",
        segment_texts=[" Мы решили", " продолжить.", " Какие сроки?"],
        segment_timestamps=[0.1, 1.0, 3.0],
        segment_durations=[0.9, 1.5, 1.1],
    )
    parts = timed_phrases(result, 20, 24)
    assert [(p.start, p.end, p.text) for p in parts] == [
        (20.1, 22.5, "Мы решили продолжить."),
        (23, 24, "Какие сроки?"),
    ]
    for offsets in ([0, 1], [0, 1, 2], [0, 1, float("nan")], [0, 1, 5]):
        result.segment_timestamps = offsets
        (whole,) = timed_phrases(result, 20, 24)
        assert (whole.start, whole.end, whole.text) == (20, 24, result.text)


def archive():
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:bz2") as bundle:
        for part in (*local_models.PARTS, "extra"):
            item = tarfile.TarInfo(f"sherpa-onnx-whisper-base/base-{part}")
            item.size = 3
            bundle.addfile(item, io.BytesIO(b"abc"))
    return data.getvalue()


def serve(monkeypatch, payload):
    data = archive()
    monkeypatch.setitem(local_models.ARCHIVES, "base", (len(data), hashlib.sha256(data).hexdigest()))
    response = httpx.Response(200, request=httpx.Request("GET", "https://example.test"), content=payload)
    monkeypatch.setattr(httpx, "stream", lambda *a, **kw: nullcontext(response))


@pytest.mark.parametrize("broken", ["truncated", "checksum"])
def test_bad_archive_preserves_selected_model(tmp_path, monkeypatch, broken):
    data = archive()
    serve(monkeypatch, data[:-1] if broken == "truncated" else bytes(len(data)))
    local_models.select(tmp_path, "tiny")
    with pytest.raises(ValueError, match="checksum"):
        local_models.install(tmp_path, "base", {})
    assert not (tmp_path / "base").exists()
    assert not (tmp_path / ".install").exists()
    assert (tmp_path / "selected").read_text() == "tiny"


def test_install_and_selection_are_separate_and_account_scoped(tmp_path, monkeypatch):
    cfg = SimpleNamespace(desktop_dir=tmp_path)
    owner, other = uuid4(), uuid4()
    root = local_models.directory(cfg, owner)
    serve(monkeypatch, archive())
    local_models.install(root, "base", {})
    assert len(list((root / "base").iterdir())) == 3
    assert not local_models.preference(cfg, owner)
    local_models.select(root, "base")
    assert local_models.preference(cfg, owner)["whisper_variant"] == "base"
    assert not local_models.preference(cfg, other)
    with pytest.raises(ValueError):
        local_models.select(root, "../other")
    (root / "base/base-tokens.txt").unlink()
    assert local_models.preference(cfg, owner) == {"remote_asr_url": None}
    local_models.select(root, "default")
    assert not local_models.preference(cfg, owner)


def test_cancel_download_and_account_cleanup(tmp_path, monkeypatch):
    serve(monkeypatch, archive())
    local_models.select(tmp_path, "tiny")
    job = {"state": "downloading", "name": "base"}
    monkeypatch.setitem(local_models._jobs, tmp_path, job)
    local_models.cancel(tmp_path)
    local_models._download(tmp_path, "base", job)
    assert local_models.catalog(tmp_path)["job"] is None
    assert not (tmp_path / "base").exists()
    assert (tmp_path / "selected").is_file()
    local_models.cancel(tmp_path, purge=True)
    assert not tmp_path.exists()


def test_local_scopes_are_distinct_and_tiny_keeps_previous_consent(monkeypatch):
    monkeypatch.setattr(
        "openlife.config.model_settings", lambda: SimpleNamespace(speech_model="whisper-large-v3")
    )
    assert set(LOCAL_MODELS.values()) == {"tiny", *local_models.ARCHIVES}
    assert consent_scope("local:whisper-tiny") == hashlib.sha256(b"local-asr-1|whisper-tiny").hexdigest()
    assert len({consent_scope(source) for source in (*LOCAL_MODELS, GROQ_URL)}) == 5


def test_speaker_models_require_both_files_and_separate_opt_in(tmp_path):
    root = tmp_path / "owner"
    weights = root / "speakers"
    weights.mkdir(parents=True)
    (weights / "embedding.onnx").write_bytes(b"fixture")
    with pytest.raises(ValueError, match="not_installed"):
        local_models.enable_speakers(root, True)
    (weights / "segmentation.onnx").write_bytes(b"fixture")
    assert not local_models.speaker_options(root)
    local_models.enable_speakers(root, True)
    assert local_models.speaker_options(root)["diarization_embedding"] == str(weights / "embedding.onnx")
    assert not local_models.speaker_options(tmp_path / "other")
    local_models.enable_speakers(root, False)
    assert not local_models.speaker_options(root)
    assert local_models.speakers_installed(root)


def test_failed_second_speaker_download_does_not_publish_partial_models(tmp_path, monkeypatch):
    def download(path, *args):
        if path.name == "embedding.onnx":
            raise ValueError("checksum")
        path.write_bytes(b"fixture")

    monkeypatch.setattr(local_models, "fetch", download)
    with pytest.raises(ValueError, match="checksum"):
        local_models.install(tmp_path, "speakers", {})
    assert not (tmp_path / "speakers").exists()
    assert not (tmp_path / ".install").exists()


def test_turn_boundaries_preserve_audio_and_skip_ambiguous_cuts():
    rate = 16000
    data = io.BytesIO()
    with wave.open(data, "wb") as out:
        out.setparams((1, 2, rate, 0, "NONE", ""))
        out.writeframes(bytes(80 * rate * 2))
    data.seek(0)
    with wave.open(data, "rb") as wav:
        turns = [(0, 2, "a"), (2, 4, "a"), (5, 9, "b"), (8, 11, "a"), (12, 80, "b")]
        ranges = list(speech_ranges(wav, turns))
    assert ranges[:2] == [(0, int(4.5 * rate)), (int(4.5 * rate), int(11.5 * rate))]
    assert ranges[-1][1] == 80 * rate
    assert all(end == start for (_, end), (start, _) in zip(ranges, ranges[1:]))
    assert all(0 < end - start <= 25 * rate for start, end in ranges)
