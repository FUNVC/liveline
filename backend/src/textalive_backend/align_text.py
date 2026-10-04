"""TextAlive の原本がない歌詞（テキスト）の、単語・文字のタイミング候補を作る。

手がかりは、ユーザーが打った単語（taps）、Whisper の認識結果、ボーカルの音量、MMS の特徴量。
処理の流れは次のとおり。

1. 打った単語の位置で歌詞と Whisper の文字を区切り、区間ごとに読み（かな）で対応づける
2. 対応が取れた単語は Whisper の時刻（補正つき）、打った単語は打った時刻を開始とする
3. 対応が取れなかった単語が続く区間は、前後の開始の間に MMS の強制アラインメントで割り当てる
4. それでも決まらない単語は、前後の開始の間を、ボーカルのある時間に、モーラ数で配分する
5. 単語の終わりをボーカルの音量で決め、単語内の文字を配分する

時刻はすべてミリ秒（ローカル音源の時刻）。
"""

from dataclasses import dataclass
from itertools import pairwise

import numpy as np

from . import forced
from .align import (
    FAR_WORDS,
    MIN_RUN,
    VOCAL_HOP_MS,
    VOCAL_MIN_RATIO,
    AlignResult,
    WhisperWord,
    _fill_gaps,
    _keep_runs,
    _vocal_ratio,
    kana,
    needleman_wunsch,
    whisper_chars,
)
from .lyrics_text import reading as auto_reading

# Whisper の単語の開始は、長く伸ばす単語などで数百 ms 早く出る。対応が取れた単語は、その単語だけを Whisper の位置の近く
# （REFINE_WINDOW_MS）で強制アラインメントして取り直し、Whisper の位置との差が REFINE_ACCEPT_MS の範囲にあるときだけ採る
REFINE_WINDOW_MS = (-400, 1200)
REFINE_ACCEPT_MS = (-200, 800)
REFINE_MIN_WORD_MS = 600
# 取り直した位置と Whisper の位置がこれ以上離れている単語は、どちらかが外れているので、信頼度を下げて要確認に出す
DISAGREE_MS = 300
DISAGREED = 0.4
# 強制アラインメントの窓は、両端の既知の単語からこの分だけ内側に取る（単語の長さ分、前の単語の中を避ける）
GUARD_MS = 150
# 強制アラインメントの窓がこれより長いと、間奏や歌詞にない発声を含みやすく、数秒ずれることがある
LONG_WINDOW_MS = 10000
# 単語の終わり: 発声の途切れがこの長さ未満なら続きとみなす。単語の長さの上限と、発声が取れないときの 1 モーラの長さ
END_GAP_MS = 120
MAX_WORD_MS = 4000
MORA_MS = 200
# 打った時刻の信頼度。確定値として扱う
TAPPED = 1.0
# ブロックの頭（空行のあと）は前に間奏などがあることが多く、時刻がずれやすい。打っていなければ、必ず要確認に出る値まで下げる
BLOCK_HEAD_FACTOR = 0.45
# 強制アラインメントだけで決めた単語、配分だけで決めた単語の信頼度
FORCED = 0.55
INTERPOLATED = 0.3

SMALL_KANA = "ゃゅょぁぃぅぇぉゎ"


@dataclass
class _Word:
    key: str
    chars: list[str]
    kana: str
    phrase: int
    first: int  # 文字番号（歌詞全体の通し）
    block_head: bool  # 空行のあとのフレーズの、最初の単語


def _mora(reading: str) -> int:
    # 小書きのかなは前の音と 1 モーラになる。促音と長音は 1 モーラとして数える
    return max(sum(c not in SMALL_KANA for c in reading), 1)


def _words(lyrics: dict) -> tuple[list[_Word], int]:
    """歌の行の、読みがある単語と、歌詞全体の文字数。"""
    words, index = [], 0
    for pi, phrase in enumerate(lyrics["phrases"]):
        head_pending = phrase.get("blockStart", False)
        for wi, w in enumerate(phrase["words"]):
            n = len(w["chars"])
            reading = w.get("reading") or auto_reading("".join(w["chars"]))
            if phrase["sung"] and n and reading:
                words.append(_Word(f"{pi}-{wi}", w["chars"], reading, pi, index, head_pending))
                head_pending = False
            index += n
    return words, index


