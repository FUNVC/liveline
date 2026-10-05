// 照明器具の設定。器具の本体に貼ったラベル（a〜h）ごとに、開始アドレスと遅延を持つ。
// 使うチャンネルは CH1〜4（明るさ・R・G・B）だけなので、機種の定義は持たない。

export const FIXTURE_IDS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
export type FixtureId = (typeof FIXTURE_IDS)[number];

export type FixtureSettings = {
  // DMX の開始アドレス。未設定（その器具は使わない）は null
  address: number | null;
  // 値を送ってから光るまでの遅れ（ミリ秒）。照明をこの分だけ前倒しで出す
  delayMs: number;
};

// CH1〜4 の 4 チャンネルが 512 に収まる最大の開始アドレス
export const MAX_ADDRESS = 509;

export const DEFAULT_FIXTURES: Record<FixtureId, FixtureSettings> = Object.fromEntries(
  FIXTURE_IDS.map((id) => [id, { address: null, delayMs: 0 }]),
) as Record<FixtureId, FixtureSettings>;

const isAddress = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_ADDRESS;

export function parseFixtures(value: any): Record<FixtureId, FixtureSettings> {
  return Object.fromEntries(
    FIXTURE_IDS.map((id) => {
      const saved = value?.[id];
      return [id, { address: isAddress(saved?.address) ? saved.address : null, delayMs: Number.isFinite(saved?.delayMs) && saved.delayMs >= 0 ? saved.delayMs : 0 }];
    }),
  ) as Record<FixtureId, FixtureSettings>;
}

/** 同じ開始アドレスを持つ器具の識別子。重複していると、どちらかが期待と違う色になる */
export function duplicateAddresses(fixtures: Record<FixtureId, FixtureSettings>): Set<FixtureId> {
  const used = new Map<number, FixtureId[]>();
  for (const id of FIXTURE_IDS) {
    const { address } = fixtures[id];
    if (address !== null) used.set(address, [...(used.get(address) ?? []), id]);
  }
  return new Set([...used.values()].filter((ids) => ids.length > 1).flat());
}
