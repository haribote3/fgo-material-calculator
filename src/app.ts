import { emptyPlan, isInventoryReviewItem, isSkillMaterial, materialOrder, type Individual, type Plan } from './material-core.js';
import { downloadJson, imageDigest } from './local-references.js';
import { isId } from './recognition-core.js';
import { AtlasData, applySkillReadings, atlasFaceCollectionNo, classifyFaceFilename, highestSkillLevels, newServant, readWorkflow, saveWorkflow, servantClassRank, servantDirectoryLabels, servantDisplayName, servantLabel, skillModes, slotCount, workflowPlan, type NamedEntry, type Result, type SkillMode, type SkillScope } from './workflow-data.js';
import { emptyLearning, faceIconReference, inspectScreenshot, keepFaceLearning, learnRow, loadLearning, mergeLearning, savedServantReferences, type Capture, type Reading } from './workflow-images.js';
import { reviewInWorker, smallReading } from './review-work.js';
import { applyVerifiedLearning, parseRecognitionExamples, readVerifiedLearning, verifiedServantUpdates } from './verification-learning.js';
import { emptyServantReferences, mergeServantReferences, validateServantReferences, type ServantReferences } from './servant-references.js';
import { combineMaterialNames, materialNameMatches, readMaterialName, startMaterialNameOcr } from './material-name-ocr.js';
import { atlasFaceCacheReady, atlasFaceGalleryInWorker } from './atlas-face-gallery.js';
import { loadAtlasClassIcons, type AtlasClassIcon } from './servant-class.js';
import { loadMaterialIcons, matchMaterialIcon } from './atlas-material-icons.js';
import type { Reference } from './recognition-core.js';
import type { SkillLevel } from './skill-core.js';
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, label = '', className = '') => {
  const e = document.createElement(tag);
  e.textContent = label;
  if (className)
    e.className = className;
  return e;
};
const on = (id: string, event: string, fn: EventListener) => el(id).addEventListener(event, fn);
function button(text: string, run: () => void, style = 'secondary') {
  const b = node('button', text, style);
  b.type = 'button';
  b.addEventListener('click', run);
  return b;
}
function labelled(name: string, control: HTMLElement) {
  const label = node('label', '', 'label-wrap');
  control.setAttribute('aria-label', name);
  label.append(node('span', name), control);
  return label;
}
const setStatus = (id: string, text: string, error = false) => { const e = el(id); e.textContent = text; e.classList.toggle('error', error); };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const numberFormat = new Intl.NumberFormat('ja-JP');
const fmt = (value: number | null) => value === null ? '' : numberFormat.format(value);
const readNumber = (value: string): number | null => {
  if (!value.trim())
    return null;
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n))
    throw new Error('0以上の整数を入力してください。');
  return n;
};
const modeLabel = { normal: '通常スキル', append: 'アペンドスキル' };
const scopeLabels = {normal: '通常スキルのみ', append: 'アペンドスキルのみ', both: '通常スキルとアペンドスキル'};
const types = { normal: '通常スキル', append: 'アペンドスキル', items: '素材所持数' } as const;
const modeOf = (row: Reading): SkillMode => row.screen === 'normal' ? 'normal' : 'append';
const levels = Array.from({ length: 10 }, (_, i) => i + 1);
function levelSelect(value: number | null, locked = false, unknown = false) {
  const select = node('select');
  if (unknown) select.append(new Option('未読', ''));
  if (locked) select.append(new Option('－', '0'));
  select.append(...levels.map(l => new Option(`Lv.${l}`, String(l))));
  select.value = value === null && unknown ? '' : String(locked ? value ?? 1 : value || 1);
  return select;
}
const atlas = new AtlasData();
const people = new Map<string, string>(), materials = new Map<string, string>();
const itemDirectory = new Map<string, NamedEntry>();
const peopleLabels = new Map<string, string>();
const peopleClasses = new Map<string, string>();
const captures = new Map<string, Capture>();
const captureRetryErrors = new WeakMap<Capture, string>();
let retryingCapture: Capture | undefined;
const excluded = new Set<string>();
const removedServants = new Set<string>();
const stockOverrides = new Set<string>();
let appliedRows = new WeakSet<Reading>();
let scopeChoice: SkillScope | 'auto' = 'auto', savedScope: SkillScope | undefined, resultScope: SkillScope = 'normal';
let shortageOnly = false, resultSort: 'material' | 'shortage' = 'material';
let reviewEpoch = 0, backgroundReview = Promise.resolve(), reviewScheduled = false;
let servantRefreshPending = false, servantRefreshRunning = false;
let atlasFaces: Reference[] = [], atlasPeople: NamedEntry[] = [];
let atlasClasses: Record<string, string> = {};
let atlasClassIcons: AtlasClassIcon[] = [];
let atlasFaceRequest: AbortController | undefined, atlasFacesStarted = false, atlasFacesPartial = false;
let atlasFaceMessage = '', atlasFaceRetryNeeded = false;
const atlasFacePreference = 'fgo-preload-atlas-faces';
const pendingEdits = new Map<string, Reading>();
let learning = emptyLearning(), plan: Plan = emptyPlan(), result: Result | null = null;
let verifiedLearning = emptyLearning();
const recognitionLearning = () => mergeLearning(verifiedLearning, learning);
async function refreshVerifiedLearning() {
  verifiedLearning = await readVerifiedLearning().catch(() => emptyLearning());
  return recognitionLearning();
}
let selected = '', revision = 0, saving: Promise<void> = Promise.resolve(), calculating = false, intake = false, ready = false;
let view = 'import', nextPickerReview = false, manualIndex = 0;
type ReviewKind = 'servant' | 'normal' | 'append' | 'items';
let reviewKind: ReviewKind = 'servant';
const reviewChanges = new Map<ReviewKind, {pending: Set<string>; added: Set<string>}>();
const views = ['import', 'review', 'goals', 'results'];
const allRows = () => [...captures.values()].flatMap(c => c.rows).filter(r => !excluded.has(r.key));
const recognizedCode = (row: Reading) => row.code || row.suggestedCode || '';
const firstNameCandidate = (row: Reading) => row.screen === 'items' ? row.materialCandidateIds?.[0] : row.candidateIds?.[0];
const picks = el<HTMLInputElement>('screenshots');
const editor = el<HTMLDialogElement>('rowEditor');
const settings = el<HTMLDialogElement>('preferences');
const nameOf = (code: string, items = false) => (items ? materials : peopleLabels).get(code) ?? (items ? '素材名を確認' : 'サーヴァント名を確認');
async function loadDirectory(items: boolean) {
  const list = await (items ? atlas.itemList() : atlas.servantList());
  if (items) {
    for (const entry of list) {
      materials.set(entry.id, entry.name);
      itemDirectory.set(entry.id, entry);
    }
  } else {
    for (const entry of list) {
      people.set(entry.id, servantDisplayName(entry));
      if (entry.classLabel) peopleClasses.set(entry.id, entry.classLabel);
    }
    const labels = servantDirectoryLabels(list.map(entry => ({...entry, classLabel: entry.classLabel ?? atlasClasses[entry.id]})));
    for (const [id, label] of labels) peopleLabels.set(id, label);
  }
  return list;
}
function prefetch(ids: string[]) {
  if (ids.length) void atlas.prefetch(ids, atlasPeople).catch(() => {});
}
function automaticScope(): SkillScope {
  const modes = new Set(allRows().filter(row => row.screen !== 'items' && recognizedCode(row) && !removedServants.has(recognizedCode(row)) &&
    (row.verified || row.values.some(value => value !== null))).map(modeOf));
  return modes.size === 2 ? 'both' : modes.values().next().value ?? savedScope ??
    (plan.individuals.some(person => person.append.some(level => (level ?? 1) > 1) ||
      person.appendTargets.some(level => level !== 10)) ? 'both' : 'normal');
}
function syncScope() {
  const automatic = automaticScope();
  for (const id of ['reviewScope', 'goalScope']) {
    const select = el<HTMLSelectElement>(id);
    select.options[0].text = `自動（${scopeLabels[automatic]}）`;
    select.value = scopeChoice;
  }
}
function save(clearVerifiedLearning = false) {
  const snapshot = structuredClone(plan), references = learning, scope = savedScope;
  const resetVerified = clearVerifiedLearning ? (previous: unknown) => keepFaceLearning(loadLearning(previous)) : undefined;
  setStatus('saveStatus', '保存中…');
  saving = saving.catch(() => { }).then(() => saveWorkflow(snapshot, references, resetVerified, scope));
  const current = saving;
  current.then(() => { if (current === saving)
    setStatus('saveStatus', '自動保存済み'); }, () => { if (current === saving)
    setStatus('saveStatus', '自動保存できませんでした。設定から計画を保存できます。', true); });
}
function queueReviewEdit(row: Reading) {
  pendingEdits.set(row.key, smallReading(row));
  if (reviewScheduled) return;
  reviewScheduled = true;
  backgroundReview = (async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    while (pendingEdits.size) {
      const epoch = reviewEpoch, edits = [...pendingEdits.values()];
      pendingEdits.clear();
      const rows = allRows().filter(reading => !reading.verified && !appliedRows.has(reading) &&
        (!reading.code || (reading.screen === 'items' ? reading.count === null : reading.values.some(value => value === null))));
      const output = await reviewInWorker({
        learning, verified: verifiedLearning, edits, pending: rows.map(smallReading),
        atlasFaces: edits.some(row => row.screen !== 'items') ? atlasFaces : undefined, atlasFacesPartial, atlasClasses, atlasClassIcons,
      });
      if (epoch !== reviewEpoch) continue;
      learning = output.learning;
      let changed = false;
      for (const [i, reading] of output.pending.entries()) {
        const target = rows[i];
        if (target.verified || appliedRows.has(target) || excluded.has(target.key)) continue;
        const keepName = target.nameVerified || (target.screen !== 'items' && !!recognizedCode(target));
        const code = keepName ? target.code : reading.code;
        changed ||= target.code !== code || target.count !== reading.count ||
          target.values.some((value, slot) => value !== reading.values[slot]);
        target.code = code;
        target.count = reading.count;
        target.values = reading.values;
        if (target.screen === 'items' && reading.screen === 'items') {
          const candidates = mergeItemCandidates(target.materialCandidateIds, reading.materialCandidateIds);
          changed ||= target.countCandidate !== reading.countCandidate;
          changed ||= candidates.join() !== (target.materialCandidateIds ?? []).join();
          target.countCandidate = reading.countCandidate;
          target.glyphs = reading.glyphs;
          target.materialCandidateIds = candidates;
        } else if (target.screen !== 'items' && reading.screen !== 'items') {
          if (!keepName) {
            changed ||= target.suggestedCode !== reading.suggestedCode ||
              (target.candidateIds ?? []).join() !== (reading.candidateIds ?? []).join();
            target.candidateIds = reading.candidateIds;
            target.suggestedCode = reading.suggestedCode;
            target.exactReference = reading.exactReference;
            target.atlasAnchor = reading.atlasAnchor;
          }
          target.readLevels = reading.readLevels;
          target.outlineScreen = reading.outlineScreen;
        }
      }
      save();
      if (changed) refreshReadingView();
      if (changed) prefetch(rows.filter(row => row.screen !== 'items').map(recognizedCode).filter(Boolean));
    }
  })().catch(() => setStatus('reviewStatus', '修正は保持しました。読み取り候補の更新に失敗しました。', true))
    .finally(() => { reviewScheduled = false; });
}
async function refreshLoadedServantNames() {
  if (!servantRefreshPending || servantRefreshRunning || intake) return;
  servantRefreshPending = false;
  servantRefreshRunning = true;
  renderFaceStatus();
  const epoch = reviewEpoch;
  try {
    await backgroundReview;
    const stored = await readVerifiedLearning().catch(() => verifiedLearning);
    if (epoch !== reviewEpoch) return;
    verifiedLearning = stored;
    const availableRows = allRows().filter(row => row.screen !== 'items' && row.portrait &&
      !row.verified && !row.nameVerified && !appliedRows.has(row) && !excluded.has(row.key));
    const rows = availableRows.filter(row => !recognizedCode(row));
    if (!rows.length) return;
    const snapshot = rows.map(smallReading);
    const classContext = availableRows.filter(row => row.screen !== 'items' && (row.atlasAnchor || row.code) && recognizedCode(row)).map(smallReading);
    const {pending} = await reviewInWorker({
      learning, verified: verifiedLearning, edits: [], pending: snapshot, servantNamesOnly: true, atlasFaces, atlasFacesPartial, atlasClasses, atlasClassIcons,
      classContext,
    });
    if (epoch !== reviewEpoch) return;
    let changed = false;
    for (const [i, row] of rows.entries()) {
      const previous = snapshot[i], update = pending[i];
      if (row.screen === 'items' || update.screen === 'items' || previous.screen === 'items' ||
          row.verified || row.nameVerified || appliedRows.has(row) || excluded.has(row.key)) continue;
      if (row.code !== previous.code || row.suggestedCode !== previous.suggestedCode ||
          (row.candidateIds ?? []).join() !== (previous.candidateIds ?? []).join()) continue;
      changed ||= row.code !== update.code || row.suggestedCode !== update.suggestedCode ||
        (row.candidateIds ?? []).join() !== (update.candidateIds ?? []).join();
      row.code = update.code;
      row.suggestedCode = update.suggestedCode;
      row.candidateIds = update.candidateIds;
      row.exactReference = update.exactReference;
      row.atlasAnchor = update.atlasAnchor;
    }
    if (changed) {
      refreshReadingView();
      prefetch(rows.map(recognizedCode).filter(code => code && !removedServants.has(code)));
    }
  } catch {
    setStatus('reviewStatus', '登録した顔見本で名前を更新できませんでした。', true);
  } finally {
    servantRefreshRunning = false;
    renderFaceStatus();
    if (servantRefreshPending) void refreshLoadedServantNames();
  }
}
function renderFaceStatus() {
  const checking = !atlasFaceRequest && servantRefreshRunning && atlasFaces.length;
  const message = [atlasFaceMessage, checking ? 'スクショのサーヴァント名を照合中…' : ''].filter(Boolean).join(' ');
  for (const id of ['atlasFaceStatus', 'importAtlasFaceStatus']) {
    setStatus(id, message, atlasFaceRetryNeeded);
    el(id).hidden = !message || id === 'atlasFaceStatus' && reviewKind === 'items';
  }
  el('atlasFaceRetry').hidden = reviewKind === 'items' || !atlasFaceRetryNeeded;
  const prepare = el<HTMLButtonElement>('prepareAtlasFaces');
  prepare.disabled = !!atlasFaceRequest || !!atlasFaces.length && !atlasFaceRetryNeeded;
  prepare.textContent = atlasFaceRequest ? '顔見本を準備中' : atlasFaceRetryNeeded ? '顔見本を再取得' :
    atlasFaces.length ? '顔見本を準備済み' : '顔見本を先に準備';
  if (editor.open) refreshEditorName?.();
}
function atlasFaceStatus(message: string, retry = false) {
  atlasFaceMessage = message;
  atlasFaceRetryNeeded = retry;
  renderFaceStatus();
}
function applyAtlasFaces(references: Reference[], partial: boolean) {
  atlasFaces = references;
  atlasFacesPartial = partial;
  servantRefreshPending = true;
  void refreshLoadedServantNames();
}
async function loadAtlasFaces() {
  if (atlasFaceRequest) return;
  try { localStorage.setItem(atlasFacePreference, 'true'); } catch { /* Browsers may block storage. */ }
  atlasFacesStarted = true;
  const request = new AbortController();
  const classRequest = new AbortController();
  const classTimeout = setTimeout(() => classRequest.abort(), 10000);
  const classes = atlasClassIcons.length ? Promise.resolve(atlasClassIcons) : loadAtlasClassIcons(classRequest.signal).catch(() => []);
  atlasFaceRequest = request;
  atlasFaceStatus('Atlas Academyの顔見本を準備中…');
  try {
    const result = await atlasFaceGalleryInWorker(({finished,total,people:directory}) => {
      if (request.signal.aborted) return;
      if (directory?.length) {
        atlasPeople = directory;
        atlasClasses = Object.fromEntries(directory.flatMap(entry => entry.classLabel ? [[entry.id, entry.classLabel]] : []));
        for (const entry of directory) {
          if (!people.has(entry.id)) people.set(entry.id, servantDisplayName(entry));
        }
        for (const [id, label] of servantDirectoryLabels(directory)) {
          if (!peopleClasses.has(id)) peopleLabels.set(id, label);
        }
        refreshReviewIndicators();
      }
      atlasFaceStatus(`Atlas Academyの顔見本を取得中 ${fmt(finished)} / ${fmt(total)}`);
    }, request.signal);
    const icons = await classes;
    if (request.signal.aborted) return;
    atlasClassIcons = icons;
    atlasFaceStatus(result.missing ? `顔見本${fmt(result.missing)}枚を取得できませんでした。` :
      'Atlas Academyの顔見本を読み込みました。', !!result.missing);
    applyAtlasFaces(result.references, result.partial);
  } catch (error) {
    if (!request.signal.aborted) atlasFaceStatus(errorText(error), true);
  } finally {
    clearTimeout(classTimeout);
    classRequest.abort();
    if (atlasFaceRequest === request) atlasFaceRequest = undefined;
    renderFaceStatus();
  }
}
function matchAtlasFaces(rows = allRows()) {
  if (!rows.some(row => row.screen !== 'items' && row.portrait && !row.code && !row.verified)) return;
  if (atlasFaces.length) servantRefreshPending = true;
  else if (!atlasFacesStarted) void loadAtlasFaces();
}
function dirty(clearVerifiedLearning = false) { revision++; result = null; save(clearVerifiedLearning); }
function refreshReadingView() {
  if (editor.open) refreshEditorName?.();
  if (view === 'review') showReview();
  else refreshReviewIndicators();
  if (view === 'goals' && !el('goals').contains(document.activeElement)) renderGoals();
}
function showView(target: string) {
  const previous = view;
  view = views.includes(target) ? target : 'import';
  if (location.hash !== `#${view}`)
    history.replaceState(null, '', `#${view}`);
  for (const page of views)
    el(page).hidden = page !== view;
  for (const link of document.querySelectorAll<HTMLElement>('[data-view]')) {
    if (link.dataset.view === view)
      link.setAttribute('aria-current', 'page');
    else
      link.removeAttribute('aria-current');
  }
  if (view === 'review')
    showReview();
  if (view === 'goals') {
    renderGoals();
    prefetch(plan.individuals.map(person => person.collectionNo));
    if (plan.individuals.length || allRows().some(row => row.screen !== 'items' && recognizedCode(row)))
      void loadDirectory(false).then(() => { if (view === 'goals' && !el('goals').contains(document.activeElement))
        renderGoals(); }).catch(() => { });
  }
  if (view === 'results')
    renderResults();
  if (previous !== view) window.scrollTo(0, 0);
}
function chooseFiles(review = false) { if (!ready || intake)
  return; nextPickerReview = review; picks.click(); }
