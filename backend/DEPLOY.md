# Деплой ASTROSAND + Telegram-бот + кнопка на экране блокировки iPhone

Бэкенд работает на **Node.js 20+ без внешних npm-зависимостей** (`backend/server.mjs`):
- раздаёт `index.html`, `brainstorm-app/` и `assets/`;
- хранит состояние в `DATA_DIR/state.json`;
- принимает мысли через `POST /api/capture` и раскладывает их по сферам через **NanoGPT**;
- собирает вариативный выпуск «Итога месяца» через `POST /api/summary`;
- работает как **Telegram-бот** и открывает трекер как **Mini App**.

---

## 1. Аватарка бота

Готовый файл уже лежит в `assets/bot-avatar.png` (`1024×1024`, чёрный фон, белый пунктирный круг).
В `@BotFather`: `/setuserpic` → выбери своего бота → отправь `assets/bot-avatar.png`.

---

## 2. Деплой (Railway / Render / VPS)

### Вариант A — Свой VPS (Docker Compose — 3 команды)
1. Скопируй проект на сервер (через `git clone` или `scp`/`rsync`) и положи заполненный файл `backend/secrets/.env`.
2. Если на сервере есть HTTPS-домен (через Nginx / Caddy reverse proxy на порт `8123`), укажи его в `PUBLIC_URL=https://твой-домен` (тогда включатся webhook и кнопка Mini App). Если домена пока нет — оставь `PUBLIC_URL=` пустым, и бот заработает через **long polling** сразу!
3. Запусти:
```bash
cd backend
docker compose up -d --build
docker compose logs -f
```
Проверка: `curl http://localhost:8123/health` → `{"ok":true,"ai":true,"bot":true}`.

### Вариант B — Свой VPS без Docker (чистый Node.js 20+)
```bash
node backend/server.mjs
```
*(Для автозапуска в фоне: `pm2 start backend/server.mjs --name astrosand`.)*

### Вариант C — Railway (если без своего VPS)
1. Залей репозиторий на GitHub (убедись, что `.env` и `data/` **не** в git).
2. Создай проект в Railway → выбери `Dockerfile`: **`backend/Dockerfile`**.
3. Подключи **Volume** и примонтируй в **`/data`**.
4. Добавь переменные окружения из `backend/.env.example`:
   - `DATA_DIR=/data`
   - `API_TOKEN=...` (длинная случайная строка)
   - `NANOGPT_API_KEY=...`
   - `TELEGRAM_BOT_TOKEN=...`
   - `ALLOWED_TG_USER_IDS=...` (твой Telegram ID из `@userinfobot`)
   - `WEBHOOK_SECRET=...` (случайная строка)
   - `PUBLIC_URL=https://твой-домен.up.railway.app`
5. После старта проверь `https://твой-домен/health` → должно вернуть `{"ok":true,"ai":true,"bot":true}`.
6. Напиши боту `/start` — появится кнопка **«Открыть ASTROSAND»** (Mini App).

### Локальная проверка до деплоя
```powershell
cd backend
$env:NANOGPT_API_KEY="..."; $env:TELEGRAM_BOT_TOKEN="..."; $env:API_TOKEN="dev"
node server.mjs
```
Если `PUBLIC_URL` не задан, бот автоматически работает в режиме **long polling**.

---

## 3. Кнопка на экране блокировки iPhone (Команды / Shortcuts)

1. Открой приложение **«Команды»** → **`+` (Новая команда)**, назови «Мысль в трекер».
2. Добавь 3 действия:
   - **Диктовать текст** (язык: Русский, остановка: После паузы)
   - **Получить содержимое URL**:
     - URL: `https://твой-домен/api/capture`
     - Метод: `POST`
     - Заголовки:
       - `Content-Type`: `application/json`
       - `Authorization`: `Bearer <твой API_TOKEN>`
     - Тело запроса (`JSON`): ключ `text` → переменная **Диктованный текст**
   - **Получить значение словаря**: ключ `reply` из результата запроса → **Показать уведомление**.
3. Повесь команду на **экран блокировки** (iOS 18+): зажми экран блокировки → *Настроить* → замени кнопку фонарика/камеры (или добавь виджет) на **Команда → «Мысль в трекер»**. (На iPhone 15 Pro / 16 можно также на Action Button.)

Нажимаешь кнопку → говоришь *«сегодня классная прогулка, не забыть купить лампу и позвонить маме»* → ИИ сам раскладывает в **Задачи**, **Заряжает**, **Благодарности** и **Самочувствие** и показывает тихое уведомление с ответом.
