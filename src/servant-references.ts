import { addLocalReference } from './local-references.js';
import { distance } from './core.js';
import { featureDistances, MAX_REFS, validateLibrary, type Feature, type Rect, type Reference } from './recognition-core.js';

export type PortraitFeatures = {
  centered: Feature; legacy: Feature; exchange?: readonly Feature[]; iconRegions?: readonly Feature[]; classEmblem?: Feature;
  alignedRegions?: readonly Feature[]; classIcon?: Feature;
};
export type ServantReferences = { schemaVersion: 2; kind: 'servant'; centered: Reference[]; legacy: Reference[] };
export type ServantCandidate = { id: string; distance: number };
type ServantSuggestion = { id: string; candidates: string[]; suggestedCode?: string; atlasAnchor?: string;
  atlasNear?: string; atlasClosest?: string };
export const FACE_VARIANT_PREFIX = 'face-icon:';
export const ATLAS_PILOT_VARIANT_PREFIX = 'atlas-face:';

export const emptyServantReferences = (): ServantReferences =>
  ({ schemaVersion: 2, kind: 'servant', centered: [], legacy: [] });

export function portraitRegion(card: Rect): Rect {
  const left = Math.round(card.w * .15), right = Math.round(card.w * .86);
  const top = Math.round(card.h * .22), bottom = Math.round(card.h * .455);
  return { x: card.x + left, y: card.y + top, w: right - left, h: bottom - top };
}

export function exchangePortraitRegions(card: Rect): Rect[] {
  const region = portraitRegion(card);
  return [
    { ...region, y: region.y - 1 },
    { ...region, y: region.y + 1 },
    { x: region.x - 2, y: region.y - 1, w: region.w + 4, h: region.h + 4 },
  ];
}

export function atlasPortraitRegion(size: number): Rect {
  const x = Math.round(size * .13), y = Math.round(size * .22);
  return { x, y, w: Math.round(size * .87) - x, h: Math.round(size * .50) - y };
}

export function alignedPortraitRegions(card: Rect, normal: boolean): Rect[] {
  const eyeBand = [.16, .22, .68, .25];
  // A second framing checks the eye band without the card's level and status lettering.
  const alternate = normal ? [.13, .21, .74, .27] : [.16, .24, .68, .22];
  return [eyeBand, alternate].map(([left, top, width, height]) => ({
    x: card.x + Math.round(card.w * left), y: card.y + Math.round(card.h * top),
    w: Math.round(card.w * width), h: Math.round(card.h * height),
  }));
}

export function validateServantReferences(input: unknown): ServantReferences {
  const pack = input as { schemaVersion?: unknown; kind?: unknown; references?: unknown; centered?: unknown; legacy?: unknown };
  if (!pack || pack.kind !== 'servant') throw new Error('サーヴァント参照のJSONを選択してください');
  const next = emptyServantReferences();
  if (pack.schemaVersion === 1) next.legacy = validateLibrary(pack.references);
  else if (pack.schemaVersion === 2) {
    next.centered = validateLibrary(pack.centered);
    next.legacy = validateLibrary(pack.legacy);
  } else throw new Error('サーヴァント参照のバージョンに対応していません');
  if (next.centered.length + next.legacy.length > MAX_REFS) throw new Error('サーヴァント参照の件数が上限を超えています');
  return next;
}

export function registerServantReference(
  pack: ServantReferences, id: string, feature: Feature, sha: string, row: number, column: number,
) {
  const variant = `${sha}:${row}:${column}`;
  if (pack.legacy.some((reference) => reference.variant === variant && reference.id !== id)) {
    throw new Error('同じ画像位置に別の図鑑番号が登録済みです');
  }
  const centered = addLocalReference(pack.centered, id, feature, sha, row, column);
  if (centered.length + pack.legacy.length > MAX_REFS) throw new Error('サーヴァント参照の件数が上限を超えています');
  return { ...pack, centered };
}

function rank(features: readonly Feature[], refs: Reference[], hashWeight: number, cutoff: number): ServantCandidate[] {
  const best = new Map<string, number>();
  for (const ref of refs) for (const feature of features) {
    const { hashDistance, colorDistance } = featureDistances(feature, ref.feature);
    const score = hashWeight * hashDistance / 63 + (1 - hashWeight) * colorDistance;
    if (score <= cutoff && score < (best.get(ref.id) ?? Infinity)) best.set(ref.id, score);
  }
  return [...best].sort(([aid, a], [bid, b]) => a - b || Number(aid) - Number(bid))
    .slice(0, 3).map(([id, distance]) => ({ id, distance }));
}

export function rankServantReferences(features: PortraitFeatures, pack: ServantReferences): ServantCandidate[] {
  const centered = rank([features.centered], pack.centered, .45, .14);
  if (centered.length) return centered;
  if (features.exchange?.length) {
    // Check the margin against a different servant even outside the proposal cutoff.
    const [best, next] = rank(features.exchange, pack.centered, .45, .19);
    if (best && best.distance <= .15 && (!next || next.distance - best.distance >= .04)) return [best];
  }
  return rank([features.legacy], pack.legacy, .65, .18);
}

export function rankAtlasFaces(features: PortraitFeatures, faces: Reference[]) {
  return rank(features.iconRegions ?? [features.centered], faces, .35, .22);
}

function eyeBandDistance(query: Feature, ref: Feature) {
  let difference = 0;
  for (let y = 1; y <= 5; y++) for (let x = 1; x <= 6; x++) {
    const i = (y * 8 + x) * 3;
    difference += Math.abs(query.rgb[i] - ref.rgb[i]) + Math.abs(query.rgb[i + 1] - ref.rgb[i + 1]) +
      Math.abs(query.rgb[i + 2] - ref.rgb[i + 2]);
  }
  return .18 * distance(query.hash, ref.hash) / 63 + .82 * difference / (5 * 6 * 3 * 255);
}