function renderCaptures() {
  const cap = [...captures.values()];
  el('captures').replaceChildren(...cap.map(c => {
    const row = node('article', '', 'capture-row'), preview = node('img');
    preview.src = c.preview;
    preview.alt = '';
    const info = node('div');
    const kind = c.screen === 'exchange' ? 'append' : c.screen;
    info.append(node('div', c.file.name, 'capture-name'), node('p', c.message));
    if (c.screen && !c.rows.length) {
      const manual = button('画像を見て手入力', () => manualRow(c), 'quiet');
      manual.disabled = intake;
      info.append(manual);
    }
    const type = node('div', '', 'capture-type');
    const select = node('select');
    if (!kind) select.append(new Option('画面の種類を選ぶ', '', true, true));
    select.append(...Object.entries(types).map(([id, label]) => new Option(label, id)),
      new Option('自動判定で読み直す', 'auto'));
    select.setAttribute('aria-label', `${c.file.name}の画面種別`);
    select.dataset.capture = c.sha;
    select.value = kind ?? '';
    select.disabled = intake;
    select.onchange = () => void reconsider(c, select.value === 'auto' ? undefined : select.value as keyof typeof types);
    const error = captureRetryErrors.get(c);
    const status = node('p', retryingCapture === c ? '読み直し中…' : error ?? '', `status${error ? ' error' : ''}`);
    status.setAttribute('role', 'status');
    type.append(select, status);
    row.append(preview, info, type);
    const remove = button('削除', () => { captures.delete(c.sha); renderCaptures(); refreshReviewIndicators(); }, 'quiet');
    remove.disabled = intake;
    row.append(remove);
    return row;
  }));
  const showResults = el<HTMLButtonElement>('openReview'), hasResults = allRows().length > 0;
  showResults.hidden = !cap.length && !intake;
  showResults.disabled = !hasResults || intake;
  const summary = el('intakeSummary');
  const completed = cap.filter(c => c.rows.length > 0).length;
  summary.hidden = !cap.length || intake;
  summary.textContent = [`読み取り完了 ${completed}枚`,
    completed < cap.length ? `要確認 ${cap.length - completed}枚` : ''].filter(Boolean).join(' ／ ');
  el<HTMLButtonElement>('pick').disabled = intake || !ready;
  el<HTMLButtonElement>('deleteSaved').disabled = intake;
}
async function reconsider(c: Capture, screen?: keyof typeof types) {
  if (intake)
    return;
  intake = true;
  retryingCapture = c;
  captureRetryErrors.delete(c);
  renderCaptures();
  try {
    const capture = await inspectScreenshot(c.file, c.sha, await refreshVerifiedLearning(), screen, true, {recoverSkillDigits:true});
    if (!capture.rows.length) {
      captureRetryErrors.set(c, '読み直せませんでした。');
      if (!c.rows.length && screen) {
        c.screen = screen;
        c.message = capture.message;
      }
      return;
    }
    if (editor.open) {
      captureRetryErrors.set(c, '修正画面を閉じてから読み直してください。');
      return;
    }
    const hasEdits = c.rows.some(row => row.verified || row.nameVerified || excluded.has(row.key));
    const inPlan = c.rows.some(row => appliedRows.has(row));
    if ((hasEdits || inPlan) && !confirm('この画像の確認内容を置き換えますか？ 保存済みの育成計画は保持します。'))
      return;
    for (const row of c.rows) excluded.delete(row.key);
    captures.set(c.sha, capture);
    revision++;
    result = null;
    setStatus('calculationStatus', '');
    if (view === 'results') renderResults();
    if (capture.screen === 'items') void readItemNames();
    matchAtlasFaces(capture.rows);
  }
  catch (error) {
    captureRetryErrors.set(c, `読み直せませんでした。${errorText(error)}`);
  }
  finally {
    intake = false;
    retryingCapture = undefined;
    renderCaptures();
    if (view === 'import' && document.activeElement === document.body)
      el('captures').querySelector<HTMLSelectElement>(`select[data-capture="${c.sha}"]`)?.focus({preventScroll: true});
    refreshReadingView();
    void refreshLoadedServantNames();
  }
}
async function importFiles(files: File[], fromReview: boolean) {
  if (!ready || intake || !files.length)
    return;
  const status = fromReview ? 'reviewStatus' : 'intakeStatus';
  intake = true;
  renderCaptures();
  el<HTMLButtonElement>('moreScreenshots').disabled = true;
  el<HTMLButtonElement>('quickCalculate').disabled = true;
  el<HTMLButtonElement>('calculate').disabled = true;
  const messages: string[] = [];
  let added = 0, duplicates = 0;
  try {
    const pack = await refreshVerifiedLearning();
    for (const [i, file] of files.entries()) {
      setStatus(status, `画像を読み取り中 ${i + 1} / ${files.length}`);
      try {
        if (file.size > 40 * 1024 * 1024)
          throw new Error('40 MiBを超えています。');
        const sha = await imageDigest(file);
        if (captures.has(sha)) {
          duplicates++;
          continue;
        }
        const capture = await inspectScreenshot(file, sha, pack, undefined, true, {recoverSkillDigits:true});
        captures.set(sha, capture);
        matchAtlasFaces(capture.rows);
        added++;
      }
      catch (error) {
        messages.push(`${file.name} · ${errorText(error)}`);
      }
    }
  }
  finally {
    intake = false;
    el<HTMLButtonElement>('moreScreenshots').disabled = false;
    renderCaptures();
    const unresolved = [...captures.values()].filter(c => !c.rows.length).length;
    setStatus(status, [`${added}枚を追加`, duplicates ? `同じ画像${duplicates}枚を除外` : '', unresolved ? `${unresolved}枚はスクショ取込で確認してください` : '', ...messages].filter(Boolean).join('。'), !!messages.length);
    if (allRows().some(row => row.screen === 'items')) void readItemNames();
    if (view === 'review')
      showReview();
    else
      refreshReviewIndicators();
    if (view === 'goals')
      renderGoals();
    matchAtlasFaces();
    void refreshLoadedServantNames();
  }
}
function manualRow(c: Capture) {
  if (!c.screen)
    return;
  const key = `${c.sha}:manual-${++manualIndex}`;
  const base = { key, source: c.file.name, sha: c.sha, row: -1, column: manualIndex, preview: c.preview, code: '', count: null, verified: false };
  const row: Reading = c.screen === 'items' ? { ...base, screen: c.screen, values: [] }
    : { ...base, screen: c.screen, values: Array(slotCount[c.screen === 'normal' ? 'normal' : 'append']).fill(null) };
  showEditor([row], () => { c.rows.push(row); renderCaptures(); refreshReviewIndicators(); });
}
function displayKind(kind: ReviewKind, rows: Reading[]) {
  return rows.filter(row => kind === 'items' ? row.screen === 'items' && acceptedMaterial(row) : row.screen !== 'items' && (kind === 'servant' || modeOf(row) === kind));
}
function groupRows(rows: Reading[]) {
  const result = new Map<string, Reading[]>();
  for (const row of rows) {
    const key = recognizedCode(row) || row.key;
    const bucket = result.get(key) ?? [];
    bucket.push(row);
    result.set(key, bucket);
  }
  return [...result.values()];
}
const levelText = (level: number | null) => level === null ? '未読' : level === 0 ? '－' : String(level);
function stockCount(rows: Reading[]) {
  const known = rows.filter(row => row.count !== null);
  const verified = known.filter(row => row.verified);
  const values = new Set((verified.length ? verified : known).map(row => row.count));
  return values.size === 1 ? [...values][0] : null;
}
function table(headers: (string | HTMLElement)[], rows: (string | HTMLElement)[][], columns: string[] = []) {
  const out = node('table'), head = node('thead'), header = node('tr'), body = node('tbody');
  headers.forEach((h, i) => { const th = node('th', '', columns[i]); th.scope = 'col'; th.append(h); header.append(th); });
  head.append(header);
  rows.forEach(values => {
    const line = node('tr');
    values.forEach((value, i) => { const cell = node('td', '', columns[i]); cell.append(value); line.append(cell); });
    body.append(line);
  });
  out.append(head, body);
  return out;
}
function showReview() {
  renderReview();
  const items = reviewKind === 'items';
  if (!items && !people.size && displayKind(reviewKind, allRows()).some(row =>
    row.screen !== 'items' && (row.code || row.candidateIds?.length))) {
    void loadDirectory(false).then(() => refreshReviewIndicators()).catch(() => {});
  }
  prefetch(allRows().filter(row => row.screen !== 'items').map(recognizedCode).filter(code => code && !removedServants.has(code)));
  if (items) void readItemNames();
}

