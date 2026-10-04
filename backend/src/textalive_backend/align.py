"""歌詞と Whisper の認識結果の対応づけから、単語・文字のタイミング候補を作る。

Phase 0 の検証で、MFA は歌声では使えず、Whisper の単語時刻と歌詞を読み（かな）で対応づける
方式が目標精度に届くことが分かっている。処理の流れは次のとおり。

1. 歌詞全体と Whisper の文字を、帯なしで対応づけ、原本の時刻と Whisper の時刻の 1 次式を求める
2. その 1 次式の近くに帯を限って対応づけ直す（繰り返しの多い歌詞で別の箇所に対応しないため）
3. 対応づけられなかった区間は、前後の対応が取れた位置に挟んで、帯なしで対応づけ直す
4. それでも対応しない単語は、前後の対応から原本の間隔で補う

時刻はすべてミリ秒。歌詞側は TextAlive の時刻（原本）、候補はローカル音源の時刻。
"""

from dataclasses import dataclass
from itertools import pairwise

import numpy as np
import pykakasi

_kks = pykakasi.kakasi()

MATCH, MISS, GAP = 2, -1, -1
NEG = -(10**9)

# 帯の半幅。原本が 1 次式からこれ以上ずれた箇所は、帯なしの再対応づけに回る
BAND_MS = 6000
# 1 次式の当てはめで、対応を妥当とみなす誤差と、使う 2 点の最小間隔
INLIER_MS = 800
MIN_SPAN_MS = 10000
SCALE_RANGE = (0.9, 1.1)

# 帯つきの対応づけで、この文字数以上続いた一致だけを採用する
MIN_RUN = 3
# 単語の時刻を決めるときに見る、近くの対応語の数。ばらつき（中央値からの偏差の中央値）がこの値で信頼度 0.2 になる
NEIGHBORS = 5
SPREAD_MS = 600
# 対応語が最も近い 5 語でもこの語数より離れていたら、近くに対応語がないとみなす
FAR_WORDS = 10

# 発声の判定窓。単語の開始から窓の中で、発声フレームがこの割合に満たなければ発声区間外とみなす
VOCAL_HOP_MS = 10
VOCAL_WINDOW_MS = 200
VOCAL_MIN_RATIO = 0.3


def kana(text: str) -> str:
    # 漢字・英字を問わず読み（ひらがな）に揃え、記号と空白は捨てる
    out = "".join(item["hira"] for item in _kks.convert(text))
    return "".join(c for c in out if c.isalnum())


def needleman_wunsch(
    tk: str, wk: str, lo: list[int], hi: list[int]
) -> dict[int, int]:
    """tk の文字番号 → wk の文字番号。

    tk[i] が対応づけられる wk の範囲は [lo[i], hi[i])。wk の先頭と末尾の余りは罰しない
    （Whisper が曲の頭に歌詞にない文字列を出すため）。
    """
    n, m = len(tk), len(wk)
    prev = [0] * (m + 1)
    backs: list[bytearray] = []
    for r in range(1, n + 1):
        cur = [NEG] * (m + 1)
        back = bytearray(m + 1)
        c0 = max(lo[r - 1] - 1, 0)
        c1 = min(hi[r - 1], m)
        for c in range(c0, c1 + 1):
            best, how = NEG, 0
            if c > 0 and prev[c - 1] > NEG:
                best, how = prev[c - 1] + (MATCH if tk[r - 1] == wk[c - 1] else MISS), 1
            if prev[c] > NEG and prev[c] + GAP > best:
                best, how = prev[c] + GAP, 2
            if c > c0 and cur[c - 1] > NEG and cur[c - 1] + GAP > best:
                best, how = cur[c - 1] + GAP, 3
            cur[c], back[c] = best, how
        prev = cur
        backs.append(back)
    if n == 0:
        return {}
    c = max(range(m + 1), key=lambda c: prev[c])
    matches: dict[int, int] = {}
    r = n
    while r > 0:
        how = backs[r - 1][c]
        if how == 1:
            if tk[r - 1] == wk[c - 1]:
                matches[r - 1] = c - 1
            r, c = r - 1, c - 1
        elif how == 2:
            r -= 1
        else:
            c -= 1
    return matches


def _band(wt: np.ndarray, centers: np.ndarray, band_ms: float) -> tuple[list[int], list[int]]:
    lo = np.searchsorted(wt, centers - band_ms)
    hi = np.searchsorted(wt, centers + band_ms)
    # Whisper が何も出していない区間（間奏など）で帯が空になっても経路が途切れないよう、前の行から連続にする
    hi = np.maximum.accumulate(np.maximum(hi, lo))
    lo = np.maximum.accumulate(lo)
    lo[1:] = np.minimum(lo[1:], hi[:-1])
    return lo.tolist(), hi.tolist()


