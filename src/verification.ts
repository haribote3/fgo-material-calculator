import { downloadJson, imageDigest } from './local-references.js';
import { isId } from './recognition-core.js';
import { emptyServantReferences, validateServantReferences } from './servant-references.js';
import { combineMaterialNames, materialNameMatches, readMaterialName, startMaterialNameOcr } from './material-name-ocr.js';
import { loadMaterialIcons, matchMaterialIcon } from './atlas-material-icons.js';
import { atlasFaceCacheReady, atlasFaceGalleryInWorker } from './atlas-face-gallery.js';
import { reviewInWorker, smallReading } from './review-work.js';
import { loadAtlasClassIcons } from './servant-class.js';
import { AtlasData, readWorkflow, servantDisplayName } from './workflow-data.js';
import { emptyLearning, inspectScreenshot, loadLearning, mergeLearning, savedServantReferences, type Capture, type Learning } from './workflow-images.js';
import { applyVerifiedLearning, learnVerifiedCapture, parseRecognitionExamples, readVerifiedLearning } from './verification-learning.js';
import type { SkillLevel } from './skill-core.js';
import {
  alignCards, compareSkillScreens, compareWithBaseline, isVerificationScreen, parseAnswerSheet, parseRecognitionReport, regionKey, verificationSlots,
  type AnswerSheet, type RecognitionReport, type ReferenceSplit, type VerificationScreen,
} from './verification-core.js';

type Answer = AnswerSheet['images'][number];
type CardAnswer = Answer['cards'][number];
type Observation = RecognitionReport['images'][number];
type Trial = {capture: Capture; forced: VerificationScreen | null; sameImageReferences: boolean; elapsedMs: number};
type CardDraft = {
  bounds: CardAnswer['bounds'];
  id?: string | null;
  count?: number | null;
  levels?: Record<number, SkillLevel | null>;
  falseDetection?: boolean;
};

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cssClass = '') {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (cssClass) element.className = cssClass;
  return element;
}
function label(text: string, control: HTMLElement) {
  const outer = node('label', '', 'label-wrap');
  outer.append(node('span', text), control);
  return outer;
}
const status = (text: string) => { el('auditStatus').textContent = text; };
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
const screenNames = { normal: '通常スキル', append: 'アペンドスキル', exchange: 'アペンド切り替え', items: '素材所持数' };
const numberFormat = new Intl.NumberFormat('ja-JP');
const selected = el<HTMLSelectElement>('auditCapture');
const actual = el<HTMLSelectElement>('auditScreen');
const split = el<HTMLSelectElement>('auditSplit');
const missed = el<HTMLInputElement>('auditMissed');
const toggleRead = el<HTMLInputElement>('auditShowRead');
const startBlank = el<HTMLInputElement>('auditStartBlank');
const cardsHost = el('auditCards');
const trials = new Map<string, Trial>();
const answers = new Map<string, Answer>();
const pendingScreens = new Set<string>();
const blankStarts = new Set<string>();
const drafts = new WeakMap<Answer, Map<string, CardDraft>>();
const names = new Map<string, string>();
const materialNames = new Map<string, string>();
const materialChoiceLabels = new Map<string, string>();
const visibleNames = new Map<Capture['rows'][number], () => void>();
let references = emptyServantReferences();
let baseline: RecognitionReport | undefined;
let busy = false;
let readingAtlasFaces = false;
const draftKey = (sha: string) => `fgo-reading-draft-v1/${sha}`;

function saveDraft(answer: Answer) {
  try {
    localStorage.setItem(draftKey(answer.sha), JSON.stringify({answer, pending:pendingScreens.has(answer.sha),
      cards:[...(drafts.get(answer)?.values() ?? [])]}));
  } catch {
    status('ブラウザに自動保存できませんでした。確定分は「入力した正解を保存」で書き出せます。');
  }
}

function restoreDraft(sha: string) {
  if (answers.has(sha) || answers.size >= 100) return false;
  try {
    const entry = localStorage.getItem(draftKey(sha));
    if (!entry) return false;
    const saved = JSON.parse(entry) as {answer:Answer; pending:boolean; cards:CardDraft[]};
    const [answer] = parseAnswerSheet({kind:'fgo-skill-truth', schemaVersion:1, images:[saved.answer]}).images;
    if (answer.sha !== sha || !Array.isArray(saved.cards)) return false;
    const imageDrafts = new Map(saved.cards.map(card => [regionKey(card.bounds), card]));
    answers.set(sha, answer);
    drafts.set(answer, imageDrafts);
    if (saved.pending) pendingScreens.add(sha);
    return true;
  } catch {
    return false;
  }
}

function setBusy(running: boolean) {
  busy = running;
  for (const id of ['auditScreenshots','auditTruthPick','auditRefPick','auditExamplesPick','auditBaselinePick','auditApplyAnswers','auditRetry','auditScreen','auditSplit','auditConfirm'])
    el<HTMLInputElement | HTMLButtonElement>(id).disabled = running;
}
function pick(id: string, input: string) {
  el<HTMLButtonElement>(id).onclick = () => el<HTMLInputElement>(input).click();
}

function* observations(): Generator<Observation> {
  for (const {capture, forced, elapsedMs} of trials.values()) {
    const screen = isVerificationScreen(capture.screen) ? capture.screen : null;
    const cards: Observation['cards'] = [];
    if (screen) {
      for (const row of capture.rows) {
        if (!row.bounds) continue;
        const name = row.code || row.suggestedCode || null;
        const candidates = candidateIds(row);
        const base = {bounds: row.bounds, candidates};
        cards.push(row.screen === 'items'
          ? {...base, item: name, count: row.count ?? row.countCandidate ?? null}
          : {...base, servant: name, levels: row.readLevels ?? row.values,
            levelCandidates: row.levelCandidates ?? row.values.map(() => null)});
      }
    }
    yield {sha: capture.sha, screen, forced: forced !== null, cards, elapsedMs};
  }
}
function report(): RecognitionReport {
  return {kind: 'fgo-skill-predictions', schemaVersion: 1, images: [...observations()]};
}
function answerSheet(): AnswerSheet {
  const images = [...answers.values()].filter(answer => !pendingScreens.has(answer.sha));
  return {kind: 'fgo-skill-truth', schemaVersion: 1, images};
}
function usableAnswers() {
  return answerSheet().images.filter(image =>
    image.split === 'tuning' && image.cards.some(card => !card.falseDetection) && trials.has(image.sha));
}

