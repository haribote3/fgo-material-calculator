import { CONFIG, detectScreenLayout, H, W, type Screen } from './layout-core.js';
import { addLocalReference, imageDigest, localImageFeature } from './local-references.js';
import { featureDistances, isId, MAX_REFS, validateLibrary, type Feature, type Rect, type Reference } from './recognition-core.js';
import { alignedPortraitRegions, atlasPortraitRegion, FACE_VARIANT_PREFIX, emptyServantReferences, exchangePortraitRegions, portraitRegion, suggestServant, validateServantReferences, type PortraitFeatures } from './servant-references.js';
import { addOutlineExamples, emptyOutlinePack, hasNormalNineTail, outlinedPixels, recheckNormalMiddleNine, suggestOutlinedRow, trainOutlinedRow, validateOutlinePack, type Outline, type OutlinePack } from './outlined-numbers.js';
import { emptyTemplates, extractCountGlyphs, MAX_COUNT_TEMPLATES, mergeTemplates, recognizeCount, templateCoverage, trainCount, validateTemplates, type Glyph, type TemplatePack } from './count-core.js';
import { numberGlyphAlternatives } from './item-number.js';
import { materialIconFeatures, type MaterialIconFeatures } from './atlas-material-icons.js';
import { slotCount, type SkillMode } from './workflow-data.js';
import type { SkillLevel } from './skill-core.js';
type SkillScreen = Exclude<Screen, 'items'>;
export type Reading = {
  key: string;
  source: string;
  sha: string;
  row: number;
  column: number;
  bounds?: Rect;
  preview: string;
  code: string;
  suggestedCode?: string;
  values: (SkillLevel | null)[];
  count: number | null;
  verified: boolean;
  nameVerified?: boolean;
} & ({
  screen: 'items';
  icon?: Feature;
  atlasIcon?: MaterialIconFeatures;
  glyphs?: Glyph[];
  numberOptions?: Glyph[][];
  enlargedNumberOptions?: Glyph[][];
  countCandidate?: number;
  recoveredCount?: boolean;
  iconPreview?: string;
  numberPreview?: string;
  namePreview?: string;
  materialCandidateIds?: string[];
} | {
  screen: SkillScreen;
  portrait?: PortraitFeatures;
  correctedLevels?: boolean[];
  candidateIds?: string[];
  exactReference?: boolean;
  atlasAnchor?: string;
  atlasNear?: string;
  atlasClosest?: string;
  outline?: Outline;
  outlineScreen?: SkillScreen;
  readLevels?: (SkillLevel | null)[];
  levelCandidates?: (SkillLevel[] | null)[];
  portraitPreview?: string;
  levelPreview?: string;
});
export type Capture = {
  file: File;
  sha: string;
  preview: string;
  screen?: Screen;
  rows: Reading[];
  message: string;
};
export type Learning = {
  servants: Reference[];
  legacyServants: Reference[];
  items: Reference[];
  normal: OutlinePack;
  append: OutlinePack;
  counts: TemplatePack;
};
export const emptyLearning = (): Learning => ({ servants: [], legacyServants: [], items: [], normal: emptyOutlinePack('normal'), append: emptyOutlinePack('append'), counts: emptyTemplates() });
export function keepFaceLearning(pack: Learning): Learning {
  return {...emptyLearning(), servants: pack.servants, legacyServants: pack.legacyServants};
}
export function savedServantReferences(pack: Learning) {
  return { ...emptyServantReferences(), centered: pack.servants, legacy: pack.legacyServants };
}
export function parseLearning(value: unknown): Learning {
  if (!value || typeof value !== 'object') throw new Error('読み取り用データの形式が正しくありません。');
  const pack = value as Learning;
  const {centered, legacy} = validateServantReferences({...emptyServantReferences(), centered: pack.servants, legacy: pack.legacyServants ?? []});
  return { servants: centered, legacyServants: legacy, items: validateLibrary(pack.items), normal: validateOutlinePack(pack.normal, 'normal'), append: validateOutlinePack(pack.append, 'append'), counts: validateTemplates(pack.counts) };
}
export function loadLearning(value: unknown) {
  try {
    return parseLearning(value);
  }
  catch {
    return emptyLearning();
  }
}

export function mergeLearning(base: Learning, additions: Learning): Learning {
  const mergeRefs = (current: Reference[], incoming: Reference[], limit: number) => {
    const refs = new Map<string, Reference>();
    for (const ref of [...current, ...incoming]) {
      refs.delete(ref.variant);
      refs.set(ref.variant, ref);
    }
    const ordered = [...refs.values()];
    return ordered.slice(Math.max(0, ordered.length - limit));
  };
  const servants = mergeRefs(base.servants, additions.servants, MAX_REFS);
  return {
    servants,
    legacyServants: mergeRefs(base.legacyServants, additions.legacyServants, MAX_REFS - servants.length),
    items: mergeRefs(base.items, additions.items, MAX_REFS),
    normal: addOutlineExamples(base.normal, additions.normal.examples),
    append: addOutlineExamples(base.append, additions.append.examples),
    counts: mergeTemplates(base.counts, additions.counts.templates, true),
  };
}
const skillMode = (screen: SkillScreen): SkillMode => screen === 'normal' ? 'normal' : 'append';
const canvas = (w: number, h: number) => {
  const view = document.createElement('canvas');
  view.width = w;
  view.height = h;
  return view.getContext('2d', { willReadFrequently: true })!;
};
const glyphCanvas = (w: number, h: number) => typeof document === 'undefined'
  ? new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })! : canvas(w, h);
