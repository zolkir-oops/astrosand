// ASTROSAND · Виджет 1: «Колесо из песка (сегодня)» для iOS Scriptable
// Поддерживает Small (2×2) и Medium (4×2)
// 1. Впиши свой SERVER_URL и API_TOKEN ниже
// 2. Добавь виджет Scriptable на рабочий стол и выбери этот скрипт

const SERVER_URL = "https://YOUR_ASTROSAND_DOMAIN";
const API_TOKEN = "YOUR_API_TOKEN";

const CACHE_FILE = "astrosand-widget-cache.json";
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);

const TAU = Math.PI * 2;
const GA = Math.PI * (3 - Math.sqrt(5));
const START = -Math.PI / 2;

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

function secPos(ang, n) {
  let t = (ang - START) / TAU;
  t -= Math.floor(t);
  return t * n;
}

function sectorValue(pos, n, vals) {
  if (!n) return 0;
  const fp = pos - 0.5;
  const i0 = Math.floor(fp);
  const fr = fp - i0;
  const fr2 = fr * fr * (3 - 2 * fr);
  const a = vals[((i0 % n) + n) % n] || 0;
  const b = vals[(((i0 + 1) % n) + n) % n] || 0;
  return a * (1 - fr2) + b * fr2;
}

function drawSandDisc(spheres, totalToday, size) {
  const dc = new DrawContext();
  dc.size = new Size(size, size);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const cx = size / 2;
  const cy = size / 2;
  const R = size * 0.41;
  const n = Math.max(spheres.length, 1);
  const maxVal = Math.max(3, ...spheres.map((s) => s.today || 0));
  const vals = spheres.map((s) => {
    const v = s.today || 0;
    return v > 0 ? 0.25 + 0.75 * Math.min(1, v / maxVal) : 0.1;
  });

  // Основной песочный диск (золотой угол, как в ASTROSAND)
  const PN = 1350;
  const R0 = 0.18;
  for (let k = 0; k < PN; k++) {
    const u = (k + 0.5) / PN;
    const q = Math.sin(k * 12.9898) * 43758.5453;
    const rk = q - Math.floor(q);
    const r = Math.sqrt(R0 * R0 + (1 - R0 * R0) * u);
    const a = k * GA;
    const f = sectorValue(secPos(a, n), n, vals);
    const lit = rk < f * 0.92 + 0.02;
    const wv = Math.sin(r * 9 + a * 3) * 0.5 + Math.sin(r * 5 - a * 2) * 0.5;
    const rr = r + (lit ? (0.012 + 0.038 * f) * wv : 0.004 * wv);
    const x = cx + Math.cos(a) * rr * R;
    const y = cy + Math.sin(a) * rr * R;
    const al = Math.min(1, Math.max(0, lit ? 0.58 + 0.16 * wv + 0.1 : 0.11 + 0.05 * wv));
    const sz = lit ? 0.95 + 0.55 * f : 0.6;
    dc.setFillColor(new Color("#ffffff", al));
    dc.fillRect(new Rect(x - sz / 2, y - sz / 2, sz, sz));
  }

  // Внешняя звёздная пыль
  for (let m = 0; m < 120; m++) {
    const q1 = Math.sin(m * 78.233) * 43758.5453;
    const q2 = Math.sin(m * 39.425) * 21345.6789;
    const fa = (q1 - Math.floor(q1)) * TAU;
    const fr = 0.94 + Math.pow(q2 - Math.floor(q2), 1.7) * 0.36;
    const f2 = sectorValue(secPos(fa, n), n, vals);
    const edge = Math.max(0, 1 - (fr - 0.94) / 0.36);
    const a2 = Math.min(0.7, (0.1 + 0.35 * f2) * (0.45 + 0.55 * edge));
    const z = 0.7 + 0.5 * f2;
    const x = cx + Math.cos(fa) * fr * R;
    const y = cy + Math.sin(fa) * fr * R;
    dc.setFillColor(new Color("#ffffff", a2));
    dc.fillRect(new Rect(x - z / 2, y - z / 2, z, z));
  }

  // Риски секторов
  for (let i = 0; i < spheres.length; i++) {
    const mid = START + ((i + 0.5) / n) * TAU;
    const mx = cx + Math.cos(mid) * R * 1.08;
    const my = cy + Math.sin(mid) * R * 1.08;
    dc.setFillColor(new Color("#ffffff", spheres[i].today > 0 ? 0.95 : 0.28));
    dc.fillRect(new Rect(mx - 1.2, my - 1.2, 2.4, 2.4));
  }

  // Счётчик в центре
  dc.setTextAlignedCenter();
  dc.setFont(Font.semiboldSystemFont(size * 0.135));
  dc.setTextColor(new Color(totalToday > 0 ? "#ffffff" : "#7b8386"));
  const label = totalToday > 0 ? `+${totalToday}` : "0";
  dc.drawTextInRect(label, new Rect(cx - size * 0.24, cy - size * 0.085, size * 0.48, size * 0.18));

  return dc.getImage();
}