function summaryTable(headers: string[], rows: (string | number)[][]) {
  const table = node('table'), head = node('thead'), header = node('tr'), body = node('tbody');
  for (const value of headers) {
    const cell = node('th', value);
    cell.scope = 'col';
    header.append(cell);
  }
  head.append(header);
  for (const values of rows) {
    const row = node('tr');
    for (const value of values) row.append(node('td', String(value)));
    body.append(row);
  }
  table.append(head, body);
  return table;
}

const splitNames = {tuning: '読み取りを調整する画像', holdout: '認識精度を測る画像'};
const processingTime = (stats: {images: number; totalMs: number}) =>
  stats.images ? `平均 ${numberFormat.format(Math.round(stats.totalMs / stats.images))} ms（${stats.images}枚）` : '—';

function updateBaseline(observed: RecognitionReport, expected: AnswerSheet) {
  if (!baseline || !el<HTMLDetailsElement>('auditBaselineOptions').open) return;
  const host = el('auditBaseline');
  const comparison = compareWithBaseline(baseline, observed, expected);
  if (!comparison.images) {
    host.replaceChildren(node('p', '同じスクショの正解と、同じ画面指定条件の結果を開くと比較できます。'));
    return;
  }
  const sections: HTMLElement[] = [];
  for (const key of ['tuning', 'holdout'] as const) {
    const old = comparison.baseline[key], current = comparison.current[key];
    if (!current.images) continue;
    const section = node('div', '', 'audit-summary-table');
    section.append(node('h3', splitNames[key]), summaryTable(['項目', '比較元', '現在'], [
      ['比較できた画像', `${old.comparedImages}／${old.images}枚`, `${current.comparedImages}／${current.images}枚`],
      ['スキルレベルが合っていた', old.levels.correct, current.levels.correct],
      ['スキルレベルの誤読', old.levels.wrong, current.levels.wrong],
      ['スキルレベルの未読', old.levels.blank, current.levels.blank],
      ['スキルレベルの要確認', old.levelReview.recorded ? old.levelReview.labeled : '—',
        current.levelReview.recorded ? current.levelReview.labeled : '—'],
      ['サーヴァント名の誤読と未読', old.servantAssigned.wrong + old.servantAssigned.blank,
        current.servantAssigned.wrong + current.servantAssigned.blank],
      ['素材名の誤読と未読', old.material.wrong + old.material.blank, current.material.wrong + current.material.blank],
      ['所持数の誤読と未読', old.quantities.wrong + old.quantities.blank, current.quantities.wrong + current.quantities.blank],
      ['画像解析時間', processingTime(old.processing), processingTime(current.processing)],
    ]));
    sections.push(section);
  }
  host.replaceChildren(...sections);
}

function updateSummary() {
  const host = el('auditSummary');
  const expected = answerSheet(), observed = report();
  const apply = el<HTMLButtonElement>('auditApplyAnswers');
  const usable = usableAnswers().length;
  apply.disabled = busy || !usable;
  apply.textContent = usable ? `正解を読み取りに反映（${usable}枚）` : '正解を読み取りに反映';
  const saveTruth = el<HTMLButtonElement>('auditTruthOut');
  saveTruth.disabled = !expected.images.length;
  saveTruth.textContent = expected.images.length ? `入力した正解を保存（${expected.images.length}枚）` : '入力した正解を保存';
  el<HTMLButtonElement>('auditReportOut').disabled = !observed.images.length;
  el<HTMLButtonElement>('auditSummaryOut').disabled = !expected.images.length || !observed.images.length;
  updateBaseline(observed, expected);
  if (!observed.images.length || !expected.images.length) {
    host.replaceChildren(node('p', '画像に写っている値を確定すると比較できます。'));
    return;
  }
  const outcome = compareSkillScreens(observed, expected);
  const sections = Object.entries(outcome.splits).filter(([, counts]) => counts.images > 0).map(([key, counts]) => {
    const section = node('div', '', 'audit-summary-table');
    const heading = splitNames[key as ReferenceSplit];
    section.append(node('h3', heading), node('p', `比較できた画像 ${counts.comparedImages}／${counts.images}枚`));
    const results = [
      ['サーヴァント名（第1候補）', counts.servant], ['サーヴァント名（自動判定）', counts.servantAssigned],
      ['スキルレベル', counts.levels, counts.levelReview.labeled], ['素材名（第1候補）', counts.material], ['所持数', counts.quantities],
    ] as const;
    const rows = results.filter(([, score, review]) => review || Object.values(score).some(Boolean))
      .map(([name, s, review]) => [name, s.correct, s.wrong, s.blank, review ?? '—', s.unlabeled]);
    if (rows.length) section.append(summaryTable(['項目', '合っていた', '違っていた', '結果なし', '要確認', '未入力'], rows));
    if (counts.levelReview.labeled) section.append(node('p', `レベル候補に正解があった枠 ${counts.levelReview.includesAnswer}／${counts.levelReview.labeled}枠`));
    if (counts.automaticSkills.cards) section.append(node('p', `名前が正しく全枠を読めたカードのレベル誤読 ${counts.automaticSkills.wrongLevels}／${counts.automaticSkills.cards}件`));
    if (counts.processing.images) section.append(node('p', `画像解析時間 ${processingTime(counts.processing)}`));
    section.append(node('p', [
      counts.top3Correct ? `サーヴァント名が上位3候補にあった件数 ${counts.top3Correct}` : '',
      counts.materialTop3Correct ? `素材名が上位3候補にあった件数 ${counts.materialTop3Correct}` : '',
      counts.comparedImages ? `読み取り一覧に出なかったカード ${counts.missed}件` : '',
      counts.falseDetections ? `カード以外の検出 ${counts.falseDetections}件` : '',
      counts.unmatchedTruth ? `正解カードとの対応なし ${counts.unmatchedTruth}件` : '',
      counts.unmatchedPredictions ? `正解データのない検出 ${counts.unmatchedPredictions}件` : '',
      counts.missingImages ? `元画像が未読み込み ${counts.missingImages}枚` : '',
      counts.unknownScreen ? `画面種別の判定なし ${counts.unknownScreen}枚` : '',
      counts.wrongScreen ? `画面の誤判定 ${counts.wrongScreen}枚` : '',
      counts.forced ? `画面を指定して再解析 ${counts.forced}枚` : '',
    ].filter(Boolean).join(' ／ ')));
    return section;
  });
  if (outcome.unlabeledImages)
    sections.push(node('p', `写っている画面が未選択の画像 ${outcome.unlabeledImages}枚`));
  host.replaceChildren(...sections);
}

function cardLabel(answer: Answer, row: CardAnswer) {
  const existing = answer.cards.find(card => regionKey(card.bounds) === regionKey(row.bounds));
  if (existing) Object.assign(existing, row);
  else answer.cards.push(row);
  pendingScreens.delete(answer.sha);
}

