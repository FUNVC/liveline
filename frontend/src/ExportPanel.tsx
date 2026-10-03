import type { Project } from "./api";
import { toLrc, toSrt, toTextAliveJson } from "./exportFormats";

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ExportPanel({ project }: { project: Project }) {
  const { lyrics, timings } = project;
  if (!lyrics || !timings) return null;
  const unsung = lyrics.phrases.filter((p) => !p.sung).length;
  const confirmed = timings.confirmed;

  return (
    <section>
      <h3>歌詞ファイルの出力</h3>
      <p>
        <button onClick={() => download(`${project.name}.lrc`, toLrc(lyrics, confirmed))}>LRC</button>{" "}
        <button onClick={() => download(`${project.name}.srt`, toSrt(lyrics, confirmed))}>SRT</button>{" "}
        <button
          onClick={() =>
            download(`${project.name}.json`, toTextAliveJson(lyrics, confirmed, project.textalive?.lyrics))
          }
        >
          TextAlive 互換 JSON
        </button>
      </p>
      <p style={{ color: "#666" }}>
        時刻はローカル音源の時刻です。LRC・SRT は行単位で、歌でない行（{unsung} 行）は含みません。
        TextAlive 互換 JSON は歌詞とタイミングだけで、歌でない行の指定・サビ区間などの解析データは含みません。
      </p>
    </section>
  );
}
