import type { Rect } from './recognition-core.js';

export type SkillLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
export const LEVELS: readonly SkillLevel[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const ALGORITHMS = { normal: 'normal-skill-label-mask-v1', append: 'append-skill-label-mask-v1' } as const;
type Mode = keyof typeof ALGORITHMS;
const MASK_WIDTH = 16;
const MASK_HEIGHT = 16;
type Mask = { width: number; height: number; pixels: number[] };
export type Example = Mask & { level: SkillLevel };
export type SkillTemplates = { algorithm: (typeof ALGORITHMS)[Mode]; templates: Example[] };
export const emptySkillTemplates = (mode: Mode = 'normal'): SkillTemplates => ({ algorithm: ALGORITHMS[mode], templates: [] });

export function normalSkillSlots(region: Rect): Rect[] {
  return skillSlots(region, 3);
}

export function skillSlots(region: Rect, slots: 3 | 5): Rect[] {
  const boundaries = Array.from({ length: slots + 1 }, (_, i) => region.x + Math.round(i * region.w / slots));
  return boundaries.slice(0, slots).map((x, i) => ({ x, y: region.y, w: boundaries[i + 1] - x, h: region.h }));
}

export function extractSkillMask(rgba: Uint8ClampedArray, width: number, height: number): Mask | null {
  if (rgba.length !== width * height * 4 || width < 3 || height < 3) return null;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const rgb = rgba.subarray(i * 4, i * 4 + 3);
    const low = Math.min(...rgb);
    mask[i] = rgba[i * 4 + 3] >= 200 && low >= 160 && Math.max(...rgb) - low <= 60 ? 1 : 0;
  }

  // Reject foreground at the crop margin and discard isolated points inside it.
  let left = width, right = -1, top = height, bottom = -1;
  const cleaned = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) continue;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return null;
      const adjacent = mask[i - 1] || mask[i + 1] || mask[i - width] || mask[i + width] ||
        mask[i - width - 1] || mask[i - width + 1] || mask[i + width - 1] || mask[i + width + 1];
      if (!adjacent) continue;
      cleaned[i] = 1;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  const w = right - left + 1, h = bottom - top + 1;
  if (w < 2 || h < 2) return null;
  const pixels = Array.from({ length: MASK_WIDTH * MASK_HEIGHT }, (_, i) => {
    const x = left + Math.floor((i % MASK_WIDTH + 0.5) * w / MASK_WIDTH);
    const y = top + Math.floor((Math.floor(i / MASK_WIDTH) + 0.5) * h / MASK_HEIGHT);
    return cleaned[y * width + x];
  });
  return { width: w, height: h, pixels };
}

function validShape(level: SkillLevel, width: number, height: number) {
  return level === 0
    ? height <= 5 && width >= 2 * height
    : height >= 6 && height <= 22 && width <= 25;
}

export function validateSkillTemplates(input: unknown, mode: Mode = 'normal'): SkillTemplates {
  const pack = input as SkillTemplates;
  if (!pack || pack.algorithm !== ALGORITHMS[mode] || !Array.isArray(pack.templates) || pack.templates.length > 512) {
    throw new Error('選択した画面のスキルテンプレートの形式・件数を確認してください');
  }
  const templates = pack.templates.map((t) => {
    if (!t || !Number.isInteger(t.level) || t.level < 0 || t.level > 10 ||
        !Number.isInteger(t.width) || t.width < 2 || t.width > 26 ||
        !Number.isInteger(t.height) || t.height < 2 || !validShape(t.level, t.width, t.height) ||
        !Array.isArray(t.pixels) || t.pixels.length !== MASK_WIDTH * MASK_HEIGHT ||
        !t.pixels.every((pixel) => pixel === 0 || pixel === 1) || !t.pixels.includes(1)) {
      throw new Error('表示とラベルが合わないか、切り出しの形が未対応です');
    }
    return { level: t.level, width: t.width, height: t.height, pixels: [...t.pixels] };
  });
  return { algorithm: pack.algorithm, templates };
}

export function addSkillTemplates(pack: SkillTemplates, examples: Example[]): SkillTemplates {
  const unique = new Map<string, Example>();
  for (const example of [...pack.templates, ...examples]) {
    unique.set(JSON.stringify([example.level, example.width, example.height, example.pixels]), example);
  }
  return validateSkillTemplates({ algorithm: pack.algorithm, templates: [...unique.values()] },
    pack.algorithm === ALGORITHMS.append ? 'append' : 'normal');
}

export function missingSkillLevels(pack: SkillTemplates): SkillLevel[] {
  return LEVELS.filter((level) => !pack.templates.some((example) => example.level === level));
}

function distance(a: Mask, b: Mask) {
  let different = 0;
  for (const [i, pixel] of a.pixels.entries()) different += Number(pixel !== b.pixels[i]);
  return different / a.pixels.length +
    0.15 * Math.abs(a.width - b.width) / Math.max(a.width, b.width) +
    0.15 * Math.abs(a.height - b.height) / Math.max(a.height, b.height);
}

export function suggestSkillLevel(mask: Mask | null, pack: SkillTemplates): SkillLevel | null {
  if (!mask || missingSkillLevels(pack).length) return null;
  const scores = new Map<SkillLevel, number>();
  for (const example of pack.templates) {
    if (!validShape(example.level, mask.width, mask.height)) continue;
    scores.set(example.level, Math.min(scores.get(example.level) ?? Infinity, distance(mask, example)));
  }
  const [best, second] = [...scores].sort((a, b) => a[1] - b[1]);
  if (!best || best[1] > 0.14 || (second && second[1] - best[1] < 0.04)) return null;
  return best[0];
}
