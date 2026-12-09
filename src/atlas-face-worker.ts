import { loadAtlasFaceGallery, type FaceWorkerMessage } from './atlas-face-gallery.js';

self.onmessage = async () => {
  const post = (message: FaceWorkerMessage) => self.postMessage(message);
  try {
    const result = await loadAtlasFaceGallery(value => post({type:'progress', value}), new AbortController().signal);
    post({type:'done', value:result});
  } catch (error) {
    post({type:'error', message:error instanceof Error ? error.message : String(error)});
  }
};
