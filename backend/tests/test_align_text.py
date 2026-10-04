import numpy as np

from textalive_backend import forced
from textalive_backend.align import WhisperWord
from textalive_backend.align_text import align_text

BIAS = 340


def lyrics_of(*phrases, sung=True):
    # phrases: 単語（文字列）のリストのリスト
    return {"phrases": [{"sung": sung, "words": [{"chars": list(w)} for w in p]} for p in phrases]}


def run(lyrics, taps, whisper, emission=None, hop=20.0):
    return align_text(lyrics, taps, whisper, BIAS, None, emission, hop)


def start_of(result, lyrics, key):
    pi, wi = map(int, key.split("-"))
    index = sum(len(w["chars"]) for p in lyrics["phrases"][:pi] for w in p["words"])
    index += sum(len(w["chars"]) for w in lyrics["phrases"][pi]["words"][:wi])
    return result.candidate[index][0]


TEXTS = ["あした", "きみと", "なつの", "ひかり", "そらを", "みあげ", "ふたり", "ほしに", "ねがい", "ゆめを", "まつり", "もりへ"]


def song():
    return lyrics_of(*[TEXTS[i : i + 2] for i in range(0, 12, 2)])


def true_start(i):
    return i * 1000 + 500


def test_打った単語は確定値のまま_対応のない単語は前後の間に入る():
    lyrics = song()
    # 4 語に 1 語は Whisper が出さない。Whisper の開始は実際より BIAS だけ早い
    whisper = [WhisperWord(TEXTS[i], true_start(i) - BIAS, true_start(i) - BIAS + 700, 0.9) for i in range(12) if i % 4 != 3]
    taps = {"2-0": 4321}  # 4 語目。実際の位置（4500）と違う値を打つ
    result = run(lyrics, taps, whisper)

    assert start_of(result, lyrics, "2-0") == 4321
    assert result.confidence["2-0"] == 1.0
    assert abs(start_of(result, lyrics, "0-0") - true_start(0)) < 80
    # 3 語目（Whisper なし）は、前後の対応語の間にある
    assert start_of(result, lyrics, "1-1") > start_of(result, lyrics, "1-0")
    assert start_of(result, lyrics, "1-1") < start_of(result, lyrics, "2-0")
    assert result.confidence["1-1"] < result.confidence["0-0"]
    starts = [c[0] for c in result.candidate]
    assert starts == sorted(starts)


def test_対応づけは打った単語をまたがない():
    # 同じ単語が 2 か所にあり、Whisper には後ろの 1 か所だけある。間に打った単語があれば、前の単語には対応しない
    lyrics = lyrics_of(["あした", "きみと"], ["なつの", "あした"])
    whisper = [WhisperWord("あした", 3500 - BIAS, 3900 - BIAS, 0.9)]
    result = run(lyrics, {"1-0": 2500}, whisper)

    assert abs(start_of(result, lyrics, "1-1") - 3500) < 10
    assert start_of(result, lyrics, "0-0") < 2500
    assert result.matched == 1


def test_歌でない行と記号だけの単語は直前の終わりに長さ0で置く():
    lyrics = lyrics_of(["あした", "!", "きみと"])
    lyrics["phrases"].insert(0, {"sung": False, "words": [{"chars": list("作詞")}]})
    result = run(lyrics, {"1-0": 1000, "1-2": 2000}, [])

    assert result.candidate[:2] == [[0, 0], [0, 0]]
    bang = result.candidate[5]
    assert bang[0] == bang[1] == result.candidate[4][1]
    assert set(result.confidence) == {"1-0", "1-2"}


def test_読みの上書きが対応づけに使われる():
    lyrics = lyrics_of(["未来", "なつの"])
    lyrics["phrases"][0]["words"][0]["reading"] = "あした"
    whisper = [WhisperWord("あした", 1000 - BIAS, 1400 - BIAS, 0.9)]
    result = run(lyrics, {"0-1": 3000}, whisper)

    assert abs(start_of(result, lyrics, "0-0") - 1000) < 10
    assert result.matched == 1


def emission_with(tokens: dict[int, str], frames=30):
    # 指定したフレームだけで、その文字の確率が高い特徴量
    e = np.full((frames, len(forced.LABELS)), -20.0, dtype=np.float32)
    e[:, 0] = -0.01
    for frame, c in tokens.items():
        e[frame, 0] = -20.0
        e[frame, forced.LABEL_INDEX[c]] = -0.01
    return e


def test_ローマ字への変換():
    assert forced.romaji("きょう") == "kyou"
    assert forced.romaji("みらい") == "mirai"
    assert forced.romaji("ー!") == ""


def test_強制アラインメントは窓の位置を足して単語の開始を返す():
    e = emission_with({5: "a", 6: "a", 12: "i", 13: "i"})
    assert forced.place(e, 20.0, ["あ", "い"], 40.0, 600.0) == {0: 100.0, 1: 240.0}
    assert forced.place(e, 20.0, ["あ", "い"], 40.0, 60.0) == {}  # 窓が狭すぎる


