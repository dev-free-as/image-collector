import * as db from './lib/db.js';
import { createZip } from './lib/zip.js';
import { buildPdf } from './lib/pdf.js';
import {
  dataUrlToBlob, makeRecord, toPdfJpeg, formatBytes, passesFilter, fileNameFor,
} from './lib/image-utils.js';

const $ = (id) => document.getElementById(id);
const el = {
  scan: $('btnScan'), watch: $('chkWatch'), append: $('chkAppend'), bg: $('chkBg'),
  permRow: $('permRow'), perm: $('btnPerm'),
  minW: $('fMinW'), minH: $('fMinH'), minKB: $('fMinKB'), mime: $('fMime'),
  selAll: $('btnSelAll'), selNone: $('btnSelNone'), delSel: $('btnDelSel'), clear: $('btnClear'),
  zip: $('btnZip'), pdf: $('btnPdf'), pdfSize: $('pdfSize'),
  prog: $('prog'), status: $('statusText'), counts: $('counts'),
  grid: $('grid'), empty: $('empty'), log: $('log'), logClear: $('btnLogClear'),
  preview: $('preview'), previewImg: $('previewImg'), previewMeta: $('previewMeta'),
};

/** @type {any[]} 정렬된 기록 (blob 포함) */
let items = [];
const thumbUrls = new Map();
let watchTabId = null;
let busy = false;
const scanStats = new Map(); // scanId -> {added, dup, failed, total, done}

// ───────────────────────── 로그 ─────────────────────────
const LOG_MAX = 300;
let logs = [];
function log(level, msg) {
  const entry = { t: Date.now(), level, msg: String(msg) };
  logs.push(entry);
  if (logs.length > LOG_MAX) logs = logs.slice(-LOG_MAX);
  appendLogLine(entry);
  chrome.storage.local.set({ logs }).catch(() => {});
  if (level === 'error') console.error('[이미지 수집함]', msg); else console.log('[이미지 수집함]', msg);
}
function appendLogLine(e) {
  const li = document.createElement('li');
  li.className = e.level;
  li.textContent = `${new Date(e.t).toLocaleTimeString()} ${e.msg}`;
  el.log.append(li);
  while (el.log.children.length > LOG_MAX) el.log.firstChild.remove();
  el.log.scrollTop = el.log.scrollHeight;
}

// ─────────────────────── 상태 표시 ───────────────────────
function setStatus(text, done, total) {
  el.status.textContent = text;
  if (total) { el.prog.hidden = false; el.prog.max = total; el.prog.value = done; } else el.prog.hidden = true;
}
function setBusy(b) {
  busy = b;
  for (const k of ['zip', 'pdf', 'clear', 'delSel']) el[k].disabled = b;
}

// ─────────────────────── 설정 저장 ───────────────────────
const filter = () => ({
  minWidth: +el.minW.value || 0, minHeight: +el.minH.value || 0, minKB: +el.minKB.value || 0, mime: el.mime.value,
});
function saveSettings() {
  chrome.storage.local.set({
    settings: { append: el.append.checked, bg: el.bg.checked, pdfSize: el.pdfSize.value, filter: filter() },
  }).catch(() => {});
}
async function loadSettings() {
  const { settings, logs: saved } = await chrome.storage.local.get(['settings', 'logs']);
  if (settings) {
    el.append.checked = settings.append !== false;
    el.bg.checked = !!settings.bg;
    el.pdfSize.value = settings.pdfSize || 'image';
    const f = settings.filter || {};
    el.minW.value = f.minWidth || 0; el.minH.value = f.minHeight || 0; el.minKB.value = f.minKB || 0; el.mime.value = f.mime || 'all';
  }
  logs = Array.isArray(saved) ? saved : [];
  logs.forEach(appendLogLine);
}

// ───────────────────────── 렌더링 ─────────────────────────
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  setTimeout(() => { renderQueued = false; render(); }, 120);
}

const visibleItems = () => { const f = filter(); return items.filter((r) => passesFilter(r, f)); };
const selectedVisible = () => visibleItems().filter((r) => r.selected);

function thumbFor(rec) {
  let u = thumbUrls.get(rec.id);
  if (!u) { u = URL.createObjectURL(rec.blob); thumbUrls.set(rec.id, u); }
  return u;
}

