/**
 * Модуль хранения Brainstorm.
 * Сейчас данные лежат в localStorage. Позже этот модуль заменяется на
 * HTTP-клиент к серверу — экраны и холст от источника данных не зависят.
 */

export interface Folder {
  id: string;
  name: string;
  /** Системная папка «Входящие» — нельзя переименовать/удалить. */
  system?: boolean;
  createdAt: string;
}

export interface Board {
  id: string;
  folderId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  scene: BoardScene | null;
}

export interface BoardScene {
  elements: unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown> | null;
}

interface DB {
  v: 1;
  folders: Folder[];
  boards: Board[];
}

export const TEST_MODE =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('test') === '1';
const KEY = TEST_MODE ? 'brainstorm-v1-test' : 'brainstorm-v1';
const META_KEY = KEY + '-meta';
const IDB_NAME = 'astrosand-brainstorm-idb';
const IDB_STORE = 'kv';
const LOCALSTORAGE_SAFE_LIMIT = 1_800_000;
const SYNC_TOK_KEY = 'astrosand-sync-token';
const INBOX_FOLDER_ID = 'inbox-folder';
const INBOX_BOARD_ID = 'inbox-board';

function openIDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          if (!req.result.objectStoreNames.contains(IDB_STORE)) {
            req.result.createObjectStore(IDB_STORE);
          }
        } catch { /* ignore */ }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const idb = await openIDB();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key: string, val: unknown): Promise<boolean> {
  const idb = await openIDB();
  if (!idb) return false;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(val, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function stripScenes(data: DB): DB {
  return {
    v: 1,
    folders: (data.folders || []).slice(),
    boards: (data.boards || []).map((b) => ({ ...b, scene: null })),
  };
}

let db: DB | null = null;
let syncTimer: number | null = null;
let syncBusy = false;
let hydratePromise: Promise<boolean> | null = null;
const deletedFolders = new Set<string>();
const deletedBoards = new Set<string>();

const uid = () =>
  Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

function syncHeaders(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const tk = localStorage.getItem(SYNC_TOK_KEY) || '';
    if (tk) h['Authorization'] = 'Bearer ' + tk;
  } catch { /* ignore */ }
  return h;
}

function mergeDB(local: DB, remote: DB): { merged: DB; localAhead: boolean } {
  const fMap = new Map<string, Folder>();
  const bMap = new Map<string, Board>();
  let localAhead = false;

  for (const f of remote.folders || []) if (f && f.id && !deletedFolders.has(f.id)) fMap.set(f.id, f);
  for (const f of local.folders || []) {
    if (!f || !f.id || deletedFolders.has(f.id)) continue;
    if (!fMap.has(f.id)) { fMap.set(f.id, f); localAhead = true; }
  }
  for (const b of remote.boards || []) if (b && b.id && !deletedBoards.has(b.id)) bMap.set(b.id, b);
  for (const b of local.boards || []) {
    if (!b || !b.id || deletedBoards.has(b.id)) continue;
    const old = bMap.get(b.id);
    if (!old) { bMap.set(b.id, b); localAhead = true; continue; }
    const tLoc = Date.parse(b.updatedAt || '') || 0;
    const tRem = Date.parse(old.updatedAt || '') || 0;
    if (tLoc > tRem) {
      bMap.set(b.id, (!b.scene && old.scene) ? { ...b, scene: old.scene } : b);
      if (b.scene || !old.scene) localAhead = true;
    } else if (tLoc === tRem && b.scene && !old.scene) {
      bMap.set(b.id, b);
      localAhead = true;
    }
  }
  if (deletedBoards.size || deletedFolders.size) localAhead = true;
  const merged: DB = { v: 1, folders: [...fMap.values()], boards: [...bMap.values()] };
  ensureInbox(merged);
  return { merged, localAhead };
}

function writeLocalOnly() {
  if (!db) return;
  void idbSet(KEY, db);
  try {
    localStorage.setItem(META_KEY, JSON.stringify(stripScenes(db)));
  } catch { /* ignore */ }
  try {
    const raw = JSON.stringify(db);
    if (raw.length <= LOCALSTORAGE_SAFE_LIMIT) {
      localStorage.setItem(KEY, raw);
    }
  } catch {
    /* переполнение localStorage — полная версия хранится в IndexedDB и на сервере */
  }
}

export function hydrateLocal(onUpdate?: () => void): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (hydratePromise) {
    return hydratePromise.then((ok) => {
      if (ok) onUpdate?.();
      return ok;
    });
  }
  hydratePromise = (async () => {
    const stored = await idbGet<DB>(KEY);
    if (stored && stored.v === 1 && Array.isArray(stored.boards) && Array.isArray(stored.folders)) {
      const cur = load();
      const { merged } = mergeDB(cur, stored);
      db = merged;
      try {
        localStorage.setItem(META_KEY, JSON.stringify(stripScenes(db)));
      } catch { /* ignore */ }
      onUpdate?.();
      return true;
    }
    return false;
  })();
  return hydratePromise;
}

