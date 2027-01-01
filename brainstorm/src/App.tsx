import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Excalidraw, FONT_FAMILY, convertToExcalidrawElements } from '@excalidraw/excalidraw';
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import * as storage from './storage';
import * as tracker from './tracker';

/**
 * Brainstorm: папки → доски → бесконечный холст Excalidraw.
 * С холста блок выделяется кнопкой «Отправить»: отмеченные строки
 * уходят в Задачи основного приложения или в именованный лист архива,
 * на доске остаётся маленькая подпись рядом с блоком.
 */

type Screen =
  | { name: 'folders' }
  | { name: 'boards'; folderId: string }
  | { name: 'board'; boardId: string };

type Modal =
  | { kind: 'prompt'; title: string; initial?: string; placeholder?: string; okLabel?: string; onOk: (v: string) => void }
  | { kind: 'confirm'; title: string; text: string; okLabel?: string; danger?: boolean; onOk: () => void }
  | { kind: 'menu'; title: string; items: { label: string; danger?: boolean; onClick: () => void }[] }
  | { kind: 'pickFolder'; boardId: string };

const MN3 = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const fmtShort = (iso: string) => {
  const d = new Date(iso);
  return d.getDate() + ' ' + MN3[d.getMonth()];
};
const fmtToday = () => {
  const d = new Date();
  return d.getDate() + ' ' + MN3[d.getMonth()];
};
const plural = (n: number, a: string, b: string, c: string) => {
  const n10 = n % 10, n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return a;
  if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return b;
  return c;
};

/* ---------- стартовые блоки пустой доски ---------- */

function starterElements(): OrderedExcalidrawElement[] {
  const nunito = FONT_FAMILY.Nunito;
  const excalifont = FONT_FAMILY.Excalifont;
  // Цвета «как рисует сцена»: тёмная тема инвертирует холст фильтром.
  const converted = convertToExcalidrawElements([
    {
      type: 'text',
      x: 60,
      y: 240,
      width: 760,
      text: 'Проверка печати\nДвойной тап — и пиши по-русски',
      fontSize: 28,
      fontFamily: nunito,
      strokeColor: '#1e1e1e',
    },
    {
      type: 'text',
      x: 60,
      y: 350,
      width: 680,
      text: '- покупки: лампа, плед\n- позвонить маме\n- идея поста про утро\n- строка с «ёлочками» и буквой ё',
      fontSize: 21,
      fontFamily: nunito,
      strokeColor: '#343a40',
    },
    {
      type: 'text',
      x: 60,
      y: 520,
      width: 760,
      text: 'А это шрифт Excalifont',
      fontSize: 30,
      fontFamily: excalifont,
      strokeColor: '#1e1e1e',
    },
    {
      type: 'text',
      x: 60,
      y: 590,
      width: 760,
      text: 'Таскай блоки и двигай холст двумя пальцами.',
      fontSize: 18,
      fontFamily: nunito,
      strokeColor: '#868e96',
    },
  ] as never) as OrderedExcalidrawElement[];
  return converted.map((el) =>
    el.type === 'text' ? { ...el, width: el.width * 1.3 } : el,
  ) as OrderedExcalidrawElement[];
}

function hintElement(): OrderedExcalidrawElement[] {
  const converted = convertToExcalidrawElements([
    {
      type: 'text',
      x: 60,
      y: 240,
      width: 680,
      text: 'Новая доска\nДвойной тап по холсту — и пиши.',
      fontSize: 24,
      fontFamily: FONT_FAMILY.Nunito,
      strokeColor: '#868e96',
    },
  ] as never) as OrderedExcalidrawElement[];
  return converted.map((el) =>
    el.type === 'text' ? { ...el, width: el.width * 1.3 } : el,
  ) as OrderedExcalidrawElement[];
}

/* ---------- модалки ---------- */

