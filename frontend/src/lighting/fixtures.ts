import { FIXTURE_IDS, type FixtureId, type FixtureSettings } from "@textalive/shared";

/** 使う器具の数（1 台もなければ全台）と、いちばん長いフェード。演出がフェードでぼやけるかの見積もりに使う */
export function fadeTiming(fixtures: Record<FixtureId, FixtureSettings>): { fadeMs: number; fixtures: number } {
  const used = FIXTURE_IDS.filter((id) => fixtures[id].address !== null);
  return { fadeMs: Math.max(0, ...used.map((id) => fixtures[id].fadeMs)), fixtures: used.length || FIXTURE_IDS.length };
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
