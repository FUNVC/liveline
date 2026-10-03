import { useMemo, useState } from "react";
import type { Project } from "./api";
import { fetchTextAlive } from "./fetchTextAlive";
import { formatTime } from "./format";
import { applyAlignment, IDENTITY, mergeChorus, normalize, retarget, spans, type Alignment, type TextAliveEntry } from "./model";

// 再生を始めるとき、起点より手前から流す秒数
const LEAD_IN_SEC = 1;

export function LyricsPanel({
  project,
  update,
  playFrom,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  playFrom: (sec: number) => void;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const { alignment, lyrics, timings } = project;

  const phrases = useMemo(
    () => (lyrics && timings ? spans(lyrics, timings.confirmed) : []),
    [lyrics, timings],
  );
  const chorus = useMemo(
    () =>
      mergeChorus(project.chorusSections ?? []).map((c) => ({
        startMs: applyAlignment(alignment, c.startMs),
        endMs: applyAlignment(alignment, c.endMs),
      })),
    [project.chorusSections, alignment],
  );

  const run = async (load: () => Promise<TextAliveEntry>) => {
    setBusy(true);
    try {
      const entry = await load();
      const { lyrics, original, chorusSections } = normalize(entry);
      update({
        textalive: entry,
        lyrics,
        timings: { original, confirmed: original },
        alignment: IDENTITY,
        chorusSections,
      });
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const setAlignment = (next: Alignment) => {
    if (!timings) return;
    update({
      alignment: next,
      timings: { ...timings, confirmed: retarget(timings.confirmed, alignment, next) },
    });
  };

  const toggleSung = (pi: number, sung: boolean) => {
    if (!lyrics) return;
    update({ lyrics: { phrases: lyrics.phrases.map((p, i) => (i === pi ? { ...p, sung } : p)) } });
  };

  return (
    <section>
      <h3>歌詞（TextAlive）</h3>
      <p>
        <input
          type="text"
          placeholder="曲の URL（textalive.jp/songs/… または piapro.jp/t/…）"
          value={url}
          style={{ width: 420 }}
          onChange={(e) => setUrl(e.target.value)}
        />{" "}
        <button disabled={busy || !url} onClick={() => run(() => fetchTextAlive(url))}>
          URL から取り込む
        </button>
      </p>
      <p>
        保存済みの JSON:{" "}
        <input
          type="file"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) run(async () => JSON.parse(await file.text()));
          }}
        />
      </p>
      {lyrics && timings && (
        <>
          <p>
            <label>
              オフセット(ms){" "}
              <input
                type="number"
                step={10}
                style={{ width: 90 }}
                value={alignment.offsetMs}
                onChange={(e) => setAlignment({ ...alignment, offsetMs: Number(e.target.value) })}
              />
            </label>{" "}
            <label>
              伸縮率(%){" "}
              <input
                type="number"
                step={0.01}
                style={{ width: 90 }}
                value={Number((alignment.scale * 100).toFixed(4))}
                onChange={(e) => {
                  const scale = Number(e.target.value) / 100;
                  if (scale > 0) setAlignment({ ...alignment, scale });
                }}
              />
            </label>{" "}
            <button onClick={() => setAlignment(IDENTITY)}>リセット</button>
          </p>
          {chorus.length > 0 && (
            <p>サビ: {chorus.map((c) => `${formatTime(c.startMs)}〜${formatTime(c.endMs)}`).join(" / ")}</p>
          )}
          <table>
            <thead>
              <tr>
                <th>歌</th>
                <th>開始</th>
                <th>歌詞</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {phrases.map((p, pi) => {
                const inChorus = chorus.some((c) => p.startMs >= c.startMs && p.startMs < c.endMs);
                return (
                  <tr key={pi} style={{ color: lyrics.phrases[pi].sung ? undefined : "#999" }}>
                    <td>
                      <input
                        type="checkbox"
                        checked={lyrics.phrases[pi].sung}
                        title="歌でない行（クレジットなど）はチェックを外す"
                        onChange={(e) => toggleSung(pi, e.target.checked)}
                      />
                    </td>
                    <td>{formatTime(p.startMs)}</td>
                    <td>
                      {inChorus && <span style={{ background: "#ffd6e7", marginRight: 4 }}>サビ</span>}
                      {p.text}
                    </td>
                    <td>
                      <button onClick={() => playFrom(p.startMs / 1000 - LEAD_IN_SEC)}>▶</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
