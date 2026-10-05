import { FIXTURE_IDS, type FixtureId, type FixtureSettings } from "@textalive/shared";

/** 同じ開始アドレスを持つ器具の識別子。重複していると、どちらかが期待と違う色になる */
export function duplicateAddresses(fixtures: Record<FixtureId, FixtureSettings>): Set<FixtureId> {
  const used = new Map<number, FixtureId[]>();
  for (const id of FIXTURE_IDS) {
    const { address } = fixtures[id];
    if (address !== null) used.set(address, [...(used.get(address) ?? []), id]);
  }
  return new Set([...used.values()].filter((ids) => ids.length > 1).flat());
}
