"""音源から拍（ビート）の時刻を検出する。時刻はすべて秒。

立ち上がりの強さ（スペクトルフラックス）から、自己相関でテンポを求め、動的計画法で拍を並べる（Ellis 2007）。
BPM が分かっているときは、テンポを求めず、立ち上がりに最も合う位置から等間隔に拍を並べる。
拍子や小節の頭は求めない。小節の頭は、画面で手で決める。
"""

import subprocess
from pathlib import Path

import numpy as np

RATE = 22050
FRAME = 1024
HOP = 256
# テンポの探索範囲と、事前分布の中心（BPM）。事前分布は、倍・半分のテンポと取り違えるのを減らす
MIN_BPM, MAX_BPM = 60, 200
PRIOR_BPM = 120
# 拍の間隔が、求めたテンポの間隔からずれることへの罰の強さ。大きいほど、等間隔に近い並びを選ぶ
TIGHTNESS = 100
# BPM を渡したときの、拍の位置を探す細かさ（秒）と、立ち上がりの強さの山が音の立ち上がりより前にずれる量（秒）。
# 窓の端で音を拾い始めるので、山は実際の立ち上がりより少し前に出る
GRID_STEP = 0.002
ONSET_LAG = -0.032
# これより短い音源は、テンポを求められないので拍を検出しない（秒）
MIN_SECONDS = 4
# 立ち上がりの強さの計算を、この数のフレームずつ行う（メモリを抑えるため）
BLOCK = 2000


def load(audio: Path) -> np.ndarray:
    """ffmpeg で、モノラルの float32 にする。"""
    proc = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(audio), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"],
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"音源を読み込めません: {proc.stderr.decode(errors='replace').strip()}")
    return np.frombuffer(proc.stdout, dtype=np.float32)


def onset_strength(mono: np.ndarray) -> np.ndarray:
    """フレームごとの立ち上がりの強さ。周りより目立つ増え方だけを残し、標準偏差で割る。"""
    windows = np.lib.stride_tricks.sliding_window_view(mono, FRAME)[::HOP]
    window = np.hanning(FRAME)
    spec = np.concatenate(
        [np.log1p(np.abs(np.fft.rfft(windows[i : i + BLOCK] * window, axis=1)) * 50) for i in range(0, len(windows), BLOCK)]
    )
    flux = np.concatenate([[0], np.maximum(np.diff(spec, axis=0), 0).sum(axis=1)])
    # 約 0.5 秒の局所平均を引いて、音量の大きい区間に偏らないようにする
    local = np.convolve(flux, np.ones(43) / 43, mode="same")
    env = np.maximum(flux - local, 0)
    return env / (env.std() + 1e-9)


def beat_period(env: np.ndarray) -> float:
    """拍の間隔（フレーム数）。自己相関が大きく、事前分布に近いテンポを選ぶ。"""
    n = len(env)
    spectrum = np.fft.rfft(env, 2 * n)
    autocorr = np.fft.irfft(spectrum * np.conj(spectrum))[:n]
    # 拍の間隔がフレーム数の整数にならないと、山が隣のフレームに割れる。割れても倍のテンポに負けないよう、ならしておく
    autocorr = np.convolve(autocorr, [0.25, 0.5, 0.25], mode="same")
    lags = np.arange(1, n)
    bpm = 60 * RATE / HOP / lags
    in_range = (bpm >= MIN_BPM) & (bpm <= MAX_BPM)
    prior = np.exp(-0.5 * np.log2(bpm / PRIOR_BPM) ** 2)
    score = np.where(in_range, autocorr[lags] * prior, -np.inf)
    return float(lags[np.argmax(score)])


def track(env: np.ndarray, period: float) -> list[int]:
    """立ち上がりが強く、間隔がテンポに近い並びを、動的計画法で選ぶ。拍のフレーム番号を返す。"""
    n = len(env)
    taus = np.arange(max(1, round(period / 2)), round(period * 2) + 1)
    penalty = -TIGHTNESS * np.log(taus / period) ** 2
    score = env.copy()
    previous = np.full(n, -1)
    for t in range(n):
        reachable = taus <= t
        if not reachable.any():
            continue
        candidates = score[t - taus[reachable]] + penalty[reachable]
        best = int(np.argmax(candidates))
        if candidates[best] > 0:
            score[t] += candidates[best]
            previous[t] = t - taus[reachable][best]
    # 曲の終わりに近い、最も良い並びの終点から戻る
    end = n - int(period * 2) + int(np.argmax(score[max(0, n - int(period * 2)) :]))
    frames = []
    while end >= 0:
        frames.append(end)
        end = previous[end]
    return frames[::-1]


def grid(env: np.ndarray, bpm: float, duration: float) -> list[float]:
    """BPM から決まる等間隔の拍のうち、立ち上がりの強さの合計が最も大きくなる位置を選んで、曲の最後まで並べる。"""
    period = 60 / bpm
    frame_sec = HOP / RATE
    times = np.arange(len(env)) * frame_sec
    # 山の位置を、実際の立ち上がりの位置に直して合わせる
    offsets = np.arange(0, period, GRID_STEP)
    scores = [np.interp(np.arange(offset + ONSET_LAG, duration, period), times, env, right=0).sum() for offset in offsets]
    start = float(offsets[int(np.argmax(scores))])
    return [round(float(t), 3) for t in np.arange(start, duration, period)]


def detect(audio: Path, bpm: float | None = None) -> dict:
    """{"beats": 拍の時刻（秒）, "bpm": テンポ}。拍が見つからなければ beats は空。bpm を渡すと、そのテンポの等間隔の拍にする。"""
    mono = load(audio)
    if len(mono) < RATE * MIN_SECONDS:
        return {"beats": [], "bpm": None}
    env = onset_strength(mono)
    if bpm is not None:
        return {"beats": grid(env, bpm, len(mono) / RATE), "bpm": bpm}
    frames = track(env, beat_period(env))
    if len(frames) < 2:
        return {"beats": [], "bpm": None}
    beats = [round(f * HOP / RATE, 3) for f in frames]
    # 拍の間隔はフレーム単位でそろうので、中央値ではなく全体の平均で求める
    return {"beats": beats, "bpm": round(60 * (len(beats) - 1) / (beats[-1] - beats[0]), 1)}
