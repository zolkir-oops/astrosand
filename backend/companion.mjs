/**
 * ASTROSAND — живой ИИ-собеседник (2-контурная схема на Gemini):
 * 1) Быстрый человеческий ответ с учётом оперативки и .md памяти папок.
 * 2) Тихий фоновый разбор: обновление .md папок, сигналы драйверов и
 *    предложение записей в трекер с подтверждением пользователя.
 * 3) /import — структурированный импорт заметок/контекста в .md папки.
 */

const MLAB = ['ужас', 'чуть плохо', 'чуть хорошо', 'очень хорошо'];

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
    const d = todayK();
    const spheres = (tr.spheres || []).filter((s) => !s.archived).map((s) => ({ id: s.id, name: s.name }));
    const openTasks = (tr.tasks || [])
      .filter((t) => !t.done && !t.archivedAt)
      .slice(0, 15)
      .map((t) => ({ id: t.id, text: t.text, field: t.fieldId, date: t.date || null }));
    const habits = (tr.habits || [])
      .filter((h) => !h.archived)
      .map((h) => ({ id: h.id, name: h.name, doneToday: Number(h.log?.[d] || 0) >= 1 }));
    const moods = Object.entries(tr.moods || {})
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-4)
      .map(([dt, v]) => `${dt}: ${MLAB[v] ?? v}`);
    const todayMood = [0, 1, 2, 3].includes(tr.moods?.[d]) ? tr.moods[d] : null;
    return { date: d, spheres, openTasks, habits, moods, todayMood, folders: memory.getFoldersDigest(4500) };
  }

  async function replyLive(text, ctx) {
    const lowMoodNote = ctx.todayMood !== null && ctx.todayMood <= 1
      ? 'Сегодня у пользователя тяжёлое/подавленное состояние — НЕ давай советов и НЕ предлагай задачи, просто будь рядом по-человечески.'
      : '';
    const relevantNotes = memory.getRelevantFolderNotes ? memory.getRelevantFolderNotes(text, 2400) : '';
    const notesBlock = relevantNotes
      ? `\nРелевантные заметки из твоей памяти о Кирилле (используй естественно, без фраз «по данным из архива»):\n${relevantNotes}\n`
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
    const system = `Сегодня: ${ctx.date}. ${lowMoodNote}
Правила общения (из Правила ИИ.md):
${toneBlock}
Если в памяти ниже есть похожая прошлая ситуация или принятое решение — подсвети это естественно, без канцелярита и фраз «по данным из архива».

Краткий обзор папок (.md):
${ctx.folders || 'пока пусто'}
${notesBlock}${archiveBlock}
Текущий трекер:
- Дела на сейчас: ${ctx.openTasks.slice(0, 8).map((t) => t.text).join('; ') || 'нет'}
- Привычки сегодня: ${ctx.habits.map((h) => `${h.name}(${h.doneToday ? '✓' : '○'})`).join(', ') || 'нет'}
- Недавнее самочувствие: ${ctx.moods.join(', ') || 'нет'}`;

    const history = memory.getRecentChat(12, 7);
    const messages = [...history, { role: 'user', content: text }];
    const out = await callAI({
      model: companionModel,
      system,
      messages,
      temperature: 0.65,
      maxTokens: 1000,
    });
    return String(out || '').trim() || 'Слышу тебя. Расскажешь чуть подробнее?';
  }

  async function extractBackground(text, ctx) {
    const system = `Ты тихий фоновый парсер ASTROSAND. Сегодня: ${ctx.date}.
Проанализируй реплику пользователя и верни СТРОГО JSON без markdown:
{
  "tasks": [{"text": "кратко до 100 симв", "sphereIds": ["id"], "fieldId": "today|later|someday", "date": "YYYY-MM-DD|null", "done": false}],
  "doneTaskIds": ["id из openTasks, если пользователь сообщил о выполнении"],
  "doneHabitIds": ["id из habits, если пользователь выполнил привычку"],
  "mood": null | 0 | 1 | 2 | 3,
  "folderUpdates": [{"folder": "название папки/темы", "sphere": "название сферы или пусто", "status": "active|paused", "summary": "обновлённое «на чём остановились» 1-3 предл или пусто", "note": "короткий факт для заметок или пусто"}],
  "signals": [{"type": "ignite|resist|switch", "topic": "тема", "text": "короткий факт"}]
}
Правила:
- mood: 0=ужас, 1=чуть плохо, 2=чуть хорошо, 3=очень хорошо, null=не упомянуто.
- Добавляй в tasks ТОЛЬКО явные дела/намерения или уже сделанные спонтанные события (done: true). Не выдумывай задачи из обычного разговора.
- Отрицания («не делал», «передумал») игнорируй.
- folderUpdates пиши только если прозвучал важный факт/статус/пауза по конкретной теме или проекту.
- signals: ignite (зажигает/азарт), resist (сопротивление/стопор/скука), switch (переключился с темы на тему). Если нет — [].
Сферы: ${JSON.stringify(ctx.spheres)}
Активные задачи: ${JSON.stringify(ctx.openTasks)}
Привычки: ${JSON.stringify(ctx.habits)}
Существующие папки: ${ctx.folders || 'нет'}`;

    const out = await callAI({ model: fastModel, system, user: text, temperature: 0.15, maxTokens: 700 });
    return extractJson(out);
  }
  function buildProposal(parsed, ctx, storeFile) {
    const validSp = new Set(ctx.spheres.map((s) => s.id));
    const tasks = (Array.isArray(parsed?.tasks) ? parsed.tasks : [])
      .map((t) => ({
        text: String(t?.text || '').trim().slice(0, 120),
        sphereIds: (Array.isArray(t?.sphereIds) ? t.sphereIds : []).filter((id) => validSp.has(id)),
        fieldId: ['today', 'later', 'someday'].includes(t?.fieldId) ? t.fieldId : 'today',
        date: typeof t?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : null,
        done: Boolean(t?.done),
      }))
      .filter((t) => t.text);
    const doneTaskIds = (Array.isArray(parsed?.doneTaskIds) ? parsed.doneTaskIds : [])
      .filter((id) => ctx.openTasks.some((t) => t.id === id));
    const doneHabitIds = (Array.isArray(parsed?.doneHabitIds) ? parsed.doneHabitIds : [])
      .filter((id) => ctx.habits.some((h) => h.id === id && !h.doneToday));
    const mood = [0, 1, 2, 3].includes(parsed?.mood) ? parsed.mood : null;
    const count = tasks.length + doneTaskIds.length + doneHabitIds.length + (mood !== null ? 1 : 0);
    if (!count) return null;
    const id = uid();
    const prop = { id, storeFile, date: ctx.date, tasks, doneTaskIds, doneHabitIds, mood, count };
    PENDING.set(id, prop);
    if (PENDING.size > 50) PENDING.delete(PENDING.keys().next().value);
    return prop;
  }

  function formatProposal(pid) {
    const p = PENDING.get(pid);
    if (!p) return null;
    const tr = loadStore(p.storeFile).tracker || {};
    const lines = [];
    p.tasks.forEach((t) => lines.push(t.done ? `• Событие (+1): ${t.text}` : `• Задача (${t.fieldId}): ${t.text}`));
    p.doneTaskIds.forEach((id) => {
      const t = (tr.tasks || []).find((x) => x.id === id);
      if (t) lines.push(`• Выполнено дело: ${t.text}`);
    });
    p.doneHabitIds.forEach((id) => {
      const h = (tr.habits || []).find((x) => x.id === id);
      if (h) lines.push(`• Привычка: ${h.name}`);
    });
    if (p.mood !== null) lines.push(`• Самочувствие: ${MLAB[p.mood]}`);
    return lines.join('\n');
  }

  function confirmProposal(pid) {
    const p = PENDING.get(pid);
    if (!p) return { ok: false, message: 'Предложение устарело.' };
    const store = loadStore(p.storeFile);
    const tr = store.tracker;
    const d = p.date;
    const sheetId = tr.curSheet || tr.sheets?.[0]?.id || 'sh-main';
    const defSp = tr.spheres?.find((s) => !s.archived)?.id || null;
    if (!Array.isArray(tr.events)) tr.events = [];
    const saved = [];
    p.tasks.forEach((t) => {
      const sids = t.sphereIds.length ? t.sphereIds : (defSp ? [defSp] : []);
      const id = uid();
      tr.tasks.push({
        id, text: t.text, sphereId: sids[0] || null, sphereIds: sids, sheetId, fieldId: t.fieldId,
        done: t.done, doneDate: t.done ? d : null, hidden: false, pos: tr.tasks.length * 10,
        habitId: null, archivedAt: null, subs: [], date: t.date || (t.fieldId === 'today' ? d : null),
        time: null, remind: false, projectId: null, stageId: null, source: 'companion',
      });
      if (t.done) sids.forEach((sid) => tr.events.push({ id: uid(), date: d, sphereId: sid, kind: 'task', ref: `t:${id}:${sid}` }));
      saved.push(t.done ? `✓ ${t.text}` : `+ ${t.text}`);
    });
    p.doneTaskIds.forEach((tid) => {
      const t = (tr.tasks || []).find((x) => x.id === tid && !x.done);
      if (!t) return;
      t.done = true; t.doneDate = d;
      (t.sphereIds || []).forEach((sid) => tr.events.push({ id: uid(), date: d, sphereId: sid, kind: 'task', ref: `t:${t.id}:${sid}` }));
      saved.push(`✓ ${t.text}`);
    });
    p.doneHabitIds.forEach((hid) => {
      const h = (tr.habits || []).find((x) => x.id === hid && !x.archived);
      if (!h) return;
      if (!h.log) h.log = {};
      h.log[d] = 1;
      if (h.sphereId) tr.events.push({ id: uid(), date: d, sphereId: h.sphereId, kind: 'habit', ref: `h:${h.id}:${d}` });
      saved.push(`✓ ${h.name}`);
    });
    if (p.mood !== null) {
      if (!tr.moods) tr.moods = {};
      tr.moods[d] = p.mood;
      saved.push(`Самочувствие: ${MLAB[p.mood]}`);
    }
    saveStore(store, p.storeFile);
    PENDING.delete(pid);
    return { ok: true, saved, message: `Записал в трекер:\n${saved.join('\n')}` };
  }

  function rejectProposal(pid) {
    PENDING.delete(pid);
    return { ok: true };
  }

  async function handleMessage(text, storeFile) {
    const clean = String(text || '').trim();
    const store = loadStore(storeFile);
    const ctx = buildContext(store);
    const [reply, bg] = await Promise.all([
      replyLive(clean, ctx),
      extractBackground(clean, ctx).catch((e) => { console.warn('[companion] bg err:', e.message); return null; }),
    ]);
    memory.appendChat('user', clean);
    memory.appendChat('assistant', reply);
    const updatedFolders = [];
    if (bg) {
      (Array.isArray(bg.folderUpdates) ? bg.folderUpdates : []).forEach((u) => {
        if (!u?.folder) return;
        const saved = memory.writeFolder(u.folder, {
          title: u.folder, sphere: u.sphere || undefined, status: u.status || undefined,
          summary: u.summary || undefined, note: u.note || undefined,
        });
        if (saved) updatedFolders.push(saved.meta.title);
      });
      (Array.isArray(bg.signals) ? bg.signals : []).forEach((s) => memory.appendSignal(s?.type, s?.text, s?.topic));
    }
    const prop = bg ? buildProposal(bg, ctx, storeFile) : null;
    return { reply, proposal: prop, updatedFolders };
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

  return { handleMessage, formatProposal, confirmProposal, rejectProposal, importContext };
}
