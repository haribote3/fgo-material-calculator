import { calculate, emptyPlan, materialTier, materialUses, normalizeAtlasServant, validatePlan, type Catalog, type Individual, type Level, type MaterialTier, type Plan, type Servant } from './material-core.js';
import { openPlannerDb, PLANNER_ENTRY, PLANNER_STORE, VERIFIED_LEARNING_ENTRY } from './planner-storage.js';
export const API = 'https://api.atlasacademy.io';
export const skillModes = ['normal', 'append'] as const;
export type SkillMode = typeof skillModes[number];
export const slotCount = { normal: 3, append: 5 };
export type SkillScope = SkillMode | 'both';
export type NamedEntry = {
  id: string;
  name: string;
  classLabel?: string;
  atlasIds?: string[];
  type?: string;
  uses?: string[];
  icon?: string;
  background?: MaterialTier;
};
const classLabels: Record<string, string> = {
  saber: '剣', archer: '弓', lancer: '槍', rider: '騎', caster: '術', assassin: '殺', berserker: '狂', shielder: '盾',
  ruler: '裁', avenger: '讐', alterego: '分', mooncancer: '月', foreigner: '降', pretender: '詐', beast: '獣',
};
export function classLabel(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const key = value.toLowerCase();
  return key.startsWith('beast') || key.startsWith('unbeast') ? '獣' : classLabels[key];
}
const servantVariants: Record<string, readonly [string, string]> = {
  '166': ['BB', 'BB'],
  '220': ['BB', '水着BB'],
  '424': ['岸波白野', '岸波白野（男性）'],
  '425': ['岸波白野', '岸波白野（女性）'],
  '457': ['エリザベート・バートリー', 'エリザベート・バートリー（★5）'],
};
export function servantDisplayName({id, name}: Pick<NamedEntry, 'id' | 'name'>) {
  const variant = servantVariants[id];
  return variant && name.normalize('NFKC') === variant[0] ? variant[1] : name;
}
export function servantLabel(entry: NamedEntry) {
  const name = servantDisplayName(entry);
  return entry.classLabel ? `${entry.classLabel} ${name}` : name;
}
export function servantDirectoryLabels(entries: NamedEntry[]) {
  const labels = entries.map(entry => servantLabel(entry));
  const counts = new Map<string, number>();
  for (const label of labels) {
    const key = label.normalize('NFKC');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Map(entries.map(({id}, index) => {
    const label = labels[index];
    return [id, counts.get(label.normalize('NFKC'))! > 1 ? `${label}（No.${id}）` : label];
  }));
}
const servantClassOrder = [...'剣弓槍騎術殺狂裁讐月分降詐獣盾'];
export function servantClassRank(label?: string) {
  const rank = label ? servantClassOrder.indexOf(label) : -1;
  return rank < 0 ? servantClassOrder.length : rank;
}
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
      record[mode] = person[mode].map((lv, i) => {
        const level = mode === 'append' ? lv ?? 1 : lv || 1;
        return current ? Math.max(level, current[mode][i] ?? 1) : level;
      });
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
  corrected?: boolean[];
};
export function highestSkillLevels(rows: readonly Pick<ReadingValues, 'values'>[], mode: SkillMode) {
  return Array.from({length: slotCount[mode]}, (_, index) => rows.reduce<Level>((highest, row) => {
    const value = row.values[index];
    return value == null ? highest : Math.max(highest ?? 0, value);
  }, null));
}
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
    const observed = highestSkillLevels(batch, mode);
    person[mode] = person[mode].map((level, i) => {
      const read = observed[i];
      if (read === null) return mode === 'normal' ? level || 1 : level;
      const minimum = mode === 'normal' ? 1 : 0;
      const corrected = batch.some(row => row.corrected?.[i] && row.values[i] != null);
      const previous = corrected || mode === 'append' && (level ?? 1) <= 1 ? minimum : level ?? minimum;
      return Math.max(minimum, previous, read);
    });
    if (!prior)
      plan.individuals.push(person);
  }
}
async function getJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: controller.signal });
    if (!response.ok)
      throw new Error(`Atlas Academyからデータを取得できませんでした（HTTP ${response.status}）。`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}