def _keep_runs(matches: dict[int, int], min_run: int) -> dict[int, int]:
    """歌詞側・Whisper 側の両方で連続して対応している区間だけを残す。かなは種類が少ないので、孤立した一致は偶然のことが多い。"""
    kept: dict[int, int] = {}
    run: list[int] = []
    for i in sorted(matches):
        if run and i == run[-1] + 1 and matches[i] == matches[run[-1]] + 1:
            run.append(i)
        else:
            if len(run) >= min_run:
                kept.update({j: matches[j] for j in run})
            run = [i]
    if len(run) >= min_run:
        kept.update({j: matches[j] for j in run})
    return kept


def _fill_gaps(tk: str, wk: str, matches: dict[int, int]) -> dict[int, int]:
    """対応が取れた文字に挟まれた区間を、帯なしで対応づけ直す。"""
    anchors = [(-1, -1), *sorted(matches.items()), (len(tk), len(wk))]
    result = dict(matches)
    for (i1, c1), (i2, c2) in pairwise(anchors):
        sub_t, sub_w = tk[i1 + 1 : i2], wk[c1 + 1 : c2]
        if not sub_t or not sub_w:
            continue
        found = needleman_wunsch(sub_t, sub_w, [0] * len(sub_t), [len(sub_w)] * len(sub_t))
        for i, c in found.items():
            result[i1 + 1 + i] = c1 + 1 + c
    return result


def fit_affine(x: np.ndarray, y: np.ndarray) -> tuple[float, float]:
    """y ≈ a·x + b を、外れ値に強い方法（RANSAC のあと内点で最小二乗）で求める。"""
    if len(x) < 2:
        return 1.0, float(np.median(y - x)) if len(x) else 0.0
    rng = np.random.default_rng(0)
    best_count, best = 0, None
    for _ in range(3000):
        i, j = rng.choice(len(x), 2, replace=False)
        dx = x[j] - x[i]
        if abs(dx) < MIN_SPAN_MS:
            continue
        a = (y[j] - y[i]) / dx
        if not SCALE_RANGE[0] <= a <= SCALE_RANGE[1]:
            continue
        b = y[i] - a * x[i]
        inliers = np.abs(y - (a * x + b)) < INLIER_MS
        if inliers.sum() > best_count:
            best_count, best = int(inliers.sum()), inliers
    if best is None or best_count < 2:
        return 1.0, float(np.median(y - x))
    a, b = np.polyfit(x[best], y[best], 1)
    if not SCALE_RANGE[0] <= a <= SCALE_RANGE[1]:
        return 1.0, float(np.median(y[best] - x[best]))
    return float(a), float(b)


@dataclass
class WhisperWord:
    text: str
    start_ms: float
    end_ms: float
    probability: float


@dataclass
class _Word:
    key: str
    text: str
    first: int  # 文字番号（歌詞全体の通し）
    last: int  # 最後の文字（含む）
    kana: str
    start_ta: int
    end_ta: int


@dataclass
class AlignResult:
    candidate: list[list[int]]
    confidence: dict[str, float]
    offset_ms: float
    scale: float
    matched: int
    words: int


def whisper_chars(whisper: list[WhisperWord]) -> tuple[str, list[float], list[float]]:
    """Whisper の認識結果を読みの文字に直す。時刻は、単語の中で文字ごとに等分する。"""
    wk, wt, wp = "", [], []
    for w in whisper:
        k = kana(w.text)
        for j in range(len(k)):
            wt.append(w.start_ms + (w.end_ms - w.start_ms) * j / len(k))
            wp.append(w.probability)
        wk += k
    return wk, wt, wp


def _words(lyrics: dict, original: list[list[int]]) -> list[_Word]:
    words, index = [], 0
    for pi, phrase in enumerate(lyrics["phrases"]):
        for wi, w in enumerate(phrase["words"]):
            n = len(w["chars"])
            text = "".join(w["chars"])
            if phrase["sung"] and n:
                words.append(
                    _Word(
                        f"{pi}-{wi}", text, index, index + n - 1, kana(text),
                        original[index][0], original[index + n - 1][1],
                    )
                )
            index += n
    return words


