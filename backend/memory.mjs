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

export function createMemory(dataDir, todayFn = () => new Date().toISOString().slice(0, 10)) {
  const memDir = path.join(dataDir, 'memory');
  const foldersDir = path.join(memDir, 'folders');
  const chatFile = path.join(memDir, 'chat.jsonl');
  const signalsFile = path.join(memDir, 'driver_signals.jsonl');
  ensureDir(foldersDir);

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
      const line = `- ${todayFn()}: ${String(patch.note).trim()}`;
      nextNotes = nextNotes ? `${nextNotes}\n${line}` : line;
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

  function getRecentChat(limit = 14, days = 7) {
    if (!fs.existsSync(chatFile)) return [];
    const cutoff = Date.now() - days * 86400_000;
    const rows = fs.readFileSync(chatFile, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter((r) => r && r.text && Date.parse(r.ts || 0) >= cutoff);
    return rows.slice(-limit).map((r) => ({ role: r.role === 'assistant' ? 'assistant' : 'user', content: r.text }));
  }

  function appendSignal(type, text, topic = '') {
    if (!['ignite', 'resist', 'switch'].includes(type) || !text) return;
    appendJsonl(signalsFile, { type, text: String(text).slice(0, 300), topic: String(topic || '').slice(0, 80) });
  }

  return { memDir, foldersDir, readFolder, writeFolder, listFolders, getFoldersDigest, appendChat, getRecentChat, appendSignal };
}
