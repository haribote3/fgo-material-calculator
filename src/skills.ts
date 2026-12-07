import { W, H, detectLayout, supportedAspect } from './layout-core.js';
import { isId, type Rect } from './recognition-core.js';
import { downloadJson, imageDigest, localImageFeature } from './local-references.js';
import { atlasPortraitRegion, emptyServantReferences, exchangePortraitRegions, portraitRegion, rankServantReferences, registerServantReference, validateServantReferences,
  type PortraitFeatures, type ServantCandidate } from './servant-references.js';
import { suggestOverlap, type Capture, type Mode } from './overlap.js';
import { validateCatalog, type Catalog } from './material-core.js';
import { readSavedPlannerCatalog } from './planner-storage.js';
import { compileSkillBatch, recordCoin } from './skill-import.js';
import {addOutlineExamples, emptyOutlinePack, outlinedPixels, suggestOutlinedRow, trainOutlinedRow, validateOutlinePack, type Outline, addOutlinedCoins, emptyOutlineCoins, suggestOutlinedCoins, trainOutlinedCoins, validateOutlineCoins} from './outlined-numbers.js';
import { DIGIT_W, DIGIT_H, emptyTemplates, extractCountGlyphs, mergeTemplates, parseCount,
  recognizeCount, templateCoverage, trainCount, validateTemplates, type Glyph } from './count-core.js';
import {
  LEVELS, addSkillTemplates, emptySkillTemplates, extractSkillMask, missingSkillLevels,
  skillSlots, suggestSkillLevel, validateSkillTemplates, type SkillLevel,
} from './skill-core.js';

type Slot = {
  crop: HTMLCanvasElement | null; mask: ReturnType<typeof extractSkillMask>;
  candidate: SkillLevel | null; value: SkillLevel | null; confirmed: boolean;
};
type Coins = {
  raw: HTMLCanvasElement; crop: HTMLCanvasElement; glyphs: Glyph[] | null;
  trim: number; text: string; candidate: string | null; confirmed: boolean; outline: Outline | null;
};
type Card = {
  row: number; column: number; preview: HTMLCanvasElement; slots: Slot[]; coins: Coins | null;
  outline: Outline | null; strip: HTMLCanvasElement | null;
  feature: PortraitFeatures; kindId: string; kindConfirmed: boolean; candidates: ServantCandidate[] | null;
};
type ImageReview = { name: string; sha: string; cards: Card[]; partial: { row: number; column: number }[] };

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const say = (id: string, message: string) => { el(id).textContent = message; };
const label = (level: SkillLevel | null) => level === null ? '不明' : level === 0 ? '未解放（−）' : `Lv.${level}`;
const packs = { normal: emptySkillTemplates(), append: emptySkillTemplates('append') };
const outlinePacks = { normal: emptyOutlinePack('normal'), append: emptyOutlinePack('append') };
let format: 'slash' | 'boxes' = 'slash';
let outlinedCoins = emptyOutlineCoins();
let mode: Mode = 'normal', coinPack = emptyTemplates(), references = emptyServantReferences();
let exchange = false;
const referenceCount = () => references.centered.length + references.legacy.length;
let servantNames = new Map<string, string>();
let images: ImageReview[] = [], active = 0, busy = false;
const slotCount = () => mode === 'normal' ? 3 : 5;
const rowLayout = () => exchange ? 'exchange' as const : mode;
const currentCards = () => images[active]?.cards ?? [];
const skillModeHelp = el('skillModeHelp').textContent;
const selectedFormat = () => !exchange && el<HTMLSelectElement>('skillFormat').value === 'boxes' ? 'boxes' : 'slash';

