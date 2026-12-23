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
const INBOX_FOLDER_ID = 'inbox-folder';
const INBOX_BOARD_ID = 'inbox-board';

const uid = () =>
  Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

let db: DB | null = null;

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
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    /* переполнение localStorage — позже уйдёт на сервер */
  }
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
  persist();
}

export function moveBoard(boardId: string, folderId: string) {
  const board = load().boards.find((b) => b.id === boardId);
  if (!board) return;
  board.folderId = folderId;
  persist();
}

export function setBoardArchived(boardId: string, archived: boolean) {
  const board = load().boards.find((b) => b.id === boardId);
  if (!board) return;
  board.archivedAt = archived ? new Date().toISOString() : null;
  persist();
}

export function deleteBoard(boardId: string) {
  const data = load();
  data.boards = data.boards.filter((b) => b.id !== boardId);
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
