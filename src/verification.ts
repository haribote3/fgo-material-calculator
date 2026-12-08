import { downloadJson, imageDigest } from './local-references.js';
import { isId } from './recognition-core.js';
import { emptyServantReferences, validateServantReferences } from './servant-references.js';
import { materialNameCandidates, startMaterialNameOcr } from './material-name-ocr.js';
import { AtlasData } from './workflow-data.js';
import { emptyLearning, inspectScreenshot, type Capture } from './workflow-images.js';
import type { SkillLevel } from './skill-core.js';
import {
  alignCards, compareSkillScreens, isVerificationScreen, parseAnswerSheet, regionKey, verificationSlots,
  type AnswerSheet, type RecognitionReport, type ReferenceSplit, type VerificationScreen,
} from './verification-core.js';

type Answer = AnswerSheet['images'][number];
type CardAnswer = Answer['cards'][number];
type Observation = RecognitionReport['images'][number];
type Trial = {capture: Capture; forced: VerificationScreen | null; sameImageReferences: boolean};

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
const trials = new Map<string, Trial>();
const answers = new Map<string, Answer>();
const names = new Map<string, string>();
const materialNames = new Map<string, string>();
let references = emptyServantReferences();
let busy = false;

function setBusy(running: boolean) {
  busy = running;
  for (const id of ['auditScreenshots','auditTruthPick','auditRefPick','auditRetry'])
    el<HTMLInputElement | HTMLButtonElement>(id).disabled = running;
}
function pick(id: string, input: string) {
  el<HTMLButtonElement>(id).onclick = () => el<HTMLInputElement>(input).click();
}

function* observations(): Generator<Observation> {
  for (const {capture, forced} of trials.values()) {
    const screen = isVerificationScreen(capture.screen) ? capture.screen : null;
    const cards: Observation['cards'] = [];
    if (screen) {
      for (const row of capture.rows) {
        if (!row.bounds) continue;
        const ids = row.screen === 'items' ? row.materialCandidateIds : row.candidateIds;
        const candidates = [...new Set([...(row.code ? [row.code] : []), ...(ids ?? [])])].slice(0, 3);
        const base = {bounds: row.bounds, candidates};
        cards.push(row.screen === 'items'
          ? {...base, item: row.code || null, count: row.count ?? row.countCandidate ?? null}
          : {...base, servant: row.code || null, levels: row.readLevels ?? row.values});
      }
    }
    yield {sha: capture.sha, screen, forced: forced !== null, cards};
  }
}
function report(): RecognitionReport {
  return {kind: 'fgo-skill-predictions', schemaVersion: 1, images: [...observations()]};
}
function answerSheet(): AnswerSheet {
  return {kind: 'fgo-skill-truth', schemaVersion: 1, images: [...answers.values()]};
}

