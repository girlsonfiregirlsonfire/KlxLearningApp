// KLX Learning Hub — hackathon deck (plain-language version, with speech notes and animation groups).
// Shapes created while ANIM is set get the name prefix "A<n>_"; animate.py turns each group into one
// fade-in step (auto-play, in order). Shapes without a prefix (titles, footer) are visible at once.
const pptxgen = require("pptxgenjs");
const React = require("react");
const ReactDOMServer = require("react-dom/server");
const sharp = require("sharp");
const L = require("react-icons/lu");
const { applyTheme } = require("/home/azureuser/.claude/skills/synced/752e64aa-3462-42b4-b4ee-2d199f8e4d1b_e3935d1f-2cb7-4985-9137-9ba95b82d06b/pptx/scripts/apply_theme.js");
const SPEECH = require("./speech.js");

const OUT = process.argv[2] || "deck.pptx";
const LOGO = "/home/azureuser/klx_learning_hub/img/klx_logo.jpeg";

const HEX = {
  navy: "0B3247", deep: "124E6B", blue: "3BB4E5", blue2: "1D97CF", ice: "EEF8FD",
  green: "1F9D6B", amber: "E8A33D", red: "D9484D", gray: "6D6E71", line: "D7EFFA", white: "FFFFFF",
};
const THEME = {
  name: "KLx Hackathon", headFontFace: "Calibri", bodyFontFace: "Calibri",
  colors: {
    dk1: HEX.navy, lt1: HEX.white, dk2: HEX.deep, lt2: HEX.ice,
    accent1: HEX.blue, accent2: HEX.blue2, accent3: HEX.green, accent4: HEX.amber,
    accent5: HEX.red, accent6: HEX.gray, hlink: HEX.blue2, folHlink: HEX.deep,
  },
};

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE";
pres.title = "KLX Learning Hub — Hackathon 2026";
pres.author = "Hackathon Team";
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
const C = pres.SchemeColor;
const W = 13.333, M = 0.6;
const LIGHT = "CADCEB";

let ANIM = null; // current animation group number, or null = static
const anim = (n) => { ANIM = n; };
function wrap(s) {
  for (const m of ["addText", "addShape", "addImage", "addChart", "addTable"]) {
    const orig = s[m].bind(s);
    s[m] = (...args) => {
      if (ANIM !== null) {
        const o = args[args.length - 1] || {};
        o.objectName = `A${ANIM}_` + (o.objectName || m.slice(3));
        args[args.length - 1] = o;
      }
      return orig(...args);
    };
  }
  return s;
}

async function icon(Comp, color = "#FFFFFF") {
  const svg = ReactDOMServer.renderToStaticMarkup(React.createElement(Comp, { color, size: 256 }));
  const buf = await sharp(Buffer.from(svg)).resize(256, 256).png().toBuffer();
  return "image/png;base64," + buf.toString("base64");
}

pres.defineSlideMaster({
  title: "KLX_COVER",
  background: { color: C.text1 },
  objects: [
    { roundRect: { x: M, y: 0.55, w: 2.6, h: 0.78, fill: { color: C.background1 }, rectRadius: 0.12, line: { type: "none" } } },
    { image: { path: LOGO, x: M + 0.15, y: 0.6, w: 2.3, h: 0.575 } },
  ],
  slideNumber: { x: W - M - 0.6, y: 7.0, w: 0.6, h: 0.3, fontSize: 10, color: LIGHT, align: "right" },
});
pres.defineSlideMaster({
  title: "KLX_CONTENT",
  background: { color: C.background1 },
  objects: [
    { image: { path: LOGO, x: W - M - 1.2, y: 7.0, w: 1.2, h: 0.3 } },
    { text: { text: "KLX Learning Hub · Hackathon 2026", options: { x: M, y: 7.0, w: 5, h: 0.3, fontSize: 10, color: C.accent6, margin: 0 } } },
  ],
  slideNumber: { x: 6.4, y: 7.0, w: 0.6, h: 0.3, fontSize: 10, color: C.accent6, align: "center" },
});

let SLIDE_NO = 0;
function finish(s) { SLIDE_NO += 1; s.addNotes(SPEECH[SLIDE_NO - 1].notes); ANIM = null; }
function contentSlide(section, kicker, title) {
  ANIM = null;
  const s = wrap(pres.addSlide({ masterName: "KLX_CONTENT", sectionTitle: section }));
  s.addText(kicker.toUpperCase(), { x: M, y: 0.4, w: 10, h: 0.3, fontSize: 12, bold: true, color: C.accent2, charSpacing: 2, margin: 0, isTextBox: true, objectName: "Kicker" });
  s.addText(title, { x: M, y: 0.72, w: W - 2 * M, h: 0.75, fontSize: 34, bold: true, color: C.text1, margin: 0, valign: "top", isTextBox: true, objectName: "Title" });
  return s;
}
function card(s, x, y, w, h, opts = {}) {
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, {
    x, y, w, h, rectRadius: 0.1, fill: { color: opts.fill || C.background2 },
    line: opts.line ? { color: opts.line, width: 1 } : { type: "none" },
    shadow: opts.shadow ? { type: "outer", color: "0B3247", opacity: 0.12, blur: 8, offset: 2, angle: 90 } : undefined,
    objectName: opts.name || "Card",
  });
}
function bubble(s, img, x, y, d, fill) {
  s.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color: fill || C.accent1 }, line: { type: "none" }, objectName: "Icon circle" });
  const p = d * 0.25;
  s.addImage({ data: img, x: x + p, y: y + p, w: d - 2 * p, h: d - 2 * p, altText: "icon" });
}
function txt(s, text, o) {
  s.addText(text, Object.assign({ isTextBox: true, margin: 0, valign: "top", color: C.text1, fontSize: 14 }, o));
}
function bullets(s, items, o, bulletOpt = true) {
  s.addText(items.map((t, i) => ({ text: t, options: { bullet: bulletOpt, breakLine: i < items.length - 1 } })),
    Object.assign({ isTextBox: true, margin: 0, valign: "top", color: C.text1, fontSize: 14, paraSpaceAfter: 8 }, o));
}
function banner(s, y, h, label, text) {
  card(s, M, y, W - 2 * M, h, { fill: C.background2, name: "Banner" });
  txt(s, [{ text: label + " ", options: { bold: true, color: C.accent2 } }, { text }], { x: M + 0.3, y, w: W - 2 * M - 0.6, h, fontSize: 15, valign: "middle" });
}