export class AtlasData {
  private people?: Promise<NamedEntry[]>;
  private items?: Promise<NamedEntry[]>;
  private details = new Map<string, Promise<Servant>>();
  private waiting: (() => void)[] = [];
  private active = 0;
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
      if (key === 'collectionNo') {
        entry.classLabel = classLabel(data.className) ?? previous?.classLabel;
        if (Number.isSafeInteger(data.id) && data.id > 0)
          entry.atlasIds = [...new Set([...(previous?.atlasIds ?? []), String(data.id)])];
      } else {
        if (typeof data.type === 'string') entry.type = data.type;
        entry.uses = materialUses(data.uses);
        if (typeof data.icon === 'string' && /^https:\/\/static\.atlasacademy\.io\/JP\/Items\/\d+\.png$/.test(data.icon))
          entry.icon = data.icon;
        const background = materialTier(data.background);
        if (background) entry.background = background;
      }
      entries.set(id, entry);
    }
    if (!entries.size)
      throw new Error('Atlas Academyの一覧が空です。');
    return [...entries.values()].sort((a, b) => Number(a.id) - Number(b.id));
  }
  private startNext() {
    while (this.active < 8 && this.waiting.length) this.waiting.shift()!();
  }
  private detail(collectionNo: string) {
    const cached = this.details.get(collectionNo);
    if (cached) return cached;
    const task = new Promise<Servant>((resolve, reject) => {
      this.waiting.push(() => {
        this.active++;
        void getJson(`${API}/nice/JP/servant/${collectionNo}`).then(raw => {
          const servant = normalizeAtlasServant(raw);
          if (servant.collectionNo !== collectionNo) throw new Error('図鑑番号が一致しません');
          resolve(servant);
        }).catch(reject).finally(() => { this.active--; this.startNext(); });
      });
    }).catch(error => { this.details.delete(collectionNo); throw error; });
    this.details.set(collectionNo, task);
    this.startNext();
    return task;
  }
  private async releasedIds(ids: string[], bundled: NamedEntry[]) {
    const known = new Set(bundled.map(entry => entry.id));
    if (ids.every(id => known.has(id))) return known;
    const directory = await this.servantList().catch(error => {
      if (known.size) return [];
      throw error;
    });
    for (const entry of directory) known.add(entry.id);
    return known;
  }
  async prefetch(ids: Iterable<string>, bundled: NamedEntry[] = []) {
    const unique = [...new Set(ids)];
    const known = await this.releasedIds(unique, bundled);
    await Promise.allSettled(unique.filter(id => known.has(id)).map(id => this.detail(id)));
  }
  async calculate(plan: Plan, onProgress?: (done: number, total: number) => void, bundled: NamedEntry[] = []) {
    const ids = [...new Set(plan.individuals.map(person => person.collectionNo))];
    const known = await this.releasedIds(ids, bundled);
    const catalog: Catalog = { schemaVersion: 1, region: 'JP', source: 'Atlas Academy', dataVersion: 'JP API', sourceSha256: '0'.repeat(64), servants: [], unavailable: [] };
    let done = 0;
    await Promise.all(ids.map(async collectionNo => {
      try {
        if (known.has(collectionNo)) catalog.servants.push(await this.detail(collectionNo));
        else catalog.unavailable.push({ collectionNo, reason: '日本版の一覧に見つかりません' });
      }
      catch {
        catalog.unavailable.push({ collectionNo, reason: '必要な強化データを読み取れません' });
      }
      finally { onProgress?.(++done, ids.length); }
    }));
    return calculate(catalog, plan);
  }
}
export type Result = Awaited<ReturnType<AtlasData['calculate']>>;
export async function readWorkflow(): Promise<{
  plan: Plan;
  learning: unknown;
  scope?: SkillScope;
}> {
  const db = await openPlannerDb();
  try {
    const store = db.transaction(PLANNER_STORE, 'readonly').objectStore(PLANNER_STORE);
    const { entry, legacy } = await new Promise<{
      entry: {
        plan: unknown;
        learning: unknown;
        scope?: SkillScope;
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
      return { plan: workflowPlan(entry.plan), learning: entry.learning,
        scope: entry.scope === 'normal' || entry.scope === 'append' || entry.scope === 'both' ? entry.scope : undefined };
    return { plan: legacy ? workflowPlan(legacy.plan) : emptyPlan(), learning: undefined };
  }
  finally {
    db.close();
  }
}
export async function saveWorkflow(plan: Plan, learning: unknown, resetVerifiedLearning?: (previous: unknown) => unknown, scope?: SkillScope) {
  const db = await openPlannerDb();
  try {
    const tx = db.transaction(PLANNER_STORE, 'readwrite');
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore(PLANNER_STORE);
      store.put({ plan, learning, scope }, SAVE_KEY);
      if (resetVerifiedLearning) {
        const read = store.get(VERIFIED_LEARNING_ENTRY);
        read.onsuccess = () => {
          if (read.result !== undefined) store.put(resetVerifiedLearning(read.result), VERIFIED_LEARNING_ENTRY);
        };
      }
    });
  }
  finally {
    db.close();
  }
}
