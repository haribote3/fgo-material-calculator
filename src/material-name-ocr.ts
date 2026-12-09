import type Tesseract from 'tesseract.js';
import type {Feature} from './recognition-core.js';
import type {NamedEntry} from './workflow-data.js';

const normalize = (name: string) => name.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}ー]/gu, '');
const stoneName = /^([剣弓槍騎術殺狂])の([\p{L}])石$/u;

function stoneColor(icon?: Feature) {
  if (!icon) return undefined;
  const counts = {輝: 0, 魔: 0, 秘: 0};
  // The center of the icon contains the stone. Its frame can be a different color.
  for (let y = 1; y < 7; y++) for (let x = 1; x < 7; x++) {
    const i = (y * 8 + x) * 3;
    const r = icon.rgb[i], g = icon.rgb[i + 1], b = icon.rgb[i + 2];
    if (b - r >= 44 && b - g >= 24) counts.輝++;
    else if (r - g >= 53 && r - b >= 45 && g < r * .54) counts.魔++;
    else if (r - b >= 58 && g - b >= 34 && g >= r * .57 && r >= g) counts.秘++;
  }
  const [[tone, best], [, next]] = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return best >= 16 && best - next >= 8 ? tone : undefined;
}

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

export function materialNameMatches(entries: NamedEntry[]) {
  const searchable = entries.map(entry => ({id: entry.id, name: normalize(entry.name)}));
  const noMatch = {ids: [] as string[], exact: false};
  return (text: string, confidence: number, icon?: Feature) => {
    const query = normalize(text);
    if (Array.from(query).length < 2 || confidence < 45) return noMatch;
    const exact = searchable.filter(entry => entry.name === query);
    if (exact.length) return {ids: exact.slice(0, 3).map(entry => entry.id), exact: true};
    const stone = query.match(stoneName);
    const tone = stone ? stoneColor(icon) : undefined;
    if (stone && tone) {
      const matches = searchable.filter(entry => entry.name === `${stone[1]}の${tone}石`);
      if (matches.length === 1) return {ids: [matches[0].id], exact: false};
    }
    const withStockType = text.normalize('NFKC').replace(/\s+/gu, '').match(/^(.+)\((?:有償|無償)\)$/u);
    if (withStockType && normalize(withStockType[1]) === '聖晶石') {
      const crystals = searchable.filter(entry => entry.name === '聖晶石');
      if (crystals.length === 1) return {ids: [crystals[0].id], exact: true};
    }
    if (confidence < 55 || Array.from(query).length < 4) return noMatch;
    const nearby = searchable.filter(entry => oneEdit(query, entry.name));
    return nearby.length === 1 ? {ids: [nearby[0].id], exact: false} : noMatch;
  };
}

export function materialNameCandidates(entries: NamedEntry[]) {
  const match = materialNameMatches(entries);
  return (...args: Parameters<typeof match>) => match(...args).ids;
}

export function combineMaterialNames(iconCandidates: readonly string[], reading: {ids: string[]; exact: boolean}) {
  const [textId] = reading.ids;
  // An approximate text match may include a correction inferred from the icon color.
  // Only a unique exact name can independently confirm a close icon candidate.
  const id = reading.exact && reading.ids.length === 1 && iconCandidates.includes(textId) ? textId : '';
  const candidates = [...new Set([...reading.ids, ...iconCandidates])].slice(0, 3);
  return {id, candidates};
}

export async function readMaterialName(worker: Awaited<ReturnType<typeof startMaterialNameOcr>>, preview: string,
  match: ReturnType<typeof materialNameMatches>, icon?: Feature) {
  const {data} = await worker.recognize(preview);
  const result = match(data.text, data.confidence, icon);
  if (result.ids.length || data.confidence < 45) return result;
  const unreadClass = normalize(data.text).match(/^.の([輝魔秘])石$/u);
  if (!unreadClass || unreadClass[1] !== stoneColor(icon)) return result;

  // The first pass and icon already agree on the type. Read only the class alphabet on a retry.
  await worker.setParameters({tessedit_char_whitelist: '剣弓槍騎術殺狂の輝魔秘石'});
  try {
    const retry = normalize((await worker.recognize(preview)).data.text).match(stoneName);
    if (retry?.[2] !== unreadClass[1]) return result;
    return {...match(retry[0], data.confidence, icon), exact: false};
  } finally {
    await worker.setParameters({tessedit_char_whitelist: ''});
  }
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
