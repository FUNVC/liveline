"""AI 補正の精度を、手で付けた正解（groundTruth）と比べる。

使い方: uv run python -m textalive_backend.evaluate <プロジェクト id> [bias_ms]
"""

import sys

import numpy as np

from . import jobs, storage


def word_start_index(lyrics: dict) -> dict[str, int]:
    index, result = 0, {}
    for pi, phrase in enumerate(lyrics["phrases"]):
        for wi, word in enumerate(phrase["words"]):
            result[f"{pi}-{wi}"] = index
            index += len(word["chars"])
    return result


def main() -> None:
    project_id = sys.argv[1]
    bias_ms = int(sys.argv[2]) if len(sys.argv) > 2 else 340
    job = jobs.Job(id="evaluate", project_id=project_id)
    jobs.run(job, bias_ms)
    if job.status != "done":
        sys.exit(f"{job.status}: {job.error}")
    result = job.result
    project = storage.read_project(project_id)
    truth = project["groundTruth"]
    starts = word_start_index(project["lyrics"])
    errors = np.array([result["candidate"][starts[k]][0] - ms for k, ms in truth.items()])
    absolute = np.abs(errors)
    print(
        f"整列の推定: ローカル = TextAlive × {result['estimated']['scale']:.5f} + {result['estimated']['offsetMs']}ms"
        f"（バイアス {bias_ms}ms を含む）、Whisper と対応した単語 {result['matched']}/{result['words']}"
    )
    print(
        f"正解 {len(truth)} 語: 誤差の中央値 {np.median(errors):+.0f}ms  |誤差| 中央値 {np.median(absolute):.0f}ms"
        f"  90%点 {np.percentile(absolute, 90):.0f}ms  ±100ms 内 {(absolute < 100).mean():.0%}"
        f"  ±300ms 内 {(absolute < 300).mean():.0%}"
    )
    low = [(k, c) for k, c in result["confidence"].items() if c < 0.5]
    print(f"要確認（信頼度 0.5 未満）: {len(low)}/{len(result['confidence'])} 語")


if __name__ == "__main__":
    main()
