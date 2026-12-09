import { learnRow, mergeLearning, suggestReading, suggestServantIdentity, type Learning, type Reading } from './workflow-images.js';
import { ATLAS_PILOT_VARIANT_PREFIX, rankAtlasFaces } from './servant-references.js';
import { matchClassEmblem, type ClassEmblem } from './servant-class.js';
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
};

export function smallReading(row: Reading): Reading {
  return row.screen === 'items'
    ? { ...row, preview: '', namePreview: undefined, numberPreview: undefined, iconPreview: undefined }
    : { ...row, preview: '', levelPreview: undefined, portraitPreview: undefined };
}

function refineByClass(rows: Reading[], faces: Reference[], classes: Record<string, string>) {
  const emblems = new Map<string, ClassEmblem[]>();
  for (const row of rows) {
    if (row.screen === 'items' || row.verified || !row.atlasAnchor || !row.portrait?.classEmblem) continue;
    const classLabel = classes[row.atlasAnchor];
    if (!classLabel) continue;
    const group = emblems.get(row.screen) ?? [];
    group.push({id: row.atlasAnchor, classLabel, feature: row.portrait.classEmblem});
    emblems.set(row.screen, group);
  }
  const facesByClass = new Map<string, Reference[]>();
  for (const face of faces) {
    const classLabel = classes[face.id];
    if (!classLabel) continue;
    const group = facesByClass.get(classLabel) ?? [];
    group.push(face);
    facesByClass.set(classLabel, group);
  }
  for (const row of rows) {
    if (row.screen === 'items' || row.verified || row.code || row.atlasAnchor || !row.portrait?.classEmblem) continue;
    const classLabel = matchClassEmblem(row.portrait.classEmblem, emblems.get(row.screen) ?? []);
    if (!classLabel) continue;
    if (row.suggestedCode) {
      if (classes[row.suggestedCode] && classes[row.suggestedCode] !== classLabel) row.suggestedCode = undefined;
    } else if (!row.candidateIds?.length && row.atlasNear && classes[row.atlasNear] === classLabel) {
      const [best, next] = rankAtlasFaces(row.portrait, facesByClass.get(classLabel) ?? []);
      if (best?.id !== row.atlasNear || (next?.distance ?? Infinity) - best.distance < .04) continue;
      // The first and last crops cover nearly the same part of the face.
      const alternateCrops = row.portrait.iconRegions?.slice(1, -1) ?? [];
      const supported = alternateCrops.some(crop => rankAtlasFaces({centered: crop, legacy: crop}, faces)
        .slice(0, 2).some(candidate => candidate.id === best.id));
      if (supported) {
        row.suggestedCode = best.id;
        row.candidateIds = [best.id];
      }
    }
  }
}

export function runReviewWork({learning, verified, edits, pending, servantNamesOnly, atlasFaces, atlasFacesPartial, atlasClasses}: ReviewWork) {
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
  if (atlasFaces?.length && atlasClasses && !partial) refineByClass(pending, atlasFaces, atlasClasses);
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