def test_対応のない単語の連なりは強制アラインメントで決まる():
    # 配分では中央（400ms）になる単語が、特徴量では 440ms にある
    lyrics = lyrics_of(["あ", "い", "う"])
    e = emission_with({5: "a", 22: "i", 35: "u"}, frames=40)
    result = run(lyrics, {"0-0": 100, "0-2": 700}, [], e)

    assert abs(start_of(result, lyrics, "0-1") - 440) < 1
    assert result.confidence["0-1"] < 1.0


def test_打っていないブロックの頭は要確認に出る_打てば確定値():
    lyrics = lyrics_of(["あした", "きみと"], ["なつの", "ひかり"])
    lyrics["phrases"][1]["blockStart"] = True
    whisper = [WhisperWord(w, 1000 * i + 500 - BIAS, 1000 * i + 900 - BIAS, 1.0) for i, w in enumerate(["あした", "きみと", "なつの", "ひかり"])]

    untapped = run(lyrics, {"0-0": 500}, whisper)
    assert untapped.confidence["1-0"] < 0.5 < untapped.confidence["1-1"]

    tapped = run(lyrics, {"0-0": 500, "1-0": 2500}, whisper)
    assert tapped.confidence["1-0"] == 1.0


def refine_case(whisper_ms, onset_ms):
    # 「あいう」を 1 語だけ。Whisper の単語は whisper_ms の範囲、特徴量では onset_ms から「あ・い・う」が出る
    lyrics = lyrics_of(["あいう"])
    frame = int(onset_ms / 20)
    e = emission_with({frame: "a", frame + 5: "i", frame + 10: "u"}, frames=150)
    whisper = [WhisperWord("あいう", whisper_ms[0], whisper_ms[1], 0.9)]
    return lyrics, run(lyrics, {}, whisper, e)


def test_長いWhisperの単語は強制アラインメントで開始を取り直し_離れていれば要確認に出る():
    lyrics, result = refine_case((1000, 2000), 1700)  # Whisper の位置（1340）から 360ms 後
    assert abs(start_of(result, lyrics, "0-0") - 1700) < 25
    assert result.confidence["0-0"] < 0.5


def test_取り直した位置が離れすぎていれば_Whisperの位置のまま要確認に出る():
    lyrics, result = refine_case((1000, 2000), 2400)  # 1340 から 1060ms 後
    assert start_of(result, lyrics, "0-0") == 1340
    assert result.confidence["0-0"] < 0.5


def test_短いWhisperの単語は取り直さない():
    lyrics, result = refine_case((1000, 1300), 1700)
    assert start_of(result, lyrics, "0-0") == 1340
    assert result.confidence["0-0"] >= 0.8


def test_フレーズの終わりを打てば_そのフレーズの最後の単語の終わりになる():
    lyrics = lyrics_of(["あした", "きみと"], ["なつの", "ひかり"])
    taps = {"0-0": 1000, "0-1": 2000, "1-0": 5000, "1-1": 6000, "0-end": 2300}
    result = run(lyrics, taps, [])
    # 0-1 は最後の単語。打たなければ 200ms × モーラ数 = 600ms 後の 2600ms で終わるが、打った 2300ms を使う
    assert result.candidate[5][1] == 2300
    # フレーズの途中の単語は、次の単語の開始までしか伸びない
    assert result.candidate[2][1] <= 2000


def test_打った文字を境目にし_その間は小さいかなを軽くして配分する():
    # 「きょうと」: き・ょ・う・と。単語の開始と「う」「と」を打つ。「ょ」は「き」の中に収まる
    lyrics = lyrics_of(["きょうと"])
    taps = {"0-0": 1000, "0-0-2": 1600, "0-0-3": 1900}
    result = run(lyrics, taps, [])
    starts = [c[0] for c in result.candidate]
    assert starts[0] == 1000 and starts[2] == 1600 and starts[3] == 1900
    assert 1000 < starts[1] < 1600  # 「ょ」は「き」と「う」の間
    assert result.candidate[1][1] - result.candidate[1][0] < result.candidate[0][1] - result.candidate[0][0]  # 小さいかなは短い
    # 文字の終わりは次の文字の開始
    assert [c[1] for c in result.candidate[:3]] == starts[1:4]


def test_文字を打っても単語の外には出ない_打つ時刻が逆転していても境目は進む():
    lyrics = lyrics_of(["あいう"], ["えお"])
    taps = {"0-0": 1000, "0-0-1": 2500, "0-0-2": 2000, "1-0": 3000}
    result = run(lyrics, taps, [])
    starts = [c[0] for c in result.candidate]
    assert starts == sorted(starts)
    assert result.candidate[2][1] <= 3000