export function confirmsAlignedFace(features: PortraitFeatures, expected: Reference[], competitors: Reference[]) {
  if (features.alignedRegions?.length !== 2 || !expected.length) return false;
  return features.alignedRegions.every(crop => {
    const best = Math.min(...expected.map(ref => eyeBandDistance(crop, ref.feature)));
    return best <= .115 &&
      !competitors.some(ref => ref.id !== expected[0].id && eyeBandDistance(crop, ref.feature) - best < .035);
  });
}

export function suggestServant(features: PortraitFeatures, pack: ServantReferences, partialAtlas = false): ServantSuggestion {
  const {rgb} = features.centered;
  const hasDetail = rgb.some((value, i) => Math.abs(value - rgb[i % 3]) > 12);
  if (!hasDetail) return { id: '', candidates: [] as string[] };

  const confirmed = pack.centered.filter(ref =>
    !ref.variant.startsWith(FACE_VARIANT_PREFIX) && !ref.variant.startsWith(ATLAS_PILOT_VARIANT_PREFIX));
  const icons = pack.centered.filter(ref => ref.variant.startsWith(FACE_VARIANT_PREFIX));
  // The margin uses nearby alternatives even when they are too far away to show as candidates.
  const centered = rank([features.centered], confirmed, .45, .24);
  const adjusted = features.exchange?.length ? rank(features.exchange, confirmed, .45, .24) : [];
  const [icon, otherIcon] = rank(features.iconRegions ?? [features.centered], icons, .45, .26);
  const gallery = icon && icon.distance <= .213 && (!otherIcon || otherIcon.distance - icon.distance >= .018)
    ? [icon] : [];
  const legacy = rank([features.legacy], pack.legacy, .65, .18);
  const bestById = new Map<string, number>();
  for (const {id, distance} of [...centered, ...adjusted, ...legacy, ...gallery]) {
    bestById.set(id, Math.min(distance, bestById.get(id) ?? Infinity));
  }
  const sorted = [...bestById].sort(([id1, a], [id2, b]) => a - b || Number(id1) - Number(id2));
  const first = centered[0];
  // Shifted and legacy crops suggest alternatives. Automatic assignment needs a clear centered match.
  const competitor = sorted.find(([id]) => id !== first?.id)?.[1] ?? Infinity;
  const id = first && first.distance <= .12 && competitor - first.distance >= .035 ? first.id : '';
  const explicit = new Set([...legacy, ...gallery].map(candidate => candidate.id));
  const candidates = sorted.filter(([candidate, distance]) => {
    if (candidate === id || explicit.has(candidate) || distance <= .155) return true;
    const gap = (sorted.find(([other]) => candidate !== other)?.[1] ?? 1) - distance;
    const aligned = centered.some(entry => entry.id === candidate) && adjusted.some(entry => entry.id === candidate);
    // Show a weaker match only when it has a clear lead or both crops support it.
    return distance <= .185 && (gap >= .05 || aligned && gap >= .035);
  }).slice(0, 3).map(([candidate]) => candidate);
  if (!id && candidates.length < 3) {
    const atlasFaces = pack.centered.filter(ref => ref.variant.startsWith(ATLAS_PILOT_VARIANT_PREFIX));
    const [best, next] = rankAtlasFaces(features, atlasFaces);
    const gap = next && best ? next.distance - best.distance : Infinity;
    const cutoff = partialAtlas ? .11 : .15;
    if (best) {
      const aligned = next && best.distance <= .15 && gap >= .03 && (partialAtlas || best.distance <= .14 && gap >= .055) &&
        confirmsAlignedFace(features, atlasFaces.filter(ref => ref.id === best.id), atlasFaces);
      const atlasAnchor = next && (best.distance <= .11 && gap >= .05 || aligned && best.distance <= .14 && gap >= .055)
        ? best.id : undefined;
      if (best.distance <= cutoff && gap >= .04) {
        if (!candidates.includes(best.id)) candidates.push(best.id);
        if ((!partialAtlas || !!next && gap >= .055) && candidates.every(candidate => candidate === best.id))
          return {id, candidates, suggestedCode: best.id, ...(atlasAnchor ? {atlasAnchor} : {})};
      }
      // A missing face elsewhere in the catalogue raises the automatic threshold.
      // Two agreeing eye crops can still offer a candidate for manual confirmation.
      if (partialAtlas && aligned && !candidates.includes(best.id)) candidates.push(best.id);
      const atlasNear = best.distance <= cutoff ? best.id : undefined;
      const atlasClosest = features.alignedRegions && best.distance <= .18 ? best.id : undefined;
      if (atlasNear || atlasClosest || atlasAnchor) return {id, candidates,
        ...(atlasAnchor ? {atlasAnchor} : {}),
        ...(atlasNear ? {atlasNear} : {}), ...(atlasClosest ? {atlasClosest} : {})};
    }
  }
  return {id, candidates};
}

export function mergeServantReferences(current: ServantReferences, incoming: ServantReferences) {
  const merge = (local: Reference[], imported: Reference[]) => {
    const byLocation = new Map(local.map(reference => [reference.variant, reference]));
    for (const reference of imported) {
      if (!byLocation.has(reference.variant)) byLocation.set(reference.variant, reference);
    }
    return [...byLocation.values()];
  };
  return validateServantReferences({
    ...current,
    centered: merge(current.centered, incoming.centered),
    legacy: merge(current.legacy, incoming.legacy),
  });
}
