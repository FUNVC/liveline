// 同期確認用のテスト再生。音の鳴る瞬間に、映像 3 出力を点滅させる

export const SYNC_BEATS = 5;
// 点滅を見せる長さ
const FLASH_SEC = 0.1;

/** テスト開始からの位置 posSec で点滅しているか。音は 1 秒ごとに、1 秒目から SYNC_BEATS 回鳴る */
export function isFlashing(posSec: number): boolean {
  const beat = Math.floor(posSec);
  return beat >= 1 && beat <= SYNC_BEATS && posSec - beat < FLASH_SEC;
}

// 音の長さ
export const BEEP_SEC = FLASH_SEC;
