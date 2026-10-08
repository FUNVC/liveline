import type { Scene } from "./scene";

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 歌詞とタイミングの内容だけのハッシュ。見た目の設定（サイズ・fps など）は含めない。
// 書き出したあとに歌詞が直されたかを、設定の違いと区別して見つけるのに使う
export const sceneHash = (scene: Scene) => sha256(JSON.stringify(scene));
