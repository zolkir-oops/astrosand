/**
 * Мост в основное приложение («Путь блогера» / Трекер жизни).
 *
 * Основное приложение хранит данные в localStorage под ключом
 * 'life-tracker-v1' на своём origin. Brainstorm пишет задачи туда же,
 * но это работает только при открытии с того же origin (собранная
 * версия на порту 8123). Когда появится сервер, этот модуль
 * поменяется на API-вызовы, сигнатуры функций сохранятся.
 */

export interface TrackerField {
  id: string;
  name: string;
}

export interface TrackerSphere {
  id: string;
  name: string;
  shape?: string;
  archived?: boolean;
}

import { TEST_MODE } from './storage';

const TRACKER_KEY = TEST_MODE ? 'life-tracker-v1-test' : 'life-tracker-v1';

const uid = () =>
  Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

const pad = (n: number) => String(n).padStart(2, '0');
const todayK = () => {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
};

interface TrackerSheet {
  id: string;
  createdAt: string;
  archivedAt: string | null;
  name?: string;
  [key: string]: unknown;
}

interface TrackerTask {
  id: string;
  text: string;
  sphereId: string | null;
  sphereIds: string[];
  sheetId: string;
  fieldId?: string | null;
  done: boolean;
  doneDate: string | null;
  hidden: boolean;
  pos: number;
  habitId: string | null;
  archivedAt: string | null;
  subs: unknown[];
  projectId?: string | null;
  stageId?: string | null;
  fromBoardId?: string;
  fromBlockId?: string;
  [key: string]: unknown;
}

interface TrackerState {
  spheres: unknown[];
  tasks: TrackerTask[];
  sheets: TrackerSheet[];
  curSheet: string | null;
  [key: string]: unknown;
}

export class TrackerUnavailableError extends Error {
  constructor() {
    super('tracker-missing');
    this.name = 'TrackerUnavailableError';
  }
}

function loadTracker(): TrackerState {
  const raw = localStorage.getItem(TRACKER_KEY);
  if (!raw) throw new TrackerUnavailableError();
  let state: TrackerState;
  try {
    state = JSON.parse(raw) as TrackerState;
  } catch {
    throw new TrackerUnavailableError();
  }
  if (!state || !Array.isArray(state.spheres) || !Array.isArray(state.tasks) || !Array.isArray(state.sheets)) {
    throw new TrackerUnavailableError();
  }
  return state;
}

function saveTracker(state: TrackerState) {
  localStorage.setItem(TRACKER_KEY, JSON.stringify(state));
}

function ensureCurrentSheet(state: TrackerState): TrackerSheet {
  let sheet = state.sheets.find((s) => s.id === state.curSheet && !s.archivedAt);
  if (!sheet) sheet = state.sheets.find((s) => !s.archivedAt);
  if (!sheet) {
    sheet = { id: uid(), createdAt: todayK(), archivedAt: null };
    state.sheets.push(sheet);
  }
  state.curSheet = sheet.id;
  return sheet;
}

function nextPos(state: TrackerState, sheetId: string): number {
  const arr = state.tasks.filter((t) => t.sheetId === sheetId && !t.hidden && !t.archivedAt);
  return arr.length ? Math.max(...arr.map((t) => t.pos || 0)) + 1 : 0;
}

function nextFieldPos(state: TrackerState, fieldId: string): number {
  const arr = state.tasks.filter((t) => t.fieldId === fieldId && !t.archivedAt);
  return arr.length ? Math.max(...arr.map((t) => t.pos || 0)) + 10 : 0;
}

