import { calculate, emptyPlan, normalizeAtlasServant, validatePlan, type Catalog, type Individual, type Level, type Plan, type Servant } from './material-core.js';
import { openPlannerDb, PLANNER_ENTRY, PLANNER_STORE, VERIFIED_LEARNING_ENTRY } from './planner-storage.js';
export const API = 'https://api.atlasacademy.io';
export const skillModes = ['normal', 'append'] as const;
export type SkillMode = typeof skillModes[number];
export const slotCount = { normal: 3, append: 5 };
export type NamedEntry = {
  id: string;
  name: string;
  atlasIds?: string[];
};
export function classifyFaceFilename(filename: string) {
  const stem = filename.replace(/\.(?:png|jpe?g|webp)$/i, '');
  if (stem === filename) return {};
  const asset = stem.match(/^(?:f_|face_)?(\d{7,})$/i)?.[1];
  if (asset) return {asset};
  const id = stem.match(/^(?:No\.?\s*)?([1-9]\d{0,5})(?:-\d+)?$/i)?.[1];
  return id ? {id} : {};
}
export function atlasFaceCollectionNo(asset: string, people: NamedEntry[]) {
  const collectionNos = people.filter(person => person.atlasIds?.includes(asset.slice(0, -1))).map(person => person.id);
  return collectionNos.length === 1 ? collectionNos[0] : undefined;
}
const SAVE_KEY = 'skill-workflow-v1';
export function newServant(collectionNo: string): Individual {
  return { individualId: `svt-${collectionNo}`, collectionNo, normal: [1, 1, 1], append: [1, 1, 1, 1, 1], normalTargets: [10, 10, 10], appendTargets: [10, 10, 10, 10, 10] };
}
export function workflowPlan(input: unknown): Plan {
  const plan = validatePlan(input);
  const servants = new Map<string, Individual>();
  for (const person of plan.individuals) {
    const current = servants.get(person.collectionNo);
    const record = current ?? newServant(person.collectionNo);
    for (const mode of skillModes) {
      const targets = mode === 'normal' ? 'normalTargets' : 'appendTargets';
      record[mode] = person[mode].map((lv, i) => Math.max(lv || 1, current?.[mode][i] || 1));
      record[targets] = person[targets].map((lv, i) => Math.max(lv || 10, current?.[targets][i] || 1));
    }
    servants.set(person.collectionNo, record);
  }
  return { ...plan, individuals: [...servants.values()] };
}
export type ReadingValues = {
  code: string;
  mode: SkillMode;
  values: Level[];
  verified: boolean;
};
export function applySkillReadings(plan: Plan, readings: ReadingValues[]) {
  const grouped = new Map<string, ReadingValues[]>();
  for (const row of readings) {
    const key = `${row.code}:${row.mode}`;
    const previous = grouped.get(key) ?? [];
    previous.push(row);
    grouped.set(key, previous);
  }
  for (const batch of grouped.values()) {
    const { code, mode } = batch[0];
    const prior = plan.individuals.find(person => person.collectionNo === code);
    const person = prior ?? newServant(code);
    person[mode] = person[mode].map((level, i) => {
      const verified = batch.filter(row => row.verified && row.values[i] !== null && row.values[i] !== undefined);
      return Math.max(verified.length ? 1 : level || 1, ...(verified.length ? verified : batch).map(row => row.values[i] || 1));
    });
    if (!prior)
      plan.individuals.push(person);
  }
}
async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok)
    throw new Error(`Atlas Academyからデータを取得できませんでした（HTTP ${response.status}）。`);
  return response.json();
}
export class AtlasData {
  private people?: Promise<NamedEntry[]>;
  private items?: Promise<NamedEntry[]>;
  private details = new Map<string, Servant>();
  servantList() {
    this.people ??= this.directory('basic_servant', 'collectionNo', ['normal', 'heroine']).catch(error => { this.people = undefined; throw error; });
    return this.people;
  }
  itemList() {
    this.items ??= this.directory('nice_item', 'id', undefined, ['svtCoin', 'qp']).catch(error => { this.items = undefined; throw error; });
    return this.items;
  }
  private async directory(file: string, key: 'collectionNo' | 'id', types?: string[], excluded: string[] = []) {
    const input = await getJson(`${API}/export/JP/${file}.json`);
    if (!Array.isArray(input))
      throw new Error('Atlas Academyの一覧形式を読み取れませんでした。');
    const entries = new Map<string, NamedEntry>();
    for (const data of input) {
      const value = data?.[key];
      if (!Number.isSafeInteger(value) || value <= 0 || typeof data.name !== 'string' || !data.name.trim())
        continue;
      if (types && !types.includes(data.type) || excluded.includes(data.type))
        continue;
      const id = String(value);
      const previous = entries.get(id);
      const entry: NamedEntry = { id, name: data.name };
      if (key === 'collectionNo' && Number.isSafeInteger(data.id) && data.id > 0)
        entry.atlasIds = [...new Set([...(previous?.atlasIds ?? []), String(data.id)])];
      entries.set(id, entry);
    }
    if (!entries.size)
      throw new Error('Atlas Academyの一覧が空です。');
    return [...entries.values()].sort((a, b) => Number(a.id) - Number(b.id));
  }
  async calculate(plan: Plan) {
    const known = new Map((await this.servantList()).map(entry => [entry.id, entry.name]));
    const catalog: Catalog = { schemaVersion: 1, region: 'JP', source: 'Atlas Academy', dataVersion: 'JP API', sourceSha256: '0'.repeat(64), servants: [], unavailable: [] };
    for (const { collectionNo } of plan.individuals) {
      if (!known.has(collectionNo)) {
        catalog.unavailable.push({ collectionNo, reason: '日本版の一覧に見つかりません' });
        continue;
      }
      const cached = this.details.get(collectionNo);
      if (cached) {
        catalog.servants.push(cached);
        continue;
      }
      const raw = await getJson(`${API}/nice/JP/servant/${collectionNo}`);
      try {
        const data = normalizeAtlasServant(raw);
        if (data.collectionNo !== collectionNo)
          throw new Error('図鑑番号が一致しません');
        this.details.set(collectionNo, data);
        catalog.servants.push(data);
      }
      catch {
        catalog.unavailable.push({ collectionNo, reason: '必要な強化データを読み取れません' });
      }
    }
    return calculate(catalog, plan);
  }
}
export type Result = Awaited<ReturnType<AtlasData['calculate']>>;
export async function readWorkflow(): Promise<{
  plan: Plan;
  learning: unknown;
}> {
  const db = await openPlannerDb();
  try {
    const store = db.transaction(PLANNER_STORE, 'readonly').objectStore(PLANNER_STORE);
    const { entry, legacy } = await new Promise<{
      entry: {
        plan: unknown;
        learning: unknown;
      } | undefined;
      legacy: {
        plan: unknown;
      } | undefined;
    }>((resolve, reject) => {
      const entry = store.get(SAVE_KEY), legacy = store.get(PLANNER_ENTRY);
      store.transaction.oncomplete = () => resolve({ entry: entry.result, legacy: legacy.result });
      store.transaction.onabort = () => reject(store.transaction.error);
    });
    if (entry)
      return { plan: workflowPlan(entry.plan), learning: entry.learning };
    return { plan: legacy ? workflowPlan(legacy.plan) : emptyPlan(), learning: undefined };
  }
  finally {
    db.close();
  }
}
export async function saveWorkflow(plan: Plan, learning: unknown, clearVerifiedLearning = false) {
  const db = await openPlannerDb();
  try {
    const tx = db.transaction(PLANNER_STORE, 'readwrite');
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore(PLANNER_STORE);
      store.put({ plan, learning }, SAVE_KEY);
      if (clearVerifiedLearning) store.delete(VERIFIED_LEARNING_ENTRY);
    });
  }
  finally {
    db.close();
  }
}