function render() {
  const vis = visibleItems();
  const ids = new Set(items.map((r) => r.id));
  for (const [id, u] of thumbUrls) if (!ids.has(id)) { URL.revokeObjectURL(u); thumbUrls.delete(id); }

  const frag = document.createDocumentFragment();
  vis.forEach((rec) => frag.append(card(rec, items.indexOf(rec))));
  el.grid.replaceChildren(frag);
  el.empty.hidden = items.length > 0;
  const sel = vis.filter((r) => r.selected);
  const totalBytes = items.reduce((s, r) => s + r.size, 0);
  el.counts.textContent = `전체 ${items.length}개 (${formatBytes(totalBytes)}) · 필터 통과 ${vis.length}개 · 선택 ${sel.length}개`;
  el.zip.disabled = el.pdf.disabled = busy || sel.length === 0;
}

function card(rec, index) {
  const c = document.createElement('div');
  c.className = 'card' + (rec.selected ? ' selected' : '');
  c.draggable = true;
  c.dataset.id = rec.id;

  const top = document.createElement('div');
  top.className = 'top';
  const cb = document.createElement('input');
  cb.type = 'checkbox'; cb.checked = rec.selected; cb.title = '선택';
  cb.addEventListener('change', async () => { rec.selected = cb.checked; await db.update(rec.id, { selected: cb.checked }); render(); });
  const num = document.createElement('span');
  num.className = 'num'; num.textContent = `#${index + 1}`;
  top.append(cb, num);

  const th = document.createElement('div');
  th.className = 'thumb';
  const img = document.createElement('img');
  img.loading = 'lazy'; img.src = thumbFor(rec); img.alt = `이미지 ${index + 1}`;
  th.append(img);
  th.addEventListener('click', () => openPreview(rec, index));

  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.innerHTML = `<span><b>${rec.width}×${rec.height}</b> · ${formatBytes(rec.size)}</span><span>${rec.mime.replace('image/', '')} · ${rec.method || '-'}</span>`;
  meta.title = `출처: ${rec.sourceUrl}\n페이지: ${rec.pageUrl}\nSHA-256: ${rec.id}`;

  const act = document.createElement('div');
  act.className = 'actions';
  const mk = (txt, title, fn) => { const b = document.createElement('button'); b.textContent = txt; b.title = title; b.addEventListener('click', fn); return b; };
  const grow = document.createElement('span'); grow.className = 'grow';
  act.append(
    mk('↑', '앞으로', () => move(rec.id, -1)),
    mk('↓', '뒤로', () => move(rec.id, +1)),
    grow,
    mk('저장', '이 이미지 저장', () => saveOne(rec, index)),
    mk('✕', '목록에서 삭제', () => removeOne(rec.id)),
  );

  c.append(top, th, meta, act);

  c.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-ic-id', rec.id); e.dataTransfer.effectAllowed = 'move'; });
  c.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-ic-id')) { e.preventDefault(); c.classList.add('dragover'); } });
  c.addEventListener('dragleave', () => c.classList.remove('dragover'));
  c.addEventListener('drop', (e) => {
    e.preventDefault(); c.classList.remove('dragover');
    const from = e.dataTransfer.getData('text/x-ic-id');
    if (from && from !== rec.id) moveTo(from, rec.id);
  });
  return c;
}

function openPreview(rec, index) {
  el.previewImg.src = thumbFor(rec);
  el.previewMeta.textContent = `#${index + 1} · ${rec.width}×${rec.height} · ${formatBytes(rec.size)} · ${rec.mime} · 방식: ${rec.method}\n출처: ${rec.sourceUrl}\n페이지: ${rec.pageTitle} ${rec.pageUrl}`;
  el.preview.showModal();
}

// ─────────────────────── 순서 변경 ───────────────────────
async function persistOrder() { await db.reorder(items.map((r) => r.id)); items.forEach((r, i) => { r.order = i; }); }
async function move(id, delta) {
  const i = items.findIndex((r) => r.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= items.length) return;
  [items[i], items[j]] = [items[j], items[i]];
  await persistOrder(); render();
}
async function moveTo(fromId, beforeId) {
  const i = items.findIndex((r) => r.id === fromId);
  if (i < 0) return;
  const [rec] = items.splice(i, 1);
  const j = items.findIndex((r) => r.id === beforeId);
  items.splice(j < 0 ? items.length : j, 0, rec);
  await persistOrder(); render();
  log('info', `순서 변경: ${rec.width}×${rec.height} → #${items.indexOf(rec) + 1}`);
}