(async () => {
  const I = {};
  for (const n of ["LuDatabase", "LuFileSpreadsheet", "LuShieldAlert", "LuBot", "LuGauge", "LuLayers", "LuWorkflow", "LuUsers",
    "LuHistory", "LuGraduationCap", "LuServer", "LuMonitor", "LuBrainCircuit", "LuCheckCheck", "LuRocket", "LuFilter",
    "LuShieldCheck", "LuSearchCheck", "LuFlaskConical", "LuTrophy", "LuFolderInput", "LuWand", "LuUpload", "LuBadgeCheck",
    "LuLock", "LuCode", "LuPalette", "LuZap", "LuTable", "LuTestTube", "LuSave", "LuCpu", "LuCircleHelp", "LuLightbulb",
    "LuWrench", "LuFlag", "LuUserCheck", "LuEraser", "LuPackage", "LuCloudSun", "LuCompass", "LuGavel", "LuNetwork",
    "LuFileUp", "LuListFilter", "LuMic", "LuLanguages"]) {
    if (!L[n]) throw new Error("missing icon " + n);
    I[n] = await icon(L[n]);
  }
  const ARROW = await icon(L.LuArrowRight, "#3BB4E5");
  let s;

  // ===== 1. Cover =====
  pres.addSection({ title: "Opening" });
  s = wrap(pres.addSlide({ masterName: "KLX_COVER", sectionTitle: "Opening" }));
  txt(s, "KLX HACKATHON 2026", { x: M, y: 2.2, w: 8, h: 0.4, fontSize: 16, bold: true, color: C.accent1, charSpacing: 3 });
  txt(s, "KLX Learning Hub", { x: M, y: 2.65, w: 9, h: 1.2, fontSize: 60, bold: true, color: C.background1 });
  txt(s, "Every training, every deadline, every person, in one place, with an assistant that speaks your language", { x: M, y: 3.95, w: 7.6, h: 1.0, fontSize: 22, color: LIGHT });
  txt(s, [{ text: "Prepared by: ", options: { color: LIGHT } }, { text: "Mouna TABARKI and Amina CHABCHOUB", options: { bold: true, color: C.background1 } }],
    { x: M, y: 5.35, w: 8, h: 0.45, fontSize: 18 });
  txt(s, "A working product · 17 of 17 official tests passed", { x: M, y: 6.4, w: 9, h: 0.4, fontSize: 14, color: C.accent1 });
  const hx = 10.2, hy = 3.6;
  anim(1);
  s.addShape(pres.shapes.OVAL, { x: hx - 1.05, y: hy - 1.05, w: 2.1, h: 2.1, fill: { color: C.accent1 }, line: { type: "none" }, objectName: "Hub" });
  s.addImage({ data: I.LuGraduationCap, x: hx - 0.55, y: hy - 0.7, w: 1.1, h: 1.1, altText: "hub icon" });
  txt(s, "HUB", { x: hx - 1.0, y: hy + 0.42, w: 2.0, h: 0.35, fontSize: 14, bold: true, color: C.background1, align: "center" });
  [["Employee", -1.9, -2.1], ["Manager", 1.1, -2.1], ["Training", -1.9, 1.6], ["Finance", 1.1, 1.6]].forEach(([r, dx, dy], i) => {
    anim(2 + i);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: hx + dx - 0.35, y: hy + dy, w: 1.5, h: 0.5, rectRadius: 0.25, fill: { color: C.text2 }, line: { color: C.accent1, width: 1 }, objectName: "Role" });
    txt(s, r, { x: hx + dx - 0.35, y: hy + dy, w: 1.5, h: 0.5, fontSize: 13, bold: true, color: C.background1, align: "center", valign: "middle" });
  });
  finish(s);

  // ===== 2. Agenda (simple pipeline) =====
  s = contentSlide("Opening", "Agenda", "Our story, step by step");
  const outline = [
    ["The problem", "3"], ["Our promise", "4"], ["The product", "5–6"], ["How we worked", "7"],
    ["Live demo", "8"], ["Potential", "9"], ["Why us", "10"],
  ];
  const gap = 0.4, bw7 = (W - 2 * M - gap * (outline.length - 1)) / outline.length, by = 2.6, bh = 2.4;
  outline.forEach(([label, slides], i) => {
    anim(i + 1);
    const x = M + i * (bw7 + gap), last = i === outline.length - 1;
    card(s, x, by, bw7, bh, { fill: last ? C.text1 : C.background2, name: "Step" });
    s.addShape(pres.shapes.OVAL, { x: x + bw7 / 2 - 0.4, y: by + 0.3, w: 0.8, h: 0.8, fill: { color: C.accent1 }, line: { type: "none" }, objectName: "Step number" });
    txt(s, String(i + 1), { x: x + bw7 / 2 - 0.4, y: by + 0.3, w: 0.8, h: 0.8, fontSize: 26, bold: true, color: C.background1, align: "center", valign: "middle" });
    txt(s, label, { x: x + 0.1, y: by + 1.25, w: bw7 - 0.2, h: 0.65, fontSize: 15, bold: true, color: last ? C.background1 : C.text1, align: "center", valign: "middle" });
    txt(s, "slide " + slides, { x: x + 0.1, y: by + 1.9, w: bw7 - 0.2, h: 0.3, fontSize: 11, color: last ? LIGHT : C.accent6, align: "center" });
    if (!last) s.addImage({ data: ARROW, x: x + bw7 + 0.07, y: by + bh / 2 - 0.13, w: 0.26, h: 0.26, altText: "next" });
  });
  ANIM = null;
  txt(s, "Technical walkthrough for the jury: appendix, slides 11 to 18.", { x: M, y: 5.6, w: W - 2 * M, h: 0.4, fontSize: 14, italic: true, color: C.accent6 });
  finish(s);

  // ===== 3. Problem =====
  pres.addSection({ title: "1 · Why" });
  s = contentSlide("1 · Why", "Part 1 · The problem", "Training data is scattered and IFCAM is updated by hand");
  const pains = [
    [I.LuDatabase, "Data in 4+ places", "IFCAM, LinkedIn Learning, Pluralsight and the HR file each use their own format."],
    [I.LuFileSpreadsheet, "Manual IFCAM directory", "The list of employees for IFCAM is rebuilt by hand after every arrival, departure or move."],
    [I.LuShieldAlert, "Compliance is hard to see", "Nobody sees quickly who is late on mandatory training."],
    [I.LuWorkflow, "Slow approvals", "Paid training requests have no clear Manager → Training → Finance trail."],
  ];
  pains.forEach(([ic, h, b], i) => {
    anim(i + 1);
    const y = 1.75 + i * 1.25;
    bubble(s, ic, M, y, 0.8);
    txt(s, h, { x: M + 1.05, y: y - 0.02, w: 6.6, h: 0.4, fontSize: 18, bold: true });
    txt(s, b, { x: M + 1.05, y: y + 0.38, w: 6.6, h: 0.7, fontSize: 14, color: C.accent6 });
  });
  anim(5);
  card(s, 8.6, 1.75, 4.13, 4.75, { fill: C.text1, name: "Stat card" });
  txt(s, "24", { x: 8.9, y: 2.05, w: 3.6, h: 1.5, fontSize: 96, bold: true, color: C.accent1 });
  txt(s, "working days per year", { x: 8.9, y: 3.55, w: 3.6, h: 0.45, fontSize: 20, bold: true, color: C.background1 });
  txt(s, "spent today updating the IFCAM directory by hand.", { x: 8.9, y: 4.05, w: 3.55, h: 0.9, fontSize: 14, color: LIGHT });
  txt(s, "≈ 1,250 employees · 3 learning platforms · 20 data files", { x: 8.9, y: 5.35, w: 3.55, h: 0.9, fontSize: 14, bold: true, color: C.accent1 });
  finish(s);

  // ===== 4. Objectives & KPIs =====
  s = contentSlide("1 · Why", "Part 1 · Our promise", "What we promised, and what we delivered");
  anim(1);
  card(s, M, 1.75, 5.2, 4.95, { fill: C.background2 });
  txt(s, "Our goals", { x: M + 0.35, y: 1.95, w: 4.5, h: 0.4, fontSize: 20, bold: true });
  bullets(s, [
    "One view of all training and progress",
    "IFCAM directory built automatically",
    "Clear compliance: person, team, company",
    "Controlled approval of paid training",
    "An AI assistant that never leaks data",
    "Rules changed without writing code",
  ], { x: M + 0.35, y: 2.55, w: 4.6, h: 4.0, fontSize: 16, paraSpaceAfter: 16 }, { code: "25CF" });
  const kpis = [
    ["0 days", "manual IFCAM work", "Before: 24 days a year"],
    ["17/17", "official tests passed", "Target: all 17"],
    ["98.7%", "correct AI answers", "Target: 95% or more"],
    ["0", "numbers invented by the AI", "Target: 0"],
    ["100%", "data-leak attempts blocked", "Target: 90% or more"],
    ["5", "languages, by text or voice", "Derja, Arabic, FR, EN, PT"],
  ];
  kpis.forEach(([v, l, t], i) => {
    anim(2 + i);
    const col = i % 3, row = Math.floor(i / 3);
    const x = 6.2 + col * 2.2, y = 1.75 + row * 2.5, w = 2.0, h = 2.3;
    card(s, x, y, w, h, { fill: C.background1, line: HEX.line, shadow: true, name: "KPI tile" });
    txt(s, v, { x: x + 0.15, y: y + 0.25, w: w - 0.3, h: 0.75, fontSize: 32, bold: true, color: C.accent2, align: "center", valign: "middle" });
    txt(s, l, { x: x + 0.15, y: y + 1.05, w: w - 0.3, h: 0.6, fontSize: 13, bold: true, align: "center" });
    txt(s, t, { x: x + 0.15, y: y + 1.7, w: w - 0.3, h: 0.4, fontSize: 11, color: C.accent6, align: "center" });
  });
  finish(s);

  // ===== 5. Solution =====
  pres.addSection({ title: "2 · What" });
  s = contentSlide("2 · What", "Part 2 · The product", "One place, four roles, the same numbers for all");
  txt(s, "One web app for employees, managers, Training and Finance. Everyone sees the same numbers, and only what they are allowed to see.", { x: M, y: 1.6, w: 12, h: 0.5, fontSize: 16, color: C.accent6 });
  const feats = [
    [I.LuLayers, "All learning in one place", "IFCAM, LinkedIn and Pluralsight activity, together."],
    [I.LuUpload, "IFCAM file in one click", "New directory and list of changes, built automatically."],
    [I.LuGauge, "Live compliance", "On time, at risk or late: person, team, company."],
    [I.LuCheckCheck, "Approvals & catalogue", "Manager → Training → Finance, courses, certificates."],
    [I.LuGavel, "Audit simulator", "Random sample, evidence check, A–D grade, audit pack."],
    [I.LuCompass, "Mobility & arrival kit", "Trainings needed after a move, kit sent in one click."],
    [I.LuCloudSun, "Compliance weather", "Forecast of the compliance rate, up to 12 weeks ahead."],
    [I.LuBot, "Safe AI assistant", "Text or voice, 5 languages, only data you may see."],
    [I.LuHistory, "Rules & history", "Rules changed without code; every action recorded."],
  ];
  feats.forEach(([ic, h, b], i) => {
    anim(i + 1);
    const col = i % 3, row = Math.floor(i / 3);
    const x = M + col * 4.1, y = 2.3 + row * 1.53, w = 3.85, hh = 1.38;
    const isNew = i >= 4 && i <= 6;
    card(s, x, y, w, hh, isNew ? { fill: C.background1, line: HEX.blue, name: "New feature card" } : { fill: C.background2 });
    bubble(s, ic, x + 0.25, y + 0.3, 0.7);
    txt(s, h, { x: x + 1.15, y: y + 0.18, w: w - 1.3, h: 0.4, fontSize: 16, bold: true });
    txt(s, b, { x: x + 1.15, y: y + 0.6, w: w - 1.3, h: 0.7, fontSize: 13, color: C.accent6 });
  });
  finish(s);

  // ===== 6. Value per role =====
  s = contentSlide("2 · What", "Part 2 · The product", "What each person gets, from day one");
  const roles = [
    [I.LuUserCheck, "Employee", "Knows what to do, and by when", ["All my trainings and deadlines in one place", "Ask the assistant in my language, even by voice", "After a move, my new trainings are ready"]],
    [I.LuUsers, "Manager", "Sees the team at a glance", ["Who is on time, at risk or late", "The compliance forecast for the next weeks", "An audit rehearsal before the real one"]],
    [I.LuGraduationCap, "Training", "Stops the manual work", ["IFCAM file in one click: 24 days saved", "New HR files checked every week", "Rules changed without IT"]],
    [I.LuCheckCheck, "Finance", "Keeps the budget under control", ["Every paid training approved step by step", "Clear Manager → Training → Finance trail", "A full history for the auditors"]],
  ];
  const rw4 = (W - 2 * M - 3 * 0.3) / 4;
  roles.forEach(([ic, role, promise, pts], i) => {
    anim(i + 1);
    const x = M + i * (rw4 + 0.3), y = 1.7, dark = i % 2 === 1;
    card(s, x, y, rw4, 5.0, { fill: dark ? C.text1 : C.background2, name: "Role card" });
    bubble(s, ic, x + 0.3, y + 0.3, 0.8);
    txt(s, role, { x: x + 0.3, y: y + 1.3, w: rw4 - 0.6, h: 0.5, fontSize: 24, bold: true, color: dark ? C.background1 : C.text1 });
    txt(s, promise, { x: x + 0.3, y: y + 1.85, w: rw4 - 0.6, h: 0.7, fontSize: 15, bold: true, color: C.accent1 });
    bullets(s, pts, { x: x + 0.3, y: y + 2.7, w: rw4 - 0.55, h: 2.2, fontSize: 14, color: dark ? C.background1 : C.text1, paraSpaceAfter: 10 }, { code: "2714" });
  });
  finish(s);

  // ===== 6. Methodology =====
  s = contentSlide("2 · What", "Part 2 · How we worked", "Seven steps, from the rules to the proof");
  const steps = [
    [I.LuSearchCheck, "Understand", "Read the rules and the 17 official tests"],
    [I.LuFolderInput, "Data", "Clean the 20 data files"],
    [I.LuCpu, "Rules", "Turn business rules into calculations"],
    [I.LuLock, "Server", "Secure access for each role"],
    [I.LuMonitor, "Screens", "One screen per role, KLx style"],
    [I.LuFlaskConical, "AI", "Test 4 AI options, keep the best"],
    [I.LuTestTube, "Prove", "Run the 17 tests automatically"],
  ];
  const sw = (W - 2 * M) / steps.length;
  s.addShape(pres.shapes.LINE, { x: M + sw / 2, y: 2.55, w: sw * (steps.length - 1), h: 0, line: { color: HEX.line, width: 3 }, objectName: "Timeline" });
  steps.forEach(([ic, h, b], i) => {
    anim(i + 1);
    const cx = M + i * sw + sw / 2;
    bubble(s, ic, cx - 0.5, 2.05, 1.0, i === steps.length - 1 ? C.accent3 : C.accent1);
    txt(s, String(i + 1).padStart(2, "0"), { x: cx - 0.8, y: 3.25, w: 1.6, h: 0.35, fontSize: 13, bold: true, color: C.accent2, align: "center" });
    txt(s, h, { x: cx - 0.85, y: 3.6, w: 1.7, h: 0.45, fontSize: 17, bold: true, align: "center" });
    txt(s, b, { x: cx - 0.82, y: 4.1, w: 1.64, h: 1.1, fontSize: 13, color: C.accent6, align: "center" });
  });
  anim(8);
  banner(s, 5.55, 1.15, "Our rules:", "every requirement has an automatic test · tests never touch the real data · we chose the AI with numbers, not opinions.");
  finish(s);

  // ===== 8. Live demo =====
  pres.addSection({ title: "3 · Demo" });
  ANIM = null;
  s = wrap(pres.addSlide({ masterName: "KLX_COVER", sectionTitle: "3 · Demo" }));
  txt(s, "PART 3 · LIVE DEMO", { x: M, y: 1.65, w: 6, h: 0.35, fontSize: 14, bold: true, color: C.accent1, charSpacing: 3 });
  txt(s, "Let's see it live", { x: M, y: 2.0, w: 12, h: 0.8, fontSize: 40, bold: true, color: C.background1 });
  const demoSteps = [
    [I.LuUserCheck, "Employee", "My trainings, then a question to the assistant by voice, in Derja"],
    [I.LuUsers, "Manager", "Team compliance, the weather forecast, an audit rehearsal"],
    [I.LuGraduationCap, "Training", "Arrival kit after a move, then the IFCAM file in one click"],
    [I.LuCheckCheck, "Finance", "Approve a paid training request"],
  ];
  const dw = (W - 2 * M - 3 * 0.3) / 4;
  demoSteps.forEach(([ic, role, what], i) => {
    anim(i + 1);
    const x = M + i * (dw + 0.3), y = 3.15;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: dw, h: 2.6, rectRadius: 0.1, fill: { color: C.text2 }, line: { type: "none" }, objectName: "Demo step" });
    txt(s, String(i + 1), { x: x + 0.3, y: y + 0.25, w: 0.8, h: 0.8, fontSize: 40, bold: true, color: C.accent1 });
    bubble(s, ic, x + dw - 1.0, y + 0.3, 0.7);
    txt(s, role, { x: x + 0.3, y: y + 1.1, w: dw - 0.6, h: 0.45, fontSize: 20, bold: true, color: C.background1 });
    txt(s, what, { x: x + 0.3, y: y + 1.6, w: dw - 0.6, h: 0.9, fontSize: 14, color: LIGHT });
  });
  anim(5);
  txt(s, "4 minutes · 4 roles · 1 app", { x: M, y: 6.15, w: 12, h: 0.45, fontSize: 18, bold: true, color: C.accent1 });
  finish(s);

  // ===== 9. Potential =====
  pres.addSection({ title: "4 · Impact" });
  s = contentSlide("4 · Impact", "Part 4 · Potential", "Built to grow: from a team tool to the group's learning hub");
  const horizons = [
    [I.LuBadgeCheck, "Ready today", ["4 roles, about 1,250 employees", "IFCAM directory fully automatic", "Audit, mobility and forecast built in", "Assistant in 5 languages, by voice"]],
    [I.LuRocket, "Next", ["Single sign-on with company accounts", "Alerts in Teams and by email", "Live link to LinkedIn and Pluralsight", "Direct upload to IFCAM"]],
    [I.LuTrophy, "Tomorrow", ["Other entities of the group", "Skills and career paths", "Personal training recommendations", "One learning view for the whole group"]],
  ];
  const hw = (W - 2 * M - 2 * 0.45) / 3;
  horizons.forEach(([ic, h, pts], i) => {
    anim(i + 1);
    const x = M + i * (hw + 0.45), y = 1.75, dark = i === 2;
    card(s, x, y, hw, 4.3, { fill: dark ? C.text1 : C.background2 });
    bubble(s, ic, x + 0.3, y + 0.3, 0.75);
    txt(s, h, { x: x + 1.25, y: y + 0.42, w: hw - 1.4, h: 0.5, fontSize: 22, bold: true, color: dark ? C.background1 : C.text1 });
    bullets(s, pts, { x: x + 0.3, y: y + 1.35, w: hw - 0.6, h: 2.8, fontSize: 15, color: dark ? C.background1 : C.text1, paraSpaceAfter: 12 });
    if (i < 2) s.addImage({ data: ARROW, x: x + hw + 0.07, y: y + 2.0, w: 0.3, h: 0.3, altText: "next" });
  });
  anim(4);
  banner(s, 6.25, 0.55, "The base is ready:", "every new need is a new screen on the same engine, with the same numbers.");
  finish(s);

  // ===== 14. Conclusion =====
    ANIM = null;
  s = wrap(pres.addSlide({ masterName: "KLX_COVER", sectionTitle: "4 · Impact" }));
  txt(s, "WHY KLX LEARNING HUB", { x: M, y: 1.65, w: 6, h: 0.35, fontSize: 14, bold: true, color: C.accent1, charSpacing: 3 });
  txt(s, "Less manual work, no missed training, calm audits", { x: M, y: 2.0, w: 12, h: 0.8, fontSize: 40, bold: true, color: C.background1 });
  [["24 → 0", "days of manual IFCAM work"], ["17/17", "official tests passed"], ["98.7%", "correct AI answers"], ["5", "languages, text or voice"]].forEach(([v, l], i) => {
    anim(i + 1);
    const x = M + i * 3.07;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 3.05, w: 2.8, h: 1.55, rectRadius: 0.1, fill: { color: C.text2 }, line: { type: "none" }, objectName: "Result tile" });
    txt(s, v, { x: x + 0.2, y: 3.2, w: 2.4, h: 0.8, fontSize: 40, bold: true, color: C.accent1, align: "center", valign: "middle" });
    txt(s, l, { x: x + 0.2, y: 4.0, w: 2.4, h: 0.4, fontSize: 14, color: C.background1, align: "center" });
  });
  anim(5);
  txt(s, "Ready to use today, ready to grow tomorrow.", { x: M, y: 5.1, w: 12, h: 0.6, fontSize: 24, bold: true, color: C.background1 });
  anim(6);
  txt(s, "Thank you · Questions?", { x: M, y: 6.0, w: 12, h: 0.45, fontSize: 18, bold: true, color: C.accent1 });
  finish(s);

  // ===== 7. Architecture =====
  pres.addSection({ title: "Appendix · Walkthrough" });
  ANIM = null;
  s = wrap(pres.addSlide({ masterName: "KLX_COVER", sectionTitle: "Appendix · Walkthrough" }));
  txt(s, "APPENDIX", { x: M, y: 2.6, w: 6, h: 0.35, fontSize: 14, bold: true, color: C.accent1, charSpacing: 3 });
  txt(s, "Technical walkthrough", { x: M, y: 3.0, w: 12, h: 0.9, fontSize: 44, bold: true, color: C.background1 });
  txt(s, "Architecture, tools, data and AI: for the walkthrough with the jury.", { x: M, y: 4.0, w: 10, h: 0.5, fontSize: 20, color: LIGHT });
  finish(s);

  s = contentSlide("Appendix · Walkthrough", "Walkthrough · Architecture", "Three parts that work together: screens, engine, AI");
  const colY = 1.75, colH = 4.55;
  anim(1);
  card(s, M, colY, 2.9, colH, { fill: C.background2 });
  bubble(s, I.LuMonitor, M + 0.25, colY + 0.25, 0.6);
  txt(s, "Screens", { x: M + 1.0, y: colY + 0.32, w: 1.8, h: 0.45, fontSize: 18, bold: true });
  txt(s, "What users see (React)", { x: M + 0.25, y: colY + 1.0, w: 2.45, h: 0.4, fontSize: 13, bold: true, color: C.accent2 });
  bullets(s, ["Choose your role", "Dashboards & filters", "My learning & catalogue", "Approvals & IFCAM", "Weather, mobility, audit, org chart", "AI chat, by text or voice"],
    { x: M + 0.25, y: colY + 1.55, w: 2.5, h: 2.9, paraSpaceAfter: 6 });
  const bx = 4.55, bw = 4.4;
  anim(2);
  card(s, bx, colY, bw, colH, { fill: C.text1 });
  bubble(s, I.LuServer, bx + 0.25, colY + 0.25, 0.6);
  txt(s, "Engine (FastAPI server)", { x: bx + 1.0, y: colY + 0.32, w: 3.3, h: 0.45, fontSize: 18, bold: true, color: C.background1 });
  [["Access", "each role sees only its own data"], ["Data", "reads, checks and imports weekly files"], ["Compliance", "one calculation for screens & forecasts"],
    ["Workflows", "assignments, approvals, alerts"], ["IFCAM", "builds the new directory file"], ["Memory", "saves every change and its history"]].forEach(([h, b], i) => {
    const y = colY + 1.05 + i * 0.57;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: bx + 0.25, y, w: bw - 0.5, h: 0.5, rectRadius: 0.08, fill: { color: C.text2 }, line: { type: "none" }, objectName: "Module" });
    txt(s, [{ text: h + "  ", options: { bold: true, color: C.background1 } }, { text: b, options: { color: LIGHT } }], { x: bx + 0.4, y: y + 0.05, w: bw - 0.8, h: 0.4, fontSize: 13, valign: "middle" });
  });
  const ax = 9.6, aw = W - M - ax;
  anim(3);
  card(s, ax, colY, aw, 2.6, { fill: C.background2 });
  bubble(s, I.LuBrainCircuit, ax + 0.25, colY + 0.25, 0.6);
  txt(s, "AI assistant", { x: ax + 1.0, y: colY + 0.32, w: 2.1, h: 0.45, fontSize: 18, bold: true });
  txt(s, "Claude Haiku 5.5, plus Whisper for voice. It only gets the data the user may see.", { x: ax + 0.25, y: colY + 1.0, w: aw - 0.45, h: 1.5, fontSize: 14 });
  anim(4);
  card(s, ax, colY + 2.85, aw, colH - 2.85, { fill: C.background2 });
  bubble(s, I.LuDatabase, ax + 0.25, colY + 3.05, 0.6);
  txt(s, "Files", { x: ax + 1.0, y: colY + 3.12, w: 2, h: 0.45, fontSize: 18, bold: true });
  txt(s, "20 data files in, new versions weekly · IFCAM file out", { x: ax + 0.25, y: colY + 3.75, w: aw - 0.45, h: 0.7, fontSize: 14 });
  const arr = (x1, y1, x2, lab, ly) => {
    s.addShape(pres.shapes.LINE, { x: x1, y: y1, w: x2 - x1, h: 0, line: { color: HEX.blue, width: 2.5, beginArrowType: "triangle", endArrowType: "triangle" }, objectName: "Flow" });
    txt(s, lab, { x: x1 - 0.2, y: ly, w: x2 - x1 + 0.4, h: 0.6, fontSize: 10, color: C.accent2, bold: true, align: "center" });
  };
  anim(5);
  arr(M + 2.95, colY + 2.3, bx - 0.05, "requests\n& answers", colY + 2.4);
  arr(bx + bw + 0.05, colY + 1.3, ax - 0.05, "safe\nquestion", colY + 1.4);
  arr(bx + bw + 0.05, colY + 3.7, ax - 0.05, "read /\nwrite", colY + 3.8);
  ANIM = null;
  txt(s, "One calculation feeds the screens, the files and the AI, so the numbers always match.", { x: M, y: 6.45, w: W - 2 * M, h: 0.45, fontSize: 15, bold: true, color: C.accent2 });
  finish(s);

  // ===== 8. Tech stack =====
  s = contentSlide("Appendix · Walkthrough", "Walkthrough · Our tools", "The tools we used, and what each one does");
  const stack = [
    [I.LuZap, "FastAPI", "The server", "Runs the engine. Quick to build, checks data automatically."],
    [I.LuTable, "pandas", "Data work", "Reads Excel and CSV files and cleans the data."],
    [I.LuCode, "React + Vite", "The screens", "Builds the pages and starts the app in seconds."],
    [I.LuMic, "Whisper", "Voice", "Turns speech into text on our own server."],
    [I.LuPalette, "Tailwind CSS", "Design", "KLx colors and style defined in one place."],
    [I.LuBrainCircuit, "Claude Haiku 5.5", "The AI", "The brain of the assistant. It won our test."],
    [I.LuTestTube, "pytest", "Testing", "Runs the 17 official tests and 88 checks."],
    [I.LuSave, "JSON file", "Memory", "Saves the work. Nothing to install."],
  ];
  stack.forEach(([ic, n, role, why], i) => {
    anim(Math.floor(i / 4) + 1);
    const col = i % 4, row = Math.floor(i / 4);
    const cw = (W - 2 * M - 3 * 0.3) / 4;
    const x = M + col * (cw + 0.3), y = 1.7 + row * 2.6;
    card(s, x, y, cw, 2.35, { fill: C.background2 });
    bubble(s, ic, x + 0.25, y + 0.25, 0.62);
    txt(s, n, { x: x + 1.0, y: y + 0.22, w: cw - 1.15, h: 0.4, fontSize: 16, bold: true, valign: "middle" });
    txt(s, role, { x: x + 1.0, y: y + 0.6, w: cw - 1.15, h: 0.3, fontSize: 12, color: C.accent2, bold: true });
    txt(s, why, { x: x + 0.25, y: y + 1.1, w: cw - 0.45, h: 1.15, fontSize: 15 });
  });
  finish(s);

  // ===== 9. Key choices =====
  s = contentSlide("Appendix · Walkthrough", "Walkthrough · Our choices", "Why these tools and not others");
  const cmp = [
    [I.LuZap, "FastAPI", "Java", ["Same language as our data work: one team, one code", "A new feature in a few lines", "Built-in documentation and data checks", "Starts in under a second"]],
    [I.LuCode, "React", "Angular", ["Lighter and quicker to learn", "Many ready-made parts: charts, icons", "Checks that screens and server agree", "One building block per role screen"]],
    [I.LuSave, "JSON file", "Database", ["Nothing to install for the jury", "Data files reloaded at each start", "Safe test copies in memory", "Later: a real database"]],
  ];
  cmp.forEach(([ic, a, b, pts], i) => {
    anim(i + 1);
    const cw = (W - 2 * M - 2 * 0.35) / 3;
    const x = M + i * (cw + 0.35), y = 1.7;
    card(s, x, y, cw, 4.3, { fill: C.background1, line: HEX.line, shadow: true, name: "Decision card" });
    bubble(s, ic, x + 0.3, y + 0.3, 0.7);
    txt(s, [{ text: a, options: { bold: true, color: C.accent2 } }, { text: "  rather than  ", options: { color: C.accent6 } }, { text: b, options: { color: C.accent6 } }],
      { x: x + 1.15, y: y + 0.35, w: cw - 1.3, h: 0.6, fontSize: 17, valign: "middle" });
    bullets(s, pts, { x: x + 0.3, y: y + 1.35, w: cw - 0.6, h: 2.8, fontSize: 15, paraSpaceAfter: 12 }, { code: "2714" });
  });
  anim(4);
  banner(s, 6.2, 0.6, "Our rule:", "the simplest tool that gives a correct, tested prototype in 24 hours, and can grow later.");
  finish(s);

  // ===== 10. ETL =====
  s = contentSlide("Appendix · Walkthrough", "Walkthrough · Data (ETL)", "From 20 raw files to one clean, reliable source");
  const etl = [
    [I.LuFolderInput, "1. Collect", ["20 files: HR, IFCAM, LinkedIn, Pluralsight…", "New versions each week: upload or inbox folder", "We keep where each line came from"]],
    [I.LuWand, "2. Clean & match", ["Same person found by email or ID, never by name only", "Hours in the same unit, progress in %", "Dates, teams and course codes unified", "HR moves applied once each"]],
    [I.LuUpload, "3. Use", ["1,246 active employees", "4,730 learning activities", "New IFCAM directory: 1,258 people", "2,160 changes listed"]],
    [I.LuBadgeCheck, "4. Check", ["Checks each new file before use", "Shows every change before import", "Never guesses hours or identities", "Loading twice creates no duplicates"]],
  ];
  const ew = (W - 2 * M - 3 * 0.45) / 4;
  etl.forEach(([ic, h, pts], i) => {
    anim(i + 1);
    const x = M + i * (ew + 0.45), y = 1.75;
    const dark = i === 3;
    card(s, x, y, ew, 4.15, { fill: dark ? C.text1 : C.background2 });
    bubble(s, ic, x + 0.25, y + 0.25, 0.7);
    txt(s, h, { x: x + 1.1, y: y + 0.38, w: ew - 1.2, h: 0.45, fontSize: 18, bold: true, color: dark ? C.background1 : C.text1 });
    bullets(s, pts, { x: x + 0.25, y: y + 1.2, w: ew - 0.45, h: 2.85, color: dark ? C.background1 : C.text1, paraSpaceAfter: 10 });
    if (i < 3) s.addImage({ data: ARROW, x: x + ew + 0.05, y: y + 1.9, w: 0.35, h: 0.35, altText: "next" });
  });
  anim(5);
  banner(s, 6.1, 0.7, "Result:", "the IFCAM file ready to import, plus a list of every change, rebuilt the same way each time.");
  finish(s);

  // ===== 11. Saved files =====
  s = contentSlide("Appendix · Walkthrough", "Walkthrough · Saved files", "What the app remembers, and where");
  const lx = M, ly = 1.65, lw = 5.7;
  anim(1);
  card(s, lx, ly, lw, 4.45, { fill: C.text1, name: "State file card" });
  bubble(s, I.LuSave, lx + 0.3, ly + 0.3, 0.75);
  txt(s, "state/app_state.json", { x: lx + 1.25, y: ly + 0.3, w: lw - 1.4, h: 0.45, fontSize: 20, bold: true, color: C.background1 });
  txt(s, "The app's memory: every update is saved", { x: lx + 1.25, y: ly + 0.75, w: lw - 1.4, h: 0.35, fontSize: 14, color: C.accent1, bold: true });
  const st = [["Rules", "reference date, warning periods, limits"], ["Courses & assignments", "who must follow what, by when"],
    ["Requests & approvals", "Manager → Training → Finance decisions"], ["Certificates & access", "validations, renewals, platform status"],
    ["Learning paths", "paths and who follows them"], ["Alerts & history", "who did what, and when"]];
  s.addText(st.map(([h, b], i) => [
    { text: h + ": ", options: { bold: true, color: C.background1 } },
    { text: b, options: { color: LIGHT, breakLine: i < st.length - 1 } },
  ]).flat(), { x: lx + 0.3, y: ly + 1.35, w: lw - 0.6, h: 2.45, fontSize: 14, paraSpaceAfter: 6, margin: 0, valign: "top", isTextBox: true });
  txt(s, "Saved after each change, and reloaded when the app restarts.", { x: lx + 0.3, y: ly + 3.7, w: lw - 0.6, h: 0.6, fontSize: 14, color: C.accent1 });
  const rx = lx + lw + 0.35, rw = W - M - rx;
  [[I.LuFileSpreadsheet, "IFCAM_Generated_Directory.csv", "The new IFCAM directory, ready to import", "1,258 employees, 28 columns, in IFCAM's exact format"],
    [I.LuHistory, "IFCAM_Change_Report.csv", "Every change vs the old directory", "2,160 lines: who, what changed, old → new value"],
    [I.LuBadgeCheck, "baseline_snapshot_meta.json", "A summary of the starting point", "rules, 1,246 employees, 4,730 activities, 9 HR moves"]].forEach(([ic, n, role, det], i) => {
    anim(2 + i);
    const y = ly + i * 1.55;
    card(s, rx, y, rw, 1.35, { fill: C.background2, name: "Output file card" });
    bubble(s, ic, rx + 0.25, y + 0.25, 0.6);
    txt(s, "outputs/" + n, { x: rx + 1.05, y: y + 0.18, w: rw - 1.2, h: 0.35, fontSize: 15, bold: true });
    txt(s, role, { x: rx + 1.05, y: y + 0.52, w: rw - 1.2, h: 0.3, fontSize: 13, bold: true, color: C.accent2 });
    txt(s, det, { x: rx + 1.05, y: y + 0.82, w: rw - 1.2, h: 0.5, fontSize: 13, color: C.accent6 });
  });
  anim(5);
  banner(s, 6.3, 0.5, "Not saved:", "employees, activities and the directory are rebuilt from the data files at each start.");
  finish(s);

  // ===== 12. AI technologies =====
  s = contentSlide("Appendix · Walkthrough", "Walkthrough · The AI assistant", "How the AI assistant gives safe answers");
  const flow = [
    [I.LuUserCheck, "Who asks?", "refused if the person is not allowed"],
    [I.LuEraser, "Clean", "remove tricks hidden in the text"],
    [I.LuPackage, "Prepare", "give the AI only allowed data"],
    [I.LuBrainCircuit, "Claude Haiku 5.5", "short answer, in your language"],
    [I.LuShieldCheck, "Double-check", "every number must exist in the data"],
    [I.LuCheckCheck, "Answer", "same numbers as the dashboard"],
  ];
  const fw = (W - 2 * M) / flow.length;
  flow.forEach(([ic, h, b], i) => {
    anim(i + 1);
    const cx = M + i * fw + fw / 2;
    bubble(s, ic, cx - 0.45, 1.7, 0.9, i === 3 ? C.text1 : C.accent1);
    txt(s, h, { x: cx - 0.97, y: 2.7, w: 1.94, h: 0.4, fontSize: 16, bold: true, align: "center" });
    txt(s, b, { x: cx - 0.97, y: 3.1, w: 1.94, h: 0.65, fontSize: 13, color: C.accent6, align: "center" });
    if (i < flow.length - 1) s.addImage({ data: ARROW, x: cx + fw / 2 - 0.16, y: 1.98, w: 0.32, h: 0.32, altText: "next" });
  });
  [["Any language, also by voice", "Tunisian Derja, Arabic, French, English, Portuguese. Voice stays on our server."],
    ["Clear rules for the AI", "Use only the data given, copy numbers exactly, say \"unavailable\" if missing."],
    ["Sees only allowed data", "Privacy is applied before the AI is called, not by the AI."],
    ["Fast and low cost", "About 1 s per answer, well under $1 per 1,000 questions."],
    ["Safety net", "If anything looks wrong, we show the standard calculated answer."],
    ["Easy to switch", "One setting changes the model: Haiku, Sonnet, local model or none."]].forEach(([h, b], i) => {
    anim(7 + Math.floor(i / 3));
    const col = i % 3, row = Math.floor(i / 3);
    const cw = (W - 2 * M - 2 * 0.3) / 3;
    const x = M + col * (cw + 0.3), y = 4.0 + row * 1.45;
    card(s, x, y, cw, 1.25, { fill: C.background2 });
    txt(s, h, { x: x + 0.25, y: y + 0.15, w: cw - 0.5, h: 0.4, fontSize: 15, bold: true, color: C.accent2 });
    txt(s, b, { x: x + 0.25, y: y + 0.55, w: cw - 0.5, h: 0.6, fontSize: 13 });
  });
  finish(s);

  // ===== 13. AI model comparison =====
  s = contentSlide("Appendix · Walkthrough", "Walkthrough · Choosing the AI", "We tested 4 options on 64 questions: Haiku is the best");
  const models = ["No AI (template)", "Claude Haiku 5.5", "Claude Sonnet 5.5", "Qwen 3B (local)"];
  anim(1);
  s.addChart(pres.charts.BAR, [
    { name: "Correct answers %", labels: models, values: [71.9, 96.9, 94.5, 68.8] },
    { name: "Attack tests passed %", labels: models, values: [36.4, 90.9, 81.8, 18.2] },
  ], {
    x: M, y: 1.6, w: 6.6, h: 3.6, barDir: "col", barGrouping: "clustered", barGapWidthPct: 60,
    chartColors: [HEX.blue, HEX.navy], showValue: true, dataLabelPosition: "outEnd", dataLabelFontSize: 11, dataLabelFormatCode: "0.0", dataLabelColor: HEX.navy, dataLabelFontFace: "+mn-lt",
    showLegend: true, legendPos: "t", legendFontSize: 12, legendFontFace: "+mn-lt", legendColor: HEX.navy,
    catAxisLabelColor: HEX.gray, catAxisLabelFontSize: 11, catAxisLabelFontFace: "+mn-lt",
    valAxisLabelColor: HEX.gray, valAxisLabelFontSize: 10, valAxisLabelFontFace: "+mn-lt", valAxisMaxVal: 100, valAxisMinVal: 0, valAxisMajorUnit: 25,
    valGridLine: { color: "E3EEF5", size: 0.75 }, catGridLine: { style: "none" }, showTitle: false, objectName: "Benchmark chart",
  });
  ANIM = null;
  const rows = [["Option", "Speed", "Cost / 1,000 Q", "Invented numbers"], ["No AI", "instant", "$0", "0%"], ["Haiku 5.5", "0.6 s", "$0.14", "0%"], ["Sonnet 5.5", "0.8 s", "$2.93", "0%"], ["Qwen 3B local", "3.1 s", "$0", "0%"]];
  s.addTable(rows.map((r, ri) => r.map((c) => ({ text: c, options: {
    bold: ri === 0 || ri === 2, fontSize: 11, color: ri === 0 ? HEX.white : HEX.navy,
    fill: { color: ri === 0 ? HEX.deep : ri === 2 ? "D7EFFA" : HEX.white }, align: "center", valign: "middle",
    border: { type: "solid", pt: 0.75, color: "D7EFFA" } } }))),
  { x: M, y: 5.3, w: 6.6, colW: [1.75, 1.35, 1.65, 1.85], rowH: 0.29, margin: 0.02, fontFace: "Calibri", objectName: "Metrics table" });
  anim(2);
  card(s, 7.6, 1.6, W - M - 7.6, 5.15, { fill: C.text1 });
  bubble(s, I.LuTrophy, 7.9, 1.95, 0.8);
  txt(s, "Our choice: Claude Haiku 5.5", { x: 8.9, y: 2.12, w: 3.8, h: 0.5, fontSize: 20, bold: true, color: C.background1 });
  txt(s, "We judged: correct · safe · no invented numbers · fast · cheap", { x: 7.9, y: 3.0, w: 4.8, h: 0.4, fontSize: 13, color: C.accent1, bold: true });
  anim(3);
  bullets(s, ["Most correct answers: 96.9%", "Best at resisting attacks: 90.9%", "Fastest AI: 0.6 s per answer", "About 20× cheaper than Sonnet", "Local model: free, but not safe enough", "Re-tested with today's prompt: 98.7% on 75 questions"],
    { x: 7.9, y: 3.55, w: 4.65, h: 3.0, fontSize: 15, color: C.background1, paraSpaceAfter: 9 });
  finish(s);

  if (SLIDE_NO !== SPEECH.length) throw new Error(`speech has ${SPEECH.length} entries, deck has ${SLIDE_NO} slides`);
  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  console.log("wrote", OUT);
})().catch((e) => { console.error(e); process.exit(1); });