let materialIcons: ReturnType<typeof loadMaterialIcons> | undefined;
let materialScan: Promise<void> | undefined;
const namesChecked = new WeakSet<Reading>();
const ignoredItems = new WeakSet<Reading>();
type ItemReading = Extract<Reading, {screen: 'items'}>;
function mergeItemCandidates(primary: readonly string[] = [], secondary: readonly string[] = []) {
  return [...new Set([...primary, ...secondary])].slice(0, 3);
}
function acceptedMaterial(row: ItemReading) {
  const item = itemDirectory.get(recognizedCode(row));
  return item ? isInventoryReviewItem(item) : !ignoredItems.has(row);
}
function materialRowOrder(row: Reading) {
  if (row.screen !== 'items') return 0;
  return materialOrder(itemDirectory.get(recognizedCode(row) || row.materialCandidateIds?.[0] || '')?.background);
}
function readItemNames(): Promise<void> | undefined {
  if (materialScan) return materialScan;
  const pending = allRows().filter((row): row is ItemReading =>
    row.screen === 'items' && !!(row.atlasIcon || row.namePreview) && !recognizedCode(row) && !namesChecked.has(row));
  if (!pending.length && (itemDirectory.size || !allRows().some(row => row.screen === 'items'))) return;
  materialScan = scanItemNames(pending).then(completed => {
    materialScan = undefined;
    if (completed) return readItemNames();
  });
  return materialScan;
}
async function scanItemNames(pending: ItemReading[]) {
  let worker: Awaited<ReturnType<typeof startMaterialNameOcr>> | undefined;
  const status = (message: string, error = false) => {
    el('itemNameStatus').hidden = reviewKind !== 'items' || !message;
    setStatus('itemNameStatus', message, error);
  };
  try {
    status('素材名の読み取りを準備中…');
    const directory = loadDirectory(true);
    const iconCandidates = new Map<ItemReading, string[]>();
    const reviewIds = (ids: string[]) => ids.filter(id => {
      const entry = itemDirectory.get(id);
      return entry && isInventoryReviewItem(entry);
    });
    const markName = (row: ItemReading, id: string) => {
      if (isInventoryReviewItem(itemDirectory.get(id)!)) row.suggestedCode = id;
      else ignoredItems.add(row);
    };
    const scanText = async (rows: ItemReading[], entries: NamedEntry[]) => {
      if (!rows.length) return;
      const matchText = materialNameMatches(entries);
      worker ??= await startMaterialNameOcr();
      for (const [i, row] of rows.entries()) {
        if (row.verified || recognizedCode(row)) continue;
        status(`素材名を読み取り中 ${i + 1} / ${rows.length}`);
        const visual = iconCandidates.get(row) ?? [];
        const shortIconCandidate = visual.some(id => Array.from(itemDirectory.get(id)?.name.trim() ?? '').length === 2);
        const text = await readMaterialName(worker, row.namePreview!, matchText, row.icon, shortIconCandidate);
        namesChecked.add(row);
        if (!row.verified && !recognizedCode(row)) {
          const {id, candidates} = combineMaterialNames(visual, text);
          row.materialCandidateIds = mergeItemCandidates(reviewIds(candidates), reviewIds(row.materialCandidateIds ?? []));
          if (id) markName(row, id);
          else if (text.exact && text.ids.length && !reviewIds(text.ids).length && !reviewIds(visual).length)
            ignoredItems.add(row);
        }
        if (i === 0 || (i + 1) % 4 === 0) refreshReviewIndicators('items');
      }
    };
    const needsText = (row: ItemReading) => !!row.namePreview && !recognizedCode(row) && !namesChecked.has(row);
    const entries = await directory;
    if (pending.some(row => row.atlasIcon)) {
      status('Atlas Academyの素材アイコンを照合中…');
      materialIcons ??= loadMaterialIcons(entries);
      const references = await materialIcons;
      if (!references.length) materialIcons = undefined;
      for (const row of pending) {
        if (row.verified || recognizedCode(row) || !row.atlasIcon) continue;
        const {id, candidates} = matchMaterialIcon(row.atlasIcon, references);
        if (id || !row.namePreview) namesChecked.add(row);
        if (id) markName(row, id);
        else if (candidates.length) {
          iconCandidates.set(row, candidates);
          row.materialCandidateIds = mergeItemCandidates(reviewIds(candidates), reviewIds(row.materialCandidateIds ?? []));
        }
      }
      refreshReviewIndicators('items');
      await scanText(pending.filter(row => needsText(row) && iconCandidates.has(row)), entries);
    }
    await scanText(pending.filter(needsText), entries);
    status('');
    return true;
  } catch {
    status('素材名を読み取れませんでした。候補一覧から選べます。', true);
    return false;
  } finally {
    if (worker) await worker.terminate().catch(() => {});
    refreshReviewIndicators('items');
  }
}