function skillInputValue(text: string): SkillLevel | null | undefined {
  const value = text.normalize('NFKC').trim();
  if (!value) return null;
  if (/^[-−–—]$/.test(value)) return 0;
  return /^(?:[0-9]|10)$/.test(value) ? Number(value) as SkillLevel : undefined;
}

function quantityInputValue(text: string): number | null | undefined {
  const value = text.normalize('NFKC').trim();
  if (!value) return null;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) return undefined;
  const count = Number(value.replaceAll(',', ''));
  return Number.isSafeInteger(count) ? count : undefined;
}

const levelText = (value: SkillLevel | null) => value === 0 ? '－' : String(value ?? '');
const normalizeName = (value: string) => value.normalize('NFKC').trim();
function candidateIds(row: Capture['rows'][number]) {
  const candidates = row.screen === 'items' ? row.materialCandidateIds : row.candidateIds;
  return [...new Set([row.code || row.suggestedCode || '', ...(candidates ?? [])])].filter(Boolean).slice(0, 3);
}
const candidateId = (row: Capture['rows'][number]) => candidateIds(row)[0] ?? null;

function updateCandidateStatus() {
  const host = el('auditCandidateStatus');
  const trial = trials.get(selected.value);
  const answer = answers.get(selected.value);
  host.textContent = '';
  delete host.dataset.noCandidates;
  if (!trial || !answer || answer.split !== 'tuning' || answer.screen !== trial.capture.screen || !trial.capture.rows.length)
    return;
  let nameCount = 0, numberCount = 0, totalNumbers = 0;
  for (const row of trial.capture.rows) {
    const id = candidateId(row);
    if (id && (row.screen !== 'items' || materialNames.has(id))) nameCount++;
    const numbers = row.screen === 'items' ? [row.count ?? row.countCandidate] : row.readLevels ?? row.values;
    numberCount += numbers.filter((value, i) => value != null || row.screen !== 'items' && row.levelCandidates?.[i]?.length).length;
    totalNumbers += numbers.length;
  }
  const numberLabel = answer.screen === 'items' ? '所持数' : 'スキルレベル';
  host.textContent = `読み取れた候補　名前 ${nameCount}/${trial.capture.rows.length}件 · ${numberLabel} ${numberCount}/${totalNumbers}枠`;
  if (readingAtlasFaces && trial.capture.screen !== 'items') {
    host.textContent = `名前の候補を照合中… · ${numberLabel} ${numberCount}/${totalNumbers}枠`;
  } else if (!nameCount && !numberCount) {
    host.dataset.noCandidates = '';
    host.textContent = 'この画像では、名前も数字も読み取れませんでした。';
  }
}

function numericInput() {
  const input = node('input');
  input.type = 'text';
  input.inputMode = 'numeric';
  input.enterKeyHint = 'next';
  input.autocomplete = 'off';
  input.dataset.auditNumber = '';
  input.onfocus = () => input.select();
  return input;
}

function candidateButton(text: string, choose: () => void) {
  const button = node('button', text, 'secondary audit-option');
  button.type = 'button';
  button.onclick = choose;
  return button;
}

