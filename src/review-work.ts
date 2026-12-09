import { learnRow, mergeLearning, suggestReading, suggestServantIdentity, type Learning, type Reading } from './workflow-images.js';
import { ATLAS_PILOT_VARIANT_PREFIX } from './servant-references.js';
import type { Reference } from './recognition-core.js';

export type ReviewWork = {
  learning: Learning;
  verified: Learning;
  edits: Reading[];
  pending: Reading[];
  servantNamesOnly?: boolean;
  atlasFaces?: Reference[];
  atlasFacesPartial?: boolean;
};

export function smallReading(row: Reading): Reading {
  return row.screen === 'items'
    ? { ...row, preview: '', namePreview: undefined, numberPreview: undefined, iconPreview: undefined }
    : { ...row, preview: '', levelPreview: undefined, portraitPreview: undefined };
}

export function runReviewWork({learning, verified, edits, pending, servantNamesOnly, atlasFaces, atlasFacesPartial}: ReviewWork) {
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
