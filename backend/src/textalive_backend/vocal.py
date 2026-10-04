"""分離したボーカルから、音の立ち上がりと発声区間を検出する。時刻はすべてミリ秒。

立ち上がりは、200〜5000Hz のスペクトルの増え方の山。発声区間は、ボーカルの音量が出ている区間。
"""

import json
from pathlib import Path

import numpy as np
import soundfile

HOP_MS = 10
# 立ち上がりを見る周波数帯（Hz）と、フレームの長さ（ms）
ONSET_BAND = (200, 5000)
FRAME_MS = 25
# 音量の上位 40% の下限から、この dB 以内を発声とみなす
ACTIVE_DB = 12
# 発声の途切れがこの長さ未満なら 1 つの区間とみなす。この長さ未満の区間は、ノイズとして捨てる
MIN_GAP_MS = 120
MIN_SEGMENT_MS = 50


def onsets(mono: np.ndarray, rate: int) -> list[list[float]]:
    """[時刻, 強さ] の並び。局所的な平均より十分大きく、全体の上位 40% に入る山だけを立ち上がりとする。"""
    n = int(rate * FRAME_MS / 1000)
    hop = int(rate * HOP_MS / 1000)
    frames = np.lib.stride_tricks.sliding_window_view(mono, n)[::hop]
    spec = np.log1p(np.abs(np.fft.rfft(frames * np.hanning(n), axis=1)) * 50)
    freqs = np.fft.rfftfreq(n, 1 / rate)
    band = (freqs > ONSET_BAND[0]) & (freqs < ONSET_BAND[1])
    flux = np.concatenate([[0], np.maximum(np.diff(spec[:, band], axis=0), 0).sum(axis=1)])
    smooth = np.convolve(flux, np.ones(41) / 41, mode="same")
    floor = np.percentile(flux, 60)
    peaks = [
        i
        for i in range(2, len(flux) - 2)
        if flux[i] > flux[i - 1] and flux[i] >= flux[i + 1] and flux[i] > 1.5 * smooth[i] and flux[i] > floor
    ]
    return [[i * HOP_MS, round(float(flux[i]), 2)] for i in peaks]


def activity(mono: np.ndarray, rate: int) -> np.ndarray:
    """10ms ごとに、ボーカルが出ているかどうか。"""
    hop = int(rate * HOP_MS / 1000)
    frames = mono[: len(mono) // hop * hop].reshape(-1, hop)
    db = 20 * np.log10(np.sqrt((frames**2).mean(axis=1)) + 1e-6)
    return db > np.percentile(db, 60) - ACTIVE_DB


def segments(active: np.ndarray) -> list[list[int]]:
    """発声フレームの並びを、[開始, 終了] の区間にまとめる。短い途切れはつなぎ、短すぎる区間は捨てる。"""
    edges = np.flatnonzero(np.diff(np.concatenate([[0], active.astype(int), [0]]))) * HOP_MS
    merged: list[list[int]] = []
    for start, end in zip(edges[::2].tolist(), edges[1::2].tolist()):
        if merged and start - merged[-1][1] < MIN_GAP_MS:
            merged[-1][1] = end
        else:
            merged.append([start, end])
    return [s for s in merged if s[1] - s[0] >= MIN_SEGMENT_MS]


def detect(vocals: Path, dest: Path) -> None:
    samples, rate = soundfile.read(vocals, dtype="float32")
    mono = samples.mean(axis=1) if samples.ndim > 1 else samples
    dest.write_text(
        json.dumps({"onsets": onsets(mono, rate), "segments": segments(activity(mono, rate))}), encoding="utf-8"
    )