const { data } = await fetchData();
const widget = new ListWidget();
widget.backgroundColor = new Color("#000000");
widget.url = `${SERVER_URL}/`;
widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

if (!data) {
  widget.setPadding(14, 16, 14, 16);
  const err = widget.addText("ASTROSAND\nНет связи с сервером\nПроверь URL и API_TOKEN");
  err.font = Font.mediumSystemFont(11);
  err.textColor = new Color("#7b8386");
  err.centerAlignText();
} else {
  const isSmall = config.widgetFamily === "small";

  if (isSmall) {
    widget.setPadding(13, 14, 13, 14);
    const top = widget.addStack();
    top.layoutHorizontally();
    const t1 = top.addText("Колесо");
    t1.font = Font.mediumSystemFont(10.5);
    t1.textColor = new Color("#8a9296");
    top.addSpacer();
    const t2 = top.addText("сегодня");
    t2.font = Font.regularSystemFont(10);
    t2.textColor = new Color("#5d6568");

    widget.addSpacer();
    const mid = widget.addStack();
    mid.addSpacer();
    const img = mid.addImage(drawSandDisc(data.spheres || [], data.totalToday || 0, 108));
    img.imageSize = new Size(98, 98);
    mid.addSpacer();
    widget.addSpacer();

    const foot = widget.addStack();
    foot.addSpacer();
    const f1 = foot.addText("Привычки ");
    f1.font = Font.regularSystemFont(10);
    f1.textColor = new Color("#7b8386");
    const f2 = foot.addText(`${data.habitsDone || 0}/${data.habitsTotal || 0}`);
    f2.font = Font.semiboldSystemFont(10);
    f2.textColor = new Color("#f4f4f4");
    foot.addSpacer();
  } else {
    // Medium (4×2) — с чистыми отступами от краёв
    widget.setPadding(14, 18, 14, 18);
    const row = widget.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();

    const left = row.addStack();
    left.layoutVertically();
    left.centerAlignContent();
    const hdr = left.addText("Колесо · день");
    hdr.font = Font.mediumSystemFont(10);
    hdr.textColor = new Color("#7b8386");
    left.addSpacer(4);
    const img = left.addImage(drawSandDisc(data.spheres || [], data.totalToday || 0, 120));
    img.imageSize = new Size(108, 108);

    row.addSpacer(18);

    const right = row.addStack();
    right.layoutVertically();
    for (const sp of (data.spheres || []).slice(0, 6)) {
      const sRow = right.addStack();
      sRow.layoutHorizontally();
      sRow.centerAlignContent();
      const nm = sRow.addText(sp.name);
      nm.font = sp.today > 0 ? Font.mediumSystemFont(11) : Font.regularSystemFont(11);
      nm.textColor = new Color(sp.today > 0 ? "#f0f0f0" : "#586064");
      nm.lineLimit = 1;
      sRow.addSpacer();
      const cnt = sRow.addText(sp.today > 0 ? `+${sp.today}` : "·");
      cnt.font = Font.semiboldSystemFont(11);
      cnt.textColor = new Color(sp.today > 0 ? "#ffffff" : "#353c40");
      right.addSpacer(3);
    }

    right.addSpacer(4);
    const foot = right.addStack();
    foot.layoutHorizontally();
    const fl = foot.addText("Привычки");
    fl.font = Font.regularSystemFont(10);
    fl.textColor = new Color("#7b8386");
    foot.addSpacer();
    const fv = foot.addText(`${data.habitsDone || 0} из ${data.habitsTotal || 0}`);
    fv.font = Font.semiboldSystemFont(10);
    fv.textColor = new Color("#f4f4f4");
  }
}

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