function ModalRenderer({
  modal,
  close,
  bump,
  showToast,
}: {
  modal: Modal;
  close: () => void;
  bump: () => void;
  showToast: (t: string) => void;
}) {
  const [value, setValue] = useState(modal.kind === 'prompt' ? modal.initial ?? '' : '');
  const done = (fn: () => void) => {
    close();
    fn();
  };

  let inner: React.ReactNode = null;
  if (modal.kind === 'prompt') {
    inner = (
      <>
        <h3>{modal.title}</h3>
        <input
          className="prompt-input"
          autoFocus
          value={value}
          placeholder={modal.placeholder ?? ''}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const v = value.trim();
              if (v) done(() => modal.onOk(v));
            }
          }}
        />
        <div className="row2">
          <button type="button" onClick={close}>Отмена</button>
          <button
            type="button"
            className="pri"
            disabled={!value.trim()}
            onClick={() => done(() => modal.onOk(value.trim()))}
          >
            {modal.okLabel ?? 'Готово'}
          </button>
        </div>
      </>
    );
  } else if (modal.kind === 'confirm') {
    inner = (
      <>
        <h3>{modal.title}</h3>
        <p className="sheet-note">{modal.text}</p>
        <div className="row2">
          <button type="button" onClick={close}>Отмена</button>
          <button type="button" className={modal.danger ? 'danger' : 'pri'} onClick={() => done(modal.onOk)}>
            {modal.okLabel ?? 'Подтвердить'}
          </button>
        </div>
      </>
    );
  } else if (modal.kind === 'menu') {
    inner = (
      <>
        <h3>{modal.title}</h3>
        <div className="colbtns">
          {modal.items.map((it, i) => (
            <button
              key={i}
              type="button"
              style={it.danger ? { color: '#ff8787' } : undefined}
              onClick={() => done(it.onClick)}
            >
              {it.label}
            </button>
          ))}
        </div>
        <div className="row2">
          <button type="button" onClick={close}>Отмена</button>
        </div>
      </>
    );
  } else if (modal.kind === 'pickFolder') {
    const board = storage.getBoard(modal.boardId);
    inner = (
      <>
        <h3>В какую папку</h3>
        <p className="sheet-note">Доска «{board?.name}» переедет в выбранную папку.</p>
        <div className="colbtns">
          {storage.listFolders().map((f) => (
            <button
              key={f.id}
              type="button"
              className={board && board.folderId === f.id ? 'on' : ''}
              onClick={() =>
                done(() => {
                  storage.moveBoard(modal.boardId, f.id);
                  bump();
                  showToast('Доска в папке «' + f.name + '»');
                })
              }
            >
              {f.name}
            </button>
          ))}
        </div>
        <div className="row2">
          <button type="button" onClick={close}>Отмена</button>
        </div>
      </>
    );
  }

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="sheet-box">{inner}</div>
    </div>
  );
}

/* ---------- экраны: папки и доски ---------- */

type ModalSetter = (m: Modal | null) => void;