const crop = (source: CanvasImageSource, rect: Rect, width = rect.w, height = rect.h) => {
  const context = canvas(width, height);
  context.drawImage(source, rect.x, rect.y, rect.w, rect.h, 0, 0, width, height);
  return context.canvas;
};
export async function faceIconReference(file: File, id: string): Promise<Reference> {
  if (!isId(id)) throw new Error('図鑑番号を指定してください。');
  if (file.size > 4 * 1024 * 1024) throw new Error('顔アイコンは1枚4 MiB以内です。');
  const icon = await createImageBitmap(file);
  try {
    if (icon.width !== icon.height || icon.width < 48 || icon.width > 2048)
      throw new Error('48〜2,048pxの正方形の顔アイコンを選んでください。');
    const sha = await imageDigest(file);
    const {x, y, w, h} = atlasPortraitRegion(icon.width);
    const context = glyphCanvas(w, h);
    context.drawImage(icon, x, y, w, h, 0, 0, w, h);
    const feature = localImageFeature(context.canvas);
    return {id, variant: `${FACE_VARIANT_PREFIX}${sha}`, label: id, sourceSha256: sha, feature};
  } finally {
    icon.close();
  }
}
function outlinedNameInk(image: ImageData) {
  const {width, height, data} = image;
  const stride = width + 1;
  const dark = new Uint32Array(stride * (height + 1));
  let darkCount = 0;
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      row += Number(.2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2] < 150);
      dark[(y + 1) * stride + x + 1] = dark[y * stride + x + 1] + row;
    }
    darkCount += row;
  }
  // The fill is nearly white. Restrict it to pixels next to a dark edge to remove the pale blue panel.
  const light = new Uint8Array(width * height);
  let lightCount = 0;
  for (let y = 4; y < height - 4; y++) for (let x = 4; x < width - 4; x++) {
    const i = (y * width + x) * 4;
    const low = Math.min(data[i], data[i + 1], data[i + 2]);
    const high = Math.max(data[i], data[i + 1], data[i + 2]);
    if (low < 160 || high - low > 8) continue;
    const lower = (y + 5) * stride, upper = (y - 4) * stride;
    if (dark[lower + x + 5] + dark[upper + x - 4] === dark[lower + x - 4] + dark[upper + x + 5]) continue;
    light[y * width + x] = 1;
    lightCount++;
  }
  if (lightCount < Math.max(24, darkCount * .05) || lightCount > darkCount * .78) return;
  // Close one-pixel gaps left by antialiasing at the edges of the light strokes.
  const dilated = light.slice();
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    dilated[i] ||= light[i - 1] || light[i + 1] || light[i - width] || light[i + width];
  }
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    light[i] = dilated[i] && dilated[i - 1] && dilated[i + 1] && dilated[i - width] && dilated[i + width];
  }
  return light;
}

function itemNamePreview(source: ImageBitmap, rect: Rect) {
  const image = crop(source, rect, 570, 64);
  const ctx = image.getContext('2d')!;
  const pixels = ctx.getImageData(0, 0, image.width, image.height);
  const {width, height, data} = pixels;
  const outlinedInk = outlinedNameInk(pixels);
  let top = height, bottom = 0;
  const columns = new Uint8Array(width);
  for (let y = 0; y < height; y++) {
    let dark = 0;
    const row = new Uint8Array(width);
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const luma = .2126 * data[offset] + .7152 * data[offset + 1] + .0722 * data[offset + 2];
      if (outlinedInk ? outlinedInk[y * width + x] : luma < 120 && data[offset + 3] >= 128) {
        row[x] = 1;
        dark++;
      }
    }
    // The card separator can run across almost every column.
    const textRow = dark > 1 && dark < width * .46;
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      data.fill(textRow && row[x] ? 0 : 255, offset, offset + 3);
      data[offset + 3] = 255;
      if (textRow && row[x]) columns[x]++;
    }
    if (textRow) {
      top = Math.min(top, y);
      bottom = y + 1;
    }
  }
  const left = columns.findIndex(ink => ink >= 2);
  let right = left;
  for (let x = left; x >= 0 && x < width; x++) {
    if (columns[x] >= 2) right = x + 1;
    if (x - right > (bottom - top) * 1.25) break;
  }
  if (left < 0 || right - left < 16 || bottom - top < 12) return;
  ctx.putImageData(pixels, 0, 0);
  const padded = canvas(right - left + 24, bottom - top + 24);
  padded.fillStyle = '#fff';
  padded.fillRect(0, 0, padded.canvas.width, padded.canvas.height);
  padded.drawImage(image, left, top, right - left, bottom - top, 12, 12, right - left, bottom - top);
  return padded.canvas.toDataURL('image/png');
}
function itemCandidate(query: Feature, references: Reference[]) {
  const scores = new Map<string, number>();
  for (const ref of references) {
    const { hashDistance, colorDistance } = featureDistances(query, ref.feature);
    const score = .65 * hashDistance / 63 + .35 * colorDistance;
    scores.set(ref.id, Math.min(scores.get(ref.id) ?? Infinity, score));
  }
  const [top, next] = [...scores].sort((a, b) => a[1] - b[1]);
  return top && top[1] <= .13 && (!next || next[1] - top[1] >= .035) ? top[0] : '';
}
let countFontExamples: TemplatePack | undefined;
let wideCountFontExamples: TemplatePack | undefined;
function genericCountTemplates(wide = false): TemplatePack {
  const cached = wide ? wideCountFontExamples : countFontExamples;
  if (cached) return cached;
  const base = wide ? genericCountTemplates() : emptyTemplates();
  const ctx = glyphCanvas(229, 30);
  const templates: TemplatePack['templates'] = [];
  const paint = () => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 229, 30);
    ctx.fillStyle = '#fff';
  };
  const collect = (label: string) => {
    try {
      templates.push(...trainCount(extractCountGlyphs(ctx.getImageData(0, 0, 229, 30).data), label, '0'.repeat(64)));
    } catch { /* Font rasterization can produce a glyph that the segmenter rejects. */ }
  };
  const fonts = wide ? ['24px Georgia', '26px Georgia', 'bold 25px Georgia', '25px Verdana', 'bold 25px Verdana'] :
    ['24px Arial', '25px Arial', '26px Arial', 'bold 25px Arial', '25px sans-serif'];
  for (const font of fonts) {
    ctx.font = font;
    for (const label of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '1,234']) {
      paint();
      ctx.fillText(label, 12, 22);
      collect(label);
    }
  }
  if (wide) {
    wideCountFontExamples = mergeTemplates(base, templates);
    return wideCountFontExamples;
  }
  // Include a footless one, found in many fonts used by game interfaces.
  for (const weight of [2.2, 2.8, 3.4]) {
    paint();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = weight;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(12, 11);
    ctx.lineTo(18, 6);
    ctx.lineTo(18, 22);
    ctx.stroke();
    collect('1');
  }
  countFontExamples = mergeTemplates(base, templates);
  return countFontExamples;
}