export type SyncEvent = { ok: boolean; status?: number; uploaded?: boolean; syncing?: boolean };
let syncListener: ((ev: SyncEvent) => void) | null = null;
export function setSyncListener(fn: ((ev: SyncEvent) => void) | null) {
  syncListener = fn;
}

async function putBrainstorm(bodyObj: Record<string, unknown>, allowKeepalive: boolean): Promise<{ ok: boolean; status: number }> {
  const payload = JSON.stringify(bodyObj);
  const keepalive = allowKeepalive && payload.length < 60_000;
  try {
    const res = await fetch('/api/brainstorm', { method: 'PUT', headers: syncHeaders(), body: payload, keepalive });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

export async function flushRemote(notifyUploaded = false): Promise<boolean> {
  if (TEST_MODE || !db || typeof window === 'undefined') return false;
  if (syncTimer !== null) { window.clearTimeout(syncTimer); syncTimer = null; }
  const snapshot = db;
  const delF = [...deletedFolders];
  const delB = [...deletedBoards];
  const fullBody = {
    ...snapshot,
    _deletedFolders: delF,
    _deletedBoards: delB,
  };
  const fullPayload = JSON.stringify(fullBody);

  if (fullPayload.length <= 700_000) {
    const single = await putBrainstorm(fullBody, true);
    if (single.ok) {
      delF.forEach((id) => deletedFolders.delete(id));
      delB.forEach((id) => deletedBoards.delete(id));
      syncListener?.({ ok: true, uploaded: notifyUploaded });
      return true;
    }
    if (single.status === 401 || snapshot.boards.length <= 1) {
      syncListener?.({ ok: false, status: single.status });
      return false;
    }
    /* Если прокси отбил (например 413) или сетевой сбой при нескольких досках — пробуем поштучно */
  }

  let allOk = true;
  let firstErrStatus = 0;

  if (delF.length || delB.length || snapshot.boards.length === 0) {
    const head = await putBrainstorm({
      v: 1,
      folders: snapshot.folders,
      boards: [],
      _deletedFolders: delF,
      _deletedBoards: delB,
    }, false);
    if (!head.ok) {
      allOk = false;
      firstErrStatus = head.status;
    }
  }

  if (allOk || firstErrStatus !== 401) {
    for (const board of snapshot.boards) {
      const r = await putBrainstorm({
        v: 1,
        folders: snapshot.folders,
        boards: [board],
      }, false);
      if (!r.ok) {
        allOk = false;
        if (!firstErrStatus) firstErrStatus = r.status;
        if (r.status === 401) break;
      }
    }
  }

  if (allOk) {
    delF.forEach((id) => deletedFolders.delete(id));
    delB.forEach((id) => deletedBoards.delete(id));
    syncListener?.({ ok: true, uploaded: notifyUploaded });
    return true;
  }
  syncListener?.({ ok: false, status: firstErrStatus });
  return false;
}

function scheduleRemotePush() {
  if (TEST_MODE || typeof window === 'undefined') return;
  if (syncTimer !== null) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => { void flushRemote(false); }, 500);
}

export async function syncFromServer(onUpdate?: () => void): Promise<boolean> {
  if (TEST_MODE || syncBusy || typeof window === 'undefined') return false;
  syncBusy = true;
  syncListener?.({ ok: true, syncing: true });
  let failed = false;
  try {
    await hydrateLocal(onUpdate);
    const res = await fetch('/api/brainstorm', { headers: syncHeaders(), cache: 'no-store' });
    if (!res.ok) {
      failed = true;
      syncListener?.({ ok: false, status: res.status, syncing: false });
      return false;
    }
    const data = await res.json();
    const remote = data?.brainstorm as DB | null;
    const local = load();
    if (remote && remote.v === 1 && Array.isArray(remote.boards) && Array.isArray(remote.folders)) {
      const { merged, localAhead } = mergeDB(local, remote);
      db = merged;
      writeLocalOnly();
      onUpdate?.();
      if (localAhead) await flushRemote(true);
      return true;
    } else if (local.boards.length > 1 || local.folders.length > 1) {
      await flushRemote(true);
    }
  } catch {
    failed = true;
    syncListener?.({ ok: false, status: 0, syncing: false });
  } finally {
    syncBusy = false;
    if (!failed) syncListener?.({ ok: true, syncing: false });
  }
  return false;
}

if (typeof window !== 'undefined' && !TEST_MODE) {
  window.addEventListener('pagehide', () => flushRemote());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushRemote();
  });
}