function directoryPicker(items: boolean) {
  const label = items ? '素材' : 'サーヴァント';
  const names = items ? materials : people;
  const input = node('input');
  input.type = 'search';
  input.placeholder = items ? '素材名で検索' : '名前・図鑑番号で検索';
  const choices = node('select');
  choices.size = 5;
  choices.disabled = true;
  const fields = [labelled(label, input), labelled(`${label}の候補`, choices)];
  const normalize = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase();
  let list: NamedEntry[] = [];
  let selectedCode = '';
  let edited = false;
  const choiceLabel = (entry: NamedEntry) => items ? entry.name : peopleLabels.get(entry.id) ?? servantLabel(entry);
  const draw = (entries: NamedEntry[], emptyLabel = '該当する候補がありません') => {
    choices.replaceChildren(...entries.map(entry => new Option(choiceLabel(entry), entry.id)));
    choices.disabled = entries.length === 0;
    if (!entries.length)
      choices.append(new Option(emptyLabel, '', true, true));
    else
      choices.value = selectedCode;
  };
  const filter = () => {
    const query = normalize(input.value);
    draw(list.filter(entry => normalize(choiceLabel(entry)).includes(query) ||
      (!items && (normalize(entry.name).includes(query) || entry.id.startsWith(query)))));
  };
  draw([], '読み込み中…');
  input.oninput = () => {
    edited = true;
    selectedCode = '';
    filter();
  };
  const choose = (id: string) => {
    selectedCode = id;
    choices.value = id;
    input.value = names.get(id) ?? (items ? '' : id);
  };
  const select = (id: string) => {
    edited = true;
    choose(id);
  };
  choices.onchange = () => select(choices.value);
  return {
    fields,
    choose: select,
    suggest(id: string) { if (!edited) choose(id); },
    async load() {
      try {
        list = await loadDirectory(items).catch(error => {
          if (!items && atlasPeople.length) return atlasPeople;
          throw error;
        });
        if (items) list = list.filter(isInventoryReviewItem).sort((a, b) => materialOrder(a.background) - materialOrder(b.background));
        if (!input.isConnected) return;
        if (selectedCode) {
          input.value = names.get(selectedCode) ?? input.value;
          draw(list);
        } else {
          filter();
        }
      } catch {
        if (!input.isConnected) return;
        draw([], '名前の一覧を取得できません');
        setStatus('editStatus', items ? '素材の一覧を取得できません。開き直して再試行してください。' : '名前の一覧を取得できません。図鑑番号は入力できます。', true);
      }
    },
    code() {
      const raw = normalize(input.value);
      const labelled = list.filter(entry => normalize(choiceLabel(entry)) === raw || normalize(names.get(entry.id) ?? '') === raw);
      const matches = labelled.length ? labelled : list.filter(entry => normalize(entry.name) === raw);
      const code = selectedCode || (!items && raw.match(/^\d+(?=\s|$)/)?.[0]) || (matches.length === 1 ? matches[0].id : '');
      const item = items ? itemDirectory.get(code) : undefined;
      if (!isId(code) || items && (!item || !isInventoryReviewItem(item))) {
        throw new Error(items ? '素材名を検索して候補を選んでください。' : '名前を検索して候補を選ぶか、図鑑番号を入力してください。');
      }
      return code;
    }
  };
}

function readingThumbnails(row: Reading) {
  const strip = node('span', '', 'reading-thumbnails');
  const images = row.screen === 'items'
    ? [[row.iconPreview, '素材アイコンの切り出し', 'item-icon'], [row.numberPreview, '所持数の切り出し', 'quantity']] as const
    : [[row.portraitPreview, 'サーヴァントの切り出し', 'portrait'], [row.levelPreview, 'スキルレベルの切り出し', 'levels']] as const;
  for (const [src, alt, kind] of images) {
    if (!src) continue;
    const img = node('img', '', kind);
    img.src = src;
    img.alt = alt;
    img.loading = 'lazy';
    img.decoding = 'async';
    strip.append(img);
  }
  return strip;
}

function pendingSkillCandidates(rows: Reading[], levels: (number | null)[]) {
  return levels.map((level, slot) => {
    const candidates = [...new Set(rows.flatMap(row => row.screen === 'items' ? [] : row.levelCandidates?.[slot] ?? []))];
    return candidates.some(value => level === null || value > level) ? candidates.sort((a, b) => a - b) : [];
  });
}

function blocksSkillCalculation(mode: SkillMode, candidates: readonly number[] | null | undefined) {
  return candidates?.length === 2 && candidates.includes(8) && candidates.includes(mode === 'append' ? 6 : 9);
}

function reviewEntries(kind: ReviewKind, rows: Reading[]) {
  const items = kind === 'items', stats = kind === 'normal' || kind === 'append';
  const names = items ? materials : peopleLabels;
  return groupRows(displayKind(kind, rows)).map(batch => {
    const code = recognizedCode(batch[0]);
    const missingName = !names.has(code);
    const modes = items ? [] : (stats ? [kind] : skillModes).flatMap(mode => {
      const matching = batch.filter(row => modeOf(row) === mode);
      if (!matching.length) return [];
      const levels = highestSkillLevels(matching, mode);
      return [{levels, candidates: pendingSkillCandidates(matching, levels)}];
    });
    const data = items ? stockCount(batch) : stats ? modes[0].levels : null;
    const pendingLevels = modes.some(mode => mode.candidates.some(candidates => candidates.length));
    const missingValue = items ? data === null : pendingLevels || modes.some(mode => mode.levels.includes(null));
    const row = batch.find(entry => entry.verified || entry.nameVerified) ?? batch[0];
    const candidate = firstNameCandidate(row);
    const candidateName = !code && candidate ? names.get(candidate) : undefined;
    const priority = missingName ? Number(!!candidateName) : missingValue ? 2 : 3;
    return {batch, code, data, row, candidate, candidateName, missingName, missingValue, priority, pendingLevels,
      levelCandidates: stats ? modes[0].candidates : undefined,
      order: items && (!missingName || candidateName) ? materialRowOrder(row) : 0,
      issues: batch.flatMap(({key}) => [
        ...(missingName ? [`${key}:name`] : []),
        ...(missingValue ? [`${key}:value`] : []),
      ])};
  });
}

function updateReviewTabs(rows: Reading[], opened?: ReviewKind) {
  let selected: (ReturnType<typeof reviewEntries>[number] & { added: boolean })[] = [];
  let hasUpdates = false;
  for (const tab of el('reviewTabs').querySelectorAll<HTMLButtonElement>('button[data-kind]')) {
    const kind = tab.dataset.kind as ReviewKind;
    const entries = reviewEntries(kind, rows);
    const previous = reviewChanges.get(kind);
    const pending = new Set(entries.flatMap(entry => entry.issues));
    const added = new Set(previous ? [...pending].filter(key => previous.added.has(key) || !previous.pending.has(key)) : []);
    if (previous || opened === kind) reviewChanges.set(kind, {pending, added});
    const marked = entries.map(entry => ({...entry, added:entry.issues.some(key => added.has(key))}));
    const count = entries.filter(entry => entry.issues.length).length;
    const recent = marked.filter(entry => entry.added).length;
    const badge = tab.querySelector<HTMLElement>('.review-tab-count')!;
    badge.hidden = !count;
    badge.textContent = recent ? `${count}＋` : String(count);
    badge.classList.toggle('has-update', recent > 0);
    const title = tab.firstChild!.textContent!.trim();
    tab.setAttribute('aria-label', `${title}、要確認 ${count}件${recent ? `、うち追加 ${recent}件` : ''}`);
    tab.setAttribute('aria-pressed', String(kind === reviewKind));
    hasUpdates ||= recent > 0;
    if (opened === kind) selected = marked;
  }
  const notice = el('reviewNavUpdate');
  notice.hidden = !hasUpdates;
  notice.parentElement!.setAttribute('aria-label', hasUpdates ? '読み取り結果、あとから追加された要確認あり' : '読み取り結果');
  return selected;
}

function refreshReviewIndicators(kind?: ReviewKind) {
  if (view === 'review' && (!kind || kind === reviewKind)) renderReview();
  else if (view === 'review' || reviewChanges.size) updateReviewTabs(allRows());
}

