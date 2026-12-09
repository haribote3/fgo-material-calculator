import { feature32, isId, rankFeatures, validateLibrary, type Feature, type Reference } from './recognition-core.js';

export async function imageDigest(file: File) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function localImageFeature(canvas: HTMLCanvasElement | OffscreenCanvas) {
  const square = typeof document === 'undefined' ? new OffscreenCanvas(32, 32) : document.createElement('canvas');
  square.width = square.height = 32;
  const ctx = square.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  ctx.drawImage(canvas, 0, 0, 32, 32);
  return feature32(ctx.getImageData(0, 0, 32, 32).data);
}

export function addLocalReference(
  refs: Reference[], id: string, feature: Feature, sourceSha256: string, row: number, column: number,
) {
  if (!isId(id)) throw new Error('画像と照合した正しいIDを入力してください');
  const variant = `${sourceSha256.slice(0, 64)}:${row}:${column}`;
  const existing = refs.find((r) => r.variant === variant);
  if (existing && existing.id !== id) throw new Error('この画像位置には別のIDの参照が登録済みです');
  if (existing) return refs;
  return validateLibrary([...refs, { id, variant, label: id, sourceSha256, feature }]);
}

export function candidateIds(feature: Feature, refs: Reference[]) {
  return refs.length ? rankFeatures(feature, refs, 3).combined.candidates.map((c) => c.id) : [];
}

export function downloadJson(data: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export async function loadImageReferences(input: HTMLInputElement, kind: 'servant' | 'item') {
  const file = input.files?.[0];
  input.value = '';
  if (!file || file.size > 12 * 1024 * 1024) throw new Error('参照JSONを選択してください（12 MiB以内）');
  const pack = JSON.parse(await file.text());
  if (pack?.schemaVersion !== 1 || pack.kind !== kind) throw new Error('照合対象と参照JSONの種類が異なります');
  return validateLibrary(pack.references);
}