def _vocal_ratio(active: np.ndarray, start_ms: float) -> float:
    a = max(int(start_ms // VOCAL_HOP_MS), 0)
    window = active[a : a + VOCAL_WINDOW_MS // VOCAL_HOP_MS]
    return float(window.mean()) if len(window) else 0.0


def align(
    lyrics: dict,
    original: list[list[int]],
    confirmed: list[list[int]],
    whisper: list[WhisperWord],
    bias_ms: int,
    vocal_active: np.ndarray | None = None,
) -> AlignResult:
    """candidate は文字ごとの [開始, 終了]（ローカル音源の時刻）。歌でない行は confirmed のまま。

    bias_ms は Whisper の単語開始が実際より早く出る分で、対応づけた時刻に足す。
    """
    words = _words(lyrics, original)
    tk = "".join(w.kana for w in words)
    word_at = []  # tk の文字番号 → 単語番号
    start_of = {}  # 単語番号 → tk の先頭位置（読みがある単語だけ）
    for k, w in enumerate(words):
        if w.kana:
            start_of[k] = len(word_at)
        word_at.extend([k] * len(w.kana))

    wk, wt, wp = whisper_chars(whisper)
    wt_arr = np.array(wt)

    def word_starts(matches: dict[int, int]) -> dict[int, int]:
        return {k: matches[pos] for k, pos in start_of.items() if pos in matches}

    matches: dict[int, int] = {}
    a, b = 1.0, 0.0
    if tk and wk:
        # 1. 帯なしで全体を対応づけ、原本と Whisper の時刻の 1 次式を求める
        coarse = word_starts(needleman_wunsch(tk, wk, [0] * len(tk), [len(wk)] * len(tk)))
        ks = sorted(coarse)
        a, b = fit_affine(
            np.array([words[k].start_ta for k in ks], dtype=float),
            np.array([wt[coarse[k]] for k in ks], dtype=float),
        )
        # 2. 1 次式の近くに帯を限って対応づけ直し、3. 対応が取れなかった区間を帯なしで補う
        centers = np.array([a * words[word_at[i]].start_ta + b for i in range(len(tk))])
        lo, hi = _band(wt_arr, centers, BAND_MS)
        matches = _fill_gaps(tk, wk, _keep_runs(needleman_wunsch(tk, wk, lo, hi), MIN_RUN))

    found = word_starts(matches)  # 単語番号 → wk の位置
    # 原本の間隔は単語内では信頼できるので、Whisper の時刻は「1 次式からのずれ」として使う。
    # 1 語ごとの Whisper の時刻は数百 ms ぶれるため、近い対応語のずれの中央値で滑らかにする
    base = [a * w.start_ta + b + bias_ms for w in words]
    residual = {k: wt[c] + bias_ms - base[k] for k, c in found.items()}
    matched_ks = sorted(residual)
    shift, spread, reach = [], [], []
    for k in range(len(words)):
        near = sorted(matched_ks, key=lambda m: abs(m - k))[:NEIGHBORS]
        values = np.array([residual[m] for m in near])
        median = float(np.median(values)) if len(values) else 0.0
        shift.append(median)
        spread.append(float(np.median(np.abs(values - median))) if len(values) else SPREAD_MS)
        reach.append(abs(near[-1] - k) if len(near) == NEIGHBORS else len(words))

    starts: list[float] = []
    for k in range(len(words)):
        starts.append(max(base[k] + shift[k], starts[-1] if starts else 0.0))

    candidate = [list(t) for t in confirmed]
    confidence: dict[str, float] = {}
    for k, w in enumerate(words):
        s = starts[k]
        end = s + (w.end_ta - w.start_ta) * a
        if k + 1 < len(words):
            end = min(end, starts[k + 1])
        end = max(end, s)
        span = w.end_ta - w.start_ta
        for i in range(w.first, w.last + 1):
            for j in (0, 1):
                t = original[i][j]
                candidate[i][j] = round(s if span == 0 else s + (t - w.start_ta) * (end - s) / span)

        # ずれの見積もりが近くの対応語で揃っているほど高く、遠い・ばらついているほど低くする
        conf = max(1 - spread[k] / SPREAD_MS, 0.2)
        conf *= (0.8 + 0.2 * wp[found[k]]) if k in found else 0.85
        if reach[k] > FAR_WORDS:
            conf *= 0.6  # 近くに対応語がない
        if abs(shift[k]) > 1500:
            conf *= 0.7  # 原本と大きく違う
        if vocal_active is not None and _vocal_ratio(vocal_active, s) < VOCAL_MIN_RATIO:
            conf *= 0.6  # 歌声が出ていない位置
        if "ー" in w.text or w.text.isascii() and any(c.isalpha() for c in w.text):
            conf *= 0.7  # 長音・英語は聞き取りがぶれやすい
        confidence[w.key] = round(conf, 3)

    return AlignResult(
        candidate=candidate,
        confidence=confidence,
        offset_ms=round(b + bias_ms),
        scale=a,
        matched=len(found),
        words=len(words),
    )
