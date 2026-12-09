import { isSkillMaterial } from './material-core.js';
import { feature32, featureDistances, type Feature } from './recognition-core.js';
import type { NamedEntry } from './workflow-data.js';

const inventoryTypes = new Set(['stone', 'mana', 'stoneFragments', 'anonymous', 'rarePri', 'purePri',
  'revivalItem', 'apRecover', 'apAdd', 'tradeAp', 'gachaTicket', 'purePriShopReset', 'tdLvUp']);
type MaterialIcon = { id: string; feature: Feature };
export type MaterialIconMatch = { id: string; candidates: string[] };

export function materialIconFeature(image: HTMLCanvasElement | ImageBitmap, atlas = false) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  // Keep the artwork and class mark while removing the frame and the bottom label.
  const [inset, bottom] = atlas ? [.10, .19] : [.08, .18];
  const {width, height} = image;
  ctx.drawImage(image, width * inset, height * inset, width * (1 - 2 * inset),
    height * (1 - inset - bottom), 0, 0, 32, 32);
  return feature32(ctx.getImageData(0, 0, 32, 32).data);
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
      return materialIconFeature(bitmap, true);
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
  const icons = entries.filter(entry => entry.icon && (isSkillMaterial(entry) || inventoryTypes.has(entry.type ?? '')));
  const references: MaterialIcon[] = [];
  let cursor = 0;
  let failed = 0;
  const loadNext = async () => {
    while (cursor < icons.length && failed < 12) {
      const entry = icons[cursor++];
      const feature = await fetchIcon(entry.icon!);
      if (feature) references.push({id: entry.id, feature});
      else failed++;
    }
  };
  await Promise.all(Array.from({length: Math.min(8, icons.length)}, loadNext));
  return references;
}

export function matchMaterialIcon(feature: Feature, references: MaterialIcon[]): MaterialIconMatch {
  const matches = references.map(ref => {
    const {hashDistance, colorDistance} = featureDistances(feature, ref.feature);
    return {id: ref.id, distance: .15 * hashDistance / 63 + .85 * colorDistance};
  }).sort((a, b) => a.distance - b.distance || Number(a.id) - Number(b.id));
  const [first, second] = matches;
  if (!first) return {id: '', candidates: []};
  const reliable = first.distance <= .115 && (second?.distance ?? Infinity) - first.distance >= .008;
  const candidates = matches.filter(match => match.distance <= .16 && match.distance - first.distance <= .018)
    .slice(0, 3).map(match => match.id);
  return {id: reliable ? first.id : '', candidates};
}