function FoldersScreen({
  bump,
  openFolder,
  setModal,
}: {
  bump: () => void;
  openFolder: (folderId: string) => void;
  setModal: ModalSetter;
}) {
  const folders = storage.listFolders();
  return (
    <div className="screen">
      <div className="scr-head">
        <div className="titles">
          <div className="scr-title">Brainstorm</div>
          <div className="scr-sub">Папки и доски. Входящие — сюда падают голосовые из Telegram и доски из удалённых папок.</div>
        </div>
        {window.self === window.top && location.pathname.includes('brainstorm-app/') ? (
          <a className="head-link" href="../index.html">‹ ASTROSAND</a>
        ) : null}
      </div>
      <button
        type="button"
        className="add-line-btn"
        onClick={() =>
          setModal({
            kind: 'prompt',
            title: 'Новая папка',
            placeholder: 'Например: Отношения',
            okLabel: 'Создать',
            onOk: (name) => {
              storage.createFolder(name);
              bump();
            },
          })
        }
      >
        + Новая папка
      </button>
      <div className="list-frame">
        <div className="list-label">Папки · {folders.length}</div>
        {folders.map((f) => {
          const cnt = storage.countBoards(f.id);
          return (
            <div
              key={f.id}
              className="row-item"
              role="button"
              tabIndex={0}
              onClick={() => openFolder(f.id)}
              onKeyDown={(e) => { if (e.key === 'Enter') openFolder(f.id); }}
            >
              <div className="grow">
                <div className="rname">{f.name}</div>
                <div className="rmeta">{cnt} {plural(cnt, 'доска', 'доски', 'досок')}</div>
              </div>
              {f.system ? (
                <span className="sys-badge">система</span>
              ) : (
                <button
                  type="button"
                  className="menu-btn"
                  aria-label="Меню папки"
                  onClick={(e) => {
                    e.stopPropagation();
                    setModal({
                      kind: 'menu',
                      title: f.name,
                      items: [
                        {
                          label: 'Переименовать',
                          onClick: () =>
                            setModal({
                              kind: 'prompt',
                              title: 'Переименовать папку',
                              initial: f.name,
                              okLabel: 'Готово',
                              onOk: (name) => {
                                storage.renameFolder(f.id, name);
                                bump();
                              },
                            }),
                        },
                        {
                          label: 'Удалить папку',
                          danger: true,
                          onClick: () =>
                            setModal({
                              kind: 'confirm',
                              title: 'Удалить папку?',
                              text: 'Папка «' + f.name + '» удалится. Её доски (' + cnt + ') переедут во «Входящие» и не пропадут.',
                              okLabel: 'Удалить',
                              danger: true,
                              onOk: () => {
                                storage.deleteFolder(f.id);
                                bump();
                              },
                            }),
                        },
                      ],
                    });
                  }}
                >
                  ⋯
                </button>
              )}
              <span className="rchev">›</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BoardsScreen({
  folderId,
  bump,
  onBack,
  onOpenBoard,
  setModal,
  showToast,
}: {
  folderId: string;
  bump: () => void;
  onBack: () => void;
  onOpenBoard: (boardId: string) => void;
  setModal: ModalSetter;
  showToast: (t: string) => void;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const folder = storage.getFolder(folderId);
  const boards = storage.listBoards(folderId, false);
  const archived = storage.listBoards(folderId, true);

  const namePrompt = (board: storage.Board) =>
    setModal({
      kind: 'prompt',
      title: 'Переименовать доску',
      initial: board.name,
      okLabel: 'Готово',
      onOk: (name) => {
        storage.renameBoard(board.id, name);
        bump();
      },
    });

  const menuFor = (board: storage.Board) =>
    setModal({
      kind: 'menu',
      title: board.name,
      items: board.archivedAt
        ? [
            { label: 'Открыть', onClick: () => onOpenBoard(board.id) },
            {
              label: 'Вернуть из архива',
              onClick: () => {
                storage.setBoardArchived(board.id, false);
                bump();
                showToast('Доска возвращена из архива');
              },
            },
            {
              label: 'Удалить навсегда',
              danger: true,
              onClick: () =>
                setModal({
                  kind: 'confirm',
                  title: 'Удалить доску?',
                  text: 'Доска «' + board.name + '» удалится вместе с холстом. Действие нельзя отменить.',
                  okLabel: 'Удалить',
                  danger: true,
                  onOk: () => {
                    storage.deleteBoard(board.id);
                    bump();
                  },
                }),
            },
          ]
        : [
            { label: 'Открыть', onClick: () => onOpenBoard(board.id) },
            { label: 'Переименовать', onClick: () => namePrompt(board) },
            { label: 'В другую папку', onClick: () => setModal({ kind: 'pickFolder', boardId: board.id }) },
            {
              label: 'В архив',
              onClick: () => {
                storage.setBoardArchived(board.id, true);
                bump();
                showToast('Доска в архиве · открывается как обычно');
              },
            },
            {
              label: 'Удалить',
              danger: true,
              onClick: () =>
                setModal({
                  kind: 'confirm',
                  title: 'Удалить доску?',
                  text: 'Доска «' + board.name + '» удалится вместе с холстом. Действие нельзя отменить.',
                  okLabel: 'Удалить',
                  danger: true,
                  onOk: () => {
                    storage.deleteBoard(board.id);
                    bump();
                  },
                }),
            },
          ],
    });

  const row = (board: storage.Board) => (
    <div
      key={board.id}
      className="row-item"
      role="button"
      tabIndex={0}
      onClick={() => onOpenBoard(board.id)}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpenBoard(board.id); }}
    >
      <div className="grow">
        <div className="rname">{board.name}</div>
        <div className="rmeta">
          обновлено {fmtShort(board.updatedAt)}
          {Array.isArray(board.scene?.elements) ? ' · блоков ' + board.scene.elements.length : ''}
          {board.archivedAt ? ' · в архиве с ' + fmtShort(board.archivedAt) : ''}
        </div>
      </div>
      <button
        type="button"
        className="menu-btn"
        aria-label="Меню доски"
        onClick={(e) => {
          e.stopPropagation();
          menuFor(board);
        }}
      >
        ⋯
      </button>
      <span className="rchev">›</span>
    </div>
  );

  return (
    <div className="screen">
      <div className="scr-head">
        <button type="button" className="icon-btn" aria-label="К папкам" onClick={onBack}>←</button>
        <div className="titles">
          <div className="scr-title">{folder?.name ?? 'Папка'}</div>
          <div className="scr-sub">{boards.length} {plural(boards.length, 'доска', 'доски', 'досок')}</div>
        </div>
      </div>
      <button
        type="button"
        className="add-line-btn"
        onClick={() =>
          setModal({
            kind: 'prompt',
            title: 'Новая доска',
            placeholder: 'Название доски',
            okLabel: 'Создать',
            onOk: (name) => {
              const board = storage.createBoard(folderId, name);
              bump();
              onOpenBoard(board.id);
            },
          })
        }
      >
        + Новая доска
      </button>
      <div className="list-frame">
        <div className="list-label">Доски</div>
        {boards.length ? boards.map(row) : <div className="empty-note">Досок пока нет.<br />Создай первую — двойной тап по холсту, и пиши.</div>}
        <button type="button" className="arch-toggle" onClick={() => setShowArchived((v) => !v)}>
          <span>Архив досок · {archived.length}</span>
          <span>{showArchived ? '–' : '+'}</span>
        </button>
        {showArchived && (archived.length ? archived.map(row) : <div className="empty-note">Архив пуст.</div>)}
      </div>
    </div>
  );
}

/* ---------- доска: холст и отправка строк ---------- */

const lineKey = (index: number, text: string) => {
  const t = text.trim();
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return index + ':' + h.toString(36);
};

interface SentLine {
  index: number;
  text: string;
}

interface SentBlock {
  blockId: string;
  lines: SentLine[];
}

interface SendResult {
  perBlock: SentBlock[];
  destLabel: string;
  destKey: string;
  total: number;
}

function SendSheet({
  boardId,
  blocks,
  onClose,
  onSent,
}: {
  boardId: string;
  blocks: { id: string; text: string; sent: Record<string, string> }[];
  onClose: () => void;
  onSent: (r: SendResult) => void;
}) {
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [kind, setKind] = useState<'tasks' | 'archive'>('tasks');
  const [fieldId, setFieldId] = useState<string | null>(() => {
    try {
      const fs = tracker.listFields();
      return (fs.find((f) => f.id === 'today') ?? fs[0])?.id ?? null;
    } catch {
      return null;
    }
  });
  const [sphereIds, setSphereIds] = useState<Set<string>>(new Set());
  const [archName, setArchName] = useState('');
  const [archExistingId, setArchExistingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const lists = useMemo(() => {
    try {
      return tracker.listArchiveLists();
    } catch {
      return [] as tracker.ArchiveListInfo[];
    }
  }, []);
  const fields = useMemo(() => {
    try {
      return tracker.listFields();
    } catch {
      return [] as tracker.TrackerField[];
    }
  }, []);
  const spheres = useMemo(() => {
    try {
      return tracker.listSpheres();
    } catch {
      return [] as tracker.TrackerSphere[];
    }
  }, []);
  const existingName = lists.find((l) => l.id === archExistingId)?.name ?? '';
  const finalArchName = archName.trim() || existingName;
  const fieldName = fields.find((f) => f.id === fieldId)?.name ?? '';
  const chosenSphereIds = spheres.map((s) => s.id).filter((id) => sphereIds.has(id));
  const chosenSphereNames = spheres.filter((s) => sphereIds.has(s.id)).map((s) => s.name);

  const toggle = (key: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const toggleSphere = (id: string) =>
    setSphereIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const blockKeys = (b: { id: string; text: string; sent: Record<string, string> }) =>
    b.text
      .split('\n')
      .map((text, index) => ({ text, index }))
      .filter((l) => l.text.trim() && !b.sent[lineKey(l.index, l.text)])
      .map((l) => b.id + '\n' + l.index);

  const toggleBlock = (b: { id: string; text: string; sent: Record<string, string> }) => {
    const keys = blockKeys(b);
    setChecked((prev) => {
      const next = new Set(prev);
      if (keys.length && keys.every((k) => next.has(k))) keys.forEach((k) => next.delete(k));
      else keys.forEach((k) => next.add(k));
      return next;
    });
  };

  const allKeys = blocks.flatMap(blockKeys);
  const selectAll = () => setChecked(new Set(allKeys));
  const clearAll = () => setChecked(new Set());

  const perBlock: SentBlock[] = blocks
    .map((b) => ({
      blockId: b.id,
      lines: b.text
        .split('\n')
        .map((text, index) => ({ index, text }))
        .filter((l) => l.text.trim() && checked.has(b.id + '\n' + l.index)),
    }))
    .filter((b) => b.lines.length > 0);
  const total = perBlock.reduce((n, b) => n + b.lines.length, 0);
  const canSend =
    total > 0 &&
    (kind === 'tasks' ? !!fieldId && chosenSphereIds.length > 0 : finalArchName.length > 0);

  const confirm = () => {
    try {
      let destLabel: string;
      let destKey: string;
      if (kind === 'tasks') {
        if (!fieldId || !chosenSphereIds.length) return;
        perBlock.forEach((b) =>
          tracker.appendTasks(b.lines.map((l) => l.text), fieldId, chosenSphereIds, boardId, b.blockId),
        );
        destLabel =
          'Задачи · ' + fieldName + ' · ' + chosenSphereNames.join(', ');
        destKey = 'tasks:' + fieldId + ':' + chosenSphereIds.join(',');
      } else {
        perBlock.forEach((b) =>
          tracker.appendToArchiveList(finalArchName, b.lines.map((l) => l.text), boardId, b.blockId),
        );
        destLabel = 'Лист «' + finalArchName + '»';
        destKey = 'arch:' + finalArchName;
      }
      onSent({ perBlock, destLabel, destKey, total });
    } catch (e) {
      if (e instanceof tracker.TrackerUnavailableError) {
        setError(
          'Основное приложение не найдено на этом адресе. Открой трекер и Brainstorm с одного адреса (порт 8123) — localStorage у разных портов разный, и строки уйдут в задачи.',
        );
      } else {
        setError('Не удалось отправить: ' + (e instanceof Error ? e.message : 'ошибка'));
      }
    }
  };

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet-box">
        <h3>Отправить строки</h3>
        <p className="sheet-note">
          Отметь строки галочками. Каждая станет отдельной записью, а текст на доске останется как есть —
          рядом с блоком появится маленькая подпись, куда строка ушла.
        </p>
        <div className="send-tools">
          <button type="button" className="mini-btn" onClick={selectAll}>Выбрать все строки</button>
          <button type="button" className="mini-btn" onClick={clearAll}>Снять все</button>
        </div>
        {blocks.map((b, bi) => (
          <div key={b.id}>
            <div className="block-label">
              <span>Блок {bi + 1} · {b.text.split('\n').find((l) => l.trim())?.slice(0, 44)}</span>
              <button type="button" className="mini-btn" onClick={() => toggleBlock(b)}>Все строки</button>
            </div>
            <div className="lines-frame">
              {b.text.split('\n').map((text, index) => {
                if (!text.trim()) return null;
                const sentLabel = b.sent[lineKey(index, text)];
                const key = b.id + '\n' + index;
                const on = checked.has(key);
                return (
                  <button
                    key={index}
                    type="button"
                    className={'check-line' + (on ? ' on' : '') + (sentLabel ? ' sent' : '')}
                    disabled={!!sentLabel}
                    onClick={() => toggle(key)}
                  >
                    <span className="check-box">{on || sentLabel ? '✓' : ''}</span>
                    <span className="grow">{text}</span>
                    {sentLabel ? <span className="sent-tag">{sentLabel}</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        <label className="lbl">Куда отправить</label>
        <div className="seg2">
          <button type="button" className={kind === 'tasks' ? 'on' : ''} onClick={() => setKind('tasks')}>Задачи</button>
          <button type="button" className={kind === 'archive' ? 'on' : ''} onClick={() => setKind('archive')}>Листы архива</button>
        </div>

        {kind === 'tasks' ? (
          <>
            <label className="lbl">Сферы · обязательно, можно несколько</label>
            {spheres.length ? (
              <div className="sphere-chips">
                {spheres.map((s) => {
                  const on = sphereIds.has(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className={on ? 'on' : ''}
                      onClick={() => toggleSphere(s.id)}
                    >
                      <span className="sc-box">{on ? '✓' : ''}</span>
                      <span>{s.name}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="sheet-note">Сначала создай сферу в трекере — без неё строку отправить нельзя.</p>
            )}
            <label className="lbl">Поле · как в «Задачах»</label>
            <div className="seg2">
              {fields.map((f) => (
                <button key={f.id} type="button" className={fieldId === f.id ? 'on' : ''} onClick={() => setFieldId(f.id)}>
                  {f.name}
                </button>
              ))}
            </div>
            <p className="sheet-note" style={{ marginTop: 8 }}>
              {chosenSphereIds.length
                ? 'Строки попадут в поле «' + fieldName + '» и в сферы: ' + chosenSphereNames.join(', ') + '.'
                : 'Выбери хотя бы одну сферу — кнопка «Отправить» включится после выбора.'}
            </p>
          </>
        ) : (
          <>
            <label className="lbl">Список («Листы» в архиве трекера)</label>
            <div className="colbtns">
              {lists.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className={archExistingId === l.id && !archName.trim() ? 'on' : ''}
                  onClick={() => {
                    setArchExistingId(l.id);
                    setArchName('');
                  }}
                >
                  {l.name} · {l.count}
                </button>
              ))}
            </div>
            <input
              className="prompt-input"
              style={{ marginTop: 8 }}
              value={archName}
              placeholder="Или новый список: Лучшее за день, Мои планы…"
              onChange={(e) => setArchName(e.target.value)}
            />
          </>
        )}

        {error ? <p className="sheet-note" style={{ color: '#ff8787', marginTop: 10 }}>{error}</p> : null}

        <div className="row2 send-footer">
          <button type="button" onClick={onClose}>Отмена</button>
          <button type="button" className="pri" disabled={!canSend} onClick={confirm}>
            Отправить ({total})
          </button>
        </div>
      </div>
    </div>
  );
}

function BoardCanvas({
  boardId,
  onBack,
  showToast,
}: {
  boardId: string;
  onBack: (folderId: string) => void;
  showToast: (t: string) => void;
}) {
  const board = storage.getBoard(boardId);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const setApi = useCallback((api: ExcalidrawImperativeAPI) => {
    apiRef.current = api;
  }, []);
  const timer = useRef<number | null>(null);
  const lastSig = useRef('');
  const lastSel = useRef('');
  const latestElements = useRef<readonly OrderedExcalidrawElement[]>([]);
  const pendingSave = useRef<{
    elements: readonly OrderedExcalidrawElement[];
    appState: AppState;
    files: BinaryFiles;
  } | null>(null);

  const flushSave = () => {
    const p = pendingSave.current;
    if (!p) return;
    pendingSave.current = null;
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    storage.saveScene(boardId, {
      elements: p.elements.filter((e) => !(e.type === 'text' && !e.text.trim())) as unknown[],
      appState: {
        theme: p.appState.theme,
        viewBackgroundColor: p.appState.viewBackgroundColor,
        gridSize: (p.appState as { gridSize?: number }).gridSize ?? 20,
        currentItemFontFamily: p.appState.currentItemFontFamily,
        // scrollX/scrollY намеренно не храним — камера пересчитывается при открытии.
        zoom: p.appState.zoom,
      },
      files: p.files as unknown as Record<string, unknown>,
    });
    setSaveState('saved');
  };

  // Встроенный кадр в трекере выгружается при смене вкладки — успеваем сохранить.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') flushSave();
    };
    window.addEventListener('pagehide', flushSave);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('pagehide', flushSave);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');
  const [selectedBlocks, setSelectedBlocks] = useState<string[]>([]);
  const [sendOpen, setSendOpen] = useState(false);
  const [sendBlocks, setSendBlocks] = useState<{ id: string; text: string; sent: Record<string, string> }[]>([]);

  const initialData = useMemo(() => {
    const scene = board?.scene;
    if (scene && Array.isArray(scene.elements) && scene.elements.length > 0) {
      const els = scene.elements as OrderedExcalidrawElement[];
      const savedZoom = (scene.appState as { zoom?: { value?: unknown } }).zoom?.value;
      const preferred =
        typeof savedZoom === 'number' && savedZoom >= 0.2 && savedZoom <= 2 ? savedZoom : 0.75;
      // Scroll не восстанавливаем: при первой отрисовке (особенно в кадре трекера)
      // камера может уехать далеко от содержимого. Вместо этого вписываем всё
      // содержимое в экран и центрируем — доска всегда открывается «на людях».
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      els.forEach((e) => {
        if (typeof e.x !== 'number') return;
        const w = typeof e.width === 'number' ? e.width : 0;
        const h = typeof e.height === 'number' ? e.height : 0;
        if (e.x < minX) minX = e.x;
        if (e.y < minY) minY = e.y;
        if (e.x + w > maxX) maxX = e.x + w;
        if (e.y + h > maxY) maxY = e.y + h;
      });
      const vw = window.innerWidth || 390;
      const vh = window.innerHeight || 640;
      let z = preferred;
      let scrollX = 0;
      let scrollY = 0;
      if (Number.isFinite(minX) && maxX > minX) {
        const fit = Math.min(vw / (maxX - minX + 64), vh / (maxY - minY + 96));
        z = Math.max(0.18, Math.min(preferred, fit, 1));
        scrollX = vw / (2 * z) - (minX + maxX) / 2;
        scrollY = vh / (2 * z) - (minY + maxY) / 2;
      }
      return {
        elements: els,
        appState: {
          ...(scene.appState as Record<string, unknown>),
          theme: 'dark' as const,
          viewBackgroundColor: '#ffffff',
          gridSize: 20,
          currentItemFontFamily: FONT_FAMILY.Nunito,
          zoom: { value: z as never },
          scrollX,
          scrollY,
        },
        files: (scene.files ?? undefined) as BinaryFiles | undefined,
      };
    }
    return {
      elements: boardId === storage.INBOX.boardId ? starterElements() : hintElement(),
      appState: {
        theme: 'dark' as const,
        viewBackgroundColor: '#ffffff',
        gridSize: 20,
        currentItemFontFamily: FONT_FAMILY.Nunito,
        zoom: { value: 0.6 as never },
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId]);

  const handleChange = (
    elements: readonly OrderedExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) => {
    latestElements.current = elements;

    const selIds = Object.keys(appState.selectedElementIds ?? {}).filter((id) => {
      const el = elements.find((e) => e.id === id);
      return el && el.type === 'text' && !el.isDeleted;
    });
    const selJoined = selIds.join(',');
    if (selJoined !== lastSel.current) {
      lastSel.current = selJoined;
      setSelectedBlocks(selIds);
    }

    if (elements.length === 0 && timer.current === null) return;
    const sig =
      elements
        .map((e) => e.id + ':' + (e as { version?: number }).version + ':' + JSON.stringify(e.customData ?? {}))
        .join(',') +
      '|' + (appState.zoom as { value: number }).value;
    if (sig === lastSig.current) return;
    lastSig.current = sig;
    pendingSave.current = { elements, appState, files };
    setSaveState('saving');
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      flushSave();
    }, 450);
  };

  const openSend = () => {
    const els = latestElements.current.length ? latestElements.current : apiRef.current?.getSceneElements() ?? [];
    const blocks = selectedBlocks
      .map((id) => els.find((e) => e.id === id))
      .filter((e): e is OrderedExcalidrawElement => !!e && e.type === 'text')
      .map((e) => ({
        id: e.id,
        text: (e as { text: string }).text,
        sent: ((e.customData?.brainstormSent as Record<string, string> | undefined) ?? {}),
      }));
    if (!blocks.length) return;
    setSendBlocks(blocks);
    setSendOpen(true);
  };

  const handleSent = (result: SendResult) => {
    const api = apiRef.current;
    if (api) {
      const current = api.getSceneElements() as unknown as OrderedExcalidrawElement[];
      const byId = new Map(current.map((e) => [e.id, e]));
      const updated = current.map((el) => {
        const hit = result.perBlock.find((p) => p.blockId === el.id);
        if (!hit) return el;
        const sentMap: Record<string, string> = {
          ...((el.customData?.brainstormSent as Record<string, string> | undefined) ?? {}),
        };
        hit.lines.forEach((l) => {
          sentMap[lineKey(l.index, l.text)] = result.destLabel + ' · ' + fmtToday();
        });
        return {
          ...el,
          customData: { ...(el.customData ?? {}), brainstormSent: sentMap },
        } as OrderedExcalidrawElement;
      });

      const captions: OrderedExcalidrawElement[] = [];
      const deletedIds = new Set<string>();
      result.perBlock.forEach((hit) => {
        const block = byId.get(hit.blockId);
        if (!block) return;
        const existing = current.filter(
          (e) =>
            e.type === 'text' &&
            !e.isDeleted &&
            (e.customData?.brainstormCaption as { forBlock?: string; destKey?: string } | undefined)
              ?.forBlock === hit.blockId,
        );
        const sameDest = existing.find(
          (e) =>
            (e.customData?.brainstormCaption as { destKey?: string } | undefined)?.destKey ===
            result.destKey,
        );
        if (sameDest) deletedIds.add(sameDest.id);
        const count = hit.lines.length;
        const captionText =
          '→ ' + result.destLabel + ' · ' + fmtToday() + ' · ' +
          count + ' ' + plural(count, 'строка', 'строки', 'строк');
        const y = sameDest
          ? sameDest.y
          : block.y + block.height + 10 + existing.length * 24;
        const created = convertToExcalidrawElements([
          {
            type: 'text',
            x: block.x,
            y,
            width: Math.max(260, captionText.length * 9),
            text: captionText,
            fontSize: 15,
            fontFamily: FONT_FAMILY.Cascadia,
            strokeColor: '#868e96',
          },
        ] as never) as OrderedExcalidrawElement[];
        created.forEach((c) => {
          captions.push({
            ...c,
            customData: {
              ...(c.customData ?? {}),
              brainstormCaption: { forBlock: hit.blockId, destKey: result.destKey },
            },
          } as OrderedExcalidrawElement);
        });
      });

      const finalElements = [
        ...updated.map((el) => (deletedIds.has(el.id) ? { ...el, isDeleted: true } : el)),
        ...captions,
      ];
      api.updateScene({ elements: finalElements as never });
      (api as unknown as { updateScene: (s: unknown) => void }).updateScene({
        appState: { selectedElementIds: {} },
      });
    }
    lastSel.current = '';
    setSelectedBlocks([]);
    setSendOpen(false);
    showToast('Отправлено: ' + result.total + ' ' + plural(result.total, 'строка', 'строки', 'строк') + ' · ' + result.destLabel);
  };

  if (!board) {
    return (
      <div className="screen">
        <div className="empty-note">Доска не найдена.</div>
        <button type="button" className="add-line-btn" onClick={() => onBack(storage.INBOX.folderId)}>
          К «Входящим»
        </button>
      </div>
    );
  }

  const folder = storage.getFolder(board.folderId);

  return (
    <div className="app">
      <header className="topbar">
        <button
          type="button"
          className="back"
          aria-label="К доскам папки"
          onClick={() => onBack(board.folderId)}
        >
          ←
        </button>
        <div className="titles">
          <div className="board-name">{board.name}</div>
          <div className="board-sub">
            {folder ? folder.name + ' · ' : ''}доска
            {board.archivedAt ? ' · в архиве, редактирование доступно' : ''}
          </div>
        </div>
        {selectedBlocks.length > 0 ? (
          <button type="button" className="send-btn" onClick={openSend}>
            Отправить
          </button>
        ) : null}
        <div className="save-state">{saveState === 'saving' ? 'сохраняю…' : 'сохранено ✓'}</div>
      </header>
      <div className="canvas-wrap">
        <Excalidraw
          excalidrawAPI={setApi}
          initialData={initialData}
          onChange={handleChange}
          langCode="ru-RU"
          theme="dark"
          UIOptions={{
            canvasActions: {
              changeViewBackgroundColor: false,
              clearCanvas: false,
              loadScene: false,
              saveToActiveFile: false,
              toggleTheme: false,
              export: { saveFileToDisk: false },
            },
            welcomeScreen: false,
          }}
        />
      </div>
      {sendOpen ? (
        <SendSheet
          boardId={boardId}
          blocks={sendBlocks}
          onClose={() => setSendOpen(false)}
          onSent={handleSent}
        />
      ) : null}
    </div>
  );
}

/* ---------- корень приложения ---------- */

export default function App() {
  // Глубокие ссылки: ?board=<id> открывает доску сразу, ?folder=<id> — её папку.
  const initialParams = useMemo(() => new URLSearchParams(location.search), []);
  const [screen, setScreen] = useState<Screen>(() => {
    const boardId = initialParams.get('board');
    if (boardId && storage.getBoard(boardId)) return { name: 'board', boardId };
    const folderId = initialParams.get('folder');
    if (folderId && storage.getFolder(folderId)) return { name: 'boards', folderId };
    return { name: 'folders' };
  });
  const initialLink = useRef({
    boardId: initialParams.get('board'),
    folderId: initialParams.get('folder'),
    done: screen.name !== 'folders' || (!initialParams.get('board') && !initialParams.get('folder')),
  });
  const [rev, setRev] = useState(0);
  const [modal, setModal] = useState<Modal | null>(null);
  const [toastMsg, setToastMsg] = useState('');
  const [syncing, setSyncing] = useState(false);
  const toastTimer = useRef<number | null>(null);

  const bump = () => setRev((r) => r + 1);
  void rev;

  const applyUpdates = useCallback(() => {
    bump();
    if (!initialLink.current.done) {
      const { boardId, folderId } = initialLink.current;
      if (boardId && storage.getBoard(boardId)) {
        initialLink.current.done = true;
        setScreen({ name: 'board', boardId });
      } else if (folderId && storage.getFolder(folderId)) {
        initialLink.current.done = true;
        setScreen({ name: 'boards', folderId });
      }
    }
  }, []);

  useEffect(() => {
    storage.setSyncListener((ev) => {
      if (typeof ev.syncing === 'boolean') setSyncing(ev.syncing);
      if (!ev.ok) showToast(ev.status === 401 ? 'Синк: нужен API_TOKEN в настройках' : 'Ошибка синка (' + (ev.status || 'сеть') + ')');
      else if (ev.uploaded) showToast('Доски синхронизированы');
    });
    void storage.hydrateLocal(applyUpdates);
    void storage.syncFromServer(applyUpdates);
    const onVis = () => { if (!document.hidden) void storage.syncFromServer(applyUpdates); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      storage.setSyncListener(null);
    };
  }, [applyUpdates]);

  const showToast = (t: string) => {
    setToastMsg(t);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(''), 2400);
  };

  return (
    <>
      {screen.name === 'folders' && (
        <FoldersScreen
          bump={bump}
          openFolder={(folderId) => { initialLink.current.done = true; setScreen({ name: 'boards', folderId }); }}
          setModal={setModal}
        />
      )}
      {screen.name === 'boards' && (
        <BoardsScreen
          folderId={screen.folderId}
          bump={bump}
          onBack={() => { initialLink.current.done = true; setScreen({ name: 'folders' }); }}
          onOpenBoard={(boardId) => { initialLink.current.done = true; setScreen({ name: 'board', boardId }); }}
          setModal={setModal}
          showToast={showToast}
        />
      )}
      {screen.name === 'board' && (
        <BoardCanvas
          key={`${screen.boardId}:${storage.getBoard(screen.boardId)?.scene ? '1' : '0'}`}
          boardId={screen.boardId}
          onBack={(folderId) => { initialLink.current.done = true; void storage.flushRemote(); setScreen({ name: 'boards', folderId }); }}
          showToast={showToast}
        />
      )}
      {modal ? (
        <ModalRenderer modal={modal} close={() => setModal(null)} bump={bump} showToast={showToast} />
      ) : null}
      {toastMsg ? <div className="toast">{toastMsg}</div> : (syncing ? <div className="toast">Синхронизация…</div> : null)}
    </>
  );
}