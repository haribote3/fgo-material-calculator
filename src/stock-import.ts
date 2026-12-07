import { validateStockPatch, type StockPatch } from './count-core.js';

export function mergeStockPatches(patches: unknown[]): StockPatch['entries'] {
  if (!Array.isArray(patches) || !patches.length || patches.length > 12) {
    throw new Error('素材所持数を1～12枚分指定してください');
  }
  const seen = new Set<string>();
  const items = new Map<string, StockPatch['entries'][number]>();
  for (const input of patches) {
    const patch = validateStockPatch(input);
    if (seen.has(patch.sourceSha256)) throw new Error('同じ素材画像が複数回指定されています');
    seen.add(patch.sourceSha256);
    for (const row of patch.entries) {
      const previous = items.get(row.id);
      if (previous && previous.count !== row.count) throw new Error(`素材ID ${row.id} の確認済み所持数が画像間で一致しません`);
      if (!previous) items.set(row.id, row);
    }
  }
  return [...items.values()];
}

export function stockEntriesForImport(input: unknown) {
  const batch = input as { kind: string; schemaVersion: number; captures: unknown[] };
  if (batch?.kind === 'verified-item-stock-batch' && batch.schemaVersion === 1) {
    return mergeStockPatches(batch.captures);
  }
  return validateStockPatch(input).entries;
}
