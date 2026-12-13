/* 『探偵は二度読む』 本体。画面は「一冊の本」の作り（css/book.css）：左の余白に縦書きの札、右に図版、下に本文の帯 */
"use strict";

const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
let turbo = false;       // 確認用：待ち時間を飛ばす（?debug のときだけ切り替えられる）
const tick = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
const sleep = (ms) => (turbo ? tick() : new Promise((r) => setTimeout(r, ms)));
const SAVE_KEY = "tantei_trial_save_v2";   // v2：探偵役の二人の名前と ID を変えた（Ver 2.10）。Ver 2.32 で名前を myakuhaku_ から tantei_ に。古い記録は読まない
const SUSPECTS = ["toko", "narumi", "katsuragi", "akane", "yabuki", "munakata"];
/* 顔の位置と立ち絵の計測値は js/sprites.js（tools/sprites.json から作る）。
   FACE：顔アイコン用の [中心x, 中心y, 幅]。SPR：[頭の高さ(画素), 目の高さ, 顔の中心x, あご, 頭のてっぺん]。
   拡大率 = HEAD_PX ×（身長÷170）^HEAD_POW ÷ 測った頭の高さ。そのうえで、身長の差だけ目の高さを上下させる。 */
const FACE = {}, SPR = {};
Object.keys(SPRITES).forEach((id) => { FACE[id] = SPRITES[id].face; SPR[id] = SPRITES[id].spr; });
const HEAD_PX = 380, HEAD_POW = 0.25;        // 身長170cmの人の頭を、元の絵の何画素ぶんに描くか／身長による変化の強さ
const HEIGHT_REF = 176, HEIGHT_K = 0.0066;   // 高さの基準にする身長と、身長 1cm ぶんの上下（基準の高さに対する割合）
function sprScale(id) { const c = CHARS[id] || {}; return HEAD_PX * Math.pow((c.height || 170) / 170, HEAD_POW) / (SPR[id] || [380])[0]; }
/* clipH：図版（高さ 720）の中に置くとき。絵の、図版の下にはみ出す部分を、絵のほうで切り落とす（Ver 3.15）。
   図版の切り取り（#stage の overflow）だけにまかせると、出る動きのあいだ、PC のブラウザによっては切り取りをすり抜けて、
   下の「いま」の帯の上に体が重なって見えた（ys さんの録画で確かめた） */
function placeSprite(img, id, baseH, eyeY, clipH, xPct) {
  const [, eye, fx] = SPR[id] || [380, 0.2, 0.5], h = baseH * sprScale(id), w = h * 936 / 1368;
  const y = eyeY - ((CHARS[id] && CHARS[id].height || HEIGHT_REF) - HEIGHT_REF) * baseH * HEIGHT_K, top = y - eye * h;
  img.style.height = h + "px"; img.style.width = w + "px"; img.style.top = top + "px"; img.style.marginLeft = (-fx * w) + "px";
  img._geo = { top, h, w, fx, clipH };
  clipSprite(img, xPct);
}
/* 左右も同じ（Ver 3.24）：図版（幅 1280）の左右にはみ出す部分を、絵のほうで切る。xPct＝立つ位置（％）。並びは位置が変わるたびに呼び直す */
function clipSprite(img, xPct) {
  const g = img._geo; if (!g || !g.clipH) return;
  const b = Math.max(0, g.top + g.h - g.clipH); let l = 0, r = 0;
  if (xPct != null) { const left = xPct / 100 * 1280 - g.fx * g.w; l = Math.max(0, -left); r = Math.max(0, left + g.w - 1280); }
  img.style.clipPath = b || l || r ? `inset(0 ${r.toFixed(1)}px ${b.toFixed(1)}px ${l.toFixed(1)}px)` : "";
}

let S = null;          // 進行状況（保存する）
let mode = "title";    // title / scene / idle / menu
let skipMode = false, typing = false, skipType = false, advResolve = null;
let textSpeed = 26, lifeN = 5, lifeOn = false;
let curSprite = "", log = [];

/* ================================================================ 状態 */
/* 筋の版（Ver 3.00 で事件の型から作り直した）。作り直す前の記録は、手がかりも旗もちがうので読まない（Ver 3.01）。
   印（rev）のない記録は、Ver 3.00 を出す前に作られたもの、または今はない手がかりを持つものを「前の版」とみなす */
const PLOT_REV = 3, REV3_FROM = new Date(2026, 10, 24, 7, 50).getTime();
function oldSave(d) {
  if (!d) return false;
  if (d.rev === PLOT_REV) return false;
  if (!d.t || d.t < REV3_FROM) return true;
  return (d.ev || []).some((id) => !EVID[id]) || (d.tes || []).some((id) => !TESTI[id]) || (d.ded || []).some((id) => !DEDUCT[id]);
}
function newState() {
  return { rev: PLOT_REV, flags: {}, ev: [], evStage: {}, tes: [], ded: [], loc: "hall", seenHs: {}, readT: {}, auto: {}, fresh: {}, mistakes: 0, hints: 0, chat: 0, cp: null, t: 0, started: false, clock: CLOCK_START, warn: 0, accused: null, pname: null };
}
const has = (id) => !!S.flags[id];
function cond(c) {
  if (!c) return true;
  return c.split("|").some((t) => t.split("&").every((x) => { x = x.trim(); const no = x[0] === "!"; if (no) x = x.slice(1); const v = x[0] === "@" ? S.loc === x.slice(1) : x.indexOf("@") > 0 ? okItem(x) : has(x); return no ? !v : v; }));   // 「@場所」は、いまそこにいるか。「証拠@1」は、その段階まで進んでいるか
}
function okItem(spec) {            // "trophy@1" → 段階1以上で持っているか
  const [id, st] = spec.split("@");
  return has(id) && (!st || (S.evStage[id] || 0) >= +st);
}
function save(quiet) {
  let ok = true;
  try { S.t = Date.now(); localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { ok = false; /* 保存できなくても遊べる */ }
  if (!quiet || !ok) savedMark(ok);
  return ok;
}
/* 保存したことを、画面の右上に小さく出す（できなかったときも、そう出す） */
function savedMark(ok) {
  const m = $("#saved"); if (!m) return;
  if (ok && $("#toast").classList.contains("on")) return;   // 知らせが出ているあいだは、重なるので出さない（Ver 2.56）
  m.textContent = ok ? "記録しました" : "記録できませんでした";
  m.classList.toggle("ng", !ok); m.classList.add("on");
  clearTimeout(savedMark.t); savedMark.t = setTimeout(() => m.classList.remove("on"), ok ? 1700 : 3200);
}
function loadSave() { try { const j = localStorage.getItem(SAVE_KEY); return j ? JSON.parse(j) : null; } catch (e) { return null; } }

/* ================================================================ 読んだ文章の記録（Ver 2.54）
   早送りは、読んだことのある文章だけを飛ばし、まだ読んでいない文章で止まる。そのために、読んだ行を覚えておく。
   行（台本に書いてあるままの文字列）を短い数にして、進み具合とは別の名前（tantei_read）でためる。記録の枠・やり直し・2周目のどれでも効く。
   同じ文の行は、どこに出ても「読んだ」になる（「……」のような短い行）。確認用の turbo のあいだは、読んだかどうかを見ない */
const READ_KEY = "tantei_trial_read";
let readSet = null, readTimer = null;
const lineKey = (line) => { let h = 2166136261; for (let i = 0; i < line.length; i++) { h ^= line.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
function readLoad() {
  if (readSet) return readSet;
  readSet = new Set();
  try { (localStorage.getItem(READ_KEY) || "").split(",").forEach((k) => { if (k) readSet.add(k); }); } catch (e) { /* 読めなくても遊べる */ }
  return readSet;
}
const isRead = (line) => readLoad().has(lineKey(line));
function markRead(line) { const k = lineKey(line), r = readLoad(); if (r.has(k)) return; r.add(k); if (!readTimer) readTimer = setTimeout(readFlush, 1500); }
function readFlush() { clearTimeout(readTimer); readTimer = null; if (!readSet || !readSet.size) return; try { localStorage.setItem(READ_KEY, [...readSet].join(",")); } catch (e) { /* 保存できなくても遊べる */ } }
addEventListener("pagehide", readFlush);
document.addEventListener("visibilitychange", () => { if (document.hidden) readFlush(); });
/* 前の版までに読んだぶん：進み具合に残っている「聞いた話題」「調べた場所」「ひとりでに始まった場面」の行を、読んだことにする
   （Ver 2.53 までは、読んだ文章の記録がなかった。章を進める場面は、どこまで読んだかを割り出せないので、入らない） */
function readSeed(st) {
  try {
    const add = (o, d) => { if (typeof o === "string") markRead(o); else if (o && typeof o === "object" && d < 8) (Array.isArray(o) ? o : Object.values(o)).forEach((x) => add(x, d + 1)); };
    const scene = (x) => (typeof x === "string" ? SCENES[x] : x);
    Object.keys(st.readT || {}).forEach((k) => { const i = k.indexOf("."), t = (TOPICS[k.slice(0, i)] || []).find((x) => x.id === k.slice(i + 1)); if (t) add(scene(t.s), 0); });
    Object.keys(st.seenHs || {}).forEach((k) => add(HS[k], 0));
    Object.keys(st.auto || {}).forEach((k) => { const a = AUTO.find((x) => x.id === k); if (a) add(scene(a.s), 0); });
  } catch (e) { /* 割り出せなくても遊べる */ }
}

/* ================================================================ 文字の整形 */
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
/* 主人公の名前。台本と定義には、もとの名前（久住 柊、風花の呼び方は柊くん）のまま書いてあり、出すときに置きかえる */
const PNAME = { sei: "久住", mei: "柊", yobi: "柊くん" };
function pname() { return (S && S.pname) || PNAME; }
function nameFill(t) {
  const p = pname();
  if (p.sei === PNAME.sei && p.mei === PNAME.mei && p.yobi === PNAME.yobi) return t;
  return String(t).replace(/久住|柊くん|柊/g, (m) => (m === "久住" ? p.sei : m === "柊" ? p.mei : p.yobi));
}
function applyName() { const p = pname(); CHARS.me.name = p.sei + " " + p.mei; CHARS.me.short = p.mei; }
const kwHtml = (s) => esc(nameFill(s)).replace(/《(.+?)》/g, '<span class="kw">$1</span>');
function parseLine(line) {
  const m = /^([a-z_]*)(?:\/([a-z_]+))?:\s?([\s\S]*)$/.exec(line);
  return m ? { who: m[1] || "n", expr: m[2] || "normal", text: m[3] } : { who: "n", expr: "normal", text: line };
}
/* 1文字ずつ出せるよう span に分ける。《強調》と {a|選べる言葉} を解釈する */
function buildText(text) {
  const frag = document.createDocumentFragment(); const spans = [];
  const re = /《(.+?)》|\{([a-z])\|(.+?)\}/g; let last = 0, m;
  const put = (str, parent, cls) => { for (const ch of str) { if (ch === "／") { parent.appendChild(document.createElement("br")); continue; }   // 全角の「／」は、その場所で改行
    const s = el("span", "c" + (cls ? " " + cls : "")); s.textContent = ch; parent.appendChild(s); spans.push(s); } };
  while ((m = re.exec(text))) {
    put(text.slice(last, m.index), frag);
    if (m[1]) put(m[1], frag, "kw");
    else { const p = el("span", "pick"); p.dataset.k = m[2]; put(m[3], p); frag.appendChild(p); }
    last = re.lastIndex;
  }
  put(text.slice(last), frag);
  return { frag, spans };
}
const plain = (t) => t.replace(/《(.+?)》/g, "$1").replace(/\{[a-z]\|(.+?)\}/g, "$1").replace(/／/g, " ");

/* ================================================================ 画面の部品 */
/* スマホを縦に持っているときは、舞台を90度回して横長のまま画面いっぱいに出す */
const isTouch = matchMedia("(pointer: coarse)").matches;
const forcePhone = new URLSearchParams(location.search).has("phone");   // 確認用：PC でも、窓を小さくすればスマホの字の大きさになる
let fitS = 1, fitRot = false;
function fit() {
  if (document.activeElement && document.activeElement.tagName === "INPUT") return;
  fitRot = isTouch && innerHeight > innerWidth;
  const w = fitRot ? innerHeight : innerWidth, h = fitRot ? innerWidth : innerHeight;
  const s = fitS = Math.min(w / 1280, h / 720);
  const phone = (isTouch || forcePhone) && s < 0.72;
  document.documentElement.classList.toggle("phone", phone);   // スマホの画面では、字を大きくし、会話のボタンを左の余白の札にする（book.css の .phone）
  $("#btnDlgSave").textContent = phone ? "記録" : "記録・読む";
  const a = $("#app"); a.style.transform = `${fitRot ? "rotate(90deg) " : ""}translate(${-640 * s}px, ${-360 * s}px) scale(${s})`;
}
addEventListener("resize", fit);
if (screen.orientation) screen.orientation.addEventListener("change", () => setTimeout(fit, 60));
/* 画面上の位置 → 舞台の中の位置（1280x720） */
function stagePos(cx, cy) {
  const dx = cx - innerWidth / 2, dy = cy - innerHeight / 2;
  const lx = fitRot ? dy : dx, ly = fitRot ? -dx : dy;
  return [lx / fitS + 640, ly / fitS + 360];
}
/* スマホでは、始めるときに全画面にして横向きに固定する（できない機種では何もしない） */
function goFull() {
  if (!isTouch || document.fullscreenElement) return;
  try {
    const p = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    if (p && p.then) p.then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock("landscape")).catch(() => {});
  } catch (e) { /* 全画面にできなくても遊べる */ }
}

let bgFlip = false, bgNow = "";
function setBg(id) {
  if (DAY_BG[id] && S && !S.bonus && !(S.flags && S.flags.dinner)) id = DAY_BG[id];   // 夕食の前は昼の絵
  else if (DAWN_BG[id] && S && !S.bonus && S.clock >= DAWN_FROM) id = DAWN_BG[id];     // 朝6時から先は夜明けの絵
  if (id === bgNow) return;
  bgNow = id;
  const a = bgFlip ? $("#bgA") : $("#bgB"), b = bgFlip ? $("#bgB") : $("#bgA");
  a.style.backgroundImage = `url(img/bg/${id}.jpg${IMG_V})`; if (GROUP_BG[id]) Object.assign(a.style, { backgroundSize: "100% auto", backgroundPosition: GROUP_BG[id], backgroundRepeat: "no-repeat", backgroundColor: "#0b0907" });
  else Object.assign(a.style, { backgroundSize: "", backgroundPosition: "", backgroundRepeat: "", backgroundColor: "" }); a.classList.add("on"); b.classList.remove("on"); bgFlip = !bgFlip;
  Snd.windAt(OUTSIDE_BG.includes(id));
}
/* 栞が亡くなったあと（死体が見つかった瞬間の旗 dead、古い記録は ch1 から）は、ふだんの顔が笑顔の人を、沈んだ顔にする。
   使う所：探索の立ち絵・犯人を選ぶ札・話しかけた直後の絵・表情の指定がないせりふ（Ver 3.22〜3.23、ys さん「楽しくない場面は笑顔にしない」）。
   安心したり、なごんだり、元気づけたりする所は、台本に /smile などをはっきり書く（指定のある表情は、そのまま出す）。
   風花の sad は涙があるので、ふだんは think（まじめな顔）にする */
const MOURN_EXPR = { narumi: "sad", akane: "sad", toko: "sad", fuyumi: "worry", fuka: "think" };
function mourning() { return !!(S && S.flags && (S.flags.dead || S.flags.ch1)); }
function standExpr(id) { return mourning() ? MOURN_EXPR[id] || "" : ""; }
/* 全員が同じ場所にいる場面の一枚絵（img/bg/grp_*.jpg、Ver 3.25〜。Ver 3.26 から立ち絵を使わずに描いた絵）。出ているあいだは、話し手の立ち絵を重ねない */
// Ver 3.27 から、絵は 1680×700（2.4:1）。場面のあいだ、背景の枠（16:9）の下 4 分の 1 ほどは本文の帯に隠れ、見えるのは上の 2.4:1 だけなので、
// 一枚絵は「横幅に合わせて、上に寄せる」（backgroundSize 100% auto・上ぞろえ）。値＝background-position
const GROUP_BG = { grp_dinner: "50% 0", grp_start: "50% 0", grp_trial: "50% 0", grp_box: "50% 0", grp_showdown: "50% 0" };
function isGroupBg(id) { return /^grp_/.test(id || ""); }
function spriteSrc(id, expr) { return `img/ch/${id}${expr && expr !== "normal" ? "_" + expr : ""}.webp${IMG_V}`; }
/* ---------- 複数人の立ち絵：話し合いの場面で、3人までを少し小さくして 左・中央・右 に並べる。
   台本の { cast: ["rena", "marika", "uta"] } で並べ、{ cast: [] } か { hide: 1 } で解く。
   並んでいない人が話したら、空きがあれば加わり、3人いれば、いちばん前に話した人と入れかわる。
   話している人は明るく少し前へ、ほかの人は暗くする */
let cast = [], castTick = 0;
const CAST_X = { 1: [50], 2: [35, 65], 3: [21, 50, 79] };
function setCast(ids) {
  $("#sprite").classList.remove("on"); curSprite = "";
  cast = (ids || []).slice(0, 3).map((id) => ({ id, expr: "normal", t: 0 }));
  drawCast(null, true);
}
function clearCast() { if (!cast.length) return; cast = []; drawCast(null); }
function castSpeak(id, expr) {
  let m = cast.find((c) => c.id === id), isNew = false;
  if (!m) {
    isNew = true;
    if (cast.length < 3) { m = { id }; cast.push(m); } else { m = cast.reduce((a, b) => (a.t <= b.t ? a : b)); m.id = id; }
  }
  m.expr = expr || "normal"; m.t = ++castTick;
  drawCast(id, false, isNew ? id : null);
}
function drawCast(active, all, fresh) {
  const box = $("#cast"), xs = CAST_X[cast.length] || [];
  while (box.children.length > cast.length) box.lastChild.remove();
  cast.forEach((c, i) => {
    let img = box.children[i];
    if (!img) { img = el("img"); img.alt = ""; box.appendChild(img); }
    const key = c.id + "/" + c.expr;
    if (img.dataset.key !== key) {
      const same = (img.dataset.key || "").split("/")[0] === c.id;
      img.onerror = () => { img.onerror = null; img.src = spriteSrc(c.id); };
      img.src = spriteSrc(c.id, c.expr); img.dataset.key = key;
      placeSprite(img, c.id, 660, 262, 720);
      img.classList.remove("in", "pop"); void img.offsetWidth; img.classList.add(same ? "pop" : "in");
    }
    img.style.left = xs[i] + "%"; clipSprite(img, xs[i]);
    img.classList.toggle("spk", c.id === active);
    img.style.zIndex = c.id === active ? 3 : 1;
  });
  box.classList.toggle("on", cast.length > 0);
}
function setSprite(id, expr) {
  const box = $("#sprite"), img = $("#spriteImg");
  if (!id) { box.classList.remove("on"); curSprite = ""; clearCast(); return; }
  const key = id + "/" + expr;
  if (key === curSprite) { box.classList.remove("dim"); return; }
  const changed = !curSprite || curSprite.split("/")[0] !== id;
  img.onerror = () => { img.onerror = null; img.src = spriteSrc(id); };
  img.src = spriteSrc(id, expr);
  placeSprite(img, id, 818, 232, 720, 50);
  box.classList.remove("pop", "enter", "dim"); void box.offsetWidth;
  box.classList.add("on", changed ? "enter" : "pop");
  curSprite = key;
}
function faceEl(id, D) {
  const f = el("span", "face"); const c = CHARS[id];
  f.style.width = f.style.height = D + "px"; f.style.setProperty("--c", c.color);
  const fc = FACE[id];
  if (fc) {
    const W = D / fc[2], H = W * 1368 / 936;
    f.style.backgroundImage = `url(${spriteSrc(id)})`;
    f.style.backgroundSize = `${W}px ${H}px`;
    f.style.backgroundPosition = `${-(fc[0] * W - D / 2)}px ${-(fc[1] * H - D / 2)}px`;
  }
  return f;
}
/* 知らせ（絵の上のふちに、少しのあいだ出る一行）。置き場所は、出すたびに決める（Ver 2.56。前は、いつも絵のまんなかの上で、右上のボタンに重なっていた）：
   右は、右上のボタン（探索のとき）か、相手の心拍の表示（対決のとき）の手前まで。おさまらない長さは、2行に折る。確信の表示が出ていれば、その下。
   左上の「記録しました」は、知らせのあいだ引っこめる。重ねる画面（事件簿・館内図・記録など）が開いているあいだは、出さない（book.css） */
function placeToast() {
  const t = $("#toast"), hudOn = !$("#hud").classList.contains("off"), bpmOn = $("#bpm").classList.contains("on");
  const L = 108, R = (hudOn ? $("#hudBtns").offsetLeft : bpmOn ? $("#bpm").offsetLeft : 1262) - 16;
  t.style.left = (L + R) / 2 + "px"; t.style.maxWidth = (R - L) + "px"; t.style.top = $("#life").classList.contains("on") ? "84px" : "";
}
/* 知らせが出ているあいだに、右上のボタン・心拍・確信の表示が出入りしたり、画面の大きさが変わったりしたら、置き直す */
const retoast = () => { if ($("#toast").classList.contains("on")) { placeToast(); setTimeout(placeToast, 220); } };   // 少しあとにも、もう一度（ボタンの大きさは、0.15 秒かけて変わる）
[$("#hud"), $("#bpm"), $("#life"), document.documentElement].forEach((e) => new MutationObserver(retoast).observe(e, { attributes: true, attributeFilter: ["class"] }));
addEventListener("resize", () => setTimeout(retoast, 0));
function toast(msg, ms = 1800) {
  const t = $("#toast"); t.innerHTML = kwHtml(msg);
  placeToast();
  $("#saved").classList.remove("on");
  t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), ms);
}
/* 探索の画面で出す知らせ：会話が始まっていたり、重ねる画面が開いていたりするあいだは待って、探索の画面に戻ってから出す */
function toastIdle(msg, ms) { const go = () => (mode !== "idle" || document.querySelector(".ov.on") ? setTimeout(go, 700) : toast(msg, ms)); go(); }
function flash(kind) {
  const f = $("#flash"); f.className = ""; void f.offsetWidth;
  if (kind === "white") f.classList.add("go");
}
async function fade() {
  const f = $("#flash"); f.className = "black"; void f.offsetWidth; f.classList.add("fadeout"); await sleep(skipMode ? 80 : 480);
  setSprite(null);
  setTimeout(() => { f.classList.remove("fadeout"); f.classList.add("fadein"); setTimeout(() => { f.className = ""; }, 650); }, 60);
}
function shake() { const a = $("#app"); a.classList.remove("shake"); void a.offsetWidth; a.classList.add("shake"); setTimeout(() => a.classList.remove("shake"), 500); }

