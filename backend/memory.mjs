/**
 * ASTROSAND — локальная память в DATA_DIR/memory/ (Node 20, без зависимостей).
 * Папки тем хранятся как обычные .md файлы с YAML frontmatter (совместимо с Obsidian).
 * Оперативка диалога — chat.jsonl, сигналы драйверов — driver_signals.jsonl.
 */

import fs from 'node:fs';
import path from 'node:path';

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function safeName(raw) {
  const s = String(raw || '').trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.+$/, '');
  return (s || 'inbox').slice(0, 80);
}

function safeMdFilename(raw) {
  const base = path.basename(String(raw || '').trim());
  if (!base || base === '.' || base === '..' || !base.toLowerCase().endsWith('.md')) return null;
  if (/[<>:"/\\|?*\x00-\x1f]/.test(base)) return null;
  return base.slice(0, 120);
}

function parseFrontmatter(raw) {
  const m = String(raw || '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: String(raw || '').trim() };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    let val = kv[2].trim().replace(/^["']|["']$/g, '');
    if (val === 'true') val = true;
    else if (val === 'false') val = false;
    meta[kv[1]] = val;
  }
  return { meta, body: m[2].trim() };
}

function buildMarkdown(meta, summary, notes) {
  const fm = ['---'];
  for (const [k, v] of Object.entries(meta)) {
    if (v === undefined || v === null || v === '') continue;
    const str = typeof v === 'boolean' ? String(v) : JSON.stringify(String(v));
    fm.push(`${k}: ${str}`);
  }
  fm.push('---', '');
  const parts = [fm.join('\n'), `# ${meta.title || 'Без названия'}`, ''];
  if (summary) parts.push('## На чём остановились', summary.trim(), '');
  if (notes) parts.push('## Заметки', notes.trim(), '');
  return parts.join('\n').trimEnd() + '\n';
}

export const TOPICS = [
  { id: 'auto', label: 'Авто', folders: [], tracker: true },
  { id: 'дела', label: 'Дела', folders: [], tracker: true },
  { id: 'отношения', label: 'Отношения', folders: ['Отношения', 'Семья и окружение'], tracker: false },
  { id: 'проекты', label: 'Проекты', folders: ['ASTROSAND', 'Идеи и бэклог'], tracker: true },
  { id: 'дом', label: 'Дом', folders: ['Дом и ремонт'], tracker: true },
  { id: 'блог', label: 'Блог', folders: ['Блог и рилсы', 'Творчество и визуал'], tracker: true },
  { id: 'работа', label: 'Работа', folders: ['Работа и карьера', 'Финансы'], tracker: true },
  { id: 'здоровье', label: 'Здоровье', folders: ['Тело и спорт', 'Менталка и фокус', 'Режим и привычки'], tracker: true },
  { id: 'переезд', label: 'Переезд', folders: ['Переезд и документы', 'Отдых и поездки'], tracker: false },
];

const SPECIFIC_TOPIC_IDS = new Set(TOPICS.filter((t) => t.id !== 'auto').map((t) => t.id));

const TOPIC_RULES = [
  { id: 'отношения', re: /девушк|ссор|обид|подруг|ревн|отношен|вдво|люблю|разлук|скуч|подар|мам|сестр|семь|родител|расста|свидан|нежност|холод|конфликт/gi },
  { id: 'дом', re: /дом|комнат|квартир|ремонт|ков[её]р|стен[аыу]|постер|комод|мебел|кроват|перегородк|давыдков|диван|штор|плитк|обо[ий]|краск|свет|интерьер|уборк|кухн/gi },
  { id: 'проекты', re: /astrosand|астросенд|проект|этап|доск|brainstorm|брейнсторм|(?<![а-яёa-z])фич[аиуе]?(?![а-яёa-z])|(?<![а-яёa-z])баг(?:а|и|ов|е)?(?![а-яёa-z])|сервер|(?<![а-яёa-z])бот(?:а|у|ом|е|ы)?(?![а-яёa-z])|деплой|(?<![а-яёa-z])код(?:а|у|ом|е|ы)?(?![а-яёa-z])|бэклог|иде[яюи]\s+для\s+прилож|память\s+ии/gi },
  { id: 'блог', re: /рилс|блог|подписчик|просмотр|сценари|личный бренд|ролик|видео|монтаж|съемк|съёмк|обложк|кадр|контент|youtube|ютуб|инст|comfy|комфи|визуал|трек|музык/gi },
  { id: 'работа', re: /работ|арт.?актив|карьер|ваканс|резюме|уйти|увол|стажир|клиент|деньг|долг|кредит|финанс|зарплат|бюджет|подушк|накопл|страховк|сплит|аренд|рефинанс|оплат|заказчик/gi },
  { id: 'здоровье', re: /тревог|сдвг|фокус|концентр|ментал|депресс|выгор|апат|терап|психолог|сон|спат|ночь|режим|снюс|кур[ию]|алкогол|похмел|ежовик|привыч|бег|пробеж|йог|спорт|тело|изжог|желчн|перелом|зуб|болит|врач|здоров|устал/gi },
  { id: 'переезд', re: /вьетнам|дананг|далат|таиланд|парагва|армени|переезд|эмиграц|загран|повестк|воинск|апостил|гостайн|визаран|отдых|отпуск|поездк|билет|виз[ауы]/gi },
  { id: 'дела', re: /задач|дел[ао]|сегодня|завтра|напомн|список|цель|цели|трекер|план\s+на|выполнил|сделал|перенеси|удали\s+задач|отметь|самочувств|настроен/gi },
];

const NOISE_RE = /^(привет|хай|здравствуй|ку|тест(\s+(голоса|связи|микрофона|\d+))?|проверка(\s+(голоса|связи|микрофона))?|раз\s+два(\s+три)?|ок|окей|ладно|ясно|понял|понятно|ага|угу|да|нет|спс|спасибо|хорошо|отлично|норм|супер|круто|класс|ура|ой|хм|ммм)$/;

export function detectTopics(text, fallbackTopic = 'общее', maxTopics = 2) {
  const s = String(text || '');
  const hits = [];
  for (const r of TOPIC_RULES) {
    const m = s.match(r.re);
    const sc = m ? m.length : 0;
    if (sc > 0) hits.push({ id: r.id, sc });
  }
  if (!hits.length) return [fallbackTopic || 'общее'];
  hits.sort((a, b) => b.sc - a.sc);
  return hits.slice(0, Math.max(1, maxTopics)).map((h) => h.id);
}

export function detectTopic(text, fallbackTopic = 'общее') {
  return detectTopics(text, fallbackTopic, 1)[0];
}

export function isNoiseMessage(text) {
  const raw = String(text || '').replace(/^🎙\s*/, '').trim();
  if (!raw) return true;
  const norm = raw
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return true;
  if (NOISE_RE.test(norm)) return true;
  if (norm.length < 12 && !detectTopic(raw, '')) return true;
  return false;
}

function normNote(s) {
  return String(s || '')
    .replace(/\[\[[^\]]+\]\]/g, '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/gi, ' ')
    .trim();
}

export function createMemory(dataDir, todayFn = () => new Date().toISOString().slice(0, 10)) {
  const memDir = path.join(dataDir, 'memory');
  const foldersDir = path.join(memDir, 'folders');
  const archiveDir = path.join(memDir, 'archive');
  const chatFile = path.join(memDir, 'chat.jsonl');
  const signalsFile = path.join(memDir, 'driver_signals.jsonl');
  ensureDir(foldersDir);
  ensureDir(archiveDir);

  const folderPath = (name) => path.join(foldersDir, `${safeName(name)}.md`);

  function readFolder(name) {
    const file = folderPath(name);
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf8');
    const { meta, body } = parseFrontmatter(raw);
    const sumM = body.match(/## На чём остановились\r?\n([\s\S]*?)(?=\r?\n## |\s*$)/);
    const notesM = body.match(/## Заметки\r?\n([\s\S]*)$/);
    return { slug: safeName(name), file, meta, summary: sumM ? sumM[1].trim() : '', notes: notesM ? notesM[1].trim() : '', body, raw };
  }

  function writeFolder(name, patch = {}) {
    ensureDir(foldersDir);
    const prev = readFolder(name);
    const pinned = patch.pinned !== undefined ? Boolean(patch.pinned) : Boolean(prev?.meta?.pinned);
    const meta = {
      title: String(patch.title || prev?.meta?.title || name).trim(),
      sphere: patch.sphere ?? prev?.meta?.sphere ?? '',
      status: patch.status ?? prev?.meta?.status ?? 'active',
      pinned,
      updated: todayFn(),
    };
    const nextSummary = (patch.summary && (!pinned || patch.force)) ? String(patch.summary).trim() : (prev?.summary || '');
    let nextNotes = prev?.notes || '';
    if (patch.note) {
      const today = todayFn();
      const rawNote = String(patch.note).trim();
      const candidateNorm = normNote(rawNote);
      const todayPrefix = `- ${today}: `;
      const isDup = Boolean(candidateNorm) && nextNotes.split(/\r?\n/).some((existingLine) => {
        if (!existingLine.startsWith(todayPrefix)) return false;
        const exNorm = normNote(existingLine.slice(todayPrefix.length));
        if (!exNorm) return false;
        if (exNorm === candidateNorm) return true;
        if (exNorm.length >= 20 && candidateNorm.length >= 20) {
          return exNorm.includes(candidateNorm) || candidateNorm.includes(exNorm);
        }
        return false;
      });
      if (!isDup) {
        const line = `${todayPrefix}${rawNote}`;
        nextNotes = nextNotes ? `${nextNotes}\n${line}` : line;
      }
    }
    const md = buildMarkdown(meta, nextSummary, nextNotes);
    const file = folderPath(meta.title);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, md, 'utf8');
    fs.renameSync(tmp, file);
    return readFolder(meta.title);
  }

  function listFolders() {
    ensureDir(foldersDir);
    return fs.readdirSync(foldersDir)
      .filter((f) => f.endsWith('.md'))
      .map((f) => readFolder(f.slice(0, -3)))
      .filter(Boolean)
      .sort((a, b) => String(b.meta.updated || '').localeCompare(String(a.meta.updated || '')));
  }

  function getFoldersDigest(maxChars = 1800) {
    const lines = listFolders().map((f) => {
      const tag = [f.meta.sphere, f.meta.status === 'paused' ? 'пауза' : ''].filter(Boolean).join(', ');
      const head = `• ${f.meta.title}${tag ? ` (${tag})` : ''}`;
      return f.summary ? `${head}: ${f.summary.replace(/\s+/g, ' ').slice(0, 220)}` : head;
    });
    return lines.join('\n').slice(0, maxChars);
  }

  function appendJsonl(file, obj) {
    ensureDir(memDir);
    fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), date: todayFn(), ...obj }) + '\n', 'utf8');
  }

  function appendChat(role, text, meta = undefined) {
    appendJsonl(chatFile, { role, text: String(text || '').slice(0, 4000), ...(meta ? { meta } : {}) });
  }

  function readChatRows() {
    if (!fs.existsSync(chatFile)) return [];
    return fs.readFileSync(chatFile, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter((r) => r && r.text);
  }

  function resetChatThread() {
    appendJsonl(chatFile, { role: 'system', text: '---', meta: { kind: 'reset' } });
  }

  function getRecentThread(limit = 6, maxAgeMin = 90) {
    const rows = readChatRows();
    let start = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].meta?.kind === 'reset') { start = i + 1; break; }
    }
    const cutoff = Date.now() - maxAgeMin * 60_000;
    const recent = rows.slice(start).filter((r) => (
      r.role !== 'system'
      && r.meta?.kind !== 'daily'
      && r.meta?.kind !== 'reset'
      && Date.parse(r.ts || 0) >= cutoff
    ));
    return recent.slice(-limit).map((r) => ({
      role: r.role === 'assistant' ? 'assistant' : 'user',
      text: r.text,
      ts: r.ts,
      meta: r.meta || null,
    }));
  }

  function getLastActiveTopic(maxAgeMin = 45) {
    const rows = readChatRows();
    let start = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].meta?.kind === 'reset') { start = i + 1; break; }
    }
    const cutoff = Date.now() - maxAgeMin * 60_000;
    for (let i = rows.length - 1; i >= start; i--) {
      const r = rows[i];
      if (r.role === 'system' || r.meta?.kind === 'daily' || r.meta?.kind === 'reset') continue;
      if (Date.parse(r.ts || 0) < cutoff) return 'общее';
      const tp = r.meta?.topic;
      if (tp && SPECIFIC_TOPIC_IDS.has(tp)) return tp;
      return 'общее';
    }
    return 'общее';
  }

  function getFocusedChat(activeTopicOrList, limit = 10, maxAgeHours = 36) {
    const rows = readChatRows();
    let start = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].meta?.kind === 'reset') { start = i + 1; break; }
    }
    const cutoff = Date.now() - maxAgeHours * 3600_000;
    const windowRows = rows.slice(start).filter((r) => (
      r.role !== 'system'
      && r.meta?.kind !== 'daily'
      && r.meta?.kind !== 'reset'
      && Date.parse(r.ts || 0) >= cutoff
    ));
    if (!windowRows.length) return [];

    const rawList = Array.isArray(activeTopicOrList) ? activeTopicOrList : [activeTopicOrList];
    const activeSet = new Set(rawList.filter((tp) => tp && SPECIFIC_TOPIC_IDS.has(tp)));
    let filtered = [];
    if (activeSet.size > 0) {
      const rowMatches = (r) => {
        const rt = r.meta?.topic;
        if (rt && activeSet.has(rt)) return true;
        if (Array.isArray(r.meta?.topics) && r.meta.topics.some((t) => activeSet.has(t))) return true;
        return false;
      };
      const matchTimes = windowRows
        .filter(rowMatches)
        .map((r) => Date.parse(r.ts || 0))
        .filter((t) => !Number.isNaN(t));
      filtered = windowRows.filter((r) => {
        if (rowMatches(r)) return true;
        const rt = r.meta?.topic;
        if (!rt || rt === 'общее') {
          const ts = Date.parse(r.ts || 0);
          if (Number.isNaN(ts) || !matchTimes.length) return false;
          return matchTimes.some((mt) => Math.abs(ts - mt) <= 45 * 60_000);
        }
        return false;
      });
    } else {
      for (let i = windowRows.length - 1; i >= 0; i--) {
        const r = windowRows[i];
        const rt = r.meta?.topic;
        if (!rt || rt === 'общее') filtered.unshift(r);
        else break;
      }
    }
    return filtered.slice(-limit).map((r) => ({
      role: r.role === 'assistant' ? 'assistant' : 'user',
      content: r.text,
    }));
  }

  function getFocusedFoldersContext(activeTopicOrList, userText, maxChars = 2800) {
    const folders = listFolders();
    const byTitle = (t) => folders.find((f) => String(f.meta.title || '').toLowerCase() === String(t).toLowerCase());
    const cleanLinks = (s) => String(s || '').replace(/\s*\[\[[^\]]+\]\]/g, '').trim();
    const ql = String(userText || '').toLowerCase();
    const emotionalOrChoice = /устал|бесит|бросит|забит|уйти|увол|накрыв|раздраж|ссор|обид|тревог|резк|застрял|не знаю|сомнев|выгор|огненн|переключ|опять|снова|долг|кредит|боюсь|стыд|тяжело|пусто|одинок|плохо|хуже|страш|ревн|злюсь|вымороз|задолбал|надоел/.test(ql);

    const rawList = Array.isArray(activeTopicOrList) ? activeTopicOrList : [activeTopicOrList];
    const activeTopics = [...new Set(rawList.filter(Boolean))];
    const specificActive = activeTopics.filter((id) => SPECIFIC_TOPIC_IDS.has(id));

    const targetTitles = [];
    const pushTitle = (t) => {
      if (t && !targetTitles.some((x) => x.toLowerCase() === t.toLowerCase()) && targetTitles.length < 4) {
        targetTitles.push(t);
      }
    };

    for (const tpId of specificActive) {
      const topicDef = TOPICS.find((t) => t.id === tpId);
      if (topicDef?.folders?.length) topicDef.folders.forEach(pushTitle);
    }
    if (!specificActive.length) {
      const detectedList = detectTopics(userText, '', 2);
      for (const det of detectedList) {
        const secDef = TOPICS.find((t) => t.id === det);
        if (secDef?.folders?.length) pushTitle(secDef.folders[0]);
      }
    }

    const blocks = [];
    const includedNames = new Set();
    let used = 0;
    const addBlock = (title, bodyText, cap) => {
      const body = cleanLinks(bodyText).slice(0, cap).trim();
      if (!body || used >= maxChars) return;
      const chunk = `### ${title}\n${body.slice(0, maxChars - used)}`;
      blocks.push(chunk);
      used += chunk.length + 2;
      includedNames.add(title.toLowerCase());
    };

    const prof = byTitle('Профиль');
    if (prof?.summary) addBlock('Профиль', prof.summary, 260);

    const many = targetTitles.length > 2;
    const sumCap = many ? 260 : 350;
    const notesCap = many ? 480 : 650;
    const totalCap = many ? 750 : 1050;
    for (const nm of targetTitles) {
      const f = byTitle(nm);
      if (!f) continue;
      const sumPart = f.summary ? cleanLinks(f.summary).slice(0, sumCap) : '';
      const notesClean = f.notes ? cleanLinks(f.notes) : '';
      const notesPart = notesClean.length > notesCap ? ('… ' + notesClean.slice(-notesCap)) : notesClean;
      const combined = [sumPart, notesPart ? `Заметки:\n${notesPart}` : ''].filter(Boolean).join('\n');
      if (combined) addBlock(f.meta.title || nm, combined, totalCap);
    }

    if (emotionalOrChoice) {
      const drv = byTitle('Карта драйверов');
      if (drv?.notes && !includedNames.has('карта драйверов')) addBlock('Карта драйверов', drv.notes, 450);
      const dec = byTitle('Решения');
      if (dec?.notes && !includedNames.has('решения')) addBlock('Решения', dec.notes, 400);
    }

    const otherTitles = folders
      .map((f) => String(f.meta.title || '').trim())
      .filter((t) => t && t.toLowerCase() !== 'правила ии' && !includedNames.has(t.toLowerCase()));

    return {
      focusedBlock: blocks.join('\n\n'),
      otherTitles,
      focusedNames: [...includedNames],
    };
  }

  function getRecentChat(limit = 14, days = 7) {
    const cutoff = Date.now() - days * 86400_000;
    const rows = readChatRows().filter((r) => r.role !== 'system' && Date.parse(r.ts || 0) >= cutoff);
    return rows.slice(-limit).map((r) => ({ role: r.role === 'assistant' ? 'assistant' : 'user', content: r.text }));
  }

  function appendSignal(type, text, topic = '') {
    if (!['ignite', 'resist', 'switch'].includes(type) || !text) return;
    appendJsonl(signalsFile, { type, text: String(text).slice(0, 300), topic: String(topic || '').slice(0, 80) });
  }

  function readArchive(ref, maxChars = 4000, focusStems = []) {
    const cleanRef = String(ref || '').replace(/^\[\[|\]\]$/g, '').trim();
    const m = cleanRef.match(/^(?:archive\/)?([^#|]+?)(?:\.md)?(?:#([^|]+))?(?:\|.*)?$/i);
    if (!m) return null;
    const slug = safeName(m[1].trim());
    const anchor = m[2] ? m[2].trim() : '';
    const file = path.join(archiveDir, `${slug}.md`);
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf8');
    const { body } = parseFrontmatter(raw);
    let text = body;
    if (anchor) {
      const escA = anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const sec = body.match(new RegExp(`(^|\\n)##\\s+${escA}\\b[\\s\\S]*?(?=\\n##\\s+|$)`));
      if (sec) text = sec[0].trim();
    }
    if (text.length > maxChars) {
      let start = 0;
      if (focusStems.length) {
        const blocks = text.split(/\n{2,}/);
        let bestIdx = -1, bestScore = 0;
        blocks.forEach((bl, idx) => {
          const bll = bl.toLowerCase().replace(/ё/g, 'е');
          let sc = 0;
          for (const st of focusStems) {
            const sn = st.replace(/ё/g, 'е');
            if (sn.length >= 4 && bll.includes(sn)) sc += 1;
          }
          if (sc > bestScore) { bestScore = sc; bestIdx = idx; }
        });
        if (bestIdx >= 0) {
          const before = blocks.slice(0, bestIdx).join('\n\n').length;
          start = Math.max(0, before - Math.floor(maxChars * 0.2));
        }
      }
      const slice = text.slice(start, start + maxChars);
      text = (start > 0 ? '… ' : '') + slice + (start + maxChars < text.length ? '\n… [обрезано]' : '');
    }
    return { ref: `archive/${slug}${anchor ? '#' + anchor : ''}`, slug, anchor, text };
  }

  const STOP = new Set(['меня','тебя','себя','было','были','быть','есть','что','как','где','это','вот','там','тут','при','для','про','или','ещё','уже','тоже','очень','просто','давай','может','когда','после','перед','через','вспомни','подробно','подробнее','конкретно','расскажи','напиши','писал','говорил','архив','архиве','чате','чата']);
  const MONTHS = [['январ','01'],['феврал','02'],['март','03'],['апрел','04'],['июн','06'],['июл','07'],['август','08'],['сентябр','09'],['октябр','10'],['ноябр','11'],['декабр','12']];

  function extractDates(q) {
    const out = new Set();
    for (const m of q.matchAll(/(?:^|[^0-9])(20\d{2}-\d{2}-\d{2})(?=$|[^0-9])/g)) out.add(m[1]);
    for (const m of q.matchAll(/(?:^|[^0-9])(\d{1,2})\.(\d{2})(?=$|[^0-9])/g)) out.add(`${m[2]}-${m[1].padStart(2, '0')}`);
    for (const m of q.matchAll(/(?:^|[^0-9])(\d{1,2})\s+([а-яё]{3,10})(?=$|[^а-яё])/gi)) {
      const w = m[2].toLowerCase();
      const hit = /^ма[йяюе]$/.test(w) ? '05' : (MONTHS.find(([k]) => w.startsWith(k))?.[1]);
      if (hit) out.add(`${hit}-${m[1].padStart(2, '0')}`);
    }
    return [...out];
  }

  function lookupArchive(query, maxChunks = 2, maxChars = 3600) {
    const q = String(query || '').trim();
    if (!q) return '';
    const explicit = [...q.matchAll(/\[\[(archive\/[^\]|]+)(?:\|[^\]]*)?\]\]/gi)].map((m) => m[1]);
    if (explicit.length) {
      const got = explicit.slice(0, maxChunks).map((r) => readArchive(r, Math.floor(maxChars / maxChunks))).filter(Boolean);
      return got.map((g) => `[Источник: ${g.ref}]\n${g.text}`).join('\n\n');
    }
    const ql = q.toLowerCase();
    const dates = extractDates(ql);
    const words = [...new Set(ql.split(/[^a-zа-яё0-9]+/i).filter((w) => w.length >= 4 && !STOP.has(w)))];
    const stems = words.map((w) => w.slice(0, Math.min(w.length, w.length > 6 ? 6 : 5)));
    const wantsDeep = /подробн|что было|что я писал|вспомни|конкретн|архив|прошл|чате|сор|ссор|перелом|изжог|акт[ауеов]|страховк|накоплен|вьетнам|рилс/.test(ql);
    if (!dates.length && (!stems.length || (!wantsDeep && stems.length < 2))) return '';

    const scored = new Map();
    const setBest = (ref, pts) => { if (pts > (scored.get(ref) || 0)) scored.set(ref, pts); };
    for (const f of listFolders()) {
      const fTitle = String(f.meta.title || '').toLowerCase();
      for (const line of f.raw.split(/\r?\n/)) {
        const refs = [...line.matchAll(/\[\[(archive\/[^\]|]+)(?:\|[^\]]*)?\]\]/gi)].map((m) => m[1]);
        if (!refs.length) continue;
        const ll = line.toLowerCase();
        let linePts = 0;
        for (const s of stems) {
          if (ll.includes(s)) linePts += 2.5;
          else if (fTitle.includes(s)) linePts += 0.8;
        }
        for (const r of refs) {
          if (/YYYY|XXXX/i.test(r)) continue;
          let pts = linePts;
          for (const d of dates) {
            if (r.includes(`#${d}`) || r.includes(`-${d}`)) pts += 12;
            else if (ll.includes(d) || r.includes(d)) pts += 6;
          }
          if (pts > 0) setBest(r, pts);
        }
      }
    }
    if (fs.existsSync(archiveDir)) {
      for (const fn of fs.readdirSync(archiveDir).filter((x) => x.endsWith('.md'))) {
        const slug = fn.slice(0, -3);
        let pts = 0;
        for (const d of dates) if (slug.includes(d)) pts += 4;
        for (const s of stems) if (slug.toLowerCase().includes(s.slice(0, 4))) pts += 1.5;
        if (pts >= 3) setBest(`archive/${slug}`, pts);
      }
    }
    const minScore = wantsDeep ? 2.5 : (dates.length ? 4.5 : 6.0);
    const ranked = [...scored.entries()].filter(([, s]) => s >= minScore).sort((a, b) => b[1] - a[1]);
    if (!ranked.length) return '';
    const take = (dates.length && ranked[0][1] >= 12) ? 1 : maxChunks;
    const picks = ranked.slice(0, take);
    const per = Math.floor(maxChars / picks.length);
    const out = picks.map(([ref]) => readArchive(ref, per, stems)).filter(Boolean);
    return out.map((g) => `[Источник: ${g.ref}]\n${g.text}`).join('\n\n');
  }

  function getRelevantFolderNotes(userText, maxChars = 3200) {
    const ql = String(userText || '').toLowerCase();
    const emotionalOrChoice = /устал|бесит|бросит|забит|уйти|увол|накрыв|раздраж|ссор|обид|тревог|резк|застрял|не знаю|сомнев|выгор|огненн|переключ|опять|снова|долг|кредит|боюсь|стыд|тяжело|пусто|одинок|плохо|хуже|страш|ревн|злюсь|вымороз|задолбал|надоел/.test(ql);
    if (!emotionalOrChoice) return '';

    const folders = listFolders();
    const byTitle = (t) => folders.find((f) => String(f.meta.title || '').toLowerCase() === t.toLowerCase());
    const cleanLinks = (s) => String(s || '').replace(/\s*\[\[[^\]]+\]\]/g, '').trim();
    const blocks = [];
    let used = 0;
    const addBlock = (title, text, cap) => {
      const body = cleanLinks(text).slice(0, cap).trim();
      if (!body || used >= maxChars) return;
      const chunk = `### ${title}\n${body.slice(0, maxChars - used)}`;
      blocks.push(chunk);
      used += chunk.length + 2;
    };

    const drv = byTitle('Карта драйверов');
    if (drv?.notes) addBlock('Карта драйверов', drv.notes, 550);
    const dec = byTitle('Решения');
    if (dec?.notes) addBlock('Принятые решения', dec.notes, 450);
    const prof = byTitle('Профиль');
    if (prof?.summary) addBlock('Профиль (кратко)', prof.summary, 300);

    const rules = [
      { re: /вьетнам|дананг|далат|таиланд|парагва|армени|переезд|эмиграц|загран|повестк|воинск|апостил|гостайн|секретк|визаран/, names: ['Переезд и документы'] },
      { re: /работ|монтаж|арт.?актив|карьер|ваканс|резюме|уйти|увол|стажир|клиент|act_bot|арбитраж/, names: ['Работа и карьера'] },
      { re: /деньг|долг|кредит|финанс|зарплат|бюджет|подушк|накопл|страховк|сплит|аренд|рефинанс/, names: ['Финансы'] },
      { re: /проект|иде[яюи]|astrosand|переключ|бросит|запуск|выстрел|бэклог/, names: ['ASTROSAND', 'Идеи и бэклог'] },
      { re: /девушк|ссор|обид|подруг|раздраж|написать|резк|задерж|клуб|ревн|отношен|вдво|люблю|разлук|скуч|подар/, names: ['Отношения'] },
      { re: /мам|сестр|семь|родител|друг|ментор|детств|прописк|игнор/, names: ['Семья и окружение'] },
      { re: /тревог|голос|голов|сдвг|фокус|концентр|ментал|депресс|выгор|апат|терап|психолог|застрял|шизоид/, names: ['Менталка и фокус'] },
      { re: /сон|спат|ночь|режим|reels|рилс.*залип|снюс|кур[ию]|алкогол|похмел|ежовик|валерьян|привыч/, names: ['Режим и привычки'] },
      { re: /бег|пробеж|йог|спорт|тело|изжог|желчн|перелом|рана|зуб|болит|врач|здоров/, names: ['Тело и спорт'] },
      { re: /отдых|отпуск|поездк|твер|питер|бан[яию]|терм|свобод|спонтан|блабла/, names: ['Отдых и поездки'] },
      { re: /дом|комнат|квартир|ремонт|ков[её]р|стен[аыу]|постер|комод|мебел|кроват|перегородк|давыдков|фон для/, names: ['Дом и ремонт'] },
      { re: /рилс|блог|подписчик|просмотр|сценари|личный бренд/, names: ['Блог и рилсы'] },
      { re: /comfy|комфи|kling|higgsfield|seedance|фэшн|видео|ролик|музык|трек|дизайн|визуал|картин|творч/, names: ['Творчество и визуал'] },
    ];
    const picked = new Set(['Карта драйверов', 'Решения', 'Профиль', 'Правила ИИ']);
    const words = [...new Set(ql.split(/[^a-zа-яё0-9]+/i).filter((w) => w.length >= 4 && !STOP.has(w)))].map((w) => w.slice(0, 5));
    for (const r of rules) {
      if (!r.re.test(ql)) continue;
      for (const nm of r.names) {
        if (picked.has(nm)) continue;
        const f = byTitle(nm);
        if (f?.notes) { addBlock(nm, f.notes, 900); picked.add(nm); }
      }
    }
    for (const f of folders) {
      if (picked.has(f.meta.title) || !f.notes) continue;
      const hay = `${f.meta.title} ${f.meta.sphere} ${f.summary}`.toLowerCase();
      if (words.some((w) => hay.includes(w))) {
        addBlock(f.meta.title, f.notes, 500);
        picked.add(f.meta.title);
      }
    }
    return blocks.join('\n\n');
  }

  function listArchiveNames() {
    ensureDir(archiveDir);
    return fs.readdirSync(archiveDir)
      .filter((f) => f.toLowerCase().endsWith('.md'))
      .sort();
  }

  function exportBundle() {
    ensureDir(foldersDir);
    ensureDir(archiveDir);
    const folders = fs.readdirSync(foldersDir)
      .filter((f) => f.toLowerCase().endsWith('.md'))
      .sort()
      .map((name) => ({ name, content: fs.readFileSync(path.join(foldersDir, name), 'utf8') }));
    const archive = listArchiveNames()
      .map((name) => ({ name, content: fs.readFileSync(path.join(archiveDir, name), 'utf8') }));
    return { folders, archive };
  }

  function writeMdFiles(dir, items, replace) {
    ensureDir(dir);
    const written = new Set();
    let count = 0;
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const name = safeMdFilename(item.name);
      if (!name || typeof item.content !== 'string') continue;
      const file = path.join(dir, name);
      const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
      fs.writeFileSync(tmp, item.content, 'utf8');
      fs.renameSync(tmp, file);
      written.add(name);
      count++;
    }
    if (replace === true) {
      for (const existing of fs.readdirSync(dir)) {
        if (!existing.toLowerCase().endsWith('.md')) continue;
        if (!written.has(existing)) {
          fs.unlinkSync(path.join(dir, existing));
        }
      }
    }
    return count;
  }

  function importBundle({ folders, archive, replaceFolders, replaceArchive, pruneArchive } = {}) {
    const foldersWritten = Array.isArray(folders) ? writeMdFiles(foldersDir, folders, replaceFolders) : 0;
    const archiveWritten = Array.isArray(archive) ? writeMdFiles(archiveDir, archive, replaceArchive) : 0;
    if (Array.isArray(pruneArchive)) {
      ensureDir(archiveDir);
      const allowed = new Set(pruneArchive.map((n) => safeMdFilename(n)).filter(Boolean));
      for (const existing of fs.readdirSync(archiveDir)) {
        if (!existing.toLowerCase().endsWith('.md')) continue;
        if (!allowed.has(existing)) {
          fs.unlinkSync(path.join(archiveDir, existing));
        }
      }
    }
    return {
      foldersWritten,
      archiveWritten,
      foldersTotal: listFolders().length,
      archiveTotal: listArchiveNames().length,
    };
  }

  function getChatHistory(limit = 50, days = 14) {
    const cutoff = Date.now() - days * 86400_000;
    const rows = readChatRows().filter((r) => Date.parse(r.ts || 0) >= cutoff);
    return rows.slice(-limit).map((r) => ({
      ts: r.ts,
      date: r.date || String(r.ts || '').slice(0, 10),
      role: r.role === 'system' ? 'system' : (r.role === 'assistant' ? 'assistant' : 'user'),
      text: r.text,
      meta: r.meta || null,
    }));
  }

  function getTodayChat(dateStr = todayFn()) {
    if (!fs.existsSync(chatFile)) return [];
    return fs.readFileSync(chatFile, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter((r) => r && r.text && r.date === dateStr);
  }

  function upsertDailyArchive(dateStr, content) {
    ensureDir(archiveDir);
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '')) ? dateStr : todayFn();
    const ym = d.slice(0, 7);
    const slug = `daily_${ym}`;
    const file = path.join(archiveDir, `${slug}.md`);
    const clean = String(content || '').trim();
    const section = `## ${d}\n\n${clean}\n`;
    let existing = '';
    if (fs.existsSync(file)) {
      existing = fs.readFileSync(file, 'utf8');
    } else {
      existing = `---\ntitle: "Дневник ${ym}"\ntype: "daily-archive"\n---\n\n# Дневник ${ym}\n`;
    }
    const secRe = new RegExp(`(^|\\n)##\\s+${d}\\b[\\s\\S]*?(?=\\n##\\s+|$)`);
    let next;
    if (secRe.test(existing)) {
      next = existing.replace(secRe, (match, lead) => `${lead}${section.trimEnd()}`);
      if (!next.endsWith('\n')) next += '\n';
    } else {
      next = existing.trimEnd() + '\n\n' + section;
    }
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
    fs.writeFileSync(tmp, next, 'utf8');
    fs.renameSync(tmp, file);
    return { ref: `archive/${slug}#${d}`, file };
  }

  function readDailyArchive(dateStr = todayFn()) {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '')) ? dateStr : todayFn();
    const file = path.join(archiveDir, `daily_${d.slice(0, 7)}.md`);
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf8');
    const sec = raw.match(new RegExp(`(^|\\n)##\\s+${d}\\b[^\\n]*\\n([\\s\\S]*?)(?=\\n##\\s+|$)`));
    return sec ? sec[2].trim() : null;
  }

  return {
    memDir,
    foldersDir,
    archiveDir,
    TOPICS,
    detectTopic,
    detectTopics,
    isNoiseMessage,
    readFolder,
    writeFolder,
    listFolders,
    listArchiveNames,
    exportBundle,
    importBundle,
    getFoldersDigest,
    appendChat,
    resetChatThread,
    getLastActiveTopic,
    getRecentThread,
    getFocusedChat,
    getFocusedFoldersContext,
    getRecentChat,
    getChatHistory,
    getTodayChat,
    upsertDailyArchive,
    readDailyArchive,
    appendSignal,
    readArchive,
    lookupArchive,
    getRelevantFolderNotes,
  };
}
