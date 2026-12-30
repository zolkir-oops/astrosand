/**
 * ASTROSAND — CLI для безопасной синхронизации 2-слойной памяти (folders/ + archive/).
 * Node 20+, без зависимостей. Токен никогда не логируется.
 *
 * Использование:
 *   node backend/sync-memory.mjs status --url <url> --token <token>
 *   node backend/sync-memory.mjs push   --url <url> --token <token> [--replace] [--dir <path>]
 *   node backend/sync-memory.mjs pull   --url <url> --token <token> [--dir <path>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_URL = 'https://jubilantly-amused-dinosaur.cloudpub.ru';
const DEFAULT_DIR = path.join(__dirname, 'data', 'memory');
const MAX_BATCH_BYTES = 900_000;

function parseArgs(argv) {
  const cmd = argv[0] || '';
  const opts = {
    cmd,
    url: process.env.SYNC_URL || DEFAULT_URL,
    token: process.env.PROD_API_TOKEN || process.env.API_TOKEN || '',
    replace: false,
    dir: DEFAULT_DIR,
  };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url' && argv[i + 1]) opts.url = argv[++i];
    else if (a === '--token' && argv[i + 1]) opts.token = argv[++i];
    else if (a === '--dir' && argv[i + 1]) opts.dir = path.resolve(argv[++i]);
    else if (a === '--replace') opts.replace = true;
    else {
      console.error(`Неизвестный аргумент: ${a}`);
      process.exit(1);
    }
  }
  opts.url = String(opts.url || '').replace(/\/+$/, '');
  if (!opts.token) {
    const envPath = path.join(__dirname, 'secrets', '.env');
    if (fs.existsSync(envPath)) {
      for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*API_TOKEN\s*=\s*(.*)\s*$/);
        if (m) {
          opts.token = m[1].trim().replace(/^['"]|['"]$/g, '');
          break;
        }
      }
    }
  }
  return opts;
}

function safeMdFilename(raw) {
  const base = path.basename(String(raw || '').trim());
  if (!base || base === '.' || base === '..' || !base.toLowerCase().endsWith('.md')) return null;
  if (/[<>:"/\\|?*\x00-\x1f]/.test(base)) return null;
  return base.slice(0, 120);
}

function readMdDir(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.md'))
    .sort()
    .map((name) => ({ name, content: fs.readFileSync(path.join(dir, name), 'utf8') }));
}

function writeMdFiles(dir, items) {
  fs.mkdirSync(dir, { recursive: true });
  let count = 0;
  for (const item of items || []) {
    const name = safeMdFilename(item?.name);
    if (!name || typeof item?.content !== 'string') continue;
    const file = path.join(dir, name);
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
    fs.writeFileSync(tmp, item.content, 'utf8');
    fs.renameSync(tmp, file);
    count++;
  }
  return count;
}

function splitBatches(files, maxBytes = MAX_BATCH_BYTES) {
  const batches = [];
  let cur = [];
  let curSize = 2;
  for (const f of files) {
    const itemSize = Buffer.byteLength(JSON.stringify(f), 'utf8') + 1;
    if (cur.length > 0 && curSize + itemSize > maxBytes) {
      batches.push(cur);
      cur = [];
      curSize = 2;
    }
    cur.push(f);
    curSize += itemSize;
    if (itemSize > maxBytes) {
      batches.push(cur);
      cur = [];
      curSize = 2;
    }
  }
  if (cur.length > 0) batches.push(cur);
  return batches;
}

async function apiRequest(url, token, method, ep, body = undefined) {
  const headers = { Authorization: `Bearer ${token}` };
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(url + ep, { method, headers, body: payload });
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error(`Ошибка авторизации (401) на ${ep}: проверь --token (должен совпадать с API_TOKEN на сервере).`);
    }
    throw new Error(`HTTP ${res.status} на ${ep}: ${text.slice(0, 200)}`);
  }
  return text ? JSON.parse(text) : {};
}

function printStatus(info) {
  console.log(`Сервер: folders=${(info.folders || []).length}, archive=${info.archiveCount ?? '?'}, companionModel=${info.companionModel ?? '?'}, fastModel=${info.fastModel ?? '?'}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!['status', 'push', 'pull'].includes(opts.cmd)) {
    console.error('Использование: node backend/sync-memory.mjs <status|push|pull> [--url <url>] [--token <token>] [--replace] [--dir <path>]');
    process.exit(1);
  }
  if (!opts.token) {
    console.error('Не указан токен: передай --token <API_TOKEN> или задай PROD_API_TOKEN / API_TOKEN.');
    process.exit(1);
  }

  if (opts.cmd === 'status') {
    const info = await apiRequest(opts.url, opts.token, 'GET', '/api/memory');
    printStatus(info);
    return;
  }

  if (opts.cmd === 'push') {
    const folders = readMdDir(path.join(opts.dir, 'folders'));
    const archive = readMdDir(path.join(opts.dir, 'archive'));
    console.log(`Локально: folders=${folders.length}, archive=${archive.length} (${opts.dir})`);

    const folderRes = await apiRequest(opts.url, opts.token, 'PUT', '/api/memory/bundle', {
      folders,
      replaceFolders: opts.replace,
    });
    console.log(`folders отправлены: ${folderRes.foldersWritten}/${folders.length} (всего на сервере: ${folderRes.foldersTotal})`);

    const batches = splitBatches(archive, MAX_BATCH_BYTES);
    for (let i = 0; i < batches.length; i++) {
      const b = batches[i];
      const res = await apiRequest(opts.url, opts.token, 'PUT', '/api/memory/bundle', { archive: b });
      console.log(`archive batch ${i + 1}/${batches.length}: отправлено ${res.archiveWritten} (файлов: ${b.length})`);
    }

    if (opts.replace) {
      await apiRequest(opts.url, opts.token, 'PUT', '/api/memory/bundle', {
        pruneArchive: archive.map((f) => f.name),
      });
      console.log(`archive очищен по локальному списку (${archive.length})`);
    }

    const info = await apiRequest(opts.url, opts.token, 'GET', '/api/memory');
    printStatus(info);
    return;
  }

  if (opts.cmd === 'pull') {
    const bundle = await apiRequest(opts.url, opts.token, 'GET', '/api/memory/bundle');
    const foldersCount = writeMdFiles(path.join(opts.dir, 'folders'), bundle.folders);
    const archiveCount = writeMdFiles(path.join(opts.dir, 'archive'), bundle.archive);
    console.log(`Скачано в ${opts.dir}: folders=${foldersCount}, archive=${archiveCount}`);
  }
}

main().catch((e) => {
  console.error('Ошибка:', e.message || e);
  process.exit(1);
});