function pictureCard(row: Capture['rows'][number], bounds: CardAnswer['bounds'], answer?: Answer, recorded?: CardAnswer, existingDraft?: CardDraft) {
  const card = node('article', '', 'panel audit-card');
  const item = row.screen === 'items';
  const knownNames = item ? materialChoiceLabels : names;
  const prefill = answer?.split === 'tuning' && !recorded;
  const draft = existingDraft ?? {bounds};
  const preview = node('img');
  preview.src = row.preview;
  preview.alt = `${row.row + 1}行 ${row.column + 1}列のカード`;
  const crop = node('button', '', 'audit-crop');
  crop.type = 'button';
  crop.setAttribute('aria-label', `${preview.alt}を拡大`);
  crop.append(preview);
  crop.onclick = () => {
    const zoom = el<HTMLImageElement>('auditZoomImage');
    zoom.src = preview.src;
    zoom.alt = preview.alt;
    el<HTMLDialogElement>('auditZoom').showModal();
  };
  const editor = node('div', '', 'audit-editor');
  const identity = node('div', '', 'audit-field');
  const namesFound = node('div', '', 'audit-candidates');
  let visibleIds = '';
  let confirm: HTMLButtonElement | undefined;

  const name = node('input');
  name.type = 'text';
  name.setAttribute('list', item ? 'auditMaterials' : 'auditNames');
  name.placeholder = item ? '素材名を入力' : '名前・図鑑番号';
  let currentId = draft.id ?? null;
  let nameEdited = draft.id !== undefined;

  const rejected = node('input');
  rejected.type = 'checkbox';
  rejected.checked = draft.falseDetection ?? recorded?.falseDetection ?? false;
  const rejectLabel = node('label', '', 'audit-reject');
  rejectLabel.append(rejected, 'カードではない');
  const nameLabel = label(item ? '素材名' : 'サーヴァント', name);
  name.setAttribute('aria-label', item ? '画像に写っている素材名' : '画像に写っているサーヴァント');
  identity.append(nameLabel);
  if (prefill) identity.append(namesFound);

  const values = node('div', '', 'audit-levels');
  const quantity = numericInput();
  quantity.placeholder = '0以上の整数';
  if (item) {
    const initial = draft.count !== undefined ? draft.count : recorded && 'count' in recorded ? recorded.count
      : prefill ? row.count ?? row.countCandidate ?? null : null;
    quantity.value = String(initial ?? '');
    if (initial !== null && prefill && draft.count === undefined) quantity.dataset.suggested = '';
    values.append(label('画像に写っている所持数', quantity));
  }
  const levelCount = item ? 0 : verificationSlots(row.screen);
  const observedLevels = item ? [] : row.readLevels ?? row.values;
  const levelCandidates = item ? undefined : row.levelCandidates;
  const initialLevels = recorded && 'levels' in recorded ? recorded.levels : prefill ? observedLevels : [];
  const slots = Array.from({length: levelCount}, (_, i) => {
    const field = numericInput();
    const edited = draft.levels?.[i];
    const initial = edited === undefined ? initialLevels[i] ?? null : edited;
    field.value = levelText(initial);
    const candidates = prefill ? levelCandidates?.[i] : null;
    field.placeholder = '空欄';
    if (initial !== null && prefill && edited === undefined) field.dataset.suggested = '';
    field.setAttribute('aria-label', `スキル${i + 1}`);
    const input = label(`${i + 1}枠`, field);
    const choices = node('div', '', 'audit-slot');
    choices.append(input);
    if (candidates?.length) {
      const options = node('div', '', 'audit-candidates audit-digit-options');
      for (const value of [...candidates].sort((a, b) => a - b)) {
        const option = candidateButton(String(value), () => {
          field.value = levelText(value);
          field.setCustomValidity('');
          field.dispatchEvent(new Event('change'));
        });
        option.setAttribute('aria-label', `${i + 1}枠の候補 Lv.${value}`);
        options.append(option);
      }
      choices.append(options);
    }
    values.append(choices);
    return field;
  });
  if (levelCount) values.dataset.slots = String(levelCount);

  function update() {
    name.disabled = !answer || rejected.checked;
    rejected.disabled = !answer;
    quantity.disabled = !answer || rejected.checked;
    for (const slot of slots) slot.disabled = !answer || rejected.checked;
    editor.querySelectorAll<HTMLButtonElement>('.audit-option').forEach(button => {
      button.disabled = !answer || rejected.checked;
    });
    updateConfirm();
  }

  function updateConfirm() {
    if (!confirm) return;
    const complete = !rejected.checked && !!currentId && name.validity.valid && (item ?
      Number.isSafeInteger(quantityInputValue(quantity.value)) : slots.every(slot => skillInputValue(slot.value) != null));
    confirm.textContent = complete ? '正解' : '入力を確定';
    confirm.setAttribute('aria-label', complete ? `${preview.alt}を正解として確定` : `${preview.alt}の入力を確定`);
  }

  function readValues(): CardAnswer | null {
    const common = {bounds, falseDetection: rejected.checked};
    if (rejected.checked) {
      return item ? {...common, item: null, count: null} : {...common, servant: null, levels: slots.map(() => null)};
    }
    const id = readName();
    if (!name.reportValidity()) return null;
    if (item) {
      const count = quantityInputValue(quantity.value);
      return quantity.reportValidity() && count !== undefined ? {...common, item: id, count} : null;
    }
    const levels: (SkillLevel | null)[] = [];
    for (const slot of slots) {
      const level = skillInputValue(slot.value);
      if (!slot.reportValidity() || level === undefined) return null;
      levels.push(level);
    }
    return {...common, servant: id, levels};
  }

  function save(change: Omit<CardDraft, 'bounds'>) {
    if (!answer) return;
    updateConfirm();
    if (prefill) {
      Object.assign(draft, change);
      let imageDrafts = drafts.get(answer);
      if (!imageDrafts) drafts.set(answer, imageDrafts = new Map());
      imageDrafts.set(regionKey(bounds), draft);
      saveDraft(answer);
    } else {
      const value = readValues();
      if (value) {
        cardLabel(answer, value);
        saveDraft(answer);
        updateSummary();
      }
    }
  }

  function readName() {
    if (!nameEdited) return currentId;
    const value = normalizeName(name.value);
    const numeric = item ? undefined : value.match(/^([1-9]\d*)(?=\s|$)/)?.[1];
    const matches = [...knownNames].filter(([, entry]) => normalizeName(entry) === value);
    const id = numeric ?? (matches.length === 1 ? matches[0][0] : null);
    if (!value || isId(id)) {
      name.setCustomValidity('');
      return id;
    }
    const ambiguous = item && [...materialNames.values()].some(entry => normalizeName(entry) === value);
    const message = item ? (ambiguous ? '同名の素材が複数あります。番号付きの候補を選んでください。' : '素材名を候補から選んでください。')
      : '候補から選ぶか、図鑑番号を入力してください。';
    name.setCustomValidity(message);
    return null;
  }

  name.onchange = () => {
    nameEdited = true;
    currentId = readName();
    if (!name.reportValidity()) return;
    delete name.dataset.suggested;
    save({id: currentId});
  };
  name.oninput = () => {
    nameEdited = true;
    name.setCustomValidity('');
    if (prefill) {
      const id = readName();
      currentId = id;
      if (name.validity.valid) save({id});
      else {
        name.setCustomValidity('');
        updateConfirm();
      }
    }
  };
  rejected.onchange = () => {
    update();
    save({falseDetection: rejected.checked});
  };
  quantity.oninput = () => {
    const count = quantityInputValue(quantity.value);
    quantity.setCustomValidity(count === undefined ? '所持数は0以上の整数で入力してください。' : '');
    if (prefill && count !== undefined) save({count});
    updateConfirm();
  };
  quantity.onchange = () => {
    const count = quantityInputValue(quantity.value);
    if (count === undefined || !quantity.reportValidity()) return;
    quantity.value = String(count ?? '');
    delete quantity.dataset.suggested;
    save({count});
  };
  for (const [i, slot] of slots.entries()) {
    slot.oninput = () => {
      const level = skillInputValue(slot.value);
      slot.setCustomValidity(level === undefined ? '1〜10を入力してください。未開放は0、読めない場合は空欄にします。' : '');
      if (prefill && level !== undefined) save({levels:{...draft.levels, [i]:level}});
      updateConfirm();
    };
    slot.onchange = () => {
      const level = skillInputValue(slot.value);
      if (level === undefined || !slot.reportValidity()) return;
      slot.value = levelText(level);
      delete slot.dataset.suggested;
      save({levels:{...draft.levels, [i]:level}});
    };
    slot.onpaste = event => {
      const tokens = event.clipboardData?.getData('text').normalize('NFKC').trim().split(/[\s/,、]+/) ?? [];
      if (tokens.length !== slots.length) return;
      const levels = tokens.map(skillInputValue);
      if (levels.some(level => level === undefined)) return;
      event.preventDefault();
      for (const [index, level] of levels.entries()) {
        const field = slots[index];
        field.value = levelText(level ?? null);
        field.setCustomValidity('');
        delete field.dataset.suggested;
      }
      save({levels:Object.fromEntries(levels.map((level, index) => [index, level ?? null]))});
    };
  }

  const readout = node('p', '', 'audit-readout');
  function refreshName() {
    const suggestedId = candidateId(row);
    if (!nameEdited && document.activeElement !== name) {
      currentId = recorded ? ('item' in recorded ? recorded.item : recorded.servant)
        : prefill && (!item || (suggestedId && knownNames.has(suggestedId))) ? suggestedId : null;
    }
    if (document.activeElement !== name && (!nameEdited || !name.value) && name.validity.valid) {
      const known = currentId ? knownNames.get(currentId) ?? '' : '';
      name.value = item || !currentId ? known : `${currentId} ${known}`.trimEnd();
      name.toggleAttribute('data-suggested', Boolean(currentId && prefill && !nameEdited));
    }
    if (prefill) {
      const options = candidateIds(row).filter(id => knownNames.has(id)).map(id => [id, knownNames.get(id)!] as const);
      const signature = JSON.stringify(options);
      if (signature !== visibleIds) {
        visibleIds = signature;
        namesFound.replaceChildren(...options.map(([id, text]) => {
          const option = candidateButton(text, () => {
            currentId = id;
            nameEdited = true;
            name.value = item ? text : `${id} ${text}`;
            name.setCustomValidity('');
            delete name.dataset.suggested;
            save({id});
          });
          option.disabled = rejected.checked;
          return option;
        }));
      }
      updateConfirm();
    }
    if (!toggleRead.checked) return;
    if (row.screen === 'items') {
      const count = row.count ?? row.countCandidate;
      readout.textContent = `読み取り結果　素材名：${suggestedId ? materialNames.get(suggestedId) ?? '名前を取得できませんでした' : '読めませんでした'}　所持数：${count == null ? '読めませんでした' : numberFormat.format(count)}`;
    } else {
      const levels = observedLevels.map((level, i) => {
        const candidates = levelCandidates?.[i];
        return candidates?.length ? `要確認（${candidates.join('・')}）` : level === null ? '読めませんでした' : levelText(level);
      });
      readout.textContent = `読み取り結果　${suggestedId ? `No.${suggestedId} ${names.get(suggestedId) ?? ''}`.trim() : 'サーヴァント名を読めませんでした'}　${levels.join(' / ')}`;
    }
  }
  editor.append(identity);
  const numberPreview = row.screen === 'items' ? row.numberPreview : row.levelPreview;
  if (numberPreview) {
    const source = node('img', '', 'audit-number-source');
    source.src = numberPreview;
    source.alt = item ? 'スクショの所持数' : 'スクショのスキルレベル';
    editor.append(source);
  }
  editor.append(values, rejectLabel);
  if (answer && prefill) {
    confirm = node('button', '', 'secondary audit-confirm-card');
    confirm.type = 'button';
    confirm.onclick = () => {
      if (busy) return;
      const value = readValues();
      if (!value) return;
      cardLabel(answer, value);
      drafts.get(answer)?.delete(regionKey(bounds));
      saveDraft(answer);
      render();
      cardsHost.querySelector<HTMLButtonElement>('.audit-confirm-card')?.focus();
    };
    editor.append(confirm);
  }
  card.append(node('p', `${row.row + 1}行 ${row.column + 1}列`, 'audit-card-position'), crop, editor);
  if (toggleRead.checked) card.append(readout);
  visibleNames.set(row, refreshName);
  name.onblur = refreshName;
  refreshName();
  update();
  return {card, readValues};
}

