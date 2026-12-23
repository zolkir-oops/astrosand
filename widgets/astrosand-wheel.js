// ASTROSAND · Виджет «Колесо за сегодня» для iOS Scriptable
// Поддерживает размеры: Small (2×2) и Medium (4×2)
// 1. Вставь свой API_TOKEN ниже
// 2. Добавь виджет Scriptable на рабочий стол и выбери этот скрипт

const SERVER_URL = "https://YOUR_ASTROSAND_DOMAIN";
const API_TOKEN = "YOUR_API_TOKEN";

const CACHE_FILE = "astrosand-widget-cache.json";
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);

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

function drawWheel(spheres, totalToday, size) {
  const dc = new DrawContext();
  dc.size = new Size(size, size);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.38;
  const n = Math.max(spheres.length, 3);
  const maxVal = Math.max(3, ...spheres.map((s) => s.today || 0));

  // Концентрические кольца радара
  for (let ring = 1; ring <= 3; ring++) {
    const r = (maxR * ring) / 3;
    const rect = new Rect(cx - r, cy - r, r * 2, r * 2);
    dc.setStrokeColor(new Color("#2e3437", ring === 3 ? 0.9 : 0.45));
    dc.setLineWidth(ring === 3 ? 1.2 : 0.8);
    dc.strokeEllipse(rect);
  }

  // Лучи сфер
  const pts = [];
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const xOut = cx + Math.cos(ang) * maxR;
    const yOut = cy + Math.sin(ang) * maxR;
    const p = new Path();
    p.move(new Point(cx, cy));
    p.addLine(new Point(xOut, yOut));
    dc.addPath(p);
    dc.setStrokeColor(new Color("#2e3437", 0.55));
    dc.setLineWidth(0.8);
    dc.strokePath();

    const val = (spheres[i] && spheres[i].today) || 0;
    const frac = val > 0 ? 0.22 + 0.78 * Math.min(1, val / maxVal) : 0.14;
    pts.push({
      x: cx + Math.cos(ang) * maxR * frac,
      y: cy + Math.sin(ang) * maxR * frac,
      lx: cx + Math.cos(ang) * (maxR + size * 0.085),
      ly: cy + Math.sin(ang) * (maxR + size * 0.085),
      val,
      name: (spheres[i] && spheres[i].name) || "",
    });
  }

  // Заливка полигона активности
  if (pts.length >= 3) {
    const poly = new Path();
    poly.move(new Point(pts[0].x, pts[0].y));
    for (let i = 1; i < pts.length; i++) poly.addLine(new Point(pts[i].x, pts[i].y));
    poly.closeSubpath();
    dc.addPath(poly);
    dc.setFillColor(new Color("#ffffff", totalToday > 0 ? 0.18 : 0.06));
    dc.fillPath();

    dc.addPath(poly);
    dc.setStrokeColor(new Color("#f4f4f4", totalToday > 0 ? 0.92 : 0.35));
    dc.setLineWidth(1.6);
    dc.strokePath();
  }

  // Узлы и короткие метки (для малого виджета)
  for (const pt of pts) {
    const dotR = pt.val > 0 ? 3.2 : 1.8;
    dc.setFillColor(new Color(pt.val > 0 ? "#ffffff" : "#5d6568"));
    dc.fillEllipse(new Rect(pt.x - dotR, pt.y - dotR, dotR * 2, dotR * 2));
  }

  // Центральная точка / счётчик
  dc.setTextAlignedCenter();
  dc.setFont(Font.boldMonospacedSystemFont(size * 0.12));
  dc.setTextColor(new Color(totalToday > 0 ? "#ffffff" : "#7b8386"));
  dc.drawTextInRect(
    String(totalToday),
    new Rect(cx - size * 0.18, cy - size * 0.075, size * 0.36, size * 0.16)
  );

  return dc.getImage();
}

const { data, offline } = await fetchData();
const widget = new ListWidget();
widget.backgroundColor = new Color("#000000");
widget.url = `${SERVER_URL}/`;
widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

if (!data) {
  const err = widget.addText("ASTROSAND\nНет связи с сервером\nПроверь API_TOKEN");
  err.font = Font.mediumMonospacedSystemFont(11);
  err.textColor = new Color("#7b8386");
  err.centerAlignText();
} else {
  const isSmall = config.widgetFamily === "small";
  widget.setPadding(12, 14, 12, 14);

  if (isSmall) {
    const top = widget.addStack();
    top.layoutHorizontally();
    const title = top.addText("КОЛЕСО · ДЕНЬ");
    title.font = Font.boldMonospacedSystemFont(9);
    title.textColor = new Color("#7b8386");
    top.addSpacer();
    if (offline) {
      const dot = top.addText("○");
      dot.font = Font.systemFont(9);
      dot.textColor = new Color("#5d6568");
    }

    widget.addSpacer(2);
    const imgStack = widget.addStack();
    imgStack.addSpacer();
    const img = imgStack.addImage(drawWheel(data.spheres, data.totalToday, 128));
    img.imageSize = new Size(106, 106);
    imgStack.addSpacer();

    widget.addSpacer(2);
    const foot = widget.addText(
      `◆ ${data.totalToday} · привычки ${data.habitsDone}/${data.habitsTotal}`
    );
    foot.font = Font.mediumMonospacedSystemFont(9);
    foot.textColor = new Color("#b5b5b5");
    foot.centerAlignText();
  } else {
    // Medium (4×2) / Large
    const row = widget.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();

    // Левая колонка — колесо
    const left = row.addStack();
    left.layoutVertically();
    const hdr = left.addText("ASTROSAND · СЕГОДНЯ");
    hdr.font = Font.boldMonospacedSystemFont(9);
    hdr.textColor = new Color("#7b8386");
    left.addSpacer(4);
    const img = left.addImage(drawWheel(data.spheres, data.totalToday, 140));
    img.imageSize = new Size(116, 116);

    row.addSpacer(14);

    // Правая колонка — список сфер + привычки
    const right = row.addStack();
    right.layoutVertically();
    for (const sp of data.spheres.slice(0, 6)) {
      const sRow = right.addStack();
      sRow.layoutHorizontally();
      sRow.centerAlignContent();
      const dot = sRow.addText(sp.today > 0 ? "◆ " : "◇ ");
      dot.font = Font.systemFont(9);
      dot.textColor = new Color(sp.today > 0 ? "#ffffff" : "#444b4f");

      const nm = sRow.addText(sp.name);
      nm.font = Font.systemFont(11);
      nm.textColor = new Color(sp.today > 0 ? "#f4f4f4" : "#7b8386");
      nm.lineLimit = 1;

      sRow.addSpacer();
      const cnt = sRow.addText(String(sp.today));
      cnt.font = Font.boldMonospacedSystemFont(11);
      cnt.textColor = new Color(sp.today > 0 ? "#ffffff" : "#444b4f");
      right.addSpacer(3);
    }

    right.addSpacer(4);
    const foot = right.addText(`Привычки ${data.habitsDone}/${data.habitsTotal}`);
    foot.font = Font.mediumMonospacedSystemFont(9.5);
    foot.textColor = new Color("#b5b5b5");
  }
}

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
