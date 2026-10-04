"""見本タップの単語ごとの、強制アラインメントの位置。打ち間違いの疑いを見つけるために使う。

打った単語の読みを、前後の打った単語の読みも含めて、前の単語の時刻の少し前から次の単語の時刻の少し後までの
歌声に割り当て、真ん中の単語の位置を求める。単語だけを狭い窓に割り当てるより、外れた位置になりにくい。
"""

from dataclasses import dataclass

import numpy as np

from ..lyrics_text import reading as auto_reading
from . import forced

# 前の打った単語の時刻より前、次の打った単語の時刻より後に、窓を広げる長さ（ms）
LEAD_MS = 300
TRAIL_MS = 800


@dataclass
class Window:
    key: str
    first: int  # 割り当てる単語の範囲（読みがある単語の通し番号）
    last: int  # 含む
    lo_ms: float
    hi_ms: float


def readable_words(lyrics: dict) -> list[tuple[str, str]]:
    """歌の行の、読みがある単語の（キー "フレーズ番号-単語番号"、読み）。"""
    words = []
    for pi, phrase in enumerate(lyrics["phrases"]):
        if not phrase["sung"]:
            continue
        for wi, w in enumerate(phrase["words"]):
            reading = w.get("reading") or auto_reading("".join(w["chars"]))
            if w["chars"] and reading:
                words.append((f"{pi}-{wi}", reading))
    return words


def windows(keys: list[str], taps: dict[str, float]) -> list[Window]:
    """打った単語ごとの、強制アラインメントの窓。前後に打った単語がなければ、その単語自身の時刻を使う。"""
    tapped = [(i, taps[key]) for i, key in enumerate(keys) if key in taps]
    result = []
    for j, (i, ms) in enumerate(tapped):
        prev_i, prev_ms = tapped[j - 1] if j > 0 else (i, ms)
        next_i, next_ms = tapped[j + 1] if j + 1 < len(tapped) else (i, ms)
        result.append(Window(keys[i], prev_i, next_i, prev_ms - LEAD_MS, next_ms + TRAIL_MS))
    return result


def forced_positions(lyrics: dict, taps: dict[str, float], emission: np.ndarray, hop_ms: float) -> dict[str, float]:
    """打った単語のキー → 強制アラインメントで求めた開始時刻。求められなかった単語は含めない。"""
    words = readable_words(lyrics)
    keys = [key for key, _ in words]
    result: dict[str, float] = {}
    for w in windows(keys, taps):
        placed = forced.place(emission, hop_ms, [reading for _, reading in words[w.first : w.last + 1]], w.lo_ms, w.hi_ms)
        at = placed.get(keys.index(w.key) - w.first)
        if at is not None:
            result[w.key] = round(at)
    return result