function renderReview() {
  const rows = allRows();
  const reviewed = updateReviewTabs(rows, reviewKind);
  const root = el('reviewTable');
  const items = reviewKind === 'items', stats = reviewKind === 'normal' || reviewKind === 'append';
  el('itemNameStatus').hidden = !items || !el('itemNameStatus').textContent;
  renderFaceStatus();
  const count = stats ? slotCount[reviewKind as SkillMode] : 0;
  const headers = [items ? '素材' : 'サーヴァント'];
  if (stats || items) headers.push(stats ? 'レベル' : '所持数');
  const columns = ['review-identity-cell'];
  if (stats || items) columns.push(stats ? 'review-value compact-cell' : 'review-value');
  for (let i = 1; i <= count; i++) {
    headers.push(`枠${i}`);
    columns.push('desktop-only');
  }
  headers.push('状態', '操作');
  columns.push('review-state', 'review-operations');
  reviewed.sort((a, b) => Number(b.added) - Number(a.added) || a.priority - b.priority || a.order - b.order);
  const pending = reviewed.filter(entry => entry.issues.length);
  el('reviewCounts').textContent = `要確認 ${pending.length}件 ／ 全${reviewed.length}件`;
  const recent = reviewed.filter(entry => entry.added).length;
  const updates = el('reviewUpdates');
  const updateText = recent ? `あとから要確認になった項目が${recent}件あります。` : '';
  updates.hidden = !recent;
  if (updates.textContent !== updateText) updates.textContent = updateText;
  const filterPending = el<HTMLInputElement>('reviewOnlyPending').checked;
  const rendered = (filterPending ? pending : reviewed).map(entry => {
    const {batch, code, data, row, candidate, candidateName, missingName, missingValue, added, pendingLevels, levelCandidates} = entry;
    const uncertain = !!entry.issues.length;
    const status = uncertain ? '要確認' : batch.some(row => row.verified) ? '確認済み' :
      batch.some(row => row.nameVerified) ? '名前確認済み' : batch.some(row => row.code) ? '読み取り済み' : '自動照合';
    const label = code ? nameOf(code, items) : candidateName ? `${candidateName}（候補）` : `${items ? '素材' : 'サーヴァント'}を選ぶ`;
    const edit = () => {
      const pendingRow = pendingLevels && batch.find(reading => reading.screen !== 'items' &&
        reading.levelCandidates?.some((values, i) => values?.length && (!levelCandidates || levelCandidates[i]?.length)));
      showEditor(batch, undefined, pendingRow || row);
    };
    const name = button(label, edit, 'table-row-button');
    name.setAttribute('aria-label', `${label} ${row.source} ${row.row + 1}行 ${row.column + 1}列`);
    const identity = node('div', '', 'review-identity');
    const operations = node('div', '', 'review-row-actions');
    const advanceConfirm = () => {
      renderReview();
      (root.querySelector<HTMLButtonElement>('.review-confirm') ??
        el<HTMLButtonElement>('quickCalculate')).focus({preventScroll:true});
    };
    const editButton = button('修正', edit, 'quiet review-edit');
    editButton.setAttribute('aria-label', `「${label}」を修正`);
    operations.append(editButton);
    if (candidate && candidateName && !row.verified && !row.nameVerified) {
      const confirmName = button('名前を確定', () => {
        if (row.verified || row.nameVerified || excluded.has(row.key)) return;
        if (recognizedCode(row) || firstNameCandidate(row) !== candidate) return;
        appliedRows.delete(row);
        row.code = candidate;
        row.suggestedCode = undefined;
        row.nameVerified = true;
        if (row.screen !== 'items') {
          removedServants.delete(candidate);
          prefetch([candidate]);
        }
        queueReviewEdit({...row, count:null, values:row.values.map(() => null)});
        advanceConfirm();
      }, 'secondary review-confirm');
      confirmName.setAttribute('aria-label', `「${candidateName}」で名前を確定`);
      operations.prepend(confirmName);
    }
    identity.append(name);
    const thumbs = readingThumbnails(row);
    if (thumbs.childElementCount) identity.append(thumbs);
    let value: string | HTMLElement = data === null ? '' : items ? fmt(data as number) : '';
    if (items && data === null && !batch.some(row => row.count !== null)) {
      const candidates = batch.filter((row): row is ItemReading => row.screen === 'items' && row.countCandidate !== undefined);
      const countRow = candidates[0];
      const amount = countRow?.countCandidate;
      if (amount !== undefined && candidates.every(row => row.countCandidate === amount)) {
        value = `${fmt(amount)}（候補）`;
        if (code && !missingName && !countRow.verified) {
          const confirmCount = button('所持数を確定', () => {
            if (excluded.has(countRow.key) || countRow.verified || countRow.count !== null || countRow.countCandidate !== amount) return;
            appliedRows.delete(countRow);
            countRow.code = code;
            countRow.suggestedCode = undefined;
            countRow.count = amount;
            countRow.countCandidate = undefined;
            countRow.verified = true;
            queueReviewEdit(countRow);
            advanceConfirm();
          }, 'secondary review-confirm');
          confirmCount.setAttribute('aria-label', `「${label}」の所持数 ${fmt(amount)} を確定`);
          operations.prepend(confirmCount);
        }
      }
    }
    const cells = Array.isArray(data) ? data.map((level, slot) => levelCandidates?.[slot]?.length ?
      levelCandidates[slot].join('/') : levelText(level)) : [];
    if (stats && Array.isArray(data)) {
      const wrap = node('span', '', 'read-levels');
      for (const [i, value] of data.entries()) {
        const options = levelCandidates?.[i];
        const cell = node('span', cells[i]);
        const spoken = options?.length ? `候補 ${options.join(' または ')}` : value === null ? '未読' : value === 0 ? '未開放' : `Lv.${value}`;
        cell.setAttribute('aria-label', `${i + 1}枠目 ${spoken}`);
        wrap.append(cell);
      }
      value = wrap;
    }
    const state = node('div');
    state.append(node('span', status, `flag${uncertain ? ' review' : ''}`));
    if (added) state.append(node('span', '追加', 'review-added'));
    if (uncertain) {
      const unread = items ? batch.some(row => row.count !== null) ? '所持数が不一致' : '所持数未読' :
        pendingLevels ? 'レベルの候補あり' : 'レベル未読';
      const reasons = [missingName ? '名前未確定' : '', missingValue ? unread : ''];
      state.append(node('small', reasons.filter(Boolean).join('・'), 'review-missing'));
    }
    return [identity, ...(items || stats ? [value, ...cells] : []), state, operations];
  });
  if (rendered.length) {
    const reviewTable = table(headers, rendered, columns);
    reviewTable.classList.add('review-table');
    reviewTable.setAttribute('aria-label', '読み取り結果の一覧');
    root.replaceChildren(reviewTable);
  } else {
    const message = filterPending && reviewed.length ? '要確認の項目はありません。' : 'この種類の読み取り結果はありません。';
    root.replaceChildren(node('p', message, 'empty'));
  }
  const custom = plan.individuals.some(s => [...s.normalTargets, ...s.appendTargets].some(v => v !== 10));
  const quick = el<HTMLButtonElement>('quickCalculate');
  quick.textContent = custom ? '設定した目標で計算' : 'Lv.10で計算';
  quick.disabled = !ready || calculating || intake || !rows.length && !plan.individuals.length;
  syncScope();
}
let editorSubmit: ((event: SubmitEvent) => void) | undefined;
let refreshEditorName: (() => void) | undefined;
editor.addEventListener('close', () => { if (!editor.open) refreshEditorName = undefined; });
function showEditor(batch: Reading[], onSaved?: () => void, initial = batch[0], onConfirmed?: () => void) {
  const item = batch[0].screen === 'items';
  const fields = el('editFields'), preview = el('editPreview');
  el('editorTitle').textContent = item ? '素材を修正' :
    view === 'review' && reviewKind === 'servant' ? 'サーヴァントを修正' : `${modeLabel[modeOf(batch[0])]}を修正`;
  setStatus('editStatus', onConfirmed ? '確認後に計算が始まります。' : '');
  let active = initial;
  const discard = el<HTMLButtonElement>('discardRow');
  discard.hidden = !!onSaved;
  discard.onclick = () => { excluded.add(active.key); editor.close(); renderReview(); renderCaptures(); };
  const redraw = () => {
    const image = node('img');
    image.src = active.preview;
    image.alt = '選んだスクリーンショットの拡大';
    const thumbs = readingThumbnails(active);
    if (thumbs.childElementCount) {
      const full = node('details', '', 'editor-details');
      full.append(node('summary', 'カード全体・ファイル情報'), image, node('p', active.source));
      preview.replaceChildren(thumbs, full);
    } else preview.replaceChildren(image, node('p', active.source));
    const picker = directoryPicker(item);
    const displayFields: HTMLElement[] = [];
    const candidates = node('div');
    candidates.setAttribute('aria-live', 'polite');
    let priorCandidates = '';
    const drawCandidates = () => {
      const recognized = recognizedCode(active);
      const ids = active.verified ? [] : active.screen === 'items' ? active.materialCandidateIds ?? [] :
        [...new Set([recognized, ...(active.candidateIds ?? [])])].filter(Boolean).slice(0, 3);
      const options = ids.map(id => [id, nameOf(id, item)] as const);
      const loading = !item && !ids.length && !recognized && !!(atlasFaceRequest || servantRefreshRunning);
      const signature = JSON.stringify([recognized, options, loading]);
      if (signature === priorCandidates) return;
      priorCandidates = signature;
      if (options.length) {
        const actions = node('div', '', 'row-actions');
        actions.append(...options.map(([id, title]) => button(title, () => picker.choose(id), 'secondary')));
        candidates.replaceChildren(node('h3', item ? '素材名の読み取り候補' : 'サーヴァントの読み取り候補'), actions);
      } else {
        candidates.replaceChildren(loading ? node('p', 'サーヴァント名を照合中…', 'status') : '');
      }
      candidates.hidden = !options.length && !loading;
      picker.suggest(recognized || ids[0] || '');
    };
    if (batch.length > 1) {
      const pick = node('select');
      pick.append(...batch.map((row, i) => new Option(`${row.source}（${row.row + 1}行 ${row.column + 1}列）`, String(i))));
      pick.value = String(batch.indexOf(active));
      pick.onchange = () => { active = batch[Number(pick.value)]; redraw(); };
      displayFields.push(labelled('確認する画像', pick));
    }
    refreshEditorName = drawCandidates;
    drawCandidates();
    displayFields.push(candidates, ...picker.fields);
    const number = node('input');
    number.type = 'number';
    number.min = '0';
    number.step = '1';
    number.inputMode = 'numeric';
    number.value = String(active.count ?? (active.screen === 'items' ? active.countCandidate : undefined) ?? '');
    const skillFields = active.values.map((value, slot) => {
      const select = levelSelect(value, active.screen !== 'items' && modeOf(active) === 'append', true);
      const candidates = active.screen === 'items' ? undefined : active.levelCandidates?.[slot];
      if (candidates) for (const option of select.options) {
        if (candidates.some(level => String(level) === option.value)) option.text += '（候補）';
      }
      return select;
    });
    if (item)
      displayFields.push(labelled('所持数', number));
    else {
      const grid = node('div', '', 'edit-fields-grid');
      grid.append(...skillFields.map((v, i) => labelled(`${modeLabel[modeOf(active)]} ${i + 1}`, v)));
      displayFields.push(grid);
    }
    fields.replaceChildren(...displayFields);
    editorSubmit = event => {
      event.preventDefault();
      try {
        const code = picker.code();
        const count = item ? readNumber(number.value) : null;
        if (item && count === null && active.screen === 'items' && !active.icon)
          throw new Error('所持数を入力してください。');
        appliedRows.delete(active);
        active.code = code;
        active.suggestedCode = undefined;
        active.verified = true;
        active.count = count;
        if (active.screen === 'items') active.countCandidate = undefined;
        const values = skillFields.map(select => select.value === '' ? null : Number(select.value) as SkillLevel);
        if (active.screen !== 'items') {
          const previousCorrections = active.correctedLevels;
          active.correctedLevels = values.map((value, i) => value !== null &&
            (!!previousCorrections?.[i] || value !== active.values[i]));
          active.levelCandidates = active.levelCandidates?.map((candidates, i) => values[i] === null ? candidates : null);
        }
        active.values = values;
        if (!item)
          removedServants.delete(code);
        queueReviewEdit(active);
        if (!item) prefetch([code]);
        if (onSaved)
          onSaved();
        editor.close();
        requestAnimationFrame(() => refreshReviewIndicators());
        onConfirmed?.();
      }
      catch (error) {
        setStatus('editStatus', errorText(error), true);
      }
    };
    void picker.load().then(() => { if (candidates.isConnected) drawCandidates(); });
  };
  redraw();
  editor.showModal();
}
function saveGoalPerson(person: Individual) {
  const saved = plan.individuals.find(p => p.collectionNo === person.collectionNo);
  if (saved) return saved;
  const added = structuredClone(person);
  plan.individuals.push(added);
  return added;
}
function renderGoals() {
  syncScope();
  const {snapshot} = applyScreenshots(false);
  const classRank = (code: string) => servantClassRank(peopleClasses.get(code) ?? atlasClasses[code]);
  const people = snapshot.individuals.sort((a, b) => classRank(a.collectionNo) - classRank(b.collectionNo) ||
    Number(a.collectionNo) - Number(b.collectionNo));
  const list = el<HTMLSelectElement>('goalServant');
  if (!people.some(p => p.collectionNo === selected))
    selected = people[0]?.collectionNo ?? '';
  list.replaceChildren(...people.map(p => new Option(nameOf(p.collectionNo), p.collectionNo)));
  if (!selected)
    list.append(new Option('登録済みのサーヴァントはありません', ''));
  list.value = selected;
  list.disabled = !selected;
  el<HTMLButtonElement>('removeServant').disabled = !selected;
  el<HTMLButtonElement>('bulkApply').disabled = !selected;
  el<HTMLButtonElement>('calculate').disabled = !selected || calculating || intake;
  el<HTMLInputElement>('qp').value = String(plan.qp ?? '');
  const root = el('skillGoals'), person = people.find(p => p.collectionNo === selected);
  if (!person) {
    root.replaceChildren(node('p', 'スクショの読み取り結果から登録するか、「追加」でサーヴァントを選んでください。', 'empty'));
    return;
  }
  root.replaceChildren(...skillModes.map(mode => {
    const group = node('section', '', 'skill-group'), target = mode === 'normal' ? 'normalTargets' : 'appendTargets';
    group.append(node('h2', modeLabel[mode]));
    const head = node('div', '', 'skill-row head');
    head.append(node('span', '枠'), node('span', '現在'), node('span', '目標'));
    group.append(head);
    person[mode].forEach((value, index) => {
      const row = node('div', '', 'skill-row'), current = levelSelect(value, mode === 'append'), goal = levelSelect(person[target][index]);
      current.setAttribute('aria-label', `${modeLabel[mode]} ${index + 1} 現在`);
      goal.setAttribute('aria-label', `${modeLabel[mode]} ${index + 1} 目標`);
      current.onchange = () => {
        const saved = saveGoalPerson(person);
        person[mode][index] = Number(current.value);
        saved[mode] = [...person[mode]];
        for (const row of allRows()) {
          if (row.screen !== 'items' && recognizedCode(row) === person.collectionNo && modeOf(row) === mode)
            appliedRows.add(row);
        }
        dirty();
      };
      goal.onchange = () => { saveGoalPerson(person)[target][index] = Number(goal.value); dirty(); };
      row.append(node('span', String(index + 1)), current, goal);
      group.append(row);
    });
    return group;
  }));
}
function addPerson() {
  refreshEditorName = undefined;
  const fields = el('editFields'), preview = el('editPreview');
  const picker = directoryPicker(false);
  el('editorTitle').textContent = 'サーヴァントを追加';
  preview.replaceChildren();
  setStatus('editStatus', '');
  el('discardRow').hidden = true;
  fields.replaceChildren(...picker.fields);
  editorSubmit = event => {
    event.preventDefault();
    try {
      const id = picker.code();
      if (!plan.individuals.some(p => p.collectionNo === id)) {
        plan.individuals.push(newServant(id));
        dirty();
      }
      prefetch([id]);
      removedServants.delete(id);
      selected = id;
      editor.close();
      renderGoals();
    } catch (error) {
      setStatus('editStatus', errorText(error), true);
    }
  };
  editor.showModal();
  void picker.load();
}
function applyScreenshots(saveReadings = true) {
  const confirmedPlan = saveReadings ? plan : structuredClone(plan);
  const eligible = allRows().filter(row => {
    const code = recognizedCode(row);
    if (row.screen !== 'items') return !removedServants.has(code);
    const item = itemDirectory.get(code);
    return item ? isSkillMaterial(item) : !ignoredItems.has(row);
  });
  const rows = eligible.filter(r => r.code && (r.screen === 'items' || r.verified || r.nameVerified || r.exactReference));
  const confirmedRows = new Set(rows);
  const pendingGroups = new Set(rows.filter(r => !appliedRows.has(r)).map(r => `${r.screen === 'items' ? 'items' : modeOf(r)}:${r.code}`));
  const readings = rows.flatMap(r => r.screen !== 'items' && pendingGroups.has(`${modeOf(r)}:${r.code}`)
    ? [{code: r.code, mode: modeOf(r), values: r.values, corrected: r.correctedLevels}] : []);
  applySkillReadings(confirmedPlan, readings);
  const conflicts = new Set<string>();
  const identifiedStock = new Set<string>();
  for (const group of groupRows(rows.filter(r => r.screen === 'items'))) {
    const count = stockCount(group), code = group[0].code;
    if (count !== null) {
      identifiedStock.add(code);
      if (pendingGroups.has(`items:${code}`))
        confirmedPlan.stock[code] = count;
    }
    else if (group.some(row => row.count !== null))
      conflicts.add(code);
  }
  if (saveReadings && pendingGroups.size) {
    for (const row of rows) appliedRows.add(row);
    dirty();
  }

  // An automatic match can be corrected or discarded in the review without leaving a
  // wrongly identified servant or item in the saved plan.
  const snapshot = saveReadings ? structuredClone(confirmedPlan) : confirmedPlan;
  const automatic = eligible.filter(row => recognizedCode(row) && !confirmedRows.has(row) && !appliedRows.has(row));
  applySkillReadings(snapshot, automatic.filter(row => row.screen !== 'items').map(row => ({
    code: recognizedCode(row), mode: modeOf(row), values: row.values,
  })));
  for (const group of groupRows(automatic.filter(row => row.screen === 'items'))) {
    const code = recognizedCode(group[0]);
    if (identifiedStock.has(code) || conflicts.has(code) || stockOverrides.has(code)) continue;
    const count = stockCount(group);
    if (count !== null) snapshot.stock[code] = count;
    else if (group.some(row => row.count !== null)) conflicts.add(code);
  }
  const missingNames = eligible.filter(row => !recognizedCode(row));
  return {snapshot, missingServants: missingNames.filter(row => row.screen !== 'items'), conflicts: conflicts.size,
    missingItems: missingNames.filter(row => row.screen === 'items').length};
}
async function runCalculation(fromReview = false) {
  if (!ready || calculating || intake)
    return;
  if (materialScan) {
    calculating = true;
    const status = fromReview ? 'reviewStatus' : 'calculationStatus';
    setStatus(status, '素材名の照合を待っています…');
    await materialScan.catch(() => {});
    calculating = false;
    setStatus(status, '');
    if (view === 'review') renderReview();
    if (intake) return;
  }
  const {snapshot, missingServants, missingItems, conflicts} = applyScreenshots();
  if (!snapshot.individuals.length) {
    const pending = allRows().filter(row => row.screen !== 'items' && !recognizedCode(row) &&
      (scopeChoice === 'auto' || scopeChoice === 'both' || modeOf(row) === scopeChoice));
    const candidate = pending.find(row => row.screen !== 'items' && row.candidateIds?.length);
    if (pending.length && (atlasFaceRequest || servantRefreshRunning || servantRefreshPending)) {
      setStatus(fromReview ? 'reviewStatus' : 'calculationStatus', 'サーヴァントの名前を照合中です。照合が終わってから計算できます。');
      return;
    }
    const next = candidate ?? pending[0];
    if (next) {
      reviewKind = modeOf(next);
      if (view !== 'review') showView('review');
      setStatus('reviewStatus', '名前が未確定のカードを開きました。');
      showEditor([next], undefined, next, () => void runCalculation(true));
    } else setStatus(fromReview ? 'reviewStatus' : 'calculationStatus', '計算するサーヴァントを選んでください。', true);
    return;
  }
  setStatus('reviewStatus', '');
  const scope = scopeChoice === 'auto' ? automaticScope() : scopeChoice;
  const skippedServants = missingServants.filter(row => scope === 'both' || modeOf(row) === scope).length;
  const scopedRows = allRows().filter(row => row.screen !== 'items' && recognizedCode(row) &&
    !removedServants.has(recognizedCode(row)) && (scope === 'both' || modeOf(row) === scope));
  const hasUnreadLevels = scopedRows.some(row => row.screen !== 'items' && row.values.some((value, slot) =>
    value === null && !blocksSkillCalculation(modeOf(row), row.levelCandidates?.[slot])));
  if (savedScope !== scope) { savedScope = scope; save(); }
  const pending = new Map<string, number[][]>();
  for (const mode of skillModes) {
    for (const batch of groupRows(scopedRows.filter(row => modeOf(row) === mode))) {
      pending.set(`${mode}:${recognizedCode(batch[0])}`, pendingSkillCandidates(batch, highestSkillLevels(batch, mode)));
    }
  }
  const pendingSlots = {normal:0, append:0};
  for (const person of snapshot.individuals) {
    person.append = person.append.map(value => value === 0 ? 1 : value);
    if (scope === 'normal') person.appendTargets.fill(null);
    if (scope === 'append') person.normalTargets.fill(null);
    for (const mode of skillModes) {
      const targets = mode === 'append' ? person.appendTargets : person.normalTargets;
      for (const [slot, candidates] of (pending.get(`${mode}:${person.collectionNo}`) ?? []).entries()) {
        if (!targets[slot] || !blocksSkillCalculation(mode, candidates)) continue;
        person[mode][slot] = null;
        pendingSlots[mode]++;
      }
    }
  }
  const started = revision;
  calculating = true;
  result = null;
  showView('results');
  setStatus('calculationStatus', '強化データを取得して計算しています…');
  el('retryCalculation').hidden = true;
  try {
    void loadDirectory(false).catch(() => {});
    const response = await atlas.calculate(snapshot, (done, total) => {
      if (done < total && started === revision)
        setStatus('calculationStatus', `強化データを確認中 ${done} / ${total}騎`);
    }, atlasPeople);
    if (started !== revision)
      return;
    result = response;
    resultScope = scope;
    for (const row of result.resources)
      materials.set(row.id, row.name);
    const notices = [
      response.issues.length && !response.computedSlots ? '計算結果を表示できません。対象の強化データを確認してください。' :
        response.issues.length ? `計算できた枠は ${response.computedSlots} / ${response.requestedSlots} 枠です。合計は計算済みの枠の分です。` : '',
      skippedServants ? `名前が未確定のサーヴァントカード${skippedServants}件は集計外です。` : '',
      pendingSlots.normal ? `Lv.8・9の確認待ちの通常スキル${pendingSlots.normal}枠は集計外です。` : '',
      pendingSlots.append ? `Lv.6・8の確認待ちのアペンド${pendingSlots.append}枠は集計外です。` : '',
      missingItems ? `素材名が未確定の行${missingItems}件は所持数に反映していません。` : '',
      conflicts ? `画像間で所持数が食い違う素材${conflicts}件は、保存値がある場合のみ所持数に反映しています。` : '',
      hasUnreadLevels && response.computedSlots ? '未読の枠は保存値を使い、保存値がなければLv.1として計算しています。' : '',
    ].filter(Boolean);
    setStatus('calculationStatus', notices.join(' '), !!(response.issues.length || skippedServants || conflicts));
    if (view === 'results')
      renderResults();
  }
  catch (error) {
    setStatus('calculationStatus', `計算できませんでした。${errorText(error)}`, true);
    el('retryCalculation').textContent = '再試行';
    el('retryCalculation').hidden = false;
  }
  finally {
    calculating = false;
    if (started !== revision && view === 'results') {
      setStatus('calculationStatus', '入力が変更されました。もう一度計算してください。');
      renderResults();
    }
    if (view === 'review')
      renderReview();
    if (view === 'goals')
      renderGoals();
  }
}
function renderResults() {
  const root = el('resultData');
  if (!result) {
    el('retryCalculation').hidden = true;
    root.replaceChildren(calculating ? node('p', '') : button('必要素材を計算', () => void runCalculation(), 'secondary'));
    return;
  }
  const calculation = result;
  const retry = el<HTMLButtonElement>('retryCalculation');
  retry.textContent = calculation.issues.some(issue => issue.reason === 'missing-catalog') ? '再試行' : '再計算';
  retry.hidden = false;
  if (calculation.requestedSlots > 0 && !calculation.computedSlots) {
    root.replaceChildren();
    return;
  }
  const stockOrder = (a: Result['resources'][number], b: Result['resources'][number]) =>
    Number(b.owned === null) - Number(a.owned === null) || materialOrder(a.background) - materialOrder(b.background);
  const resources = calculation.resources.filter(isSkillMaterial).sort(stockOrder);
  const visibleIds = new Set(resources.map(resource => resource.id));
  const metrics = node('div', '', 'metrics');
  const shortageMetric = node('strong'), unenteredMetric = node('strong');
  const metric = (title: HTMLElement, detail?: string) => {
    const div = node('div', '', 'metric');
    div.append(title);
    if (detail) div.append(node('p', detail));
    return div;
  };
  const refreshStockMetrics = () => {
    shortageMetric.textContent = `不足素材 ${resources.filter(r => (r.shortage ?? 0) > 0).length}種類`;
    unenteredMetric.textContent = `所持数未入力 ${resources.filter(r => r.owned === null).length}種類`;
  };
  refreshStockMetrics();
  const {qp} = calculation;
  metrics.append(metric(shortageMetric), metric(unenteredMetric), metric(
    node('strong', qp.shortage === null ? `必要QP ${fmt(qp.required)}` : `不足QP ${fmt(qp.shortage)}`),
    qp.owned === null ? '所持QP未入力' : `必要 ${fmt(qp.required)} ／ 所持 ${fmt(qp.owned)}`,
  ));
  const panel = node('div', '', 'table-panel stock-panel');
  const stockRows = new Map<string, HTMLTableRowElement>();
  const filters = node('div', '', 'result-filters');
  const filterLabel = node('label', '', 'filter-check');
  const filter = node('input');
  filter.type = 'checkbox';
  filter.checked = shortageOnly;
  filterLabel.append(filter, '不足素材だけ表示');
  const order = node('select');
  order.append(new Option('素材順', 'material'), new Option('不足数が多い順', 'shortage'));
  order.value = resultSort;
  filters.append(filterLabel, labelled('並び順', order));
  const filteredEmpty = node('p', '不足数が確定した素材はありません。', 'empty');
  let stockTable: HTMLTableElement | undefined;
  const refreshStockRows = () => {
    if (!stockTable) return;
    const body = stockTable.tBodies[0];
    const ordered = [...resources].sort((a, b) =>
      (resultSort === 'shortage' ? (b.shortage ?? -1) - (a.shortage ?? -1) : 0) || stockOrder(a, b));
    let next = body.firstElementChild;
    for (const resource of ordered) {
      const row = stockRows.get(resource.id)!;
      row.hidden = shortageOnly && !(resource.shortage && resource.shortage > 0);
      if (row !== next) body.insertBefore(row, next);
      next = row.nextElementSibling;
    }
    const empty = shortageOnly && !resources.some(resource => (resource.shortage ?? 0) > 0);
    stockTable.hidden = empty;
    filteredEmpty.hidden = !empty;
  };
  filter.onchange = () => {
    shortageOnly = filter.checked;
    refreshStockRows();
  };
  order.onchange = () => {
    resultSort = order.value === 'shortage' ? 'shortage' : 'material';
    refreshStockRows();
  };
  const data = resources.map(r => {
    const input = node('input');
    input.className = 'resource-input';
    input.type = 'number';
    input.min = '0';
    input.step = '1';
    input.inputMode = 'numeric';
    input.value = String(r.owned ?? '');
    input.placeholder = '未入力';
    input.setAttribute('aria-label', `${r.name}の所持数`);
    const shortage = node('span');
    const refreshShortage = () => {
      shortage.textContent = r.shortage === null ? '－' : fmt(r.shortage);
      shortage.className = r.shortage ? 'flag shortage' : '';
    };
    refreshShortage();
    input.onchange = () => {
      try {
        const value = readNumber(input.value);
        plan.stock[r.id] = value;
        stockOverrides.add(r.id);
        r.owned = value;
        r.shortage = value === null ? null : Math.max(0, r.required - value);
        refreshShortage();
        refreshStockMetrics();
        refreshStockRows();
        save();
      }
      catch (error) {
        setStatus('calculationStatus', errorText(error), true);
        input.value = String(r.owned ?? '');
      }
    };
    return [r.name, fmt(r.required), input, shortage];
  });
  if (data.length) {
    stockTable = table(['素材', '必要数', '所持数', '不足数'], data);
    const body = stockTable.tBodies[0];
    resources.forEach((resource, i) => stockRows.set(resource.id, body.rows[i]));
    panel.append(stockTable, filteredEmpty);
    refreshStockRows();
  } else panel.append(node('p', 'この目標の計算結果に素材はありません。', 'empty'));
  const extra = node('div', '', 'result-details');
  const detail = (id: string, title: string, content: HTMLElement) => {
    const section = node('details');
    section.id = id;
    section.open = root.querySelector<HTMLDetailsElement>(`#${id}`)?.open ?? false;
    section.append(node('summary', title), content);
    return section;
  };
  const breakdown = node('ul', '', 'servant-breakdown');
  const issuesByServant = new Map<string, number>();
  for (const issue of calculation.issues)
    issuesByServant.set(issue.collectionNo, (issuesByServant.get(issue.collectionNo) ?? 0) + 1);
  for (const row of calculation.breakdown) {
    const card = node('li', '', 'servant-result');
    const head = node('div', '', 'servant-result-heading');
    const name = peopleLabels.get(row.collectionNo) ??
      (row.name ? servantDisplayName({id: row.collectionNo, name: row.name}) : 'サーヴァント名を確認');
    head.append(node('h3', name));
    const issues = issuesByServant.get(row.collectionNo) ?? 0;
    if (!issues || row.qp !== 0 || row.items.length) head.append(' · ', node('span', `${fmt(row.qp)} QP`));
    if (issues) head.append(' · ', node('span', `${issues}枠未計算`));
    card.append(head);
    const items = row.items.filter(item => visibleIds.has(item.id));
    if (items.length) {
      const list = node('dl', '', 'servant-resources');
      for (const item of items) {
        const resource = node('div');
        resource.append(node('dt', item.name), node('dd', fmt(item.amount)));
        list.append(resource);
      }
      card.append(list);
    }
    breakdown.append(card);
  }
  const byMode = table(['項目', '通常', 'アペンド'], [['QP', fmt(qp.normalRequired), fmt(qp.appendRequired)],
    ...resources.map(r => [r.name, fmt(r.normalRequired), fmt(r.appendRequired)])]);
  extra.append(detail('modeBreakdown', '通常・アペンド別の内訳', byMode),
    detail('servantBreakdown', 'サーヴァント別の内訳', breakdown));
  root.replaceChildren(node('p', `計算対象 ${scopeLabels[resultScope]}`, 'calculation-scope'), metrics, node('h2', '素材の内訳'));
  if (data.length) root.append(filters);
  root.append(panel, extra);
}
picks.onchange = () => { const files = [...(picks.files ?? [])]; picks.value = ''; void importFiles(files, nextPickerReview); };
on('pick', 'click', () => chooseFiles());
on('moreScreenshots', 'click', () => chooseFiles(true));
on('openReview', 'click', () => { const rows = allRows(); reviewKind = rows.some(r => r.screen === 'normal') ? 'normal' : rows.some(r => r.screen !== 'items') ? 'append' : 'items'; showView('review'); });
on('reviewTabs', 'click', event => { const target = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-kind]'); if (target) {
  reviewKind = target.dataset.kind as typeof reviewKind;
  showReview();
} });
on('reviewOnlyPending', 'change', renderReview);
on('drop', 'dragover', event => { event.preventDefault(); el('drop').classList.add('is-dragging'); });
on('drop', 'dragleave', () => el('drop').classList.remove('is-dragging'));
on('drop', 'drop', event => { event.preventDefault(); el('drop').classList.remove('is-dragging'); void importFiles([...(event as DragEvent).dataTransfer?.files ?? []], false); });
on('editForm', 'submit', event => editorSubmit?.(event as SubmitEvent));
on('closeEditor', 'click', () => editor.close());
on('goalServant', 'change', () => { selected = el<HTMLSelectElement>('goalServant').value; renderGoals(); });
on('addServant', 'click', () => { if (ready)
  addPerson(); });
