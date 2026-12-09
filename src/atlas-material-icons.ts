import { isInventoryReviewItem } from './material-core.js';
import { feature32, featureDistances, type Feature } from './recognition-core.js';
import type { NamedEntry } from './workflow-data.js';

const inventoryTypes = new Set(['stone', 'mana', 'stoneFragments', 'anonymous', 'rarePri', 'purePri',
  'revivalItem', 'apRecover', 'apAdd', 'tradeAp', 'gachaTicket', 'purePriShopReset', 'tdLvUp']);
export type MaterialIconFeatures = { base: Feature; aligned?: readonly Feature[] };
type MaterialIcon = MaterialIconFeatures & { id: string };
export type MaterialIconMatch = { id: string; candidates: string[] };

const screenshotCrops = [[.08, .08, .84, .74], [.16, .16, .68, .64], [.20, .20, .60, .56], [.18, .14, .64, .63]];
const atlasCrops = [[.10, .10, .80, .71], [.18, .18, .64, .61], [.22, .22, .56, .53], [.19, .18, .62, .60]];

export function materialIconFeatures(image: HTMLCanvasElement | ImageBitmap, atlas = false): MaterialIconFeatures {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  const {width, height} = image;
  const [base, ...aligned] = (atlas ? atlasCrops : screenshotCrops).map(([x, y, w, h]) => {
    ctx.clearRect(0, 0, 32, 32);
    ctx.drawImage(image, width * x, height * y, width * w, height * h, 0, 0, 32, 32);
    return feature32(ctx.getImageData(0, 0, 32, 32).data);
  });
  return {base, aligned};
}

async function fetchIcon(url: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  const maxBytes = 256 * 1024;
  try {
    const response = await fetch(url, {
      signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    });
    if (!response.ok || Number(response.headers.get('content-length')) > maxBytes) return;
    const blob = await response.blob();
    if (blob.size > maxBytes) return;
    const bitmap = await createImageBitmap(blob);
    try {
      return materialIconFeatures(bitmap, true);
    } finally {
      bitmap.close();
    }
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

export async function loadMaterialIcons(entries: NamedEntry[]) {
  // Other commonly visible inventory items help reject false matches to skill materials.
  const icons = entries.filter(entry => entry.icon && (isInventoryReviewItem(entry) || inventoryTypes.has(entry.type ?? '')));
  const references: MaterialIcon[] = [];
  let unavailableBatches = 0;
  for (let offset = 0; offset < icons.length; offset += 8) {
    const batch = icons.slice(offset, offset + 8);
    const results = await Promise.all(batch.map(async entry => {
      const features = await fetchIcon(entry.icon!);
      return features ? {id: entry.id, ...features} : undefined;
    }));
    const loaded = results.filter(result => result !== undefined);
    references.push(...loaded);
    unavailableBatches = loaded.length ? 0 : unavailableBatches + 1;
    if (unavailableBatches === 3) break;
  }
  return references;
}

function iconDistance(a: Feature, b: Feature) {
  const {hashDistance, colorDistance} = featureDistances(a, b);
  return .15 * hashDistance / 63 + .85 * colorDistance;
}

function confirmsAlignedIcon(icon: MaterialIconFeatures, id: string, references: MaterialIcon[]) {
  const expected = references.find(ref => ref.id === id)?.aligned;
  if (!expected || !icon.aligned || icon.aligned.length !== expected.length ||
      references.some(ref => ref.aligned?.length !== expected.length)) return false;
  let support = 0, closest = Infinity;
  for (const [index, query] of icon.aligned.entries()) {
    const score = iconDistance(query, expected[index]);
    if (score > .16 || references.some(ref => ref.id !== id && iconDistance(query, ref.aligned![index]) - score < .04))
      continue;
    closest = Math.min(closest, score);
    support++;
  }
  // The original crop must have a single candidate. At least two smaller crops must agree
  // with it and clearly separate it from other items.
  return support >= 2 && closest <= .135;
}

export function matchMaterialIcon(icon: MaterialIconFeatures, references: MaterialIcon[]): MaterialIconMatch {
  const matches = references.map(ref => ({id: ref.id, distance: iconDistance(icon.base, ref.base)}))
    .sort((a, b) => a.distance - b.distance || Number(a.id) - Number(b.id));
  const [first, second] = matches;
  if (!first) return {id: '', candidates: []};
  const reliable = first.distance <= .115 && (second?.distance ?? Infinity) - first.distance >= .008;
  const candidates = matches.filter(match => match.distance <= .16 && match.distance - first.distance <= .018)
    .slice(0, 3).map(match => match.id);
  const corroborated = !reliable && candidates.length === 1 && confirmsAlignedIcon(icon, first.id, references);
  return {id: reliable || corroborated ? first.id : '', candidates};
}
