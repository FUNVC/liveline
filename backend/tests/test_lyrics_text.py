import pytest
from fastapi.testclient import TestClient

from textalive_backend.app import app
from textalive_backend.lyrics_text import reading
from textalive_backend.lyrics_text import split_phrases as split_blocks


def split_phrases(text):
    return [p["words"] for p in split_blocks(text)]


def test_行がフレーズになり空行と前後の空白は捨てる():
    phrases = split_phrases("  未来へ進む\n\n\n歌おう \n")
    assert ["".join(p) for p in phrases] == ["未来へ進む", "歌おう"]
    assert len(split_phrases("\n \n")) == 0


def test_単語をつなげると元の行に戻る_空白は直前の単語に含まれる():
    line = "Wishing for you、 みんなで歌おう!"
    (words,) = split_phrases(line)
    assert "".join(words) == line
    assert words[0] == "Wishing "
    assert all(not w.isspace() for w in words)


def test_英単語は空白で区切られる():
    (words,) = split_phrases("Wishing for you")
    assert [w.strip() for w in words] == ["Wishing", "for", "you"]


def test_APIは読みを返す():
    res = TestClient(app).post("/api/lyrics/readings", json={"words": ["未来", "へ"]})
    assert res.json() == {"readings": ["みらい", "へ"]}


@pytest.mark.parametrize("text", ["", "\n\n"])
def test_APIは空のテキストでフレーズを返さない(text):
    assert TestClient(app).post("/api/lyrics/split", json={"text": text}).json() == {"phrases": []}


def test_空行のあとと最初のフレーズがブロックの頭になる():
    phrases = split_blocks("一行目\n二行目\n\n\n三行目\n\n四行目")
    assert [p["blockStart"] for p in phrases] == [True, False, True, True]


def test_漢字を含む単語は文脈を見た読みになり_かなと英字と記号は変わらない():
    assert reading("愛して") == "あいして"
    assert reading("君") == "きみ"
    assert reading("きょう") == "きょう"
    assert reading("Wishing ") == "Wishing"
    assert reading("!") == ""
    assert reading("世界　") == "せかい"
