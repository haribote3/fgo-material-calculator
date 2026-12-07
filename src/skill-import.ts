import { isId } from './recognition-core.js';
import { reconcileSequence, type Capture, type Mode } from './overlap.js';
import { validatePlan, type Catalog, type Level, type Plan } from './material-core.js';

const isHash = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const isPosition = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const isLevel = (value: unknown) => value === null || (Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 10);
export type SkillEvidence = { sourceSha256: string; row: number; column: number };
type Entry = { kindId: string | null; levels: Level[]; coins: number | null; observations: SkillEvidence[] };
export type SkillBatch = { schemaVersion: 1; kind: 'verified-skill-batch'; mode: Mode; entries: Entry[] };

function evidenceKey({ sourceSha256, row, column }: SkillEvidence) {
  return JSON.stringify([sourceSha256, row, column]);
}

export function validateSkillBatch(input: unknown): SkillBatch {
  const legacy = input as { schemaVersion: number; kind: string; sourceSha256: string; entries: ({ normal: Level[] } & SkillEvidence)[] };
  let batch = input as SkillBatch;
  if (legacy?.kind === 'verified-normal-skills' && Array.isArray(legacy.entries)) {
    const { sourceSha256 } = legacy;
    batch = {
      schemaVersion: legacy.schemaVersion as 1, kind: 'verified-skill-batch', mode: 'normal',
      entries: legacy.entries.map((r) => ({
        kindId: null, levels: r?.normal, coins: null, observations: [{ sourceSha256, row: r?.row, column: r?.column }],
      })),
    };
  }
  if (!batch || batch.kind !== 'verified-skill-batch' || batch.schemaVersion !== 1 ||
      (batch.mode !== 'normal' && batch.mode !== 'append') || !Array.isArray(batch.entries) ||
      !batch.entries.length || batch.entries.length > 300) {
    throw new Error('確認済みスキルJSONの形式・件数を確認してください');
  }
  const seen = new Set<string>();
  const entries = batch.entries.map((r): Entry => {
    if (!r || (r.kindId !== null && !isId(r.kindId)) || !Array.isArray(r.levels) ||
        r.levels.length !== (batch.mode === 'normal' ? 3 : 5) || !Array.from(r.levels).every(isLevel) ||
        (r.coins !== null && (batch.mode !== 'append' || !isPosition(r.coins))) ||
        !Array.isArray(r.observations) || !r.observations.length || r.observations.length > 12 ||
        (r.coins === null && r.levels.every((value) => value === null))) {
      throw new Error('スキル枠・図鑑番号・コイン数を確認してください');
    }
    const observations = r.observations.map((e) => {
      if (!e || !isHash(e.sourceSha256) || !isPosition(e.row) || !isPosition(e.column)) {
        throw new Error('画像の記録位置が不正です');
      }
      const result = { sourceSha256: e.sourceSha256, row: e.row, column: e.column };
      const key = evidenceKey(result);
      if (seen.has(key)) throw new Error('同じ画像位置が複数回指定されています');
      seen.add(key);
      return result;
    });
    return { kindId: r.kindId, levels: [...r.levels], coins: r.coins, observations };
  });
  return { schemaVersion: 1, kind: 'verified-skill-batch', mode: batch.mode, entries };
}

export function compileSkillBatch(captures: Capture[], overlaps: number[], coins: Map<string, number>): SkillBatch {
  const result = reconcileSequence(captures, overlaps);
  const entries = result.groups.flatMap((group) => {
    const observations = group.observations.map(({ sourceSha256, rowKey }) => {
      const [row, column] = rowKey.split(':').map(Number);
      return { sourceSha256, row, column };
    });
    const observedCoins = new Set(observations.flatMap((e) => {
      const count = coins.get(evidenceKey(e));
      return count === undefined ? [] : [count];
    }));
    if (observedCoins.size > 1) throw new Error('重複候補のコイン数が一致しません。画像を確認してください');
    const count = [...observedCoins][0] ?? null;
    if (count === null && group.levels.every((value) => value === null)) return [];
    return [{ kindId: group.kindId, levels: group.levels, coins: count, observations }];
  });
  return validateSkillBatch({ schemaVersion: 1, kind: 'verified-skill-batch', mode: result.mode, entries });
}

export function recordCoin(map: Map<string, number>, evidence: SkillEvidence, count: number) {
  map.set(evidenceKey(evidence), count);
}

export function prepareSkillImport(plan: Plan, catalog: Catalog | null, input: unknown, assignments: (string | null)[]) {
  const batch = validateSkillBatch(input);
  if (assignments.length !== batch.entries.length) throw new Error('カードごとに反映先を確認してください');
  const next = validatePlan(plan);
  const seen = new Set<string>();
  const coins = new Map<string, number>();
  const changes: string[] = [];
  for (const [index, id] of assignments.entries()) {
    if (id === null) continue;
    const entry = batch.entries[index];
    const person = next.individuals.find((candidate) => candidate.individualId === id);
    if (!person || seen.has(id) || (entry.kindId !== null && entry.kindId !== person.collectionNo)) {
      throw new Error('反映先が重複・削除されているか、登録済み図鑑番号と一致しません');
    }
    seen.add(id);
    const mode = batch.mode === 'normal' ? '通常' : 'アペンド';
    for (const [slot, level] of entry.levels.entries()) {
      if (level === null || level === person[batch.mode][slot]) continue;
      const before = person[batch.mode][slot];
      changes.push(`No.${person.collectionNo} / ${id} ${mode}${slot + 1}: ${before ?? '不明'} → ${level}`);
      person[batch.mode][slot] = level;
    }
    if (entry.coins !== null) {
      const coinId = catalog?.servants.find((s) => s.collectionNo === person.collectionNo)?.coinId;
      if (!coinId) throw new Error('コインを反映するには、Atlas Academy の対応マスタが必要です');
      if (coins.has(coinId) && coins.get(coinId) !== entry.coins) throw new Error('同じコインの確認値が一致しません');
      coins.set(coinId, entry.coins);
    }
  }
  for (const [coinId, count] of coins) {
    if (next.stock[coinId] === count) continue;
    changes.push(`コイン ${coinId}: ${next.stock[coinId] ?? '不明'} → ${count}`);
    next.stock[coinId] = count;
  }
  return { plan: validatePlan(next), changes };
}