function refreshControls() {
  const templates = packs[mode];
  const missing = missingSkillLevels(templates);
  const lock = templates.templates.some((example) => example.level === 0) ? '未解放の例あり' : '未解放の例なし';
  const examples = outlinePacks[mode].examples;
  const outlinedLevels = [...new Set(examples.map((item) => item.level))].sort((a, b) => a - b);
  say('skillTemplateStatus', format === 'slash'
    ? `${examples.length}件 ／ 登録済み ${outlinedLevels.map(label).join('、') || 'なし'}`
    : `${templates.templates.length}件 ／ ${missing.length ? '不足レベル ' + missing.join('、') : 'Lv.1～10 あり'} ／ ${lock}`);
  const cards = images.flatMap((image) => image.cards);
  const slots = cards.flatMap((card) => card.slots);
  const verified = slots.filter((slot) => slot.confirmed && slot.value !== null);
  el<HTMLButtonElement>('trainSkills').disabled = format === 'slash'
    ? !cards.some((card) => card.outline && card.slots.every((slot) => slot.confirmed && slot.value !== null))
    : !verified.some((slot) => slot.mask !== null);
  el<HTMLButtonElement>('exportSkills').hidden = mode !== 'normal' || images.length > 1;
  el<HTMLButtonElement>('exportSkills').disabled = !verified.length;
  el<HTMLButtonElement>('exportSkillBatch').disabled = !verified.length && !cards.some((card) => card.coins?.confirmed);
  el<HTMLButtonElement>('suggestOverlaps').disabled = images.length < 2;
  el<HTMLButtonElement>('skillMoveEarlier').disabled = active < 1;
  el<HTMLButtonElement>('skillMoveLater').disabled = active >= images.length - 1;
  el<HTMLButtonElement>('suggestSkills').disabled = !cards.length || (format === 'slash' ? outlinedLevels.length < 2 : !!missing.length);
  el<HTMLButtonElement>('saveSkillTemplates').disabled = format === 'slash' ? !examples.length : !templates.templates.length;
  el<HTMLButtonElement>('suggestServants').disabled = !cards.length || !referenceCount();
  el<HTMLButtonElement>('saveServantRefs').disabled = !referenceCount();
  el<HTMLButtonElement>('trainCoins').disabled = !cards.some((card) =>
    card.coins?.confirmed && (format === 'slash' ? card.coins.outline : card.coins.glyphs));
  el<HTMLButtonElement>('saveCoins').disabled = format === 'slash' ? !outlinedCoins.examples.length : !coinPack.templates.length;
  el<HTMLButtonElement>('suggestCoins').disabled = !cards.length || (format === 'slash'
    ? [...'0123456789'].some((digit) => !outlinedCoins.examples.some((example) => example.char === digit))
    : !!templateCoverage(coinPack).length);
}

function invalidateOverlap() {
  el('overlapDecisions').replaceChildren();
  say('skillExportStatus', '');
  refreshControls();
}

function cropCanvas(source: HTMLCanvasElement, rect: Rect, zoom = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = rect.w * zoom;
  canvas.height = rect.h * zoom;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function recropCoin(coin: Coins) {
  const { raw, crop, trim } = coin;
  crop.width = DIGIT_W;
  crop.height = DIGIT_H;
  const ctx = crop.getContext('2d')!;
  const width = raw.width - trim;
  ctx.drawImage(raw, trim, 0, width, raw.height, 4, 2, Math.round(width * 1.2), 26);
  try {
    coin.glyphs = extractCountGlyphs(ctx.getImageData(0, 0, DIGIT_W, DIGIT_H).data);
  } catch {
    coin.glyphs = null;
  }
}

function renderSlot(slot: Slot, index: number) {
  const root = document.createElement('div');
  const heading = document.createElement('strong');
  heading.textContent = `枠 ${index + 1}`;
  const candidate = document.createElement('p');
  candidate.className = 'skill-candidate';
  candidate.textContent = `候補 ${label(slot.candidate)}`;
  const fieldLabel = document.createElement('label');
  fieldLabel.textContent = '表示の確認値';
  const field = document.createElement('select');
  field.className = 'skill-value';
  field.replaceChildren(...[null, 0 as const, ...LEVELS].map((value) =>
    new Option(label(value), value === null ? '' : String(value))));
  field.value = slot.value === null ? '' : String(slot.value);
  fieldLabel.append(field);
  const confirmation = makeCheck('skill-confirm', slot.confirmed, (checked) => {
    slot.confirmed = checked;
    invalidateOverlap();
  });
  confirmation.input.disabled = slot.value === null;

  function choose(value: SkillLevel | null) {
    slot.value = value;
    slot.confirmed = false;
    field.value = value === null ? '' : String(value);
    confirmation.input.checked = false;
    confirmation.input.disabled = value === null;
    invalidateOverlap();
  }

  field.addEventListener('change', () => choose(field.value === '' ? null : Number(field.value) as SkillLevel));
  root.append(heading);
  if (slot.crop) root.append(document.createElement('br'), slot.crop);
  root.append(candidate, fieldLabel);
  if (slot.candidate !== null) {
    const use = document.createElement('button');
    use.textContent = '候補を転記';
    use.addEventListener('click', () => choose(slot.candidate));
    root.append(use);
  }
  root.append(confirmation.label);
  return root;
}

function makeCheck(className: string, checked: boolean, change: (checked: boolean) => void) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.className = className;
  input.checked = checked;
  input.addEventListener('change', () => change(input.checked));
  label.append(input, ' 画像と照合済み');
  return { label, input };
}

