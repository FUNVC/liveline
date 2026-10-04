import { api } from "../shared/api";
import { songUrlFrom, type TextAliveEntry } from "../shared/model";

// TextAlive App API はブラウザ専用なので、URL からの取り込みはここ（フロントエンド）で行う
export async function fetchTextAlive(input: string): Promise<TextAliveEntry> {
  const songUrl = songUrlFrom(input);
  const [token, { Player }] = await Promise.all([api.textaliveToken(), import("textalive-app-api")]);

  // 元の音源の再生は使わないので、メディア要素は画面に出さない
  const player = new Player({ app: { token }, mediaElement: document.createElement("div") });
  try {
    return await new Promise<TextAliveEntry>((resolve, reject) => {
      player.addListener({
        // 歌詞の読み込みが終わるのを少し待ってから書き出す
        onTimerReady: () =>
          setTimeout(() => {
            const entry = player.exportJsonDataEntry();
            if (entry) resolve(entry as TextAliveEntry);
            else reject(new Error("歌詞データを取得できませんでした"));
          }, 1500),
      });
      player.createFromSongUrl(songUrl, { video: {} }).catch(reject);
      setTimeout(() => reject(new Error("TextAlive からの取得がタイムアウトしました")), 60_000);
    });
  } finally {
    player.dispose();
  }
}
