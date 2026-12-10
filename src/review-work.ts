import { learnRow, mergeLearning, portraitForAtlas, suggestReading, suggestServantIdentity, type Learning, type Reading } from './workflow-images.js';
import { ATLAS_PILOT_VARIANT_PREFIX, confirmsAlignedFace, rankAtlasFaces, type PortraitFeatures } from './servant-references.js';
import { matchAtlasClassIcon, matchClassEmblem, type AtlasClassIcon, type ClassEmblem } from './servant-class.js';
import type { Reference } from './recognition-core.js';

export type ReviewWork = {
  learning: Learning;
  verified: Learning;
  edits: Reading[];
  pending: Reading[];
  servantNamesOnly?: boolean;
  atlasFaces?: Reference[];
  atlasFacesPartial?: boolean;
  atlasClasses?: Record<string, string>;
  atlasClassIcons?: AtlasClassIcon[];
  classContext?: Reading[];
};

export function smallReading(row: Reading): Reading {
  return row.screen === 'items'
    ? { ...row, preview: '', namePreview: undefined, numberPreview: undefined, iconPreview: undefined }
    : { ...row, preview: '', levelPreview: undefined, portraitPreview: undefined };
}

function confirmsClassMatch(portrait: PortraitFeatures, id: string, classFaces: Reference[], faces: Reference[]) {
  const [best, next] = rankAtlasFaces(portrait, classFaces);
  if (best?.id !== id || (next?.distance ?? Infinity) - best.distance < .04) return false;
  // The first and last crops cover nearly the same part of the face.
  return (portrait.iconRegions?.slice(1, -1) ?? []).some(crop => rankAtlasFaces({centered: crop, legacy: crop}, faces)
    .slice(0, 2).some(candidate => candidate.id === id));
}

function refineAtlasMatches(rows: Reading[], context: Reading[], faces: Reference[], classes: Record<string, string>, icons: AtlasClassIcon[], partial: boolean) {
  const shots = new Set(rows.flatMap(row => row.screen !== 'items' && !row.verified && !row.nameVerified && row.portrait ? [row.sha] : []));
  const classRows = [...rows, ...context.filter(row => shots.has(row.sha))];
  const independentClasses = new Map<Reading, string>();
  if (icons.length) {
    for (const row of classRows) {
      if (row.screen === 'items' || row.verified || row.nameVerified || !row.portrait?.classIcon) continue;
      const label = matchAtlasClassIcon(row.portrait.classIcon, icons);
      if (label) independentClasses.set(row, label);
    }
  }
  const facesByClass = new Map<string, Reference[]>();
  const facesById = new Map<string, Reference[]>();
  for (const face of faces) {
    const byId = facesById.get(face.id) ?? [];
    byId.push(face);
    facesById.set(face.id, byId);
    const classLabel = classes[face.id];
    if (!classLabel) continue;
    const group = facesByClass.get(classLabel) ?? [];
    group.push(face);
    facesByClass.set(classLabel, group);
  }
  const emblems = new Map<string, (ClassEmblem & {row: Reading})[]>();
  for (const row of classRows) {
    if (row.screen === 'items' || row.verified || !row.portrait?.classEmblem) continue;
    const id = row.atlasAnchor || row.code;
    const classLabel = classes[id];
    const independentClass = independentClasses.get(row);
    if (!classLabel || independentClass && independentClass !== classLabel) continue;
    // Earlier local matches can support their neighbors if the Atlas face independently agrees.
    if (!row.atlasAnchor && !confirmsAlignedFace(portraitForAtlas(row, row.portrait), facesById.get(id) ?? [], faces)) continue;
    const key = JSON.stringify([row.sha, row.screen]);
    const group = emblems.get(key) ?? [];
    group.push({id, classLabel, feature: row.portrait.classEmblem, row});
    emblems.set(key, group);
  }
  for (const row of rows) {
    if (row.screen === 'items' || row.verified || row.nameVerified || row.exactReference || !row.portrait?.classEmblem) continue;
    const independentClass = independentClasses.get(row);
    const suggested = row.code || row.suggestedCode;
    const conflict = !!(suggested && independentClass && classes[suggested] && classes[suggested] !== independentClass);
    const peers = emblems.get(JSON.stringify([row.sha, row.screen])) ?? [];
    const classLabel = independentClass ?? matchClassEmblem(row.portrait.classEmblem, peers.filter(peer => peer.row !== row));
    const candidateClass = independentClass ?? (!suggested ? classLabel : undefined);
    const existing = (row.candidateIds ?? []).filter(id => !candidateClass || !classes[id] || classes[id] === candidateClass);
    if (candidateClass) row.candidateIds = existing;
    if (suggested && (row.code || row.atlasAnchor) && !conflict) continue;
    if (partial && !candidateClass) continue;
    if (suggested && !conflict && (!classLabel || !classes[suggested] || classes[suggested] === classLabel)) continue;
    if (conflict) {
      row.code = '';
      row.atlasAnchor = undefined;
    }
    row.suggestedCode = undefined;
    const portrait = portraitForAtlas(row, row.portrait);
    const classFaces = classLabel ? facesByClass.get(classLabel) ?? [] : [];
    if (!partial && !suggested && !existing.length) {
      const {atlasNear: near, atlasClosest: closest} = row;
      let id: string | undefined;
      if (near && classLabel && classes[near] === classLabel && confirmsClassMatch(portrait, near, classFaces, faces)) id = near;
      else if (closest && (!classLabel || classes[closest] === classLabel) &&
          confirmsAlignedFace(portrait, facesById.get(closest) ?? [], faces)) id = closest;
      if (id) {
        row.suggestedCode = id;
        row.candidateIds = [id];
        continue;
      }
    }

    // A class match can order plausible face candidates. It does not confirm a name on its own.
    if (classFaces.length) {
      const ranking = rankAtlasFaces(portrait, classFaces);
      const [best, next] = ranking;
      const choices = partial
        ? best && best.distance <= .15 && (next?.distance ?? Infinity) - best.distance >= .035 ? [best] : []
        : ranking.filter(face => face.distance <= .19 && face.distance - ranking[0].distance <= .035);
      const sameClass = existing.filter(id => classes[id] === classLabel);
      row.candidateIds = [...new Set([...sameClass, ...choices.map(face => face.id), ...existing])].slice(0, 3);
    } else if (!independentClass && !existing.length) {
      const ranking = rankAtlasFaces(portrait, faces);
      row.candidateIds = ranking.filter(face => face.distance <= .21 && face.distance - ranking[0].distance <= .025)
        .map(face => face.id);
    }
  }
}