function nameLabel(id: string) {
  const name = servantNames.get(id);
  return name ? `No.${id} ${name}` : `No.${id}`;
}

function applyNameCatalog(catalog: Catalog) {
  servantNames = new Map(catalog.servants.map((servant) => [servant.collectionNo, servant.name]));
  say('servantNameStatus', `素材マスタから ${servantNames.size}種類の名前を読み込みました。`);
  render();
}

function applyServantReferences(next: typeof references) {
  references = next;
  for (const image of images) for (const card of image.cards) card.candidates = null;
  say('servantRefStatus', `${referenceCount()}件の顔参照を登録済み`);
  render();
}

function renderIdentity(card: Card) {
  const root = document.createElement('div');
  const label = document.createElement('label');
  label.textContent = '確認した図鑑番号';
  const input = document.createElement('input');
  input.className = 'skill-kind';
  input.inputMode = 'numeric';
  input.value = card.kindId;
  const name = document.createElement('p');
  name.className = 'muted skill-kind-name';
  function showName() {
    const known = servantNames.get(card.kindId);
    name.textContent = known ? nameLabel(card.kindId) : '';
    name.hidden = !known;
  }
  showName();
  label.append(input);
  const check = makeCheck('skill-kind-confirm', card.kindConfirmed, (checked) => {
    card.kindConfirmed = checked;
    add.disabled = !checked;
    invalidateOverlap();
  });
  const add = document.createElement('button');
  add.textContent = 'この図鑑番号で顔画像の参照を登録';
  add.disabled = !card.kindConfirmed;
  add.addEventListener('click', () => run('servantRefStatus', () => {
    applyServantReferences(registerServantReference(references, card.kindId, card.feature.centered, images[active].sha, card.row, card.column));
  }));
  function setId() {
    card.kindId = input.value.trim();
    showName();
    card.kindConfirmed = check.input.checked = false;
    check.input.disabled = !isId(card.kindId);
    add.disabled = true;
    invalidateOverlap();
  }
  check.input.disabled = !isId(card.kindId);
  input.addEventListener('input', setId);
  root.append(label, name);
  if (card.candidates?.length) {
    const choices = document.createElement('select');
    choices.className = 'skill-kind-candidates';
    choices.append(new Option('図鑑番号の候補（未確認）', ''), ...card.candidates.map(({ id }) => new Option(nameLabel(id), id)));
    choices.addEventListener('change', () => { if (choices.value) { input.value = choices.value; setId(); } });
    root.append(choices);
    if (card.candidates[1] && card.candidates[1].distance - card.candidates[0].distance < .035) {
      const note = document.createElement('p');
      note.className = 'muted';
      note.textContent = '近い候補が複数あります。絵柄と図鑑番号を確認してください。';
      root.append(note);
    }
  } else if (card.candidates) {
    const note = document.createElement('p');
    note.className = 'muted skill-kind-no-match';
    note.textContent = '該当する顔参照は見つかりませんでした。';
    root.append(note);
  }
  root.append(check.label, add);
  return root;
}

