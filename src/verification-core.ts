import { H, W } from './layout-core.js';
import { isId, validateRect, type Rect } from './recognition-core.js';
import type { SkillLevel } from './skill-core.js';

type SkillScreen = 'normal' | 'append' | 'exchange';
export type VerificationScreen = SkillScreen | 'items';
export type ReferenceSplit = 'tuning' | 'holdout';
type SkillValues = { bounds: Rect; servant: string | null; levels: (SkillLevel | null)[] };
type MaterialValues = { bounds: Rect; item: string | null; count: number | null };
type Values = SkillValues | MaterialValues;
type Predicted = Values & { candidates: string[] };
type Verified = Values & { falseDetection: boolean };

export type RecognitionReport = {
  kind: 'fgo-skill-predictions';
  schemaVersion: 1;
  images: { sha: string; screen: VerificationScreen | null; forced: boolean; cards: Predicted[] }[];
};
export type AnswerSheet = {
  kind: 'fgo-skill-truth';
  schemaVersion: 1;
  images: { sha: string; screen: VerificationScreen; split: ReferenceSplit; missed: number; cards: Verified[] }[];
};

type View = Record<string, unknown>;
const asObject = (value: unknown): View => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('JSONの形式が正しくありません。');
  return value as View;
};
const list = (value: unknown, limit: number): unknown[] => {
  if (!Array.isArray(value) || value.length > limit) throw new Error('JSONの配列が正しくありません。');
  return value;
};

export function isVerificationScreen(value: unknown): value is VerificationScreen {
  return value === 'normal' || value === 'append' || value === 'exchange' || value === 'items';
}

export const verificationSlots = (screen: SkillScreen) => screen === 'normal' ? 3 : 5;
export function regionKey({x, y, w, h}: Rect) { return `${x},${y},${w},${h}`; }

function readValues(value: View, screen: VerificationScreen): Values {
  const rect = asObject(value.bounds);
  if (typeof rect.x !== 'number' || typeof rect.y !== 'number' || typeof rect.w !== 'number' || typeof rect.h !== 'number')
    throw new Error('カードの位置が正しくありません。');
  const bounds = validateRect({x: rect.x, y: rect.y, w: rect.w, h: rect.h}, W, H);
  if (screen === 'items') {
    const {item, count} = value;
    if (item !== null && !isId(item)) throw new Error('素材IDが正しくありません。');
    if (count !== null && (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0))
      throw new Error('所持数は0以上の整数で入力してください。');
    return {bounds, item, count};
  }
  const servant = value.servant;
  if (servant !== null && !isId(servant)) throw new Error('図鑑番号が正しくありません。');
  const levels = list(value.levels, verificationSlots(screen)).map(level => {
    if (level === null) return null;
    if (typeof level !== 'number' || !Number.isInteger(level) || level < 0 || level > 10)
      throw new Error('レベルは未開放またはLv.1〜10で入力してください。');
    return level as SkillLevel;
  });
  if (levels.length !== verificationSlots(screen)) throw new Error('スキル枠の数が画面と一致しません。');
  return {bounds, servant, levels};
}

function readImages(value: unknown, kind: string) {
  const input = asObject(value);
  if (input.kind !== kind || input.schemaVersion !== 1) throw new Error('この検証画面のJSONを選んでください。');
  const seen = new Set<string>();
  return list(input.images, 100).map(value => {
    const image = asObject(value);
    const sha = image.sha;
    if (typeof sha !== 'string' || !/^[a-f0-9]{64}$/.test(sha) || seen.has(sha))
      throw new Error('スクショの識別情報が正しくないか、重複しています。');
    seen.add(sha);
    return { image, sha };
  });
}

function uniqueBounds(cards: Values[]) {
  if (cards.length !== new Set(cards.map(card => regionKey(card.bounds))).size)
    throw new Error('同じ位置のカードが重複しています。');
}

export function parseAnswerSheet(value: unknown): AnswerSheet {
  const kind = 'fgo-skill-truth';
  const images = readImages(value, kind).map(({image, sha}): AnswerSheet['images'][number] => {
    const {screen, split, missed} = image;
    if (!isVerificationScreen(screen) || (split !== 'tuning' && split !== 'holdout') ||
        typeof missed !== 'number' || !Number.isSafeInteger(missed) || missed < 0 || missed > 100)
      throw new Error('正解データの画面種別・評価区分・未検出数を確認してください。');
    const cards = list(image.cards, 100).map(raw => {
      const card = asObject(raw);
      if (typeof card.falseDetection !== 'boolean') throw new Error('カードの判定が正しくありません。');
      return {...readValues(card, screen), falseDetection: card.falseDetection};
    });
    uniqueBounds(cards);
    return {sha, screen, split, missed, cards};
  });
  return {kind, schemaVersion: 1, images};
}

