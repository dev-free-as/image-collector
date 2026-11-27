// 페이지에 주입되는 수집 스크립트 (사용자가 사이드 패널에서 '스캔' 또는 '자동 감지'를 누를 때만 주입).
// - 페이지의 DOM 에서 이미지 후보를 찾고, 페이지가 이미 브라우저에 내려준 바이트를 읽어 사이드 패널로 보낸다.
// - 인증·DRM·개발자 도구 감지 등 사이트의 보호 기능은 건드리지 않는다.
//   (사이트의 스크립트/네트워크/전역 객체를 수정하거나 가로채지 않는다.)
(() => {
  if (window.__imgCollector) return;

  const sentKeys = new Set();     // 자동 감지 모드에서 이미 보낸 URL
  let observer = null;
  let debounceTimer = null;
  let scanning = false;
  let pending = false;
  let watchOptions = {};

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  function cssUrls(value) {
    const out = [];
    if (!value || value === 'none') return out;
    const re = /url\(\s*(['"]?)(.*?)\1\s*\)/g;
    let m;
    while ((m = re.exec(value))) out.push(m[2]);
    return out;
  }

  function absolutize(u) {
    try { return new URL(u, document.baseURI).href; } catch { return u; }
  }

  /** DOM 에서 이미지 후보를 문서 순서대로 수집 */
  function collectCandidates(opts = {}) {
    const list = [];
    const seen = new Set();
    const add = (url, el, kind) => {
      if (!url) return;
      url = url.startsWith('data:') || url.startsWith('blob:') ? url : absolutize(url);
      if (seen.has(url)) return;
      seen.add(url);
      list.push({ url, el, kind });
    };

    for (const img of document.images) add(img.currentSrc || img.src, img, 'img');
    document.querySelectorAll('svg image').forEach((el) => {
      add(el.getAttribute('href') || el.getAttribute('xlink:href'), el, 'svg-image');
    });
    document.querySelectorAll('video[poster]').forEach((v) => add(v.poster, v, 'poster'));
    document.querySelectorAll('input[type=image][src]').forEach((el) => add(el.src, el, 'input'));

    if (opts.includeBackground) {
      for (const el of document.querySelectorAll('body *')) {
        const bg = getComputedStyle(el).backgroundImage;
        for (const u of cssUrls(bg)) add(u, el, 'background');
      }
    }
    return list;
  }

  /** 이미 표시된 <img> 를 캔버스에 그려 PNG 로 얻는다 (blob URL 이 해제된 경우의 대안) */
  async function viaCanvas(el) {
    if (!(el instanceof HTMLImageElement) || !el.complete || !el.naturalWidth) throw new Error('이미지가 로드되지 않음');
    const c = document.createElement('canvas');
    c.width = el.naturalWidth;
    c.height = el.naturalHeight;
    c.getContext('2d').drawImage(el, 0, 0);
    const blob = await new Promise((res, rej) => {
      try { c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob 실패'))), 'image/png'); } catch (e) { rej(e); }
    });
    return blob;
  }

  async function grab(c) {
    const base = { sourceUrl: c.url.startsWith('data:') ? `data:(${c.url.length} chars)` : c.url, kind: c.kind };
    if (c.url.startsWith('data:')) return { ...base, dataUrl: c.url, method: 'data-url' };
    let fetchErr;
    try {
      const r = await fetch(c.url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const blob = await r.blob();
      if (!blob.size) throw new Error('빈 응답 (0 바이트)');
      return { ...base, dataUrl: await blobToDataUrl(blob), method: c.url.startsWith('blob:') ? 'blob' : 'fetch' };
    } catch (e) { fetchErr = e; }
    try {
      const blob = await viaCanvas(c.el);
      return { ...base, dataUrl: await blobToDataUrl(blob), method: 'canvas', note: `원본 읽기 실패(${fetchErr.message}) → 화면 이미지를 PNG 로 재인코딩` };
    } catch (e2) {
      return {
        ...base,
        error: `${fetchErr.message}; canvas: ${e2.message}`,
        // http(s) 교차 출처 이미지는 사이드 패널이 (권한이 있으면) 직접 받아오도록 URL 만 넘긴다
        remote: /^https?:/.test(c.url),
      };
    }
  }

  async function scan(opts = {}) {
    const started = Date.now();
    const cands = collectCandidates(opts).filter((c) => !opts.onlyNew || !sentKeys.has(c.url));
    const scanId = opts.scanId || `s${started}`;
    let ok = 0, failed = 0, idx = 0;
    send({ type: 'ic:scan-start', scanId, total: cands.length, pageUrl: location.href });

    const queue = cands.slice();
    const worker = async () => {
      while (queue.length) {
        const c = queue.shift();
        const i = idx++;
        const res = await grab(c);
        sentKeys.add(c.url);
        if (res.error) failed++; else ok++;
        send({ type: 'ic:image', scanId, index: i, total: cands.length, pageUrl: location.href, pageTitle: document.title, ...res });
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
    const summary = { type: 'ic:scan-done', scanId, total: cands.length, ok, failed, ms: Date.now() - started, pageUrl: location.href };
    send(summary);
    return summary;
  }

  function send(msg) {
    try {
      const p = chrome.runtime.sendMessage(msg);
      if (p && p.catch) p.catch(() => {}); // 패널이 닫혀 있으면 무시
    } catch { /* 확장 프로그램이 다시 로드된 경우 */ }
  }

  async function runWatchScan() {
    if (scanning) { pending = true; return; }
    scanning = true;
    try { await scan({ ...watchOptions, onlyNew: true, scanId: `w${Date.now()}` }); } finally {
      scanning = false;
      if (pending) { pending = false; schedule(); }
    }
  }

  function schedule() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(runWatchScan, 350);
  }

  function onImgLoad(e) { if (e.target instanceof HTMLImageElement) schedule(); }

  function startWatch(opts = {}) {
    watchOptions = opts;
    if (observer) return;
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset', 'style', 'href', 'poster'],
    });
    document.addEventListener('load', onImgLoad, true);
    schedule();
  }

  function stopWatch() {
    if (observer) observer.disconnect();
    observer = null;
    document.removeEventListener('load', onImgLoad, true);
    clearTimeout(debounceTimer);
  }

  window.__imgCollector = { collectCandidates, grab, scan, startWatch, stopWatch, get watching() { return !!observer; } };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('ic:')) return false;
    if (msg.type === 'ic:ping') { sendResponse({ ok: true, watching: !!observer, url: location.href }); return false; }
    if (msg.type === 'ic:scan') {
      if (msg.resetSeen) sentKeys.clear();
      scan(msg.options || {}).then(sendResponse, (e) => sendResponse({ error: String(e) }));
      return true;
    }
    if (msg.type === 'ic:watch') {
      if (msg.on) startWatch(msg.options || {}); else stopWatch();
      sendResponse({ ok: true, watching: !!observer });
      return false;
    }
    return false;
  });
})();