function renderCoins(coin: Coins) {
  const root = document.createElement('div');
  const trim = document.createElement('input');
  trim.type = 'range';
  trim.min = '0';
  trim.max = String(coin.raw.width - 12);
  trim.value = String(coin.trim);
  const cropLabel = document.createElement('label');
  cropLabel.append('数字の左にあるアイコンや文字を除く', trim);
  const label = document.createElement('label');
  label.textContent = '確認済みのコイン数（表示がない場合は空欄）';
  const value = document.createElement('input');
  value.className = 'skill-coins';
  value.inputMode = 'numeric';
  value.value = coin.text;
  label.append(value);
  const check = makeCheck('skill-coins-confirm', coin.confirmed, (checked) => {
    coin.confirmed = checked;
    invalidateOverlap();
  });
  function validCount() {
    try { parseCount(coin.text); return true; } catch { return false; }
  }
  function change() {
    coin.text = value.value.trim();
    coin.confirmed = check.input.checked = false;
    check.input.disabled = !validCount();
    invalidateOverlap();
  }
  check.input.disabled = !validCount();
  const segmentStatus = document.createElement('p');
  const showSegments = () => { segmentStatus.textContent = coin.outline ? '表示された桁を画像で確認してください' :
    coin.glyphs ? `${coin.glyphs.length}文字を切り出し` : '数字領域を調整するか、画像の値を手入力してください'; };
  showSegments();
  const info = document.createElement('p');
  info.className = 'coin-candidate';
  info.textContent = coin.candidate === null ? 'コイン候補 不明' : `コイン候補 ${coin.candidate}`;
  const use = document.createElement('button');
  use.textContent = 'コイン候補を転記';
  use.hidden = coin.candidate === null;
  use.addEventListener('click', () => { value.value = coin.candidate!; change(); });
  trim.addEventListener('input', () => {
    coin.trim = Number(trim.value);
    recropCoin(coin);
    showSegments();
    coin.candidate = null;
    info.textContent = 'コイン候補 不明';
    use.hidden = true;
    change();
  });
  value.addEventListener('input', change);
  root.append(cropLabel, coin.crop, segmentStatus, info, label, use, check.label);
  return root;
}

function render() {
  const root = el('skillCards');
  root.replaceChildren();
  for (const card of currentCards()) {
    const article = document.createElement('article');
    article.className = 'match-row';
    const title = document.createElement('h3');
    title.textContent = `行${card.row + 1}・列${card.column + 1}`;
    const slots = document.createElement('div');
    slots.className = 'skill-grid';
    slots.append(...card.slots.map(renderSlot));
    article.append(title, card.preview, renderIdentity(card));
    if (card.strip) article.append(card.strip);
    article.append(slots);
    if (card.coins) article.append(renderCoins(card.coins));
    root.append(article);
  }
  refreshControls();
}

function clearImage() {
  images = [];
  active = 0;
  const select = el<HTMLSelectElement>('skillCapture');
  select.replaceChildren();
  select.disabled = true;
  say('skillStatus', '');
  invalidateOverlap();
  render();
}

async function readImage(file: File, sha: string): Promise<ImageReview> {
  const image = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  try {
    if (!supportedAspect(image.width, image.height) || image.width * image.height > 32_000_000) {
      throw new Error('未対応の画面比率・画像サイズ');
    }
    ctx.drawImage(image, 0, 0, W, H);
  } finally {
    image.close();
  }
  const layout = detectLayout(ctx.getImageData(0, 0, W, H).data, rowLayout());
  const cards = layout.cells.filter((cell) => cell.complete).map(({ row, column, card, regions }): Card => {
    const portrait = (rect: Rect) => localImageFeature(cropCanvas(canvas, rect));
    const feature: PortraitFeatures = { centered: portrait(portraitRegion(card)), legacy: portrait(regions.portrait) };
    if (exchange) feature.exchange = exchangePortraitRegions(card).map(portrait);
    const outline = format === 'slash' ? outlinedPixels(ctx.getImageData(card.x, card.y, card.w, card.h).data, card.w, card.h) : null;
    const coins = regions.coinCandidate ? {
      raw: cropCanvas(canvas, regions.coinCandidate), crop: document.createElement('canvas'),
      glyphs: null, trim: outline ? 48 : 0, text: '', candidate: null, confirmed: false, outline,
    } : null;
    if (coins) recropCoin(coins);
    return {
      row, column, preview: cropCanvas(canvas, card), kindId: '', kindConfirmed: false, candidates: null,
      feature, coins, outline,
      strip: format === 'slash' ? cropCanvas(canvas, { x: card.x + 9, y: card.y + 80, w: card.w - 15, h: mode === 'normal' ? 16 : 19 }, 3) : null,
      slots: skillSlots(regions.skills, slotCount()).map((rect) => ({
        crop: format === 'boxes' ? cropCanvas(canvas, rect, 3) : null,
        mask: format === 'boxes' ? extractSkillMask(ctx.getImageData(rect.x, rect.y, rect.w, rect.h).data, rect.w, rect.h) : null,
        candidate: null, value: null, confirmed: false,
      })),
    };
  });
  if (!cards.length) throw new Error('完全なカードが見つかりません');
  return { name: file.name, sha, cards, partial: layout.cells.filter((cell) => !cell.complete) };
}