function fillMissingCountTemplates(pack: TemplatePack, wide = false) {
  if (!templateCoverage(pack).length) return pack;
  const fallback = genericCountTemplates(wide);
  const recent = {...pack, templates: pack.templates.slice(-(MAX_COUNT_TEMPLATES - fallback.templates.length))};
  const missing = templateCoverage(recent);
  return mergeTemplates(recent, fallback.templates.filter(template => missing.includes(template.char)));
}
let skillFontExamples: OutlinePack['examples'] | undefined;
function genericSkillTemplates() {
  if (skillFontExamples)
    return skillFontExamples;
  const examples: OutlinePack['examples'] = [];
  // Locked slots use a short white dash. Its spacing is the same as a one-digit level.
  for (const width of [5, 6, 7]) {
    for (const thickness of [1, 2]) {
      const left = Math.floor((11 - width) / 2);
      const pixels = Array.from({length: 11 * 13}, (_, index) => {
        const x = index % 11, y = Math.floor(index / 11);
        return Number(x >= left && x < left + width && y >= 6 && y < 6 + thickness);
      });
      examples.push({level: 0, pixels});
    }
  }
  for (const family of ['Arial', 'sans-serif'])
    for (const level of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as SkillLevel[]) {
      const w = level === 10 ? 20 : 11;
      const ctx = glyphCanvas(w, 13);
      ctx.font = `bold 14px ${family}`;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#fff';
      ctx.fillText(String(level), w - 1, 11, w - 2);
      const rgba = ctx.getImageData(0, 0, w, 13).data;
      examples.push({ level, pixels: Array.from({ length: w * 13 }, (_, i) => rgba[i * 4 + 3] >= 160 ? 1 : 0) });
    }
  skillFontExamples = examples;
  return examples;
}
function angularSkillGlyph(level: 1 | 8 | 9 | 10, thickness: number, append = false): OutlinePack['examples'][number] {
  const width = level === 10 ? 20 : 11;
  const ctx = glyphCanvas(width, 13);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = thickness;
  // The outlined "1" has an angled top and a straight stem with no foot.
  if (level === 1 || level === 10) {
    const offset = append ? -1 : 0;
    ctx.beginPath();
    ctx.moveTo(3 + offset, 4);
    ctx.lineTo(6.5 + offset, 2);
    ctx.lineTo(6.5 + offset, 11);
    ctx.stroke();
  }
  if (level === 10) {
    ctx.beginPath();
    ctx.ellipse(14, 6, 3, 4.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (level === 9) {
    ctx.beginPath();
    ctx.ellipse(5.4, 4.6, 2.6, 2.8, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(8, 4.7);
    ctx.bezierCurveTo(8.1, 8.8, 7.1, 11.5, 3.8, 10.2);
    ctx.stroke();
  }
  if (level === 8) {
    for (const [y, rx, ry] of [[3.8, 2.5, 2.3], [8.5, 2.9, 2.6]]) {
      ctx.beginPath();
      ctx.ellipse(5.2, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  const pixels = ctx.getImageData(0, 0, width, 13).data;
  return {level, pixels: Array.from({length: width * 13}, (_, i) => pixels[i * 4 + 3] >= 160 ? 1 : 0)};
}

let normalSkillFontExamples: OutlinePack['examples'] | undefined;
let appendSkillFontExamples: OutlinePack['examples'] | undefined;
function appendStrokeVariants(): OutlinePack['examples'] {
  // Aggregate 1 and 9 strokes at several weights and baselines for the narrower five-slot row.
  const strokes = {
    1: ['...........', '.....43....', '....443....', '..34443....', '...1443....', '....143....',
      '....143....', '....143....', '....143....', '....143....', '....143....', '...........', '...........'],
    9: ['...........', '...34431...', '..4444441..', '..44..143..', '.143...44..', '.143...44..',
      '..4422444..', '..1444444..', '.......44..', '..32..342..', '..344444...', '...2443....', '...........'],
  };
  return ([1, 9] as const).flatMap(level => [1, 2, 3, 4].flatMap(weight => [-1, 0, 1].map(shift => ({
    level,
    pixels: Array.from({length: 11 * 13}, (_, i) => {
      const row = strokes[level][Math.floor(i / 11) - shift];
      return Number(Number(row?.[i % 11]) >= weight);
    }),
  }))));
}

function fallbackSkillTemplates(screen: SkillScreen) {
  const common = genericSkillTemplates();
  if (screen === 'exchange') return common;
  if (screen === 'append') {
    appendSkillFontExamples ??= [...common, angularSkillGlyph(1, 2.1, true), angularSkillGlyph(1, 2.7, true),
      angularSkillGlyph(8, 1.8, true), angularSkillGlyph(9, 2.1, true), angularSkillGlyph(10, 2.3, true),
      ...appendStrokeVariants()];
    return appendSkillFontExamples;
  }
  normalSkillFontExamples ??= [...common, angularSkillGlyph(1, 1.8), angularSkillGlyph(1, 2.6),
    angularSkillGlyph(9, 2.1), angularSkillGlyph(10, 2.5)];
  return normalSkillFontExamples;
}
export function portraitForAtlas(row: Exclude<Reading, {screen: 'items'}>, portrait: PortraitFeatures) {
  if (row.screen !== 'normal') return portrait;
  const levels = row.readLevels ?? row.values;
  if (levels.length !== slotCount.normal || levels.some(value => value !== 10)) return portrait;
  const {rgb} = portrait.centered;
  if (rgb.reduce((sum, value) => sum + value, 0) / rgb.length > 96) return portrait;

  // The maxed-skill overlay dims the card. Restore color only for comparison to undimmed icons.
  const brighten = (feature: Feature): Feature => ({...feature, rgb:feature.rgb.map(value => Math.min(255, Math.round(value * 2.4)))});
  return {...portrait, iconRegions:(portrait.iconRegions ?? [portrait.centered]).map(brighten),
    alignedRegions:portrait.alignedRegions?.map(brighten)};
}

export function suggestServantIdentity(row: Reading, pack: Learning, partialAtlas = false) {
  if (row.verified || row.nameVerified || row.screen === 'items' || !row.portrait) return;
  const known = confirmedReference(row, row.portrait.centered, pack.servants);
  row.exactReference = !!known;
  if (known) {
    row.code = known;
    row.suggestedCode = undefined;
    row.atlasAnchor = undefined;
    row.atlasNear = undefined;
    row.atlasClosest = undefined;
    row.candidateIds = [known];
    return;
  }
  const {id, candidates, suggestedCode, atlasAnchor, atlasNear, atlasClosest} =
    suggestServant(portraitForAtlas(row, row.portrait), savedServantReferences(pack), partialAtlas);
  row.code = id;
  row.suggestedCode = suggestedCode;
  row.atlasAnchor = atlasAnchor;
  row.atlasNear = atlasNear;
  row.atlasClosest = atlasClosest;
  row.candidateIds = candidates;
}

function confirmedReference(row: Reading, feature: Feature, references: Reference[]) {
  const match = references.find(ref => ref.variant === row.key && ref.sourceSha256 === row.sha);
  if (match && match.feature.hash === feature.hash && match.feature.rgb.every((value, i) => value === feature.rgb[i])) return match.id;
  return '';
}

function suggestStockCount(row: Extract<Reading, {screen:'items'}>, options: Glyph[][], pack: TemplatePack) {
  if (!options.length) return true;
  const templates = fillMissingCountTemplates(pack);
  if (templateCoverage(templates).length) return;
  const read = (pack: TemplatePack) => options.map(glyphs => ({glyphs, result: recognizeCount(glyphs, pack)}));
  const isReliable = ({result}: ReturnType<typeof read>[number]) => !result.warnings.length && result.candidate !== null;
  const passes = read(templates);
  const reliable = passes.filter(isReliable);
  const values = new Set(reliable.map(({result}) => result.candidate));
  row.count = null;
  row.countCandidate = undefined;
  if (values.size > 1) return false;
  if (values.size === 1) {
    row.countCandidate = reliable[0].result.candidate!;
    row.glyphs = reliable[0].glyphs;
    if (reliable.length >= 2) row.count = row.countCandidate;
  }
  if (row.count === null && templateCoverage(pack).length) {
    const secondPass = read(fillMissingCountTemplates(pack, true)).filter(isReliable);
    const retry = secondPass[0];
    // Only use wide digit examples when two masks agree and support the original reading.
    if (retry && secondPass.length >= 2 &&
        secondPass.every(({result}) => result.candidate === retry.result.candidate) &&
        passes.some(({result}) => result.candidate === retry.result.candidate) &&
        (row.countCandidate === undefined ? passes.every(({result}) => result.candidate === null ||
          result.candidate === retry.result.candidate) : row.countCandidate === retry.result.candidate)) {
      row.count = row.countCandidate = retry.result.candidate!;
      row.glyphs = retry.glyphs;
    }
  }
  if (row.countCandidate === undefined && passes.length >= 3) {
    const {glyphs, result:{candidate}} = passes[0];
    // A stable reading can prefill the editor even when a similar digit prevents automatic use.
    const agrees = candidate !== null && passes.every(({result}) => result.candidate === candidate &&
      result.matches.every(match => !match.shapeMismatch && match.score <= .24 && match.gap >= .01));
    if (agrees) {
      row.countCandidate = candidate!;
      row.glyphs = glyphs;
    }
  }
  return true;
}

function sharedStockCandidate(original: Glyph[][], enlarged: Glyph[][], pack: TemplatePack) {
  const templates = fillMissingCountTemplates(pack);
  if (templateCoverage(templates).length) return;
  const read = (options: Glyph[][], maxScore: number, minGap: number) => {
    const candidates = new Map<number, Glyph[]>();
    for (const glyphs of options) {
      const {candidate, matches} = recognizeCount(glyphs, templates);
      if (candidate !== null && matches.every(m => !m.shapeMismatch && m.score <= maxScore && m.gap >= minGap))
        candidates.set(candidate, glyphs);
    }
    return candidates;
  };
  const native = read(original, .24, .01);
  const resized = read(enlarged, .27, .007);
  if (native.size !== 1 || resized.size !== 1) return;
  const [value, glyphs] = [...native][0];
  if (resized.has(value)) return {value, glyphs};
}

function recoverStockCandidate(crops: Glyph[][][]) {
  const templates = fillMissingCountTemplates(emptyTemplates());
  let best: {value: number; glyphs: Glyph[]; score: number} | undefined;
  let agreeingCrops = 0;
  for (const options of crops) {
    let agrees = false;
    for (const glyphs of options) {
      const {candidate, matches} = recognizeCount(glyphs, templates);
      if (candidate === null || matches.some(match => match.shapeMismatch || match.score > .28 || match.gap < .008))
        continue;
      if (best && candidate !== best.value) return;
      agrees = true;
      const score = Math.max(...matches.map(match => match.score));
      if (!best || score < best.score) best = {value: candidate, glyphs, score};
    }
    if (agrees) agreeingCrops++;
  }
  // Thresholds within a single crop can agree on the same split digit.
  if (best && agreeingCrops >= 2) return {value: best.value, glyphs: best.glyphs};
}

type SkillDigitMode = 'verification' | 'calculator';

export function suggestReading(row: Reading, pack: Learning, partialAtlas = false,
  digitCrop?: (x: number, y: number) => ImageData, digitMode?: SkillDigitMode, faintOutline?: () => Outline) {
  if (row.verified)
    return;
  if (row.screen === 'items' && row.icon) {
    row.code ||= confirmedReference(row, row.icon, pack.items);
    if (!row.code && !row.suggestedCode) {
      const candidate = itemCandidate(row.icon, pack.items);
      if (candidate)
        row.materialCandidateIds = [...new Set([...(row.materialCandidateIds ?? []), candidate])].slice(0, 3);
    }
    // Keep a recovered candidate provisional when a different card is corrected.
    if (row.count !== null || row.recoveredCount) return;
    const templates = pack.counts;
    if (templates.templates.length && templateCoverage(templates).length) {
      // A few new glyphs must not replace the known-good baseline for other numbers.
      suggestStockReading(row, emptyTemplates());
      if (row.count !== null) return;
      const {countCandidate, glyphs} = row;
      suggestStockReading(row, templates);
      if (countCandidate !== undefined && countCandidate !== row.countCandidate) {
        row.count = null;
        row.countCandidate = countCandidate;
        row.glyphs = glyphs;
      }
    } else {
      suggestStockReading(row, templates);
    }
  }
  else if (row.screen !== 'items' && row.portrait) {
    if (!row.outline)
      return suggestServantIdentity(row, pack, partialAtlas);
    const mode = skillMode(row.screen);
    const learned = pack[mode].examples;
    const outline = row.outline;
    const recheckSkillDigits = digitMode === 'verification';
    const observed = (entry: {value: SkillLevel | null; candidates: SkillLevel[] | null}) =>
      entry.value !== null || entry.candidates !== null;
    type DigitReading = {value: SkillLevel | null; candidates: SkillLevel[] | null; position?: {x: number; y: number}};
    const read = (screen: SkillScreen, recheck = recheckSkillDigits): DigitReading[] => {
      const recognize = (templates: OutlinePack['examples']) => {
        const candidates = Array<SkillLevel[] | null>(slotCount[mode]).fill(null);
        let positions: {x: number; y: number}[] | undefined;
        const levels = suggestOutlinedRow(outline, screen, templates, digitCrop && {
          crop: digitCrop, uncertain: (slot, values) => { candidates[slot] = values; },
          fallbackExamples: fallbackSkillTemplates(screen),
          recheck,
          resolveCloseSix: digitMode === 'calculator',
          locate: screen === 'normal' && digitMode && !recheck
            ? (xs, y) => { positions = xs.map(x => ({x, y})); } : undefined,
        });
        return levels.map((value, i) => ({value, candidates: candidates[i], position: positions?.[i]}));
      };
      const levels = recognize(learned);
      const confusable = (level: SkillLevel | null) => level === 5 || level === 6 || level === 8 || level === 9;
      const checkLearned = recheck && screen === 'normal' && levels.some(({value}) => confusable(value) || value === 1);
      if (!checkLearned && levels.every(observed)) return levels;
      const fallback = recognize(fallbackSkillTemplates(screen));
      return levels.map((entry, i) => {
        const builtIn = fallback[i];
        if (!observed(entry)) return builtIn;
        // A learned example can match the wrong label with a large margin.
        if (checkLearned && entry.value !== null) {
          const rivals = builtIn.value === null ? builtIn.candidates ?? [] : [builtIn.value];
          if (!rivals.includes(entry.value) && rivals.some(value => confusable(entry.value) ? confusable(value) :
              entry.value === 1 && value === 7)) {
            return {value:null, candidates:[...new Set([entry.value, ...rivals])]};
          }
        }
        return entry;
      });
    };
    const primary = read(row.screen);
    const alternate = row.screen === 'append' && !primary.every(observed) ? read('exchange') : [];
    const preferExchange = alternate.filter(observed).length > primary.filter(observed).length;
    row.outlineScreen = preferExchange ? 'exchange' : row.screen;
    const detected = preferExchange ? alternate : primary;
    if (digitMode === 'calculator' && digitCrop && row.screen === 'normal' && detected.every(entry => !observed(entry))) {
      const shifted = suggestOutlinedRow(outline, 'normal', fallbackSkillTemplates('normal'), {
        crop: digitCrop, realignNormal: true, uncertain: () => {},
      });
      for (const [i, value] of shifted.entries()) if (value !== null) detected[i] = {value, candidates:null};
    }
    const eightOrNine = (candidates: SkillLevel[] | null) =>
      candidates?.length === 2 && candidates.includes(8) && candidates.includes(9);
    if (recheckSkillDigits && digitCrop && row.screen === 'normal' &&
        detected.some(({value, candidates}) => value === 8 || value === 9 || eightOrNine(candidates))) {
      const firstRead = read('normal', false);
      for (const [i, {value, candidates}] of detected.entries()) {
        const {value: first, position} = firstRead[i];
        if (first === 9 && (value === 8 || eightOrNine(candidates)) && position &&
            hasNormalNineTail(digitCrop(position.x, position.y))) {
          detected[i] = {value:9, candidates:null};
        } else if ((first === 8 && value === 9) || (first === 9 && value === 8)) {
          detected[i] = {value:null, candidates:[8, 9]};
        }
      }
    }
    const reviewWhiteEightSlots = digitMode && row.screen === 'normal' &&
      detected.some(entry => entry.value === 8 || !observed(entry))
      ? detected.map(entry => entry.value === 9 || eightOrNine(entry.candidates)) : [];
    if (digitMode && digitCrop && row.screen === 'normal' &&
        (detected.some(entry => !observed(entry)) || reviewWhiteEightSlots.some(Boolean))) {
      const examples = fallbackSkillTemplates('normal');
      let whitePositions: {x: number; y: number}[] | undefined;
      const white = suggestOutlinedRow(outline, 'normal', examples, {
        crop: digitCrop, whiteDigits: true, uncertain: () => {},
        locate: (xs, y) => { whitePositions = xs.map(x => ({x, y})); },
        blankSlots: detected.map(entry => !observed(entry)),
        reviewWhiteEightSlots,
      });
      for (const [i, value] of white.entries()) {
        if (value !== null && (!observed(detected[i]) || (value === 8 && reviewWhiteEightSlots[i])))
          detected[i] = {value, candidates:null, position:whitePositions?.[i]};
      }
      if (faintOutline && detected.some(entry => !observed(entry))) {
        // Only recheck a faint seven if this card already has a seven and no competing readings.
        const anchoredSeven = detected.some(entry => entry.value === 7) &&
          detected.every(entry => entry.value === 7 || !observed(entry));
        const faint = suggestOutlinedRow(faintOutline(), 'normal', examples, {
          crop: digitCrop, faintSeven: true, uncertain: () => {},
          blankSlots: anchoredSeven ? detected.map(entry => !observed(entry)) : undefined,
        });
        for (const [i, value] of faint.entries()) {
          if (value !== null && !observed(detected[i])) detected[i] = {value, candidates:null};
        }
      }
    }
    if (digitMode === 'calculator' && digitCrop && row.screen === 'normal' &&
        detected[0].value === 8 && detected[1].value === 9 && detected[2].value === 8) {
      const position = detected[1].position;
      const value = position ? recheckNormalMiddleNine(digitCrop, position.x, position.y) : null;
      detected[1] = {value, candidates: value === null ? [8, 9] : null};
    }
    if (digitCrop) row.levelCandidates = detected.map(entry => entry.candidates);
    row.readLevels = row.values.map((value, i) => row.levelCandidates?.[i] ? null :
      row.readLevels?.[i] ?? value ?? detected[i].value);
    row.values = row.readLevels.map(candidate => mode === 'normal' && candidate === 0 ? 1 : candidate);
    suggestServantIdentity(row, pack, partialAtlas);
  }
}

function suggestStockReading(row: Extract<Reading, {screen: 'items'}>, templates: TemplatePack) {
  const original = row.numberOptions ?? [];
  if (!suggestStockCount(row, original, templates) || row.count !== null || !row.enlargedNumberOptions?.length) return;
  const {countCandidate, glyphs} = row;
  suggestStockCount(row, row.enlargedNumberOptions, templates);
  if (countCandidate !== undefined && countCandidate !== row.countCandidate) {
    row.count = null;
    row.countCandidate = countCandidate;
    row.glyphs = glyphs;
  }
  if (row.countCandidate === undefined) {
    const shared = sharedStockCandidate(original, row.enlargedNumberOptions, templates);
    if (shared) {
      row.countCandidate = shared.value;
      row.glyphs = shared.glyphs;
    }
  }
}

export async function inspectScreenshot(file: File, sha: string, pack: Learning, requested?: Screen,
  showLevelPreview = false, {recheckSkillDigits = false, recoverSkillDigits = false} = {}): Promise<Capture> {
  if (file.size > 40 * 1024 * 1024)
    throw new Error('画像の容量が40 MiBを超えています。');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 32000000)
      throw new Error('画像が3,200万画素を超えています。');
    const thumb = canvas(320, Math.max(1, Math.min(320, Math.round(320 * bitmap.height / bitmap.width))));
    thumb.drawImage(bitmap, 0, 0, thumb.canvas.width, thumb.canvas.height);
    const preview = thumb.canvas.toDataURL('image/jpeg', .8);
    const ctx = canvas(W, H);
    const width = bitmap.width * H / bitmap.height;
    // FGO aligns the lists in the center and changes the side margins with the aspect ratio.
    const detect = (frameWidth: number) => {
      const left = (W - frameWidth) / 2;
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(bitmap, left, 0, frameWidth, H);
      const layout = detectScreenLayout(ctx.getImageData(0, 0, W, H).data, requested);
      return {left, width: frameWidth, layout};
    };
    let frame = detect(Math.abs(width - W) < 8 ? W : width);
    if (!frame.layout?.cells.some(cell => cell.complete) && frame.width !== W)
      frame = detect(W);
    const {layout} = frame;
    const capture: Capture = {file, sha, preview, screen: layout?.screen ?? requested, rows: [], message: ''};
    if (!layout) {
      capture.message = '画面の種類を確認してください。';
      return capture;
    }
    const original = (rect: Rect): Rect => {
      const scaleX = bitmap.width / frame.width, scaleY = bitmap.height / H;
      return {x:(rect.x - frame.left) * scaleX, y:rect.y * scaleY, w:rect.w * scaleX, h:rect.h * scaleY};
    };
    const screen = layout.screen;
    for (const cell of layout.cells.filter(cell => cell.complete)) {
      const {row, column, card, regions} = cell;
      const entry = {
        key: `${sha}:${row}:${column}`, source: file.name, sha, row, column, bounds: card,
        preview: crop(ctx.canvas, card).toDataURL('image/png'), code: '', count: null, verified: false,
      };
      let reading: Reading;
      if (screen === 'items') {
        const icon = crop(ctx.canvas, regions.icon);
        reading = {...entry, screen, values: [], icon: localImageFeature(icon)};
        if (showLevelPreview) {
          reading.iconPreview = icon.toDataURL('image/jpeg', .8);
          reading.atlasIcon = materialIconFeatures(icon);
        }
        const name = original({...regions.name, y: regions.name.y + 1, h: regions.name.h - 7});
        reading.namePreview = itemNamePreview(bitmap, name);
        const digits = regions.countDigits;
        const extended = { ...digits, y: digits.y - 8, h: digits.h + 14 };
        const source = original(extended);
        const numberCanvas = crop(bitmap, source, Math.max(1, Math.round(source.w)), Math.max(1, Math.round(source.h)));
        const number = numberCanvas.getContext('2d')!.getImageData(0, 0, numberCanvas.width, numberCanvas.height);
        reading.numberPreview = numberCanvas.toDataURL('image/png');
        reading.numberOptions = numberGlyphAlternatives(number);
        if (source.h < 64) {
          const enlarged = crop(bitmap, source, Math.max(1, Math.round(source.w * 64 / source.h)), 64);
          reading.enlargedNumberOptions = numberGlyphAlternatives(enlarged.getContext('2d')!
            .getImageData(0, 0, enlarged.width, enlarged.height));
        }
        const fixed = crop(bitmap, original(digits), digits.w, digits.h).getContext('2d')!;
        try {
          reading.glyphs = extractCountGlyphs(fixed.getImageData(0, 0, digits.w, digits.h).data);
          reading.numberOptions.unshift(reading.glyphs);
        } catch { /* The adaptive crop still gets a chance to read the number. */ }
        reading.glyphs ??= reading.numberOptions[0];
        suggestReading(reading, pack);
        if (reading.count === null && reading.countCandidate === undefined) {
          // A different scale can rejoin a digit split by thresholding in the original crop.
          const retries = [48, 80, 96].map(height => {
            const scaled = crop(bitmap, source, Math.max(1, Math.round(source.w * height / source.h)), height);
            return numberGlyphAlternatives(scaled.getContext('2d')!.getImageData(0, 0, scaled.width, scaled.height));
          });
          const recovered = recoverStockCandidate([reading.numberOptions, reading.enlargedNumberOptions ?? [], ...retries]);
          if (recovered) {
            // Keep the recovered value provisional until the user confirms it.
            reading.recoveredCount = true;
            reading.countCandidate = recovered.value;
            reading.glyphs = recovered.glyphs;
          }
        }
      } else {
        const feature = (rect: Rect) => localImageFeature(crop(ctx.canvas, rect));
        const portrait: PortraitFeatures = {centered: feature(portraitRegion(card)), legacy: feature(regions.portrait)};
        portrait.exchange = exchangePortraitRegions(card).map(feature);
        portrait.classEmblem = feature({
          x: card.x + Math.round(card.w * .055), y: card.y + Math.round(card.h * .04),
          w: Math.round(card.w * .18), h: Math.round(card.h * .18),
        });
        const classCore = original({x:card.x + card.w * .055, y:card.y + card.h * .055, w:card.w * .18, h:card.h * .17});
        portrait.classIcon = localImageFeature(crop(bitmap, classCore, 32, 32));
        // Portraits are framed differently in standalone icons and cards with a level banner.
        const iconCrops = [
          [.13, .16, .74, .28], [.13, .23, .74, .28], [.13, .30, .74, .28],
          [.08, .22, .66, .22], [.14, .27, .66, .16], [.14, .22, .74, .22],
        ];
        portrait.iconRegions = [portrait.centered, ...iconCrops.map(([left, top, width, height]) => feature({
          x: card.x + Math.round(card.w * left), y: card.y + Math.round(card.h * top),
          w: Math.round(card.w * width), h: Math.round(card.h * height),
        }))];
        portrait.alignedRegions = alignedPortraitRegions(card, screen === 'normal').map(feature);
        const {w, h} = CONFIG[screen];
        const cardContext = crop(ctx.canvas, card, w, h).getContext('2d')!;
        const pixels = cardContext.getImageData(0, 0, w, h).data;
        reading = {...entry, screen, portrait, values: Array(slotCount[skillMode(screen)]).fill(null),
          outline: outlinedPixels(pixels, w, h)};
        if (showLevelPreview) {
          const levels = screen === 'normal' ? regions.skills : {...regions.skills, x: card.x + 5, w: card.w - 10};
          reading.portraitPreview = crop(ctx.canvas, {...card, h: Math.round(card.h * .63)}).toDataURL('image/jpeg', .8);
          reading.levelPreview = crop(ctx.canvas, levels).toDataURL('image/png');
        }
        const digitMode = recheckSkillDigits ? 'verification' : recoverSkillDigits ? 'calculator' : undefined;
        suggestReading(reading, pack, false, (x, y) => {
          const source = original({x: card.x + (x - 6) * card.w / w,
            y: card.y + (y - 7) * card.h / h, w: 11 * card.w / w, h: 13 * card.h / h});
          const glyph = crop(bitmap, source, 33, 39).getContext('2d')!;
          return glyph.getImageData(0, 0, 33, 39);
        }, digitMode, digitMode && screen === 'normal' ? () => outlinedPixels(pixels, w, h, true) : undefined);
      }
      capture.rows.push(reading);
    }
    capture.message = capture.rows.length ? `${capture.rows.length}件の候補` : 'カードを検出できませんでした。画像を見ながら手入力できます。';
    return capture;
  } finally {
    bitmap.close();
  }
}
export function learnRow(row: Reading, pack: Learning) {
  const variant = `${row.sha}:${row.row}:${row.column}`;
  const add = (refs: Reference[], feature: Feature) => addLocalReference(refs.filter(ref => ref.variant !== variant).slice(-3999), row.code, feature, row.sha, row.row, row.column);
  if (row.screen !== 'items') {
    if (row.portrait && isId(row.code)) {
      const recent = pack.servants.filter(ref => ref.variant !== variant);
      if (recent.length + pack.legacyServants.length >= MAX_REFS) {
        if (recent.length) recent.shift();
        else pack.legacyServants = pack.legacyServants.slice(1);
      }
      pack.servants = addLocalReference(recent, row.code, row.portrait.centered, row.sha, row.row, row.column);
    }
    if (!row.outline || row.values.some(value => value === null))
      return;
    const mode = skillMode(row.screen);
    pack[mode] = addOutlineExamples(pack[mode], trainOutlinedRow(row.outline, row.outlineScreen ?? row.screen, row.values as SkillLevel[]));
    return;
  }
  if (row.icon && isId(row.code))
    pack.items = add(pack.items, row.icon);
  if (row.count !== null) {
    const display = row.count.toLocaleString('en-US');
    for (const glyphs of [row.glyphs, ...(row.numberOptions ?? [])]) {
      if (glyphs?.length !== display.length) continue;
      try {
        const additions = trainCount(glyphs, display, row.sha);
        pack.counts = mergeTemplates(pack.counts, additions, true);
        break;
      } catch { /* Try a different crop when the glyph count or comma positions do not match. */ }
    }
  }
}