// ─────────────────────── 추가 / 삭제 ───────────────────────
async function ingest(blob, meta) {
  const rec = await makeRecord(blob, meta);
  const added = await db.addIfNew(rec);
  if (added) { items.push(rec); scheduleRender(); }
  return added;
}

let ingestChain = Promise.resolve();
function handleImageMessage(msg) {
  ingestChain = ingestChain.then(async () => {
    const st = scanStats.get(msg.scanId) || { added: 0, dup: 0, failed: 0, total: msg.total, processed: 0 };
    scanStats.set(msg.scanId, st);
    try {
      let blob;
      let method = msg.method;
      if (msg.dataUrl) blob = dataUrlToBlob(msg.dataUrl);
      else if (msg.remote) {
        // 교차 출처 이미지: 사용자가 사이트 접근 권한을 허용한 경우에만 패널에서 직접 받는다
        const r = await fetch(msg.sourceUrl, { credentials: 'omit' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        blob = await r.blob();
        method = 'panel-fetch';
      } else throw new Error(msg.error || '데이터 없음');
      const added = await ingest(blob, { sourceUrl: msg.sourceUrl, pageUrl: msg.pageUrl, pageTitle: msg.pageTitle, method });
      if (added) st.added++; else st.dup++;
      if (msg.note) log('warn', msg.note);
    } catch (e) {
      st.failed++;
      const hint = msg.remote ? ' (교차 출처: "사이트 접근 허용" 필요할 수 있음)' : '';
      log('error', `수집 실패: ${short(msg.sourceUrl)} — ${e.message || e}${msg.error && msg.dataUrl === undefined ? '' : ''}${hint}`);
    }
    st.processed++;
    setStatus(`처리 중 ${st.processed}/${st.total} · 추가 ${st.added} · 중복 ${st.dup} · 실패 ${st.failed}`, st.processed, st.total);
    if (st.done && st.processed >= st.total) finishScan(msg.scanId);
  }).catch((e) => log('error', `내부 오류: ${e.message || e}`));
}

function finishScan(scanId) {
  const st = scanStats.get(scanId);
  if (!st || st.reported) return;
  st.reported = true;
  const auto = scanId.startsWith('w');
  if (st.total === 0 && auto) { setStatus('자동 감지 중…'); return; }
  const text = `${auto ? '자동 감지' : '스캔'} 완료: 후보 ${st.total} · 추가 ${st.added} · 중복 ${st.dup} · 실패 ${st.failed}`;
  setStatus(text);
  log(st.failed ? 'warn' : 'info', text);
  render();
}

function short(u = '') { return u.length > 90 ? `${u.slice(0, 60)}…${u.slice(-25)}` : u; }

async function removeOne(id) {
  await db.remove(id);
  items = items.filter((r) => r.id !== id);
  await persistOrder(); render();
}

// ─────────────────────── 탭 / 주입 ───────────────────────
async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('활성 탭이 없습니다');
  return tab;
}

async function ensureInjected(tabId) {
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'ic:ping' });
    if (r && r.ok) return r;
  } catch { /* 아직 주입 안 됨 */ }
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content/collector.js'] });
  return chrome.tabs.sendMessage(tabId, { type: 'ic:ping' });
}

function permissionProblem(e) {
  const m = String(e && e.message || e);
  return /Cannot access|permission|host|activeTab|Missing host/i.test(m);
}

async function scan() {
  let tab;
  try {
    tab = await activeTab();
    await ensureInjected(tab.id);
    el.permRow.hidden = true;
  } catch (e) {
    handleInjectError(e);
    return;
  }
  if (!el.append.checked && items.length) {
    await clearAll(true);
    log('info', '누적 모드 꺼짐 → 기존 목록을 비우고 스캔');
  }
  const scanId = `s${Date.now()}`;
  scanStats.set(scanId, { added: 0, dup: 0, failed: 0, total: 0, processed: 0 });
  setStatus('스캔 중…', 0, 1);
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'ic:scan', resetSeen: false, options: { scanId, includeBackground: el.bg.checked } });
    if (res && res.error) throw new Error(res.error);
  } catch (e) {
    log('error', `스캔 실패: ${e.message || e}`);
    setStatus('스캔 실패');
  }
}

