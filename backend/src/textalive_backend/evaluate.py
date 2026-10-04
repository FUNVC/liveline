"""AI 補正の精度を、手で打ったタイミング（taps）と比べる。

使い方:
  uv run python -m textalive_backend.evaluate <プロジェクト id> [bias_ms]
      TextAlive の原本を使う方式。taps をすべて正解として比べる
  uv run python -m textalive_backend.evaluate <プロジェクト id> [bias_ms] --text
      原本を使わない方式。taps の一部だけを AI 補正の入力にして、残りを正解として比べる。
      入力にする taps は、先頭 1 フレーズ・先頭 3 フレーズ・等間隔 5 フレーズの 3 通りを順に試す
"""

import sys

import numpy as np

from . import jobs, storage

# この信頼度未満の単語は要確認として画面に出る
REVIEW_BELOW = 0.5


def word_start_index(lyrics: dict) -> dict[str, int]:
    index, result = 0, {}
    for pi, phrase in enumerate(lyrics["phrases"]):
        for wi, word in enumerate(phrase["words"]):
            result[f"{pi}-{wi}"] = index
            index += len(word["chars"])
    return result


def is_word_key(key: str) -> bool:
    return key.count("-") == 1 and not key.endswith("-end")


def char_errors(lyrics: dict, taps: dict[str, float], candidate: list[list[int]], exclude: set[str]) -> list[float]:
    """打った文字（キーは "フレーズ番号-単語番号-文字番号"）の開始と、候補の差。"""
    starts = word_start_index(lyrics)
    errors = []
    for key, ms in taps.items():
        parts = key.split("-")
        if len(parts) == 3 and key not in exclude:
            errors.append(candidate[starts[f"{parts[0]}-{parts[1]}"] + int(parts[2])][0] - ms)
    return errors


def tap_presets(taps: dict[str, float]) -> dict[str, set[int]]:
    """打つ量ごとの、入力にするフレーズ。taps があるフレーズだけから選ぶ。"""
    phrases = sorted({int(k.split("-")[0]) for k in taps})
    step = (len(phrases) - 1) / 4
    return {
        "先頭 1 フレーズ": set(phrases[:1]),
        "先頭 3 フレーズ": set(phrases[:3]),
        "等間隔 5 フレーズ": {phrases[round(i * step)] for i in range(5)},
    }


def run_job(project_id: str, bias_ms: int, project: dict | None = None) -> dict:
    job = jobs.Job(id="evaluate", project_id=project_id)
    jobs.run(job, bias_ms, project)
    if job.status != "done":
        sys.exit(f"{job.status}: {job.error}")
    return job.result


def report(label: str, errors: np.ndarray) -> None:
    absolute = np.abs(errors)
    print(
        f"{label}: 評価 {len(errors)} 語  誤差の中央値 {np.median(errors):+.0f}ms  |誤差| 中央値 {np.median(absolute):.0f}ms"
        f"  90%点 {np.percentile(absolute, 90):.0f}ms  ±100ms 内 {(absolute < 100).mean():.0%}"
        f"  ±300ms 内 {(absolute < 300).mean():.0%}"
    )


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    project_id = args[0]
    bias_ms = int(args[1]) if len(args) > 1 else 340
    project = storage.read_project(project_id)
    # 単語の開始（"フレーズ番号-単語番号"）だけを評価する。フレーズの終わり（-end）と文字（3 つ目の番号）は含めない
    taps = {k: ms for k, ms in project["taps"].items() if is_word_key(k)}
    starts = word_start_index(project["lyrics"])

    if "--text" not in sys.argv:
        result = run_job(project_id, bias_ms)
        print(
            f"整列の推定: ローカル = TextAlive × {result['estimated']['scale']:.5f} + {result['estimated']['offsetMs']}ms"
            f"（バイアス {bias_ms}ms を含む）、Whisper と対応した単語 {result['matched']}/{result['words']}"
        )
        report(f"正解 {len(taps)} 語", np.array([result["candidate"][starts[k]][0] - ms for k, ms in taps.items()]))
        chars = char_errors(project["lyrics"], project["taps"], result["candidate"], set())
        if chars:
            report("文字の境目", np.array(chars))
        low = [k for k, c in result["confidence"].items() if c < REVIEW_BELOW]
        print(f"要確認（信頼度 {REVIEW_BELOW} 未満）: {len(low)}/{len(result['confidence'])} 語")
        return

    for label, phrases in tap_presets(taps).items():
        given = {k: ms for k, ms in project["taps"].items() if int(k.split("-")[0]) in phrases}
        truth = {k: ms for k, ms in taps.items() if k not in given}
        result = run_job(project_id, bias_ms, {**project, "lyricsSource": "text", "taps": given})
        confidence = result["confidence"]
        error = {k: result["candidate"][starts[k]][0] - ms for k, ms in truth.items()}
        report(f"{label}（入力 {len(given)} 件）", np.array(list(error.values())))
        chars = char_errors(project["lyrics"], project["taps"], result["candidate"], set(given))
        if chars:
            report("  文字の境目", np.array(chars))
        # 確認を前提にした目標は、要確認に出なかった単語の精度で見る
        sure = [e for k, e in error.items() if confidence.get(k, 0) >= REVIEW_BELOW]
        if sure:
            report("  要確認でない単語", np.array(sure))
        print(f"  要確認（信頼度 {REVIEW_BELOW} 未満）: {sum(c < REVIEW_BELOW for c in confidence.values())}/{len(confidence)} 語")


if __name__ == "__main__":
    main()
