// ASTROSAND · Виджет «Лунный календарь на месяц» для iOS Scriptable
// Поддерживает размеры: Small (2×2) и Medium (4×2)
// 1. Вставь свой API_TOKEN ниже
// 2. Добавь виджет Scriptable на рабочий стол и выбери этот скрипт

const SERVER_URL = "https://YOUR_ASTROSAND_DOMAIN";
const API_TOKEN = "YOUR_API_TOKEN";

const CACHE_FILE = "astrosand-widget-cache.json";
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);

const MOOD_LABELS = ["Тяжело", "Непросто", "Хорошо", "Отлично"];

async function fetchData() {
  try {
    const req = new Request(`${SERVER_URL}/api/widget`);
    req.headers = { "X-Api-Token": API_TOKEN };
    req.timeoutInterval = 8;
    const data = await req.loadJSON();
    if (data && data.ok) {
      fm.writeString(cachePath, JSON.stringify(data));
      return { data, offline: false };
    }
  } catch (e) {}
  if (fm.fileExists(cachePath)) {
    try {
      return { data: JSON.parse(fm.readString(cachePath)), offline: true };
    } catch (e) {}
  }
  return { data: null, offline: true };
}

function drawMoonGlyph(dc, cx, cy, r, level, isToday) {
  const rect = new Rect(cx - r, cy - r, r * 2, r * 2);

  if (level === null || level === undefined) {
    // День ещё без отметки — тонкое кольцо
    dc.setStrokeColor(new Color("#262c2f"));
    dc.setLineWidth(1);
    dc.strokeEllipse(rect);
  } else if (level === 0) {
    // Новолуние (тяжело)
    dc.setFillColor(new Color("#262626"));
    dc.fillEllipse(rect);
    dc.setStrokeColor(new Color("#4d5357"));
    dc.setLineWidth(1);
    dc.strokeEllipse(rect);
  } else if (level === 1) {
    // Серп (непросто)
    dc.setFillColor(new Color("#6a6a6a"));
    dc.fillEllipse(rect);
    dc.setFillColor(new Color("#000000"));
    dc.fillEllipse(new Rect(cx - r * 0.45, cy - r * 0.95, r * 1.65, r * 1.9));
    dc.setStrokeColor(new Color("#6a6a6a", 0.65));
    dc.setLineWidth(0.8);
    dc.strokeEllipse(rect);
  } else if (level === 2) {
    // Растущая луна (хорошо)
    dc.setFillColor(new Color("#b5b5b5"));
    dc.fillEllipse(rect);
    dc.setFillColor(new Color("#141719"));
    dc.fillEllipse(new Rect(cx - r * 1.15, cy - r * 0.92, r * 1.25, r * 1.84));
  } else {
    // Полнолуние (отлично)
    dc.setFillColor(new Color("#ffffff", 0.16));
    dc.fillEllipse(new Rect(cx - r * 1.28, cy - r * 1.28, r * 2.56, r * 2.56));
    dc.setFillColor(new Color("#ffffff"));
    dc.fillEllipse(rect);
  }

  if (isToday) {
    const tr = r + 2.5;
    dc.setStrokeColor(new Color("#ffffff", 0.9));
    dc.setLineWidth(1.2);
    dc.strokeEllipse(new Rect(cx - tr, cy - tr, tr * 2, tr * 2));
  }
}

function drawMoonCalendar(data, width, height) {
  const dc = new DrawContext();
  dc.size = new Size(width, height);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const days = ["П", "В", "С", "Ч", "П", "С", "В"];
  const cols = 7;
  const rows = Math.ceil((data.firstWeekday + data.daysInMonth) / 7);
  const headerH = 14;
  const cellW = width / cols;
  const cellH = (height - headerH) / rows;
  const moonR = Math.min(cellW, cellH) * 0.34;

  // Дни недели
  dc.setTextAlignedCenter();
  dc.setFont(Font.boldMonospacedSystemFont(8));
  dc.setTextColor(new Color("#5d6568"));
  for (let c = 0; c < 7; c++) {
    dc.drawTextInRect(days[c], new Rect(c * cellW, 0, cellW, headerH));
  }

  // Луны по дням месяца
  for (let day = 1; day <= data.daysInMonth; day++) {
    const idx = data.firstWeekday + day - 1;
    const col = idx % 7;
    const row = Math.floor(idx / 7);
    const cx = col * cellW + cellW / 2;
    const cy = headerH + row * cellH + cellH / 2;
    const raw = data.moods ? data.moods[String(day)] : undefined;
    const level = raw !== undefined ? Number(raw) : null;
    drawMoonGlyph(dc, cx, cy, moonR, level, day === data.todayDay);
  }

  return dc.getImage();
}

