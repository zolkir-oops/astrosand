// ASTROSAND · Виджет 3: «Задачи на сегодня» для iOS Scriptable
// Поддерживает Small (2×2) и Medium (4×2)
// 1. Впиши свой SERVER_URL и API_TOKEN ниже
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

function drawProgressBar(width, pct) {
  const dc = new DrawContext();
  dc.size = new Size(width, 2.5);
  dc.opaque = false;
  dc.respectScreenScale = true;
  dc.setFillColor(new Color("#1a1f22"));
  dc.fillRect(new Rect(0, 0, width, 2.5));
  if (pct > 0) {
    dc.setFillColor(new Color("#ffffff"));
    dc.fillRect(new Rect(0, 0, Math.max(4, width * pct), 2.5));
  }
  return dc.getImage();
}

function pluralTasks(n) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} дело`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} дела`;
  return `${n} дел`;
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
  const allTasks = Array.isArray(data.tasksToday) ? data.tasksToday : [];
  // Сначала невыполненные, потом выполненные
  const sorted = [
    ...allTasks.filter((t) => !t.done),
    ...allTasks.filter((t) => t.done),
  ];
  const doneCnt = allTasks.filter((t) => t.done).length;
  const leftCnt = allTasks.length - doneCnt;
  const pct = allTasks.length > 0 ? doneCnt / allTasks.length : 0;

  if (isSmall) {
    widget.setPadding(13, 14, 13, 14);
    const top = widget.addStack();
    top.layoutHorizontally();
    const t1 = top.addText("Сегодня");
    t1.font = Font.semiboldSystemFont(11.5);
    t1.textColor = new Color("#f4f4f4");
    top.addSpacer();
    const t2 = top.addText(`${doneCnt}/${allTasks.length}`);
    t2.font = Font.mediumSystemFont(10.5);
    t2.textColor = new Color("#7b8386");

    widget.addSpacer(6);
    const bar = widget.addImage(drawProgressBar(130, pct));
    bar.imageSize = new Size(130, 2.5);
    widget.addSpacer(9);

    if (!sorted.length) {
      const empty = widget.addText("На сегодня дел нет");
      empty.font = Font.regularSystemFont(11);
      empty.textColor = new Color("#5d6568");
    } else {
      for (const task of sorted.slice(0, 4)) {
        const r = widget.addStack();
        r.layoutHorizontally();
        r.centerAlignContent();
        const box = r.addText(task.done ? "■ " : "□ ");
        box.font = Font.systemFont(10.5);
        box.textColor = new Color(task.done ? "#3a4044" : "#8a9296");
        const txt = r.addText(task.text);
        txt.font = Font.regularSystemFont(11);
        txt.textColor = new Color(task.done ? "#4e565a" : "#ececec");
        txt.lineLimit = 1;
        widget.addSpacer(5);
      }
    }

    widget.addSpacer();
    const foot = widget.addText(leftCnt > 0 ? `Осталось ${pluralTasks(leftCnt)}` : "Всё выполнено ✓");
    foot.font = Font.regularSystemFont(9.5);
    foot.textColor = new Color("#5d6568");
  } else {
    // Medium (4×2)
    widget.setPadding(14, 18, 13, 18);
    const top = widget.addStack();
    top.layoutHorizontally();
    top.centerAlignContent();
    const t1 = top.addText("Задачи · сегодня");
    t1.font = Font.semiboldSystemFont(12);
    t1.textColor = new Color("#f4f4f4");
    top.addSpacer();
    const t2 = top.addText(`выполнено ${doneCnt} из ${allTasks.length}`);
    t2.font = Font.regularSystemFont(10.5);
    t2.textColor = new Color("#8a9296");

    widget.addSpacer(6);
    const bar = widget.addImage(drawProgressBar(296, pct));
    bar.imageSize = new Size(296, 2.5);
    widget.addSpacer(8);

    if (!sorted.length) {
      const empty = widget.addText("На сегодня пока пусто — надиктуй дела через команду");
      empty.font = Font.regularSystemFont(11);
      empty.textColor = new Color("#5d6568");
    } else {
      for (const task of sorted.slice(0, 4)) {
        const r = widget.addStack();
        r.layoutHorizontally();
        r.centerAlignContent();
        const box = r.addText(task.done ? "■  " : "□  ");
        box.font = Font.systemFont(11);
        box.textColor = new Color(task.done ? "#3a4044" : "#8a9296");
        const txt = r.addText(task.text);
        txt.font = Font.regularSystemFont(11.5);
        txt.textColor = new Color(task.done ? "#4e565a" : "#f2f2f2");
        txt.lineLimit = 1;
        r.addSpacer(8);
        if (task.sphere) {
          const sp = r.addText(task.sphere);
          sp.font = Font.regularSystemFont(9.5);
          sp.textColor = new Color("#5d6568");
          sp.lineLimit = 1;
        }
        widget.addSpacer(5);
      }
    }

    widget.addSpacer();
    const foot = widget.addStack();
    foot.layoutHorizontally();
    const f1 = foot.addText(leftCnt > 0 ? `Осталось ${pluralTasks(leftCnt)}` : "Всё выполнено ✓");
    f1.font = Font.regularSystemFont(10);
    f1.textColor = new Color("#5d6568");
    foot.addSpacer();
    const f2 = foot.addText(`Привычки ${data.habitsDone || 0}/${data.habitsTotal || 0}`);
    f2.font = Font.regularSystemFont(10);
    f2.textColor = new Color("#5d6568");
  }
}

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
