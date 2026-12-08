import type Tesseract from 'tesseract.js';
import type {NamedEntry} from './workflow-data.js';

const normalize = (name: string) => name.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}ー]/gu, '');

function oneEdit(left: string, right: string) {
  const a = Array.from(left), b = Array.from(right);
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (a.length - i) + (b.length - j) === 1;
}

export function materialNameCandidates(entries: NamedEntry[]) {
  const searchable = entries.map(entry => ({id: entry.id, name: normalize(entry.name)}));
  return (text: string, confidence: number) => {
    const query = normalize(text);
    if (Array.from(query).length < 2 || confidence < 45) return [];
    const exact = searchable.filter(entry => entry.name === query);
    if (exact.length) return exact.slice(0, 3).map(entry => entry.id);
    const withStockType = text.normalize('NFKC').replace(/\s+/gu, '').match(/^(.+)\((?:有償|無償)\)$/u);
    if (withStockType && normalize(withStockType[1]) === '聖晶石') {
      const crystals = searchable.filter(entry => entry.name === '聖晶石');
      if (crystals.length === 1) return [crystals[0].id];
    }
    if (confidence < 55 || Array.from(query).length < 4) return [];
    const nearby = searchable.filter(entry => oneEdit(query, entry.name));
    return nearby.length === 1 ? [nearby[0].id] : [];
  };
}

const asset = (filename: string) => new URL(filename, import.meta.url).href;
export async function startMaterialNameOcr() {
  const {default: engine} = (await import(asset('./ocr-engine.js'))) as {default: typeof Tesseract};
  // The runtime reports a failed language download through errorHandler before a worker is returned.
  const worker = await new Promise<Tesseract.Worker>((resolve, reject) => {
    void engine.createWorker('jpn', engine.OEM.LSTM_ONLY, {
      workerPath: asset('./ocr-worker.js'),
      corePath: asset('./ocr-core.js'),
      langPath: asset('./'),
      workerBlobURL: false,
      errorHandler: reject,
    }).then(resolve, reject);
  });
  try {
    await worker.setParameters({tessedit_pageseg_mode: engine.PSM.SINGLE_LINE});
    return worker;
  } catch (error) {
    await worker.terminate();
    throw error;
  }
}
