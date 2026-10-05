import numpy as np
import pytest
import soundfile

from textalive_backend.analysis import beats

RATE = beats.RATE


def click_track(bpm: float, seconds: float, path):
    """拍ごとに短い減衰する音を置いた音源。拍の間に弱い雑音も入れる。"""
    rng = np.random.default_rng(0)
    wave = rng.normal(0, 0.01, int(RATE * seconds)).astype(np.float32)
    t = np.arange(int(0.05 * RATE)) / RATE
    click = (np.sin(2 * np.pi * 1000 * t) * np.exp(-t * 80)).astype(np.float32)
    times = np.arange(1.0, seconds - 0.2, 60 / bpm)
    for s in times:
        i = int(s * RATE)
        wave[i : i + len(click)] += click
    soundfile.write(path, wave, RATE)
    return times


@pytest.mark.parametrize("bpm", [90, 120, 150])
def test_等間隔の拍をテンポどおりに検出し_拍の位置が実際の位置に近い(tmp_path, bpm):
    path = tmp_path / "click.wav"
    truth = click_track(bpm, 30, path)
    found = beats.detect(path)
    assert found["bpm"] == pytest.approx(bpm, abs=1.5)
    # 検出した拍のほとんどが、実際の拍の 40ms 以内にある
    errors = [np.abs(truth - b).min() for b in found["beats"]]
    assert np.mean(np.array(errors) < 0.04) > 0.9
    # 実際の拍のほとんどが、検出されている
    covered = [np.abs(np.array(found["beats"]) - t).min() for t in truth]
    assert np.mean(np.array(covered) < 0.04) > 0.9


def test_音がない音源には拍がない(tmp_path):
    path = tmp_path / "silence.wav"
    soundfile.write(path, np.zeros(RATE * 10, dtype=np.float32), RATE)
    assert beats.detect(path)["beats"] == []


def test_短すぎる音源は拍を検出しない(tmp_path):
    path = tmp_path / "short.wav"
    soundfile.write(path, np.zeros(RATE // 4, dtype=np.float32), RATE)
    assert beats.detect(path) == {"beats": [], "bpm": None}


def test_読み込めない音源は理由つきで失敗する(tmp_path):
    path = tmp_path / "broken.wav"
    path.write_bytes(b"not audio")
    with pytest.raises(RuntimeError, match="音源を読み込めません"):
        beats.detect(path)


@pytest.mark.parametrize("bpm", [90, 120, 150])
def test_BPMを渡すと_そのテンポの等間隔で_実際の拍の位置に合う(tmp_path, bpm):
    path = tmp_path / "click.wav"
    truth = click_track(bpm, 30, path)
    found = beats.detect(path, bpm)
    assert found["bpm"] == bpm
    assert np.diff(found["beats"]).mean() == pytest.approx(60 / bpm, abs=0.002)
    # 実際の拍のすべてが、検出した拍の 25ms 以内にある
    covered = [np.abs(np.array(found["beats"]) - t).min() for t in truth]
    assert max(covered) < 0.025


def test_BPMを渡せば_倍や半分のテンポとは取り違えない(tmp_path):
    path = tmp_path / "click.wav"
    click_track(75, 30, path)
    # 自動だと 150 BPM と取り違えることがあるテンポでも、指定どおりの間隔になる
    assert np.diff(beats.detect(path, 75)["beats"]).mean() == pytest.approx(0.8, abs=0.002)