on('removeServant', 'click', () => { if (!selected)
  return; removedServants.add(selected); plan.individuals = plan.individuals.filter(p => p.collectionNo !== selected); dirty(); renderGoals(); });
on('qp', 'change', () => { try {
  plan.qp = readNumber(el<HTMLInputElement>('qp').value);
  dirty();
}
catch (error) {
  setStatus('saveStatus', errorText(error), true);
} });
const normalBulk = levelSelect(10), appendBulk = levelSelect(10);
el('bulkFields').append(labelled('通常', normalBulk), labelled('アペンド', appendBulk));
on('bulkApply', 'click', () => {
  const {snapshot} = applyScreenshots(false);
  if (!snapshot.individuals.length) return;
  for (const person of snapshot.individuals) {
    const saved = saveGoalPerson(person);
    saved.normalTargets.fill(Number(normalBulk.value));
    saved.appendTargets.fill(Number(appendBulk.value));
  }
  dirty();
  renderGoals();
});
on('calculate', 'click', () => void runCalculation());
on('quickCalculate', 'click', () => void runCalculation(true));
on('retryCalculation', 'click', () => void runCalculation());
for (const id of ['reviewScope', 'goalScope']) on(id, 'change', () => {
  scopeChoice = el<HTMLSelectElement>(id).value as typeof scopeChoice;
  revision++;
  result = null;
  syncScope();
});
on('settings', 'click', () => { if (ready)
  settings.showModal(); });