export function runReviewWork({learning, verified, edits, pending, servantNamesOnly, atlasFaces, atlasFacesPartial, atlasClasses, atlasClassIcons, classContext}: ReviewWork) {
  for (const edit of edits) learnRow(edit, learning);
  const references = mergeLearning(verified, learning);
  if (atlasFaces?.length) {
    references.servants = references.servants.filter(ref => !ref.variant.startsWith(ATLAS_PILOT_VARIANT_PREFIX));
    references.servants.push(...atlasFaces);
  }
  const skillModes = new Set(edits.filter(row => row.screen !== 'items').map(row => row.screen === 'normal' ? 'normal' : 'append'));
  const itemsChanged = edits.some(row => row.screen === 'items');
  const partial = !!(atlasFaces?.length && atlasFacesPartial);
  for (const row of pending) {
    if (servantNamesOnly) {
      suggestServantIdentity(row, references, partial);
    } else if (row.screen === 'items' ? itemsChanged : skillModes.has(row.screen === 'normal' ? 'normal' : 'append')) {
      const priorCode = row.code;
      suggestReading(row, references, partial);
      row.code ||= priorCode;
    } else if (row.screen !== 'items' && skillModes.size && !row.code) {
      suggestServantIdentity(row, references, partial);
    }
  }
  if (atlasFaces?.length && atlasClasses) refineAtlasMatches(pending, classContext ?? [], atlasFaces, atlasClasses, atlasClassIcons ?? [], partial);
  return {learning, pending};
}

export type Reviewed = ReturnType<typeof runReviewWork>;

export async function reviewInWorker(job: ReviewWork): Promise<Reviewed> {
  let worker: Worker | undefined;
  try {
    const background = new Worker(new URL('./review-worker.js', import.meta.url), {type: 'module'});
    worker = background;
    return await new Promise<Reviewed>((resolve, reject) => {
      background.onmessage = event => event.data ? resolve(event.data) : reject(new Error('再認識に失敗しました。'));
      background.onerror = reject;
      background.onmessageerror = reject;
      background.postMessage(job);
    });
  } catch {
    return runReviewWork(structuredClone(job));
  } finally {
    worker?.terminate();
  }
}