export function parseRecognitionReport(value: unknown): RecognitionReport {
  const kind = 'fgo-skill-predictions';
  const images = readImages(value, kind).map(({image, sha}): RecognitionReport['images'][number] => {
    const {screen, forced} = image;
    if ((screen !== null && !isVerificationScreen(screen)) || typeof forced !== 'boolean')
      throw new Error('認識結果の画面種別が正しくありません。');
    const rows = list(image.cards, 100);
    if (screen === null && rows.length) throw new Error('画面不明の画像にカードがあります。');
    const cards = rows.map(raw => {
      const card = asObject(raw);
      const candidates = list(card.candidates, 3).map(id => {
        if (!isId(id)) throw new Error('候補の識別番号が正しくありません。');
        return id;
      });
      return {...readValues(card, screen!), candidates};
    });
    uniqueBounds(cards);
    return {sha, screen, forced, cards};
  });
  return {kind, schemaVersion: 1, images};
}

function overlaps(left: Rect, right: Rect) {
  const intersection = Math.max(0, Math.min(left.x + left.w, right.x + right.w) - Math.max(left.x, right.x)) *
    Math.max(0, Math.min(left.y + left.h, right.y + right.h) - Math.max(left.y, right.y));
  return intersection / (left.w * left.h + right.w * right.h - intersection) >= .8;
}

export function alignCards<A extends {bounds: Rect}, B extends {bounds: Rect}>(left: A[], right: B[]) {
  const pairs = new Map<A, B>();
  for (const card of left) {
    const matches = right.filter(row => overlaps(card.bounds, row.bounds));
    if (matches.length === 1 && left.filter(row => overlaps(matches[0].bounds, row.bounds)).length === 1)
      pairs.set(card, matches[0]);
  }
  return pairs;
}

const score = () => ({correct: 0, wrong: 0, blank: 0, unlabeled: 0});
const counts = () => ({
  images: 0, comparedImages: 0, missingImages: 0, unknownScreen: 0, wrongScreen: 0, forced: 0,
  missed: 0, unmatchedTruth: 0, unmatchedPredictions: 0, falseDetections: 0,
  servant: score(), servantAssigned: score(), top3Correct: 0, levels: score(),
  material: score(), materialTop3Correct: 0, quantities: score(),
});

export function compareSkillScreens(report: RecognitionReport, truth: AnswerSheet) {
  const observations = new Map(report.images.map(image => [image.sha, image]));
  const result = { tuning: counts(), holdout: counts() };
  const compare = <T,>(s: ReturnType<typeof score>, expected: T | null, observed: T | null) => {
    if (expected === null) s.unlabeled++;
    else if (observed === null) s.blank++;
    else if (expected === observed) s.correct++;
    else s.wrong++;
  };
  for (const expected of truth.images) {
    const stats = result[expected.split];
    const actual = observations.get(expected.sha);
    stats.images++;
    if (!actual) {
      stats.missingImages++;
      continue;
    }
    observations.delete(expected.sha);
    if (actual.forced) stats.forced++;
    if (!actual.screen) {
      stats.unknownScreen++;
      continue;
    }
    if (actual.screen !== expected.screen) {
      stats.wrongScreen++;
      continue;
    }
    stats.comparedImages++;
    stats.missed += expected.missed;
    const pairs = alignCards(expected.cards, actual.cards);
    for (const card of expected.cards) {
      const match = pairs.get(card);
      if (card.falseDetection) {
        if (match) stats.falseDetections++;
        continue;
      }
      if (!match) stats.unmatchedTruth++;
      if ('item' in card) {
        const itemMatch = match && 'item' in match ? match : undefined;
        const best = itemMatch?.candidates[0] ?? itemMatch?.item ?? null;
        compare(stats.material, card.item, best);
        compare(stats.quantities, card.count, itemMatch?.count ?? null);
        if (card.item !== null && (itemMatch?.candidates.includes(card.item) || card.item === best))
          stats.materialTop3Correct++;
      } else {
        const servantMatch = match && 'servant' in match ? match : undefined;
        const best = servantMatch?.candidates[0] ?? servantMatch?.servant ?? null;
        compare(stats.servant, card.servant, best);
        compare(stats.servantAssigned, card.servant, servantMatch?.servant ?? null);
        if (card.servant !== null && (servantMatch?.candidates.includes(card.servant) || card.servant === best))
          stats.top3Correct++;
        for (const [i, level] of card.levels.entries()) compare(stats.levels, level, servantMatch?.levels[i] ?? null);
      }
    }
    stats.unmatchedPredictions += actual.cards.length - pairs.size;
  }
  return { schemaVersion: 1, kind: 'fgo-skill-verification', splits: result, unlabeledImages: observations.size };
}