function handleInjectError(e) {
  const msg = e && e.message || String(e);
  if (/chrome:\/\/|chrome-extension:|webstore|extensions gallery/i.test(msg)) {
    log('error', `이 페이지(브라우저 내부/웹 스토어)는 확장 프로그램이 접근할 수 없습니다: ${msg}`);
  } else if (permissionProblem(e)) {
    el.permRow.hidden = false;
    log('warn', `페이지 접근 권한 없음: ${msg} — 툴바 아이콘을 다시 누르거나 "사이트 접근 허용"을 누르세요.`);
  } else {
    log('error', `스크립트 주입 실패: ${msg}`);
  }
  setStatus('페이지에 접근할 수 없음');
}

async function setWatch(on) {
  try {
    const tab = await activeTab();
    if (on) {
      await ensureInjected(tab.id);
      await chrome.tabs.sendMessage(tab.id, { type: 'ic:watch', on: true, options: { includeBackground: el.bg.checked } });
      watchTabId = tab.id;
      el.permRow.hidden = true;
      setStatus('자동 감지 중…');
      log('info', '자동 감지 시작 (페이지를 넘기면 새 이미지가 자동으로 추가됩니다)');
    } else {
      if (watchTabId != null) await chrome.tabs.sendMessage(watchTabId, { type: 'ic:watch', on: false }).catch(() => {});
      watchTabId = null;
      setStatus('준비');
      log('info', '자동 감지 중지');
    }
  } catch (e) {
    el.watch.checked = false;
    watchTabId = null;
    handleInjectError(e);
  }
}

// 자동 감지 중 같은 탭에서 새 문서가 로드되면 다시 주입 (권한이 있는 경우)
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (tabId !== watchTabId || info.status !== 'complete') return;
  ensureInjected(tabId)
    .then(() => chrome.tabs.sendMessage(tabId, { type: 'ic:watch', on: true, options: { includeBackground: el.bg.checked } }))
    .then(() => log('info', '페이지 새로 로드됨 → 자동 감지 재개'))
    .catch((e) => { log('warn', `새 페이지에서 자동 감지 재개 실패: ${e.message || e}`); el.watch.checked = false; watchTabId = null; });
});

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'ic:scan-start') {
    const st = scanStats.get(msg.scanId) || { added: 0, dup: 0, failed: 0, processed: 0 };
    st.total = msg.total;
    scanStats.set(msg.scanId, st);
    if (msg.total && !msg.scanId.startsWith('w')) log('info', `스캔 시작: 후보 ${msg.total}개 — ${short(msg.pageUrl)}`);
  } else if (msg.type === 'ic:image') {
    handleImageMessage(msg);
  } else if (msg.type === 'ic:scan-done') {
    ingestChain = ingestChain.then(() => {
      const st = scanStats.get(msg.scanId) || { added: 0, dup: 0, failed: 0, processed: 0 };
      st.total = msg.total; st.done = true;
      scanStats.set(msg.scanId, st);
      if (st.processed >= st.total) finishScan(msg.scanId);
    });
  }
});

// ─────────────────────── 저장 / 내보내기 ───────────────────────
function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  return chrome.downloads.download({ url, filename, saveAs: false, conflictAction: 'uniquify' })
    .finally(() => setTimeout(() => URL.revokeObjectURL(url), 60_000));
}

const stamp = () => new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);

async function saveOne(rec, index) {
  try {
    await download(rec.blob, `image-collector/${fileNameFor(rec, index)}`);
    log('info', `저장: ${fileNameFor(rec, index)}`);
  } catch (e) { log('error', `저장 실패: ${e.message || e}`); }
}

async function exportZip() {
  const sel = selectedVisible();
  if (!sel.length) return;
  setBusy(true);
  try {
    const files = [];
    for (let i = 0; i < sel.length; i++) {
      setStatus(`ZIP 준비 ${i + 1}/${sel.length}`, i, sel.length);
      files.push({ name: fileNameFor(sel[i], i), data: new Uint8Array(await sel[i].blob.arrayBuffer()), date: new Date(sel[i].addedAt) });
    }
    setStatus('ZIP 생성 중…', sel.length, sel.length);
    const zip = createZip(files);
    const name = `image-collector/images-${stamp()}.zip`;
    await download(new Blob([zip], { type: 'application/zip' }), name);
    setStatus(`ZIP 완료: ${sel.length}개, ${formatBytes(zip.length)}`);
    log('info', `ZIP 내보내기: ${sel.length}개 → ${name} (${formatBytes(zip.length)})`);
  } catch (e) {
    setStatus('ZIP 실패'); log('error', `ZIP 실패: ${e.message || e}`);
  } finally { setBusy(false); render(); }
}