/* ================================================================ 進める操作 */
function waitAdv() { return new Promise((r) => { advResolve = r; }); }
function doAdv() { if (typing) { skipType = true; return; } if (advResolve) { const r = advResolve; advResolve = null; r(); } }
$("#dlg").addEventListener("click", (e) => { if (e.target.closest("button") || e.target.closest(".pick.live")) return; doAdv(); });
$("#stage").addEventListener("click", () => { if (mode === "scene") doAdv(); });
$("#fx").addEventListener("click", doAdv);
addEventListener("keydown", (e) => {
  if (e.key === " " || e.key === "Enter") { if (mode === "scene" && !$("#logOv").classList.contains("on") && !$("#slotOv").classList.contains("on")) { e.preventDefault(); doAdv(); } }
  if (e.key === "Control" && !e.repeat) setSkip(true);
  if (e.key === "Escape") closeTopOverlay();
});
addEventListener("keyup", (e) => { if (e.key === "Control") setSkip(false); });
function setSkip(v) { skipMode = v; $("#btnSkip").classList.toggle("on", v); if (v) doAdv(); }
$("#btnSkip").addEventListener("click", (e) => { e.stopPropagation(); setSkip(!skipMode); });

/* ================================================================ 会話 */
/* 時間：S.clock は「1日目の0時からの分」。23:20（1400）に第一章が始まり、移動1回ごとに CLOCK_STEP 分進む。
   章ごとに上限（CLOCK_CAPS）があり、そこで止まる。第四章（6:00〜）だけは 7:20 を過ぎると時間切れ */
