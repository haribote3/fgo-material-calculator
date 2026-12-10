import { openPlannerDb, PLANNER_STORE, VERIFIED_LEARNING_ENTRY, WORKFLOW_ENTRY } from './planner-storage.js';
import { emptyServantReferences, validateServantReferences } from './servant-references.js';
import { alignCards, type AnswerSheet } from './verification-core.js';
import { emptyLearning, learnRow, loadLearning, mergeLearning, parseLearning, savedServantReferences, type Capture, type Learning } from './workflow-images.js';

export const verifiedServantUpdates = 'fgo-verified-servant-updates';

export function learnVerifiedCapture(capture: Capture, answer: AnswerSheet['images'][number], pack: Learning) {
  if (answer.split !== 'tuning' || answer.sha !== capture.sha || answer.screen !== capture.screen) return 0;
  const rows = capture.rows.flatMap(row => row.bounds ? [{row, bounds: row.bounds}] : []);
  const pairs = alignCards(rows, answer.cards);
  let accepted = 0;
  for (const [{row}, card] of pairs) {
    if (card.falseDetection) continue;
    if (row.screen === 'items' && 'item' in card) {
      if ((!card.item || !row.icon) && (card.count === null || !(row.glyphs?.length || row.numberOptions?.length))) continue;
      learnRow({...row, code: card.item ?? '', count: card.count}, pack);
      accepted++;
    } else if (row.screen !== 'items' && 'levels' in card) {
      if ((!card.servant || !row.portrait) && (!row.outline || card.levels.some(level => level === null))) continue;
      learnRow({...row, code: card.servant ?? '', values: card.levels}, pack);
      accepted++;
    }
  }
  return accepted;
}

export function parseRecognitionExamples(value: unknown) {
  const file = value as { kind?: unknown; schemaVersion?: unknown; learning?: unknown };
  if (file?.kind !== 'fgo-recognition-examples' || file.schemaVersion !== 1)
    throw new Error('読み取り用データのJSONを選んでください。');
  return parseLearning(file.learning);
}

export async function readVerificationFaces() {
  function faceLearning(value: unknown): Learning {
    const saved = value as Partial<Learning> | undefined;
    try {
      const faces = validateServantReferences({...emptyServantReferences(), centered: saved?.servants ?? [], legacy: saved?.legacyServants ?? []});
      return {...emptyLearning(), servants: faces.centered, legacyServants: faces.legacy};
    } catch {
      return emptyLearning();
    }
  }
  const db = await openPlannerDb();
  try {
    return await new Promise<ReturnType<typeof savedServantReferences>>((resolve, reject) => {
      const tx = db.transaction(PLANNER_STORE, 'readonly');
      const store = tx.objectStore(PLANNER_STORE);
      const workflow = store.get(WORKFLOW_ENTRY);
      const verified = store.get(VERIFIED_LEARNING_ENTRY);
      tx.oncomplete = () => resolve(savedServantReferences(mergeLearning(
        faceLearning(verified.result), faceLearning(workflow.result?.learning))));
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function readVerifiedLearning() {
  const db = await openPlannerDb();
  try {
    return await new Promise<Learning>((resolve, reject) => {
      const read = db.transaction(PLANNER_STORE, 'readonly').objectStore(PLANNER_STORE).get(VERIFIED_LEARNING_ENTRY);
      read.onsuccess = () => resolve(loadLearning(read.result));
      read.onerror = () => reject(read.error);
    });
  } finally {
    db.close();
  }
}

export async function applyVerifiedLearning(additions: Learning) {
  const db = await openPlannerDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PLANNER_STORE, 'readwrite');
      const store = tx.objectStore(PLANNER_STORE);
      const read = store.get(VERIFIED_LEARNING_ENTRY);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      read.onsuccess = () => {
        try {
          store.put(mergeLearning(loadLearning(read.result), additions), VERIFIED_LEARNING_ENTRY);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
    });
  } finally {
    db.close();
  }
  if ((additions.servants.length || additions.legacyServants.length) && typeof BroadcastChannel !== 'undefined') {
    const updates = new BroadcastChannel(verifiedServantUpdates);
    updates.postMessage(null);
    updates.close();
  }
}