function render() {
  visibleNames.clear();
  const current = trials.get(selected.value);
  el('auditReview').hidden = !current;
  const confirmRow = el('auditConfirmRow');
  const confirmButton = el<HTMLButtonElement>('auditConfirm');
  confirmRow.hidden = true;
  confirmButton.onclick = null;
  if (current) {
    const {capture} = current;
    el<HTMLImageElement>('auditPreview').src = capture.preview;
    const answer = answers.get(capture.sha);
    actual.value = answer?.screen ?? '';
    split.value = answer?.split ?? (blankStarts.has(capture.sha) ? 'holdout' : 'tuning');
    missed.value = String(answer?.missed ?? 0);
    split.disabled = !answer || busy;
    missed.disabled = !answer;
    actual.disabled = busy;
    el<HTMLButtonElement>('auditPrev').disabled = selected.selectedIndex <= 0;
    el<HTMLButtonElement>('auditNext').disabled = selected.selectedIndex >= selected.length - 1;
    cardsHost.dataset.screen = capture.screen ?? '';
    el<HTMLButtonElement>('auditRetry').disabled = !answer || busy;
    const rows = capture.rows.flatMap(row => row.bounds ? [{row, bounds: row.bounds}] : []);
    const text = [
      isVerificationScreen(capture.screen) ? `${screenNames[capture.screen]}でカードを${rows.length}件読み取りました` : '写っている画面を判定できませんでした',
      current.forced ? '選んだ画面として読み直しました' : '',
      current.sameImageReferences ? '同じスクショ由来の顔参照を除外済み' : '',
      !answer ? '画像に写っている画面を選んでください' :
        !rows.length ? 'カードが検出できません。画像全体を開き、画面の種類を確認してください' : '',
    ].filter(Boolean);
    el('auditDetection').textContent = text.join(' ／ ');
    el('auditMaterialStatus').hidden = capture.screen !== 'items' || !el('auditMaterialStatus').textContent;
    toggleRead.disabled = split.value === 'holdout';
    if (toggleRead.disabled) toggleRead.checked = false;
    const entryHelp = el('auditEntryHelp');
    entryHelp.textContent = '';
    const skillHelp = capture.screen === 'items' ? '' : '未開放は0。Enterで次の枠へ。';
    if (answer && capture.screen === answer.screen) {
      const pairs = alignCards(rows, answer.cards);
      const imageDrafts = drafts.get(answer);
      const draftPairs = alignCards(rows, [...(imageDrafts?.values() ?? [])]);
      const existingBounds = new Set(answer.cards.map(card => regionKey(card.bounds)));
      let remaining = 100 - answer.cards.length;
      const editors: ReturnType<typeof pictureCard>[] = [];
      const unreviewed: typeof editors = [];
      for (const item of rows) {
        const key = regionKey(item.bounds);
        const recorded = pairs.get(item);
        const draft = recorded ? undefined : imageDrafts?.get(key) ?? draftPairs.get(item);
        const available = !recorded && !existingBounds.has(key) && remaining > 0;
        const allowed = recorded || available ? answer : undefined;
        const editor = pictureCard(item.row, recorded?.bounds ?? item.bounds, allowed, recorded, draft && {
          ...draft, bounds: item.bounds,
        });
        editors.push(editor);
        if (available) {
          existingBounds.add(key);
          remaining--;
          unreviewed.push(editor);
        }
      }
      cardsHost.replaceChildren(...editors.map(editor => editor.card));
      if (rows.length) {
        const inputHelp = answer.split === 'holdout' ? '画像を見て、空欄に正解を入力します。'
          : unreviewed.length ? '青い欄は読み取り候補です。画像を押すと拡大できます。'
          : 'この画像の入力は確定済みです。';
        entryHelp.textContent = [inputHelp, skillHelp].filter(Boolean).join(' ');
      }
      if (answer.split === 'tuning' && unreviewed.length) {
        confirmRow.hidden = false;
        confirmButton.onclick = () => {
          const verified: CardAnswer[] = [];
          for (const editor of unreviewed) {
            const value = editor.readValues();
            if (!value) return;
            verified.push(value);
          }
          for (const value of verified) cardLabel(answer, value);
          drafts.delete(answer);
          saveDraft(answer);
          render();
          status('この画像の入力を確定しました。');
        };
      }
    } else {
      cardsHost.replaceChildren(...rows.map(item => pictureCard(item.row, item.bounds).card));
    }
  } else {
    cardsHost.replaceChildren();
  }
  updateCandidateStatus();
  updateSummary();
}

