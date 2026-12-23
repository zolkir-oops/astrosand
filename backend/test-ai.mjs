/**
 * Тестовый прогон ИИ-разбора (NanoGPT) для ASTROSAND.
 * Не трогает реальные данные и не запускает бота.
 *
 * Запуск всех 10 тест-кейсов (PowerShell):
 *   $env:NANOGPT_API_KEY="твой_ключ"; node backend/test-ai.mjs
 *
 * Проверка одной своей фразы:
 *   $env:NANOGPT_API_KEY="твой_ключ"; node backend/test-ai.mjs "надо купить лампу и сегодня круто погулял"
 *
 * Проверка другой модели:
 *   $env:NANOGPT_API_KEY="твой_ключ"; $env:FAST_MODEL="deepseek/deepseek-chat"; node backend/test-ai.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
for (const p of [path.join(__dirname, 'secrets', '.env'), path.join(__dirname, '.env')]) {
  if (fs.existsSync(p)) {
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

const NANOGPT_API_KEY = (process.env.NANOGPT_API_KEY || '').trim();
const NANOGPT_BASE_URL = (process.env.NANOGPT_BASE_URL || 'https://nano-gpt.com/api/v1').replace(/\/+$/, '');
const FAST_MODEL = (process.env.FAST_MODEL || 'gemini-2.5-flash-lite').trim();

if (!NANOGPT_API_KEY) {
  console.error('Ошибка: задай переменную окружения NANOGPT_API_KEY перед запуском.');
  console.error('Пример (PowerShell): $env:NANOGPT_API_KEY="..."; node backend/test-ai.mjs');
  process.exit(1);
}

const DEMO_SPHERES = [
  { id: 'sp-home', name: 'Дом' },
  { id: 'sp-health', name: 'Здоровье' },
  { id: 'sp-work', name: 'Работа' },
  { id: 'sp-create', name: 'Творчество' },
  { id: 'sp-love', name: 'Отношения' },
  { id: 'sp-rest', name: 'Отдых' },
];

const DEMO_FIELDS = [
  { id: 'today', name: 'СЕГОДНЯ' },
  { id: 'later', name: 'ПОТОМ' },
  { id: 'someday', name: 'КОГДА-НИБУДЬ' },
];

const DEMO_TRACKED = [
  { id: 'th-neg', name: 'Негативные мысли', hint: 'тревоги, самокритика, сомнения, страх не успеть' },
  { id: 'th-walk', name: 'Прогулки без телефона', hint: 'прогулки, свежий воздух, отдых от экрана' },
];

const SYSTEM_PROMPT = `Ты бережный, точный ассистент приложения ASTROSAND.
Пользователь присылает короткую мысль или голосовую расшифровку на русском.
Разложи её строго в JSON без лишнего текста:
{
  "tasks": [{"text": "кратко до 100 симв", "sphereIds": ["id"], "fieldId": "today|later|someday"}],
  "charges": ["что зарядило / порадовало"],
  "gratitude": ["благодарность себе или за момент"],
  "creative": [{"text": "идея или попытка", "value": "что ценного или пусто"}],
  "trackedHits": [{"thoughtId": "id графы", "text": "короткая суть мысли для этой графы"}],
  "mood": null | 0 | 1 | 2 | 3,
  "reply": "одно короткое спокойное подтверждение по-русски без инфоцыганства"
}
Правила:
- mood: 0=ужас, 1=чуть плохо, 2=чуть хорошо, 3=очень хорошо, null=не упомянуто.
- Не придумывай лишнего: если просто дело — заполни только tasks; если просто приветствие/шум — оставь все массивы пустыми.
- Если сообщение подходит под пользовательскую графу из tracked — добавь запись в trackedHits с точным thoughtId.
- Доступные сферы: ${JSON.stringify(DEMO_SPHERES)}
- Доступные поля задач: ${JSON.stringify(DEMO_FIELDS)}
- Пользовательские графы отслеживания (tracked): ${JSON.stringify(DEMO_TRACKED)}`;

const CASES = [
  {
    name: 'Простое дело (Дом)',
    text: 'Надо сегодня купить лампу в коридор',
    expect: (r) => r.tasks?.length === 1 && r.tasks[0].sphereIds?.includes('sp-home') && r.tasks[0].fieldId === 'today',
  },
  {
    name: 'Смешанный поток (дело + заряжает + отношения)',
    text: 'Сегодня была супер прогулка под дождём без телефона, прямо зарядило! Ещё не забыть позвонить маме вечером.',
    expect: (r) => (r.tasks?.length >= 1) && (r.charges?.length >= 1) && (r.trackedHits?.some((h) => h.thoughtId === 'th-walk')),
  },
  {
    name: 'Негативные мысли (графа ИИ + настроение)',
    text: 'Опять накрывает тревога, кажется что делаю всё слишком медленно и ничего не успеваю',
    expect: (r) => r.trackedHits?.some((h) => h.thoughtId === 'th-neg') && (r.mood === 0 || r.mood === 1) && (!r.tasks || r.tasks.length === 0),
  },
  {
    name: 'Благодарность себе',
    text: 'Благодарен себе, что сегодня лёг спать вовремя и не листал ленту перед сном',
    expect: (r) => r.gratitude?.length >= 1,
  },
  {
    name: 'Творческая идея',
    text: 'Пришла идея сделать серию коротких роликов про минимализм и привычки',
    expect: (r) => r.creative?.length >= 1,
  },
  {
    name: 'Чистое самочувствие (отлично)',
    text: 'Сегодня чувствую себя просто прекрасно, много сил и спокойствия',
    expect: (r) => r.mood === 3 && (!r.tasks || r.tasks.length === 0),
  },
  {
    name: 'Отложенное дело (КОГДА-НИБУДЬ)',
    text: 'Когда-нибудь хочу разобрать старый архив фотографий и съездить в Японию',
    expect: (r) => r.tasks?.length >= 1 && r.tasks.every((t) => t.fieldId === 'someday' || t.fieldId === 'later'),
  },
  {
    name: 'Несколько дел в одном голосовом',
    text: 'Записаться к стоматологу, сдать отчёт по проекту и сделать растяжку',
    expect: (r) => r.tasks?.length >= 3,
  },
  {
    name: 'Пустой шум / приветствие (без галлюцинаций)',
    text: 'Привет, ты тут?',
    expect: (r) => (!r.tasks?.length) && (!r.charges?.length) && (!r.gratitude?.length) && (!r.creative?.length) && (!r.trackedHits?.length) && r.mood === null,
  },
];

function extractJson(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('JSON not found in response');
  return JSON.parse(candidate.slice(start, end + 1));
}

async function runOne(text) {
  const t0 = Date.now();
  const res = await fetch(`${NANOGPT_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${NANOGPT_API_KEY}`,
    },
    body: JSON.stringify({
      model: FAST_MODEL,
      temperature: 0.2,
      max_tokens: 700,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: text },
      ],
    }),
  });
  const ms = Date.now() - t0;
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content || '';
  const usage = data?.usage || null;
  return { parsed: extractJson(content), ms, usage };
}

const customArg = process.argv.slice(2).join(' ').trim();

async function main() {
  console.log(`Модель: ${FAST_MODEL} | Endpoint: ${NANOGPT_BASE_URL}\n`);

  if (customArg) {
    console.log(`Фраза: "${customArg}"`);
    const { parsed, ms, usage } = await runOne(customArg);
    console.log(`Время: ${ms} мс`, usage ? `| токены: in=${usage.prompt_tokens} out=${usage.completion_tokens}` : '');
    console.log(JSON.stringify(parsed, null, 2));
    return;
  }

  let pass = 0;
  for (let i = 0; i < CASES.length; i++) {
    const c = CASES[i];
    process.stdout.write(`[${i + 1}/${CASES.length}] ${c.name} ... `);
    try {
      const { parsed, ms, usage } = await runOne(c.text);
      const ok = !!c.expect(parsed);
      if (ok) pass++;
      console.log(`${ok ? 'PASS' : 'WARN'} (${ms} мс${usage ? `, ${usage.prompt_tokens}/${usage.completion_tokens} tok` : ''})`);
      console.log(`   Ответ ИИ: "${parsed.reply || ''}"`);
      if (!ok) {
        console.log('   JSON:', JSON.stringify(parsed));
      }
    } catch (e) {
      console.log(`FAIL: ${e.message}`);
    }
  }
  console.log(`\nИтого: ${pass} / ${CASES.length} прошли строго по ожиданиям.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