async function exportPdf() {
  const sel = selectedVisible();
  if (!sel.length) return;
  setBusy(true);
  try {
    const pages = [];
    for (let i = 0; i < sel.length; i++) {
      setStatus(`PDF 변환 ${i + 1}/${sel.length}`, i, sel.length);
      try { pages.push(await toPdfJpeg(sel[i])); } catch (e) { log('error', `PDF 변환 건너뜀 #${i + 1} (${sel[i].mime}): ${e.message || e}`); }
    }
    if (!pages.length) throw new Error('변환 가능한 이미지가 없습니다');
    setStatus('PDF 생성 중…', sel.length, sel.length);
    const pdf = buildPdf(pages, { pageSize: el.pdfSize.value });
    const name = `image-collector/images-${stamp()}.pdf`;
    await download(new Blob([pdf], { type: 'application/pdf' }), name);
    setStatus(`PDF 완료: ${pages.length}쪽, ${formatBytes(pdf.length)}`);
    log('info', `PDF 내보내기: ${pages.length}쪽 → ${name} (${formatBytes(pdf.length)})`);
  } catch (e) {
    setStatus('PDF 실패'); log('error', `PDF 실패: ${e.message || e}`);
  } finally { setBusy(false); render(); }
}

async function clearAll(silent) {
  if (!silent && !confirm(`목록의 이미지 ${items.length}개를 모두 지울까요? (되돌릴 수 없습니다)`)) return;
  await db.clear();
  items = [];
  render();
  if (!silent) { log('info', '목록 초기화'); setStatus('초기화됨'); }
}

async function setSelection(pred) {
  for (const r of visibleItems()) {
    const v = pred(r);
    if (r.selected !== v) { r.selected = v; await db.update(r.id, { selected: v }); }
  }
  render();
}

async function deleteSelected() {
  const sel = selectedVisible();
  if (!sel.length || !confirm(`선택한 ${sel.length}개를 목록에서 삭제할까요?`)) return;
  for (const r of sel) await db.remove(r.id);
  const gone = new Set(sel.map((r) => r.id));
  items = items.filter((r) => !gone.has(r.id));
  await persistOrder(); render();
  log('info', `선택 삭제: ${sel.length}개`);
}

// ─────────────────────── 이벤트 연결 ───────────────────────
el.scan.addEventListener('click', scan);
el.watch.addEventListener('change', () => setWatch(el.watch.checked));
el.perm.addEventListener('click', () => {
  // 사용자 클릭 직후 바로 요청해야 권한 대화상자가 뜬다
  chrome.permissions.request({ origins: ['<all_urls>'] }).then((ok) => {
    log(ok ? 'info' : 'warn', ok ? '사이트 접근 권한 허용됨 — 다시 스캔하세요' : '사이트 접근 권한 거부됨');
    if (ok) el.permRow.hidden = true;
  }).catch((e) => log('error', `권한 요청 실패: ${e.message || e}`));
});
el.selAll.addEventListener('click', () => setSelection(() => true));
el.selNone.addEventListener('click', () => setSelection(() => false));
el.delSel.addEventListener('click', deleteSelected);
el.clear.addEventListener('click', () => clearAll(false));
el.zip.addEventListener('click', exportZip);
el.pdf.addEventListener('click', exportPdf);
for (const k of ['minW', 'minH', 'minKB', 'mime']) el[k].addEventListener('input', () => { saveSettings(); render(); });
for (const k of ['append', 'bg', 'pdfSize']) el[k].addEventListener('change', saveSettings);
el.logClear.addEventListener('click', (e) => { e.preventDefault(); logs = []; el.log.replaceChildren(); chrome.storage.local.set({ logs }); });
el.preview.addEventListener('click', (e) => { if (e.target === el.preview) el.preview.close(); });

// ─────────────────────── 시작: 목록 복원 ───────────────────────
(async () => {
  try {
    await loadSettings();
    items = await db.getAll();
    render();
    setStatus(items.length ? `저장된 목록 ${items.length}개 복원됨` : '준비');
    if (items.length) log('info', `IndexedDB 에서 ${items.length}개 복원`);
  } catch (e) {
    log('error', `초기화 실패: ${e.message || e}`);
  }
})();