async function extract() {
  clearImage();
  const files = [...(el<HTMLInputElement>('skillImage').files ?? [])];
  if (!files.length || files.length > 12) throw new Error('同じ画面の画像を1～12枚選択してください');
  const seen = new Set<string>(), errors: string[] = [];
  let duplicates = 0, total = 0;
  for (const file of files) {
    try {
      if (file.size > 40 * 1024 * 1024) throw new Error('画像は40 MiB以内');
      const sha = await imageDigest(file);
      if (seen.has(sha)) { duplicates++; continue; }
      const image = await readImage(file, sha);
      if (total + image.cards.length > 300) throw new Error('完全カードの上限は300件');
      images.push(image);
      total += image.cards.length;
      seen.add(sha);
    } catch (error) {
      errors.push(`${file.name}: ${String(error)}`);
    }
  }
  renderCaptureOptions();
  render();
  say('skillStatus', `画像 ${images.length}枚 ／ 完全カード ${total}件 ／ 見切れ ${images.reduce((sum, i) => sum + i.partial.length, 0)}件 ／ 同一ファイルの除外 ${duplicates}件。${errors.join(' ／ ')}`);
}

function renderCaptureOptions() {
  const select = el<HTMLSelectElement>('skillCapture');
  select.replaceChildren(...images.map((image, i) => new Option((i + 1) + '. ' + image.name, String(i))));
  select.value = String(active);
  select.disabled = images.length < 2;
}

function moveCapture(offset: -1 | 1) {
  const target = active + offset;
  if (target < 0 || target >= images.length) return;
  const [image] = images.splice(active, 1);
  images.splice(target, 0, image);
  active = target;
  renderCaptureOptions();
  invalidateOverlap();
  render();
}

function clearCandidates() {
  for (const image of images) for (const card of image.cards) for (const slot of card.slots) slot.candidate = null;
  render();
}

function train() {
  if (format === 'slash') {
    const additions = images.flatMap((image) => image.cards.flatMap((card) => {
      if (!card.outline || !card.slots.every((slot) => slot.confirmed && slot.value !== null)) return [];
      return trainOutlinedRow(card.outline, rowLayout(), card.slots.map((slot) => slot.value as SkillLevel));
    }));
    if (!additions.length) throw new Error('確認済みのカードから数字を切り出せませんでした');
    outlinePacks[mode] = addOutlineExamples(outlinePacks[mode], additions);
    clearCandidates();
    return;
  }
  const examples = images.flatMap((image) => image.cards.flatMap((card) => card.slots.flatMap((slot) =>
    slot.mask && slot.confirmed && slot.value !== null ? [{ ...slot.mask, level: slot.value }] : [])));
  packs[mode] = addSkillTemplates(packs[mode], examples);
  clearCandidates();
}

function suggest() {
  for (const image of images) for (const card of image.cards) {
    const outlined = card.outline ? suggestOutlinedRow(card.outline, rowLayout(), outlinePacks[mode].examples) : null;
    for (const [index, slot] of card.slots.entries()) {
      slot.candidate = outlined ? outlined[index] : suggestSkillLevel(slot.mask, packs[mode]);
    }
  }
  render();
  say('skillStatus', '候補を計算しました。候補を転記しても確認チェックは付きません。');
}

