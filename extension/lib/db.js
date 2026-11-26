// IndexedDB 저장소. 확장 프로그램 출처(chrome-extension://...)에 저장되므로
// 브라우저를 재시작해도 목록이 유지된다.
const DB_NAME = 'image-collector';
const DB_VERSION = 1;
const STORE = 'images';

let dbPromise = null;

export function openDb(name = DB_NAME) {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('order', 'order');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export function closeDb() {
  if (!dbPromise) return Promise.resolve();
  return dbPromise.then((db) => { db.close(); dbPromise = null; });
}

function tx(mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('transaction aborted'));
  }));
}

const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

/** 순서(order) 기준으로 정렬된 전체 목록 */
export async function getAll() {
  const all = await tx('readonly', (s) => wrap(s.getAll()));
  return all.sort((a, b) => a.order - b.order);
}

/** 메타데이터만 (blob 제외) — 목록 렌더링 시 메모리 절약용 */
export async function getAllMeta() {
  return (await getAll()).map(({ blob, ...rest }) => rest);
}

export const get = (id) => tx('readonly', (s) => wrap(s.get(id)));
export const has = async (id) => (await tx('readonly', (s) => wrap(s.getKey(id)))) !== undefined;
export const put = (rec) => tx('readwrite', (s) => wrap(s.put(rec)));
export const remove = (id) => tx('readwrite', (s) => wrap(s.delete(id)));
export const clear = () => tx('readwrite', (s) => wrap(s.clear()));
export const count = () => tx('readonly', (s) => wrap(s.count()));

export async function maxOrder() {
  return tx('readonly', (s) => new Promise((res, rej) => {
    const r = s.index('order').openCursor(null, 'prev');
    r.onsuccess = () => res(r.result ? r.result.value.order : -1);
    r.onerror = () => rej(r.error);
  }));
}

/**
 * 중복이 아니면 맨 뒤에 추가한다.
 * @returns {Promise<boolean>} 추가되었으면 true, 중복이면 false
 */
export async function addIfNew(rec) {
  return tx('readwrite', (s) => new Promise((res, rej) => {
    const g = s.getKey(rec.id);
    g.onerror = () => rej(g.error);
    g.onsuccess = () => {
      if (g.result !== undefined) return res(false);
      const c = s.index('order').openCursor(null, 'prev');
      c.onerror = () => rej(c.error);
      c.onsuccess = () => {
        rec.order = c.result ? c.result.value.order + 1 : 0;
        const p = s.put(rec);
        p.onsuccess = () => res(true);
        p.onerror = () => rej(p.error);
      };
    };
  }));
}

export async function update(id, patch) {
  return tx('readwrite', (s) => new Promise((res, rej) => {
    const g = s.get(id);
    g.onerror = () => rej(g.error);
    g.onsuccess = () => {
      if (!g.result) return res(false);
      const p = s.put({ ...g.result, ...patch });
      p.onsuccess = () => res(true);
      p.onerror = () => rej(p.error);
    };
  }));
}

/** ids 배열 순서대로 order 를 0..n-1 로 재부여 */
export async function reorder(ids) {
  return tx('readwrite', (s) => Promise.all(ids.map((id, i) => new Promise((res, rej) => {
    const g = s.get(id);
    g.onerror = () => rej(g.error);
    g.onsuccess = () => {
      if (!g.result) return res();
      g.result.order = i;
      const p = s.put(g.result);
      p.onsuccess = () => res();
      p.onerror = () => rej(p.error);
    };
  }))));
}
