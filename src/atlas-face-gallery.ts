import { ATLAS_FACE_CACHE_PREFIX, atlasFaceCacheKeys, openPlannerDb, PLANNER_STORE } from './planner-storage.js';
import { isId, type Reference } from './recognition-core.js';
import { ATLAS_PILOT_VARIANT_PREFIX } from './servant-references.js';
import { classLabel, type NamedEntry } from './workflow-data.js';
import { faceIconReference } from './workflow-images.js';

const assetRoot = 'https://static.atlasacademy.io/JP/Faces/';
const maxBytes = 4 * 1024 * 1024;
type CachedFace = Pick<Reference, 'sourceSha256' | 'feature'> & { filename: string };
export type FaceProgress = { finished: number; total: number; missing: number; people?: NamedEntry[]; partial?: Reference[] };

async function download<T>(url: string | URL, signal: AbortSignal, read: (response: Response) => Promise<T>, init?: RequestInit) {
  signal.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.addEventListener('abort', cancel, {once:true});
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    return await read(await fetch(url, {...init, signal:controller.signal}));
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}

async function atlasFaceFiles(signal: AbortSignal) {
  const data = await download(new URL('./atlas-face-catalog.json', import.meta.url), signal, async response => {
    if (!response.ok) throw new Error('顔見本の一覧を読み込めませんでした。');
    return response.json() as Promise<{schemaVersion?: unknown; servants?: Record<string, unknown>;
      names?: Record<string, {name?: unknown; className?: unknown}>}>;
  }, {cache:'no-cache'});
  if (data?.schemaVersion !== 1 || !data.servants || typeof data.servants !== 'object')
    throw new Error('顔見本の一覧形式を読み取れませんでした。');
  const people: NamedEntry[] = [];
  const entries = new Map<string,string[]>();
  const files = new Map<string, Set<string>>();
  let rounds = 0;
  for (const [id, names] of Object.entries(data.servants)) {
    if (!isId(id) || !Array.isArray(names) || !names.length) throw new Error('顔見本の図鑑番号を確認できませんでした。');
    if (names.some(filename => typeof filename !== 'string' || !/^f_\d+(?:_group)?\.png$/.test(filename)))
      throw new Error('顔見本のファイル名を確認できませんでした。');
    entries.set(id, names);
    rounds = Math.max(rounds, names.length);
    const person = data.names?.[id];
    if (typeof person?.name === 'string' && person.name.trim())
      people.push({id, name:person.name, classLabel:classLabel(person.className)});
  }
  // Obtain one image per servant before downloading more variants for the same ID.
  for (let i=0; i<rounds; i++) {
    for (const [id, names] of entries) {
      const filename = names[i];
      if (!filename) continue;
      const ids = files.get(filename) ?? new Set();
      ids.add(id);
      files.set(filename, ids);
    }
  }
  if (!files.size) throw new Error('顔見本の一覧が空です。');
  return {files, people, servantCount: entries.size};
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
  const image = await download(assetRoot + filename, signal, async response => {
    if (!response.ok || Number(response.headers.get('content-length')) > maxBytes)
      throw new Error('顔見本を取得できませんでした。');
    return response.blob();
  }, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
  });
  const {sourceSha256, feature} = await faceIconReference(new File([image], filename, {type:image.type}), id);
  return {filename, sourceSha256, feature};
}

function galleryReferences(portraits: Map<string, CachedFace>, files: Map<string, Set<string>>) {
  const references = new Map<string, Reference>();
  for (const {filename, feature, sourceSha256} of portraits.values()) {
    for (const id of files.get(filename)!) {
      const variant = `${ATLAS_PILOT_VARIANT_PREFIX}${id}:${sourceSha256.slice(0,48)}`;
      references.set(variant, {id, variant, label:id, feature, sourceSha256});
    }
  }
  return [...references.values()];
}

export async function loadAtlasFaceGallery(progress: (value: FaceProgress) => void, signal: AbortSignal) {
  const {files,people,servantCount} = await atlasFaceFiles(signal);
  const db = await openPlannerDb().catch(() => undefined);
  try {
    const cached = db ? await readFaceCache(db).catch(() => []) : [];
    const portraits = new Map(cached.filter(face => files.has(face.filename)).map(face => [face.filename, face]));
    const pending = [...files].filter(([filename]) => !portraits.has(filename));
    const status: FaceProgress = {finished:portraits.size, total:files.size, missing:0};
    let nextPreview = 192;
    const preview = () => {
      if (portraits.size < nextPreview || status.total - status.finished < 192) return undefined;
      nextPreview = portraits.size >= 960 ? Infinity : 960;
      return galleryReferences(portraits, files);
    };
    progress({...status, people, partial:preview()});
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
        progress({...status, partial:unavailable ? undefined : preview()});
      }
      if (unavailable) break;
    }
    if (!portraits.size) throw new Error('Atlas Academyの顔見本を取得できませんでした。');

    const references = galleryReferences(portraits, files);
    // A few missing variants need not disable normal matching when every servant is represented.
    const partial = portraits.size / files.size < .98 || new Set(references.map(ref => ref.id)).size < servantCount;
    return {references, missing:status.missing, partial};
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