function updateCoinStatus() {
  if (format === 'slash') {
    const missing = [...'0123456789'].filter((digit) => !outlinedCoins.examples.some((example) => example.char === digit));
    say('coinStatus', `${outlinedCoins.examples.length}件 ／ 不足数字 ${missing.join('、') || 'なし'}`);
  } else {
    say('coinStatus', `${coinPack.templates.length}件 ／ 不足文字 ${templateCoverage(coinPack).join('、') || 'なし'}`);
  }
}

function trainCoins() {
  if (format === 'slash') {
    const additions = images.flatMap((image) => image.cards.flatMap(({ coins }) =>
      coins?.outline && coins.confirmed ? trainOutlinedCoins(coins.outline, coins.text) : []));
    if (!additions.length) throw new Error('確認済みコインの表示から数字を切り出せませんでした');
    outlinedCoins = addOutlinedCoins(outlinedCoins, additions);
    updateCoinStatus();
    refreshControls();
    return;
  }
  const examples = images.flatMap((image) => image.cards.flatMap(({ coins }) =>
    coins?.glyphs && coins.confirmed ? trainCount(coins.glyphs, coins.text, image.sha) : []));
  coinPack = mergeTemplates(coinPack, examples);
  say('coinStatus', `${coinPack.templates.length}件 ／ 不足文字 ${templateCoverage(coinPack).join('、') || 'なし'}`);
  refreshControls();
}

function suggestCoins() {
  for (const image of images) for (const { coins } of image.cards) {
    if (!coins) continue;
    if (coins.outline) coins.candidate = suggestOutlinedCoins(coins.outline, outlinedCoins, Math.max(59, coins.trim + 6));
    else {
      const result = coins.glyphs ? recognizeCount(coins.glyphs, coinPack) : null;
      coins.candidate = result && result.candidate !== null && !result.warnings.length ? result.display : null;
    }
  }
  render();
}

function captures(): Capture[] {
  return images.map((image) => ({
    sourceSha256: image.sha, mode,
    rows: [
      ...image.cards.map((card) => ({
        row: card.row, column: card.column, kindId: card.kindConfirmed ? card.kindId : null,
        levels: card.slots.map((slot) => slot.confirmed ? slot.value : null), complete: true,
      })),
      ...image.partial.map(({ row, column }) => ({
        row, column, kindId: null, levels: Array(slotCount()).fill(null) as null[], complete: false,
      })),
    ].sort((a, b) => a.row - b.row || a.column - b.column).map(({ row, column, ...observation }) => ({
      ...observation, rowKey: `${row}:${column}`,
    })),
  }));
}

function showOverlaps() {
  const root = el('overlapDecisions');
  root.replaceChildren();
  const batch = captures();
  for (let i = 1; i < batch.length; i++) {
    const label = document.createElement('label');
    label.textContent = `${i}. ${images[i - 1].name} → ${i + 1}. ${images[i].name}`;
    const select = document.createElement('select');
    select.className = 'skill-overlap';
    select.append(new Option('確認して選択', ''), new Option('統合しない', '0'));
    let candidates: ReturnType<typeof suggestOverlap> = [];
    try { candidates = suggestOverlap(batch[i - 1], batch[i]); } catch { /* Keep separate if the image has gaps. */ }
    for (const c of candidates) {
      select.append(new Option(`末尾と先頭の ${c.length}件を統合${c.repeatedSignature ? '（同一表示の繰り返しあり）' : ''}`, String(c.length)));
    }
    label.append(select);
    root.append(label);
  }
  say('skillExportStatus', '撮影順と同一個体であることを確認してから、隣り合う画像ごとに選択してください。');
}

function exportBatch() {
  const decisions = [...el('overlapDecisions').querySelectorAll<HTMLSelectElement>('select')];
  if (decisions.length !== images.length - 1 || decisions.some((select) => select.value === '')) {
    throw new Error('各画像間の重複を確認し、統合するか選択してください');
  }
  const coins = new Map<string, number>();
  for (const image of images) for (const card of image.cards) {
    if (card.coins?.confirmed) recordCoin(coins, { sourceSha256: image.sha, row: card.row, column: card.column }, parseCount(card.coins.text));
  }
  const batch = compileSkillBatch(captures(), decisions.map((select) => Number(select.value)), coins);
  downloadJson(batch, 'fgo-verified-skill-batch.json');
  say('skillExportStatus', `確認済みの ${batch.entries.length}件を出力しました。`);
}