function makeTask(
  state: TrackerState,
  sheetId: string,
  text: string,
  opts: { fieldId?: string | null; sphereIds?: string[]; archived?: boolean; boardId?: string; blockId?: string },
): TrackerTask {
  const sphereIds = (opts.sphereIds ?? []).filter((v, i, a) => v && a.indexOf(v) === i);
  return {
    id: uid(),
    text: text.trim().slice(0, 120),
    sphereId: sphereIds[0] ?? null,
    sphereIds,
    sheetId,
    fieldId: opts.fieldId ?? null,
    done: false,
    doneDate: null,
    hidden: false,
    pos: opts.fieldId ? nextFieldPos(state, opts.fieldId) : nextPos(state, sheetId),
    habitId: null,
    archivedAt: opts.archived ? todayK() : null,
    subs: [],
    projectId: null,
    stageId: null,
    fromBoardId: opts.boardId,
    fromBlockId: opts.blockId,
  };
}

/** Поля задач основного приложения (СЕГОДНЯ / ПОТОМ / КОГДА-НИБУДЬ и свои). */
export function listFields(): TrackerField[] {
  const state = loadTracker() as TrackerState & { fields?: { id?: string; name?: string }[] };
  const raw = Array.isArray(state.fields) ? state.fields : [];
  const fields = raw
    .filter((f) => f && typeof f.id === 'string' && f.id)
    .map((f) => ({ id: f.id as string, name: (f.name || 'ПОЛЕ').toString() }));
  if (fields.length) return fields;
  return [
    { id: 'today', name: 'СЕГОДНЯ' },
    { id: 'later', name: 'ПОТОМ' },
    { id: 'someday', name: 'КОГДА-НИБУДЬ' },
  ];
}

/** Активные сферы основного приложения. */
export function listSpheres(): TrackerSphere[] {
  const state = loadTracker() as unknown as { spheres: TrackerSphere[] };
  const spheres = Array.isArray(state.spheres) ? state.spheres : [];
  return spheres
    .filter((s) => !!s && typeof s.id === 'string' && !!s.id && !s.archived)
    .map((s) => ({ id: s.id, name: s.name || 'Сфера', shape: s.shape }));
}

/** Строки → задачи в выбранное поле и выбранные сферы (хотя бы одна сфера обязательна). */
export function appendTasks(
  lines: string[],
  fieldId: string,
  sphereIds: string[],
  boardId?: string,
  blockId?: string,
): number {
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  const spheres = (sphereIds ?? []).filter((v, i, a) => v && a.indexOf(v) === i);
  if (!clean.length || !fieldId || !spheres.length) return 0;
  const state = loadTracker();
  const sheet = ensureCurrentSheet(state);
  clean.forEach((line) => {
    state.tasks.push(makeTask(state, sheet.id, line, { fieldId, sphereIds: spheres, boardId, blockId }));
  });
  saveTracker(state);
  return clean.length;
}

export interface ArchiveListInfo {
  id: string;
  name: string;
  count: number;
}

/** Именованные листы архива основного приложения (раздел «Листы»). */
export function listArchiveLists(): ArchiveListInfo[] {
  const state = loadTracker();
  return state.sheets
    .filter((s) => s.archivedAt)
    .sort((a, b) => (a.archivedAt! < b.archivedAt! ? 1 : -1))
    .map((s) => ({
      id: s.id,
      name: s.name || 'Лист · ' + s.createdAt,
      count: state.tasks.filter((t) => t.sheetId === s.id).length,
    }));
}

/** Строки → именованный лист архива (создаётся при первом обращении). */
export function appendToArchiveList(
  name: string,
  lines: string[],
  boardId?: string,
  blockId?: string,
): number {
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  if (!clean.length) return 0;
  const state = loadTracker();
  const trimmedName = name.trim().slice(0, 60) || 'Без названия';
  let sheet = state.sheets.find((s) => s.name === trimmedName);
  if (!sheet) {
    sheet = { id: uid(), createdAt: todayK(), archivedAt: todayK(), name: trimmedName };
    state.sheets.push(sheet);
  } else if (!sheet.archivedAt) {
    sheet.archivedAt = todayK();
  }
  clean.forEach((line) => {
    state.tasks.push(makeTask(state, sheet!.id, line, { archived: true, boardId, blockId }));
  });
  saveTracker(state);
  return clean.length;
}
