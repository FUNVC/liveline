"""貼り付けた歌詞テキストを、フレーズと単語に分ける。

1 行を 1 フレーズとし、空行は捨てる。空行のあとのフレーズ（と最初のフレーズ）には、ブロックの頭の印（blockStart）を付ける。
単語の区切りは SudachiPy（分割単位 B）で付ける。
空白は直前の単語に含めて、単語をつなげると元の行に戻るようにする。

読みは、漢字を含む単語だけ SudachiPy の読み（前後の語を見て決まる）にする。pykakasi は漢字を 1 つずつ辞書で引くので
「君→くん」「愛して→いとして」のように誤ることがある。かなと英字は、TextAlive の歌詞と同じ pykakasi のままにする。
"""

import re
import unicodedata
from functools import cache

import pykakasi
from sudachipy import dictionary, tokenizer

_kks = pykakasi.kakasi()

KANJI = re.compile(r"[\u4e00-\u9fff々〆]")
# 読みを持たない記号や空白
NO_READING = {"補助記号", "記号", "空白"}


@cache
def _tokenizer():
    return dictionary.Dictionary().tokenizer()


def _hiragana(katakana: str) -> str:
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in katakana)


def kana(text: str) -> str:
    # 漢字・英字を問わず読み（ひらがな）に揃え、記号と空白は捨てる
    out = "".join(item["hira"] for item in _kks.convert(text))
    return "".join(c for c in out if c.isalnum())


def reading(text: str) -> str:
    """単語の読み（ひらがな）。記号と空白は含めない。"""
    if not KANJI.search(text):
        return kana(text)
    out = ""
    for m in _tokenizer().tokenize(text, tokenizer.Tokenizer.SplitMode.A):
        if m.part_of_speech()[0] in NO_READING:
            continue
        form = m.reading_form()
        out += _hiragana(form) if form and form != "*" else kana(m.surface())
    return "".join(c for c in unicodedata.normalize("NFKC", out) if c.isalnum())


def split_words(line: str) -> list[str]:
    words: list[str] = []
    for m in _tokenizer().tokenize(line, tokenizer.Tokenizer.SplitMode.B):
        surface = m.surface()
        if surface.isspace() and words:
            words[-1] += surface
        else:
            words.append(surface)
    return words


def split_phrases(text: str) -> list[dict]:
    phrases = []
    block_start = True
    for line in (line.strip() for line in text.splitlines()):
        if not line:
            block_start = True
            continue
        phrases.append({"words": split_words(line), "blockStart": block_start})
        block_start = False
    return phrases
