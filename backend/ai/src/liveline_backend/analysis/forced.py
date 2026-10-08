"""MMS の強制アラインメント。読みをローマ字にして、ボーカルの特徴量（emission）の指定範囲に割り当てる。

emission は ml.py の emission コマンドが作る（フレームごとの文字の対数確率、列 0 は blank）。
torch は重いので、割り当てを実際に行うときだけ読み込む。
"""

import numpy as np
import pykakasi

_kks = pykakasi.kakasi()

# torchaudio.pipelines.MMS_FA のラベルの順（blank の "-" が 0 番）
LABELS = ("-", "a", "i", "e", "n", "o", "u", "t", "s", "r", "m", "k", "l", "d", "g", "h", "y", "b", "p", "w", "c", "v", "j", "z", "f", "'", "q", "x")
LABEL_INDEX = {c: i for i, c in enumerate(LABELS)}

# 1 文字あたりに最低限必要なフレーム数。窓がこれより狭いと、割り当てを諦める
MIN_FRAMES_PER_TOKEN = 1.5


def romaji(reading: str) -> str:
    out = "".join(item["hepburn"] for item in _kks.convert(reading))
    return "".join(c for c in out.lower() if c in LABEL_INDEX and c != "-")


def place(
    emission: np.ndarray, hop_ms: float, readings: list[str], lo_ms: float, hi_ms: float
) -> dict[int, float]:
    """readings（歌詞の単語の読み）を [lo_ms, hi_ms) に割り当て、単語番号 → 開始時刻（ms）を返す。

    窓が狭すぎる、または割り当てが成り立たないときは空を返す。ローマ字にならない単語は結果に含めない。
    """
    import torch
    from torchaudio.functional import forced_align, merge_tokens

    lo, hi = max(int(lo_ms / hop_ms), 0), min(int(hi_ms / hop_ms), len(emission))
    tokens: list[int] = []
    owner: list[int] = []
    for k, reading in enumerate(readings):
        for c in romaji(reading):
            tokens.append(LABEL_INDEX[c])
            owner.append(k)
    if not tokens or hi - lo < len(tokens) * MIN_FRAMES_PER_TOKEN:
        return {}
    try:
        path, scores = forced_align(
            torch.from_numpy(emission[lo:hi])[None], torch.tensor([tokens], dtype=torch.int32), blank=0
        )
    except RuntimeError:
        return {}
    result: dict[int, float] = {}
    for span, k in zip(merge_tokens(path[0], scores[0].exp()), owner):
        result.setdefault(k, (lo + span.start) * hop_ms)
    return result
