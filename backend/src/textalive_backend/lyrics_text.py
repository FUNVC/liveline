"""貼り付けた歌詞テキストを、フレーズと単語に分ける。

1 行を 1 フレーズとし、空行は捨てる。単語の区切りは SudachiPy（分割単位 B）で付ける。
空白は直前の単語に含めて、単語をつなげると元の行に戻るようにする。
"""

from functools import cache

from sudachipy import dictionary, tokenizer


@cache
def _tokenizer():
    return dictionary.Dictionary().tokenizer()


def split_words(line: str) -> list[str]:
    words: list[str] = []
    for m in _tokenizer().tokenize(line, tokenizer.Tokenizer.SplitMode.B):
        surface = m.surface()
        if surface.isspace() and words:
            words[-1] += surface
        else:
            words.append(surface)
    return words


def split_phrases(text: str) -> list[list[str]]:
    lines = (line.strip() for line in text.splitlines())
    return [split_words(line) for line in lines if line]
