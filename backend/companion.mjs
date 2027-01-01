/**
 * ASTROSAND — Full-App Agent + Daily Digest (2-контурная схема на Gemini):
 * 1) Быстрый человеческий ответ с учётом оперативки, .md памяти и архивов.
 * 2) Тихий фоновый парсер намерений: предлагает до 17 типов действий по всему
 *    приложению (задачи, события, привычки, направления, проекты, этапы,
 *    заметки проектов, цели, настроение, доски Brainstorm, обновление памяти).
 *    Любые изменения применяются ТОЛЬКО после подтверждения пользователя.
 * 3) summarizeDay — собирает единый «Итог за день» в archive/daily_YYYY-MM.md
 *    и аккуратно дополняет нужные из существующих папок памяти.
 * 4) importContext — структурированный импорт заметок/контекста в .md папки.
 */

const MLAB = ['ужас', 'чуть плохо', 'чуть хорошо', 'очень хорошо'];
const FIELD_LAB = { today: 'сегодня', later: 'потом', someday: 'когда-нибудь' };
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function safeDate(val, fallback) {
  return typeof val === 'string' && ISO_DATE_RE.test(val) ? val : fallback;
}

export function createCompanion({
  memory,
  callAI,
  extractJson,
  loadStore,
  saveStore,
  todayK,
  uid,
  companionModel,
  fastModel,
}) {
  const PENDING = new Map();

  function buildContext(store) {
    const tr = store.tracker || {};
    const br = store.brainstorm || {};
    const d = todayK();
    const spheres = (tr.spheres || []).filter((s) => !s.archived).map((s) => ({ id: s.id, name: s.name }));
    const directions = (tr.directions || []).filter((x) => !x.archivedAt).map((x) => ({
      id: x.id,
      name: x.name,
      sphereIds: Array.isArray(x.sphereIds) ? x.sphereIds : [],
    }));
    const projects = (tr.projects || []).filter((p) => !p.archivedAt).map((p) => ({
      id: p.id,
      name: p.name,
      sphereId: p.sphereId || null,
      directionId: p.directionId || null,
      stages: (Array.isArray(p.stages) ? p.stages : []).map((st) => ({
        id: st.id,
        text: st.text,
        done: Boolean(st.done),
      })),
    }));
    const openTasks = (tr.tasks || [])
      .filter((t) => !t.done && !t.archivedAt)
      .slice(0, 30)
      .map((t) => ({
        id: t.id,
        text: t.text,
        fieldId: t.fieldId || 'today',
        date: t.date || null,
        sphereIds: Array.isArray(t.sphereIds) ? t.sphereIds : [],
        projectId: t.projectId || null,
        stageId: t.stageId || null,
      }));
    const doneTodayTasks = (tr.tasks || [])
      .filter((t) => t.done && t.doneDate === d && !t.archivedAt)
      .slice(0, 15)
      .map((t) => ({ text: t.text }));
    const habits = (tr.habits || [])
      .filter((h) => !h.archived)
      .map((h) => ({ id: h.id, name: h.name, sphereId: h.sphereId || null, doneToday: Number(h.log?.[d] || 0) >= 1 }));
    const goals = (tr.goals || [])
      .filter((g) => !g.archived)
      .map((g) => ({
        id: g.id,
        name: g.name,
        sphereId: g.sphereId || null,
        unit: g.unit || '',
        target: Number(g.target || 0),
        current: (Array.isArray(g.entries) ? g.entries : []).reduce((acc, e) => acc + (Number(e?.value) || 0), 0),
      }));
    const brainFolders = (Array.isArray(br.folders) ? br.folders : []).map((f) => ({ id: f.id, name: f.name }));
    const brainBoards = (Array.isArray(br.boards) ? br.boards : []).filter((b) => !b.archivedAt).map((b) => ({
      id: b.id,
      name: b.name,
      folderId: b.folderId,
    }));
    const moods = Object.entries(tr.moods || {})
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-4)
      .map(([dt, v]) => `${dt}: ${MLAB[v] ?? v}`);
    const todayMood = [0, 1, 2, 3].includes(tr.moods?.[d]) ? tr.moods[d] : null;
    const folderList = memory.listFolders ? memory.listFolders() : [];
    const folderTitles = folderList.map((f) => f.meta.title).filter(Boolean);
    return {
      date: d,
      spheres,
      directions,
      projects,
      openTasks,
      doneTodayTasks,
      habits,
      goals,
      brainFolders,
      brainBoards,
      moods,
      todayMood,
      folders: memory.getFoldersDigest(4500),
      folderTitles,
    };
  }

  async function replyLive(text, ctx, activeTopic = 'общее') {
    const lowMoodNote = ctx.todayMood !== null && ctx.todayMood <= 1
      ? 'Сегодня у пользователя тяжёлое/подавленное состояние — НЕ давай советов и НЕ предлагай задачи, просто будь рядом по-человечески.'
      : '';
    const topicsList = Array.isArray(memory.TOPICS) ? memory.TOPICS : [];
    const topicMeta = topicsList.find((t) => t.id === activeTopic) || { id: 'общее', label: 'Общее', tracker: true };
    const focusCtx = memory.getFocusedFoldersContext
      ? memory.getFocusedFoldersContext(activeTopic, text, 2800)
      : { focusedBlock: memory.getRelevantFolderNotes ? memory.getRelevantFolderNotes(text, 2400) : '', otherTitles: [] };
    const memoryBlock = focusCtx.focusedBlock
      ? `\nФокусная память по теме (${topicMeta.label}):\n${focusCtx.focusedBlock}\n`
      : '';
    const otherBlock = focusCtx.otherTitles?.length
      ? `\nОстальные папки (не трогай без запроса): ${focusCtx.otherTitles.join(', ')}\n`
      : '';
    const archiveHit = memory.lookupArchive ? memory.lookupArchive(text, 1, 3400) : '';
    const archiveBlock = archiveHit
      ? `\nФрагмент из оригинального прошлого чата (подгружен по ссылке [[archive/...]] — используй только реальные детали оттуда, не додумывай ничего сверх текста):\n${archiveHit}\n`
      : '';
    const rulesDoc = memory.readFolder ? memory.readFolder('Правила ИИ') : null;
    const customRules = (rulesDoc?.notes || rulesDoc?.summary || '').trim();
    const toneBlock = customRules || [
      '- Ты равный, внимательный собеседник Кирилла (на «ты», по-русски). Не учитель, не коуч и не «терапевт с кушеткой».',
      '- НЕ начинай с пересказа его слов. Сразу по сути.',
      '- Коротко: 2–4 предложения. Без лести, моралей, списков и эмодзи.',
      '- Не тащи прошлое в обычный разговор; доставай его только при реальном повторе или импульсивном шаге.',
    ].join('\n');
    const mentionsTracker = /задач|дел|привыч|цел|проект|этап|доск|трекер|напомн|сегодня/i.test(text);
    const includeFullTracker = topicMeta.tracker !== false || mentionsTracker;
    const trackerBlock = includeFullTracker
      ? `Текущий трекер:
- Сферы: ${ctx.spheres.map((s) => s.name).join(', ') || 'нет'}
- Направления: ${ctx.directions.map((x) => x.name).join(', ') || 'нет'}
- Проекты: ${ctx.projects.map((p) => p.name).join(', ') || 'нет'}
- Открытые дела: ${ctx.openTasks.slice(0, 10).map((t) => t.text).join('; ') || 'нет'}
- Выполнено сегодня: ${ctx.doneTodayTasks.map((t) => t.text).join('; ') || 'нет'}
- Привычки сегодня: ${ctx.habits.map((h) => `${h.name}(${h.doneToday ? '✓' : '○'})`).join(', ') || 'нет'}
- Цели: ${ctx.goals.slice(0, 8).map((g) => `${g.name} (${g.current}/${g.target} ${g.unit})`).join('; ') || 'нет'}
- Недавнее самочувствие: ${ctx.moods.join(', ') || 'нет'}`
      : `Контекст состояния:
- Недавнее самочувствие: ${ctx.moods.join(', ') || 'нет'}`;

    const system = `Сегодня: ${ctx.date}. ${lowMoodNote}
Правила общения (из Правила ИИ.md):
${toneBlock}
Текущий фокус диалога: ${topicMeta.label} (${activeTopic}). Держи фокус СТРОГО на этой теме. Не приплетай посторонние сферы, старые незавершённые дела или другие папки памяти, если Кирилл сам о них не заговорил.
Ты полноценный агент внутри ASTROSAND: ты можешь создавать и менять задачи, события, привычки, направления, проекты, этапы, заметки проектов, цели, настроение, доски Brainstorm и обновлять папки памяти — для любых изменений снизу под твоим ответом автоматически появится карточка подтверждения.
НЕ говори «я не умею менять трекер» и НЕ раскладывай обычные мысли в категории «Мысли / Заряжает / Благодарности». Если пользователь попросил действие в приложении — кратко подтверди, что подготовил его, и скажи нажать подтверждение ниже.
Если в памяти ниже есть похожая прошлая ситуация или принятое решение — подсвети это естественно, без канцелярита и фраз «по данным из архива».
${memoryBlock}${otherBlock}${archiveBlock}
${trackerBlock}`;

    const history = memory.getFocusedChat
      ? memory.getFocusedChat(activeTopic, 10, 36)
      : memory.getRecentChat(14, 7);
    const messages = [...history, { role: 'user', content: text }];
    let out = await callAI({
      model: companionModel,
      system,
      messages,
      temperature: 0.65,
      maxTokens: 2400,
    });
    if (!String(out || '').trim() && fastModel && fastModel !== companionModel) {
      out = await callAI({
        model: fastModel,
        system,
        messages,
        temperature: 0.55,
        maxTokens: 800,
      });
    }
    return String(out || '').trim() || 'Слышу тебя. Расскажешь чуть подробнее?';
  }

  async function extractBackground(text, ctx) {
    const system = `Ты тихий фоновый агент-парсер ASTROSAND. Сегодня: ${ctx.date}.
Определи, попросил ли пользователь выполнить конкретные действия в приложении или сообщил о факте (выполненная задача/привычка, случившееся событие, самочувствие, прогресс по цели).
Верни СТРОГО JSON без markdown:
{
  "actions": [ ... ],
  "signals": [{"type": "ignite|resist|switch", "topic": "тема", "text": "короткий факт"}]
}

Допустимые типы элементов в "actions":
1. {"type":"add_task","text":"кратко до 100 симв","sphereId":"id|null","fieldId":"today|later|someday","date":"YYYY-MM-DD|null","time":"HH:MM|null","projectId":"id|null","stageId":"id|null","done":false}
2. {"type":"complete_task","taskId":"id из openTasks"}
3. {"type":"move_task","taskId":"id из openTasks","fieldId":"today|later|someday|null","date":"YYYY-MM-DD|null","projectId":"id|null","stageId":"id|null"}
4. {"type":"delete_task","taskId":"id из openTasks"}
5. {"type":"add_event","text":"уже сделанное событие","sphereId":"id|null","date":"YYYY-MM-DD|null"}
6. {"type":"toggle_habit","habitId":"id из habits","done":true,"date":"YYYY-MM-DD|null"}
7. {"type":"add_habit","name":"название","sphereId":"id|null"}
8. {"type":"set_mood","level":0|1|2|3,"date":"YYYY-MM-DD|null"} (0=ужас, 1=чуть плохо, 2=чуть хорошо, 3=очень хорошо)
9. {"type":"add_direction","name":"название","sphereIds":["id"]}
10. {"type":"add_project","name":"название","sphereId":"id|null","directionId":"id|null","stages":["Этап 1","Этап 2"]}
11. {"type":"add_stage","projectId":"id из projects","text":"название этапа"}
12. {"type":"complete_stage","projectId":"id из projects","stageId":"id этапа","done":true}
13. {"type":"add_project_note","projectId":"id из projects","text":"текст заметки"}
14. {"type":"add_goal","name":"название","sphereId":"id|null","target":10,"unit":"раз|часов|км|₽|стр","period":"week|month|null","deadline":"YYYY-MM-DD|null"}
15. {"type":"log_goal","goalId":"id из goals","value":1,"note":"коротко"}
16. {"type":"add_brain_board","name":"название доски","folderName":"папка или пусто"}
17. {"type":"update_memory","folder":"ТОЧНОЕ название из existingFolders","summary":"необязательно","note":"факт для добавления"}

СТРОГИЕ ПРАВИЛА:
- Для обычного разговора, размышлений, вопросов, жалоб или спокойного вечера БЕЗ явного действия/факта возвращай "actions": []. НЕ создавай задачи из проходных мыслей!
- НЕ раскладывай слова в «Мысли/Заряжает/Благодарности».
- Отрицания («не делал», «передумал», «пока не надо») игнорируй.
- В "update_memory" используй ТОЛЬКО точные названия из списка existingFolders (не придумывай новые папки!). Пиши туда только если пользователь явно попросил запомнить/обновить папку.
- signals: ignite/resist/switch — только если реально прозвучал сильный драйвер, иначе [].

Сферы: ${JSON.stringify(ctx.spheres)}
Направления: ${JSON.stringify(ctx.directions)}
Проекты и этапы: ${JSON.stringify(ctx.projects)}
Открытые задачи: ${JSON.stringify(ctx.openTasks)}
Привычки: ${JSON.stringify(ctx.habits)}
Цели: ${JSON.stringify(ctx.goals)}
Папки Brainstorm: ${JSON.stringify(ctx.brainFolders)}
existingFolders: ${JSON.stringify(ctx.folderTitles)}`;

    const out = await callAI({ model: fastModel, system, user: text, temperature: 0.1, maxTokens: 900 });
    return extractJson(out);
  }

  function resolveFolderTitle(rawName, folderTitles) {
    const q = String(rawName || '').trim().toLowerCase();
    if (!q) return null;
    return (folderTitles || []).find((t) => String(t).toLowerCase() === q) || null;
  }

  function sanitizeAction(raw, ctx) {
    if (!raw || typeof raw !== 'object') return null;
    const type = String(raw.type || '').trim();
    const validSp = new Set(ctx.spheres.map((s) => s.id));
    const pickSp = (id) => (id && validSp.has(id) ? id : null);
    const spById = Object.fromEntries(ctx.spheres.map((s) => [s.id, s.name]));
    const prById = Object.fromEntries(ctx.projects.map((p) => [p.id, p]));
    const tById = Object.fromEntries(ctx.openTasks.map((t) => [t.id, t]));
    const hById = Object.fromEntries(ctx.habits.map((h) => [h.id, h]));
    const gById = Object.fromEntries(ctx.goals.map((g) => [g.id, g]));
    const dById = Object.fromEntries(ctx.directions.map((x) => [x.id, x]));
    const d = ctx.date;

    switch (type) {
      case 'add_task': {
        const text = String(raw.text || '').trim().slice(0, 120);
        if (!text) return null;
        const fieldId = ['today', 'later', 'someday'].includes(raw.fieldId) ? raw.fieldId : 'today';
        const sphereId = pickSp(raw.sphereId);
        const projectId = raw.projectId && prById[raw.projectId] ? raw.projectId : null;
        const stageId = projectId && raw.stageId && prById[projectId].stages.some((s) => s.id === raw.stageId) ? raw.stageId : null;
        const date = safeDate(raw.date, fieldId === 'today' ? d : null);
        const time = typeof raw.time === 'string' && /^\d{2}:\d{2}$/.test(raw.time) ? raw.time : null;
        const done = Boolean(raw.done);
        const spLbl = sphereId ? ` (${spById[sphereId]})` : '';
        return {
          type, text, sphereId, fieldId, date, time, projectId, stageId, done,
          label: done ? `Событие (+1): ${text}${spLbl}` : `Задача (${FIELD_LAB[fieldId]}): ${text}${spLbl}`,
        };
      }
      case 'complete_task': {
        const t = tById[raw.taskId];
        if (!t) return null;
        return { type, taskId: t.id, label: `Выполнено дело: «${t.text}»` };
      }
      case 'move_task': {
        const t = tById[raw.taskId];
        if (!t) return null;
        const fieldId = ['today', 'later', 'someday'].includes(raw.fieldId) ? raw.fieldId : null;
        const date = safeDate(raw.date, null);
        const projectId = raw.projectId && prById[raw.projectId] ? raw.projectId : null;
        const stageId = projectId && raw.stageId && prById[projectId].stages.some((s) => s.id === raw.stageId) ? raw.stageId : null;
        if (!fieldId && !date && !projectId) return null;
        const parts = [];
        if (fieldId) parts.push(`→ ${FIELD_LAB[fieldId]}`);
        if (date) parts.push(`на ${date}`);
        if (projectId) parts.push(`в проект «${prById[projectId].name}»`);
        return { type, taskId: t.id, fieldId, date, projectId, stageId, label: `Перенести «${t.text}» ${parts.join(', ')}` };
      }
      case 'delete_task': {
        const t = tById[raw.taskId];
        if (!t) return null;
        return { type, taskId: t.id, label: `Убрать в архив задачу: «${t.text}»` };
      }
      case 'add_event': {
        const text = String(raw.text || '').trim().slice(0, 120);
        if (!text) return null;
        const sphereId = pickSp(raw.sphereId) || ctx.spheres[0]?.id || null;
        const date = safeDate(raw.date, d);
        const spLbl = sphereId ? ` (${spById[sphereId]})` : '';
        return { type, text, sphereId, date, label: `Событие (+1): ${text}${spLbl}` };
      }
      case 'toggle_habit': {
        const h = hById[raw.habitId];
        if (!h) return null;
        const done = raw.done !== false;
        const date = safeDate(raw.date, d);
        return { type, habitId: h.id, done, date, label: done ? `Отметить привычку «${h.name}» ✓` : `Снять отметку привычки «${h.name}»` };
      }
      case 'add_habit': {
        const name = String(raw.name || '').trim().slice(0, 60);
        if (!name) return null;
        const sphereId = pickSp(raw.sphereId);
        return { type, name, sphereId, label: `Новая привычка: «${name}»${sphereId ? ` (${spById[sphereId]})` : ''}` };
      }
      case 'set_mood': {
        const level = Number(raw.level);
        if (![0, 1, 2, 3].includes(level)) return null;
        const date = safeDate(raw.date, d);
        return { type, level, date, label: `Самочувствие (${date === d ? 'сегодня' : date}): ${MLAB[level]}` };
      }
      case 'add_direction': {
        const name = String(raw.name || '').trim().slice(0, 30);
        if (!name) return null;
        const sphereIds = (Array.isArray(raw.sphereIds) ? raw.sphereIds : []).filter((id) => validSp.has(id));
        const spLbl = sphereIds.length ? ` (${sphereIds.map((id) => spById[id]).join(', ')})` : '';
        return { type, name, sphereIds, label: `Новое направление: «${name}»${spLbl}` };
      }
      case 'add_project': {
        const name = String(raw.name || '').trim().slice(0, 40);
        if (!name) return null;
        const sphereId = pickSp(raw.sphereId) || ctx.spheres[0]?.id || null;
        const directionId = raw.directionId && dById[raw.directionId] ? raw.directionId : null;
        const stages = (Array.isArray(raw.stages) ? raw.stages : [])
          .map((s) => String(s || '').trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 12);
        const stLbl = stages.length ? ` · этапы: ${stages.join(', ')}` : '';
        return {
          type, name, sphereId, directionId, stages,
          label: `Создать проект «${name}»${sphereId ? ` (${spById[sphereId]})` : ''}${stLbl}`,
        };
      }
      case 'add_stage': {
        const p = prById[raw.projectId];
        const text = String(raw.text || '').trim().slice(0, 80);
        if (!p || !text) return null;
        return { type, projectId: p.id, text, label: `Добавить этап «${text}» в проект «${p.name}»` };
      }
      case 'complete_stage': {
        const p = prById[raw.projectId];
        if (!p) return null;
        const st = p.stages.find((s) => s.id === raw.stageId);
        if (!st) return null;
        const done = raw.done !== false;
        return { type, projectId: p.id, stageId: st.id, done, label: `${done ? 'Завершить' : 'Открыть'} этап «${st.text}» (${p.name})` };
      }
      case 'add_project_note': {
        const p = prById[raw.projectId];
        const text = String(raw.text || '').trim().slice(0, 300);
        if (!p || !text) return null;
        return { type, projectId: p.id, text, label: `Заметка в проект «${p.name}»: ${text.slice(0, 80)}` };
      }
      case 'add_goal': {
        const name = String(raw.name || '').trim().slice(0, 60);
        const target = Number(raw.target);
        if (!name || !(target > 0)) return null;
        const sphereId = pickSp(raw.sphereId) || ctx.spheres[0]?.id || null;
        const unit = String(raw.unit || 'раз').trim().slice(0, 20) || 'раз';
        const period = ['week', 'month'].includes(raw.period) ? raw.period : null;
        const deadline = period ? null : safeDate(raw.deadline, null);
        return {
          type, name, sphereId, target, unit, period, deadline,
          label: `Новая цель: «${name}» — ${target} ${unit}${period === 'week' ? '/нед' : period === 'month' ? '/мес' : ''}`,
        };
      }
      case 'log_goal': {
        const g = gById[raw.goalId];
        const value = Number(raw.value);
        if (!g || !(value > 0)) return null;
        const note = String(raw.note || '').trim().slice(0, 100);
        return { type, goalId: g.id, value, note, label: `Прогресс по цели «${g.name}»: +${value} ${g.unit}` };
      }
      case 'add_brain_board': {
        const name = String(raw.name || '').trim().slice(0, 60);
        if (!name) return null;
        const folderName = String(raw.folderName || '').trim().slice(0, 40);
        return { type, name, folderName, label: `Доска Brainstorm: «${name}»${folderName ? ` (папка «${folderName}»)` : ''}` };
      }
      case 'update_memory': {
        const canonical = resolveFolderTitle(raw.folder, ctx.folderTitles);
        if (!canonical) return null;
        const summary = String(raw.summary || '').trim().slice(0, 600);
        const note = String(raw.note || '').trim().slice(0, 400);
        if (!summary && !note) return null;
        return { type, folder: canonical, summary, note, label: `Обновить память «${canonical}»` };
      }
      default:
        return null;
    }
  }

  function buildProposal(parsed, ctx, storeFile) {
    const rawActions = Array.isArray(parsed?.actions) ? parsed.actions : [];
    const actions = rawActions.map((a) => sanitizeAction(a, ctx)).filter(Boolean);
    if (!actions.length) return null;
    const id = uid();
    const prop = {
      id,
      storeFile,
      date: ctx.date,
      actions,
      items: actions.map((a) => a.label),
      count: actions.length,
    };
    PENDING.set(id, prop);
    if (PENDING.size > 50) PENDING.delete(PENDING.keys().next().value);
    return prop;
  }

  function formatProposal(pid) {
    const p = PENDING.get(pid);
    if (!p) return null;
    return p.items.map((line) => `• ${line}`).join('\n');
  }

  function getLatestPending() {
    if (!PENDING.size) return null;
    const last = [...PENDING.values()].pop();
    if (!last) return null;
    return {
      id: last.id,
      count: last.count,
      preview: last.items.map((line) => `• ${line}`).join('\n'),
      items: last.items,
    };
  }

  function executeAction(act, store, d) {
    const tr = store.tracker;
    if (!Array.isArray(tr.tasks)) tr.tasks = [];
    if (!Array.isArray(tr.events)) tr.events = [];
    if (!Array.isArray(tr.habits)) tr.habits = [];
    if (!Array.isArray(tr.directions)) tr.directions = [];
    if (!Array.isArray(tr.projects)) tr.projects = [];
    if (!Array.isArray(tr.goals)) tr.goals = [];
    if (!tr.moods || typeof tr.moods !== 'object') tr.moods = {};
    const sheetId = tr.curSheet || tr.sheets?.[0]?.id || 'sh-main';
    const defSp = tr.spheres?.find((s) => !s.archived)?.id || null;

    switch (act.type) {
      case 'add_task': {
        const sids = act.sphereId ? [act.sphereId] : (defSp ? [defSp] : []);
        const id = uid();
        tr.tasks.push({
          id,
          text: act.text,
          sphereId: sids[0] || null,
          sphereIds: sids,
          sheetId,
          fieldId: act.fieldId,
          done: act.done,
          doneDate: act.done ? (act.date || d) : null,
          hidden: false,
          pos: tr.tasks.length * 10,
          habitId: null,
          archivedAt: null,
          subs: [],
          date: act.date || (act.fieldId === 'today' ? d : null),
          time: act.time || null,
          remind: Boolean(act.time),
          projectId: act.projectId || null,
          stageId: act.stageId || null,
          source: 'agent',
        });
        if (act.done) {
          sids.forEach((sid) => tr.events.push({ id: uid(), date: act.date || d, sphereId: sid, kind: 'task', ref: `t:${id}:${sid}` }));
        }
        return act.label;
      }
      case 'complete_task': {
        const t = tr.tasks.find((x) => x.id === act.taskId && !x.done);
        if (!t) return null;
        t.done = true;
        t.doneDate = d;
        (t.sphereIds || (t.sphereId ? [t.sphereId] : [])).forEach((sid) => {
          tr.events.push({ id: uid(), date: d, sphereId: sid, kind: 'task', ref: `t:${t.id}:${sid}` });
        });
        return act.label;
      }
      case 'move_task': {
        const t = tr.tasks.find((x) => x.id === act.taskId);
        if (!t) return null;
        if (act.fieldId) t.fieldId = act.fieldId;
        if (act.date) t.date = act.date;
        if (act.projectId) { t.projectId = act.projectId; t.stageId = act.stageId || null; }
        return act.label;
      }
      case 'delete_task': {
        const t = tr.tasks.find((x) => x.id === act.taskId);
        if (!t) return null;
        t.archivedAt = d;
        return act.label;
      }
      case 'add_event': {
        const sids = act.sphereId ? [act.sphereId] : (defSp ? [defSp] : []);
        const id = uid();
        const evDate = act.date || d;
        tr.tasks.push({
          id,
          text: act.text,
          sphereId: sids[0] || null,
          sphereIds: sids,
          sheetId,
          fieldId: 'today',
          done: true,
          doneDate: evDate,
          hidden: false,
          pos: tr.tasks.length * 10,
          habitId: null,
          archivedAt: null,
          subs: [],
          date: evDate,
          time: null,
          remind: false,
          projectId: null,
          stageId: null,
          source: 'agent',
        });
        sids.forEach((sid) => tr.events.push({ id: uid(), date: evDate, sphereId: sid, kind: 'task', ref: `t:${id}:${sid}` }));
        return act.label;
      }
      case 'toggle_habit': {
        const h = tr.habits.find((x) => x.id === act.habitId && !x.archived);
        if (!h) return null;
        if (!h.log) h.log = {};
        const dt = act.date || d;
        if (act.done) {
          h.log[dt] = 1;
          if (h.sphereId && !tr.events.some((e) => e.ref === `h:${h.id}:${dt}`)) {
            tr.events.push({ id: uid(), date: dt, sphereId: h.sphereId, kind: 'habit', ref: `h:${h.id}:${dt}` });
          }
        } else {
          delete h.log[dt];
          tr.events = tr.events.filter((e) => e.ref !== `h:${h.id}:${dt}`);
        }
        return act.label;
      }
      case 'add_habit': {
        tr.habits.push({ id: uid(), name: act.name, sphereId: act.sphereId || null, groupId: null, log: {}, archived: false });
        return act.label;
      }
      case 'set_mood': {
        tr.moods[act.date || d] = act.level;
        return act.label;
      }
      case 'add_direction': {
        tr.directions.push({
          id: uid(),
          name: act.name,
          sphereIds: act.sphereIds.length ? act.sphereIds : (defSp ? [defSp] : []),
          createdAt: d,
          archivedAt: null,
          brainFolderId: null,
        });
        return act.label;
      }
      case 'add_project': {
        tr.projects.push({
          id: uid(),
          name: act.name,
          sphereId: act.sphereId || defSp,
          directionId: act.directionId || null,
          stages: (act.stages || []).map((st) => ({ id: uid(), text: st, done: false })),
          notes: [],
          noteGroups: [],
          createdAt: d,
          archivedAt: null,
          archivedWithDir: null,
          brainBoardId: null,
        });
        return act.label;
      }
      case 'add_stage': {
        const p = tr.projects.find((x) => x.id === act.projectId);
        if (!p) return null;
        if (!Array.isArray(p.stages)) p.stages = [];
        p.stages.push({ id: uid(), text: act.text, done: false });
        return act.label;
      }
      case 'complete_stage': {
        const p = tr.projects.find((x) => x.id === act.projectId);
        const st = p?.stages?.find((s) => s.id === act.stageId);
        if (!st) return null;
        st.done = act.done;
        return act.label;
      }
      case 'add_project_note': {
        const p = tr.projects.find((x) => x.id === act.projectId);
        if (!p) return null;
        if (!Array.isArray(p.notes)) p.notes = [];
        p.notes.unshift({ id: uid(), text: act.text, date: d, kind: 'note', groupId: null });
        return act.label;
      }
      case 'add_goal': {
        tr.goals.push({
          id: uid(),
          name: act.name,
          sphereId: act.sphereId || defSp,
          projectId: null,
          unit: act.unit,
          target: act.target,
          kind: act.period ? 'period' : 'total',
          period: act.period,
          deadline: act.deadline,
          habitId: null,
          onHome: true,
          _homeV2: true,
          entries: [],
          createdAt: d,
          archived: false,
        });
        return act.label;
      }
      case 'log_goal': {
        const g = tr.goals.find((x) => x.id === act.goalId && !x.archived);
        if (!g) return null;
        if (!Array.isArray(g.entries)) g.entries = [];
        g.entries.push({ id: uid(), date: d, value: act.value, note: act.note || '' });
        return act.label;
      }
      case 'add_brain_board': {
        if (!store.brainstorm || store.brainstorm.v !== 1) {
          const nowIso = new Date().toISOString();
          store.brainstorm = {
            v: 1,
            folders: [{ id: 'inbox-folder', name: 'Входящие', system: true, createdAt: nowIso }],
            boards: [{ id: 'inbox-board', folderId: 'inbox-folder', name: 'Входящие', createdAt: nowIso, updatedAt: nowIso, archivedAt: null, scene: null }],
          };
        }
        const br = store.brainstorm;
        if (!Array.isArray(br.folders)) br.folders = [];
        if (!Array.isArray(br.boards)) br.boards = [];
        let folderId = 'inbox-folder';
        if (act.folderName) {
          const existing = br.folders.find((f) => String(f.name || '').toLowerCase() === act.folderName.toLowerCase());
          if (existing) folderId = existing.id;
          else {
            folderId = uid();
            br.folders.push({ id: folderId, name: act.folderName, createdAt: new Date().toISOString() });
          }
        }
        const nowIso = new Date().toISOString();
        br.boards.push({
          id: uid(),
          folderId,
          name: act.name,
          createdAt: nowIso,
          updatedAt: nowIso,
          archivedAt: null,
          scene: null,
        });
        return act.label;
      }
      case 'update_memory': {
        memory.writeFolder(act.folder, {
          title: act.folder,
          summary: act.summary || undefined,
          note: act.note || undefined,
        });
        return act.label;
      }
      default:
        return null;
    }
  }

  function confirmProposal(pid) {
    const p = PENDING.get(pid);
    if (!p) return { ok: false, message: 'Предложение устарело.' };
    const store = loadStore(p.storeFile);
    const saved = [];
    for (const act of p.actions) {
      const doneLbl = executeAction(act, store, p.date);
      if (doneLbl) saved.push(`✓ ${doneLbl}`);
    }
    if (saved.length) saveStore(store, p.storeFile);
    PENDING.delete(pid);
    return {
      ok: true,
      saved,
      message: saved.length ? `Выполнил:\n${saved.join('\n')}` : 'Нечего применять (элементы уже изменились).',
    };
  }

  function rejectProposal(pid) {
    PENDING.delete(pid);
    return { ok: true };
  }

  async function handleMessage(text, storeFile, opts = {}) {
    const clean = String(text || '').trim();
    const store = loadStore(storeFile);
    const ctx = buildContext(store);
    const pinned = String(opts?.topic || 'auto').trim().toLowerCase();
    const validIds = (Array.isArray(memory.TOPICS) ? memory.TOPICS : [])
      .filter((t) => t.id !== 'auto')
      .map((t) => t.id);
    let activeTopic;
    if (validIds.includes(pinned)) {
      activeTopic = pinned;
    } else {
      const prevTopic = memory.getLastActiveTopic ? memory.getLastActiveTopic(45) : 'общее';
      activeTopic = memory.detectTopic ? memory.detectTopic(clean, prevTopic) : 'общее';
    }
    const [reply, bg] = await Promise.all([
      replyLive(clean, ctx, activeTopic),
      extractBackground(clean, ctx).catch((e) => { console.warn('[companion] bg err:', e.message); return null; }),
    ]);
    memory.appendChat('user', clean, { topic: activeTopic });
    memory.appendChat('assistant', reply, { topic: activeTopic });
    if (bg) {
      (Array.isArray(bg.signals) ? bg.signals : []).forEach((s) => memory.appendSignal(s?.type, s?.text, s?.topic));
    }
    const prop = bg ? buildProposal(bg, ctx, storeFile) : null;
    return { reply, proposal: prop, updatedFolders: [], topic: activeTopic };
  }

  async function summarizeDay(storeFile) {
    const store = loadStore(storeFile);
    const ctx = buildContext(store);
    const d = ctx.date;
    const todayMsgs = memory.getTodayChat ? memory.getTodayChat(d) : [];
    const rawChats = todayMsgs.filter((m) => (
      m.role !== 'system'
      && (!m.meta || (m.meta.kind !== 'daily' && m.meta.kind !== 'reset'))
    ));
    const meaningfulChats = [];
    for (let i = 0; i < rawChats.length; i++) {
      const m = rawChats[i];
      if (m.role === 'user' && memory.isNoiseMessage && memory.isNoiseMessage(m.text)) {
        if (i + 1 < rawChats.length && rawChats[i + 1].role === 'assistant') i++;
        continue;
      }
      meaningfulChats.push(m);
    }
    const habitsDone = ctx.habits.filter((h) => h.doneToday).map((h) => h.name);
    const hasTrackerActivity = ctx.doneTodayTasks.length > 0 || habitsDone.length > 0 || ctx.todayMood !== null;
    if (!meaningfulChats.length && !hasTrackerActivity) {
      return {
        ok: true,
        empty: true,
        reply: rawChats.length
          ? 'Сегодня были только короткие технические/тестовые реплики — сохранять в базу пока нечего.'
          : 'Сегодня пока не было диалогов и событий — подводить итог рано.',
      };
    }

    const transcript = meaningfulChats
      .map((m) => `[${m.meta?.topic || 'общее'}] ${m.role === 'assistant' ? 'ИИ' : 'Кирилл'}: ${m.text}`)
      .join('\n')
      .slice(-8000);

    const system = `Ты подводишь единый итог дня для личной базы ASTROSAND. Сегодня: ${d}.
Верни СТРОГО JSON без markdown:
{
  "daySummary": "Итог дня по темам списком буллитов, например:\\n- **Дом:** 1–3 чётких предложения\\n- **Проекты:** 1–3 чётких предложения\\n(полностью игнорируй приветствия, тесты и пустой шум)",
  "folderUpdates": [{"folder": "ТОЧНОЕ название из списка existingFolders", "note": "1 конкретный долговечный факт/решение", "summary": ""}],
  "reply": "Короткий человеческий итог для ответа Кириллу (2–4 предложения, на «ты», без канцелярита и эмодзи)"
}
Правила:
- НЕ раскладывай в категории «Мысли/Заряжает/Благодарности».
- В "folderUpdates" включай ТОЛЬКО точные названия из existingFolders (максимум 3 папки) и ТОЛЬКО если сегодня реально произошёл долговечный факт, решение или заметный сдвиг. Если был обычный разговор без важных фактов — возвращай "folderUpdates": []. Не выдумывай пустые заметки и новые папки!
- existingFolders: ${JSON.stringify(ctx.folderTitles)}`;

    const user = `Переписка за ${d}:
${transcript || '(переписки не было)'}

Трекер за ${d}:
- Выполнено дел: ${ctx.doneTodayTasks.map((t) => t.text).join('; ') || 'нет'}
- Привычки ✓: ${habitsDone.join(', ') || 'нет'}
- Самочувствие: ${ctx.todayMood !== null ? MLAB[ctx.todayMood] : 'не отмечено'}`;

    let parsed = null;
    try {
      const raw = await callAI({ model: companionModel, system, user, temperature: 0.35, maxTokens: 2800 });
      if (String(raw || '').trim()) {
        try { parsed = extractJson(raw); } catch { /* fallback below */ }
      }
    } catch { /* fallback below */ }
    if (!parsed || (!parsed.daySummary && !parsed.reply)) {
      const rawFast = await callAI({ model: fastModel, system, user, temperature: 0.2, maxTokens: 1200 });
      try {
        parsed = extractJson(rawFast);
      } catch {
        const cleanRaw = String(rawFast || '').trim();
        parsed = { daySummary: cleanRaw.slice(0, 1000), folderUpdates: [], reply: cleanRaw.slice(0, 500) };
      }
    }

    const daySummary = String(parsed?.daySummary || parsed?.reply || '').trim();
    const reply = String(parsed?.reply || daySummary).trim();
    if (!daySummary) {
      throw new Error('ИИ не вернул текст итога дня, попробуй ещё раз.');
    }
    const { ref } = memory.upsertDailyArchive(d, daySummary);
    const updatedFolders = [];

    for (const u of (Array.isArray(parsed?.folderUpdates) ? parsed.folderUpdates.slice(0, 4) : [])) {
      const canonical = resolveFolderTitle(u?.folder, ctx.folderTitles);
      if (!canonical) continue;
      const noteText = String(u?.note || '').trim();
      const sumText = String(u?.summary || '').trim();
      if (!noteText && !sumText) continue;
      memory.writeFolder(canonical, {
        title: canonical,
        summary: sumText || undefined,
        note: noteText ? `${noteText} [[${ref}]]` : undefined,
      });
      updatedFolders.push(canonical);
    }

    memory.appendChat('assistant', reply, { kind: 'daily', ref });
    return { ok: true, date: d, ref, daySummary, reply, updatedFolders };
  }

  async function importContext(rawText, hintFolder = '') {
    const clean = String(rawText || '').trim().slice(0, 12000);
    if (!clean) throw new Error('Пустой текст для импорта');
    const system = `Ты структурируешь заметки пользователя в папки памяти Obsidian (.md) для ASTROSAND.
Разбей входной текст на 1–6 логических папок (тем/проектов). Верни СТРОГО JSON без markdown:
{"folders": [{"title": "Короткое название папки", "sphere": "Сфера или пусто", "status": "active|paused", "summary": "На чём остановились (2-4 предложения)", "note": "Ключевые факты/детали"}]}
${hintFolder ? `Если текст про одну тему, используй название папки: «${hintFolder}».` : ''}`;
    let folders = [];
    try {
      const out = await callAI({ model: fastModel, system, user: clean, temperature: 0.2, maxTokens: 1200 });
      folders = Array.isArray(extractJson(out)?.folders) ? extractJson(out).folders : [];
    } catch {
      folders = [{ title: hintFolder || 'Импорт', summary: clean.slice(0, 300), note: clean.slice(0, 1000) }];
    }
    const saved = folders
      .filter((f) => f && f.title)
      .map((f) => memory.writeFolder(f.title, {
        title: f.title, sphere: f.sphere || '', status: f.status === 'paused' ? 'paused' : 'active',
        summary: f.summary || '', note: f.note || '',
      }));
    return { ok: true, count: saved.length, folders: saved.map((f) => ({ title: f.meta.title, status: f.meta.status })) };
  }

  return { handleMessage, formatProposal, getLatestPending, confirmProposal, rejectProposal, summarizeDay, importContext };
}
