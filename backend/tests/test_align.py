import numpy as np

from textalive_backend.align import WhisperWord, align, fit_affine, needleman_wunsch

BIAS = 340


def full_band(tk: str, wk: str):
    return [0] * len(tk), [len(wk)] * len(tk)


def test_whisper_extra_text_at_both_ends_is_free():
    # Whisper が曲の頭と終わりに歌詞にない文字を出しても、中の対応は崩れない
    matches = needleman_wunsch("あいう", "ぞぞあいうぞぞ", *full_band("あいう", "ぞぞあいうぞぞ"))
    assert matches == {0: 2, 1: 3, 2: 4}


def test_fit_affine_ignores_outliers():
    x = np.arange(0, 200000, 5000, dtype=float)
    y = x * 1.03 + 250
    y[[3, 10, 20]] += 7000  # 別の箇所に対応づけた外れ値
    a, b = fit_affine(x, y)
    assert abs(a - 1.03) < 0.001 and abs(b - 250) < 50


def make_song():
    # 同じ文字列を含まない 16 単語（1 フレーズ 2 単語）。原本は 1 単語 1 秒おき、各単語 3 文字・長さ 800ms
    texts = ["あした", "きみと", "なつの", "ひかり", "そらを", "みあげ", "ふたり", "ほしに", "ねがい", "ゆめを", "まつり", "もりへ", "やまの", "われら", "りんご", "るるる"]
    lyrics = {"phrases": [{"sung": True, "words": [{"chars": list(texts[i])}, {"chars": list(texts[i + 1])}]} for i in range(0, 16, 2)]}
    original = []
    for i in range(16):
        original += [[i * 1000 + j * 800 // 3, i * 1000 + (j + 1) * 800 // 3] for j in range(3)]
    return texts, lyrics, original


def true_start(i: int) -> float:
    return i * 1000 * 1.02 + 500


def test_candidate_follows_whisper_and_fills_missing_words():
    texts, lyrics, original = make_song()
    # 4 語に 1 語は Whisper が出さない。Whisper の開始は実際より BIAS だけ早い
    whisper = [
        WhisperWord(texts[i], true_start(i) - BIAS, true_start(i) - BIAS + 700, 0.9)
        for i in range(16)
        if i % 4 != 3
    ]
    result = align(lyrics, original, original, whisper, BIAS)
    assert result.matched == 12 and result.words == 16
    assert abs(result.scale - 1.02) < 0.005
    for i in range(16):
        assert abs(result.candidate[i * 3][0] - true_start(i)) < 80, i
    # 単語内の文字は並びを保ち、単語の長さは原本の 800ms × 伸縮率
    assert all(a[0] <= a[1] <= b[0] for a, b in zip(result.candidate, result.candidate[1:]))
    # 対応のない単語は信頼度が対応した単語より低い
    assert result.confidence["1-1"] < result.confidence["0-0"] or result.confidence["1-1"] < 0.9


def test_unsung_phrase_keeps_confirmed_and_is_not_matched():
    texts, lyrics, original = make_song()
    lyrics["phrases"][0]["sung"] = False
    confirmed = [list(t) for t in original]
    confirmed[0] = [123, 456]
    whisper = [WhisperWord(texts[i], true_start(i) - BIAS, true_start(i) - BIAS + 700, 0.9) for i in range(2, 16)]
    result = align(lyrics, original, confirmed, whisper, BIAS)
    assert result.candidate[:6] == confirmed[:6]
    assert "0-0" not in result.confidence
    assert result.words == 14