on('closeSettings', 'click', () => settings.close());
on('backupOut', 'click', () => downloadJson(plan, 'fgo-skill-plan.json'));
on('backupPick', 'click', () => el('backupIn').click());
on('servantRefsOut', 'click', () => downloadJson(savedServantReferences(recognitionLearning()), 'fgo-servant-references.json'));
on('servantRefsPick', 'click', () => el('servantRefsIn').click());
on('readingExamplesPick', 'click', () => el('readingExamplesIn').click());
on('readingExamplesIn', 'change', async () => {
  const input = el<HTMLInputElement>('readingExamplesIn'), file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    if (file.size > 12 * 1024 * 1024) throw new Error('JSONは12 MiB以内です。');
    const examples = parseRecognitionExamples(JSON.parse(await file.text()));
    await applyVerifiedLearning(examples);
    await refreshVerifiedLearning();
    if (typeof BroadcastChannel === 'undefined' && (examples.servants.length || examples.legacyServants.length)) {
      servantRefreshPending = true;
      void refreshLoadedServantNames();
    }
    setStatus('readingExamplesStatus', '読み取り用データを適用しました。');
  } catch (error) {
    setStatus('readingExamplesStatus', errorText(error), true);
  }
});
async function addServantReferences(incoming: ServantReferences, epoch = reviewEpoch) {
  await backgroundReview;
  if (epoch !== reviewEpoch) return;
  const next = mergeServantReferences(savedServantReferences(learning), incoming);
  const added = next.centered.length + next.legacy.length - learning.servants.length - learning.legacyServants.length;
  learning = {...learning, servants: next.centered, legacyServants: next.legacy};
  save();
  servantRefreshPending = true;
  void refreshLoadedServantNames();
  await saving;
  if (epoch !== reviewEpoch) return;
  return added;
}
on('atlasFaceRetry', 'click', () => void loadAtlasFaces());
on('prepareAtlasFaces', 'click', () => void loadAtlasFaces());
on('servantFacesPick', 'click', () => el('servantFacesIn').click());
on('servantFacesIn', 'change', async () => {
  const input = el<HTMLInputElement>('servantFacesIn');
  const files = [...(input.files ?? [])];
  input.value = '';
  if (!files.length) return;
  try {
    if (files.length > 100) throw new Error('一度に100枚まで選べます。');
    const incoming = emptyServantReferences();
    const entries = files.map(file => ({file, ...classifyFaceFilename(file.name)}));
    const directory = entries.some(entry => entry.asset)
      ? await loadDirectory(false).catch((): NamedEntry[] => []) : [];
    let skipped = 0;
    for (const [index, {file, id, asset}] of entries.entries()) {
      setStatus('servantRefsStatus', `顔アイコンを読み込み中 ${index + 1} / ${files.length}`);
      const number = id ?? (asset ? atlasFaceCollectionNo(asset, directory) : undefined);
      if (!number) { skipped++; continue; }
      try {
        incoming.centered.push(await faceIconReference(file, number));
      } catch {
        skipped++;
      }
    }
    if (!incoming.centered.length)
      throw new Error('図鑑番号と対応する正方形の画像が見つかりませんでした。');
    const added = await addServantReferences(incoming);
    if (added === undefined) return;
    setStatus('servantRefsStatus', `サーヴァントの参照を${added}件追加しました。`);
    if (skipped) el('servantRefsStatus').append(` ${skipped}枚は図鑑番号または画像を確認できませんでした。`);
  } catch (error) {
    setStatus('servantRefsStatus', `顔アイコンを追加できませんでした。${errorText(error)}`, true);
  }
});
on('servantRefsIn', 'change', async () => {
  const input = el<HTMLInputElement>('servantRefsIn'), file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    if (file.size > 12 * 1024 * 1024) throw new Error('参照JSONは12 MiB以内です。');
    const added = await addServantReferences(validateServantReferences(JSON.parse(await file.text())));
    if (added !== undefined) setStatus('servantRefsStatus', `サーヴァントの参照を${added}件追加しました。`);
  } catch (error) {
    setStatus('servantRefsStatus', `参照JSONを取り込めませんでした。${errorText(error)}`, true);
  }
});
on('backupIn', 'change', async () => {
  const input = el<HTMLInputElement>('backupIn'), file = input.files?.[0];
  input.value = '';
  if (!file)
    return;
  try {
    if (file.size > 8 * 1024 * 1024)
      throw new Error('計画JSONは8 MiB以内です。');
    const next = workflowPlan(JSON.parse(await file.text()));
    if (!confirm('現在の計画を、このJSONで置き換えますか？'))
      return;
    plan = next;
    scopeChoice = 'auto';
    savedScope = undefined;
    removedServants.clear();
    stockOverrides.clear();
    appliedRows = new WeakSet();
    dirty();
    showView(view);
    setStatus('settingsStatus', '計画を読み込みました。');
  }
  catch (error) {
    setStatus('settingsStatus', `計画JSONを読み込めませんでした。${errorText(error)}`, true);
  }
});
on('deleteSaved', 'click', () => {
  if (intake)
    return;
  if (!confirm('このブラウザの育成計画、取り込んだスクショ、素材・数字の読み取り用データを削除しますか？ 顔見本は保持します。'))
    return;
  plan = emptyPlan();
  scopeChoice = 'auto';
  savedScope = undefined;
  learning = keepFaceLearning(learning);
  for (const row of allRows()) {
    if (row.screen !== 'items' && (row.verified || row.nameVerified))
      learnRow({...row, outline: undefined}, learning);
  }
  verifiedLearning = keepFaceLearning(verifiedLearning);
  reviewEpoch++;
  pendingEdits.clear();
  captures.clear();
  excluded.clear();
  reviewChanges.clear();
  updateReviewTabs([]);
  removedServants.clear();
  stockOverrides.clear();
  appliedRows = new WeakSet();
  dirty(true);
  setStatus('servantRefsStatus', '');
  setStatus('readingExamplesStatus', '');
  void saving.then(() => setStatus('settingsStatus', '保存データを削除しました。'), () => setStatus('settingsStatus', '保存データを削除できませんでした。', true));
  renderCaptures();
  showView('import');
});
window.addEventListener('hashchange', () => showView(location.hash.slice(1)));
if (typeof BroadcastChannel !== 'undefined') {
  const updates = new BroadcastChannel(verifiedServantUpdates);
  updates.onmessage = () => {
    servantRefreshPending = true;
    void refreshLoadedServantNames();
  };
  const cacheReady = new BroadcastChannel(atlasFaceCacheReady);
  cacheReady.onmessage = () => {
    if (atlasFaceRetryNeeded) void loadAtlasFaces();
  };
}
(async () => {
  try {
    const stored = await readWorkflow();
    plan = stored.plan;
    savedScope = stored.scope;
    learning = loadLearning(stored.learning);
    verifiedLearning = await readVerifiedLearning().catch(() => emptyLearning());
  }
  catch {
    setStatus('intakeStatus', '保存済みデータを読み込めませんでした。', true);
  }
  ready = true;
  renderCaptures();
  showView(location.hash.slice(1));
  try { if (localStorage.getItem(atlasFacePreference) === 'true') void loadAtlasFaces(); } catch { /* Browsers may block storage. */ }
})();