def _match(words: list[_Word], taps: dict[str, float], wk: str, wt: list[float], bias_ms: float) -> dict[int, int]:
    """単語番号 → Whisper の文字番号（単語の先頭）。打った単語の位置で、歌詞と Whisper を区切って対応づける。"""
    tk, start_of = "", {}
    for k, w in enumerate(words):
        start_of[k] = len(tk)
        tk += w.kana
    anchors = [(0, 0)]
    for k, w in enumerate(words):
        if w.key in taps:
            anchors.append((start_of[k], int(np.searchsorted(wt, taps[w.key] - bias_ms))))
    anchors.append((len(tk), len(wk)))
    matches: dict[int, int] = {}
    for (i1, c1), (i2, c2) in pairwise(anchors):
        sub_t, sub_w = tk[i1:i2], wk[c1:c2]
        if not sub_t or not sub_w:
            continue
        found = _keep_runs(needleman_wunsch(sub_t, sub_w, [0] * len(sub_t), [len(sub_w)] * len(sub_t)), MIN_RUN)
        for i, c in _fill_gaps(sub_t, sub_w, found).items():
            matches[i1 + i] = c1 + c
    return {k: matches[pos] for k, pos in start_of.items() if pos in matches}


class _VocalTime:
    """実時間と「発声のある時間の積算」の変換。間奏に単語を置かないために、配分は積算の側で行う。"""

    def __init__(self, active: np.ndarray | None):
        self.active = active
        if active is not None:
            self.cum = np.concatenate([[0], np.cumsum(active)]) * VOCAL_HOP_MS
            self.frames = np.arange(len(self.cum))

    def to_axis(self, ms: float) -> float:
        if self.active is None:
            return ms
        return float(np.interp(ms / VOCAL_HOP_MS, self.frames, self.cum))

    def from_axis(self, axis: float) -> float:
        if self.active is None:
            return axis
        return float(np.interp(axis, self.cum, self.frames) * VOCAL_HOP_MS)

    def end_of(self, start_ms: float, fallback_ms: float) -> float:
        """start から発声が続く限りの終わり。発声が取れないときは fallback。"""
        if self.active is None:
            return start_ms + fallback_ms
        i = max(int(start_ms // VOCAL_HOP_MS), 0)
        limit = min(i + MAX_WORD_MS // VOCAL_HOP_MS, len(self.active))
        gap = END_GAP_MS // VOCAL_HOP_MS
        last, silent = i, 0
        for j in range(i, limit):
            if self.active[j]:
                last, silent = j, 0
            else:
                silent += 1
                if silent >= gap:
                    break
        return start_ms + fallback_ms if last == i else (last + 1) * VOCAL_HOP_MS


def _interpolate(words: list[_Word], known: dict[int, float], vocal: _VocalTime) -> dict[int, float]:
    """既知の開始がない単語を、前後の既知の単語の間に、ボーカルのある時間でモーラ数に比例して配分する。"""
    ks = sorted(known)
    size = [_mora(w.kana) for w in words]
    rates = [
        (vocal.to_axis(known[b]) - vocal.to_axis(known[a])) / sum(size[a:b])
        for a, b in pairwise(ks)
        if known[b] > known[a]
    ]
    # 区間の外側は、既知の単語の間の平均の速さで延ばす
    rate = float(np.median(rates)) if rates else float(MORA_MS)
    starts: dict[int, float] = {}
    for k in range(len(words)):
        if k in known:
            continue
        prev = max((m for m in ks if m < k), default=None)
        nxt = min((m for m in ks if m > k), default=None)
        if prev is not None and nxt is not None:
            a0, a1 = vocal.to_axis(known[prev]), vocal.to_axis(known[nxt])
            starts[k] = vocal.from_axis(a0 + (a1 - a0) * sum(size[prev:k]) / sum(size[prev:nxt]))
        elif prev is not None:
            starts[k] = vocal.from_axis(vocal.to_axis(known[prev]) + rate * sum(size[prev:k]))
        elif nxt is not None:
            starts[k] = vocal.from_axis(max(vocal.to_axis(known[nxt]) - rate * sum(size[k:nxt]), 0))
        else:
            starts[k] = k * MORA_MS * 3.0
    return starts


def _place_runs(
    words: list[_Word],
    known: dict[int, float],
    emission: np.ndarray,
    hop_ms: float,
) -> tuple[dict[int, float], dict[int, float]]:
    """既知の開始がない単語の連なりを、前後の既知の単語の間に強制アラインメントで割り当てる。

    返すのは、単語番号 → 開始時刻と、単語番号 → 窓の長さ（ms）。
    """
    end_ms = len(emission) * hop_ms
    starts: dict[int, float] = {}
    windows: dict[int, float] = {}
    k = 0
    while k < len(words):
        if k in known:
            k += 1
            continue
        j = k
        while j < len(words) and j not in known:
            j += 1
        lo = known[k - 1] + GUARD_MS if k > 0 else 0.0
        hi = known[j] - GUARD_MS if j < len(words) else end_ms
        for i, ms in forced.place(emission, hop_ms, [w.kana for w in words[k:j]], lo, hi).items():
            starts[k + i] = ms
            windows[k + i] = hi - lo
        k = j
    return starts, windows




def _split_chars(chars: list[str], start: float, end: float, tapped: dict[int, float]) -> list[tuple[float, float]]:
    """単語の [start, end] を、文字ごとに分ける。打った文字（文字番号 → 開始）は境目に固定し、その間は小さいかなを軽くして配分する。"""
    weights = [0.3 if c in SMALL_KANA else 1.0 for c in chars]
    # 打った時刻が逆転していても、境目は前の境目以上、終わり以下に収める
    points = [(0, start)]
    for i in sorted(tapped):
        if 0 < i < len(chars):
            points.append((i, min(max(tapped[i], points[-1][1]), end)))
    points.append((len(chars), end))
    spans: list[tuple[float, float]] = []
    for (a, ta), (b, tb) in pairwise(points):
        total = sum(weights[a:b])
        done = 0.0
        for i in range(a, b):
            spans.append((ta + (tb - ta) * done / total, ta + (tb - ta) * (done + weights[i]) / total))
            done += weights[i]
    return spans


def _refine(
    words: list[_Word],
    whisper_starts: dict[int, float],
    durations: dict[int, float],
    emission: np.ndarray,
    hop_ms: float,
) -> tuple[dict[int, float], set[int]]:
    """Whisper の位置で決めた開始を、強制アラインメントで取り直す。返すのは、採用した開始と、食い違った単語の集合。

    Whisper の単語が短い（durations）ときは元の位置のほうが正確なので、取り直さない。
    """
    starts: dict[int, float] = {}
    disagreed: set[int] = set()
    for k, t in whisper_starts.items():
        starts[k] = t
        if durations[k] < REFINE_MIN_WORD_MS:
            continue
        at = forced.place(emission, hop_ms, [words[k].kana], t + REFINE_WINDOW_MS[0], t + REFINE_WINDOW_MS[1]).get(0)
        if at is None:
            continue
        accepted = REFINE_ACCEPT_MS[0] <= at - t <= REFINE_ACCEPT_MS[1]
        if accepted:
            starts[k] = at
        if not accepted or abs(at - t) > DISAGREE_MS:
            disagreed.add(k)
    return starts, disagreed


def align_text(
    lyrics: dict,
    taps: dict[str, float],
    whisper: list[WhisperWord],
    bias_ms: int,
    vocal_active: np.ndarray | None,
    emission: np.ndarray | None,
    hop_ms: float,
) -> AlignResult:
    """candidate は文字ごとの [開始, 終了]。タイミングを決められない文字（歌でない行、記号だけの単語）は、直前の終わりに長さ 0 で置く。"""
    words, n_chars = _words(lyrics)
    wk, wt, wp = whisper_chars(whisper)
    whisper_word_ms = [w.end_ms - w.start_ms for w in whisper for _ in kana(w.text)]  # 文字ごとに、その文字がある Whisper の単語の長さ
    vocal = _VocalTime(vocal_active)

    found = _match(words, taps, wk, wt, bias_ms) if words and wk else {}
    known = {k: wt[c] + bias_ms for k, c in found.items()}
    disagreed: set[int] = set()
    if emission is not None:
        durations = {k: whisper_word_ms[c] for k, c in found.items()}
        known, disagreed = _refine(words, known, durations, emission, hop_ms)
    tapped = {k for k, w in enumerate(words) if w.key in taps}
    known.update({k: float(taps[words[k].key]) for k in tapped})

    placed, windows = _place_runs(words, known, emission, hop_ms) if emission is not None and known else ({}, {})
    interpolated = _interpolate(words, known | placed, vocal) if words else {}
    starts_by_word = known | placed | interpolated

    # 単語は歌詞の順に並ぶので、開始が逆転しないようにする（打った単語は動かさない）
    starts: list[float] = []
    for k in range(len(words)):
        s = starts_by_word[k]
        if k not in tapped:
            s = max(s, starts[-1] if starts else 0.0)
        starts.append(s)

    candidate = [[0, 0] for _ in range(n_chars)]
    assigned = [False] * n_chars
    confidence: dict[str, float] = {}
    for k, w in enumerate(words):
        s = starts[k]
        nxt = starts[k + 1] if k + 1 < len(words) else float("inf")
        e = min(vocal.end_of(s, _mora(w.kana) * MORA_MS), nxt)
        # フレーズの終わりを打ってあれば、フレーズの最後の単語の終わりにする
        phrase_end = taps.get(f"{w.phrase}-end")
        if phrase_end is not None and (k + 1 == len(words) or words[k + 1].phrase != w.phrase):
            e = min(phrase_end, nxt)
        e = max(e, s)
        # 文字を打ってあれば（キーは "単語のキー-単語内の文字番号"）、その文字の開始を境目にする。最後に打った文字は、単語の中に収める
        char_taps = {i: float(taps[f"{w.key}-{i}"]) for i in range(1, len(w.chars)) if f"{w.key}-{i}" in taps}
        if char_taps:
            e = min(max(e, max(char_taps.values())), nxt)
        for i, (cs, ce) in enumerate(_split_chars(w.chars, s, e, char_taps), w.first):
            candidate[i] = [round(cs), round(ce)]
            assigned[i] = True

        text = "".join(w.chars)
        if k in tapped:
            conf = TAPPED
        elif k in found:
            conf = DISAGREED if k in disagreed else 0.8 + 0.2 * wp[found[k]]
        elif k in placed:
            conf = FORCED
            if windows[k] > LONG_WINDOW_MS:
                conf *= 0.6  # 間奏や歌詞にない発声を含む窓
        else:
            conf = INTERPOLATED
        near = [m for m in (*found, *tapped) if abs(m - k) <= FAR_WORDS]
        if not near:
            conf *= 0.6  # 近くに打った単語や対応語がない
        if vocal_active is not None and _vocal_ratio(vocal_active, s) < VOCAL_MIN_RATIO:
            conf *= 0.6  # 歌声が出ていない位置
        if k not in tapped and w.block_head:
            conf *= BLOCK_HEAD_FACTOR
        if k not in tapped and ("ー" in text or text.isascii() and any(c.isalpha() for c in text)):
            conf *= 0.7  # 長音・英語は聞き取りがぶれやすい
        confidence[w.key] = round(conf, 3)

    cursor = 0
    for i in range(n_chars):
        if assigned[i]:
            cursor = candidate[i][1]
        else:
            candidate[i] = [cursor, cursor]

    return AlignResult(
        candidate=candidate,
        confidence=confidence,
        offset_ms=0,
        scale=1.0,
        matched=len(found),
        words=len(words),
    )