function exportLegacy() {
  const entries = currentCards().map(({ row, column, slots }) => ({
    row, column, normal: slots.map((slot) => slot.confirmed ? slot.value : null),
  })).filter((entry) => entry.normal.some((value) => value !== null));
  if (!entries.length || images.length !== 1 || mode !== 'normal') return;
  downloadJson({ schemaVersion: 1, kind: 'verified-normal-skills', sourceSha256: images[0].sha, entries }, 'fgo-verified-normal-skills.json');
  say('skillExportStatus', `確認済みの値がある ${entries.length}カードを出力しました。`);
}

async function run(status: string, action: () => void | Promise<void>) {
  if (busy) return;
  busy = true;
  const main = document.querySelector('main')!;
  main.inert = true;
  try { await action(); } catch (error) { say(status, String(error)); }
  finally { main.inert = false; busy = false; }
}

el('skillMode').addEventListener('change', () => {
  const screen = el<HTMLSelectElement>('skillMode').value;
  exchange = screen === 'exchange';
  mode = screen === 'normal' ? 'normal' : 'append';
  format = selectedFormat();
  document.querySelector('h1')!.textContent = exchange ? 'アペンドスキル切り替えの照合'
    : mode === 'normal' ? '通常スキルの数字認識' : 'アペンドスキル・コイン認識';
  el('skillModeHelp').textContent = exchange ? '切り替え画面から図鑑番号とアペンド5枠の候補を表示します。' : skillModeHelp;
  el('skillFormatRow').hidden = exchange;
  el('coinTools').hidden = exchange || mode !== 'append';
  el<HTMLInputElement>('skillImage').value = '';
  clearImage();
  updateCoinStatus();
});
el('skillMoveEarlier').addEventListener('click', () => moveCapture(-1));
el('skillMoveLater').addEventListener('click', () => moveCapture(1));
el('skillFormat').addEventListener('change', () => {
  format = selectedFormat();
  clearImage();
  updateCoinStatus();
});
el('skillCapture').addEventListener('change', () => { active = Number(el<HTMLSelectElement>('skillCapture').value); render(); });
el('skillImage').addEventListener('change', clearImage);
el('extractSkills').addEventListener('click', () => run('skillStatus', extract));
el('trainSkills').addEventListener('click', () => run('skillTemplateStatus', train));
el('suggestSkills').addEventListener('click', suggest);
el('exportSkills').addEventListener('click', exportLegacy);
el('suggestOverlaps').addEventListener('click', showOverlaps);
el('exportSkillBatch').addEventListener('click', () => run('skillExportStatus', exportBatch));
el('saveSkillTemplates').addEventListener('click', () => downloadJson(format === 'slash' ? outlinePacks[mode] : packs[mode], `fgo-${mode}-skill-templates.json`));
el('skillTemplateFile').addEventListener('change', () => run('skillTemplateStatus', async () => {
  const input = el<HTMLInputElement>('skillTemplateFile');
  const file = input.files?.[0];
  input.value = '';
  if (!file || file.size > 2 * 1024 * 1024) throw new Error('テンプレートJSONを選択してください（2 MiB 以内）');
  const inputPack = JSON.parse(await file.text());
  if (format === 'slash') {
    const next = validateOutlinePack(inputPack, mode);
    if (outlinePacks[mode].examples.length && !confirm('現在の右寄せ表示のテンプレートを置き換えますか？')) return;
    outlinePacks[mode] = next;
  } else {
    const next = validateSkillTemplates(inputPack, mode);
    if (packs[mode].templates.length && !confirm('現在のテンプレートを読み込んだ内容で置き換えますか？')) return;
    packs[mode] = next;
  }
  clearCandidates();
}));
el('trainCoins').addEventListener('click', () => run('coinStatus', trainCoins));
el('suggestCoins').addEventListener('click', () => run('coinStatus', suggestCoins));
el('saveCoins').addEventListener('click', () => downloadJson(format === 'slash' ? outlinedCoins : coinPack, 'fgo-coin-templates.json'));
el('coinTemplateFile').addEventListener('change', () => run('coinStatus', async () => {
  const input = el<HTMLInputElement>('coinTemplateFile');
  const file = input.files?.[0];
  input.value = '';
  if (!file || file.size > 8 * 1024 * 1024) throw new Error('コインのテンプレートJSONを選択してください');
  const inputPack = JSON.parse(await file.text());
  if (format === 'slash') {
    const next = validateOutlineCoins(inputPack);
    if (outlinedCoins.examples.length && !confirm('現在の右寄せコイン用テンプレートを置き換えますか？')) return;
    outlinedCoins = next;
  } else {
    const next = validateTemplates(inputPack);
    if (coinPack.templates.length && !confirm('現在のコイン用テンプレートを置き換えますか？')) return;
    coinPack = next;
  }
  for (const image of images) for (const card of image.cards) if (card.coins) card.coins.candidate = null;
  say('coinStatus', `${coinPack.templates.length}件 ／ 不足文字 ${templateCoverage(coinPack).join('、') || 'なし'}`);
  render();
}));
el('servantRefsFile').addEventListener('change', () => run('servantRefStatus', async () => {
  const field = el<HTMLInputElement>('servantRefsFile');
  const file = field.files?.[0];
  field.value = '';
  if (!file || file.size > 12 * 1024 * 1024) throw new Error('参照JSONを選択してください（12 MiB以内）');
  const next = validateServantReferences(JSON.parse(await file.text()));
  if (referenceCount() && !confirm('現在のサーヴァント参照を置き換えますか？')) return;
  applyServantReferences(next);
}));
el('addAtlasPortrait').addEventListener('click', () => run('servantRefStatus', async () => {
  const id = el<HTMLInputElement>('atlasPortraitId').value.trim();
  const input = el<HTMLInputElement>('atlasPortraitFile');
  const file = input.files?.[0];
  if (!isId(id) || !file || file.size > 4 * 1024 * 1024) throw new Error('図鑑番号と4 MiB以内の顔アイコンを選んでください');
  const image = await createImageBitmap(file);
  try {
    if (image.width !== image.height || image.width < 48 || image.width > 1024) {
      throw new Error('一辺が48～1024ピクセルの正方形の顔アイコンを選んでください');
    }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = image.width;
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    const feature = localImageFeature(cropCanvas(canvas, atlasPortraitRegion(image.width)));
    applyServantReferences(registerServantReference(references, id, feature, await imageDigest(file), 0, 0));
    input.value = '';
  } finally {
    image.close();
  }
}));
el('saveServantRefs').addEventListener('click', () => downloadJson(references, 'fgo-servant-refs.json'));
el('loadServantNames').addEventListener('click', () => run('servantNameStatus', async () => {
  const catalog = await readSavedPlannerCatalog();
  if (!catalog) throw new Error('保存済み素材マスタがありません。育成計画で保存するか、出力済みの素材マスタJSONを選んでください。');
  applyNameCatalog(catalog);
}));
el('servantNamesFile').addEventListener('change', () => run('servantNameStatus', async () => {
  const input = el<HTMLInputElement>('servantNamesFile');
  const file = input.files?.[0];
  input.value = '';
  if (!file || file.size > 32 * 1024 * 1024) throw new Error('素材マスタJSONを選んでください（32 MiB以内）');
  applyNameCatalog(validateCatalog(JSON.parse((await file.text()).replace(/^\uFEFF/, ''))));
}));
el('suggestServants').addEventListener('click', () => run('servantRefStatus', () => {
  for (const image of images) for (const card of image.cards) card.candidates = rankServantReferences(card.feature, references);
  render();
}));
refreshControls();
el<HTMLSelectElement>('skillMode').disabled = false;
el<HTMLSelectElement>('skillFormat').disabled = false;

el<HTMLButtonElement>('extractSkills').disabled = false;
el<HTMLButtonElement>('loadServantNames').disabled = false;
el<HTMLButtonElement>('addAtlasPortrait').disabled = false;
