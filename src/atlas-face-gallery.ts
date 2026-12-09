import { ATLAS_FACE_CACHE_PREFIX, atlasFaceCacheKeys, openPlannerDb, PLANNER_STORE } from './planner-storage.js';
import { isId, type Reference } from './recognition-core.js';
import { ATLAS_PILOT_VARIANT_PREFIX } from './servant-references.js';
import { faceIconReference } from './workflow-images.js';

const assetRoot = 'https://static.atlasacademy.io/JP/Faces/';
const maxBytes = 4 * 1024 * 1024;
type CachedFace = Pick<Reference, 'sourceSha256' | 'feature'> & { filename: string };
export type FaceProgress = { finished: number; total: number; missing: number };

async function atlasFaceFiles(signal: AbortSignal) {
  const response = await fetch(new URL('./atlas-face-catalog.json', import.meta.url), {
    signal:AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) throw new Error('顔見本の一覧を読み込めませんでした。');
  const data = await response.json() as {schemaVersion?: unknown; servants?: Record<string, unknown>};
  if (data?.schemaVersion !== 1 || !data.servants || typeof data.servants !== 'object')
    throw new Error('顔見本の一覧形式を読み取れませんでした。');
  const files = new Map<string, Set<string>>();
  for (const [id, names] of Object.entries(data.servants)) {
    if (!isId(id) || !Array.isArray(names) || !names.length) throw new Error('顔見本の図鑑番号を確認できませんでした。');
    for (const filename of names) {
      if (typeof filename !== 'string' || !/^f_\d+(?:_group)?\.png$/.test(filename))
        throw new Error('顔見本のファイル名を確認できませんでした。');
      const ids = files.get(filename) ?? new Set();
      ids.add(id);
      files.set(filename, ids);
    }
  }
  if (!files.size) throw new Error('顔見本の一覧が空です。');
  return files;
}

function readFaceCache(db: IDBDatabase): Promise<CachedFace[]> {
  return new Promise((resolve, reject) => {
    const store = db.transaction(PLANNER_STORE, 'readonly').objectStore(PLANNER_STORE);
    const request = store.getAll(atlasFaceCacheKeys());
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function writeFaceCache(db: IDBDatabase, faces: CachedFace[]) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PLANNER_STORE, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    const store = tx.objectStore(PLANNER_STORE);
    for (const face of faces) store.put(face, ATLAS_FACE_CACHE_PREFIX + face.filename);
  });
}

async function downloadFace(filename: string, id: string, signal: AbortSignal): Promise<CachedFace> {
  const response = await fetch(assetRoot + filename, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!response.ok || Number(response.headers.get('content-length')) > maxBytes)
    throw new Error('顔見本を取得できませんでした。');
  const image = await response.blob();
  const {sourceSha256, feature} = await faceIconReference(new File([image], filename, {type:image.type}), id);
  return {filename, sourceSha256, feature};
}

export async function loadAtlasFaceGallery(progress: (value: FaceProgress) => void, signal: AbortSignal) {
  const files = await atlasFaceFiles(signal);
  const db = await openPlannerDb().catch(() => undefined);
  try {
    const cached = db ? await readFaceCache(db).catch(() => []) : [];
    const portraits = new Map(cached.filter(face => files.has(face.filename)).map(face => [face.filename, face]));
    const pending = [...files].filter(([filename]) => !portraits.has(filename));
    const status: FaceProgress = {finished:portraits.size, total:files.size, missing:0};
    progress({...status});
    const checkpoint: CachedFace[] = [];
    let failedBatches = 0;
    for (let offset = 0; offset < pending.length; offset += 6) {
      signal.throwIfAborted();
      const batch = pending.slice(offset, offset + 6);
      const results = await Promise.allSettled(batch.map(([filename, ids]) => downloadFace(filename, [...ids][0], signal)));
      signal.throwIfAborted();
      for (const result of results) {
        if (result.status === 'fulfilled') {
          portraits.set(result.value.filename, result.value);
          checkpoint.push(result.value);
        } else {
          status.missing++;
        }
      }
      status.finished += batch.length;
      failedBatches = results.every(result => result.status === 'rejected') ? failedBatches + 1 : 0;
      // Stop promptly when the asset host cannot be reached.
      const unavailable = failedBatches === 3;
      if (unavailable) status.missing += status.total - status.finished;
      if (checkpoint.length >= 48 || status.finished === status.total || unavailable) {
        if (db && checkpoint.length) await writeFaceCache(db, checkpoint).catch(() => {});
        checkpoint.length = 0;
        progress({...status});
      }
      if (unavailable) break;
    }
    if (!portraits.size) throw new Error('Atlas Academyの顔見本を取得できませんでした。');

    const references = new Map<string, Reference>();
    for (const {filename, feature, sourceSha256} of portraits.values()) {
      for (const id of files.get(filename)!) {
        const variant = `${ATLAS_PILOT_VARIANT_PREFIX}${id}:${sourceSha256.slice(0,48)}`;
        references.set(variant, {id, variant, label:id, feature, sourceSha256});
      }
    }
    return {references:[...references.values()], missing:status.missing};
  } finally {
    db?.close();
  }
}

type FaceGallery = Awaited<ReturnType<typeof loadAtlasFaceGallery>>;
export type FaceWorkerMessage =
  | {type:'progress'; value:FaceProgress}
  | {type:'done'; value:FaceGallery}
  | {type:'error'; message:string};

export async function atlasFaceGalleryInWorker(progress: (value: FaceProgress) => void, signal: AbortSignal) {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined')
    return loadAtlasFaceGallery(progress, signal);
  signal.throwIfAborted();
  const worker = new Worker(new URL('./atlas-face-worker.js', import.meta.url), {type:'module'});
  try {
    return await new Promise<FaceGallery>((resolve, reject) => {
      function abort() { reject(signal.reason); }
      signal.addEventListener('abort', abort, {once:true});
      worker.onmessage = ({data}: MessageEvent<FaceWorkerMessage>) => {
        if (data.type === 'progress') return progress(data.value);
        signal.removeEventListener('abort', abort);
        if (data.type === 'done') resolve(data.value);
        else reject(new Error(data.message));
      };
      worker.onerror = () => {
        signal.removeEventListener('abort', abort);
        reject(new Error('顔見本の読み込みを開始できませんでした。'));
      };
      worker.postMessage(null);
    });
  } finally {
    worker.terminate();
  }
}