function load(): DB {
  if (db) return db;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DB;
      if (parsed && parsed.v === 1 && Array.isArray(parsed.folders) && Array.isArray(parsed.boards)) {
        db = parsed;
        ensureInbox(db);
        return db;
      }
    }
  } catch {
    /* повреждённые данные — начинаем с чистого листа */
  }
  db = { v: 1, folders: [], boards: [] };
  ensureInbox(db);
  persist();
  return db;
}

function ensureInbox(data: DB) {
  if (!data.folders.some((f) => f.id === INBOX_FOLDER_ID)) {
    data.folders.unshift({
      id: INBOX_FOLDER_ID,
      name: 'Входящие',
      system: true,
      createdAt: new Date().toISOString(),
    });
  }
  if (!data.boards.some((b) => b.id === INBOX_BOARD_ID)) {
    const now = new Date().toISOString();
    data.boards.unshift({
      id: INBOX_BOARD_ID,
      folderId: INBOX_FOLDER_ID,
      name: 'Входящие',
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      scene: null,
    });
  }
}

function persist() {
  if (!db) return;
  writeLocalOnly();
  scheduleRemotePush();
}

export const INBOX = { folderId: INBOX_FOLDER_ID, boardId: INBOX_BOARD_ID };

/* ---------- папки ---------- */

export function listFolders(): Folder[] {
  return load().folders.slice();
}

export function getFolder(folderId: string): Folder | null {
  return load().folders.find((f) => f.id === folderId) ?? null;
}

export function createFolder(name: string): Folder {
  const folder: Folder = {
    id: uid(),
    name: name.trim() || 'Новая папка',
    createdAt: new Date().toISOString(),
  };
  load().folders.push(folder);
  persist();
  return folder;
}

export function renameFolder(folderId: string, name: string) {
  const folder = load().folders.find((f) => f.id === folderId);
  if (!folder || folder.system) return;
  folder.name = name.trim() || folder.name;
  persist();
}

/** При удалении папки её доски переезжают во «Входящие». */
export function deleteFolder(folderId: string) {
  const data = load();
  const folder = data.folders.find((f) => f.id === folderId);
  if (!folder || folder.system) return;
  data.boards.forEach((b) => {
    if (b.folderId === folderId) b.folderId = INBOX_FOLDER_ID;
  });
  data.folders = data.folders.filter((f) => f.id !== folderId);
  deletedFolders.add(folderId);
  persist();
}

/* ---------- доски ---------- */

export function listBoards(folderId?: string, archived?: boolean): Board[] {
  let all = load().boards;
  if (folderId) all = all.filter((b) => b.folderId === folderId);
  if (archived === true) all = all.filter((b) => !!b.archivedAt);
  else if (archived === false) all = all.filter((b) => !b.archivedAt);
  return all.slice();
}

export function countBoards(folderId: string): number {
  return load().boards.filter((b) => b.folderId === folderId && !b.archivedAt).length;
}

export function getBoard(boardId: string): Board | null {
  return load().boards.find((b) => b.id === boardId) ?? null;
}

export function createBoard(folderId: string, name: string): Board {
  const now = new Date().toISOString();
  const board: Board = {
    id: uid(),
    folderId,
    name: name.trim() || 'Без названия',
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    scene: null,
  };
  load().boards.push(board);
  persist();
  return board;
}

export function renameBoard(boardId: string, name: string) {
  const board = load().boards.find((b) => b.id === boardId);
  if (!board) return;
  board.name = name.trim() || board.name;
  board.updatedAt = new Date().toISOString();
  persist();
}

export function moveBoard(boardId: string, folderId: string) {
  const board = load().boards.find((b) => b.id === boardId);
  if (!board) return;
  board.folderId = folderId;
  board.updatedAt = new Date().toISOString();
  persist();
}

export function setBoardArchived(boardId: string, archived: boolean) {
  const board = load().boards.find((b) => b.id === boardId);
  if (!board) return;
  board.archivedAt = archived ? new Date().toISOString() : null;
  board.updatedAt = new Date().toISOString();
  persist();
}

export function deleteBoard(boardId: string) {
  const data = load();
  data.boards = data.boards.filter((b) => b.id !== boardId);
  deletedBoards.add(boardId);
  persist();
}

/* ---------- сцена доски (холст) ---------- */

export function saveScene(boardId: string, scene: BoardScene) {
  const board = load().boards.find((b) => b.id === boardId);
  if (!board) return;
  board.scene = scene;
  board.updatedAt = new Date().toISOString();
  persist();
}
