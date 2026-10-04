from textalive_backend.analysis.check import LEAD_MS, TRAIL_MS, readable_words, windows


def test_窓は前後の打った単語の間に取り_打っていない単語は読みだけ含める():
    keys = ["0-0", "0-1", "0-2", "1-0"]
    taps = {"0-0": 1000, "0-2": 3000, "1-0": 5000}
    ws = {w.key: w for w in windows(keys, taps)}
    # 0-1 は打っていないので窓の持ち主にならないが、0-0 と 0-2 の窓には読みが入る
    assert set(ws) == {"0-0", "0-2", "1-0"}
    assert (ws["0-2"].first, ws["0-2"].last) == (0, 3)
    assert (ws["0-2"].lo_ms, ws["0-2"].hi_ms) == (1000 - LEAD_MS, 5000 + TRAIL_MS)
    assert (ws["0-0"].first, ws["0-0"].last) == (0, 2)


def test_最初と最後の打った単語は_自分の時刻を窓の端にする():
    ws = windows(["0-0", "0-1"], {"0-0": 1000, "0-1": 2000})
    assert (ws[0].first, ws[0].lo_ms) == (0, 1000 - LEAD_MS)
    assert (ws[1].last, ws[1].hi_ms) == (1, 2000 + TRAIL_MS)


def test_打った単語が1つだけなら_その単語の前後に窓を取る():
    [w] = windows(["0-0", "0-1"], {"0-1": 2000})
    assert (w.first, w.last, w.lo_ms, w.hi_ms) == (1, 1, 2000 - LEAD_MS, 2000 + TRAIL_MS)


def test_読みがある歌の行の単語だけを数える():
    lyrics = {
        "phrases": [
            {"sung": True, "words": [{"chars": ["あ"]}, {"chars": ["!"]}, {"chars": ["未", "来"], "reading": "みらい"}]},
            {"sung": False, "words": [{"chars": ["作", "詞"]}]},
        ]
    }
    assert readable_words(lyrics) == [("0-0", "あ"), ("0-2", "みらい")]