function refreshNames() {
  for (const refresh of visibleNames.values()) refresh();
  updateCandidateStatus();
  updateSummary();
}

cardsHost.addEventListener('keydown', event => {
  const field = event.target;
  if (event.key !== 'Enter' || event.isComposing || !(field instanceof HTMLInputElement) ||
      !field.hasAttribute('data-audit-number')) return;
  event.preventDefault();
  if (!field.reportValidity()) return;
  const numbers = [...cardsHost.querySelectorAll<HTMLInputElement>('input[data-audit-number]:enabled')];
  const next = numbers[numbers.indexOf(field) + 1];
  if (next) next.focus();
  else if (!el('auditConfirmRow').hidden) el('auditConfirm').focus();
  else field.blur();
});

const atlas = new AtlasData();
let namesStarted = false;
const facesChecked = new WeakSet<Capture['rows'][number]>();
async function readFaceGallery() {
  const request = new AbortController();
  const classRequest = new AbortController();
  const timeout = setTimeout(() => classRequest.abort(), 10000);
  const atlasClassIcons = loadAtlasClassIcons(classRequest.signal).catch(() => []);
  const atlasClasses: Record<string, string> = {};
  try {
    const faces = await atlasFaceGalleryInWorker(({people}) => {
      for (const {id, name, classLabel} of people ?? []) {
        if (!names.has(id)) names.set(id, servantDisplayName({id, name}));
        if (classLabel) atlasClasses[id] = classLabel;
      }
    }, request.signal);
    if (!faces.missing && typeof BroadcastChannel !== 'undefined') {
      const cacheReady = new BroadcastChannel(atlasFaceCacheReady);
      cacheReady.postMessage(null);
      cacheReady.close();
    }
    return {atlasFaces: faces.references, atlasFacesPartial: faces.partial, atlasClasses, atlasClassIcons: await atlasClassIcons};
  } finally {
    classRequest.abort();
    clearTimeout(timeout);
  }
}
let faceGallery: ReturnType<typeof readFaceGallery> | undefined;

async function matchAtlasNames() {
  if (readingAtlasFaces) return;
  const unread = () => [...trials.values()].flatMap(({capture}) => capture.rows.filter(row =>
    row.screen !== 'items' && row.portrait && !row.code && !row.suggestedCode && !facesChecked.has(row)));
  if (!unread().length) return;
  readingAtlasFaces = true;
  updateCandidateStatus();
  let completed = false;
  try {
    faceGallery ??= readFaceGallery();
    const gallery = await faceGallery;
    const rows = unread();
    if (!rows.length || !gallery.atlasFaces.length) return;
    const {pending} = await reviewInWorker({
      learning: emptyLearning(), verified: emptyLearning(), edits: [], pending: rows.map(smallReading),
      servantNamesOnly: true, ...gallery,
    });
    for (const [i, row] of rows.entries()) {
      const match = pending[i];
      facesChecked.add(row);
      if (row.screen === 'items' || match.screen === 'items' || row.code || row.suggestedCode) continue;
      row.suggestedCode = match.code || match.suggestedCode;
      row.candidateIds = [...new Set([...(match.candidateIds ?? []), ...(row.candidateIds ?? [])])].slice(0, 3);
    }
    completed = true;
  } catch {
    faceGallery = undefined;
  } finally {
    readingAtlasFaces = false;
    refreshNames();
    if (completed && unread().length) void matchAtlasNames();
  }
}
async function suggestNames() {
  void matchAtlasNames();
  if (namesStarted) return;
  namesStarted = true;
  try {
    const people = await atlas.servantList();
    for (const entry of people) names.set(entry.id, servantDisplayName(entry));
    el('auditNames').replaceChildren(...people.map(({id, name}) => {
      const label = `${id} ${name.trim()}`;
      return new Option(label, label);
    }));
    refreshNames();
  } catch {
    namesStarted = false;
  }
}

type ItemRow = Extract<Capture['rows'][number], {screen: 'items'}>;
const scannedMaterialNames = new WeakSet<ItemRow>();
let materialScanRunning = false;
let materialIconReferences: ReturnType<typeof loadMaterialIcons> | undefined;
async function readMaterialNames() {
  const rows = [...trials.values()].flatMap(({capture}) =>
    capture.rows.filter((row): row is ItemRow => row.screen === 'items'));
  if (!rows.length || materialScanRunning) return;
  const pending = rows.filter(row => (row.namePreview || row.atlasIcon) && !row.code && !scannedMaterialNames.has(row));
  if (materialNames.size && !pending.length) return;
  const indicator = el('auditMaterialStatus');
  const inform = (text: string) => {
    indicator.textContent = text;
    indicator.hidden = !text || trials.get(selected.value)?.capture.screen !== 'items';
  };
  materialScanRunning = true;
  let worker: Awaited<ReturnType<typeof startMaterialNameOcr>> | undefined;
  let failed = false;
  try {
    inform('素材名の一覧を読み込んでいます…');
    const items = await atlas.itemList();
    const labelCounts = new Map<string, number>();
    for (const {id, name} of items) {
      materialNames.set(id, name.trim());
      const normalized = normalizeName(name);
      labelCounts.set(normalized, (labelCounts.get(normalized) ?? 0) + 1);
    }
    for (const {id, name} of items) {
      const label = labelCounts.get(normalizeName(name)) === 1 ? name.trim() : `${name.trim()}（No.${id}）`;
      materialChoiceLabels.set(id, label);
    }
    el('auditMaterials').replaceChildren(...[...materialChoiceLabels.values()].map(label => new Option(label, label)));
    refreshNames();
    if (pending.length) {
      const redrawName = (row: ItemRow) => {
        if (!visibleNames.has(row)) return;
        visibleNames.get(row)?.();
        updateCandidateStatus();
      };
      if (pending.some(row => row.atlasIcon)) {
        inform('素材アイコンを照合しています…');
        materialIconReferences ??= loadMaterialIcons(items);
        const icons = await materialIconReferences;
        if (!icons.length) materialIconReferences = undefined;
        for (const row of pending) {
          if (!row.atlasIcon) continue;
          const {id, candidates} = matchMaterialIcon(row.atlasIcon, icons);
          if (!id && !candidates.length) continue;
          row.materialCandidateIds = candidates;
          row.suggestedCode = id || undefined;
          redrawName(row);
        }
      }
      const matchName = materialNameMatches(items);
      inform('画像から素材名を読み取っています…');
      while (pending.length) {
        const firstVisible = pending.findIndex(row => row.sha === selected.value);
        const [row] = pending.splice(Math.max(0, firstVisible), 1);
        if (!row.suggestedCode && row.namePreview) {
          worker ??= await startMaterialNameOcr();
          const shortIconCandidate = row.materialCandidateIds?.some(id => Array.from(materialNames.get(id) ?? '').length === 2);
          const text = await readMaterialName(worker, row.namePreview, matchName, row.icon, shortIconCandidate);
          const {id, candidates} = combineMaterialNames(row.materialCandidateIds ?? [], text);
          row.suggestedCode = id || undefined;
          row.materialCandidateIds = candidates;
        }
        scannedMaterialNames.add(row);
        redrawName(row);
      }
    }
    inform('');
  } catch {
    failed = true;
    inform('素材名の読み取りを利用できませんでした。所持数は確認できます。');
  } finally {
    if (worker) await worker.terminate().catch(() => {});
    materialScanRunning = false;
    refreshNames();
    if (!failed) void readMaterialNames();
  }
}