const clockMin = () => S.clock || CLOCK_START;
const leftMin = () => Math.max(0, CLOCK_POLICE - clockMin());
const hmText = (m) => { m = ((m % 1440) + 1440) % 1440; return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0"); };
function parseClock(v) { if (typeof v === "number") return v; const [h, m] = v.split(":").map(Number); return (h < 12 ? 1440 : 0) + h * 60 + m; }
function setClock(v) { S.clock = Math.max(has("ch1") ? clockMin() : 0, parseClock(v)); syncWrist(); if (mode === "idle") drawClock(); }
function chapterCap() { for (const [c, cap] of CLOCK_CAPS) if (cond(c)) return cap; return Infinity; }
function advanceClock() {
  if (!has("ch1")) return null;
  S.clock = Math.min(Math.max(chapterCap(), clockMin()), clockMin() + CLOCK_STEP);
  if (has("ch4") && !has("gathered") && S.clock >= CLOCK_LIMIT) return "timeout";
  let msg = null;
  while ((S.warn || 0) < CLOCK_WARN.length && S.clock >= CLOCK_WARN[S.warn || 0][0]) { msg = CLOCK_WARN[S.warn || 0][1]; S.warn = (S.warn || 0) + 1; }
  return msg;
}
function drawClock() {
  const m = clockMin(), l = leftMin();
  $("#clock").style.setProperty("--night", has("ch1") ? Math.max(0, Math.min(1, (m - CLOCK_START) / (CLOCK_POLICE - CLOCK_START))).toFixed(3) : 0);   // 夜の進み（23:20 → 警察の着く 7:30）
  $("#clockNow").textContent = hmText(m);
  $("#clockLeft").textContent = has("ch1") ? "警察の到着まで " + (l >= 60 ? Math.floor(l / 60) + "時間" + (l % 60 ? l % 60 + "分" : "") : l + "分") : CLOCK_PRE;
  $("#clock").classList.toggle("hurry", has("ch4") && l <= 40);
  $("#clock").classList.toggle("pre", !has("ch1"));
}
/* 台本の中の @now（今の時刻）・@left（残り時間）・@acc（名指しした相手）を置きかえる */
function fillText(t) {
  t = nameFill(t);
  if (t.indexOf("@") < 0) return t;
  const m = ((clockMin() % 1440) + 1440) % 1440, l = leftMin();
  return t.replace(/@now/g, Math.floor(m / 60) + "時" + (m % 60 ? String(m % 60).padStart(2, "0") + "分" : ""))
    .replace(/@left/g, "あと" + (l >= 60 ? Math.floor(l / 60) + "時間" + (l % 60 ? l % 60 + "分" : "") : l + "分"))
    .replace(/@acc/g, S.accused ? CHARS[S.accused].name.replace(" ", "") : "");
}
/* 最後の行に1〜3文字だけ残る折り返しを直す。
   文字の並ぶ幅を少しずつせばめて、行数を増やさずに、最後の行が4文字以上になる幅をさがす */
const LAST_MIN = 4;
function lineShape(tx, spans) {
  const lh = parseFloat(getComputedStyle(tx).lineHeight) || 45, top0 = spans[0].offsetTop;
  const rows = spans.map((s) => Math.round((s.offsetTop - top0) / lh)), last = rows[rows.length - 1];
  return { lines: last + 1, tail: rows.filter((r) => r === last).length };
}
function fitLines(tx, spans) {
  tx.style.paddingLeft = tx.style.paddingRight = "";
  if (spans.length < 2) return;
  const base = lineShape(tx, spans);
  if (base.lines < 2 || base.tail >= LAST_MIN) return;
  const both = tx.classList.contains("narr");   // 地の文はまん中ぞろえなので、左右を同じだけせばめる
  for (let pad = 8; pad <= 300; pad += 8) {
    tx.style.paddingRight = pad + "px"; if (both) tx.style.paddingLeft = pad + "px";
    const now = lineShape(tx, spans);
    if (now.lines > base.lines) break;
    if (now.tail >= LAST_MIN) return;
  }
  tx.style.paddingLeft = tx.style.paddingRight = "";
}
async function showLine(line, opt = {}) {
  const p = parseLine(fillText(line)), ch = CHARS[p.who] || CHARS.n;
  const dlg = $("#dlg"), tx = $("#dlgText"), np = $("#namePlate");
  $("#stage").classList.add("scene"); dlg.classList.add("on");
  $("#hud").classList.add("off"); $("#actions").classList.add("off"); $("#idleTip").classList.add("off");
  if (p.expr === "normal" && standExpr(p.who)) p.expr = standExpr(p.who);   // 表情の指定がないせりふ：事件のあとは沈んだ顔
  if (isGroupBg(bgNow)) { if (curSprite || cast.length) setSprite(null); }   // 全員の一枚絵のあいだは、立ち絵を重ねない
  else if (cast.length) { if (!ch.noSprite) castSpeak(p.who, p.expr); else drawCast(null); }
  else if (!ch.noSprite) setSprite(p.who, p.expr); else if (curSprite) $("#sprite").classList.toggle("dim", p.who === "me" || p.who === "n");
  dlg.style.setProperty("--c", ch.color || "#8b8378");
  // 名前は左の黒い札に縦書き。長い名前は、字を小さくしておさめる
  const nm = (ch.name || "").replace(" ", "").length > 7 ? (ch.short || ch.name) : (ch.name || ""), nt = $("#nameText");
  np.classList.toggle("none", p.who === "n"); nt.textContent = nm; nt.style.fontSize = Math.min(27, Math.floor(158 / Math.max(1, nm.length))) + "px";
  drawRunHead();
  tx.className = p.who === "n" ? "narr" : (p.who === "me" && p.text.startsWith("（") ? "mono" : "");
  const { frag, spans } = buildText(p.text);
  tx.innerHTML = ""; tx.appendChild(frag); fitLines(tx, spans);
  $("#dlgNext").classList.remove("on");
  if (!opt.instant) log.push({ who: p.who, text: plain(p.text) });
  if (log.length > 300) log.shift();
  if (opt.instant || skipMode) spans.forEach((s) => s.classList.add("on"));
  else {
    typing = true; skipType = false; let kwOn = false;
    for (let i = 0; i < spans.length; i++) {
      if (skipType) break;
      spans[i].classList.add("on");
      const isKw = spans[i].classList.contains("kw");
      if (isKw && !kwOn) Snd.sfx("kw"); kwOn = isKw;
      if (i % 3 === 0) Snd.sfx("blip");
      const c = spans[i].textContent;
      await sleep("。、！？…―".includes(c) ? textSpeed * 2.6 : textSpeed);
    }
    spans.forEach((s) => s.classList.add("on")); typing = false;
  }
  return tx;
}
async function say(line) {
  if (skipMode && !turbo && !isRead(line)) { setSkip(false); toast("ここから先は、まだ読んでいない", 1500); }   // 早送りは、読んだことのある文章だけ（Ver 2.54）
  await showLine(line);
  markRead(line);
  if (skipMode) { await sleep(45); return; }
  $("#dlgNext").classList.add("on");
  await waitAdv();
}
/* 気になる言葉を選ばせる行 */
async function sayPick(c) {
  setSkip(false);
  const done = {}; let first = true;
  for (;;) {
    const tx = await showLine(c.l, { instant: !first }); first = false;
    $("#pickTip").classList.add("on");
    const picks = [...tx.querySelectorAll(".pick")];
    const k = await new Promise((res) => {
      picks.forEach((p) => {
        if (done[p.dataset.k]) { p.classList.add("done"); return; }
        p.classList.add("live");
        p.onclick = (e) => { e.stopPropagation(); Snd.sfx("tes"); res(p.dataset.k); };
      });
      if (done[c.ok]) { $("#dlgNext").classList.add("on"); $("#pickTip").classList.remove("on"); advResolve = () => res(null); }
    });
    advResolve = null; $("#pickTip").classList.remove("on");
    if (k === null) break;
    done[k] = true;
    await run(c.picks[k]);
    if (picks.every((p) => done[p.dataset.k])) break;
  }
}
let dlgShutAt = -1e9;   // 本文の帯を閉じた時刻（drawChars が、帯が消えきるまで人物を出さないために使う）
function endDialogue() {
  if ($("#dlg").classList.contains("on")) dlgShutAt = performance.now();
  $("#dlg").classList.remove("on"); $("#stage").classList.remove("scene"); setSprite(null);
  $("#pickTip").classList.remove("on");
}
/* 柱：会話のあいだ、左の余白に小さく入れる題と章の名（S.chap は章の扉を出したときに覚える） */
function drawRunHead() {
  const t = GAME_TITLE + (S && S.chap ? "　　" + S.chap : ""), r = $("#runHead");
  if (r.dataset.t !== t) { r.dataset.t = t; r.textContent = t; }
}
/* 手首のバンド：犯人当てのあいだ、主人公が着けているバンドの数字。本文の帯の上の罫が、その速さで脈を打つ。
   台本の { wrist: 78 } で数字を変え、{ wrist: 0 } で外す（罫は、ただの一本の線にもどる） */
const WRIST_BEAT = "h30l6-5 6 5h14l5 4 7-17 9 30 6-17h14l8-6 9 6h56";   // 1拍ぶん（幅160）の波形
let wristLast = 76;
/* { wrist: 1 } は「着けている」。数字は、そのバンドの記録（HR[WRIST_REC]）の、いまの時刻の値をそのまま出す（＝画面の数字と、朝に見る記録は、かならず一致する）。
   { wrist: 78 } のように数を書くと、その数字で固定（思い出す場面用） */
function setWrist(n) { if (S) S.wrist = n || 0; syncWrist(); }
function syncWrist() {
  const n = S && S.wrist ? (S.wrist > 1 ? S.wrist : (HR[WRIST_REC].v[clockMin()] || wristLast)) : 0;
  const w = $("#wrist"), on = !!n;
  if (on !== w.classList.contains("on")) { w.classList.toggle("on", on); $("#wristPath").setAttribute("d", on ? "M0 20" + WRIST_BEAT.repeat(9) : "M0 20H1440"); }
  $("#clock").classList.toggle("wr", on);
  if (on) { wristLast = n; w.style.setProperty("--beat", (60 / n).toFixed(2) + "s"); $("#clock").style.setProperty("--beat", (60 / n).toFixed(2) + "s"); $("#wristNum").textContent = n; $("#wristIdle").textContent = n; }
}

/* ================================================================ 台本を進める */
/* 台本のどこを読んでいるかを覚えておく（会話の途中でも、その場所から再開できるように）。
   SCENE_PATH：台本の配列 → その場所の名前（例 "SCENES.prologue"、"HS.music.piano"）。いちばん外側の場面だけを追う */
const SCENE_PATH = new Map();
(function walk(o, path, depth) {
  if (!o || typeof o !== "object" || depth > 8) return;
  if (Array.isArray(o)) SCENE_PATH.set(o, path);
  Object.keys(o).forEach((k) => walk(o[k], path + "." + k, depth + 1));
})({ SCENES, HS, TOPICS, PRESENT, DSCENE, AUTO }, "", 0);
function sceneAt(path) { let o = { SCENES, HS, TOPICS, PRESENT, DSCENE, AUTO }; for (const k of path.split(".").slice(1)) { if (o == null) return null; o = o[k]; } return Array.isArray(o) ? o : null; }
let runDepth = 0, gotoScene = null;   // gotoScene：{ goto: "場面名" } で、いまの場面を打ち切って、その場面へ移る（途中の記録が効くよう、いちばん外側で流す）
async function run(script, from = 0) {
  runDepth++;
  try {
    const path = runDepth === 1 ? SCENE_PATH.get(script) : null;
    for (let i = from; i < script.length; i++) {
      if (path && S.started && !S.bonus) {
        S.at = { p: path, i, bg: bgNow, snd: Snd.state, snow: $("#stage").classList.contains("snow"), dark: $("#stage").classList.contains("dark"), cast: cast.map((c) => c.id), bpm: bpmNow };
        save(true);      // 1行ごとに、しるしを出さずに記録する
      }
      await step(script[i]); if (S.ended || gotoScene) return;
    }
  } finally { runDepth--; }
}
async function step(c) {
  if (typeof c === "string") return say(c);
  if (c.l) return sayPick(c);
  if (c.if !== undefined) return run(cond(c.if) ? (c.do || []) : (c.else || []));
  if (c.bg) { ["#chars", "#hs"].forEach((i) => { $(i).innerHTML = ""; }); if (isGroupBg(c.bg)) setSprite(null); return setBg(c.bg); }
  if (c.bgm) return Snd.bgm(c.bgm);
  if (c.sfx) return Snd.sfx(c.sfx);
  if (c.hide) return setSprite(null);
  if (c.cast) return c.cast.length ? setCast(c.cast) : clearCast();
  if (c.flag) { S.flags[c.flag] = 1; return; }
  if (c.unflag) { delete S.flags[c.unflag]; return; }
  if (c.goto) { gotoScene = c.goto; return; }
  if (c.clock) return setClock(c.clock);
  if (c.loc) { S.loc = c.loc; return; }
  if (c.snow !== undefined) { $("#stage").classList.toggle("snow", !!c.snow); return; }
  if (c.bpm !== undefined) return setBpm(c.bpm, c.who);
  if (c.wrist !== undefined) return setWrist(c.wrist);
  if (c.overlay) return askOverlay(c.overlay);
  if (c.challenge) return challengeCard(c.challenge);
  if (c.hr) return showDoc(hrDocHtml(c.hr));
  if (c.cpclear) { S.cp = null; S.cpSt = null; return; }
  if (c.ev) return getEvidence(c.ev, c.stage);
  if (c.tes) return getTestimony(c.tes);
  if (c.fx) return doFx(c.fx);
  if (c.chapter) return chapterCard(c.chapter);
  if (c.choice) return choice(c.q || null, c.choice.map((o) => o.x)).then((i) => run(c.choice[i].do || []));
  if (c.doc) return showDoc(docHtml(c.doc));
  if (c.sheet) return showDoc(c.sheet);          // 証拠品ではない、その場かぎりの図
  if (c.img) return showDoc(`<div class="bigimg" style="background-image:url(img/item/${c.img}.jpg${IMG_V})"></div>`);
  if (c.call) {
    if (c.call.startsWith("_topic:")) { const [, w, id] = c.call.split(":"); const t = TOPICS[w].find((x) => x.id === id); S.readT[w + "." + id] = 1; return run(t.s); }
    return run(SCENES[c.call]);
  }
  if (c.cut) return cutIn(c.cut);
  if (c.life) { lifeOn = c.life === "on"; lifeN = 5; if (c.out) S.lifeOut = c.out; drawLife(); return; }
  if (c.checkpoint) { S.cp = c.checkpoint; S.cpSt = { bg: bgNow, life: lifeOn, bpm: bpmNow, snd: Snd.state, dark: $("#stage").classList.contains("dark") }; save(); return run(SCENES[c.checkpoint]); }
  if (c.recon) return reconScene(c.recon);
  if (c.dark !== undefined) { $("#stage").classList.toggle("dark", !!c.dark); return; }
  if (c.present) return askPresent(c.present);
  if (c.quiz) return askQuiz(c.quiz);
  if (c.accuse) return askAccuse(c.accuse);
  if (c.deduce) return deduceFx(c.deduce, c.a, c.b);
  if (c.end) { S.ended = c.end === 1 ? "true" : c.end; return; }
}
async function doFx(name) {
  if (name === "thunder") { Snd.sfx("thunder"); flash("white"); shake(); await sleep(skipMode ? 50 : 500); }
  else if (name === "found") { Snd.sfx("found"); flash("white"); shake(); await sleep(skipMode ? 50 : 500); }   // 死体発見（Ver 3.21、ys さんの音。雷と同じ光と揺れ）
  else if (name === "shake") { Snd.sfx("thud"); shake(); await sleep(skipMode ? 50 : 300); }
  else if (name === "flash") { flash("white"); await sleep(200); }
  else if (name === "fade") await fade();
  else if (name === "blackout") { Snd.sfx("lightoff"); $("#stage").classList.add("blackout"); await sleep(skipMode ? 60 : 1500); }
  else if (name === "lighton") { $("#stage").classList.remove("blackout"); flash("white"); await sleep(200); }
  else if (name === "heart") { Snd.sfx("heart"); await sleep(skipMode ? 50 : 700); }
}

/* 場面をひとつ流して、終わったら元の画面へ */
/* 押しまちがいを防ぐ：画面が入れかわった直後の少しのあいだ、新しく出た押すものを押せなくする（Ver 2.53。book.css の #app.g-idle・#app.g-dlg）。
   会話を送る連打で、探索に戻ったとたんに札・印・人物を押してしまう、その逆に、会話が始まったとたんに会話の札を押してしまう、のを防ぐ */
function guardTap(cls, ms = 400) { const a = $("#app"); a.classList.add(cls); clearTimeout(guardTap[cls]); guardTap[cls] = setTimeout(() => a.classList.remove(cls), ms); }
async function play(script, then, from) {
  mode = "scene"; closeMenu(); guardTap("g-dlg");
  ["#hud", "#actions", "#idleTip"].forEach((i) => $(i).classList.add("off"));
  await run(script, from || 0);
  while (gotoScene && !S.ended) { const g = gotoScene; gotoScene = null; await run(SCENES[g]); }
  gotoScene = null;
  setSkip(false);
  if (S.ended) return showEnding();
  await checkAuto();
  endDialogue(); mode = "idle"; guardTap("g-idle");
  if (then) then(); else idle();
}
async function checkAuto() {
  for (let again = true; again;) {
    again = false;
    for (const a of AUTO) if (!S.auto[a.id] && cond(a.c)) { S.auto[a.id] = 1; await run(a.s); again = true; }
  }
}

/* ================================================================ 入手の演出 */
async function fxPanel(node, minMs = 350) {
  const fx = $("#fx"); fx.innerHTML = ""; fx.appendChild(node); fx.classList.add("block");
  setSkip(false);
  await sleep(minMs); await waitAdv();
  fx.classList.remove("block"); fx.innerHTML = "";
}
async function getEvidence(id, stage) {
  const e = EVID[id], st = stage || 0, isNew = !has(id);
  if (!isNew && (S.evStage[id] || 0) >= st) return;
  if (isNew) { S.ev.push(id); S.flags[id] = 1; }
  S.evStage[id] = st; S.fresh[id] = 1; markNoteNew();
  Snd.sfx("get");
  const lab = e.tool ? "道具" : (isNew ? "証拠品" : "証拠品　――　新しくわかったこと");
  const n = el("div", "get" + (e.tool ? " tool" : "") + (isNew ? "" : " up"),
    `<div class="card"><div class="pic" style="background-image:url(img/item/${e.img}.jpg${IMG_V})"></div>
     <div class="txt"><span class="lab">${lab}</span><h2>${e.name}</h2><p>${kwHtml(e.stages[st])}</p></div><i class="seal">${isNew ? "入手" : "追記"}</i></div><div class="tap">押すと進む</div>`);
  await fxPanel(n, 500);
}
async function getTestimony(id) {
  if (has(id)) return;
  const t = TESTI[id], c = CHARS[t.who];
  S.tes.push(id); S.flags[id] = 1; S.fresh[id] = 1; markNoteNew();
  Snd.sfx("tes");
  const n = el("div", "tesfx", `<div class="strip"><div class="fc"></div><div><span class="lab">証言</span>
    <h2>${t.name}<small>${c.name}</small></h2><p>「${kwHtml(t.text)}」</p></div><i class="seal">記録</i></div><div class="tap">押すと進む</div>`);
  n.querySelector(".fc").appendChild(faceEl(t.who, 150));
  await fxPanel(n, 400);
}
async function chapterCard(c) {
  Snd.sfx("chapter");
  if (S && !S.bonus) S.chap = c.no + "　" + c.title;
  const n = el("div", "chap", `<div class="in"><div class="no">${c.no}</div><h2 style="font-size:${Math.min(66, Math.floor(440 / c.title.length))}px">${c.title}</h2><div class="ln"></div></div>`);
  const fx = $("#fx"); fx.innerHTML = ""; fx.appendChild(n); fx.classList.add("block");
  endDialogue(); $("#hud").classList.add("off"); $("#actions").classList.add("off");
  let over = false;       // 時間切れのあとで、クリック待ちを作ってしまわないように
  await Promise.race([sleep(skipMode ? 500 : 3000), sleep(900).then(() => (over ? null : waitAdv()))]);
  over = true; advResolve = null; n.classList.add("out"); await sleep(450);
  fx.classList.remove("block"); fx.innerHTML = "";
}
async function cutIn(text) {
  Snd.sfx("cut"); flash("white"); shake();
  const n = el("div", "cut", `<div class="bar"></div><b>${text}</b>`);
  const fx = $("#fx"); fx.innerHTML = ""; fx.appendChild(n);
  await sleep(1300); fx.innerHTML = "";
}
/* 書類の中身。EVID の doc は、文字列か、いまの段階を受け取って文字列を返す関数 */
function docHtml(id) { const d = EVID[id].doc; return typeof d === "function" ? d(S.evStage[id] || 0) : d; }
/* 紙の中の行が、紙の幅からはみ出さないようにする（Ver 2.44）。行は折り返さない書きかた（.row は nowrap）が多いので、
   はみ出したぶんだけ紙を広げる。ページの幅（1180px）を超えるときは、字を小さくしておさめる。高さも、ページに入らなければ字を小さくする */
function fitPaper(o) {
  o.querySelectorAll(".paper, .hr-doc").forEach((p) => {
    for (let i = 0; i < 3; i++) {
      const over = p.scrollWidth - p.clientWidth;
      if (over <= 1) break;
      p.style.width = Math.min(1180, p.offsetWidth + over + 8) + "px";
    }
    let fs = parseFloat(getComputedStyle(p).fontSize);
    for (let i = 0; i < 12 && (p.scrollWidth - p.clientWidth > 1 || p.offsetHeight > 690) && fs > 13; i++) { fs -= 1; p.style.fontSize = fs + "px"; }
  });
}
/* スマホの画面では、紙や写真を、ページに入るところまで大きくして出す（最大 1.4 倍。Ver 2.50）。下の「押すと閉じる」にかからない高さまで */
function zoomPaper(o) {
  const p = o.firstElementChild; if (!p || p.classList.contains("doc-tip")) return;
  p.style.zoom = "";
  if (!document.documentElement.classList.contains("phone")) return;
  const z = Math.min(1.4, 1230 / p.offsetWidth, 640 / p.offsetHeight);
  if (z > 1.02) p.style.zoom = z.toFixed(3);
}
function showDoc(html) {
  return new Promise((res) => {
    const o = $("#docOv"); o.innerHTML = html + '<div class="doc-tip">押すと閉じる</div>'; o.classList.add("on"); Snd.sfx("open"); fitPaper(o); zoomPaper(o);
    o.onclick = () => { o.classList.remove("on"); o.onclick = null; Snd.sfx("close"); res(); };
  });
}

/* ================================================================ 選択肢 */
function choice(q, opts) {
  return new Promise((res) => {
    setSkip(false);
    const box = $("#choices"); box.innerHTML = q ? `<div class="q">${kwHtml(q)}</div>` : "";
    opts.forEach((x, i) => {
      const b = el("button", "ch", `<span>${kwHtml(x)}</span>`); b.style.animationDelay = i * 0.07 + "s";
      b.onmouseenter = () => Snd.sfx("hover");
      b.onclick = () => { Snd.sfx("click"); box.classList.remove("on"); res(i); };
      box.appendChild(b);
    });
    box.classList.add("on");
  });
}

/* ================================================================ 最後の推理：問い */
function drawLife() {
  const l = $("#life"); l.classList.toggle("on", lifeOn);
  l.innerHTML = "<b>確信</b>" + [0, 1, 2, 3, 4].map((i) => `<i class="${i < lifeN ? "" : "lost"}"></i>`).join("");
}
async function wrongAnswer(q, tries) {
  S.mistakes++; lifeN--; Snd.sfx("life"); shake(); drawLife();
  $("#life").classList.add("hit"); setTimeout(() => $("#life").classList.remove("hit"), 450);
  await run(q.wrong || ["me: （……違う。もう一度、考え直そう）"]);
  if (lifeN <= 0) await run(SCENES[S.lifeOut || "end_lifeout"]);   // 確信が尽きた → その場面に応じた結末（{ life: "on", out: "場面名" } で決める）
  else if (tries >= 2 && q.hint) await run(["fuka/think: （柊くん。" + q.hint + "）"]);
}
async function askPresent(q) {
  for (let tries = 1; ; tries++) {
    endDialogue(); $("#hud").classList.add("off");
    const id = await openNote({ select: true, q: q.q, force: true });
    if (q.ok.some((o) => o.split("@")[0] === id && okItem(o))) { Snd.sfx("ok"); return; }
    await wrongAnswer(q, tries);
    if (S.ended) return;
  }
}
async function askQuiz(q) {
  for (let tries = 1; ; tries++) {
    const i = await choice(q.q, q.opts);
    if (i === q.ok) { Snd.sfx("ok"); return; }
    await wrongAnswer(q, tries);
    if (S.ended) return;
  }
}
async function askAccuse(q) {
  for (let tries = 1; ; tries++) {
    endDialogue();
    const id = await new Promise((res) => {
      const o = $("#accuseOv"); o.innerHTML = `<div class="ov-q"><span>${q.q}</span></div><div id="accGrid"></div>`;
      const list = q.list || SUSPECTS;
      list.forEach((s, i) => {
        const c = CHARS[s], b = el("button", "acc", `<img src="${spriteSrc(s, standExpr(s))}" alt=""><b><span>${c.name}</span></b>`);
        const im = b.querySelector("img"); placeSprite(im, s, 560, 138, 406);   // 札（高さ 410、枠 2px）の下で切り落とす（Ver 3.16。図版と同じすり抜けを防ぐ）
        if (list.length > 5) { b.style.width = Math.floor((1190 - 14 * (list.length - 1)) / list.length) + "px"; b.querySelector("b").style.fontSize = "17px"; }
        b.style.setProperty("--c", c.color); b.style.animationDelay = i * 0.08 + "s";
        b.onmouseenter = () => Snd.sfx("hover");
        b.onclick = () => { o.classList.remove("on"); res(s); };
        o.querySelector("#accGrid").appendChild(b);
      });
      o.classList.add("on");
    });
    if (id === q.ok) { Snd.sfx("ok"); return; }
    if (q.soft) { await wrongAnswer(q, tries); if (S.ended) return; continue; }   // 第二幕の指名は、ふつうの誤答として扱う
    // まちがった相手：相棒が止める。それでも押し通すと、結末「誤認」
    S.accused = id;
    await run(q.wrong || []);
    if (tries >= 2 && q.hint) await run(["fuka/think: （柊くん。" + q.hint + "）"]);
    const go = await choice(CHARS[id].name.replace(" ", "") + "を、犯人として名指しする？", ["考え直す", "それでも、この人が犯人だ"]);
    if (go === 1) { S.flags["acc_" + id] = 1; await run(SCENES.end_wrong); return; }
    S.accused = null;
  }
}

/* ================================================================ 探索（待ち受け） */
function objectiveText() { for (const [c, t] of OBJECTIVES) if (cond(c)) return t; return ""; }
function hintText() { for (const [c, t] of HINTS) if (cond(c)) return t; return "いまは、気になるところを自由に調べてみよう。"; }
function locChars(id) { return (LOCS[id].chars || []).filter((c) => cond(c.c)); }
function topicsOf(who) { return (TOPICS[who] || []).filter((t) => cond(t.c)); }
function locHasNew(id) {
  const L = LOCS[id];
  if (L.hs.some((h) => cond(h.c) && !S.seenHs[id + "." + h.id])) return true;
  return locChars(id).some((c) => topicsOf(c.id).some((t) => !S.readT[c.id + "." + t.id]));
}
/* 場所の背景。場面によって差しかえる絵（LOCS[場所].bgs＝[条件, 背景] の並び）があれば、そちらを使う */
function locBg(id) { const L = LOCS[id]; for (const [c, b] of L.bgs || []) if (cond(c)) return b; return L.bg; }
function idleBgm() { for (const [c, m] of IDLE_BGM) if (cond(c)) return m; return "explore"; }

function idle() {
  drawHintCount();   // Ver 3.38：相談の回数を、ボタンの札に
  mode = "idle"; endDialogue(); closeMenu(); S.at = null; save();
  const L = LOCS[S.loc];
  setBg(locBg(S.loc));
  $("#hud").classList.remove("off"); $("#actions").classList.remove("off"); $("#idleTip").classList.remove("off");
  $("#locSub").textContent = L.sub; $("#locName").textContent = L.name;
  const ot = objectiveText(), oe = $("#objText");
  if (oe.dataset.t !== ot) { oe.dataset.t = ot; oe.innerHTML = kwHtml(ot); const o = $("#objective"); o.classList.remove("flash"); void o.offsetWidth; o.classList.add("flash"); }
  drawClock();
  const rd = markThink(); S.dedTold = S.dedTold || {};
  // 話の食いちがいが新しく見つかったら、《再現》を見るよう知らせる
  const rcc = rcClashes().map(([, id]) => id); S.rcTold = S.rcTold || {};
  if (has("ch1") && rcc.some((id) => !S.rcTold[id]) && S.flags.tut_clock && !rd.some((id) => !S.dedTold[id])) { rcc.forEach((id) => { S.rcTold[id] = 1; }); setTimeout(() => toastIdle("話の合わない人がいる。《事件簿》の《再現》で確かめよう", 3600), 500); }
  if (rd.some((id) => !S.dedTold[id]) && S.flags.tut_clock) { rd.forEach((id) => { S.dedTold[id] = 1; }); setTimeout(() => toastIdle("手がかりがそろった。《事件簿》の《推理》で結べそうだ", 3600), 500); }
  if (has("ch1") && !S.flags.tut_clock) { S.flags.tut_clock = 1; setTimeout(() => toastIdle("夜は長い。警察の到着は、早くて《7時30分》", 4200), 900); }
  if (has("ch4") && !S.flags.tut_limit) { S.flags.tut_limit = 1; setTimeout(() => toastIdle("ここからは《移動》のたびに時間が減る。《7時20分》までに、皆を集めよう", 5200), 900); }
  const cs = locChars(S.loc);
  $("#actTalk").disabled = !cs.length; $("#actPresent").disabled = !cs.length || !(S.ev.length + S.tes.length);
  $("#actGather").classList.toggle("on", has("ready") && S.loc === GATHER_LOC);
  $("#idleTip").innerHTML = cs.length ? "<b>◉</b> 朱い印の場所を調べる　　人物を押すと、話せる" : "<b>◉</b> 朱い印の場所を調べる";
  drawRunHead();
  drawChars(); drawHotspots(); markNoteNew();
  Snd.bgm(idleBgm());
}
/* 会話や調べもののあと、同じ場所に戻るたびに描き直す。そのたびに登場の動き（16px 下から上がる）が走ると、人物が上へずれて見えるので、
   場所と顔ぶれが前と同じなら、動かさずに置く（Ver 2.55） */
let charsKey = "";
function drawChars() {
  const box = $("#chars"); box.innerHTML = "";
  const cs = locChars(S.loc), key = S.loc + ":" + cs.map((c) => c.id + "@" + c.x).join(","), still = key === charsKey;
  charsKey = key;
  // 帯が消えている途中（0.14秒待って0.2秒で消える。book.css の #dlg）に人物が出ると、薄い帯ごしに体が透けて、帯の上に重なって見える（Ver 3.14）。消えきってから出す
  const wait = Math.max(0, 360 - (performance.now() - dlgShutAt));
  cs.forEach((c) => {
    const ch = CHARS[c.id];
    const img = el("img", "lchar" + (still ? " still" : "")); img.src = spriteSrc(c.id, standExpr(c.id)); img.style.left = c.x + "%"; img.alt = ch.name; placeSprite(img, c.id, 610, 300, 720, c.x);
    if (wait && !still) img.style.animationDelay = wait + "ms";
    img.onclick = () => { Snd.sfx("click"); talkMenu(c.id); };
    const unread = topicsOf(c.id).some((t) => !S.readT[c.id + "." + t.id]);
    const tag = el("div", "lchar-tag", ch.name + (unread ? "<i>話がある</i>" : "")); tag.style.left = c.x + "%"; tag.style.setProperty("--c", ch.color);
    if (wait && !still) tag.style.animation = `enter .3s ease ${wait}ms both`;   // 名札も人物と同じときに出す
    box.appendChild(img); box.appendChild(tag);
  });
}
/* いまの目標で調べる印（「いま」の帯に書いてある所）は、一度調べても、灰色の小さな点にせず、朱い印のまま出す
   （Ver 3.24、ys さん「スマホ版では、調べる場所が画面内に無い」：調べたあとの灰色の点は、スマホでは見つけにくい） */
const HS_GOAL = { "lounge.lvote": "larp2&l_alive", "hall.box0": "pre_ok" };
function drawHotspots() {
  const a = $("#hs"); a.innerHTML = "";
  LOCS[S.loc].hs.forEach((h) => {
    if (!cond(h.c)) return;
    const key = S.loc + "." + h.id, goal = HS_GOAL[key] && cond(HS_GOAL[key]);
    const d = el("div", "hs" + (S.seenHs[key] && !goal ? " seen" : ""), `<span>${h.label}</span>`);
    d.style.cssText = `left:${h.x}%;top:${h.y}%;width:${h.w}%;height:${h.h}%`;
    d.onmouseenter = () => Snd.sfx("hover");
    d.onclick = (e) => { e.stopPropagation(); if (mode !== "idle") return; Snd.sfx("click"); S.seenHs[key] = 1; play(HS[key] || ["n: 特に変わったところはない。"]); };
    a.appendChild(d);
  });
  placeHsTags();
}
/* 印の名前の札（丸に指を置くと出る）を、絵の外・左下の案内・人物の名札に重ならないように置く（Ver 2.55）。
   ふつうは丸の下。そこが絵の下からはみ出す・案内や名札にかかるときは、丸の上。上もふさがっていれば、丸の横。左右は、絵の中におさまるように寄せる */
function placeHsTags() {
  const P = $("#plate").getBoundingClientRect(), k = P.width / 1280, m = 4 * k, tip = $("#idleTip"), boxes = [];
  if (!P.width) return;
  if (tip.textContent.trim()) { const g = document.createRange(); g.selectNodeContents(tip); boxes.push(g.getBoundingClientRect()); }
  document.querySelectorAll("#chars .lchar-tag").forEach((t) => boxes.push(t.getBoundingClientRect()));
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  document.querySelectorAll("#hs .hs").forEach((h) => {
    const s = h.querySelector("span"); s.style.marginLeft = ""; h.classList.remove("up", "side", "lside");
    let r = s.getBoundingClientRect();
    const dx = r.left < P.left + m ? P.left + m - r.left : r.right > P.right - m ? P.right - m - r.right : 0;
    if (dx) { s.style.marginLeft = dx / k + "px"; r = s.getBoundingClientRect(); }
    const low = r.bottom > P.bottom - m;
    if (low || boxes.some((b) => hit(r, b))) {
      h.classList.add("up");
      const u = s.getBoundingClientRect();
      if (u.top < P.top + m || boxes.some((b) => hit(u, b))) {   // 上もふさがっているなら、丸の右どなり。そこもだめなら左どなり。それもだめなら、もとの下（下が絵の外なら上）
        const ok = (c) => { h.classList.remove("up", "side", "lside"); s.style.marginLeft = ""; h.classList.add(c); const v = s.getBoundingClientRect(); return v.left >= P.left + m && v.right <= P.right - m && !boxes.some((b) => hit(v, b)); };
        if (!ok("side") && !ok("lside")) { h.classList.remove("side", "lside"); if (dx) s.style.marginLeft = dx / k + "px"; if (low) h.classList.add("up"); }
      }
    }
  });
}
function setUV() { /* 今作にブラックライトは無い（前作の呼び出しを残すための空の関数） */ }

/* ---------- 話す */
/* 一覧が画面の下にはみ出さないように、実際の高さを測って詰める。
   ふつう → おさまらなければ字と間を小さく → それでもだめなら2列。いちばん下の「つきつける」「話を終える」を、かならず押せるようにする */
function menuFit() {   // 一覧は、本文の帯とおなじ紙に3列でならべ、下からのびる。高くなりすぎるとき（図版の上のほうまで隠すとき）は、行を詰める
  const m = $("#menu");
  m.classList.remove("tight");
  if (m.offsetHeight > 400) m.classList.add("tight");
}
function closeMenu() { $("#menu").classList.remove("on"); }
function pickPerson(cb) {
  const cs = locChars(S.loc);
  if (cs.length === 1) return cb(cs[0].id);
  const m = $("#menu"); m.style.removeProperty("--c"); m.innerHTML = '<div class="m-h"><b>誰に</b></div>'; mode = "menu";
  cs.forEach((c) => { const b = el("button", "mi", `<span>${CHARS[c.id].name}</span>`); b.onclick = () => { Snd.sfx("click"); cb(c.id); }; m.appendChild(b); });
  const x = el("button", "mi back", "<span>やめる</span>"); x.onclick = () => { Snd.sfx("close"); idle(); }; m.appendChild(x);
  m.classList.add("on"); menuFit(); $("#actions").classList.add("off");
}
function talkMenu(who) {
  if (mode !== "idle" && mode !== "menu") return;
  mode = "menu";
  const ch = CHARS[who], m = $("#menu");
  $("#stage").classList.add("scene"); setSprite(who, standExpr(who) || "normal"); $("#actions").classList.add("off"); $("#idleTip").classList.add("off");
  m.style.setProperty("--c", ch.color);
  m.innerHTML = `<div class="m-h"><b>${ch.name}</b></div>`;
  topicsOf(who).forEach((t, i) => {
    const key = who + "." + t.id, read = S.readT[key];
    const b = el("button", "mi " + (read ? "read" : "new"), `<span>${t.label}</span>`); b.style.animationDelay = i * 0.04 + "s";
    b.onmouseenter = () => Snd.sfx("hover");
    b.onclick = () => { Snd.sfx("click"); S.readT[key] = 1; const s = typeof t.s === "string" ? SCENES[t.s] : t.s; play(s, () => talkMenu(who)); };
    m.appendChild(b);
  });
  const p = el("button", "mi sp", "<span>証拠や証言を、示す</span>");
  p.onclick = () => { Snd.sfx("click"); presentTo(who); }; m.appendChild(p);
  const x = el("button", "mi back", "<span>話を終える</span>"); x.onclick = () => { Snd.sfx("close"); idle(); }; m.appendChild(x);
  m.classList.add("on"); menuFit();
}
async function presentTo(who) {
  closeMenu();
  const id = await openNote({ select: true, q: `${CHARS[who].name}に、何を示す？` });
  if (!id) return talkMenu(who);
  const P = PRESENT[who] || {};
  play(P[id] || P._ || ["n: 反応はなかった。"], () => talkMenu(who));
}
$("#actTalk").onclick = () => { Snd.sfx("click"); pickPerson(talkMenu); };
$("#actPresent").onclick = () => { Snd.sfx("click"); pickPerson(presentTo); };
$("#actGather").onclick = async () => {
  Snd.sfx("click"); mode = "menu"; $("#actions").classList.add("off");
  const i = await choice("全員をラウンジに集め、解決編を始める。", ["始める", "まだ調べる"]);
  if (i === 0) play(SCENES.showdown); else idle();
};

/* ---------- 相棒 */
// Ver 3.38：相談は3段。同じところで続けて相談するほど、くわしくなる（1＝問いかけ、2＝見る場所・人、3＝答え）。先へ進むと、また1段目から
function hintNow() {
  const rd = readyDeds();
  if (rd.length) {
    const rm = MYSTERIES.find((m) => rd.includes(m.solved) && cond(m.show)), q = rm ? "「" + rm.q + "」――" : "";
    return { key: "lead:" + rd.join(","), steps: [
      ["fuka/think: ……ねえ。いま持ってる手がかりの中に、同じことを言ってるもの同士、ない気がする？"],
      ["fuka/smile: " + q + "これ、いまなら解けると思う。《事件簿》の《推理》を開いて、どの手がかりとどの手がかりがつながるか、考えてみて。"],
      ["fuka/smile: 手がかりは、もうそろってるよ。《事件簿》の《推理》を開いてみて。" + (rm ? q + "これ、いまなら解けると思う。" : ""),
        "fuka/think: 手がかりをひとつ選ぶと、相手になるほうが朱く光るようにしておいたからね。"]] };
  }
  for (const h of HINTS) if (cond(h[0])) return { key: h[0], steps: h.length >= 4 ? [["fuka/think: " + h[2]], ["fuka/think: " + h[3]], ["fuka/think: " + h[1]]] : [["fuka/think: " + h[1]]] };
  return { key: "", steps: [["fuka/think: いまは、気になるところを自由に調べてみよう。"]] };
}
// 推理のページで「相手」を光らせるのは、練習（序章）のあいだと、相談の3段目まで聞いたときだけ
function hintGlow() { if (!has("ch1")) return true; const h = hintNow(); return h.steps.length > 1 && S.hintKey === h.key && (S.hintLv || 0) >= h.steps.length; }
function drawHintCount() { const e = $("#btnHint em"); if (e) { e.textContent = S.hints || ""; e.classList.toggle("on", (S.hints || 0) > 0); } }
$("#btnHint").onclick = () => {
  if (mode !== "idle") return;
  Snd.sfx("click");
  const h = hintNow(), n = h.steps.length;
  // Ver 3.41：もう一番くわしい段まで聞いたところで、また相談しても、ヒントは増えない → 回数に数えない（ys さん）
  const same = S.hintKey === h.key && (S.hintLv || 0) >= n;
  S.hintLv = S.hintKey === h.key ? Math.min((S.hintLv || 0) + 1, n) : 1; S.hintKey = h.key;
  const lead = h.steps[S.hintLv - 1].slice();
  if (same) return play(lead);
  S.hints++; drawHintCount();
  lead.push(`n: 〔相談 ${S.hints} 回目〕`);   // Ver 3.40：段の文は出さず（3.39）、相談の総合計の回数だけ出す（ys さん）
  // 雑談は事件のあと（ch1 から）だけ。[条件, 文] の形なら、その条件のときだけ出す（Ver 2.61。序章で事件のあとの話が出ていた）
  const chats = cond("ch1") ? FUKA_CHAT.filter((x) => typeof x === "string" || cond(x[0])).map((x) => (typeof x === "string" ? x : x[1])) : [];
  const chat = S.hints % 3 === 0 && chats.length ? chats[S.chat++ % chats.length] : null;
  play([...lead, ...(chat ? [chat] : [])]);
};

/* ---------- 移動 */
function openMap() {
  if (mode !== "idle") return;
  if (cond(MAP_LOCK)) { Snd.sfx("wrong"); toast(MAP_LOCK_MSG, 2600); return; }
  Snd.sfx("open");
  const o = $("#mapOv");
  o.innerHTML = `<div class="ov-h"><b>雪割荘　館内図</b></div><button class="ov-x">閉じる</button><div id="mapBody"><svg viewBox="0 0 960 560"></svg></div>
    <div id="mapLegend">行き先を押すと、そこへ移る<i></i>まだ調べていないこと・聞いていない話がある</div>`;
  const body = o.querySelector("#mapBody"), svg = o.querySelector("svg");
  MAP_BLOCKS.forEach((b) => { const d = el("div", "mblock", `<span>${b.name}</span>`); d.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`; body.appendChild(d); });
  svg.innerHTML = MAP_LINKS.filter(([a, b]) => cond(LOCS[a].c) && cond(LOCS[b].c)).map(([a, b]) => { const p = LOCS[a].map, q = LOCS[b].map; return `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}" stroke="#8b8378" stroke-width="2.5" stroke-dasharray="2 7" stroke-linecap="round"/>`; }).join("");
  Object.entries(LOCS).forEach(([id, L]) => {
    if (!cond(L.c)) return;
    const n = el("button", "mnode" + (id === S.loc ? " here" : "") + (L.name.length > 6 ? " long" : ""), `<b>${L.name}</b><small>${id === S.loc ? "現在地" : L.sub}</small>`);
    n.style.left = L.map[0] + "px"; n.style.top = L.map[1] + "px";
    if (locHasNew(id)) n.appendChild(el("i", "dot"));
    const fs = el("div", "faces"); locChars(id).forEach((c) => fs.appendChild(faceEl(c.id, 30))); n.appendChild(fs);
    n.onmouseenter = () => Snd.sfx("hover");
    n.onclick = async () => {
      o.classList.remove("on"); if (id === S.loc) return; Snd.sfx("step"); mode = "scene"; await fade(); S.loc = id;
      const msg = advanceClock();                         // 移動のたびに時間が進む
      if (msg === "timeout") return play(SCENES.end_timeout);
      setBg(locBg(id));
      play(msg ? [msg] : []);                             // 着いた場所で起きること（AUTO の「@場所」）があれば、ここで流れる
    };
    body.appendChild(n);
  });
  o.querySelector(".ov-x").onclick = () => { Snd.sfx("close"); o.classList.remove("on"); };
  o.classList.add("on");
}
$("#actMove").onclick = openMap;

/* ================================================================ 事件簿 */
let noteTab = "ev", noteSel = null, noteOpt = null, noteRes = null, pfSel = VICTIM, slots = [null, null], lgMsg = "";
const NOTE_TABS = [["ev", "証拠品"], ["tes", "証言"], ["pf", "人物"], ["rel", "相関図"], ["tl", "時系列"], ["rc", "再現"], ["hr", "心拍"], ["lg", "推理"]];
function markNoteNew() {
  const n = Object.keys(S.fresh).length, e = $("#noteNew");
  e.textContent = n; e.classList.toggle("on", n > 0);
}
function openNote(opt = {}) {
  return new Promise((res) => {
    noteOpt = opt; noteRes = res;
    if (opt.select && (noteTab !== "ev" && noteTab !== "tes")) noteTab = "ev";
    if (opt.tab) noteTab = opt.tab;
    Snd.sfx("open"); drawNote(); $("#noteOv").classList.add("on");
  });
}
function closeNote(val) { Snd.think(false); rcStop(); $("#noteOv").classList.remove("on"); const r = noteRes; noteRes = null; if (r) r(val || null); }
// Ver 3.36：事件簿を描き直しても、同じページのあいだは、各枠のスクロール位置をそのまま残す（選ぶたびに一番上へ戻っていた）
let noteDrawnTab = null;
function scrollKey(root, e) { const p = []; for (let n = e; n && n !== root; n = n.parentElement) p.push([...n.parentElement.children].indexOf(n)); return p.join("."); }
function scrollSave(root) { const m = new Map(); root.querySelectorAll("*").forEach((e) => { if (e.scrollTop || e.scrollLeft) m.set(scrollKey(root, e), [e.scrollTop, e.scrollLeft]); }); return m; }
function scrollLoad(root, m) {
  if (!m.size) return;
  const put = () => root.querySelectorAll("*").forEach((e) => { const v = m.get(scrollKey(root, e)); if (v) { e.scrollTop = v[0]; e.scrollLeft = v[1]; } });
  put(); requestAnimationFrame(put);   // 絵の読みこみで高さが変わっても、もう一度合わせる
}
function drawNote() {
  Snd.think(noteTab === "lg");   // 推理のページを開いているあいだは、考える曲
  rcStop();
  const o = $("#noteOv"), sel = noteOpt.select;
  const keep = o.classList.contains("on") && noteDrawnTab === noteTab ? scrollSave(o) : new Map();   // 開いた直後とページを替えたときは、一番上から
  noteDrawnTab = noteTab;
  o.innerHTML = (sel ? `<div class="ov-q"><span>${kwHtml(noteOpt.q)}</span></div>` : `<div class="ov-h"><b>事件簿</b></div>`) +
    (noteOpt.force ? "" : `<button class="ov-x">${sel ? "やめる" : "閉じる"}</button>`) + `<div id="noteWrap"><div id="noteTabs"></div><div id="notePage"><div class="npad"></div></div></div>`;
  const tabs = o.querySelector("#noteTabs");
  NOTE_TABS.forEach(([id, name]) => {
    if (sel && id !== "ev" && id !== "tes") return;
    if (id === "hr" && !has("hrdata")) return;
    if ((id === "tl" || id === "rc" || id === "rel") && !has("ch1")) return;
    const fresh = id === "ev" ? S.ev.some((x) => S.fresh[x]) : id === "tes" ? S.tes.some((x) => S.fresh[x]) : id === "lg" ? !sel && readyDeds().length > 0 : false;
    const b = el("button", "ntab" + (id === noteTab ? " on" : ""), `${name}<em class="${fresh ? "on" : ""}"></em>`);
    b.onclick = () => { Snd.sfx("click"); noteTab = id; drawNote(); }; tabs.appendChild(b);
  });
  const x = o.querySelector(".ov-x"); if (x) x.onclick = () => { Snd.sfx("close"); closeNote(null); };
  const pad = o.querySelector(".npad");
  if (!o.querySelector(".ntab.on")) { noteTab = "ev"; return drawNote(); }
  ({ ev: pageEv, tes: pageTes, pf: pagePf, rel: pageRel, tl: pageTl, rc: pageRc, hr: pageHr, lg: pageLg })[noteTab](pad);
  scrollLoad(o, keep);
}
function pageEv(pad) {
  if (!S.ev.length) { pad.innerHTML = '<div class="empty">まだ証拠品はない。現場を調べよう。</div>'; return; }
  const sel = noteOpt.select;
  const list = S.ev.filter((id) => !(sel && EVID[id].tool));
  if (!noteSel || !list.includes(noteSel)) noteSel = list[list.length - 1];
  const wrap = el("div", "ev-wrap"), grid = el("div", "ev-grid"), det = el("div", "ev-detail");
  const addSec = (title, ids) => {
    if (!ids.length) return;
    grid.appendChild(el("div", "ev-sec", title));
    ids.forEach((id) => {
      const e = EVID[id];
      const c = el("button", "evc" + (e.tool ? " tool" : "") + (id === noteSel ? " on" : ""), `<img src="img/item/${e.img}.jpg${IMG_V}" alt=""><b>${e.name}</b>` + (S.fresh[id] ? '<i class="nw">新</i>' : ""));
      c.onclick = () => { Snd.sfx("click"); noteSel = id; delete S.fresh[id]; markNoteNew(); drawNote(); };
      grid.appendChild(c);
    });
  };
  addSec("証拠品", list.filter((id) => !EVID[id].tool && !EVID[id].larp)); addSec("道具", list.filter((id) => EVID[id].tool)); addSec("犯人当て『脈のある死体』", list.filter((id) => EVID[id].larp));
  if (noteSel) {
    const e = EVID[noteSel], st = S.evStage[noteSel] || 0;
    delete S.fresh[noteSel];
    det.innerHTML = `<div class="pic" style="background-image:url(img/item/${e.img}.jpg${IMG_V})"></div><h3>${e.name}</h3><p>${kwHtml(e.stages[st])}</p><div class="ev-btns"></div>`;
    const btns = det.querySelector(".ev-btns");
    if (e.doc && st >= (e.docStage || 0)) { const b = el("button", "nbtn", "<span>よく見る</span>"); b.onclick = () => showDoc(docHtml(noteSel)); btns.appendChild(b); }
    if (!sel && e.use && st === (e.use.stage || 0) && (!e.use.tool || has(e.use.tool)) && cond(e.use.c) && mode !== "scene") {
      const b = el("button", "nbtn use", `<span>${e.use.label}</span>`);
      b.onclick = () => { Snd.sfx("click"); closeNote(null); play(SCENES[e.use.scene]); }; btns.appendChild(b);
    }
    if (sel) { const b = el("button", "nbtn hot", "<span>これを示す</span>"); b.onclick = () => { Snd.sfx("click"); closeNote(noteSel); }; btns.appendChild(b); }
  }
  wrap.appendChild(grid); wrap.appendChild(det); pad.appendChild(wrap);
}
function pageTes(pad) {
  if (!S.tes.length) { pad.innerHTML = '<div class="empty">まだ証言はない。関係者に話を聞こう。</div>'; return; }
  const sel = noteOpt.select;
  S.tes.forEach((id) => {
    const t = TESTI[id], c = CHARS[t.who];
    const d = el("div", "tes" + (sel ? " sel" : ""), `<div class="fc"></div><div><h4>${t.name}<small>${c.name}</small></h4><p>「${kwHtml(t.text)}」</p></div>` + (S.fresh[id] ? '<i class="nw">新</i>' : ""));
    d.style.setProperty("--c", c.color); d.querySelector(".fc").appendChild(faceEl(t.who, 62));
    if (sel) d.onclick = () => { Snd.sfx("click"); closeNote(id); };
    pad.appendChild(d); delete S.fresh[id];
  });
  markNoteNew();
}
function pagePf(pad) {
  const ids = PF_IDS.filter((id) => cond(CHARS[id].show));
  const wrap = el("div", "pf-wrap"), list = el("div", "pf-list"), main = el("div", "pf-main");
  ids.forEach((id) => {
    const c = CHARS[id], b = el("button", "pf-i" + (id === pfSel ? " on" : "")); b.style.setProperty("--c", c.color);
    b.appendChild(faceEl(id, 40)); b.appendChild(el("span", "", c.short)); b.onclick = () => { Snd.sfx("click"); pfSel = id; drawNote(); }; list.appendChild(b);
  });
  const c = CHARS[pfSel]; main.style.setProperty("--c", c.color);
  main.innerHTML = `<img class="pf-pic${pfSel === VICTIM && has("ch1") ? " gone" : ""}" src="${spriteSrc(pfSel)}" alt=""><div class="pf-txt"><span class="role">${c.role}</span><h3>${c.name}</h3><div class="kana">${c.kana}${c.height ? "　／　身長 " + c.height + "cm" : ""}</div><ul>` +
    c.profile.filter((p) => cond(p.c)).map((p) => `<li>${kwHtml(p.text)}</li>`).join("") + "</ul></div>";
  wrap.appendChild(list); wrap.appendChild(main); pad.appendChild(wrap);
}
function pageRel(pad) {
  const wrap = el("div"); wrap.id = "relWrap";
  let svg = '<svg id="relSvg" viewBox="0 0 900 500" style="position:absolute;left:0;top:0;margin:0">', labels = "";
  REL_EDGES.forEach((e) => {
    if (!cond(e.c)) return;
    let text = e.text, hot = false;
    (e.up || []).forEach((u) => { if (cond(u.c)) { text = u.text; hot = true; } });
    const [x1, y1] = REL_NODES[e.a], [x2, y2] = REL_NODES[e.b];
    const t = e.t || 0.5, mx = x1 + (x2 - x1) * t, my = y1 + (y2 - y1) * t;
    svg += `<line class="edge${hot ? " hot" : ""}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
    labels += `<div class="elabel${hot ? " hot" : ""}" style="left:${mx}px;top:${my}px">${text}</div>`;
  });
  // 線をぜんぶ描いてから、見出しを線の上に重ねる。見出しは紙色の地の札（字に紙色のふちを付けると、スマホではふちがとなりの字を削った。Ver 2.58）
  wrap.innerHTML = svg + "</svg>" + labels;
  Object.entries(REL_NODES).forEach(([id, [x, y]]) => {
    const c = CHARS[id], n = el("div", "rnode" + (id === VICTIM ? " victim" : "") + (id === "me" ? " me" : "")); n.style.left = x + "px"; n.style.top = y + "px"; n.style.setProperty("--c", c.color);
    const f = faceEl(id, id === VICTIM ? 92 : 70); if (id === "me") f.textContent = pname().mei.slice(0, 1); n.appendChild(f); n.appendChild(el("b", "", c.short || c.name)); wrap.appendChild(n);
  });
  pad.appendChild(wrap);
}
function pageTl(pad) {
  let h = '<table class="tl"><tr><th></th>' + TL_COLS.map((c) => `<th>${c}</th>`).join("") + "</tr>";
  TL_ROWS.forEach((r) => {
    const c = CHARS[r.id];
    h += `<tr><td class="who" style="--c:${c.color}">${c.short}</td>` + r.cells.map((cell) => "<td>" + cell.filter((x) => cond(x.c)).map((x) => `<span class="${x.k || ""}">${x.t}</span>`).join("") + "</td>").join("") + "</tr>";
  });
  pad.style.overflowY = "auto";
  pad.innerHTML = h + '</table><div class="tl-note">話を聞くほど埋まっていく。<i style="background:var(--blue)"></i>裏づけあり<i style="background:var(--ochre)"></i>本人の話だけ<i style="background:var(--red)"></i>重要</div>';
}

/* ================================================================ 再現
   聞いた話・見つけた物をもとに、「何時に、誰が、どこにいたか」を館内図の上に置く。
   時刻を動かすと人が動く。本人の話だけの人は点線、裏づけのある人は実線、話が食いちがう人には「!」がつく */
const RC_KIND = { ok: "裏づけあり", say: "話だけ", q: "疑わしい", lie: "居場所不明", dead: "――", true: "判明", none: "情報なし" };
const hm = (s) => +s.slice(0, 2) * 60 + +s.slice(3);
const mh = (t) => Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
let rcT = RC_T0, rcSel = null, rcPlay = null;
function rcStop() { if (rcPlay) { clearInterval(rcPlay); rcPlay = null; } }
function rcAt(id, t) {
  let win = null, said = null;
  for (const [a, b, spot, c, kind, note] of RC_SEG[id]) {
    if (t < hm(a) || t >= hm(b) || !cond(c)) continue;
    win = { spot, kind, note, from: hm(a) };
    if (kind === "say") said = win;
  }
  if (!win) return { spot: null, kind: "none", note: "この時刻のことは、まだ誰からも聞いていない。" };
  if (said && said !== win && win.kind === "ok" && win.spot !== said.spot) win.clash = said;
  return win;
}
/* 話の食いちがい（はじまりの時刻だけ） */
function rcClashes() {
  const out = [];
  RC_WHO.forEach(([id]) => { let prev = false; for (let t = RC_T0; t <= RC_T1; t++) { const c = !!rcAt(id, t).clash; if (c && !prev) out.push([t, id]); prev = c; } });
  return out.sort((a, b) => a[0] - b[0]);
}
const rcName = (id) => (id === "me" ? CHARS.me.short + "と風花" : CHARS[id].short);
function rcBuild(host, opt = {}) {
  rcStop();
  if (opt.at !== undefined) rcT = opt.at;
  rcT = Math.max(RC_T0, Math.min(RC_T1, rcT));
  let ticks = "";
  for (let t = RC_T0; t <= RC_T1; t += 5) ticks += `<button class="rc-t${t % 30 === 0 ? " big" : ""}" data-t="${t}">${t % 30 === 0 ? "<i>" + mh(t) + "</i>" : ""}</button>`;
  host.innerHTML = `<div class="rc${opt.auto ? " auto" : ""}${opt.mini ? " mini" : ""}"><div class="rc-map"><svg viewBox="0 0 640 372">` +
    RC_BLOCKS.map(([nm, x, y, w, h]) => `<rect class="rc-blk" x="${x}" y="${y}" width="${w}" height="${h}"/><text class="rc-bn" x="${x + 8}" y="${y + 17}">${nm}</text>`).join("") +
    RC_LINKS.map(([a, b]) => { const p = RC_SPOTS[a], q = RC_SPOTS[b]; return `<line class="rc-ln" x1="${p[0]}" y1="${p[1] - 18}" x2="${q[0]}" y2="${q[1] - 18}"/>`; }).join("") +
    Object.entries(RC_SPOTS).map(([id, [x, y, nm]]) => `<g class="rc-spot" data-s="${id}"><rect x="${x - 47}" y="${y - 31}" width="94" height="25" rx="3"/><text x="${x}" y="${y - 13}">${nm}</text></g>`).join("") +
    `<text class="rc-tray" x="12" y="324">居場所がわからない人</text><circle class="rc-ring" cx="${RC_SPOTS[RC_RING.spot][0]}" cy="${RC_SPOTS[RC_RING.spot][1] - 6}" r="30"/><g class="rc-dots">` +
    RC_WHO.map(([id, ch]) => `<g class="rcd" data-id="${id}" style="--c:${CHARS[id].color}"><circle r="14"/><text y="5.5">${ch}</text><g class="bang"><circle cx="13" cy="-13" r="9"/><text x="13" y="-7">!</text></g></g>`).join("") + `</g></svg></div>
    <div class="rc-side"><div class="rc-clock"><b></b><span>この時刻の居場所</span></div><div class="rc-evt"></div><div class="rc-list"></div><div class="rc-det"></div></div>
    <div class="rc-ctl"><button class="rc-b" data-d="-1">◀ 1分</button><div class="rc-ticks">${ticks}</div><button class="rc-b" data-d="1">1分 ▶</button><button class="rc-b play">▶ 再生</button></div>
    <div class="rc-keys"></div><div class="rc-cap"></div></div>`;
  const root = host.firstChild;
  const go = (t) => { rcT = Math.max(RC_T0, Math.min(RC_T1, t)); rcDraw(root); };
  root.querySelectorAll(".rc-t").forEach((b) => { b.onclick = () => { rcStop(); Snd.sfx("hover"); go(+b.dataset.t); }; });
  root.querySelectorAll(".rc-b[data-d]").forEach((b) => { b.onclick = () => { rcStop(); Snd.sfx("hover"); go(rcT + +b.dataset.d); }; });
  root.querySelectorAll(".rcd").forEach((g) => { g.onclick = () => { Snd.sfx("click"); rcSel = rcSel === g.dataset.id ? null : g.dataset.id; rcDraw(root); }; });
  const playBtn = root.querySelector(".rc-b.play");
  playBtn.onclick = () => {
    if (rcPlay) { rcStop(); rcDraw(root); return; }
    Snd.sfx("click"); if (rcT >= RC_T1) rcT = RC_T0;
    rcPlay = setInterval(() => { if (!root.isConnected || rcT >= RC_T1) { rcStop(); if (root.isConnected) rcDraw(root); return; } rcT++; rcSound(); rcDraw(root); }, 520);
    rcDraw(root);
  };
  // 注目の時刻：出来事と、話の食いちがい
  const keys = root.querySelector(".rc-keys"); keys.innerHTML = "<span>注目の時刻</span>";
  const seen = {};
  RC_EVENTS.filter((e) => cond(e[1])).forEach(([t, , nm]) => { if (seen[t + nm]) return; seen[t + nm] = 1; const b = el("button", "rc-k", `${t}<i>${nm}</i>`); b.onclick = () => { rcStop(); Snd.sfx("click"); go(hm(t)); }; keys.appendChild(b); });
  rcClashes().forEach(([t, id]) => { const b = el("button", "rc-k clash", `${mh(t)}<i>${CHARS[id].short}の話が食いちがう</i>`); b.onclick = () => { rcStop(); Snd.sfx("click"); rcSel = id; go(t); }; keys.appendChild(b); });
  rcDraw(root);
  return root;
}
function rcSound() { RC_SOUNDS.forEach(([t, name, c]) => { if (rcT === hm(t) && cond(c)) Snd.sfx(name); }); }
function rcDraw(root) {
  const st = {}, groups = {};
  RC_WHO.forEach(([id]) => { st[id] = rcAt(id, rcT); const k = st[id].spot || "_"; (groups[k] = groups[k] || []).push(id); });
  root.querySelectorAll(".rc-spot").forEach((g) => g.classList.toggle("in", !!groups[g.dataset.s]));
  Object.entries(groups).forEach(([k, ids]) => ids.forEach((id, i) => {
    const g = root.querySelector(`.rcd[data-id="${id}"]`), s = st[id];
    let x, y;
    if (k === "_") { x = 28 + i * 32; y = 350; } else { const p = RC_SPOTS[k]; x = p[0] + (i - (ids.length - 1) / 2) * 30; y = p[1] + 11; }
    g.style.transform = `translate(${x}px,${y}px)`;
    g.setAttribute("class", "rcd k-" + s.kind + (s.clash ? " clash" : "") + (id === rcSel ? " sel" : ""));
  }));
  root.querySelector(".rc-clock b").textContent = mh(rcT);
  root.querySelector(".rc-ring").classList.toggle("on", cond(RC_RING.c) && RC_RING.at.some((t) => rcT >= hm(t) && rcT < hm(t) + 2));
  // 自動で流すときの字幕：いま判明している動き
  root.querySelector(".rc-cap").innerHTML = RC_WHO.map(([id]) => { const s = st[id]; return s.kind === "true" || (s.kind === "dead" && rcT - s.from < 5) ? `<p><b style="color:${CHARS[id].color}">${CHARS[id].short}</b>${esc(s.note)}</p>` : ""; }).join("");
  // 出来事（その分ちょうどのものは強く、少し前のものは薄く）と、その分に判明した動き
  const evs = RC_EVENTS.filter((e) => cond(e[1]) && hm(e[0]) <= rcT && rcT - hm(e[0]) < 4);
  let h = evs.map((e) => `<p class="${hm(e[0]) === rcT ? "hot" : ""}"><b>${e[0]}</b>${e[3]}</p>`).join("");
  RC_WHO.forEach(([id]) => { const s = st[id]; if ((s.kind === "true" || s.kind === "dead") && s.from === rcT) h += `<p class="tr"><b>${CHARS[id].short}</b>${esc(s.note)}</p>`; });
  root.querySelector(".rc-evt").innerHTML = h || '<p class="dim">――</p>';
  const list = root.querySelector(".rc-list"); list.innerHTML = "";
  RC_WHO.forEach(([id, ch]) => {
    const s = st[id];
    const r = el("button", "rc-row k-" + s.kind + (s.clash ? " clash" : "") + (id === rcSel ? " sel" : ""),
      `<i style="--c:${CHARS[id].color}">${ch}</i><b>${rcName(id)}</b><span>${s.spot ? RC_SPOTS[s.spot][2] : "？"}</span><em>${s.clash ? "食いちがい" : RC_KIND[s.kind]}</em>`);
    r.onclick = () => { Snd.sfx("click"); rcSel = rcSel === id ? null : id; rcDraw(root); };
    list.appendChild(r);
  });
  const det = root.querySelector(".rc-det");
  if (rcSel) {
    const s = st[rcSel];
    det.innerHTML = `<b>${rcName(rcSel)}</b>${kwHtml(s.note)}` + (s.clash ? `<u>本人の話では《${RC_SPOTS[s.clash.spot][2]}》にいたはず。話が合わない。</u>` : "");
  } else det.innerHTML = '<span class="dim">人をえらぶと、その時刻の話が出る。点線は「話だけ」、実線は「裏づけあり」。</span>';
  root.querySelectorAll(".rc-t").forEach((b) => { const t = +b.dataset.t; b.classList.toggle("on", t <= rcT && rcT < t + 5); b.classList.toggle("past", t + 5 <= rcT); });
  root.querySelector(".rc-b.play").textContent = rcPlay ? "■ 止める" : "▶ 再生";
}
function pageRc(pad) { pad.style.overflow = "hidden"; pad.style.padding = "10px 22px"; rcBuild(pad); }
/* 台本から開く再現。{ recon: { at: "17:03", q: "…" } } は自分で動かせる。{ recon: { from, to, auto: 1 } } は自動で流れる */
function reconScene(o) {
  if (skipMode) return Promise.resolve();
  return new Promise((res) => {
    const ov = $("#reconOv");
    ov.innerHTML = (o.q ? `<div class="ov-q"><span>${kwHtml(o.q)}</span></div>` : `<div class="ov-h"><b>再現</b></div>`) + `<div id="rcBody"><div class="npad"></div></div><button class="nbtn hot" id="rcGo"><span>${o.auto ? "とばす" : "つづける"}</span></button>`;
    rcSel = null;
    const root = rcBuild(ov.querySelector(".npad"), { at: hm(o.at || o.from), auto: !!o.auto, mini: true });
    const done = () => { rcStop(); Snd.sfx("close"); ov.classList.remove("on"); ov.innerHTML = ""; res(); };
    $("#rcGo").onclick = done;
    ov.classList.add("on");
    if (o.auto) {
      const end = hm(o.to);
      setTimeout(() => {
        if (!root.isConnected) return;
        rcPlay = setInterval(() => {
          if (!root.isConnected) return rcStop();
          if (rcT >= end) { rcStop(); const b = $("#rcGo"); if (b) b.querySelector("span").textContent = "つづける"; return; }
          rcT++; rcSound(); rcDraw(root);
        }, 760);
      }, 900);
    }
  });
}
/* ---------- 推理への誘導：いま結べる組（まだ推理していないもので、ふたつとも手元にあるもの） */
/* 組の手がかりは "band03@1" のように「段階1以上」を指定できる */
const clueId = (x) => x.split("@")[0];
const clueHave = (x) => { const [id, st] = x.split("@"); return (S.ev.includes(id) || S.tes.includes(id) || S.ded.includes(id)) && (!st || (S.evStage[id] || 0) >= +st); };
function readyPairs() {
  const out = [];
  for (const id of DEDUCT_ORDER) { if (has(id)) continue; DEDUCT[id].pairs.forEach(([p, q]) => { if (clueHave(p) && clueHave(q)) out.push([id, clueId(p), clueId(q)]); }); }
  return out;
}
function readyDeds() { return [...new Set(readyPairs().map((r) => r[0]))]; }
function markThink() {
  const ids = readyDeds(); $("#btnNote").classList.toggle("think", ids.length > 0);
  return ids;
}
let lgFocus = null;
function clueName(id) { return EVID[id] ? EVID[id].name : TESTI[id] ? TESTI[id].name : DEDUCT[id].name; }
function pageLg(pad) {
  const wrap = el("div", "lg-wrap"), left = el("div", "lg-left"), right = el("div", "lg-right");
  left.innerHTML = '<div class="lg-h">解くべき謎</div>';
  const rp = readyPairs(), rdy = [...new Set(rp.map((r) => r[0]))];
  // 結べる推理の謎は、ふだんの出す条件がまだでも出す（「推理できる」なのに、どの謎か分からない、をなくす。Ver 3.01）
  const ms = MYSTERIES.filter((m) => cond(m.show) || (!has(m.solved) && rdy.includes(m.solved)));
  if (!ms.length) left.innerHTML += '<div class="empty" style="padding:20px">手がかりが集まると、ここに謎が浮かぶ。</div>';
  const glow = hintGlow();   // Ver 3.38
  if (lgFocus && (!rdy.includes(lgFocus) || !glow)) lgFocus = null;
  ms.forEach((m) => {
    const ok = has(m.solved), go = !ok && rdy.includes(m.solved);
    const d = el("div", "mys" + (ok ? " solved" : "") + (go ? " ready" : "") + (go && glow && lgFocus === m.solved ? " focus" : ""),
      `<span>${m.q}</span>` + (ok ? `<q>${DEDUCT[m.solved].name}</q>` : `<small>${m.tip}</small>`) + (go ? `<em>手がかりはそろっている${!glow || lgFocus === m.solved ? "" : "　▶ 押すと候補をしぼる"}</em>` : ""));
    if (go && glow) d.onclick = () => { Snd.sfx("click"); lgFocus = lgFocus === m.solved ? null : m.solved; slots = [null, null]; drawNote(); };
    left.appendChild(d);
  });
  // 光らせる手がかり：ひとつ選んだあとは「その相手」、選ぶ前は「結べる組に入っているもの」
  const use = lgFocus ? rp.filter((r) => r[0] === lgFocus) : rp;
  const one = slots[0] && !slots[1] ? slots[0] : null;
  const mates = glow && one ? use.filter((r) => r[1] === one || r[2] === one).map((r) => (r[1] === one ? r[2] : r[1])) : [];
  const cands = !glow || one ? [] : [...new Set(use.flatMap((r) => [r[1], r[2]]))];
  const nm = (i) => slots[i] ? `<div><small>${EVID[slots[i]] ? "証拠品" : TESTI[slots[i]] ? "証言" : "推理"}</small>${clueName(slots[i])}</div>` : "手がかりを<br>えらぶ";
  right.innerHTML = `<div class="lg-h">ふたつの手がかりを結ぶ</div><div class="lg-slots"><div class="slot${slots[0] ? " fill" : ""}" data-i="0">${nm(0)}</div><span class="lg-x">×</span>
    <div class="slot${slots[1] ? " fill" : ""}" data-i="1">${nm(1)}</div><button class="nbtn hot lg-go" ${slots[0] && slots[1] ? "" : "disabled"}><span>結ぶ</span></button></div><div class="lg-msg">${lgMsg}</div><div class="chips"></div>`;
  lgMsg = "";
  right.querySelectorAll(".slot").forEach((s) => { s.onclick = () => { slots[+s.dataset.i] = null; Snd.sfx("close"); drawNote(); }; });
  const chips = right.querySelector(".chips");
  const add = (title, ids, cls) => {
    if (!ids.length) return;
    chips.appendChild(el("div", "chips-h", title));
    ids.forEach((id) => {
      const b = el("button", "chip " + cls + (slots.includes(id) ? " on" : mates.includes(id) ? " mate" : cands.includes(id) ? " cand" : ""), clueName(id));
      b.onclick = () => {
        Snd.sfx("click");
        const at = slots.indexOf(id);
        if (at >= 0) slots[at] = null; else if (!slots[0]) slots[0] = id; else if (!slots[1]) slots[1] = id; else slots = [slots[1], id];
        drawNote();
      };
      chips.appendChild(b);
    });
  };
  add("証拠品", S.ev.filter((id) => !EVID[id].tool), "e"); add("証言", S.tes, "t"); add("推理", S.ded, "d");
  right.querySelector(".lg-go").onclick = () => tryDeduce(wrap, right.querySelector(".lg-msg"));
  wrap.appendChild(left); wrap.appendChild(right); pad.appendChild(wrap);
}
function tryDeduce(wrap, msg) {
  const [a, b] = slots;
  let found = null, already = null;
  for (const id of DEDUCT_ORDER) {
    const hit = DEDUCT[id].pairs.some(([p, q]) => ((clueId(p) === a && clueId(q) === b) || (clueId(p) === b && clueId(q) === a)) && clueHave(p) && clueHave(q));
    if (hit) { if (has(id)) already = id; else { found = id; break; } }
  }
  if (!found) {
    Snd.sfx("wrong");
    lgMsg = already ? "その結びつきは、もう推理ずみだ。" : `「${clueName(a)}」と「${clueName(b)}」は、まだ結びつかない。`;
    slots = [null, null]; drawNote();
    const w = $(".lg-wrap"); if (w) w.classList.add("shake");
    return;
  }
  slots = [null, null]; closeNote(null);
  play([{ deduce: found, a, b }]);
}
/* 閃きのカット（Ver 3.02）：推理を結んだ瞬間。墨の地に放射の線、ふたつの手がかりの紙片が左右から飛びこんでぶつかり、
   白く光って朱の墨がはじけ、「閃」の字を押す。約2秒で、朱の線で結ぶ紙（dedfx）へつながる。押せば早く進む */
/* 閃きのカット：ふたつの紙片がぶつかったところで、目もとの絵（img/bg/cut_sense.jpg、ys さんの絵。Ver 3.03）が横一文字に開く。
   Ver 3.04：ぶつかる前に「考えている時間」を足した。結ぶ手がかりに出てくる場所の絵と人物の立ち絵を小さくして、
   薄く、でたらめな位置に浮かべ、真ん中へ寄りながら重なって溶けあう（.mem）。
   Ver 3.06：考えている時間を長く（ys さん）。ぶつかるのは 2.8 秒、全体は約 4.3 秒（book.css の .hira の時刻も合わせること） */
const SENSE_HIT = 2800, SENSE_LEN = 4300;
const SENSE_PLACE = [["study", /暖炉/], ["attic", /屋根裏|書庫|煙突/], ["atelier", /離れ|アトリエ/], ["dining", /食堂|厨房|台所/], ["lounge", /ラウンジ/],
  ["hall", /玄関ホール|玄関の/], ["backhall", /裏廊下|勝手口/], ["path", /小道/], ["corridor", /2階の廊下/], ["room", /栞の部屋/], ["office", /本部/], ["porch", /ポーチ/]];
function clueText(id) {
  const e = EVID[id], t = TESTI[id], d = DEDUCT[id];
  return e ? e.name + (e.stages || []).join("") : t ? t.name + t.text : d ? d.name + d.text : "";
}
/* 浮かべる絵：手がかりの文に出てくる場所（LOCS の絵）と人物（立ち絵）。足りなければ、いまいる場所と相棒で埋める */
function senseMem(a, b) {
  const txt = clueText(a) + clueText(b), places = [], people = [];
  SENSE_PLACE.forEach(([id, re]) => { if (re.test(txt) && LOCS[id]) places.push(id); });
  [a, b].forEach((id) => { const w = TESTI[id] && TESTI[id].who; if (w && CHARS[w] && !CHARS[w].noSprite && !people.includes(w)) people.push(w); });
  Object.entries(CHARS).forEach(([id, c]) => {
    if (c.noSprite || people.includes(id)) return;
    const [sei, mei] = c.name.split(" "), keys = [sei, mei && mei.length > 1 ? mei : "", (c.short || "").replace(/さん$/, "")].filter(Boolean);   // 1字の下の名前（巧・迅・桂）は、ほかの言葉に紛れるので見ない（茜・栞は呼び名で拾う）
    if (keys.some((k) => txt.includes(k))) people.push(id);
  });
  if (!places.length && S && LOCS[S.loc]) places.push(S.loc);
  if (!people.length) people.push("fuka");
  const items = [...places.slice(0, 4).map((id) => ({ bg: LOCS[id].bg })), ...people.slice(0, 4).map((id) => ({ ch: id }))];
  const out = [], N = Math.max(8, Math.min(11, items.length + 4)), r0 = Math.random() * Math.PI * 2;
  for (let i = 0; i < N; i++) {
    const it = items[i % items.length], ang = r0 + i / N * Math.PI * 2 + (Math.random() - 0.5) * 0.5, rad = 0.65 + Math.random() * 0.45;
    const x0 = Math.cos(ang) * 430 * rad, y0 = Math.sin(ang) * 220 * rad, k = 0.3 + Math.random() * 0.25;
    const v = `--x0:${x0 | 0}px;--y0:${y0 | 0}px;--x1:${(x0 * k + (Math.random() - 0.5) * 80) | 0}px;--y1:${(y0 * k + (Math.random() - 0.5) * 50) | 0}px;`
      + `--r0:${((Math.random() - 0.5) * 10).toFixed(1)}deg;--r1:${((Math.random() - 0.5) * 10).toFixed(1)}deg;--o:${(0.24 + Math.random() * 0.16).toFixed(2)};`
      + `animation-duration:${(1.6 + Math.random() * 0.6).toFixed(2)}s;animation-delay:${(i / N * 1.5 + Math.random() * 0.15).toFixed(2)}s;`;
    out.push(it.bg ? `<i class="mem m-bg" style="${v}background-image:url(img/bg/${it.bg}.jpg${IMG_V})"></i>` : `<img class="mem m-ch" style="${v}" src="${spriteSrc(it.ch)}" alt="">`);
  }
  return out.join("");
}
function senseEl(a, b) {
  return el("div", "hira", `<div class="rays"></div><div class="think">${senseMem(a, b)}</div><div class="slip l">${clueName(a)}</div><div class="slip r">${clueName(b)}</div>
    <div class="cut" style="background-image:url(img/bg/cut_sense.jpg${IMG_V})"></div><div class="glint"></div>`);
}
async function senseFx(a, b) {
  if (turbo) return;
  const n = senseEl(a, b), sp = skipMode ? 2 : 1;
  const fx = $("#fx"); fx.innerHTML = ""; fx.appendChild(n); fx.classList.add("block");
  if (sp > 1) n.getAnimations({ subtree: true }).forEach((x) => { x.playbackRate = sp; });
  endDialogue(); Snd.sfx("heart");
  const beat = setTimeout(() => Snd.sfx("heart"), 950 / sp), beat2 = setTimeout(() => Snd.sfx("heart"), 1900 / sp);
  const hit = setTimeout(() => { Snd.sfx("cut"); flash("white"); shake(); }, SENSE_HIT / sp);
  let over = false;
  await Promise.race([sleep(SENSE_LEN / sp), sleep(300).then(() => (over ? null : waitAdv()))]);
  over = true; advResolve = null; clearTimeout(hit); clearTimeout(beat); clearTimeout(beat2);
  n.classList.add("out"); await sleep(220);
  fx.classList.remove("block"); fx.innerHTML = "";
}
async function deduceFx(id, a, b) {
  const d = DEDUCT[id];
  await senseFx(a, b);
  if (!S.ded.includes(id)) S.ded.push(id); S.flags[id] = 1;
  Snd.sfx("ded");
  // ふたつの手がかりを朱の線で結び、結論を朱の丸で囲む（赤ペンで書きこむように、線を引いていく）
  const n = el("div", "dedfx", `<div class="pg"><div class="lnk"><span>${clueName(a)}</span><svg class="tie" viewBox="0 0 110 40"><path pathLength="1" d="M3 22C28 4 46 34 62 18S92 10 107 20"/></svg><span>${clueName(b)}</span></div>
    <div class="concl"><svg class="ring" viewBox="0 0 800 150" preserveAspectRatio="none"><path pathLength="1" d="M70 34C200 4 560 -2 716 26C800 44 806 104 716 126C560 154 200 152 78 128C-6 108 -4 50 96 26"/></svg><h2>${d.name}</h2></div>
    <p>${kwHtml(d.text)}</p><i class="seal">推理</i></div><div class="tap">押すと進む</div>`);
  await fxPanel(n, 1500);
  await run(DSCENE[id] || []);
}
const autoPending = () => AUTO.some((a) => !S.auto[a.id] && cond(a.c));
$("#btnNote").onclick = () => { if (mode !== "idle" && mode !== "menu") return; const was = mode; openNote({}).then(() => { if (was === "idle" && mode === "idle" && autoPending()) play([]); }); };

/* ================================================================ 心拍の記録
   HR[番号] = { label, c（出す条件）, v: { 分: 値 } }（data.js で作る）。分は「1日目の0時からの分」。
   図は 20:40〜23:10。線が切れているところは、バンドを着けていなかった時間 */
const HR_T0 = 20 * 60 + 40, HR_T1 = 23 * 60 + 10, HR_LO = 40, HR_HI = 165, HR_COL = ["#c3271b", "#27457f"];   // 朱と藍（記録紙の上の、二色のペン）
let hrSel = ["03"], hrCur = 22 * 60 + 41;
const hrIds = () => HR_ORDER.filter((id) => cond(HR[id].c));
function hrSpan(id) { const ks = Object.keys(HR[id].v).map(Number); return ks.length ? mh(Math.min(...ks)) + "〜" + mh(Math.max(...ks)) : "記録なし"; }
/* ふたつの記録の似かた：重なっている分の数と、差の平均 */
function hrDiff(a, b) {
  let n = 0, sum = 0;
  for (let t = HR_T0; t <= HR_T1; t++) { const p = HR[a].v[t], q = HR[b].v[t]; if (p !== undefined && q !== undefined) { n++; sum += Math.abs(p - q); } }
  return { n, avg: n ? sum / n : 99 };
}
function hrSvg(ids, opt = {}) {
  const W = 760, H = 250, X0 = 46, Y0 = 16, x = (t) => X0 + (t - HR_T0) / (HR_T1 - HR_T0) * W, y = (v) => Y0 + H - (Math.max(HR_LO, Math.min(HR_HI, v)) - HR_LO) / (HR_HI - HR_LO) * H;
  let g = `<svg class="hr-svg" viewBox="0 0 ${X0 + W + 16} ${Y0 + H + 34}"><rect class="hr-bg" x="${X0}" y="${Y0}" width="${W}" height="${H}"/>`;
  let fine = ""; for (let i = 1; i < W / 10; i++) fine += `M${X0 + i * 10} ${Y0}V${Y0 + H}`; for (let i = 1; i < H / 10; i++) fine += `M${X0} ${Y0 + i * 10}H${X0 + W}`;
  g += `<path class="hr-grid" d="${fine}"/>`;      // 記録紙の細かい方眼
  for (let v = 60; v <= 150; v += 30) g += `<line class="hr-gl" x1="${X0}" y1="${y(v)}" x2="${X0 + W}" y2="${y(v)}"/><text class="hr-ax" x="${X0 - 8}" y="${y(v) + 5}" text-anchor="end">${v}</text>`;
  for (let t = 21 * 60; t <= HR_T1; t += 30) g += `<line class="hr-gl v" x1="${x(t)}" y1="${Y0}" x2="${x(t)}" y2="${Y0 + H}"/><text class="hr-ax" x="${x(t)}" y="${Y0 + H + 20}" text-anchor="middle">${mh(t)}</text>`;
  (opt.bands || []).forEach(([a, b, cls]) => { g += `<rect class="hr-band ${cls || ""}" x="${x(hm(a))}" y="${Y0}" width="${x(hm(b)) - x(hm(a))}" height="${H}"/>`; });
  ids.forEach((id, k) => {
    const v = HR[id].v; let d = "", pen = false;
    for (let t = HR_T0; t <= HR_T1; t++) { if (v[t] === undefined) { pen = false; continue; } d += (pen ? "L" : "M") + x(t).toFixed(1) + " " + y(v[t]).toFixed(1); pen = true; }
    g += `<path class="hr-ln" d="${d}" style="stroke:${opt.col ? opt.col[k] : HR_COL[k]}"/>`;
  });
  (opt.marks || []).forEach(([t, text]) => { const tx = x(hm(t)); g += `<line class="hr-mk" x1="${tx}" y1="${Y0}" x2="${tx}" y2="${Y0 + H}"/><text class="hr-mt" x="${tx + 5}" y="${Y0 + 16}">${text}</text>`; });
  if (opt.cur !== undefined) {
    const tx = x(opt.cur); g += `<line class="hr-cur" x1="${tx}" y1="${Y0}" x2="${tx}" y2="${Y0 + H}"/>`;
    ids.forEach((id, k) => { const v = HR[id].v[opt.cur]; if (v !== undefined) g += `<circle class="hr-dot" cx="${tx}" cy="${y(v)}" r="5" style="fill:${HR_COL[k]}"/>`; });
  }
  return g + "</svg>";
}
/* 台本や証拠品から開く、動かせない図。{ ids: ["03"], title, note, marks: [["21:13", "148"]], bands } */
function hrDocHtml(o) {
  const leg = o.ids.map((id, k) => `<span><i style="background:${HR_COL[k]}"></i>${id}　${HR[id].label}</span>`).join("");
  return `<div class="hr-doc"><div class="hr-dh">${o.title || "心拍の記録"}</div><div class="hr-leg">${leg}</div>${hrSvg(o.ids, { marks: o.marks, bands: o.bands })}${o.note ? `<p>${kwHtml(o.note)}</p>` : ""}</div>`;
}
/* 図と、その下の読みとり。host に作って、選びかたが変わるたびに呼び直す */
function hrPanel(host, ids, onCur) {
  const read = ids.map((id, k) => { const v = HR[id].v[hrCur]; return `<span><i style="background:${HR_COL[k]}"></i>${id} ${HR[id].label}：<b>${v === undefined ? "――" : v}</b></span>`; }).join("");
  let sim = "";
  if (ids.length === 2) { const d = hrDiff(ids[0], ids[1]); sim = d.n < 10 ? "重なる時間が、ほとんどない。" : d.avg < 3 ? `重なる ${d.n} 分のあいだ、差の平均は ${d.avg.toFixed(1)}。《ほぼ同じ波形》だ。` : `重なる ${d.n} 分のあいだ、差の平均は ${d.avg.toFixed(0)}。別々の波形。`; }
  let hit = ""; for (let t = HR_T0; t <= HR_T1; t++) hit += `<i data-t="${t}"></i>`;
  host.innerHTML = `<div class="hr-chart">${hrSvg(ids, { cur: hrCur })}<div class="hr-hit">${hit}</div></div>
    <div class="hr-read"><em>${mh(hrCur)}</em>${read || "<span>左から、記録をえらぶ（ふたつまで重ねられる）</span>"}</div>
    <div class="hr-ctl"><button class="rc-b" data-d="-1">◀ 1分</button><div class="hr-keys"></div><button class="rc-b" data-d="1">1分 ▶</button></div>
    <div class="hr-sim">${kwHtml(sim)}</div>`;
  const go = (t) => { hrCur = Math.max(HR_T0, Math.min(HR_T1, t)); onCur(); };
  host.querySelectorAll(".hr-hit i").forEach((i) => { i.onclick = () => { Snd.sfx("hover"); go(+i.dataset.t); }; });
  host.querySelectorAll(".rc-b[data-d]").forEach((b) => { b.onclick = () => { Snd.sfx("hover"); go(hrCur + +b.dataset.d); }; });
  const keys = host.querySelector(".hr-keys");
  HR_KEYS.filter((k) => cond(k[2])).forEach(([t, nm]) => { const b = el("button", "rc-k" + (hm(t) === hrCur ? " on" : ""), `${t}<i>${nm}</i>`); b.onclick = () => { Snd.sfx("click"); go(hm(t)); }; keys.appendChild(b); });
}
function hrButtons(left, ids, sel, onPick) {
  ids.forEach((id) => {
    const h = HR[id], on = sel.indexOf(id), none = !Object.keys(h.v).length;
    const b = el("button", "hr-i" + (on >= 0 ? " on" : "") + (none ? " none" : ""), `<i>${id}</i><b>${h.label}</b><small>${none ? "記録なし" : hrSpan(id)}</small>`);
    if (on >= 0) b.style.setProperty("--c", HR_COL[on]);
    b.onclick = () => { Snd.sfx("click"); onPick(id); };
    left.appendChild(b);
  });
}
function pageHr(pad) {
  pad.style.overflow = "hidden";
  const wrap = el("div", "hr-wrap"), left = el("div", "hr-left"), right = el("div", "hr-right");
  left.innerHTML = '<div class="lg-h">バンドの記録</div>';
  hrSel = hrSel.filter((id) => cond(HR[id].c));
  hrButtons(left, hrIds(), hrSel, (id) => {
    const at = hrSel.indexOf(id);
    if (at >= 0) hrSel.splice(at, 1); else { if (hrSel.length >= 2) hrSel.shift(); hrSel.push(id); }
    if (HR_TWIN.every((x) => hrSel.includes(x))) S.flags.saw_twin = 1;
    drawNote();
  });
  left.appendChild(el("div", "hr-note", "線が切れているところは、バンドを着けていなかった時間。図の上を押すと、その時刻の値が読める。"));
  const redraw = () => hrPanel(right, hrSel, redraw); redraw();
  wrap.appendChild(left); wrap.appendChild(right); pad.appendChild(wrap);
}
/* 最後の推理：ある記録に、別の記録を重ねて「同じ心臓」を見つけさせる。{ q, base: "07", ok: "05", wrong, hint } */
async function askOverlay(q) {
  for (let tries = 1; ; tries++) {
    endDialogue(); $("#hud").classList.add("off"); setSkip(false);
    const id = await new Promise((res) => {
      const ov = $("#reconOv"); let pick = null;
      const draw0 = () => {
        ov.innerHTML = `<div class="ov-q"><span>${kwHtml(q.q)}</span></div><div id="rcBody"><div class="npad"><div class="hr-wrap"><div class="hr-left"></div><div class="hr-right"></div></div></div></div><button class="nbtn hot" id="rcGo" ${pick ? "" : "disabled"}><span>この記録だ</span></button>`;
        const left = ov.querySelector(".hr-left"); left.innerHTML = `<div class="lg-h">重ねる記録をえらぶ</div><div class="hr-base"><i>${q.base}</i><b>${HR[q.base].label}</b></div>`;
        hrButtons(left, hrIds().filter((x) => x !== q.base), pick ? [q.base, pick] : [q.base], (x) => { pick = pick === x ? null : x; draw(); });
        hrPanel(ov.querySelector(".hr-right"), pick ? [q.base, pick] : [q.base], draw);
        $("#rcGo").onclick = () => { ov.classList.remove("on"); ov.innerHTML = ""; res(pick); };
      };
      const draw = () => { const k = ov.classList.contains("on") ? scrollSave(ov) : new Map(); draw0(); scrollLoad(ov, k); };   // Ver 3.36：描き直してもスクロール位置を残す
      draw(); ov.classList.add("on");
    });
    if (id === q.ok) { Snd.sfx("ok"); return; }
    await wrongAnswer(q, tries);
    if (S.ended) return;
  }
}

/* ================================================================ 心拍ゲージ（対決のあいだ、相手のバンドの数字を画面に出す）
   台本の { bpm: 68, who: "toko" } で出し、{ bpm: 0 } で消す。数字が動くと、心臓の絵と音の速さも変わる */
let bpmNow = null, bpmTimer = null;
function setBpm(n, who) {
  const b = $("#bpm"); clearInterval(bpmTimer);
  if (!n) { bpmNow = null; b.classList.remove("on"); Snd.heart(0); return; }
  const from = bpmNow ? bpmNow[0] : n; who = who || (bpmNow && bpmNow[1]) || "toko"; bpmNow = [n, who];
  b.classList.add("on"); b.style.setProperty("--c", CHARS[who].color); b.style.setProperty("--beat", (60 / n).toFixed(2) + "s");
  b.querySelector("em").textContent = CHARS[who].name; b.classList.toggle("hot", n >= 100);
  const num = b.querySelector("b");
  if (skipMode || turbo || from === n) num.textContent = n;
  else {
    let v = from; const dir = Math.sign(n - from);
    bpmTimer = setInterval(() => { v += dir * Math.max(1, Math.round(Math.abs(n - v) / 5)); if ((n - v) * dir <= 0) { v = n; clearInterval(bpmTimer); } num.textContent = v; }, 70);
    b.classList.remove("jump"); void b.offsetWidth; b.classList.add("jump");
  }
  Snd.heart(n);
}

/* ================================================================ 読者への挑戦（手がかりが出そろったことを告げる札） */
async function challengeCard(c) {
  Snd.sfx("chapter"); endDialogue();
  const n = el("div", "challenge", `<div class="in"><div class="no">${c.no || "読者への挑戦"}</div><h2>${c.title}</h2><div class="ln"></div>${c.lines.map((l) => `<p>${kwHtml(l)}</p>`).join("")}</div><div class="tap">押すと進む</div>`);
  await fxPanel(n, 1400);
}

/* ================================================================ 記録・設定 */
/* 会話の記録。探索中は右上の「記録」、会話の途中はセリフ枠の「ログ」から開く */
function openLog() {
  if (mode !== "idle" && mode !== "scene") return;
  setSkip(false); Snd.sfx("open");
  const o = $("#logOv");
  o.innerHTML = `<div class="ov-h"><b>履歴</b></div><button class="ov-x">閉じる</button><div id="logBody"></div>`;
  const b = o.querySelector("#logBody");
  log.forEach((l) => { const c = CHARS[l.who] || CHARS.n; const d = el("div", "lg" + (l.who === "n" ? " n" : ""), `<b>${c.short || c.name || ""}</b><span>${esc(l.text)}</span>`); d.style.setProperty("--c", c.color || "#cdc3b0"); b.appendChild(d); });
  if (!log.length) b.innerHTML = '<div class="empty">まだ、読んだところはない。</div>';
  o.querySelector(".ov-x").onclick = () => { Snd.sfx("close"); o.classList.remove("on"); };
  o.classList.add("on"); b.scrollTop = b.scrollHeight;
}
$("#btnLog").onclick = openLog;
$("#btnDlgLog").addEventListener("click", (e) => { e.stopPropagation(); openLog(); });
/* 会話の途中のセーブ。いま読んでいる行から再開できる */
/* 会話の途中の「記録する」は、記録の枠を選ぶ画面を開く（下の openSlots） */
/* 音楽・効果音のクレジット（配布元の利用規約にもとづく表記。同じ内容を License.txt にも入れてある） */
const CREDIT_HTML = `<div class="paper credit"><div class="p-h">音楽と効果音</div>
  <p><b>音楽</b><br>なぐもりずの音楽室（南雲 莉翠）<br><small>https://nagumorizu.com/</small><br>Senses Circuit（hitoshi「UneasinesS」）<br><small>https://www.senses-circuit.com/</small><br>Ghost Processional Kevin MacLeod (incompetech.com)<br><small>Licensed under Creative Commons: By Attribution 4.0<br>https://creativecommons.org/licenses/by/4.0/</small><br>甘茶の音楽工房<span style="white-space:nowrap">（「闇に舞う雪」）</span><br><small>https://amachamusic.chagasi.com/</small><br>Springin' の素材<span style="white-space:nowrap">「ミステリー疑惑8」</span></p>
  <p><b>効果音</b><br>すべて、プログラムでその場で合成しています。</p>
  <p class="p-sub">楽曲の著作権は、それぞれの作曲者に帰属します。<br>音楽のファイルの二次配布、無断での利用は禁止されています。<br>くわしくは、同梱の License.txt をごらんください。</p></div>`;
function openSettings() {
  Snd.sfx("open");
  const o = $("#setOv");
  const draw0 = () => {
    o.innerHTML = `<div class="ov-h"><b>設定</b></div><button class="ov-x">閉じる</button><div id="setBody">
      <div class="row"><span>音</span><div class="seg"><button data-k="snd" data-v="1" class="${Snd.muted ? "" : "on"}">オン</button><button data-k="snd" data-v="0" class="${Snd.muted ? "on" : ""}">オフ</button></div></div>
      <div class="row"><span>文字の速さ</span><div class="seg"><button data-k="spd" data-v="44" class="${textSpeed === 44 ? "on" : ""}">ゆっくり</button><button data-k="spd" data-v="26" class="${textSpeed === 26 ? "on" : ""}">ふつう</button><button data-k="spd" data-v="10" class="${textSpeed === 10 ? "on" : ""}">はやい</button></div></div>
      <div class="row"><span>音楽について</span><div class="seg"><button data-k="credit">クレジットを見る</button></div></div>
      <div class="row"><span>記録</span><div class="seg"><button data-k="slsave">記録する</button><button data-k="slload">記録を読む</button><button data-k="sldel">記録を消す</button></div></div>
      <div class="row"><span>ここまでを記録して終わる</span><div class="seg"><button data-k="title" class="on">記録して、表紙へ</button></div></div>
      <div class="note">進み具合は、1行読むごとに自動で記録されます。ほかに6つの枠に、手で記録を残せます。<br>記録する・記録を読むは、絵の右上の「記録」か、会話の途中なら本文の右の「記録・読む」から。表紙の「つづきから」でも読めます。記録は、同じ画面の「記録を消す」で消せます。<br>早送りは、読んだことのある文章だけを飛ばし、まだ読んでいない文章で止まります（Ctrl キーを押している間も、早送りになります）。</div></div>`;
    o.querySelector(".ov-x").onclick = () => { Snd.sfx("close"); o.classList.remove("on"); };
    o.querySelectorAll("[data-k]").forEach((b) => { b.onclick = () => {
      Snd.sfx("click");
      if (b.dataset.k === "snd") { Snd.setMuted(b.dataset.v === "0"); draw(); }
      else if (b.dataset.k === "credit") showDoc(CREDIT_HTML);
      else if (b.dataset.k === "slsave") openSlots("save");
      else if (b.dataset.k === "slload") openSlots("load");
      else if (b.dataset.k === "sldel") openSlots("del");
      else if (b.dataset.k === "spd") { textSpeed = +b.dataset.v; try { localStorage.setItem("tantei_trial_speed", textSpeed); } catch (e) { /* 無視 */ } draw(); }
      else { o.classList.remove("on"); save(); showTitle(); }
    }; });
  };
  const draw = () => { const k = o.classList.contains("on") ? scrollSave(o) : new Map(); draw0(); scrollLoad(o, k); };   // Ver 3.36：描き直してもスクロール位置を残す
  draw(); o.classList.add("on");
}
$("#btnSet").onclick = () => { if (mode === "idle") openSettings(); };

/* ================================================================ 記録の枠：記録する画面・読みこむ画面（Ver 2.40）
   自動の記録（SAVE_KEY。1行ごとに書きかわる）と、手で残す記録の枠（SLOT_N 個。tantei_slot_v2_<番号>）。
   読みこむと、その記録の場面から続ける。遊んでいる途中で読みこむときは、いまの場面をたたむため、ページを読み直してから開く */
const SLOT_N = 6, SLOT_KEY = (n) => "tantei_trial_slot_v2_" + n, SLOT_NUM = ["一", "二", "三", "四", "五", "六"];
function slotGet(n) { try { const j = localStorage.getItem(n === 0 ? SAVE_KEY : SLOT_KEY(n)); return j ? JSON.parse(j) : null; } catch (e) { return null; } }
function anySave() { for (let n = 0; n <= SLOT_N; n++) if (slotGet(n)) return true; return false; }
function slotInfo(d) {
  const keep = S; let line = "";
  try {
    S = Object.assign(newState(), d);
    const sc = !d.cp && d.at ? sceneAt(d.at.p) : null, raw = sc && sc[d.at.i];
    if (typeof raw === "string") { const p = parseLine(fillText(raw)); line = (p.who === "n" ? "" : ((CHARS[p.who] || {}).short || (CHARS[p.who] || {}).name || "") + "「") + plain(p.text) + (p.who === "n" ? "" : "」"); }
    else if (d.cp) line = "最後の推理のとちゅう";
  } catch (e) { /* 読めない行は空のまま */ }
  S = keep;
  // 場所：会話の途中なら、そのとき出ていた絵の場所（序章の玄関ポーチなど、探索の場所とちがうことがある）
  const bgId = d.at && d.at.bg ? String(d.at.bg).replace(/_(day|dawn)$/, "") : null;
  const L = (bgId && Object.values(LOCS).find((x) => x.bg === bgId)) || LOCS[d.loc] || {}, dt = d.t ? new Date(d.t) : null;
  const date = dt ? `${dt.getMonth() + 1}月${dt.getDate()}日　${dt.getHours()}:${String(dt.getMinutes()).padStart(2, "0")}` : "";
  return { chap: d.chap || "序章　犯人当て合宿", where: (L.name || "") + "　" + hmText(d.clock || CLOCK_START), line, date };
}
/* 遊んでいる途中（Ver 2.41）：上の切りかえで「記録する」「記録を読む」を行き来できる。
   途中で読みこむときは2回押し（いまの進み具合は、手で記録していなければ、読みこんだ記録で上書きされるため） */
let slotArm = "", slotDone = "";   // slotDone：いま記録した・消した枠（"ok3"・"ng3"・"dl3"）。枠の中に、少しのあいだ「記録しました」「消しました」と出す
/* 記録を消す（Ver 2.59）：3つめの切りかえ。消す枠を2回押す。「すべて消す」も2回押し。
   自動の記録は、遊んでいる途中では消せない（1行読むごとに書きもどされるため）。表紙から開いたときだけ消せる。
   見た結末の印（tantei_ends）と、読んだ文章の記録（tantei_read）は、記録ではないので消さない */
function openSlots(kind) {      // kind: "save" | "load" | "del"
  const inGame = !$("#title").classList.contains("on"), canSave = inGame && S.started && !S.bonus;
  if (kind === "save" && !canSave) { if (!inGame) return; kind = "load"; }
  setSkip(false); Snd.sfx("open"); slotArm = "";
  const o = $("#slotOv");
  const canDel = (n) => !!slotGet(n) && !(n === 0 && inGame);
  const draw0 = () => {
    const warn = (inGame && kind === "load" && slotArm.startsWith("load")) || (kind === "del" && slotArm.startsWith("del"));
    const tip = kind === "save" ? "残す枠を押してください。記録のある枠は、もう一度押すと上書きします"
      : kind === "del" ? (slotArm === "delall" ? "もう一度押すと、すべて消します（元には戻せません）" : warn ? "もう一度押すと、この記録を消します（元には戻せません）"
        : inGame ? "消す記録を、2回押してください（自動の記録は、表紙からだけ消せます）" : "消す記録を、2回押してください")
      : warn ? "もう一度押すと、この記録から始めます（手で残していない進み具合は、消えます）"
      : inGame ? "続きを始める記録を、2回押してください" : "続きを始める記録を押してください";
    const tabs = (inGame ? [["save", "記録する", canSave]] : []).concat([["load", "記録を読む", true], ["del", "記録を消す", true]]);
    const head = `<div class="sl-tabs">${tabs.map(([k, name, ok]) => `<button data-t="${k}" class="${kind === k ? "on" : ""}" ${ok ? "" : "disabled"}>${name}</button>`).join("")}</div>`;
    const nDel = [...Array(SLOT_N + 1).keys()].filter(canDel).length;
    const all = kind === "del" ? `<button class="sl-all${slotArm === "delall" ? " arm" : ""}" ${nDel > 1 ? "" : "disabled"}>${slotArm === "delall" ? "もう一度押す" : "すべて消す"}</button>` : "";
    // 説明は見出しの下の一行に（見出しに並べると、切りかえが3つのとき「閉じる」にかかった）。
    // 「すべて消す」は見出しの右（「閉じる」の左）。枠から離して、押しまちがえないように（Ver 2.59）
    o.innerHTML = `<div class="ov-h">${head}${all}</div><button class="ov-x">閉じる</button><div class="sl-bar"><span class="sl-tip${warn ? " warn" : ""}">${tip}</span></div><div id="slotBody"></div>`;
    o.querySelectorAll(".sl-tabs button").forEach((t) => { t.onclick = () => { if (t.dataset.t === kind) return; Snd.sfx("click"); kind = t.dataset.t; slotArm = ""; draw(); }; });
    const ab = o.querySelector(".sl-all");
    if (ab) ab.onclick = () => {
      if (slotArm !== "delall") { slotArm = "delall"; Snd.sfx("click"); draw(); return; }
      slotArm = ""; for (let n = 0; n <= SLOT_N; n++) if (canDel(n)) slotDel(n);
      Snd.sfx("close"); draw();
    };
    const body = o.querySelector("#slotBody");
    for (let n = 0; n <= SLOT_N; n++) {
      const d = slotGet(n), auto = n === 0, old = oldSave(d), info = d && (old ? { chap: "前の版の記録", where: "事件の筋を作り直す前（Ver 2）のもの", line: "続きからは遊べません。「はじめから」で遊んでください", date: d.t ? slotInfo(d).date : "" } : slotInfo(d)), armed = slotArm === kind + n, done = slotDone && +slotDone.slice(2) === n ? slotDone.slice(0, 2) : "";
      const b = el("button", "sl" + (auto ? " auto" : "") + (d ? "" : " empty") + (armed ? " arm" : "") + (done ? " done" : ""),
        `<i>${auto ? "自動" : SLOT_NUM[n - 1]}</i>` + (d ? `<div class="sl-m"><b>${info.chap}</b><span>${info.where}</span><p>${info.line}</p></div><em>${info.date}</em>`
          : `<div class="sl-m"><span class="sl-none">${auto ? "（まだ記録がありません）" : "（空き）"}</span></div>`) +
        (armed ? `<u>${kind === "save" ? "もう一度押すと、上書きします" : kind === "del" ? "もう一度押すと、消します" : "もう一度押すと、この記録から始めます"}</u>`
          : done ? `<u class="${done}">${done === "ok" ? "記録しました" : done === "dl" ? "消しました" : "記録できませんでした"}</u>` : ""));
      if (auto && kind === "save") { b.disabled = true; b.title = "自動の記録は、1行読むごとに書きかわります"; }
      if ((!d || old) && kind === "load") b.disabled = true;
      if (old) b.classList.add("old");
      if (kind === "del" && !canDel(n)) { b.disabled = true; if (auto && d) b.title = "自動の記録は、表紙からだけ消せます"; }
      b.onmouseenter = () => Snd.sfx("hover");
      b.onclick = () => (kind === "save" ? slotSave(n, d, draw) : kind === "del" ? slotDelArm(n, draw) : slotLoad(n, d, inGame, draw));
      body.appendChild(b);
    }
    o.querySelector(".ov-x").onclick = () => { Snd.sfx("close"); o.classList.remove("on"); };
  };
  const draw = () => { const k = o.classList.contains("on") ? scrollSave(o) : new Map(); draw0(); scrollLoad(o, k); };   // Ver 3.36：描き直してもスクロール位置を残す
  draw(); o.classList.add("on");
}
function slotDel(n) {
  try { localStorage.removeItem(n === 0 ? SAVE_KEY : SLOT_KEY(n)); } catch (e) { /* 消せなくても、そのまま */ }
  if (!$("#title").classList.contains("on")) return;
  $("#tCont").disabled = !anySave();   // 表紙の「つづきから」を、残りの記録に合わせる
}
function slotDelArm(n, redraw) {
  if (slotArm !== "del" + n) { slotArm = "del" + n; Snd.sfx("click"); redraw(); return; }
  slotArm = ""; slotDel(n); Snd.sfx("close"); slotDone = "dl" + n; redraw();
  clearTimeout(slotSave.t); slotSave.t = setTimeout(() => { slotDone = ""; if ($("#slotOv").classList.contains("on")) redraw(); }, 1800);
}
function slotSave(n, had, redraw) {
  if (had && slotArm !== "save" + n) { slotArm = "save" + n; Snd.sfx("click"); redraw(); return; }
  slotArm = "";
  save(true);
  // 記録の画面は、左上の「記録しました」の上にかぶさるので、枠の中に出す（Ver 2.56）
  try { localStorage.setItem(SLOT_KEY(n), JSON.stringify(S)); Snd.sfx("ok"); slotDone = "ok" + n; } catch (e) { slotDone = "ng" + n; }
  redraw();
  clearTimeout(slotSave.t); slotSave.t = setTimeout(() => { slotDone = ""; if ($("#slotOv").classList.contains("on")) redraw(); }, 1800);
}
function slotLoad(n, d, inGame, redraw) {
  if (!d || oldSave(d)) return;
  if (inGame && slotArm !== "load" + n) { slotArm = "load" + n; Snd.sfx("click"); redraw(); return; }   // 注意は、見出しの横の説明に出す（draw の warn）
  Snd.sfx("click"); slotArm = "";
  if (inGame) { try { sessionStorage.setItem("tantei_trial_load", String(n)); } catch (e) { /* 無視 */ } location.reload(); return; }
  goFull(); Snd.resume();
  $("#slotOv").classList.remove("on");
  S = Object.assign(newState(), d);
  resume();
}
// 本文の右の「記録」と、探索の右上の印の「記録」。どちらも、記録する／記録を読むを切りかえられる画面を開く
$("#btnDlgSave").addEventListener("click", (e) => { e.stopPropagation(); openSlots(S.started && !S.bonus ? "save" : "load"); });
$("#btnSlot").onclick = () => { if (mode === "idle" || mode === "menu") openSlots(S.started && !S.bonus ? "save" : "load"); };
function closeTopOverlay() {
  for (const id of ["#docOv", "#slotOv", "#setOv", "#logOv", "#mapOv"]) { const o = $(id); if (o.classList.contains("on")) { o.click && id === "#docOv" ? o.click() : o.classList.remove("on"); return; } }
  if ($("#noteOv").classList.contains("on") && !(noteOpt && noteOpt.force)) closeNote(null);
}

/* ================================================================ タイトル・結末 */
function showTitle() {
  mode = "title"; charsKey = ""; Snd.bgm("wind"); setBpm(0); setWrist(0);
  ["#mapOv", "#noteOv", "#logOv", "#setOv", "#slotOv", "#ending", "#reconOv"].forEach((i) => $(i).classList.remove("on"));
  $("#stage").classList.remove("dark", "snow", "blackout"); rcStop();
  $("#tEcho").hidden = !endsSeen().includes("true");
  $("#title").classList.add("on"); $("#titleBg").style.backgroundImage = `url(img/bg/title.jpg${IMG_V})`;
  $("#tCont").disabled = !anySave();
  $("#tSound").textContent = "音：" + (Snd.muted ? "オフ" : "オン");
  $("#tVer").textContent = "Ver " + GAME_VER;
}
/* 見た結末の記録（進み具合とは別に残す） */
function endsSeen() { try { return JSON.parse(localStorage.getItem("tantei_trial_ends") || "[]"); } catch (e) { return []; } }
function markEnd(k) { const a = endsSeen(); if (!a.includes(k)) { a.push(k); try { localStorage.setItem("tantei_trial_ends", JSON.stringify(a)); } catch (e) { /* 無視 */ } } }
/* 保存したところから再開する。最後の推理の途中なら、その区切りから */
function resume() {
  S.ev = S.ev.filter((id) => EVID[id]); S.tes = S.tes.filter((id) => TESTI[id]); S.ded = S.ded.filter((id) => DEDUCT[id]); S.rev = PLOT_REV;
  readSeed(S);
  S.ended = false; S.accused = null; log = []; applyName(); setBpm(0); setWrist(S.wrist || 0); drawRunHead();
  $("#stage").classList.remove("dark", "snow", "blackout");
  Object.keys(S.flags).forEach((k) => { if (k.startsWith("acc_")) delete S.flags[k]; });
  if (has("ch4") && !has("gathered") && clockMin() >= CLOCK_LIMIT) S.clock = CLOCK_LIMIT - 30;
  ["#title", "#ending"].forEach((i) => $(i).classList.remove("on"));
  const at = S.at, sc = !S.cp && at ? sceneAt(at.p) : null;
  if (S.cp) {
    const st = S.cpSt || {};
    setBg(st.bg || "lounge"); lifeOn = st.life !== false; lifeN = 5; drawLife(); $("#stage").classList.toggle("dark", !!st.dark);
    Snd.bgm((st.snd && st.snd.m) || (/^sd/.test(S.cp) ? "truth" : "showdown")); if (st.bpm) setBpm(st.bpm[0], st.bpm[1]);
    play(SCENES[S.cp]);
  }
  else if (sc && at.i < sc.length) {
    // 会話の途中で記録していた：背景と音を戻して、その行から続ける
    ["#chars", "#hs"].forEach((i) => { $(i).innerHTML = ""; });
    setBg(at.bg || locBg(S.loc)); $("#stage").classList.toggle("dark", !!at.dark); $("#stage").classList.toggle("snow", !!at.snow);
    const sn = at.snd || {}; Snd.bgm(sn.m || "stop"); if (at.bpm) setBpm(at.bpm[0], at.bpm[1]);
    if (at.cast && at.cast.length) setCast(at.cast);
    play(sc, null, at.i);
  }
  else idle();
}
/* 終了：アプリ（apk）なら、アプリを閉じる。ブラウザなら窓を閉じ、閉じられなければ「閉じてください」の画面を出す。記録は1行ごとに済んでいる */
function quitShow(saved) {
  $("#quitMsg").innerHTML = (saved ? "ここまでを記録して、本を閉じました。" : "本を閉じました。") + "<br>この画面（タブ）を閉じてください。";
  $("#quitOv").classList.add("on");
}
function quitGame(inGame, saved) {
  Snd.bgm("stop"); readFlush();
  if (window.GameApp && GameApp.exit) { GameApp.exit(); return; }   // apk にしたとき、外側のアプリが用意する出口
  try { window.close(); } catch (e) { /* 無視 */ }
  setTimeout(() => {
    if (window.closed) return;
    if (!inGame) { quitShow(false); return; }
    // 遊んでいる途中：読みかけの場面をたたむために、ページを読み直してから「閉じました」を出す（起動のところで見る）
    try { sessionStorage.setItem("tantei_trial_quit", saved ? "saved" : "plain"); } catch (e) { /* 無視 */ }
    location.reload();
  }, 300);
}
$("#tQuit").onclick = () => { Snd.sfx("click"); quitGame(false, false); };
$("#quitBack").onclick = () => { $("#quitOv").classList.remove("on"); showTitle(); };
/* 遊んでいる途中の「終了」（探索の印と、本文の右）。押しまちがいを防ぐため、2回押して終わる。記録できる章なら、いまの場所を記録してから */
let quitArm = 0;
function quitDisarm() { quitArm = 0; clearTimeout(quitDisarm.t); document.querySelectorAll("#btnQuit, #btnDlgQuit").forEach((b) => b.classList.remove("arm")); }
function askQuit() {
  const canSave = S.started && !S.bonus;
  if (Date.now() < quitArm) { quitDisarm(); Snd.sfx("click"); quitGame(true, canSave ? save(true) : false); return; }
  setSkip(false); Snd.sfx("click");
  quitArm = Date.now() + 3200;
  document.querySelectorAll("#btnQuit, #btnDlgQuit").forEach((b) => b.classList.add("arm"));
  clearTimeout(quitDisarm.t); quitDisarm.t = setTimeout(quitDisarm, 3200);
  toast(canSave ? "もう一度押すと、ここまでを記録して終了します" : "もう一度押すと、終了します（この章は記録されません）", 3200);
}
$("#btnQuit").onclick = () => { if (mode === "idle" || mode === "menu") askQuit(); };
$("#btnDlgQuit").addEventListener("click", (e) => { e.stopPropagation(); askQuit(); });
$("#tSound").onclick = () => { Snd.setMuted(!Snd.muted); $("#tSound").textContent = "音：" + (Snd.muted ? "オフ" : "オン"); Snd.sfx("click"); if (!Snd.muted) Snd.bgm("wind"); };
$("#tNew").onclick = async () => {
  goFull(); Snd.resume(); Snd.sfx("click");
  if (loadSave()) { $("#title").classList.remove("on"); const i = await choice("自動の記録を消して、最初のページから始める？（手で残した記録は消えません）", ["最初から始める", "やめる"]); if (i !== 0) return showTitle(); }
  S = newState(); log = []; lifeOn = false; drawLife(); setWrist(0);
  $("#title").classList.remove("on");
  S.pname = await askName(); applyName();
  S.started = true;
  play(SCENES.prologue);
};
/* ---------- 主人公の名前を付ける画面 */
const cleanName = (v, d, n = 6) => (String(v || "").replace(/[《》{}|<>&"'\\\s:：\/@]/g, "").slice(0, n)) || d;
function askName() {
  return new Promise((res) => {
    const o = $("#nameOv");
    o.innerHTML = `<div class="ov-h"><b>部員名簿　――　あなたの名前</b></div><div id="nameBody">
      <p class="lead">僕は清嶺大学の1年生。この春、ミステリー研究会（ミス研）に入ったばかりの新入りだ。<br>11月の合宿で、あの夜に出会うまでは、ただの本好きだった。<br>――僕の名前は。（そのままでも始められます）</p>
      <div class="nrow"><label>姓<input id="nmSei" maxlength="6" value="${PNAME.sei}" autocomplete="off" spellcheck="false"></label>
        <label>名<input id="nmMei" maxlength="6" value="${PNAME.mei}" autocomplete="off" spellcheck="false"></label></div>
      <div class="nrow"><label class="wide">呼び名<input id="nmYobi" maxlength="8" value="${PNAME.yobi}" autocomplete="off" spellcheck="false"><small>相棒の風花が、こう呼びます</small></label></div>
      <div class="nprev"><span id="nmP1"></span><span id="nmP2"></span></div>
      <div class="nbtns"><button class="nbtn hot" id="nmOk"><span>この名前で始める</span></button><button class="nbtn" id="nmReset"><span>もとに戻す</span></button></div></div>`;
    const get = () => ({ sei: cleanName($("#nmSei").value, PNAME.sei), mei: cleanName($("#nmMei").value, PNAME.mei), yobi: cleanName($("#nmYobi").value, PNAME.yobi, 8) });
    const prev = () => { const p = get(); $("#nmP1").textContent = `透子「${p.sei}くん、紅茶でいい？」`; $("#nmP2").textContent = `風花「${p.yobi}、置いてくよ！」`; };
    let yobiTouched = false;   // 呼び名を自分で書きかえるまでは、「名＋くん」で名についていく
    o.querySelectorAll("input").forEach((i) => { i.oninput = () => { if (i.id === "nmYobi") yobiTouched = true; else if (i.id === "nmMei" && !yobiTouched) $("#nmYobi").value = cleanName($("#nmMei").value, PNAME.mei) + "くん"; prev(); }; i.onblur = () => setTimeout(fit, 80); i.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") i.blur(); }; });
    $("#nmReset").onclick = () => { Snd.sfx("click"); $("#nmSei").value = PNAME.sei; $("#nmMei").value = PNAME.mei; $("#nmYobi").value = PNAME.yobi; yobiTouched = false; prev(); };
    $("#nmOk").onclick = () => { Snd.sfx("ok"); const p = get(); o.classList.remove("on"); setTimeout(fit, 80); res(p); };
    prev(); o.classList.add("on");
  });
}
/* 真相を見たあとに開く短い章。進み具合の記録とは切りはなして流す */
$("#tEcho").onclick = async () => {
  goFull(); Snd.resume(); Snd.sfx("click");
  S = newState(); S.bonus = 1; S.chap = "幕が上がるまえに"; log = []; lifeOn = false; drawLife(); setWrist(0); mode = "scene";
  $("#title").classList.remove("on");
  ["#hud", "#actions", "#idleTip"].forEach((i) => $(i).classList.add("off"));
  await run(SCENES.echo);
  setSkip(false); endDialogue(); S = newState(); showTitle();
};
$("#tCont").onclick = () => { if (anySave()) openSlots("load"); };   // 記録を選んで続ける
function showEnding() {
  const kind = S.ended === true ? "true" : S.ended, E = ENDINGS.find((e) => e.id === kind) || ENDINGS[0];
  mode = "title"; endDialogue(); lifeOn = false; drawLife(); setBpm(0); setWrist(0); $("#stage").classList.remove("blackout"); S.at = null;
  $("#hud").classList.add("off"); $("#actions").classList.add("off");
  markEnd(E.id);
  const seen = endsSeen();
  const list = `<div class="ends"><small>読んだ結末</small>` + ENDINGS.map((e) => `<span class="${seen.includes(e.id) ? "got" : ""}${e.id === E.id ? " now" : ""}">${seen.includes(e.id) ? e.name : "？？？"}</span>`).join("") + "</div>";
  const o = $("#ending");
  // 結末の画面は、採点されて返ってきた《解答用紙》。真相にとどけば、題に朱の丸がつく
  const ring = `<svg viewBox="0 0 800 150" preserveAspectRatio="none"><path pathLength="1" d="M70 34C200 4 560 -2 716 26C800 44 806 104 716 126C560 154 200 152 78 128C-6 108 -4 50 96 26"/></svg>`;
  if (E.trial) {
    // 体験版の終わり（Ver 3.42。体験版の data の ENDINGS にだけある）：記録は消して、表紙へ
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* 無視 */ }
    o.innerHTML = `<div id="endBox" class="bad trial"><div class="e-sub">${E.sub}</div><div class="e-ttl"><h2>${E.name}</h2></div>
      <p class="e-note">${E.note.split("。").filter(Boolean).map((t) => `<span>${t}。</span>`).join("")}</p>
      <div class="e-btns"><button class="nbtn" data-a="title"><span>表紙へ</span></button></div></div>`;
    Snd.bgm("stop");
  } else if (E.id === "true") {
    const [grade, word] = S.mistakes === 0 && S.hints <= 3 ? ["秀", "非の打ちどころのない解答"] : S.mistakes <= 2 ? ["優", "筋のとおった、みごとな解答"] : S.mistakes <= 6 ? ["良", "回り道をしても、真相にとどいた解答"] : ["可", "最後まで、考えるのをやめなかった解答"];
    o.innerHTML = `<div id="endBox"><div class="e-sub">犯人当て　解答用紙</div><div class="e-ttl">${ring}<h2>${E.name}</h2></div>
      <div class="rank"><small>採点</small><b>${grade}</b><span>${word}</span></div>
      <table><tr><td>集めた証拠品・証言</td><td>${S.ev.filter((i) => !EVID[i].tool).length + S.tes.length} 件</td></tr><tr><td>最後の推理でのまちがい</td><td>${S.mistakes} 回</td></tr><tr class="hint-row"><td>風花に相談した回数<small>（少ないほど、評価が上がる）</small></td><td>${S.hints} 回</td></tr></table>
      ${list}<p>『${GAME_TITLE}』　了<br>最後のページまで、ありがとうございました。</p><div class="e-btns"><button class="nbtn" data-a="title"><span>表紙へ</span></button></div></div>`;
    Snd.bgm("clear");
  } else {
    // 真相以外の結末：進み具合は残し、直前からやり直せるようにしておく
    S.ended = false; S.accused = null;
    Object.keys(S.flags).forEach((k) => { if (k.startsWith("acc_")) delete S.flags[k]; });
    if (E.id === "timeout") S.clock = CLOCK_LIMIT - 30;
    save();
    o.innerHTML = `<div id="endBox" class="bad"><div class="e-sub">${E.sub}</div><div class="e-ttl"><h2>${E.name}</h2></div>
      <p class="e-note">${E.note.split("。").filter(Boolean).map((t) => `<span>${t}。</span>`).join("")}</p><p class="e-tip"><b>赤字</b>${kwHtml(E.tip)}</p>${list}
      <div class="e-btns"><button class="nbtn hot" data-a="retry"><span>${E.id === "timeout" ? "時間を巻き戻して、やり直す" : "直前の場面から、やり直す"}</span></button><button class="nbtn" data-a="title"><span>表紙へ</span></button></div></div>`;
    Snd.bgm("sad");
  }
  o.querySelector('[data-a="title"]').onclick = () => { if (E.id === "true") { try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* 無視 */ } } o.classList.remove("on"); showTitle(); };
  const r = o.querySelector('[data-a="retry"]'); if (r) r.onclick = () => { Snd.sfx("click"); resume(); };
  o.classList.add("on");
}

/* ================================================================ 起動 */
(function boot() {
  fit();
  try { const sp = +localStorage.getItem("tantei_trial_speed"); if (sp) textSpeed = sp; } catch (e) { /* 無視 */ }
  // 絵を先に読んでおく
  Object.values(LOCS).forEach((L) => { [L.bg, ...(L.bgs || []).map((b) => b[1])].forEach((b) => { new Image().src = `img/bg/${b}.jpg${IMG_V}`; }); });
  new Image().src = `img/bg/ev_corpse.jpg${IMG_V}`;   // 場面の絵
  new Image().src = `img/bg/cut_sense.jpg${IMG_V}`;   // 閃きのカットの絵
  Object.keys(GROUP_BG).forEach((b) => { new Image().src = `img/bg/${b}.jpg${IMG_V}`; });   // 全員の一枚絵
  Object.values(DAY_BG).forEach((b) => { new Image().src = `img/bg/${b}.jpg${IMG_V}`; });   // 夕食の前の昼の絵
  if (S && S.clock >= DAWN_FROM - 120) Object.values(DAWN_BG).forEach((b) => { new Image().src = `img/bg/${b}.jpg${IMG_V}`; });
  Object.keys(FACE).forEach((id) => { new Image().src = spriteSrc(id); });
  S = newState();
  showTitle();
  // 遊んでいる途中の「終了」で読み直してきたとき：「閉じました」の画面を出す
  try { const q = sessionStorage.getItem("tantei_trial_quit"); if (q) { sessionStorage.removeItem("tantei_trial_quit"); quitShow(q === "saved"); } } catch (e) { /* 無視 */ }
  // 遊んでいる途中に「記録を読む」で選んだ記録：読み直したあと、その記録から続ける（音は、最初に画面を押したときに鳴りはじめる）
  try {
    const n = sessionStorage.getItem("tantei_trial_load");
    if (n !== null) {
      sessionStorage.removeItem("tantei_trial_load");
      const d = slotGet(+n);
      if (d && !oldSave(d)) { S = Object.assign(newState(), d); addEventListener("pointerdown", () => Snd.resume(), { once: true }); resume(); }
    }
  } catch (e) { /* 無視 */ }
  // 開発用：?debug で window.G から中をのぞける
  if (new URLSearchParams(location.search).has("debug")) window.G = { get S() { return S; }, set S(v) { S = v; }, idle, play, has, cond, hintText, objectiveText, run, get mode() { return mode; }, setSkip, tick, set turbo(v) { turbo = v; }, readyPairs, resume, newState, applyName, doAdv };
})();