function updateSummary() {
  const host = el('auditSummary');
  const expected = answerSheet(), observed = report();
  el<HTMLButtonElement>('auditTruthOut').disabled = !expected.images.length;
  el<HTMLButtonElement>('auditReportOut').disabled = !observed.images.length;
  el<HTMLButtonElement>('auditSummaryOut').disabled = !expected.images.length || !observed.images.length;
  if (!observed.images.length || !expected.images.length) {
    host.replaceChildren(node('p', '画像を選び、写っている画面を指定すると比較できます。'));
    return;
  }
  const outcome = compareSkillScreens(observed, expected);
  const sections = Object.entries(outcome.splits).filter(([, counts]) => counts.images > 0).map(([key, counts]) => {
    const section = node('div', '', 'audit-summary-table');
    const heading = key === 'holdout' ? '認識精度を測る画像' : '読み取りを調整する画像';
    section.append(node('h3', heading));
    const table = node('table');
    const header = node('tr');
    for (const cell of ['項目', '合っていた', '違っていた', '読めなかった', '未入力'])
      header.append(node('th', cell));
    const head = node('thead');
    head.append(header);
    const body = node('tbody');
    const results = [
      ['サーヴァント名', counts.servant], ['スキルレベル', counts.levels],
      ['素材名', counts.material], ['所持数', counts.quantities],
    ] as const;
    for (const [name, s] of results.filter(([, score]) => Object.values(score).some(Boolean))) {
      const row = node('tr');
      for (const value of [name, s.correct, s.wrong, s.blank, s.unlabeled]) row.append(node('td', String(value)));
      body.append(row);
    }
    table.append(head, body);
    section.append(table, node('p', [
      counts.top3Correct ? `サーヴァント名が上位3候補にあった件数 ${counts.top3Correct}` : '',
      counts.materialTop3Correct ? `素材名が上位3候補にあった件数 ${counts.materialTop3Correct}` : '',
      `読み取り一覧に出なかったカード ${counts.missed}件`,
      counts.falseDetections ? `カード以外の検出 ${counts.falseDetections}件` : '',
      counts.unmatchedTruth ? `正解カードとの対応なし ${counts.unmatchedTruth}件` : '',
      counts.unmatchedPredictions ? `正解データのない検出 ${counts.unmatchedPredictions}件` : '',
      counts.missingImages ? `認識結果のないスクショ ${counts.missingImages}枚` : '',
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
  updateSummary();
}

function pictureCard(row: Capture['rows'][number], answer?: Answer, recorded?: CardAnswer) {
  const card = node('article', '', 'panel audit-card');
  if (!row.bounds) return card;
  const bounds = recorded?.bounds ?? row.bounds;
  const item = row.screen === 'items';
  const knownNames = item ? materialNames : names;
  const preview = node('img');
  preview.src = row.preview;
  preview.alt = `${row.row + 1}行 ${row.column + 1}列のカード`;
  const identity = node('div', '', 'audit-field');
  identity.append(node('p', `${row.row + 1}行 ${row.column + 1}列`));
  const name = node('input');
  name.type = 'text';
  name.setAttribute('list', item ? 'auditMaterials' : 'auditNames');
  name.placeholder = item ? '素材名を入力' : '名前・図鑑番号';
  let currentId = recorded ? ('item' in recorded ? recorded.item : recorded.servant) : null;
  if (currentId) {
    const known = knownNames.get(currentId) ?? '';
    name.value = item ? known : `${currentId} ${known}`.trimEnd();
  }
  const rejected = node('input');
  rejected.type = 'checkbox';
  rejected.checked = recorded?.falseDetection ?? false;
  const rejectLabel = node('label');
  rejectLabel.append(rejected, 'カードではない');
  identity.append(label(item ? '画像に写っている素材名' : '画像に写っているサーヴァント', name), rejectLabel);

  const values = node('div', '', 'audit-levels');
  const quantity = node('input');
  quantity.type = 'number';
  quantity.min = '0';
  quantity.step = '1';
  quantity.inputMode = 'numeric';
  quantity.placeholder = '0以上の整数';
  quantity.value = String(recorded && 'count' in recorded ? recorded.count ?? '' : '');
  const slots = item ? [] : Array.from({length: verificationSlots(row.screen)}, (_, i) => {
    const select = node('select');
    select.append(new Option('未入力', ''), new Option('未開放（－）', '0'));
    for (let level = 1; level <= 10; level++) select.append(new Option(`Lv.${level}`, String(level)));
    select.value = String(recorded && 'levels' in recorded ? recorded.levels[i] ?? '' : '');
    values.append(label(`画像のスキル ${i + 1}枠目`, select));
    return select;
  });
  if (item) values.append(label('画像に写っている所持数', quantity));

  const active = !!answer && answer.screen === row.screen;
  const update = () => {
    name.disabled = !active || rejected.checked;
    rejected.disabled = !active;
    quantity.disabled = !active || rejected.checked;
    for (const slot of slots) slot.disabled = !active || rejected.checked;
  };
  const commit = () => {
    if (!answer || !active) return;
    const id = rejected.checked ? null : currentId;
    const common = {bounds, falseDetection: rejected.checked};
    if (item) {
      const raw = quantity.value;
      const count = raw === '' || rejected.checked ? null : Number(raw);
      const valid = !quantity.validity.badInput && (count === null || (/^\d+$/.test(raw) && Number.isSafeInteger(count)));
      quantity.setCustomValidity(valid || rejected.checked ? '' : '所持数は0以上の整数で入力してください。');
      if (!valid && !rejected.checked) quantity.reportValidity();
      cardLabel(answer, {...common, item: id, count: valid ? count : null});
    } else {
      cardLabel(answer, {...common, servant: id,
        levels: slots.map(slot => rejected.checked || !slot.value ? null : Number(slot.value) as SkillLevel)});
    }
    update();
  };
  name.onchange = () => {
    const value = name.value.normalize('NFKC').trim();
    const numeric = item ? undefined : value.match(/^([1-9]\d*)(?=\s|$)/)?.[1];
    const matches = [...knownNames].filter(([, entry]) => entry.normalize('NFKC') === value);
    const id = numeric ?? (matches.length === 1 ? matches[0][0] : null);
    currentId = isId(id) ? id : null;
    const message = item ? '素材名を候補から選んでください。' : '候補から選ぶか、図鑑番号を入力してください。';
    name.setCustomValidity(!value || currentId ? '' : message);
    if (!name.validity.valid) name.reportValidity();
    commit();
  };
  rejected.onchange = commit;
  quantity.onchange = commit;
  for (const slot of slots) slot.onchange = commit;
  update();
  card.append(preview, identity, values);
  if (toggleRead.checked) {
    if (row.screen === 'items') {
      const id = row.code || row.materialCandidateIds?.[0];
      const count = row.count ?? row.countCandidate;
      card.append(node('p', `読み取り結果　素材名：${id ? materialNames.get(id) ?? '名前を取得できませんでした' : '読めませんでした'}　所持数：${count == null ? '読めませんでした' : numberFormat.format(count)}`, 'audit-readout'));
    } else {
      const id = row.code || row.candidateIds?.[0];
      const levels = (row.readLevels ?? row.values).map(level => level === null ? '読めませんでした' : level === 0 ? '－' : String(level));
      card.append(node('p', `読み取り結果　${id ? `No.${id} ${names.get(id) ?? ''}`.trim() : 'サーヴァント名を読めませんでした'}　${levels.join(' / ')}`, 'audit-readout'));
    }
  }
  return card;
}

function render() {
  const current = trials.get(selected.value);
  el('auditReview').hidden = !current;
  if (current) {
    const {capture} = current;
    el<HTMLImageElement>('auditPreview').src = capture.preview;
    const answer = answers.get(capture.sha);
    actual.value = answer?.screen ?? '';
    split.value = answer?.split ?? 'holdout';
    missed.value = String(answer?.missed ?? 0);
    split.disabled = missed.disabled = !answer;
    el<HTMLButtonElement>('auditRetry').disabled = !answer || busy;
    const rows = capture.rows.flatMap(row => row.bounds ? [{row, bounds: row.bounds}] : []);
    const text = [
      isVerificationScreen(capture.screen) ? `${screenNames[capture.screen]}でカードを${rows.length}件読み取りました` : '写っている画面を判定できませんでした',
      current.forced ? '選んだ画面として読み直しました' : '',
      current.sameImageReferences ? '同じスクショ由来の顔参照を除外済み' : '',
      !answer ? '画像に写っている画面を選ぶと入力できます' :
        rows.length && capture.screen !== answer.screen ? '選んだ画面として読み直すと入力できます' : '',
    ].filter(Boolean);
    el('auditDetection').textContent = text.join(' ／ ');
    el('auditMaterialStatus').hidden = capture.screen !== 'items' || !el('auditMaterialStatus').textContent;
    if (answer && capture.screen === answer.screen) {
      const pairs = alignCards(rows, answer.cards);
      for (const item of rows) {
        const collides = answer.cards.some(card => regionKey(card.bounds) === regionKey(item.bounds));
        if (!pairs.has(item) && !collides) {
          const common = {bounds: item.bounds, falseDetection: false};
          const current: CardAnswer = answer.screen === 'items'
            ? {...common, item: null, count: null}
            : {...common, servant: null, levels: Array(verificationSlots(answer.screen)).fill(null)};
          if (answer.cards.length < 100) {
            answer.cards.push(current);
            pairs.set(item, current);
          }
        }
      }
      el('auditCards').replaceChildren(...rows.map(item => pictureCard(item.row, pairs.has(item) ? answer : undefined, pairs.get(item))));
    } else {
      el('auditCards').replaceChildren(...rows.map(item => pictureCard(item.row)));
    }
  }
  updateSummary();
}

const atlas = new AtlasData();
let namesStarted = false;
async function suggestNames() {
  if (namesStarted) return;
  namesStarted = true;
  try {
    const people = await atlas.servantList();
    for (const {id, name} of people) names.set(id, name);
    el('auditNames').replaceChildren(...people.map(({id, name}) => new Option(name, `${id} ${name}`)));
  } catch {
    namesStarted = false;
  }
}

type ItemRow = Extract<Capture['rows'][number], {screen: 'items'}>;
const scannedMaterialNames = new WeakSet<ItemRow>();
let materialScanRunning = false;
async function readMaterialNames() {
  const rows = [...trials.values()].flatMap(({capture}) =>
    capture.rows.filter((row): row is ItemRow => row.screen === 'items'));
  if (!rows.length || materialScanRunning) return;
  const pending = rows.filter(row => row.namePreview && !row.code && !scannedMaterialNames.has(row));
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
    for (const {id, name} of items) materialNames.set(id, name);
    const distinctNames = new Set(items.map(({name}) => name));
    el('auditMaterials').replaceChildren(...[...distinctNames].map(name => new Option(name)));
    if (pending.length) {
      const matchName = materialNameCandidates(items);
      inform('画像から素材名を読み取っています…');
      worker = await startMaterialNameOcr();
      for (const row of pending) {
        const {data} = await worker.recognize(row.namePreview!);
        row.materialCandidateIds = matchName(data.text, data.confidence);
        scannedMaterialNames.add(row);
      }
    }
    inform('');
  } catch {
    failed = true;
    inform('素材名の読み取りを利用できませんでした。所持数は確認できます。');
  } finally {
    if (worker) await worker.terminate().catch(() => {});
    materialScanRunning = false;
    if (!el('auditCards').contains(document.activeElement)) render();
    else updateSummary();
    if (!failed) void readMaterialNames();
  }
}

async function inspect(file: File, sha: string, forced: VerificationScreen | null, gallery = references): Promise<Trial> {
  const pack = emptyLearning();
  pack.servants = gallery.centered.filter(ref => ref.sourceSha256 !== sha);
  pack.legacyServants = gallery.legacy.filter(ref => ref.sourceSha256 !== sha);
  const sameImageReferences = pack.servants.length !== gallery.centered.length ||
    pack.legacyServants.length !== gallery.legacy.length;
  const capture = await inspectScreenshot(file, sha, pack, forced ?? undefined);
  return {capture, forced, sameImageReferences};
}

async function importScreens(files: File[]) {
  if (busy || !files.length) return;
  setBusy(true);
  const messages: string[] = [];
  let added = 0;
  try {
    for (const [i, file] of files.entries()) {
      status(`読み取り中 ${i + 1} / ${files.length}`);
      try {
        if (trials.size >= 100) throw new Error('検証画面に読み込めるスクショは100枚までです。');
        if (file.size > 40 * 1024 * 1024) throw new Error('40 MiBを超えています。');
        const sha = await imageDigest(file);
        if (trials.has(sha)) continue;
        trials.set(sha, await inspect(file, sha, null));
        selected.append(new Option(file.name, sha));
        if (added++ === 0) selected.value = sha;
      } catch (error) {
        messages.push(`${file.name}：${errorMessage(error)}`);
      }
    }
  } finally {
    setBusy(false);
    status([`${added}枚を追加しました。`, ...messages].join(' '));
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
jsonInput('auditTruthIn', async value => {
  const sheet = parseAnswerSheet(value);
  const additions = sheet.images.filter(image => !answers.has(image.sha));
  if (answers.size + additions.length > 100) throw new Error('正解データは100枚まで読み込めます。');
  for (const image of additions) answers.set(image.sha, image);
  status(`正解データを${additions.length}枚分読み込みました。${sheet.images.length > additions.length ? ' 入力済みのスクショの正解は保持しました。' : ''}`);
});
jsonInput('auditRefs', async value => {
  const gallery = validateServantReferences(value);
  const updated = new Map<string, Trial>();
  let index = 0;
  for (const [sha, trial] of trials) {
    status(`顔の参照を使用して再解析中 ${++index} / ${trials.size}`);
    updated.set(sha, await inspect(trial.capture.file, sha, trial.forced, gallery));
  }
  references = gallery;
  for (const [sha, trial] of updated) trials.set(sha, trial);
  status(`顔の参照を${references.centered.length + references.legacy.length}件読み込みました。`);
  void readMaterialNames();
});

const files = el<HTMLInputElement>('auditScreenshots');
files.onchange = () => {
  const images = [...(files.files ?? [])];
  files.value = '';
  void importScreens(images);
};
selected.onchange = render;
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
  if (previous && previous.screen !== screen && previous.cards.length &&
      !confirm('画面種別を変更すると、このスクショの入力済みの正解が消えます。変更しますか？')) {
    render();
    return;
  }
  if (!previous || previous.screen !== screen)
    answers.set(selected.value, {sha: selected.value, screen, split: previous?.split ?? 'holdout', missed: 0, cards: []});
  render();
};
split.onchange = () => {
  const answer = answers.get(selected.value);
  if (answer) answer.split = split.value as ReferenceSplit;
  updateSummary();
};
missed.onchange = () => {
  const answer = answers.get(selected.value);
  if (answer) {
    if (!missed.checkValidity()) { missed.reportValidity(); missed.value = String(answer.missed); }
    else answer.missed = Number(missed.value);
  }
  updateSummary();
};
el<HTMLButtonElement>('auditRetry').onclick = async () => {
  const trial = trials.get(selected.value), answer = answers.get(selected.value);
  if (!trial || !answer || busy) return;
  setBusy(true);
  try {
    trials.set(answer.sha, await inspect(trial.capture.file, answer.sha, answer.screen));
    status('選んだ画面として読み直しました。');
    if (answer.screen === 'items') void readMaterialNames();
    else void suggestNames();
  } catch (error) {
    status(errorMessage(error));
  } finally {
    setBusy(false);
    render();
  }
};
el<HTMLButtonElement>('auditTruthOut').onclick = () => downloadJson(answerSheet(), 'fgo-reading-answers.json');
el<HTMLButtonElement>('auditReportOut').onclick = () => downloadJson(report(), 'fgo-reading-results.json');
el<HTMLButtonElement>('auditSummaryOut').onclick = () =>
  downloadJson(compareSkillScreens(report(), answerSheet()), 'fgo-reading-comparison.json');
render();
