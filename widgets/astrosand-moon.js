// ASTROSAND · Виджет 2: «Лунный календарь на месяц» для iOS Scriptable
// Поддерживает Small (2×2) и Medium (4×2)
// 1. Впиши свой SERVER_URL и API_TOKEN ниже
// 2. Добавь виджет Scriptable на рабочий стол и выбери этот скрипт

const SERVER_URL = "https://YOUR_ASTROSAND_DOMAIN";
const API_TOKEN = "YOUR_API_TOKEN";

const CACHE_FILE = "astrosand-widget-cache.json";
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);

const MOOD_LABELS = ["тяжело", "непросто", "хорошо", "отлично"];
const MONTHS_TITLE = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
];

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
    dc.setFillColor(new Color("#262c2f"));
    dc.fillEllipse(new Rect(cx - 1.3, cy - 1.3, 2.6, 2.6));
  } else if (level === 0) {
    dc.setFillColor(new Color("#16191b"));
    dc.fillEllipse(rect);
    dc.setStrokeColor(new Color("#3f464a"));
    dc.setLineWidth(0.9);
    dc.strokeEllipse(rect);
  } else if (level === 1) {
    dc.setFillColor(new Color("#8a9296"));
    dc.fillEllipse(rect);
    dc.setFillColor(new Color("#060708"));
    dc.fillEllipse(new Rect(cx - r * 1.25, cy - r * 0.95, r * 1.75, r * 1.9));
    dc.setStrokeColor(new Color("#6a6a6a", 0.4));
    dc.setLineWidth(0.6);
    dc.strokeEllipse(rect);
  } else if (level === 2) {
    dc.setFillColor(new Color("#ffffff", 0.1));
    dc.fillEllipse(new Rect(cx - r * 1.3, cy - r * 1.3, r * 2.6, r * 2.6));
    dc.setFillColor(new Color("#d0d4d6"));
    dc.fillEllipse(rect);
    dc.setFillColor(new Color("#14181a"));
    dc.fillEllipse(new Rect(cx - r * 1.45, cy - r * 0.9, r * 1.4, r * 1.8));
  } else {
    dc.setFillColor(new Color("#ffffff", 0.18));
    dc.fillEllipse(new Rect(cx - r * 1.5, cy - r * 1.5, r * 3, r * 3));
    dc.setFillColor(new Color("#ffffff"));
    dc.fillEllipse(rect);
  }

  if (isToday) {
    const tr = r + 2.6;
    dc.setStrokeColor(new Color("#ffffff", 0.85));
    dc.setLineWidth(1);
    dc.strokeEllipse(new Rect(cx - tr, cy - tr, tr * 2, tr * 2));
  }
}

