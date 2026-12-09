import { ATLAS_PILOT_VARIANT_PREFIX, emptyServantReferences } from './servant-references.js';
import type { NamedEntry } from './workflow-data.js';
import { faceIconReference } from './workflow-images.js';

const pilotCount = 30;
const assetOrigin = 'https://static.atlasacademy.io';
const maxBytes = 4 * 1024 * 1024;

export async function loadAtlasFacePilot(directory: NamedEntry[], progress: (done: number, total: number) => void) {
  const servants = directory.filter(entry => entry.classLabel === '剣').slice(0, pilotCount);
  if (!servants.length) throw new Error('セイバーの一覧を取得できませんでした。');
  const references = emptyServantReferences();
  for (let offset = 0; offset < servants.length; offset += 4) {
    const batch = servants.slice(offset, offset + 4);
    const results = await Promise.allSettled(batch.map(async ({ id, faceUrl }) => {
      const url = faceUrl ? new URL(faceUrl) : null;
      if (!url || url.origin !== assetOrigin || url.username || url.password || url.search || url.hash ||
          !/^\/JP\/Faces\/f_\d+\.png$/.test(url.pathname))
        throw new Error('顔見本のURLを確認できませんでした。');
      const response = await fetch(url, {
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(12000),
      });
      if (!response.ok || Number(response.headers.get('content-length')) > maxBytes)
        throw new Error('顔見本を取得できませんでした。');
      const image = await response.blob();
      const reference = await faceIconReference(new File([image], `${id}.png`, { type: image.type }), id);
      return {...reference, variant: `${ATLAS_PILOT_VARIANT_PREFIX}${id}:${reference.sourceSha256.slice(0, 48)}`};
    }));
    for (const result of results) {
      if (result.status === 'fulfilled') references.centered.push(result.value);
    }
    progress(offset + batch.length, servants.length);
  }
  if (!references.centered.length) throw new Error('Atlas Academyから顔見本を取得できませんでした。');
  return { references, skipped: servants.length - references.centered.length };
}
