import { validateCatalog, type Catalog } from './material-core.js';

export const PLANNER_STORE = 'state';
export const PLANNER_ENTRY = 'current';
export const WORKFLOW_ENTRY = 'skill-workflow-v1';
export const VERIFIED_LEARNING_ENTRY = 'workflow-verified-learning';
export const ATLAS_FACE_CACHE_PREFIX = 'workflow-atlas-face-v1/';
export const atlasFaceCacheKeys = () => IDBKeyRange.bound(ATLAS_FACE_CACHE_PREFIX, ATLAS_FACE_CACHE_PREFIX + '\uffff');

export function openPlannerDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('fgo-independent-planner', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(PLANNER_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readSavedPlannerCatalog(): Promise<Catalog | null> {
  const db = await openPlannerDb();
  try {
    const entry = await new Promise<{ catalog: unknown } | undefined>((resolve, reject) => {
      const transaction = db.transaction(PLANNER_STORE, 'readonly');
      const request = transaction.objectStore(PLANNER_STORE).get(PLANNER_ENTRY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return entry === undefined ? null : validateCatalog(entry.catalog);
  } finally {
    db.close();
  }
}