function drawLunarCanvas(data, width, height, compact) {
  const dc = new DrawContext();
  dc.size = new Size(width, height);
  dc.opaque = false;
  dc.respectScreenScale = true;

  // Звёздная пыль на фоне
  for (let i = 0; i < 36; i++) {
    const sx = (((Math.sin(i * 127.1) * 43758.5453) % 1) + 1) % 1 * width;
    const sy = (((Math.sin(i * 311.7) * 43758.5453) % 1) + 1) % 1 * height;
    const al = 0.08 + ((((Math.sin(i * 74.7) * 43758.5453) % 1) + 1) % 1) * 0.2;
    dc.setFillColor(new Color("#ffffff", al));
    dc.fillRect(new Rect(sx, sy, 1, 1));
  }

  const days = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
  const cols = 7;
  const rows = Math.ceil((data.firstWeekday + data.daysInMonth) / 7);
  const headerH = 14;
  const waveH = compact ? 0 : 24;
  const gridH = height - headerH - waveH;
  const cellW = width / cols;
  const cellH = gridH / rows;
  const moonR = Math.min(cellW, cellH) * 0.32;

  dc.setTextAlignedCenter();
  dc.setFont(Font.mediumSystemFont(compact ? 8 : 9));
  dc.setTextColor(new Color("#5d6568"));
  for (let c = 0; c < 7; c++) {
    dc.drawTextInRect(days[c], new Rect(c * cellW, 0, cellW, headerH));
  }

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

  // Волна самочувствия внизу (для Medium)
  if (!compact) {
    const yTop = height - waveH + 6;
    const yBot = height - 4;
    const pts = [];
    for (let d = 1; d <= data.daysInMonth; d++) {
      const raw = data.moods ? data.moods[String(d)] : undefined;
      if (raw === undefined) continue;
      pts.push(
        new Point(
          4 + ((d - 1) / Math.max(1, data.daysInMonth - 1)) * (width - 8),
          yBot - (Number(raw) / 3) * (yBot - yTop)
        )
      );
    }

    const guide = new Path();
    guide.move(new Point(0, (yTop + yBot) / 2));
    guide.addLine(new Point(width, (yTop + yBot) / 2));
    dc.addPath(guide);
    dc.setStrokeColor(new Color("#2e3437", 0.5));
    dc.setLineWidth(0.7);
    dc.strokePath();

    if (pts.length > 1) {
      const wave = new Path();
      wave.move(pts[0]);
      for (let i = 1; i < pts.length; i++) {
        const mx = (pts[i - 1].x + pts[i].x) / 2;
        wave.addCurve(pts[i], new Point(mx, pts[i - 1].y), new Point(mx, pts[i].y));
      }
      dc.addPath(wave);
      dc.setStrokeColor(new Color("#ffffff", 0.78));
      dc.setLineWidth(1.2);
      dc.strokePath();

      const last = pts[pts.length - 1];
      dc.setFillColor(new Color("#ffffff", 0.2));
      dc.fillEllipse(new Rect(last.x - 4.5, last.y - 4.5, 9, 9));
      dc.setFillColor(new Color("#ffffff"));
      dc.fillEllipse(new Rect(last.x - 2.2, last.y - 2.2, 4.4, 4.4));
    }
  }

  return dc.getImage();
}

const { data } = await fetchData();
const widget = new ListWidget();
widget.backgroundColor = new Color("#000000");
widget.url = `${SERVER_URL}/`;
widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

if (!data) {
  widget.setPadding(14, 16, 14, 16);
  const err = widget.addText("ASTROSAND\nНет связи с сервером\nПроверь URL и API_TOKEN");
  err.font = Font.mediumSystemFont(11);
  err.textColor = new Color("#7b8386");
  err.centerAlignText();
} else {
  const isSmall = config.widgetFamily === "small";
  const parts = String(data.month || "").split("-");
  const mIdx = Math.max(0, Math.min(11, Number(parts[1] || 1) - 1));
  const yearStr = parts[0] || "";
  const mTitle = MONTHS_TITLE[mIdx] || data.monthLabel || "";

  if (isSmall) {
    widget.setPadding(13, 14, 13, 14);
    const top = widget.addStack();
    top.layoutHorizontally();
    const t1 = top.addText(mTitle);
    t1.font = Font.semiboldSystemFont(11);
    t1.textColor = new Color("#f4f4f4");
    top.addSpacer();
    const t2 = top.addText(yearStr);
    t2.font = Font.regularSystemFont(10.5);
    t2.textColor = new Color("#5d6568");

    widget.addSpacer(5);
    const img = widget.addImage(drawLunarCanvas(data, 136, 114, true));
    img.imageSize = new Size(130, 108);
  } else {
    widget.setPadding(14, 18, 13, 18);
    const top = widget.addStack();
    top.layoutHorizontally();
    top.centerAlignContent();
    const t1 = top.addText(`${mTitle} `);
    t1.font = Font.semiboldSystemFont(12);
    t1.textColor = new Color("#f4f4f4");
    const t2 = top.addText(yearStr);
    t2.font = Font.regularSystemFont(11.5);
    t2.textColor = new Color("#5d6568");
    top.addSpacer();

    const moodTxt =
      data.todayMood !== null && data.todayMood !== undefined
        ? MOOD_LABELS[data.todayMood] || ""
        : "не отмечено";
    const s1 = top.addText("Сегодня: ");
    s1.font = Font.regularSystemFont(10.5);
    s1.textColor = new Color("#7b8386");
    const s2 = top.addText(moodTxt);
    s2.font = Font.mediumSystemFont(10.5);
    s2.textColor = new Color(data.todayMood !== null ? "#ffffff" : "#5d6568");

    widget.addSpacer(6);
    const img = widget.addImage(drawLunarCanvas(data, 300, 114, false));
    img.imageSize = new Size(292, 110);
  }
}

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
