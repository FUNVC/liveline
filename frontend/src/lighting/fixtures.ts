import { FIXTURE_IDS, type FixtureId, type FixtureSettings, type OutputSettings } from "@liveline/shared";

/**
 * LEDパーライトを演出に渡す並び。番号がその器具の並び順 i、長さが台数 n になる。
 * DMX で送るのはアドレスを設定した器具だけなので、その中の順番と台数で数える。1 台も設定していなければ全台。
 * DMX とプレビューが同じ並びで色を決めるために、両方がこれを使う
 */
export function parOrder(fixtures: Record<FixtureId, FixtureSettings>): FixtureId[] {
  const used = FIXTURE_IDS.filter((id) => fixtures[id].address !== null);
  return used.length > 0 ? used : [...FIXTURE_IDS];
}

/** フェード補正を切っているときは、どの器具もフェードなし。DMX に出す値と、ぼやけるかの見積もりに使う */
export function fadedFixtures({ fixtures, fadeCorrection }: Pick<OutputSettings, "fixtures" | "fadeCorrection">): Record<FixtureId, FixtureSettings> {
  if (fadeCorrection) return fixtures;
  return Object.fromEntries(FIXTURE_IDS.map((id) => [id, { ...fixtures[id], fadeMs: 0 }])) as Record<FixtureId, FixtureSettings>;
}

/** 使う器具の数と、いちばん長いフェード。演出がフェードでぼやけるかの見積もりに使う */
export function fadeTiming(fixtures: Record<FixtureId, FixtureSettings>): { fadeMs: number; fixtures: number } {
  const used = FIXTURE_IDS.filter((id) => fixtures[id].address !== null);
  return { fadeMs: Math.max(0, ...used.map((id) => fixtures[id].fadeMs)), fixtures: parOrder(fixtures).length };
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