async function readBrowserLearning() {
  try {
    const [saved, verified] = await Promise.all([readWorkflow(), readVerifiedLearning()]);
    return mergeLearning(verified, loadLearning(saved.learning));
  } catch {
    return emptyLearning();
  }
}

async function inspect(file: File, sha: string, forced: VerificationScreen | null, local: Learning,
  gallery = references): Promise<Trial> {
  const faces = gallery.centered.length || gallery.legacy.length ? gallery : savedServantReferences(local);
  const pack: Learning = {
    ...local,
    servants: faces.centered.filter(ref => ref.sourceSha256 !== sha),
    legacyServants: faces.legacy.filter(ref => ref.sourceSha256 !== sha),
    items: local.items.filter(ref => ref.sourceSha256 !== sha),
  };
  const sameImageReferences = pack.servants.length !== faces.centered.length ||
    pack.legacyServants.length !== faces.legacy.length;
  const started = performance.now();
  const capture = await inspectScreenshot(file, sha, pack, forced ?? undefined, true);
  return {capture, forced, sameImageReferences, elapsedMs: Math.round(performance.now() - started)};
}

async function importScreens(files: File[]) {
  if (busy || !files.length) return;
  const blank = startBlank.checked;
  setBusy(true);
  const messages: string[] = [];
  let added = 0;
  let restored = 0;
  try {
    const local = await readBrowserLearning();
    for (const [i, file] of files.entries()) {
      status(`読み取り中 ${i + 1} / ${files.length}`);
      try {
        if (trials.size >= 100) throw new Error('検証画面に読み込めるスクショは100枚までです。');
        if (file.size > 40 * 1024 * 1024) throw new Error('40 MiBを超えています。');
        const sha = await imageDigest(file);
        if (trials.has(sha)) continue;
        const resumed = restoreDraft(sha);
        const saved = answers.get(sha);
        const mode = saved?.split ?? (blank ? 'holdout' : 'tuning');
        const pack = mode === 'tuning' ? local : emptyLearning();
        let trial = await inspect(file, sha, null, pack);
        if (saved && saved.screen !== trial.capture.screen) trial = await inspect(file, sha, saved.screen, pack);
        trials.set(sha, trial);
        if (resumed) restored++;
        if (blank) blankStarts.add(sha);
        if (!blank && !answers.has(sha) && answers.size < 100 && isVerificationScreen(trial.capture.screen)) {
          answers.set(sha, {sha, screen: trial.capture.screen, split: 'tuning', missed: 0, cards: []});
          pendingScreens.add(sha);
        }
        selected.append(new Option(file.name, sha));
        if (added++ === 0) selected.value = sha;
      } catch (error) {
        messages.push(`${file.name}：${errorMessage(error)}`);
      }
    }
  } finally {
    setBusy(false);
    status([`${added}枚を追加しました。`, restored ? `${restored}枚の入力を復元しました。` : '', ...messages].filter(Boolean).join(' '));
    render();
    if (added) {
      if ([...trials.values()].some(trial => isVerificationScreen(trial.capture.screen) && trial.capture.screen !== 'items'))
        void suggestNames();
      void readMaterialNames();
    }
  }
}

async function readJson(file: File) {
  if (file.size > 12 * 1024 * 1024) throw new Error('JSONは12 MiB以内です。');
  return JSON.parse(await file.text()) as unknown;
}
function jsonInput(id: string, read: (data: unknown) => Promise<void>) {
  const input = el<HTMLInputElement>(id);
  input.onchange = async () => {
    const [file] = input.files ?? [];
    input.value = '';
    if (!file || busy) return;
    setBusy(true);
    try {
      await read(await readJson(file));
    } catch (error) {
      status(errorMessage(error));
    } finally {
      setBusy(false);
      render();
    }
  };
}

pick('auditTruthPick', 'auditTruthIn');
pick('auditRefPick', 'auditRefs');
pick('auditExamplesPick', 'auditExamplesIn');
pick('auditBaselinePick', 'auditBaselineIn');
el<HTMLDetailsElement>('auditBaselineOptions').ontoggle = () => updateBaseline(report(), answerSheet());
jsonInput('auditBaselineIn', async value => {
  baseline = parseRecognitionReport(value);
  status(`比較元の結果を${baseline.images.length}枚分読み込みました。`);
});
jsonInput('auditExamplesIn', async value => {
  await applyVerifiedLearning(parseRecognitionExamples(value));
  status('読み取り用データを適用しました。次の取り込みと、取り込み済みで未確定のサーヴァント名の照合に使います。');
});
jsonInput('auditTruthIn', async value => {
  const sheet = parseAnswerSheet(value);
  const additions = sheet.images.filter(image => {
    const existing = answers.get(image.sha);
    return !existing || (pendingScreens.has(image.sha) && !drafts.get(existing)?.size);
  });
  if (answers.size + additions.filter(image => !answers.has(image.sha)).length > 100)
    throw new Error('正解データは100枚まで読み込めます。');
  const updated = new Map<string, Trial>();
  const local = await readBrowserLearning();
  for (const image of additions) {
    const trial = trials.get(image.sha);
    const previousMode = answers.get(image.sha)?.split ?? (blankStarts.has(image.sha) ? 'holdout' : 'tuning');
    if (trial && image.split !== previousMode) {
      const pack = image.split === 'tuning' ? local : emptyLearning();
      updated.set(image.sha, await inspect(trial.capture.file, image.sha, trial.forced, pack));
    }
  }
  for (const image of additions) {
    answers.set(image.sha, image);
    pendingScreens.delete(image.sha);
    saveDraft(image);
  }
  for (const [sha, trial] of updated) trials.set(sha, trial);
  status(`正解データを${additions.length}枚分読み込みました。${sheet.images.length > additions.length ? ' 入力済みのスクショの正解は保持しました。' : ''}`);
  void readMaterialNames();
});
jsonInput('auditRefs', async value => {
  const gallery = validateServantReferences(value);
  const updated = new Map<string, Trial>();
  const local = await readBrowserLearning();
  let index = 0;
  for (const [sha, trial] of trials) {
    status(`顔の参照を使用して再解析中 ${++index} / ${trials.size}`);
    const independent = answers.get(sha)?.split === 'holdout' || (!answers.has(sha) && blankStarts.has(sha));
    updated.set(sha, await inspect(trial.capture.file, sha, trial.forced, independent ? emptyLearning() : local, gallery));
  }
  references = gallery;
  for (const [sha, trial] of updated) trials.set(sha, trial);
  status(`顔の参照を${references.centered.length + references.legacy.length}件読み込みました。`);
  void matchAtlasNames();
  void readMaterialNames();
});

