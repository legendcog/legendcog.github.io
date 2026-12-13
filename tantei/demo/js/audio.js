/* 音：曲（img/bgm）は用意された mp3 を鳴らす。効果音・風・心拍は、ぜんぶ WebAudio でその場で作る（曲が読めなかったときも、その場で作った曲で代える）。
   localhost で開いたときは既定で無音（?sound=1 で鳴らす）。?silent でどこでも無音。 */
"use strict";

const Snd = (() => {
  const qs = new URLSearchParams(location.search);
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const dry = qs.get("sound") === "test";      // 確認用：音を作る処理は全部通すが、出口の音量は 0 のまま
  let muted = qs.has("silent") || (isLocal && !qs.has("sound"));
  if (!muted) { try { if (localStorage.getItem("tantei_trial_mute") === "1") muted = true; } catch (e) { /* 保存できない環境でも動かす */ } }
  let ctx = null, master = null, musicBus = null, rainBus = null, sfxBus = null;
  let musicTimer = null, musicMode = "", rainOn = false, rainNode = null, step = 0;
  let sfxOut = null;      // 合成の効果音を鳴らすあいだだけ、その音の倍率をかけた出口を入れる

  function init() {
    if (ctx) return true;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) { return false; }
    master = ctx.createGain(); master.gain.value = muted || dry ? 0 : 0.9; master.connect(ctx.destination);
    musicBus = ctx.createGain(); musicBus.gain.value = 0.5; musicBus.connect(master);
    rainBus = ctx.createGain(); rainBus.gain.value = 0; rainBus.connect(master);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.8; sfxBus.connect(master);
    loadSfx();
    return true;
  }
  function resume() { if (init() && ctx.state === "suspended") ctx.resume(); }
  /* アプリが裏に回ったら音を止め、戻ったら続ける（Android の入れ物 MainActivity が呼ぶ） */
  function hold(on) { if (!ctx) return; if (on) ctx.suspend(); else if (ctx.state === "suspended") ctx.resume(); }
  function setMuted(m) {
    muted = m;
    try { localStorage.setItem("tantei_trial_mute", m ? "1" : "0"); } catch (e) { /* 無視 */ }
    if (init()) master.gain.setTargetAtTime(m || dry ? 0 : 0.9, ctx.currentTime, 0.05);
    if (!m) resume();
  }

  function noiseBuf(sec) {
    const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  /* ひとつの音。type: 波形、a/d: 立ち上がり/減衰 */
  function tone(freq, t, dur, o = {}) {
    const bus = o.bus || sfxOut || sfxBus, g = ctx.createGain(), osc = ctx.createOscillator();
    osc.type = o.type || "sine"; osc.frequency.setValueAtTime(freq, t);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(o.slide, t + dur);
    const v = o.vol === undefined ? 0.2 : o.vol;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + (o.a || 0.006));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(bus); osc.start(t); osc.stop(t + dur + 0.05);
  }
  /* ピアノ風：基音＋倍音を重ねて長く減衰させる */
  function pianoNote(freq, t, dur = 1.6, vol = 0.22, bus) {
    tone(freq, t, dur, { type: "triangle", vol, bus });
    tone(freq * 2, t, dur * 0.6, { type: "sine", vol: vol * 0.35, bus });
    tone(freq * 3, t, dur * 0.3, { type: "sine", vol: vol * 0.12, bus });
  }
  function noise(t, dur, o = {}) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf(Math.max(0.1, dur));
    const f = ctx.createBiquadFilter(); f.type = o.ftype || "lowpass"; f.frequency.setValueAtTime(o.freq || 800, t);
    if (o.fslide) f.frequency.exponentialRampToValueAtTime(o.fslide, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(o.vol || 0.3, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(o.bus || sfxOut || sfxBus); src.start(t); src.stop(t + dur);
  }

  const N = { C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196, A3: 220, B3: 246.94,
    C4: 261.63, "C#4": 277.18, D4: 293.66, "D#4": 311.13, E4: 329.63, F4: 349.23, "F#4": 369.99, G4: 392, "G#4": 415.3, A4: 440, "A#4": 466.16, B4: 493.88,
    "G#3": 207.65, B2: 123.47, "D#5": 622.25, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880, A2: 110, E2: 82.41, F2: 87.31, G2: 98, C2: 65.41, D2: 73.42, A1: 55 };

  /* この本の音：紙がすべる・判を押す・赤ペンで線を引く・柱時計が打つ。どれも WebAudio でその場で作る（録音した音は使わない） */
  const paper = (t, dur, vol, lo = 1500, hi = 4200) => noise(t, dur, { ftype: "bandpass", freq: lo, fslide: hi, vol });
  const thump = (t, vol, f = 115) => { tone(f, t, 0.16, { type: "sine", vol, slide: f * 0.45 }); noise(t, 0.045, { freq: 1100, vol: vol * 0.45 }); };
  const pen = (t, dur, vol) => { noise(t, dur, { ftype: "bandpass", freq: 3400, fslide: 2500, vol }); noise(t, dur, { ftype: "highpass", freq: 6000, vol: vol * 0.3 }); };
  const bell = (f, t, dur, vol) => { [[1, 1], [2, 0.5], [2.76, 0.32], [5.4, 0.12]].forEach(([k, g]) => tone(f * k, t, dur / Math.sqrt(k), { type: "sine", vol: vol * g, a: 0.004 })); };
  const SFX = {
    blip(t) { tone(1500, t, 0.018, { type: "sine", vol: 0.02 }); },
    click(t) { tone(380, t, 0.045, { type: "triangle", vol: 0.14, slide: 260 }); noise(t, 0.02, { ftype: "highpass", freq: 3000, vol: 0.05 }); },
    open(t) { paper(t, 0.11, 0.16, 1800, 3600); },
    close(t) { paper(t, 0.1, 0.13, 3200, 1400); },
    hover(t) { tone(900, t, 0.02, { type: "sine", vol: 0.03 }); },
    kw(t) { tone(1568, t, 0.4, { type: "sine", vol: 0.08 }); tone(2349, t + 0.05, 0.3, { type: "sine", vol: 0.035 }); },
    get(t) { paper(t, 0.26, 0.2); thump(t + 0.62, 0.5); pianoNote(659.25, t + 0.7, 1.4, 0.12); pianoNote(987.77, t + 0.82, 1.2, 0.07); },           // 札がすべりこみ、判が押される
    tes(t) { paper(t, 0.22, 0.18, 1200, 3000); thump(t + 0.62, 0.42, 105); pianoNote(493.88, t + 0.7, 1.3, 0.11); },
    ded(t) { pen(t + 0.45, 0.42, 0.14); pen(t + 1.05, 0.68, 0.16); thump(t + 1.78, 0.55); [220, 329.63, 493.88, 659.25].forEach((f, i) => pianoNote(f, t + 1.84 + i * 0.035, 2.6, 0.1)); },   // 赤ペンで結び、丸で囲み、判
    thunder(t) { noise(t, 0.12, { freq: 6000, vol: 0.5 }); noise(t + 0.08, 2.6, { freq: 220, fslide: 60, vol: 0.9 }); },
    wrong(t) { tone(130, t, 0.28, { type: "triangle", vol: 0.2, slide: 80 }); noise(t, 0.07, { freq: 500, vol: 0.2 }); },
    ok(t) { pianoNote(783.99, t, 0.6, 0.14); pianoNote(1174.66, t + 0.1, 0.9, 0.12); },
    cut(t) { paper(t, 0.22, 0.3, 600, 2600); tone(70, t + 0.05, 0.7, { type: "sine", vol: 0.6, slide: 38 }); noise(t + 0.05, 0.08, { freq: 700, vol: 0.3 }); },
    scratch(t) { pen(t, 0.5, 0.14); },
    chapter(t) { paper(t, 0.5, 0.14, 900, 2600); pianoNote(55, t + 0.25, 3.2, 0.3); pianoNote(110, t + 0.25, 3.0, 0.2); pianoNote(329.63, t + 0.75, 2.6, 0.1); },   // ページをめくる
    chime(t) { for (let i = 0; i < 3; i++) bell(196, t + i * 1.25, 3.2, 0.2); },     // ラウンジの柱時計が打つ（3つで切りあげる）
    thud(t) { noise(t, 0.09, { freq: 300, vol: 0.5 }); },
    slam(t) { noise(t, 0.12, { freq: 220, vol: 0.6 }); },        // バタン（屋根裏へ駆けこむ。ふだんは録音 img/sfx/slam.mp3。読めないときの代わり）
    lightoff(t) { noise(t, 0.03, { freq: 1800, vol: 0.4 }); },   // パチン（停電。ふだんは録音 img/sfx/lightoff.mp3。Ver 3.21 で「消灯２」に入れかえ）
    found(t) { SFX.thunder(t); },                                 // 死体発見（栞の顔が見える絵。ふだんは録音 img/sfx/found.mp3。読めないときは雷で代える。Ver 3.21）
    step(t) { for (let i = 0; i < 4; i++) { noise(t + i * 0.3, 0.07, { freq: 380, vol: 0.3 }); tone(85, t + i * 0.3, 0.07, { type: "sine", vol: 0.2, slide: 55 }); } },   // 板の床を4歩
    life(t) { thump(t, 0.4, 90); tone(196, t + 0.02, 0.35, { type: "triangle", vol: 0.12, slide: 120 }); },
    heart(t) { tone(62, t, 0.18, { type: "sine", vol: 0.5, slide: 40 }); tone(52, t + 0.2, 0.22, { type: "sine", vol: 0.36, slide: 34 }); },
  };
  /* 録音した効果音（img/sfx/*.mp3）。名前: 音量。読めないときは上の合成の音で代える（Ver 3.20、ys さんの音）。
     音量は tools/loud.js で測り、合成の音とそろえる：柱時計は合成の柱時計（-27）、バタンは -27、パチンは物音（-29）、死体発見は雷（-22）あたり */
  const SFX_FILE = { chime: 1.2, slam: 0.77, lightoff: 0.88, found: 1.33 };
  /* 合成の音の大きさをそろえる倍率。tools/loud.js で測って決める（知らせの音は -25、柱時計 -27、足音 -30、操作の音は -36、文字送りは -50 LUFS あたり） */
  const SFX_SYNTH = { blip: 4.1, click: 3, open: 3.85, close: 4, hover: 6.3, kw: 2.4, get: 1.33, tes: 1.7, ded: 1, thunder: 2.5, wrong: 3.75, ok: 1.85, cut: 0.82, scratch: 1.9, chapter: 0.65, chime: 0.62, step: 2.6, life: 2.05, thud: 14, heart: 3 };
  function synth(name, t) {
    const f = SFX[name]; if (!f) return;
    const out = ctx.createGain(); out.gain.value = SFX_SYNTH[name] || 1; out.connect(sfxBus);
    sfxOut = out; try { f(t); } finally { sfxOut = null; }
  }
  /* 長い音を短く切る：名前 → [小さくしはじめる秒, 消えるまでの秒]。足音は4歩ぶん、チャイムは前半（2節ぶん）まで */
  const SFX_CUT = { step: [2.15, 0.2], chime: [10.5, 0.9] };
  const SFX_LONG = 4;                 // これより長い音は、重ねずに鳴らし直す（前のを小さくして止める）
  const sfxBuf = {}, sfxLive = {};
  function loadFile(path) {
    return fetch(path + (typeof IMG_V === "string" ? IMG_V : ""))
      .then((r) => { if (!r.ok) throw new Error("no file"); return r.arrayBuffer(); })
      .then((ab) => new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej)));
  }
  let sfxAsked = false;
  function loadSfx() {
    if (sfxAsked) return; sfxAsked = true;
    Object.keys(SFX_FILE).forEach((n) => { loadFile("img/sfx/" + n + ".mp3").then((b) => { sfxBuf[n] = b; }).catch(() => { /* 読めなければ合成の音のまま */ }); });
  }
  function sfx(name) {
    if (muted || !init()) return;
    resume();
    const buf = sfxBuf[name], t = ctx.currentTime + 0.005;
    if (!buf) { synth(name, t); return; }
    const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = buf; g.gain.value = SFX_FILE[name];
    src.connect(g); g.connect(sfxBus); src.start(t);
    const cut = SFX_CUT[name];
    if (cut) { g.gain.setValueAtTime(SFX_FILE[name], t + cut[0]); g.gain.linearRampToValueAtTime(0.0001, t + cut[0] + cut[1]); src.stop(t + cut[0] + cut[1] + 0.05); }
    if (buf.duration > SFX_LONG) {
      const old = sfxLive[name];
      if (old) { try { old[1].gain.setTargetAtTime(0.0001, t, 0.08); old[0].stop(t + 0.5); } catch (e) { /* もう止まっている */ } }
      sfxLive[name] = [src, g];
    }
  }

  /* 風（鳴らしっぱなしの環境音）。雪の夜の、低くうなる風。外（小道・玄関ポーチ）は大きく、建物の中は小さく。
     関数の名前は rain のままになっている（rain＝入り切り、windAt＝場所による大きさ） */
  const WIND_VOL = 0.06;
  let windPlace = 0;
  function rain(on) {
    if (!init()) return;
    if (on && !rainNode) {
      rainNode = ctx.createBufferSource(); rainNode.buffer = noiseBuf(4); rainNode.loop = true;
      const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 430; f.Q.value = 0.9;
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.09; lg.gain.value = 190; lfo.connect(lg); lg.connect(f.frequency); lfo.start();
      const sw = ctx.createGain(); sw.gain.value = 0.7;
      const lfo2 = ctx.createOscillator(), lg2 = ctx.createGain(); lfo2.frequency.value = 0.053; lg2.gain.value = 0.3; lfo2.connect(lg2); lg2.connect(sw.gain); lfo2.start();
      rainNode.connect(f); f.connect(sw); sw.connect(rainBus); rainNode.start();
    }
    rainOn = on;
    rainBus.gain.setTargetAtTime(on ? WIND_VOL * windPlace : 0, ctx.currentTime, 0.8);
  }
  function windAt(outside) {
    windPlace = outside ? 1 : 0;        // 建物の中では鳴らさない（鳴りつづける環境音は、うるさい）
    if (ctx && rainOn) rainBus.gain.setTargetAtTime(WIND_VOL * windPlace, ctx.currentTime, 0.6);
  }
  /* 心拍ゲージの音：ドッ・クン。速さは bpm、0 で止める */
  let heartTimer = null, heartBpm = 0;
  function heart(bpm) {
    heartBpm = bpm || 0;
    if (!heartBpm) { if (heartTimer) { clearTimeout(heartTimer); heartTimer = null; } return; }
    if (heartTimer || !init()) return;
    const beat = () => {
      if (!heartBpm) { heartTimer = null; return; }
      if (!muted && ctx.state === "running") {
        const t = ctx.currentTime + 0.02, v = Math.min(0.42, 0.13 + Math.max(0, heartBpm - 60) * 0.0035);
        tone(62, t, 0.16, { type: "sine", vol: v, slide: 40 }); tone(52, t + 0.17, 0.2, { type: "sine", vol: v * 0.7, slide: 34 });
      }
      heartTimer = setTimeout(beat, 60000 / heartBpm);
    };
    beat();
  }

  /* 音楽：16分割の型を回す */
  /* 考えている雰囲気の曲：時計のように刻む短い音＋「問いかけ」で終わる上がる音型。
     oct=高さ、vol=全体の大きさ、pulse=低い脈、tick=秒針 */
  const TH_CH = [["A3", "C4", "E4", "A4"], ["A3", "C4", "E4", "B4"], ["F3", "A3", "C4", "F4"], ["E3", "G#3", "B3", "E4"]];
  const TH_ASK = [null, ["C5", "D5", "E5"], null, ["B4", "D5", "F5"]];
  const TH_PAT = [0, 2, 1, 2, 0, 2, 1, 3];
  function thinkTune(o) {
    return (t, s, d) => {
      const bar = Math.floor(s / 16) % 4, i = s % 16, ch = TH_CH[bar], k = o.oct || 1, v = o.vol || 1;
      if (i === 0) tone(N[ch[0]] * k / 2, t, d * 16, { type: "sine", vol: 0.085 * v, a: 0.5, bus: musicBus });
      if (i % 2 === 0) {
        const f = N[ch[TH_PAT[i / 2]]] * k;
        tone(f, t, 0.34, { type: "triangle", vol: 0.05 * v, bus: musicBus });
        tone(f * 2, t, 0.2, { type: "sine", vol: 0.014 * v, bus: musicBus });
      }
      const ask = TH_ASK[bar];
      if (ask && (i === 8 || i === 11 || i === 14)) pianoNote(N[ask[(i - 8) / 3]] * k, t, 2.4, 0.055 * v, musicBus);
      if (o.tick && i % 4 === 0) tone(2300, t, 0.02, { type: "sine", vol: 0.012, bus: musicBus });
      if (o.pulse && i % 8 === 0) tone(58, t, 0.24, { type: "sine", vol: o.pulse, slide: 38, bus: musicBus });
      if (o.pulse && o.beat2 && i % 8 === 2) tone(54, t, 0.2, { type: "sine", vol: o.pulse * 0.6, slide: 36, bus: musicBus });
    };
  }
  /* 探索の曲：低い持続音の上で、遠い鐘のようなピアノがまばらに鳴る。レ♯（増4度）で落ち着かない色をつける */
  const MY_DRONE = [["A2", "E3"], ["F2", "C3"], ["D3", "A3"], ["E2", "B2"]];
  const MY_BELL = [{ 0: "E5", 6: "D#5", 10: "E5" }, { 2: "C5", 8: "B4", 12: "A4" }, { 0: "F5", 6: "E5", 12: "D5" }, { 4: "G#4", 10: "B4" }];
  const MUSIC = {
    explore: { bpm: 50, f(t, s, d) {
      const bar = Math.floor(s / 16) % 4, i = s % 16;
      if (i === 0) MY_DRONE[bar].forEach((n) => tone(N[n], t, d * 16 + 1.2, { type: "sine", vol: 0.05, a: 1.6, bus: musicBus }));
      const n = MY_BELL[bar][i];
      if (n && Math.random() < 0.8) {
        pianoNote(N[n], t, 3.2, 0.05, musicBus);
        pianoNote(N[n], t + d * 3, 2.4, 0.02, musicBus);    // こだま
        pianoNote(N[n], t + d * 6, 2, 0.009, musicBus);
      }
    } },
    think: { bpm: 66, f: thinkTune({ tick: 1 }) },                                   // 推理の画面
    deduce: { bpm: 66, f: thinkTune({ tick: 1 }) },
    uneasy: { bpm: 52, f: thinkTune({ oct: 0.5, vol: 1.25, pulse: 0.2, beat2: 1 }) },   // 死体が見つかって、みんなが話す場面（ファイルが読めないときだけ、tense と同じ合成で代わり）                                  // 推理のページ（ファイルが読めないときだけ、合成で代わり）
    tense: { bpm: 52, f: thinkTune({ oct: 0.5, vol: 1.25, pulse: 0.2, beat2: 1 }) },   // 重い場面：低く、ゆっくり
    showdown: { bpm: 84, f: thinkTune({ tick: 1, pulse: 0.2 }) },                     // 対決：同じ型を前のめりに
    truth: { bpm: 84, f: thinkTune({ tick: 1, pulse: 0.2 }) },                        // 終章で真相を語る場面（Ver 3.35。ファイルが読めないときだけ、showdown と同じ合成で代わりに）
    sad: { bpm: 54, f(t, s, d) {
      const prog = [["A2", "E3", "A3", "C4", "E4"], ["F2", "C3", "F3", "A3", "C4"], ["C3", "G3", "C4", "E4", "G4"], ["E2", "B3", "E3", "G#4", "B4"]];
      const ch = prog[Math.floor(s / 16) % 4], i = s % 16;
      if (i % 3 === 0 && i < 15) pianoNote(N[ch[(i / 3) % 5]], t, 2.6, 0.1, musicBus);
    } },
    clear: { bpm: 60, f(t, s, d) {
      const prog = [["C3", "G3", "E4"], ["A2", "E3", "C4"], ["F2", "C3", "A3"], ["G2", "D3", "B3"]];
      if (s % 16 === 0) prog[Math.floor(s / 16) % 4].forEach((n) => tone(N[n], t, d * 16, { type: "sine", vol: 0.07, a: 1, bus: musicBus }));
    } },
  };
  function stopMusic() { if (musicTimer) { clearInterval(musicTimer); musicTimer = null; } fileStop(); musicMode = ""; }

  /* 用意された曲（img/bgm/*.mp3）。場面の名前 → ファイル名と、そろえるための音量。
     読めたらこちらを鳴らし、読めなければ上の合成の曲で代える。
     曲はくり返す。切れ目が目立たないよう、終わりの BGM_XF 秒を次の頭と重ねて、なめらかにつなぐ */
  const BGM_FILE = { explore: ["explore", 0.89], think: ["think", 1.16], tense: ["tense", 2.24], showdown: ["showdown", 1.17], sad: ["sad", 1.45], clear: ["daily", 1.82],
    deduce: ["deduce", 1.06, "loop"], uneasy: ["uneasy", 0.90], truth: ["truth", 0.68] };   // Ver 3.35：tense を Ghost Processional（-23.6 LUFS）に入れかえ、truth（闇に舞う雪、-13.3 LUFS）を足した。倍率は同じ式   // Ver 3.09：8曲とも、倍率をかけたあとの大きさを -16.6 LUFS（ffmpeg ebur128 の I）にそろえた。曲を足したら、測って 10^((-16.6 - I)/20) を入れる   // 6曲とも -37 LUFS にそろえてある。deduce（Ver 3.06、ys さんの曲、約6.3秒）は think と同じ大きさに聞こえる倍率。3つめが "loop" の曲は、重ねずに切れ目なくくり返す。uneasy（Ver 3.08、Senses Circuit「UneasinesS」、約56秒）は、ほかの曲と同じくらいに聞こえる倍率
  const BGM_VOL = 0.2, BGM_XF = 2.0, BGM_KEEP = 3;      // 全体の大きさ（小さめ）／重ねる秒数／読んだ曲を覚えておく数
  const bgmBuf = new Map(), bgmBad = {};
  let fileBus = null, fileTok = 0, fileTimer = null, fileNodes = [];
  function bgmLoad(mode) {
    if (bgmBuf.has(mode)) { const b = bgmBuf.get(mode); bgmBuf.delete(mode); bgmBuf.set(mode, b); return Promise.resolve(b); }
    return fetch("img/bgm/" + BGM_FILE[mode][0] + ".mp3" + (typeof IMG_V === "string" ? IMG_V : ""))
      .then((r) => { if (!r.ok) throw new Error("no file"); return r.arrayBuffer(); })
      .then((ab) => new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej)))
      .then((b) => { bgmBuf.set(mode, b); while (bgmBuf.size > BGM_KEEP) bgmBuf.delete(bgmBuf.keys().next().value); return b; });
  }
  function fileStop() {
    fileTok++;
    if (fileTimer) { clearInterval(fileTimer); fileTimer = null; }
    const t = ctx ? ctx.currentTime : 0;
    fileNodes.forEach(([src, g]) => { try { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0.0001, t, 0.15); src.stop(t + 0.8); } catch (e) { /* もう止まっている */ } });
    fileNodes = [];
  }
  function filePlay(mode) {
    const tok = ++fileTok;
    bgmLoad(mode).then((buf) => {
      if (tok !== fileTok || musicMode !== mode) return;
      if (!fileBus) { fileBus = ctx.createGain(); fileBus.gain.value = BGM_VOL; fileBus.connect(master); }
      const vol = BGM_FILE[mode][1], dur = buf.duration, xf = Math.min(BGM_XF, dur / 4);
      if (BGM_FILE[mode][2] === "loop") {
        // 短い曲：頭と尻の無音（mp3 の詰め物）を除いた範囲を、切れ目なくくり返す。重ねると、拍がずれて濁るため
        const ch = buf.getChannelData(0), sr = buf.sampleRate, lim = Math.min(ch.length >> 2, sr * 0.15 | 0);
        let a = 0, z = ch.length - 1;
        while (a < lim && Math.abs(ch[a]) < 1e-3) a++;
        while (z > ch.length - lim && Math.abs(ch[z]) < 1e-3) z--;
        const src = ctx.createBufferSource(), g = ctx.createGain(), t0 = ctx.currentTime + 0.05;
        src.buffer = buf; src.loop = true; src.loopStart = a / sr; src.loopEnd = (z + 1) / sr;
        g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.8);
        src.connect(g); g.connect(fileBus); src.start(t0, a / sr);
        fileNodes.push([src, g]);
        return;
      }
      const spawn = (t0, first) => {
        const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = buf;
        g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(vol, t0 + (first ? 1.2 : xf));
        g.gain.setValueAtTime(vol, t0 + dur - xf); g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
        src.connect(g); g.connect(fileBus); src.start(t0);
        fileNodes.push([src, g]); if (fileNodes.length > 3) fileNodes.shift();
      };
      let next = ctx.currentTime + 0.1; spawn(next, true); next += dur - xf;
      fileTimer = setInterval(() => { if (ctx.state === "running" && ctx.currentTime > next - 1) { spawn(next, false); next += dur - xf; } }, 250);
    }).catch(() => { bgmBad[mode] = 1; if (tok === fileTok && musicMode === mode) synthPlay(mode); });
  }
  let baseMode = "", thinking = false;   // baseMode＝場面の曲。推理のページを開いているあいだだけ「deduce」を上にかぶせる（Ver 3.06 まではここに think。場面の曲が explore のときだけ）
  function bgm(mode) {
    if (!init()) return;
    if (mode === "wind") { baseMode = ""; stopMusic(); rain(true); return; }   // 曲を止めて、風だけ
    if (mode === "stop") { baseMode = ""; stopMusic(); return; }
    if (mode === "calm") mode = "clear";      // おだやかな曲（日常・結末）
    rain(true);                               // 夜の風は、いつも小さく鳴らしておく
    baseMode = mode;
    if (thinking) mode = "deduce";
    startMusic(mode);
  }
  function think(on) {
    if (thinking === on) return; thinking = on;
    if (!ctx) return;
    if (on) startMusic("deduce"); else if (baseMode) startMusic(baseMode); else stopMusic();
  }
  function startMusic(mode) {
    if (mode === musicMode) return;
    stopMusic();
    if (!MUSIC[mode]) return;
    musicMode = mode;
    if (BGM_FILE[mode] && !bgmBad[mode]) filePlay(mode); else synthPlay(mode);
  }
  function synthPlay(mode) {
    const m = MUSIC[mode]; step = 0;
    if (musicTimer) clearInterval(musicTimer);
    const d = 60 / m.bpm / 4;
    let next = ctx.currentTime + 0.1;
    musicTimer = setInterval(() => {
      if (ctx.state !== "running") { next = ctx.currentTime + 0.1; return; }
      while (next < ctx.currentTime + 0.25) { if (!muted) m.f(next, step, d); step++; next += d; }
    }, 80);
  }
  return { sfx, heart, bgm, think, get mode() { return musicMode; }, get state() { return { m: baseMode, r: rainOn }; }, get bgmInfo() { return { file: !!fileTimer, loaded: [...bgmBuf.keys()], bad: Object.keys(bgmBad), nodes: fileNodes.length }; }, get sfxInfo() { return { loaded: Object.keys(sfxBuf) }; }, rain, windAt, setMuted, resume, hold, names: () => Object.keys(SFX), get muted() { return muted; }, get isLocal() { return isLocal; } };
})();