const { data, offline } = await fetchData();
const widget = new ListWidget();
widget.backgroundColor = new Color("#000000");
widget.url = `${SERVER_URL}/`;
widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

if (!data) {
  const err = widget.addText("ASTROSAND\nНет связи с сервером\nПроверь API_TOKEN");
  err.font = Font.mediumMonospacedSystemFont(11);
  err.textColor = new Color("#7b8386");
  err.centerAlignText();
} else {
  const isSmall = config.widgetFamily === "small";
  widget.setPadding(11, 13, 11, 13);

  if (isSmall) {
    const top = widget.addStack();
    top.layoutHorizontally();
    const title = top.addText(data.monthLabel);
    title.font = Font.boldMonospacedSystemFont(9);
    title.textColor = new Color("#b5b5b5");
    top.addSpacer();
    if (offline) {
      const dot = top.addText("○");
      dot.font = Font.systemFont(9);
      dot.textColor = new Color("#5d6568");
    }

    widget.addSpacer(4);
    const img = widget.addImage(drawMoonCalendar(data, 140, 112));
    img.imageSize = new Size(134, 108);
  } else {
    // Medium (4×2)
    const row = widget.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();

    // Левая часть — календарь лун
    const left = row.addStack();
    left.layoutVertically();
    const title = left.addText(data.monthLabel);
    title.font = Font.boldMonospacedSystemFont(9.5);
    title.textColor = new Color("#b5b5b5");
    left.addSpacer(4);
    const img = left.addImage(drawMoonCalendar(data, 184, 116));
    img.imageSize = new Size(176, 112);

    row.addSpacer(14);

    // Правая часть — сводка фаз за месяц
    const right = row.addStack();
    right.layoutVertically();

    const sub = right.addText("ЛУННЫЙ РИТМ");
    sub.font = Font.boldMonospacedSystemFont(9);
    sub.textColor = new Color("#7b8386");
    right.addSpacer(6);

    const counts = data.moodCounts || [0, 0, 0, 0];
    const items = [
      { sym: "●", color: "#ffffff", label: "Отлично", n: counts[3] },
      { sym: "◕", color: "#b5b5b5", label: "Хорошо", n: counts[2] },
      { sym: "◔", color: "#6a6a6a", label: "Непросто", n: counts[1] },
      { sym: "○", color: "#4d5357", label: "Тяжело", n: counts[0] },
    ];
    for (const it of items) {
      const r = right.addStack();
      r.layoutHorizontally();
      r.centerAlignContent();
      const s = r.addText(`${it.sym} `);
      s.font = Font.systemFont(11);
      s.textColor = new Color(it.color);
      const l = r.addText(it.label);
      l.font = Font.systemFont(10.5);
      l.textColor = new Color("#b5b5b5");
      r.addSpacer();
      const c = r.addText(String(it.n));
      c.font = Font.boldMonospacedSystemFont(10.5);
      c.textColor = new Color(it.n > 0 ? "#ffffff" : "#444b4f");
      right.addSpacer(3);
    }

    right.addSpacer(6);
    const todayStr =
      data.todayMood !== null && data.todayMood !== undefined
        ? `Сегодня: ${MOOD_LABELS[data.todayMood]}`
        : "Сегодня: не отмечено";
    const foot = right.addText(todayStr);
    foot.font = Font.mediumMonospacedSystemFont(9);
    foot.textColor = new Color("#7b8386");
  }
}

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
