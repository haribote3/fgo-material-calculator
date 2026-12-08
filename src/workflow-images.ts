import { detectLayout, H, W, type Layout, type Screen } from './layout-core.js';
import { addLocalReference, localImageFeature } from './local-references.js';
import { featureDistances, MAX_REFS, validateLibrary, type Feature, type Rect, type Reference } from './recognition-core.js';
import { emptyServantReferences, exchangePortraitRegions, portraitRegion, suggestServant, validateServantReferences, type PortraitFeatures } from './servant-references.js';
import { addOutlineExamples, emptyOutlinePack, outlinedPixels, suggestOutlinedRow, trainOutlinedRow, validateOutlinePack, type Outline, type OutlinePack } from './outlined-numbers.js';
import { emptyTemplates, extractCountGlyphs, mergeTemplates, recognizeCount, templateCoverage, trainCount, validateTemplates, type Glyph, type TemplatePack } from './count-core.js';
import { slotCount, type SkillMode } from './workflow-data.js';
import type { SkillLevel } from './skill-core.js';
type SkillScreen = Exclude<Screen, 'items'>;
export type Reading = {
  key: string;
  source: string;
  sha: string;
  row: number;
  column: number;
  preview: string;
  code: string;
  values: (SkillLevel | null)[];
  count: number | null;
  verified: boolean;
} & ({
  screen: 'items';
  icon?: Feature;
  glyphs?: Glyph[];
} | {
  screen: SkillScreen;
  portrait?: PortraitFeatures;
  candidateIds?: string[];
  outline?: Outline;
  outlineScreen?: SkillScreen;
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
export function savedServantReferences(pack: Learning) {
  return { ...emptyServantReferences(), centered: pack.servants, legacy: pack.legacyServants };
}
export function loadLearning(value: unknown) {
  if (!value || typeof value !== 'object')
    return emptyLearning();
  const pack = value as Learning;
  try {
    const {centered, legacy} = validateServantReferences({...emptyServantReferences(), centered: pack.servants, legacy: pack.legacyServants ?? []});
    return { servants: centered, legacyServants: legacy, items: validateLibrary(pack.items), normal: validateOutlinePack(pack.normal, 'normal'), append: validateOutlinePack(pack.append, 'append'), counts: validateTemplates(pack.counts) };
  }
  catch {
    return emptyLearning();
  }
}
const skillMode = (screen: SkillScreen): SkillMode => screen === 'normal' ? 'normal' : 'append';
const canvas = (w: number, h: number) => {
  const view = document.createElement('canvas');
  view.width = w;
  view.height = h;
  return view.getContext('2d', { willReadFrequently: true })!;
};
const crop = (source: HTMLCanvasElement, rect: Rect) => {
  const context = canvas(rect.w, rect.h);
  context.drawImage(source, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
  return context.canvas;
};
function layoutScore(layout: Layout) {
  const complete = layout.cells.filter(cell => cell.complete);
  if (!complete.length)
    return 0;
  const rows = layout.rows.filter(row => row.complete);
  const columns = layout.screen === 'normal' ? 7 : layout.screen === 'items' ? 2 : 8;
  return 2 * rows.length + 2 * complete.length / columns - layout.warnings.filter(warning => warning.startsWith('Unexpected')).length;
}
function itemMatch(query: Feature, references: Reference[]) {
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
function genericCountTemplates() {
  if (countFontExamples)
    return countFontExamples;
  const ctx = canvas(229, 30);
  ctx.font = 'bold 25px Arial, sans-serif';
  const templates = [];
  for (const label of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '1,234']) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 229, 30);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, 12, 22);
    try {
      templates.push(...trainCount(extractCountGlyphs(ctx.getImageData(0, 0, 229, 30).data), label, '0'.repeat(64)));
    }
    catch { /* The host font can lack a usable glyph. */ }
  }
  countFontExamples = mergeTemplates(emptyTemplates(), templates);
  return countFontExamples;
}
let skillFontExamples: OutlinePack['examples'] | undefined;
function genericSkillTemplates() {
  if (skillFontExamples)
    return skillFontExamples;
  const examples: OutlinePack['examples'] = [];
  for (const family of ['Arial', 'sans-serif'])
    for (const level of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as SkillLevel[]) {
      const w = level === 10 ? 20 : 11;
      const ctx = canvas(w, 13);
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
export function suggestServantIdentity(row: Reading, pack: Learning) {
  if (row.verified || row.screen === 'items' || !row.portrait) return;
  const {id, candidates} = suggestServant(row.portrait, savedServantReferences(pack));
  row.code = id;
  row.candidateIds = candidates;
}

export function suggestReading(row: Reading, pack: Learning) {
  if (row.verified)
    return;
  if (row.screen === 'items' && row.icon) {
    row.code ||= itemMatch(row.icon, pack.items);
    if (!row.glyphs?.length)
      return;
    const fallback = genericCountTemplates();
    const missing = templateCoverage(pack.counts);
    const templates = missing.length ? mergeTemplates(pack.counts, fallback.templates.filter(t => missing.includes(t.char))) : pack.counts;
    if (templateCoverage(templates).length)
      return;
    const result = recognizeCount(row.glyphs, templates);
    if (!result.warnings.length)
      row.count = result.candidate;
  }
  else if (row.screen !== 'items' && row.portrait) {
    suggestServantIdentity(row, pack);
    if (!row.outline)
      return;
    const mode = skillMode(row.screen);
    const learned = pack[mode].examples;
    const outline = row.outline;
    const read = (screen: SkillScreen) => {
      const values = suggestOutlinedRow(outline, screen, learned);
      if (values.every(value => value !== null)) return values;
      const fallback = suggestOutlinedRow(outline, screen, genericSkillTemplates());
      return values.map((value, i) => value ?? fallback[i] ?? null);
    };
    const primary = read(row.screen);
    const alternate = row.screen === 'append' ? read('exchange') : [];
    const preferExchange = alternate.filter(value => value !== null).length > primary.filter(value => value !== null).length;
    row.outlineScreen = preferExchange ? 'exchange' : row.screen;
    row.values = row.values.map((value, i) => {
      const candidate = value ?? (preferExchange ? alternate[i] : primary[i]) ?? null;
      return candidate === 0 ? 1 : candidate;
    });
  }
}
export async function inspectScreenshot(file: File, sha: string, pack: Learning, requested?: Screen): Promise<Capture> {
  if (file.size > 40 * 1024 * 1024)
    throw new Error('画像の容量が40 MiBを超えています。');
  const bitmap = await createImageBitmap(file);
  const ctx = canvas(W, H), thumb = canvas(320, Math.max(1, Math.min(320, Math.round(320 * bitmap.height / bitmap.width))));
  try {
    if (bitmap.width * bitmap.height > 32000000)
      throw new Error('画像が3,200万画素を超えています。');
    thumb.drawImage(bitmap, 0, 0, thumb.canvas.width, thumb.canvas.height);
    ctx.drawImage(bitmap, 0, 0, W, H);
  }
  finally {
    bitmap.close();
  }
  const preview = thumb.canvas.toDataURL('image/jpeg', .8);
  const data = ctx.getImageData(0, 0, W, H).data;
  const sorted = (['normal', 'append', 'items'] as Screen[]).map(screen => detectLayout(data, screen)).sort((a, b) => layoutScore(b) - layoutScore(a));
  const strongest = sorted[0];
  const layout = requested ? sorted.find(item => item.screen === requested) ?? detectLayout(data, requested)
    : layoutScore(strongest) > 0 && layoutScore(strongest) - layoutScore(sorted[1]) >= .9 ? strongest : undefined;
  const capture: Capture = { file, sha, preview, screen: layout?.screen ?? requested, rows: [], message: '' };
  if (!layout) {
    capture.message = '画面の種類を確認してください。';
    return capture;
  }
  const screen = layout.screen;
  for (const cell of layout.cells.filter(cell => cell.complete)) {
    const { row, column, card, regions } = cell;
    const entry = { key: `${sha}:${row}:${column}`, source: file.name, sha, row, column,
      preview: crop(ctx.canvas, card).toDataURL('image/png'), code: '', count: null, verified: false };
    let reading: Reading;
    if (screen === 'items') {
      reading = { ...entry, screen, values: [], icon: localImageFeature(crop(ctx.canvas, regions.icon)) };
      const digits = regions.countDigits;
      try {
        reading.glyphs = extractCountGlyphs(ctx.getImageData(digits.x, digits.y, digits.w, digits.h).data);
      }
      catch { /* The editing dialog preserves the source crop for manual entry. */ }
    }
    else {
      const feature = (rect: Rect) => localImageFeature(crop(ctx.canvas, rect));
      const portrait: PortraitFeatures = { centered: feature(portraitRegion(card)), legacy: feature(regions.portrait) };
      // The same small position adjustments help with scaling on either list.
      portrait.exchange = exchangePortraitRegions(card).map(feature);
      reading = { ...entry, screen, portrait, values: Array(slotCount[skillMode(screen)]).fill(null),
        outline: outlinedPixels(ctx.getImageData(card.x, card.y, card.w, card.h).data, card.w, card.h) };
    }
    suggestReading(reading, pack);
    capture.rows.push(reading);
  }
  capture.message = capture.rows.length ? `${capture.rows.length}件の候補` : 'カードを検出できませんでした。画像を見ながら手入力できます。';
  return capture;
}
export function learnRow(row: Reading, pack: Learning) {
  const variant = `${row.sha}:${row.row}:${row.column}`;
  const add = (refs: Reference[], feature: Feature) => addLocalReference(refs.filter(ref => ref.variant !== variant).slice(-3999), row.code, feature, row.sha, row.row, row.column);
  if (row.screen !== 'items') {
    if (row.portrait) {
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
  if (row.icon)
    pack.items = add(pack.items, row.icon);
  if (row.glyphs?.length && row.count !== null) {
    const display = row.glyphs.some(glyph => glyph.height < 12) ? row.count.toLocaleString('en-US') : String(row.count);
    try {
      const recent = { ...pack.counts, templates: pack.counts.templates.slice(-2000) };
      pack.counts = mergeTemplates(recent, trainCount(row.glyphs, display, row.sha));
    }
    catch { /* A digit cut that does not match the entered value cannot train a template. */ }
  }
}
