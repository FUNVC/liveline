import numpy as np

from textalive_backend.analysis.vocal import MIN_GAP_MS, MIN_SEGMENT_MS, segments


def frames(*runs):
    """(発声かどうか, 長さ ms) の並びから、10ms ごとのフレームを作る。"""
    return np.concatenate([np.full(ms // 10, on) for on, ms in runs])


def test_短い途切れはつなぎ_長い途切れは別の区間にする():
    active = frames((False, 100), (True, 500), (False, MIN_GAP_MS - 10), (True, 300), (False, MIN_GAP_MS), (True, 200))
    # 100 + 500 + 110 + 300 = 1010 で 1 つ目が終わり、120ms 空いて 1130 から 2 つ目
    assert segments(active) == [[100, 1010], [1130, 1330]]


def test_短すぎる区間はノイズとして捨てる():
    active = frames((True, MIN_SEGMENT_MS - 10), (False, 500), (True, MIN_SEGMENT_MS), (False, 100))
    assert segments(active) == [[MIN_SEGMENT_MS - 10 + 500, MIN_SEGMENT_MS - 10 + 500 + MIN_SEGMENT_MS]]


def test_曲の頭から終わりまで発声が続いても区間になる():
    assert segments(frames((True, 300))) == [[0, 300]]