const files = el<HTMLInputElement>('auditScreenshots');
files.onchange = () => {
  const images = [...(files.files ?? [])];
  files.value = '';
  void importScreens(images);
};
selected.onchange = render;
el<HTMLButtonElement>('auditPrev').onclick = () => {
  selected.selectedIndex--;
  render();
};
el<HTMLButtonElement>('auditNext').onclick = () => {
  selected.selectedIndex++;
  render();
};
el<HTMLButtonElement>('auditZoomClose').onclick = () => el<HTMLDialogElement>('auditZoom').close();
toggleRead.onchange = render;
actual.onchange = () => {
  const screen = actual.value;
  if (!selected.value || !isVerificationScreen(screen)) {
    render();
    return;
  }
  const previous = answers.get(selected.value);
  if (!previous && answers.size >= 100) {
    status('正解データは100枚までです。続きは新しい検証画面で入力してください。');
    render();
    return;
  }
  if (previous && previous.screen !== screen && (previous.cards.length || drafts.get(previous)?.size) &&
      !confirm('画面種別を変更すると、このスクショの入力済みの正解が消えます。変更しますか？')) {
    render();
    return;
  }
  if (!previous || previous.screen !== screen)
    answers.set(selected.value, {sha: selected.value, screen, split: previous?.split ?? (blankStarts.has(selected.value) ? 'holdout' : 'tuning'), missed: 0, cards: []});
  pendingScreens.delete(selected.value);
  const answer = answers.get(selected.value);
  if (answer) saveDraft(answer);
  render();
  const trial = trials.get(selected.value);
  if (trial && answer && screen !== trial.capture.screen) void reread(trial, answer, screen);
};
split.onchange = async () => {
  const answer = answers.get(selected.value);
  const trial = trials.get(selected.value);
  if (!answer || !trial) return;
  const mode = split.value as ReferenceSplit;
  const discard = mode === 'holdout' && (answer.cards.length || drafts.get(answer)?.size);
  if (discard) {
    if (!confirm('空欄から精度を測るため、この画像の入力済み内容を消去します。切り替えますか？')) {
      split.value = answer.split;
      return;
    }
  }
  await reread(trial, answer, trial.forced, mode, Boolean(discard));
};
missed.onchange = () => {
  const answer = answers.get(selected.value);
  if (answer) {
    if (!missed.checkValidity()) { missed.reportValidity(); missed.value = String(answer.missed); }
    else {
      answer.missed = Number(missed.value);
      pendingScreens.delete(answer.sha);
      saveDraft(answer);
    }
  }
  updateSummary();
};
async function reread(trial: Trial, answer: Answer, forced: VerificationScreen | null,
  mode = answer.split, discard = false) {
  if (busy) return;
  setBusy(true);
  status('画像を読み直しています…');
  try {
    const local = mode === 'tuning' ? await readBrowserLearning() : emptyLearning();
    trials.set(answer.sha, await inspect(trial.capture.file, answer.sha, forced, local));
    if (discard) {
      answer.cards = [];
      drafts.delete(answer);
    }
    answer.split = mode;
    saveDraft(answer);
    status('画像を読み直しました。');
    if (answer.screen === 'items') void readMaterialNames();
    else void suggestNames();
  } catch (error) {
    status(errorMessage(error));
  } finally {
    setBusy(false);
    render();
  }
}
el<HTMLButtonElement>('auditRetry').onclick = () => {
  const trial = trials.get(selected.value), answer = answers.get(selected.value);
  if (trial && answer) void reread(trial, answer, answer.screen);
};
el<HTMLButtonElement>('auditApplyAnswers').onclick = async () => {
  const images = usableAnswers();
  if (busy || !images.length) return;
  const output = el('auditApplyStatus');
  output.hidden = false;
  setBusy(true);
  let used = 0, cards = 0;
  try {
    output.textContent = '正解と画像を照合しています…';
    const pack = emptyLearning();
    for (const answer of images) {
      const {capture} = trials.get(answer.sha)!;
      const source = capture.screen === answer.screen ? capture
        : await inspectScreenshot(capture.file, answer.sha, emptyLearning(), answer.screen);
      const accepted = learnVerifiedCapture(source, answer, pack);
      if (accepted) { used++; cards += accepted; }
    }
    if (!used) throw new Error('正解の位置と一致するカードを見つけられませんでした。');
    await applyVerifiedLearning(pack);
    output.textContent = `${used}枚・${cards}件の正解から読み取り用データを登録しました。次の取り込みと、取り込み済みで未確定のサーヴァント名の照合に使います。`;
  } catch (error) {
    output.textContent = errorMessage(error);
  } finally {
    setBusy(false);
    render();
  }
};
el<HTMLButtonElement>('auditTruthOut').onclick = () => downloadJson(answerSheet(), 'fgo-reading-answers.json');
el<HTMLButtonElement>('auditReportOut').onclick = () => downloadJson(report(), 'fgo-reading-results.json');
el<HTMLButtonElement>('auditSummaryOut').onclick = () => {
  const observed = report(), expected = answerSheet();
  const result = compareSkillScreens(observed, expected);
  downloadJson(baseline ? {...result, previousVersion: compareWithBaseline(baseline, observed, expected)} : result,
    'fgo-reading-comparison.json');
};
render();
