/* ==========================================================================
   分贝求生 · 折翼纸飞机同人小游戏
   纯原生 JS，无任何第三方依赖；可直接部署到任意静态托管。
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------------
     基础工具
     ------------------------------------------------------------------------ */

  var $ = function (id) { return document.getElementById(id); };
  var TAU = Math.PI * 2;

  function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function fmtInt(n) { return Math.round(n).toLocaleString('en-US'); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function formatClock(seconds) {
    var s = Math.max(0, Math.ceil(seconds - 1e-6));
    return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60);
  }
  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }
  function setWidth(el, percent) {
    if (!el) return;
    var v = clamp(percent, 0, 100).toFixed(2) + '%';
    if (el.style.width !== v) el.style.width = v;
  }
  function setStat(id, value, unit) {
    var el = $(id);
    if (!el) return;
    el.replaceChildren(document.createTextNode(String(value)));
    if (unit) {
      var small = document.createElement('small');
      small.textContent = unit;
      el.appendChild(small);
    }
  }

  /* ------------------------------------------------------------------------
     调试参数（仅用于本地测试，不影响默认 60 秒玩法）
     ?round=10    → 把一局缩短为 10 秒，阶段按比例出现，成绩不计入纪录
     ?fakeMic=1   → 用模拟信号代替真实麦克风，方便无麦克风环境测试
     ------------------------------------------------------------------------ */

  var params = new URLSearchParams(window.location.search);
  var rawRound = parseFloat(params.get('round'));
  var ROUND_LENGTH = (isFinite(rawRound) && rawRound >= 4 && rawRound <= 300) ? rawRound : 60;
  var IS_DEBUG_ROUND = ROUND_LENGTH !== 60;
  var FAKE_MIC = params.get('fakeMic') === '1';

  /* ------------------------------------------------------------------------
     常量与配置
     ------------------------------------------------------------------------ */

  var STORAGE_KEY = 'feiji-decibel-survival-v1';
  var AVATAR_SRC = 'assets/avatar.jpg';
  var MEME_SRC = 'assets/meme_red.png';

  var COUNT_STEP = 0.62;   // 3、2、1 每个数字停留秒数
  var GO_STEP = 0.42;      // “开播！”停留秒数
  var VIEWER_START = 2000;
  var VIEWER_CRASH = 760;
  var VIEWER_RESET = 1050;
  var VIEWER_BAR_MAX = 5000;
  var COMPLAINT_DAMAGE = 18;
  var CRASH_DAMAGE = 14;
  var REST_LEVEL = 32;      // 键鼠模式松手后，声压回落到这里（故意低于声区，挂机就会冷场）
  var SENS_MIN = 0.7;
  var SENS_MAX = 1.5;

  var DIFFS = {
    easy: {
      name: '邻里和睦', width: 1.15, drift: 0.9, pressure: 0.85, score: 0.85,
      lead: 1.25, attackWidth: 1.12, attackDamage: 3, successTime: 0.34
    },
    normal: {
      name: '高压直播', width: 0.98, drift: 1.15, pressure: 1.08, score: 1.0,
      lead: 0.95, attackWidth: 0.94, attackDamage: 5, successTime: 0.28
    },
    hard: {
      name: '极限抗压', width: 0.84, drift: 1.38, pressure: 1.22, score: 1.4,
      lead: 0.86, attackWidth: 0.84, attackDamage: 7, successTime: 0.24
    }
  };

  // at 为占整局时长的比例：60 秒时分别落在 0 / 15 / 30 / 45 秒
  var STAGES = [
    {
      at: 0, name: '热场', banner: '开播！',
      sub: '声区会一直漂移，盯紧绿区', tone: 'go',
      chat: '开播啦！今晚的麦有点烫手',
      bias: 0, mult: 1.0, half: 1.0
    },
    {
      at: 0.25, name: '邻居午睡', banner: '邻居午睡中…',
      sub: '声区整体压低 6.5 格，别吵醒楼下', tone: 'quiet',
      chat: '隔壁好像午睡了，主播小点声',
      bias: -6.5, mult: 1.2, half: 0.93
    },
    {
      at: 0.5, name: '粉丝点歌', banner: '粉丝点歌：声区整体拉高！',
      sub: '声区整体抬高 6.5 格，气氛别掉', tone: 'loud',
      chat: '点歌了！来点气氛，别太收敛',
      bias: 6.5, mult: 1.4, half: 0.88
    },
    {
      at: 0.75, name: '冲榜冲刺', banner: '冲榜时刻 · 声区变窄 + 连环突袭！',
      sub: '最后 15 秒：回马枪、短预警，顶住！', tone: 'go',
      chat: '冲榜了冲榜了！稳住别浪',
      bias: 0, mult: 1.85, half: 0.8
    }
  ];

  // 声区突袭：60 秒正式局 19 波，部分带“回马枪”二段变向；两段全接住才算完成
  var STRIKE_WIDTH = 0.8;
  var STRIKE_SUCCESS_TIME = 0.28;
  var STRIKE_SUCCESS_BONUS = 200;
  var STRIKE_SCHEDULE = [
    { at: 4.0, lead: 1.2, dur: 1.3, type: 'low', center: 34, name: '邻居敲墙令', sub: '楼下敲墙了，快收声！' },
    { at: 9.3, lead: 1.35, dur: 1.25, type: 'high', center: 78, name: '粉丝点歌令', sub: '弹幕点歌：拉高气氛！' },
    { at: 13.8, lead: 1.35, dur: 1.25, type: 'low', center: 30, name: '邻居午睡令', sub: '午睡时间，轻一点！' },
    { at: 17.8, lead: 1.4, dur: 1.2, type: 'high', center: 80, name: '全场大合唱', sub: '粉丝点歌：嗨起来！' },
    { at: 21.9, lead: 1.4, dur: 1.15, type: 'low', center: 30, name: '物业巡查令', sub: '门口有脚步声，压住！' },
    { at: 24.2, lead: 0.75, dur: 1.1, type: 'low', center: 24, name: '隔墙贴耳', sub: '隔墙有耳，再小声点！' },
    { at: 27.2, lead: 1.4, dur: 1.75, type: 'high', center: 76, flipCenter: 36, flipType: 'low', flipAfter: 0.55, name: '回马枪 · 拉高转收声', sub: '先拉高，再立刻收声！' },
    { at: 29.9, lead: 0.75, dur: 1.0, type: 'low', center: 30, name: '榜一催更', sub: '继续压住，别让场子冷掉！' },
    { at: 31.7, lead: 0.6, dur: 1.0, type: 'low', center: 24, name: '暖气管警告', sub: '暖气管又响了，再收一点！' },
    { at: 35.0, lead: 1.45, dur: 1.15, type: 'high', center: 78, name: '榜一追加火箭', sub: '火箭刷起来了，快拉高！' },
    { at: 37.4, lead: 0.65, dur: 1.0, type: 'high', center: 84, name: '全场大合唱', sub: '继续拉高，别掉链子！' },
    { at: 40.2, lead: 1.5, dur: 1.8, type: 'low', center: 26, flipCenter: 76, flipType: 'high', flipAfter: 0.55, name: '回马枪 · 收声转拉高', sub: '先收住，再瞬间拉满气氛！' },
    { at: 42.8, lead: 0.7, dur: 0.95, type: 'high', center: 82, name: '榜一返场安可', sub: '气氛别掉，继续冲！' },
    { at: 44.1, lead: 0.65, dur: 0.85, type: 'high', center: 86, name: '安可加码', sub: '再拉一点，稳住！' },
    { at: 47.6, lead: 1.45, dur: 1.0, type: 'low', center: 24, name: '楼下敲天花板', sub: '敲天花板了，压下去！' },
    { at: 50.0, lead: 0.8, dur: 1.8, type: 'low', center: 20, flipCenter: 72, flipType: 'high', flipAfter: 0.55, name: '回马枪 · 收声转拉高', sub: '先收住，再回马枪拉高！' },
    { at: 52.6, lead: 0.7, dur: 0.95, type: 'high', center: 80, name: '榜一继续加码', sub: '快拉高，别让气氛掉！' },
    { at: 54.3, lead: 0.6, dur: 0.85, type: 'high', center: 86, name: '全场大合唱', sub: '再拉高！冲榜冲刺！' },
    { at: 57.6, lead: 0.85, dur: 1.75, type: 'high', center: 84, flipCenter: 26, flipType: 'low', flipAfter: 0.42, name: '下播前回马枪', sub: '先高后低！最后一下别漏！' }
  ];

  // 爆梗：攒满节目效果后主动释放的短时强化
  var HYPE = {
    duration: 5,
    scoreMult: 1.8,
    viewerMult: 1.6,
    healBonus: 1.6,
    neighborMult: 2,
    perfectGain: 8.5,
    goodGain: 2.2,
    decay: 5.5,
    strikeGain: 18
  };

  var CHAT = {
    good: [
      '这音量，稳得像开了挂',
      '今天主播居然没吼，爷青结',
      '邻居表示情绪稳定',
      '稳住了稳住了，继续',
      '这波控声可以，建议出教学',
      '声卡：今天终于不加班了'
    ],
    perfect: [
      '完美音准！这就是天赋吗',
      '声控大师上线',
      '建议直接保送声乐系',
      '正中靶心，听着就舒服',
      '这一下拿捏得死死的'
    ],
    loud: [
      '收一收收一收！',
      '楼下已经穿鞋了',
      '邻居：你礼貌吗',
      '门铃预警！',
      '声卡要冒烟了',
      '主播小点声，我还想睡觉'
    ],
    quiet: [
      '主播还在吗？',
      '这波挂机是吧',
      '麦没坏吧？',
      '新观众：打扰了',
      '同接在掉，快说两句',
      '静音键是谁按的'
    ],
    strikeSuccess: [
      '接住了！这反应速度',
      '声区瞬移都跟得上，牛',
      '好切换！节目效果来了',
      '控声大师，收放自如'
    ],
    strikeMiss: [
      '没接住，声区跑另一边了…',
      '慢了半拍，弹幕替你着急',
      '下一波盯紧落点！'
    ],
    flipWarn: [
      '回马枪来了！方向要变！',
      '小心，声区要杀回马枪！',
      '别停！下一段在另一边！'
    ],
    hype: [
      '爆梗了爆梗了！气氛组就位',
      '节目效果拉满，热度冲啊',
      '这波是真有梗'
    ],
    hypeEnd: [
      '爆梗结束，继续稳住声区',
      '好活当赏，下一波接着攒'
    ]
  };

  var USERS = [
    '纸飞机护卫队', '弹幕课代表', '夜露本人', '只打头线', 'C点位小帮手',
    '卷帘门', '隔壁加班人', '房管小助手', 'T台老粉', '不熬夜的猫'
  ];

  var NEIGHBOR_BUBBLES = ['再大声试试？', '我拖鞋穿好了', '咚咚咚警告！', '楼下大爷已上线'];
  var KNOCK_CHATS = ['咚咚咚！！', '邻居提鞋上门了！', '物业电话响了！'];
  var CRASH_CHATS = ['同接跑光了…', '弹幕：溜了溜了', '新观众：打扰了'];

  var STATE_COPY = {
    good: ['稳稳拿捏', '稳稳拿捏', '就在绿色声区里，继续稳住'],
    perfect: ['完美音准', '完美音准！', '正中心！热度和同接都在涨'],
    loud: ['太大声了！', '太大声了！', '邻居怒气上涨 · 直播状态正在下降'],
    quiet: ['太安静了…', '太安静了…', '同接在下掉 · 直播状态正在下降']
  };

  /* ------------------------------------------------------------------------
     DOM
     ------------------------------------------------------------------------ */

  var els = {
    app: $('app'),
    menuScreen: $('menuScreen'),
    gameScreen: $('gameScreen'),

    helpBtn: $('helpBtn'),
    helpOverlay: $('helpOverlay'),
    helpClose: $('helpClose'),
    helpOk: $('helpOk'),

    pauseOverlay: $('pauseOverlay'),
    resumeBtn: $('resumeBtn'),
    restartBtn: $('restartBtn'),
    quitBtn: $('quitBtn'),

    resultOverlay: $('resultOverlay'),
    resultCard: $('resultCard'),
    resultTitle: $('resultTitle'),
    resultSub: $('resultSub'),
    gradeStamp: $('gradeStamp'),
    gradeLetter: $('gradeLetter'),
    gradeWord: $('gradeWord'),
    resultScore: $('resultScore'),
    resultHP: $('resultHP'),
    resultTime: $('resultTime'),
    resultPeak: $('resultPeak'),
    resultCombo: $('resultCombo'),
    resultPerfect: $('resultPerfect'),
    resultStrikes: $('resultStrikes'),
    resultHypes: $('resultHypes'),
    resultComplaints: $('resultComplaints'),
    resultCrashes: $('resultCrashes'),
    resultFormula: $('resultFormula'),
    resultBest: $('resultBest'),
    againBtn: $('againBtn'),
    backMenuBtn: $('backMenuBtn'),
    shareBtn: $('shareBtn'),

    segBtns: Array.prototype.slice.call(document.querySelectorAll('.seg-btn')),
    diffBtns: Array.prototype.slice.call(document.querySelectorAll('.diff-btn')),
    diffBestEls: Array.prototype.slice.call(document.querySelectorAll('[data-best]')),
    simPanel: $('simPanel'),
    micPanel: $('micPanel'),
    inputError: $('inputError'),
    micPreviewStatus: $('micPreviewStatus'),
    micPreviewNum: $('micPreviewNum'),
    micPreviewFill: $('micPreviewFill'),
    micSens: $('micSens'),
    micSensOut: $('micSensOut'),
    micSensGame: $('micSensGame'),
    micSensGameOut: $('micSensGameOut'),
    menuBest: $('menuBest'),
    startBtn: $('startBtn'),
    startSub: $('startSub'),

    hpText: $('hpText'),
    hpBar: $('hpBar'),
    timerText: $('timerText'),
    stageChip: $('stageChip'),
    heatText: $('heatText'),
    pauseBtn: $('pauseBtn'),

    waveCanvas: $('waveCanvas'),
    viewerTrend: $('viewerTrend'),
    viewerText: $('viewerText'),
    viewerBar: $('viewerBar'),
    chatList: $('chatList'),

    stateBadge: $('stateBadge'),
    webcam: $('webcam'),
    streamerFace: $('streamerFace'),
    eq: $('eq'),
    eqBars: Array.prototype.slice.call(document.querySelectorAll('#eq i')),

    neighborPanel: $('neighborPanel'),
    angerText: $('angerText'),
    angerBar: $('angerBar'),
    neighborBubble: $('neighborBubble'),
    neighborNote: $('neighborNote'),

    banner: $('banner'),
    bannerTitle: $('bannerTitle'),
    bannerSub: $('bannerSub'),

    dbValue: $('dbValue'),
    stateTitle: $('stateTitle'),
    stateHint: $('stateHint'),
    comboText: $('comboText'),
    hypeBox: $('hypeBox'),
    hypePct: $('hypePct'),
    hypeBar: $('hypeBar'),
    hypeBtn: $('hypeBtn'),
    hypeBtnText: $('hypeBtnText'),
    zoneTag: $('zoneTag'),
    zoneTitle: $('zoneTitle'),
    zoneRange: $('zoneRange'),
    safeZone: $('safeZone'),
    perfectZone: $('perfectZone'),
    levelMarker: $('levelMarker'),
    ghostZone: $('ghostZone'),
    ghostLabel: $('ghostLabel'),

    simControls: $('simControls'),
    quietBtn: $('quietBtn'),
    loudBtn: $('loudBtn'),
    micControls: $('micControls'),

    countdown: $('countdown'),
    countdownNum: $('countdownNum'),
    countdownLabel: $('countdownLabel'),
    damageLayer: $('damageLayer'),
    flash: $('flash'),

    toast: $('toast'),
    bootError: $('bootError')
  };

  /* ------------------------------------------------------------------------
     本地存档
     ------------------------------------------------------------------------ */

  function readSave() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      var data = raw ? JSON.parse(raw) : {};
      return (data && typeof data === 'object') ? data : {};
    } catch (err) {
      return {};
    }
  }

  var saved = readSave();
  var savedBest = (saved.best && typeof saved.best === 'object') ? saved.best : {};

  function readBest(key) {
    var n = Number(savedBest[key]);
    return (isFinite(n) && n > 0) ? Math.round(n) : 0;
  }

  function readSens() {
    var n = Number(saved.sensitivity);
    return isFinite(n) ? clamp(n, SENS_MIN, SENS_MAX) : 1.1;
  }

  var state = {
    screen: 'menu',
    inputMode: 'sim',
    difficulty: Object.prototype.hasOwnProperty.call(DIFFS, saved.difficulty) ? saved.difficulty : 'normal',
    sound: saved.sound !== false,
    sensitivity: readSens(),
    best: { easy: readBest('easy'), normal: readBest('normal'), hard: readBest('hard') }
  };

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        difficulty: state.difficulty,
        sound: state.sound,
        sensitivity: state.sensitivity,
        best: state.best
      }));
    } catch (err) {
      /* 隐私模式 / 禁用存储时静默失败，不影响游玩 */
    }
  }

  /* ------------------------------------------------------------------------
     音效与背景节拍（全部使用 Web Audio 实时合成，不需要额外音频文件）
     ------------------------------------------------------------------------ */

  var audio = {
    ctx: null,
    master: null,
    sfx: null,
    music: null,
    noise: null,
    baseMaster: 0.55,
    musicState: { active: false, step: 0, next: 0 }
  };
  var MUSIC_STEP = 60 / 104 / 4;

  function ensureAudio() {
    if (!state.sound) return null;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audio.ctx) {
      try {
        var ctx = new AC();
        audio.ctx = ctx;
        audio.master = ctx.createGain();
        audio.master.gain.value = state.sound ? audio.baseMaster : 0;
        audio.master.connect(ctx.destination);
        audio.sfx = ctx.createGain();
        audio.sfx.gain.value = 0.55;
        audio.sfx.connect(audio.master);
        audio.music = ctx.createGain();
        audio.music.gain.value = 0.38;
        audio.music.connect(audio.master);
        var len = Math.floor(ctx.sampleRate * 0.5);
        var buf = ctx.createBuffer(1, len, ctx.sampleRate);
        var data = buf.getChannelData(0);
        for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        audio.noise = buf;
      } catch (err) {
        audio.ctx = null;
        return null;
      }
    }
    if (audio.ctx.state === 'suspended') {
      audio.ctx.resume().catch(function () {});
    }
    return audio.ctx;
  }

  function tone(opts) {
    if (!audio.ctx) return;
    var ctx = audio.ctx;
    var bus = opts.bus === 'music' ? audio.music : audio.sfx;
    if (!bus) return;
    var t = ctx.currentTime + (opts.when || 0);
    var dur = opts.dur || 0.1;
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    o.type = opts.type || 'sine';
    o.frequency.setValueAtTime(opts.freq || 440, t);
    if (opts.slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, opts.gain || 0.05), t + (opts.attack || 0.01));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(bus);
    o.start(t);
    o.stop(t + dur + 0.04);
  }

  function noiseHit(when, dur, gain, hp, bus) {
    if (!audio.ctx || !audio.noise) return;
    var ctx = audio.ctx;
    var dest = bus === 'music' ? audio.music : audio.sfx;
    if (!dest) return;
    var t = ctx.currentTime + (when || 0);
    var src = ctx.createBufferSource();
    src.buffer = audio.noise;
    var f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = hp || 4000;
    var g = ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.0002, gain || 0.03), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.05));
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start(t);
    src.stop(t + (dur || 0.05) + 0.04);
  }

  function sfx(name) {
    if (!state.sound) return;
    if (!ensureAudio()) return;
    var i;
    switch (name) {
      case 'click':
        tone({ freq: 520, dur: 0.045, type: 'triangle', gain: 0.04, attack: 0.004 });
        break;
      case 'tick':
        tone({ freq: 640, dur: 0.07, type: 'square', gain: 0.022 });
        break;
      case 'start':
        [392, 523, 659, 784].forEach(function (f, idx) {
          tone({ freq: f, dur: 0.16, type: 'triangle', gain: 0.05, when: idx * 0.07 });
        });
        break;
      case 'stage':
        [523, 659, 784].forEach(function (f, idx) {
          tone({ freq: f, dur: 0.14, type: 'triangle', gain: 0.045, when: idx * 0.075 });
        });
        break;
      case 'warnLoud':
        tone({ freq: 220, dur: 0.12, type: 'square', gain: 0.026 });
        tone({ freq: 175, dur: 0.16, type: 'square', gain: 0.03, when: 0.13 });
        break;
      case 'warnQuiet':
        tone({ freq: 392, dur: 0.12, type: 'sine', gain: 0.04 });
        tone({ freq: 294, dur: 0.18, type: 'sine', gain: 0.045, when: 0.12 });
        break;
      case 'complaint':
        for (i = 0; i < 3; i++) {
          tone({ freq: 88, dur: 0.09, type: 'square', gain: 0.11, when: i * 0.13, slide: 50 });
        }
        tone({ freq: 220, dur: 0.32, type: 'sawtooth', gain: 0.025, when: 0.4, slide: 90 });
        noiseHit(0.41, 0.12, 0.035, 1200, 'sfx');
        break;
      case 'crash':
        tone({ freq: 440, dur: 0.45, type: 'sawtooth', gain: 0.04, slide: 110 });
        tone({ freq: 330, dur: 0.52, type: 'square', gain: 0.024, slide: 80, when: 0.08 });
        noiseHit(0.02, 0.1, 0.025, 600, 'sfx');
        break;
      case 'perfect':
        tone({ freq: 988, dur: 0.09, type: 'sine', gain: 0.026 });
        tone({ freq: 1319, dur: 0.12, type: 'sine', gain: 0.022, when: 0.07 });
        break;
      case 'strikeWarn':
        tone({ freq: 880, dur: 0.08, type: 'triangle', gain: 0.04 });
        tone({ freq: 880, dur: 0.08, type: 'triangle', gain: 0.035, when: 0.16 });
        noiseHit(0.02, 0.03, 0.022, 5200, 'sfx');
        break;
      case 'strikeGo':
        tone({ freq: 392, dur: 0.16, type: 'square', gain: 0.03, slide: 784 });
        noiseHit(0.03, 0.08, 0.03, 2600, 'sfx');
        break;
      case 'strikeFlip':
        tone({ freq: 659, dur: 0.07, type: 'square', gain: 0.04 });
        tone({ freq: 494, dur: 0.08, type: 'square', gain: 0.04, when: 0.075 });
        tone({ freq: 330, dur: 0.13, type: 'square', gain: 0.045, when: 0.15, slide: 196 });
        noiseHit(0.01, 0.08, 0.035, 4200, 'sfx');
        break;
      case 'strikeSuccess':
        [784, 988, 1319].forEach(function (f, idx) {
          tone({ freq: f, dur: 0.12, type: 'triangle', gain: 0.05, when: idx * 0.065 });
        });
        noiseHit(0.02, 0.07, 0.024, 6000, 'sfx');
        break;
      case 'strikeMiss':
        tone({ freq: 233, dur: 0.22, type: 'sawtooth', gain: 0.04, slide: 98 });
        tone({ freq: 160, dur: 0.2, type: 'square', gain: 0.028, when: 0.08, slide: 70 });
        noiseHit(0.12, 0.12, 0.025, 700, 'sfx');
        break;
      case 'hype':
        [392, 523, 659, 784, 1047, 1319].forEach(function (f, idx) {
          tone({ freq: f, dur: 0.15, type: 'triangle', gain: 0.05, when: idx * 0.055 });
        });
        tone({ freq: 196, dur: 0.32, type: 'square', gain: 0.03, slide: 392 });
        noiseHit(0.06, 0.22, 0.035, 5600, 'sfx');
        break;
      case 'win':
        [523, 659, 784, 1047, 1319].forEach(function (f, idx) {
          tone({ freq: f, dur: 0.2, type: 'triangle', gain: 0.055, when: idx * 0.1 });
        });
        break;
      case 'finish':
        [392, 523, 659].forEach(function (f, idx) {
          tone({ freq: f, dur: 0.18, type: 'triangle', gain: 0.05, when: idx * 0.1 });
        });
        break;
      case 'fail':
        [330, 262, 196, 131].forEach(function (f, idx) {
          tone({ freq: f, dur: 0.2, type: 'sawtooth', gain: 0.035, when: idx * 0.12 });
        });
        break;
      case 'heartbeat':
        tone({ freq: 64, dur: 0.14, type: 'sine', gain: 0.07, attack: 0.01, slide: 40 });
        tone({ freq: 54, dur: 0.18, type: 'sine', gain: 0.05, when: 0.15, attack: 0.01, slide: 34 });
        break;
      default:
        break;
    }
  }

  function startMusic() {
    if (!state.sound || state.inputMode !== 'sim') return;
    if (!ensureAudio()) return;
    audio.musicState.active = true;
    audio.musicState.step = 0;
    audio.musicState.next = audio.ctx.currentTime + 0.06;
  }

  function stopMusic() {
    audio.musicState.active = false;
  }

  function scheduleMusicStep(step, when) {
    // 轻节拍 + 低音，音量克制，不抢游戏提示音
    if (step === 0 || step === 8) {
      tone({ freq: 118, dur: 0.16, type: 'sine', gain: 0.3, when: when, slide: 44, bus: 'music', attack: 0.005 });
    }
    if (step === 4 || step === 12) {
      noiseHit(when, 0.11, 0.085, 1400, 'music');
      tone({ freq: 180, dur: 0.06, type: 'triangle', gain: 0.04, when: when, bus: 'music' });
    }
    if (step % 2 === 0) {
      noiseHit(when, step % 4 === 0 ? 0.035 : 0.022, step % 4 === 0 ? 0.032 : 0.022, 6000, 'music');
    }
    var bassSteps = [0, 3, 6, 8, 11, 14];
    var bassNotes = [55, 55, 65.41, 49, 55, 73.42];
    var bi = bassSteps.indexOf(step);
    if (bi !== -1) {
      tone({ freq: bassNotes[bi], dur: 0.2, type: 'triangle', gain: 0.09, when: when, bus: 'music', attack: 0.012 });
    }
    if (step === 2 || step === 10) {
      [220, 261.63, 329.63].forEach(function (f, idx) {
        tone({ freq: f, dur: 0.32, type: 'sine', gain: idx === 0 ? 0.018 : 0.012, when: when + idx * 0.012, bus: 'music', attack: 0.03 });
      });
    }
  }

  function musicTick() {
    if (!state.sound || !audio.musicState.active || !audio.ctx) return;
    var now = audio.ctx.currentTime;
    if (audio.musicState.next < now) audio.musicState.next = now + 0.05;
    var guard = 0;
    while (audio.musicState.next < now + 0.14 && guard < 8) {
      scheduleMusicStep(audio.musicState.step, audio.musicState.next - now);
      audio.musicState.step = (audio.musicState.step + 1) % 16;
      audio.musicState.next += MUSIC_STEP;
      guard++;
    }
  }

  function toggleSound() {
    state.sound = !state.sound;
    if (audio.ctx && audio.master) {
      var now = audio.ctx.currentTime;
      var target = state.sound ? audio.baseMaster : 0;
      try {
        audio.master.gain.cancelScheduledValues(now);
        audio.master.gain.setTargetAtTime(target, now, 0.03);
      } catch (err) {
        audio.master.gain.value = target;
      }
    }
    if (!state.sound) {
      stopMusic();
    } else {
      ensureAudio();
      if (state.screen === 'game' && round && round.phase === 'playing' && !round.paused && state.inputMode === 'sim') {
        startMusic();
      }
    }
    updateSoundUI();
    saveSettings();
  }

  function updateSoundUI() {
    var btns = document.querySelectorAll('.js-sound');
    Array.prototype.forEach.call(btns, function (btn) {
      var ico = btn.querySelector('.sound-ico');
      if (ico) ico.textContent = state.sound ? '🔊' : '🔇';
      btn.setAttribute('aria-pressed', String(state.sound));
      btn.setAttribute('aria-label', state.sound ? '关闭音效' : '开启音效');
      btn.classList.toggle('is-off', !state.sound);
    });
  }

  /* ------------------------------------------------------------------------
     麦克风输入
     ------------------------------------------------------------------------ */

  var mic = {
    stream: null, ctx: null, analyser: null, data: null,
    ready: false, requesting: false, promise: null
  };
  var micUiSeq = 0;
  var micBusy = false;

  function fakeMicLevel(now) {
    return clamp(56 + 25 * Math.sin(now * 0.0007) + 7 * Math.sin(now * 0.0019 + 1.3), 4, 97);
  }

  function micLevelFromDbfs(dbfs) {
    var raw = clamp((dbfs + 56) / 40 * 100, 0, 100);
    return clamp(50 + (raw - 50) * state.sensitivity, 0, 100);
  }

  function getMicLevel(now) {
    if (FAKE_MIC) {
      if (!mic.ready) return null;
      return fakeMicLevel(now || performance.now());
    }
    if (!mic.ready || !mic.analyser) return null;
    mic.analyser.getFloatTimeDomainData(mic.data);
    var sum = 0;
    var arr = mic.data;
    for (var i = 0; i < arr.length; i++) sum += arr[i] * arr[i];
    var rms = Math.sqrt(sum / arr.length);
    var dbfs = 20 * Math.log10(Math.max(rms, 1e-7));
    return micLevelFromDbfs(dbfs);
  }

  function micErrorMessage(err) {
    var name = err && err.name;
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      return '麦克风权限没开：点地址栏的麦克风图标允许访问，或先用键鼠体感开播。';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
      return '没找到可用的麦克风，键鼠体感照样能开播。';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return '麦克风被别的程序占用了，关掉占用后重试，或先用键鼠体感。';
    }
    if (name === 'NotSupportedError' || name === 'TypeError') {
      return '当前浏览器不支持麦克风收音，请换用新版 Edge / Chrome，或先用键鼠体感。';
    }
    return '麦克风连接失败，可以先用键鼠体感开播。';
  }

  function ensureMic() {
    if (FAKE_MIC) {
      mic.ready = true;
      mic.requesting = false;
      return Promise.resolve(true);
    }
    if (mic.ready && mic.stream && mic.stream.active) return Promise.resolve(true);
    if (mic.requesting && mic.promise) return mic.promise;
    mic.requesting = true;
    mic.promise = (function () {
      return new Promise(function (resolve, reject) {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          var err = new Error('getUserMedia unavailable');
          err.name = window.isSecureContext ? 'NotFoundError' : 'SecurityError';
          reject(err);
          return;
        }
        navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          video: false
        }).then(function (stream) {
          var AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) {
            try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
            var e = new Error('AudioContext unavailable');
            e.name = 'NotSupportedError';
            throw e;
          }
          var ctx = new AC();
          if (ctx.state === 'suspended') ctx.resume().catch(function () {});
          var src = ctx.createMediaStreamSource(stream);
          var analyser = ctx.createAnalyser();
          analyser.fftSize = 2048;
          analyser.smoothingTimeConstant = 0.15;
          src.connect(analyser);
          mic.stream = stream;
          mic.ctx = ctx;
          mic.analyser = analyser;
          mic.data = new Float32Array(analyser.fftSize);
          mic.ready = true;
          mic.requesting = false;
          mic.promise = null;
          var track = stream.getAudioTracks()[0];
          if (track) track.addEventListener('ended', handleMicEnded);
          resolve(true);
        }).catch(function (err) {
          if (mic.stream) {
            try { mic.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
          }
          if (mic.ctx) { try { mic.ctx.close(); } catch (e) {} }
          mic.stream = null;
          mic.ctx = null;
          mic.analyser = null;
          mic.data = null;
          mic.ready = false;
          mic.requesting = false;
          mic.promise = null;
          reject(err);
        });
      });
    })();
    return mic.promise;
  }

  function stopMic() {
    try { if (mic.stream) mic.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (err) {}
    try { if (mic.ctx && mic.ctx.state !== 'closed') mic.ctx.close(); } catch (err) {}
    mic.stream = null;
    mic.ctx = null;
    mic.analyser = null;
    mic.data = null;
    mic.ready = false;
    mic.requesting = false;
    mic.promise = null;
  }

  function handleMicEnded() {
    if (!mic.ready) return;
    stopMic();
    if (state.inputMode !== 'mic') return;
    state.inputMode = 'sim';
    updateInputUI();
    setStartBusy(false);
    if (state.screen === 'game' && round && !round.paused && (round.phase === 'playing' || round.phase === 'countdown')) {
      releaseAllInputs();
      showToast('麦克风断开了，已切到键鼠体感：用 ↑/↓ 继续！', 'error', 4500);
    } else if (state.screen === 'menu') {
      setInputError('麦克风断开了，先用键鼠体感开播吧。');
      showToast('麦克风断开了，已切到键鼠体感。', 'error', 3600);
    }
  }

  function setStartBusy(busy) {
    micBusy = busy;
    els.startBtn.disabled = busy;
    els.startSub.textContent = busy ? '正在连接麦克风…' : '撑满 60 秒 · 当心邻居敲门';
    els.startBtn.classList.toggle('is-busy', busy);
  }

  function setInputError(message) {
    if (!message) {
      els.inputError.hidden = true;
      els.inputError.textContent = '';
      return;
    }
    els.inputError.textContent = message;
    els.inputError.hidden = false;
  }

  function preparePreviewLevel() {
    ui.previewLevel = 56;
    setWidth(els.micPreviewFill, 56);
    setText(els.micPreviewNum, '56');
  }

  function selectInput(mode, options) {
    options = options || {};
    if (mode !== 'mic') mode = 'sim';

    if (mode === 'sim') {
      micUiSeq++;
      state.inputMode = 'sim';
      stopMic();
      setStartBusy(false);
      setInputError('');
      updateInputUI();
      saveSettings();
      return Promise.resolve(true);
    }

    // 已经连着麦克风且没有强制重连
    if (state.inputMode === 'mic' && mic.ready && !options.force) {
      updateInputUI();
      return Promise.resolve(true);
    }
    // 已经有一次连接正在进行中，让它自然完成
    if (state.inputMode === 'mic' && mic.requesting) {
      updateInputUI();
      return Promise.resolve(false);
    }

    var seq = ++micUiSeq;
    state.inputMode = 'mic';
    setInputError('');
    updateInputUI();
    setText(els.micPreviewStatus, FAKE_MIC ? '正在准备演示麦克风…' : '正在连接麦克风…');
    setText(els.micPreviewNum, '--');
    setWidth(els.micPreviewFill, 0);
    setStartBusy(true);

    return ensureMic().then(function () {
      if (seq !== micUiSeq) {
        if (state.inputMode !== 'mic') stopMic();
        return false;
      }
      if (state.inputMode !== 'mic') {
        stopMic();
        return false;
      }
      preparePreviewLevel();
      setText(els.micPreviewStatus, FAKE_MIC ? '演示麦克风已连接 · 说句话试试' : '麦克风已连接 · 对着它说句话试试');
      setStartBusy(false);
      return true;
    }).catch(function (err) {
      if (seq !== micUiSeq) return false;
      state.inputMode = 'sim';
      stopMic();
      setStartBusy(false);
      updateInputUI();
      var msg = micErrorMessage(err);
      setInputError(msg);
      showToast(msg, 'error', 4600);
      saveSettings();
      return false;
    });
  }

  /* ------------------------------------------------------------------------
     键盘与模拟输入状态
     ------------------------------------------------------------------------ */

  var held = {
    upKeys: new Set(),
    downKeys: new Set(),
    upPointers: new Set(),
    downPointers: new Set()
  };
  var SIM_UP_KEYS = new Set(['ArrowUp', 'KeyW']);
  var SIM_DOWN_KEYS = new Set(['ArrowDown', 'KeyS']);

  function releaseAllInputs() {
    held.upKeys.clear();
    held.downKeys.clear();
    held.upPointers.clear();
    held.downPointers.clear();
    if (els.quietBtn) els.quietBtn.classList.remove('is-held');
    if (els.loudBtn) els.loudBtn.classList.remove('is-held');
  }

  function bindHoldButton(btn, dir) {
    var pointerSet = dir === 'up' ? held.upPointers : held.downPointers;
    function canUse() {
      return state.screen === 'game' && round && !round.paused && (round.phase === 'playing' || round.phase === 'countdown');
    }
    btn.addEventListener('pointerdown', function (e) {
      if (!canUse()) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      ensureAudio();
      pointerSet.add(e.pointerId);
      btn.classList.add('is-held');
      try { btn.setPointerCapture(e.pointerId); } catch (err) {}
    });
    function releasePointer(e) {
      if (!pointerSet.has(e.pointerId)) return;
      pointerSet.delete(e.pointerId);
      if (pointerSet.size === 0) btn.classList.remove('is-held');
    }
    btn.addEventListener('pointerup', releasePointer);
    btn.addEventListener('pointercancel', releasePointer);
    btn.addEventListener('lostpointercapture', releasePointer);
    btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  }

  /* ------------------------------------------------------------------------
     游戏回合状态
     ------------------------------------------------------------------------ */

  var round = null;
  var bannerTimer = 0;
  var toastTimer = 0;
  var shakeTimer = 0;
  var knockTimer = 0;
  var ui = {
    previewLevel: 56,
    previewStatusText: ''
  };
  var wave = { ctx: null, w: 0, h: 0, dpr: 1, clock: 0 };

  function makeRound() {
    var phases = [Math.random() * TAU, Math.random() * TAU, Math.random() * TAU];
    var diff = DIFFS[state.difficulty];
    var strikes = buildStrikeSchedule();
    return {
      phase: 'idle',
      paused: false,
      elapsed: 0,
      countdownTotal: 0,
      countdownRemaining: 0,
      lastCount: -1,
      level: 56,
      center: 56,
      half: 12.5 * diff.width,
      bias: 0,
      stageIndex: 0,
      phases: phases,
      wave0: zoneWaveAt(0, phases),
      hp: 100,
      viewers: VIEWER_START,
      peakViewers: VIEWER_START,
      neighbor: 0,
      score: 0,
      combo: 0,
      maxCombo: 0,
      isPerfectNow: false,
      perfectTime: 0,
      goodTime: 0,
      complaintCount: 0,
      crashCount: 0,
      status: 'good',
      warnCooldown: 0,
      graceLoud: 0,
      graceQuiet: 0,
      chatTimer: 0.9,
      strikes: strikes,
      strikeCursor: 0,
      strike: null,
      strikeHits: 0,
      strikeMisses: 0,
      strikeTotal: strikes.length,
      hype: 0,
      hypeActive: 0,
      hypeUses: 0,
      heartbeatTimer: 0.35,
      cue: null,
      result: null
    };
  }

  function buildStrikeSchedule() {
    if (!IS_DEBUG_ROUND) {
      return STRIKE_SCHEDULE.map(function (s) {
        return {
          at: s.at, lead: s.lead, dur: s.dur, type: s.type, center: s.center,
          flipCenter: s.flipCenter, flipType: s.flipType, flipAfter: s.flipAfter,
          name: s.name, sub: s.sub
        };
      });
    }
    var list = [];
    var interval = Math.max(1.7, ROUND_LENGTH / 9);
    var t = Math.max(1.2, ROUND_LENGTH * 0.12);
    var idx = 0;
    while (t < ROUND_LENGTH - 1.0) {
      var low = idx % 2 === 0;
      var isFlip = idx > 0 && idx % 3 === 0;
      var def = {
        at: Number(t.toFixed(2)), lead: isFlip ? 0.8 : 0.95, dur: isFlip ? 1.45 : 1.1,
        type: low ? 'low' : 'high', center: low ? 28 : 80,
        name: low ? '测试令·收声' : '测试令·拉高',
        sub: low ? '压低音量测试' : '拉高音量测试'
      };
      if (isFlip) {
        def.name = '测试令·回马枪';
        def.sub = '两段变向测试';
        def.flipCenter = low ? 72 : 36;
        def.flipType = low ? 'high' : 'low';
        def.flipAfter = 0.45;
      }
      list.push(def);
      t += interval;
      idx++;
    }
    return list;
  }

  function zoneWaveAt(p, phases) {
    return 0.55 * Math.sin(TAU * 1.85 * p + phases[0])
      + 0.30 * Math.sin(TAU * 4.2 * p + phases[1])
      + 0.15 * Math.sin(TAU * 6.6 * p + phases[2]);
  }

  function rawHalfAt(p, st) {
    var diff = DIFFS[state.difficulty];
    return lerp(12.5, 7.2, Math.pow(p, 0.82)) * diff.width * st.half;
  }

  function baseZoneAt(elapsed, st, bias) {
    var diff = DIFFS[state.difficulty];
    var p = clamp(elapsed / ROUND_LENGTH, 0, 1);
    var amp = lerp(8.5, 22, Math.pow(p, 0.85)) * diff.drift;
    var waveDiff = zoneWaveAt(p, round.phases) - round.wave0;
    var half = rawHalfAt(p, st);
    var center = 56 + amp * waveDiff + bias;
    center = clamp(center, 16 + half, 84 - half);
    return { center: center, half: half };
  }

  function strikeCenterValue(def, half, flipped) {
    var raw = flipped && def.flipCenter != null ? def.flipCenter : def.center;
    return clamp(raw, 16 + half, 84 - half);
  }

  function strikeCenterFor(def, half) {
    return strikeCenterValue(def, half, false);
  }

  function strikeTypeAt(def, flipped) {
    return flipped && def.flipType ? def.flipType : def.type;
  }

  function computeZone() {
    var st = STAGES[round.stageIndex];
    var diff = DIFFS[state.difficulty];
    var base = baseZoneAt(round.elapsed, st, round.bias);
    if (round.strike && round.strike.phase === 'active') {
      var half = Math.max(3.8, base.half * STRIKE_WIDTH * diff.attackWidth);
      round.center = strikeCenterValue(round.strike.def, half, round.strike.segment === 1);
      round.half = half;
    } else {
      round.center = base.center;
      round.half = base.half;
    }
  }

  function stageIndexAt(elapsed) {
    var idx = 0;
    for (var i = STAGES.length - 1; i >= 0; i--) {
      if (elapsed >= STAGES[i].at * ROUND_LENGTH - 1e-9) {
        idx = i;
        break;
      }
    }
    return idx;
  }

  function comboMult() {
    return 1 + Math.min(round.combo, 24) * 0.05;
  }

  /* ------------------------------------------------------------------------
     声区突袭与爆梗
     ------------------------------------------------------------------------ */

  function strikeHalfAt(def) {
    var idx = stageIndexAt(def.at);
    var p = clamp(def.at / ROUND_LENGTH, 0, 1);
    return Math.max(3.8, rawHalfAt(p, STAGES[idx]) * STRIKE_WIDTH * DIFFS[state.difficulty].attackWidth);
  }

  function getStrikePreview() {
    if (!round || !round.strike) return null;
    var s = round.strike;
    var flipped = s.segment === 1;
    if (s.phase === 'warn') {
      var half = strikeHalfAt(s.def);
      return {
        mode: 'warn',
        def: s.def,
        center: strikeCenterFor(s.def, half),
        half: half,
        type: s.def.type,
        segment: 0,
        flipped: false,
        firstHit: false,
        remaining: Math.max(0, s.def.at - round.elapsed)
      };
    }
    if (s.phase === 'active') {
      return {
        mode: 'active', def: s.def, center: round.center, half: round.half,
        type: strikeTypeAt(s.def, flipped), segment: s.segment || 0, flipped: flipped,
        firstHit: !!s.firstHit, remaining: Math.max(0, s.def.at + s.def.dur - round.elapsed)
      };
    }
    return null;
  }

  function onStrikeWarn(s) {
    var diff = DIFFS[state.difficulty];
    var tone = s.def.type === 'low' ? 'quiet' : 'loud';
    var waitSeconds = s.def.lead * diff.lead;
    var flipNote = s.def.flipCenter != null ? ' · 二段变向' : '';
    sfx('strikeWarn');
    showBanner('⚠ 声区突袭预警', s.def.name + ' · ' + waitSeconds.toFixed(1) + ' 秒后落点' + flipNote, Math.max(900, waitSeconds * 1000 - 200), tone);
    addChat('event', '预告：' + s.def.sub + (s.def.flipCenter != null ? '（二段）' : ''), '房管');
  }

  function beginStrike(s) {
    s.phase = 'active';
    s.hitTime = 0;
    s.segment = 0;
    s.firstHit = false;
    s.success = false;
    s.flipped = false;
    var tone = s.def.type === 'low' ? 'quiet' : 'loud';
    var hint = s.def.type === 'low' ? '声区左移：按住收声，切到绿区！' : '声区右移：按住大声，切到绿区！';
    if (s.def.flipCenter != null) hint += ' 后面还有回马枪！';
    sfx('strikeGo');
    showBanner('⚡ ' + s.def.name, hint, 1300, tone);
    addChat('event', s.def.type === 'low' ? '声区左移，快收声！' : '声区右移，快拉高！', '房管');
  }

  function flipStrike(s) {
    s.segment = 1;
    s.flipped = true;
    s.hitTime = 0;
    var typeNow = strikeTypeAt(s.def, true);
    var tone = typeNow === 'low' ? 'quiet' : 'loud';
    var targetText = typeNow === 'low' ? '声区突然收声：快压下去！' : '声区突然拉高：快切大声！';
    sfx('strikeFlip');
    shake('soft');
    flash(typeNow === 'low' ? '#7cc4ff' : '#ff5c4d');
    showBanner('↩ 回马枪！', targetText, 1100, tone);
    addChat('event', pick(CHAT.flipWarn), '房管');
  }

  function awardFirstHit(s) {
    var diff = DIFFS[state.difficulty];
    var st = STAGES[round.stageIndex];
    var burst = round.hypeActive > 0;
    var gain = Math.round(45 * diff.score * st.mult * comboMult() * (burst ? HYPE.scoreMult : 1));
    round.score += gain;
    if (!burst) round.hype = Math.min(100, round.hype + 6);
    s.firstHit = true;
    s.hitTime = 0;
    round.cue = {
      until: round.elapsed + 0.95,
      badge: '第一段接住！',
      title: '准备回马枪！',
      hint: '声区马上二次变向，别松手 · +' + fmtInt(gain)
    };
    showDamage('第一段接住！', 'good');
    sfx('perfect');
  }

  function awardStrikeHit(s) {
    var diff = DIFFS[state.difficulty];
    var st = STAGES[round.stageIndex];
    var burst = round.hypeActive > 0;
    var chase = s.segment === 1 && s.firstHit;
    var bonusMult = chase ? 1.5 : 1;
    var gain = Math.round(STRIKE_SUCCESS_BONUS * diff.score * st.mult * comboMult() * (burst ? HYPE.scoreMult : 1) * bonusMult);
    var hypeGain = HYPE.strikeGain + (chase ? 8 : 0);
    round.score += gain;
    round.strikeHits++;
    round.hp = Math.min(100, round.hp + (chase ? 4.2 : 2.5));
    if (!burst) round.hype = Math.min(100, round.hype + hypeGain);
    s.success = true;
    round.cue = {
      until: round.elapsed + 1.0,
      badge: chase ? '回马枪二段！' : '接招成功！',
      title: chase ? '回马枪二段全接住！' : '稳稳接住声区突袭！',
      hint: '+' + fmtInt(gain) + ' 热度 · 节目效果 ' + (burst ? '爆梗加成' : '+' + hypeGain)
    };
    showBanner(chase ? '↩ 回马枪二段接住！' : '接招成功！', '+' + fmtInt(gain) + ' 热度 · 节目效果 ' + (burst ? '爆梗加成' : '+' + hypeGain), 1200, 'go');
    showDamage('+' + fmtInt(gain) + (chase ? ' 回马枪二段！' : ' 接招成功！'), 'good');
    flash('#ffd43b');
    sfx('strikeSuccess');
    addChat('event', pick(CHAT.strikeSuccess), '房管');
  }

  function finishStrike(s) {
    var diff = DIFFS[state.difficulty];
    round.strike = null;
    round.strikeCursor = s.index + 1;
    if (s.success) return false;

    var partial = s.segment === 1 && s.firstHit;
    var typeNow = strikeTypeAt(s.def, s.segment === 1);
    var dmg = partial ? Math.max(2, diff.attackDamage - 2) : diff.attackDamage;
    round.strikeMisses++;
    round.combo = 0;
    round.hp = Math.max(0, round.hp - dmg);
    var tone = typeNow === 'low' ? 'quiet' : 'loud';
    if (typeNow === 'low') {
      round.viewers = Math.max(0, round.viewers - 110 * diff.pressure);
      round.graceQuiet = Math.max(round.graceQuiet, 0.25);
    } else {
      round.neighbor = Math.min(100, round.neighbor + 10 * diff.pressure);
      round.graceLoud = Math.max(round.graceLoud, 0.25);
    }
    showDamage('-' + dmg + (partial ? ' 回马枪二段没接住！' : ' 声区没接住！'), tone);
    flash(tone === 'quiet' ? '#7cc4ff' : '#ff5c4d');
    shake('soft');
    showBanner(partial ? '回马枪二段落空！' : '突袭落空！', '直播状态 -' + dmg + ' · 下一波盯紧落点', 1400, tone);
    sfx('strikeMiss');
    addChat('event', pick(CHAT.strikeMiss), '房管');

    if (round.hp <= 0) {
      round.hp = 0;
      updateHud();
      renderTrack();
      endRound(false);
      return true;
    }
    return false;
  }

  function updateStrikeState() {
    var diff = DIFFS[state.difficulty];
    var s = round.strike;

    if (!s) {
      while (round.strikeCursor < round.strikes.length
        && round.elapsed >= round.strikes[round.strikeCursor].at + round.strikes[round.strikeCursor].dur) {
        round.strikeCursor++;
      }
      var def = round.strikes[round.strikeCursor];
      if (!def) return false;
      if (round.elapsed >= def.at) {
        round.strike = { def: def, index: round.strikeCursor, phase: 'warn', hitTime: 0, success: false, segment: 0, firstHit: false, flipped: false };
        beginStrike(round.strike);
        return false;
      }
      if (round.elapsed >= def.at - def.lead * diff.lead) {
        round.strike = { def: def, index: round.strikeCursor, phase: 'warn', hitTime: 0, success: false, segment: 0, firstHit: false, flipped: false };
        onStrikeWarn(round.strike);
      }
      return false;
    }

    if (s.phase === 'warn') {
      if (round.elapsed >= s.def.at) {
        if (round.elapsed >= s.def.at + s.def.dur) return finishStrike(s);
        beginStrike(s);
      }
      return false;
    }
    if (s.phase === 'active' && s.segment === 0 && s.def.flipCenter != null
      && round.elapsed >= s.def.at + s.def.flipAfter) {
      flipStrike(s);
    }
    if (s.phase === 'active' && round.elapsed >= s.def.at + s.def.dur) {
      return finishStrike(s);
    }
    return false;
  }

  function updateStrikeProgress(dt) {
    var s = round.strike;
    if (!s || s.phase !== 'active' || s.success) return;
    if (round.status !== 'good' && round.status !== 'perfect') return;
    if (s.segment === 0 && s.firstHit) return;
    s.hitTime += dt;
    if (s.hitTime < DIFFS[state.difficulty].successTime) return;
    if (s.def.flipCenter != null && s.segment === 0) {
      awardFirstHit(s);
      return;
    }
    // 回马枪必须两段都接住才算成功；第一段漏掉后，追到第二段也按落空结算
    if (s.def.flipCenter != null && s.segment === 1 && !s.firstHit) return;
    awardStrikeHit(s);
  }

  function onHypeEnd() {
    els.app.classList.remove('is-burst');
    addChat('event', pick(CHAT.hypeEnd), '房管');
  }

  function updateHype(dt) {
    var inZone = round.status === 'good' || round.status === 'perfect';
    if (round.hypeActive > 0) {
      round.hypeActive = Math.max(0, round.hypeActive - dt);
      round.hype = 100 * (round.hypeActive / HYPE.duration);
      if (round.hypeActive <= 0) {
        round.hypeActive = 0;
        round.hype = 0;
        onHypeEnd();
      }
    } else if (inZone) {
      round.hype = Math.min(100, round.hype + (round.status === 'perfect' ? HYPE.perfectGain : HYPE.goodGain) * dt);
    } else {
      round.hype = Math.max(0, round.hype - HYPE.decay * dt);
    }
  }

  function activateHype() {
    if (!round || state.screen !== 'game' || round.phase !== 'playing' || round.paused) return false;
    if (round.hypeActive > 0 || round.hype < 99.5) return false;

    round.hypeActive = HYPE.duration;
    round.hype = 100;
    round.hypeUses++;
    els.app.classList.add('is-burst');
    round.cue = {
      until: round.elapsed + 1.3,
      badge: '爆梗时间',
      title: '🔥 爆梗开大！',
      hint: '热度 ×' + HYPE.scoreMult.toFixed(2) + ' · 同接 ×' + HYPE.viewerMult.toFixed(1) + ' · 回血加速'
    };
    flash('#ffd43b');
    shake('soft');
    showBanner('爆梗时间！', HYPE.duration + ' 秒内热度 ×' + HYPE.scoreMult.toFixed(2) + ' · 同接 ×' + HYPE.viewerMult.toFixed(1) + ' · 回血加速 · 邻居怒气快退', 1600, 'go');
    sfx('hype');
    addChat('event', pick(CHAT.hype), '房管');
    updateHud();
    renderStateUI();
    return true;
  }

  /* ------------------------------------------------------------------------
     计时器、横幅、飘字与震动
     ------------------------------------------------------------------------ */

  function hideBanner() {
    clearTimeout(bannerTimer);
    els.banner.classList.remove('is-show');
  }

  function showBanner(title, sub, duration, tone) {
    setText(els.bannerTitle, title || '');
    setText(els.bannerSub, sub || '');
    els.banner.dataset.tone = tone || 'good';
    els.banner.classList.remove('is-show');
    // 触发重排，让横幅可以连续弹出
    void els.banner.offsetWidth;
    els.banner.classList.add('is-show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () {
      els.banner.classList.remove('is-show');
    }, Math.max(600, duration || 2000));
  }

  function showToast(message, tone, duration) {
    els.toast.textContent = message;
    els.toast.dataset.tone = tone || '';
    els.toast.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove('is-show');
    }, duration || 3200);
  }

  function flash(color) {
    if (prefersReducedMotion() || !els.flash || !els.flash.animate) return;
    els.flash.style.setProperty('--flash-color', color);
    try {
      els.flash.getAnimations().forEach(function (a) { a.cancel(); });
      els.flash.animate(
        [{ opacity: 0.92 }, { opacity: 0 }],
        { duration: 520, easing: 'ease-out' }
      );
    } catch (err) {
      /* 动画不支持时忽略 */
    }
  }

  function shake(kind) {
    if (prefersReducedMotion()) return;
    els.app.classList.remove('is-shaking', 'is-shaking-soft');
    void els.app.offsetWidth;
    els.app.classList.add(kind === 'hard' ? 'is-shaking' : 'is-shaking-soft');
    clearTimeout(shakeTimer);
    shakeTimer = setTimeout(function () {
      els.app.classList.remove('is-shaking', 'is-shaking-soft');
    }, kind === 'hard' ? 430 : 300);
  }

  function showDamage(text, tone) {
    var el = document.createElement('div');
    el.className = 'damage-float';
    el.dataset.tone = tone || 'loud';
    el.textContent = text;
    el.style.left = (50 + (Math.random() * 16 - 8)).toFixed(1) + '%';
    el.style.top = (33 + (Math.random() * 8 - 4)).toFixed(1) + '%';
    els.damageLayer.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 1400);
  }

  /* ------------------------------------------------------------------------
     聊天 / 弹幕
     ------------------------------------------------------------------------ */

  function addChat(tone, text, who) {
    var item = document.createElement('div');
    item.className = 'chat-item';
    item.dataset.tone = tone || 'good';
    var user = document.createElement('span');
    user.className = 'chat-user';
    user.textContent = '@' + (who || pick(USERS));
    var msg = document.createElement('span');
    msg.textContent = text;
    item.appendChild(user);
    item.appendChild(msg);
    els.chatList.appendChild(item);
    while (els.chatList.children.length > 5) {
      els.chatList.removeChild(els.chatList.firstElementChild);
    }
  }

  /* ------------------------------------------------------------------------
     游戏 HUD / 声压轨 / 状态文案
     ------------------------------------------------------------------------ */

  function updateHud() {
    if (!round) return;
    var hp = clamp(round.hp, 0, 100);
    var hpRounded = Math.round(hp);
    setText(els.hpText, String(hpRounded));
    setWidth(els.hpBar, hp);
    els.hpBar.style.backgroundColor = hp <= 30 ? '#ff5c4d' : (hp <= 60 ? '#ffd43b' : '#7cff8a');
    if (els.hpBar.parentElement) els.hpBar.parentElement.setAttribute('aria-valuenow', String(hpRounded));

    setText(els.heatText, fmtInt(round.score));
    setText(els.viewerText, fmtInt(round.viewers));
    setWidth(els.viewerBar, round.viewers / VIEWER_BAR_MAX * 100);

    var anger = clamp(round.neighbor, 0, 100);
    setText(els.angerText, Math.round(anger) + '%');
    setWidth(els.angerBar, anger);
    setText(els.comboText, 'x' + comboMult().toFixed(1));

    var hypePct = clamp(round.hype, 0, 100);
    setText(els.hypePct, Math.round(hypePct) + '%');
    setWidth(els.hypeBar, hypePct);
    if (els.hypeBar && els.hypeBar.parentElement) {
      els.hypeBar.parentElement.setAttribute('aria-valuenow', String(Math.round(hypePct)));
    }
    var hypeActiveNow = round.hypeActive > 0;
    var canCast = !hypeActiveNow && hypePct >= 99.5 && round.phase === 'playing'
      && !round.paused && state.screen === 'game';
    if (els.hypeBox) {
      els.hypeBox.classList.toggle('is-ready', canCast);
      els.hypeBox.classList.toggle('is-active', hypeActiveNow);
    }
    if (els.hypeBtn) {
      els.hypeBtn.disabled = !canCast;
      els.hypeBtn.setAttribute('aria-label', hypeActiveNow
        ? '爆梗进行中，剩余 ' + round.hypeActive.toFixed(1) + ' 秒'
        : (canCast ? '释放爆梗（F 键）' : '节目效果未攒满'));
    }
    setText(els.hypeBtnText, hypeActiveNow ? '爆梗中' : (canCast ? '爆梗!' : '爆梗'));
    updatePressureUI(hp);
  }

  function updatePressureUI(hp) {
    var playing = state.screen === 'game' && round.phase === 'playing' && !round.paused;
    var pressure = 0;
    if (playing) {
      var timeLeft = Math.max(0, ROUND_LENGTH - round.elapsed);
      pressure = Math.max(
        0.07 + Math.max(0, 100 - hp) / 100 * 0.62,
        round.neighbor / 100 * 0.55
      );
      if (round.strike) pressure = Math.max(pressure, round.strike.phase === 'active' ? 0.55 : 0.38);
      pressure = Math.max(pressure, Math.max(0, (12 - timeLeft) / 12) * 0.35);
      if (round.hp <= 32) pressure = Math.max(pressure, 0.55 + (32 - round.hp) / 32 * 0.28);
      if (round.hypeActive > 0) pressure *= 0.55;
    }
    els.app.classList.toggle('is-critical', playing && round.hp <= 32);
    els.app.classList.toggle('is-final', playing && round.stageIndex === 3);
    els.app.style.setProperty('--pressure', clamp(pressure, 0, 0.95).toFixed(2));
  }

  function resetPressureUI() {
    els.app.classList.remove('is-critical', 'is-final');
    els.app.style.setProperty('--pressure', '0');
  }

  function renderTrack() {
    if (!round) return;
    setText(els.dbValue, String(Math.round(clamp(round.level, 0, 100))));
    var left = clamp(round.center - round.half, 0, 100);
    var width = clamp(round.half * 2, 0, 100 - left);
    els.safeZone.style.left = left.toFixed(2) + '%';
    els.safeZone.style.width = width.toFixed(2) + '%';
    els.levelMarker.style.left = clamp(round.level, 0, 100).toFixed(2) + '%';

    var preview = round.phase === 'playing' ? getStrikePreview() : null;
    els.zoneTag.style.left = clamp(preview ? preview.center : round.center, 12, 88).toFixed(2) + '%';
    els.zoneTag.classList.remove('is-strike', 'is-low', 'is-high', 'is-warn', 'is-live');
    if (els.ghostZone) els.ghostZone.hidden = true;
    els.app.dataset.strike = 'none';
    setText(els.zoneTitle, '黄金声区');
    setText(els.zoneRange, Math.round(round.center - round.half) + ' – ' + Math.round(round.center + round.half));

    if (preview) {
      var type = preview.type;
      els.app.dataset.strike = type;
      els.zoneTag.classList.add('is-strike', 'is-' + type, preview.mode === 'warn' ? 'is-warn' : 'is-live');
      setText(els.zoneRange, Math.round(preview.center - preview.half) + ' – ' + Math.round(preview.center + preview.half));

      if (preview.mode === 'warn') {
        setText(els.zoneTitle, '⚠ ' + preview.def.name + ' ' + preview.remaining.toFixed(1) + 's');
        if (els.ghostZone) {
          var gl = clamp(preview.center - preview.half, 0, 100);
          var gw = clamp(preview.half * 2, 0, 100 - gl);
          els.ghostZone.hidden = false;
          els.ghostZone.dataset.type = type;
          els.ghostZone.style.left = gl.toFixed(2) + '%';
          els.ghostZone.style.width = gw.toFixed(2) + '%';
          if (els.ghostLabel) setText(els.ghostLabel, preview.remaining.toFixed(1) + 's');
        }
      } else {
        if (preview.flipped) {
          setText(els.zoneTitle, '↩ 回马枪 · 快跟过去！');
        } else if (preview.firstHit) {
          setText(els.zoneTitle, '↩ 第一段稳了 · 等回马枪');
        } else {
          setText(els.zoneTitle, '⚡ ' + (type === 'low' ? '收声突袭' : '拉高突袭') + ' · 接住！');
        }
      }
    }
  }

  function renderStateUI() {
    if (!round) return;
    var badge, title, hint, note;
    var playing = round.phase === 'playing';

    if (!playing) {
      badge = '准备开播';
      title = '准备开播';
      hint = '把声音稳到绿色声区';
      note = '安静中…';
    } else {
      var copy = STATE_COPY[round.status] || STATE_COPY.good;
      badge = copy[0];
      title = copy[1];
      hint = copy[2];

      var strikeNow = round.strike;
      var strikeType = strikeNow ? strikeTypeAt(strikeNow.def, strikeNow.segment === 1) : '';
      if (round.cue && round.cue.until > round.elapsed) {
        badge = round.cue.badge;
        title = round.cue.title;
        hint = round.cue.hint;
      } else if (strikeNow && strikeNow.phase === 'warn') {
        badge = '⚠ 声区突袭预警';
        title = strikeNow.def.type === 'low' ? '准备收声！' : '准备拉高！';
        hint = strikeNow.def.name + ' · ' + Math.max(0, strikeNow.def.at - round.elapsed).toFixed(1)
          + ' 秒后声区瞬移' + (strikeNow.def.flipCenter != null ? ' · 带二段回马枪' : '');
      } else if (strikeNow && strikeNow.phase === 'active' && !strikeNow.success) {
        if (strikeNow.segment === 1) {
          badge = strikeNow.firstHit ? '↩ 回马枪二段' : '↩ 回马枪（第一段已漏）';
          title = strikeType === 'low' ? '回马枪！快压下去！' : '回马枪！快切大声！';
          hint = strikeNow.firstHit
            ? '声区已经变向 · 累计 ' + DIFFS[state.difficulty].successTime.toFixed(2) + ' 秒接住 · 落空 -' + Math.max(2, DIFFS[state.difficulty].attackDamage - 2)
            : '第一段已漏，二段追到也按落空 · 落空 -' + DIFFS[state.difficulty].attackDamage;
        } else if (strikeNow.firstHit) {
          badge = '第一段接住！';
          title = '稳住，回马枪要来了！';
          hint = '声区马上二次变向，别松手 · 二段落空 -' + Math.max(2, DIFFS[state.difficulty].attackDamage - 2);
        } else {
          badge = '⚡ 声区突袭';
          title = strikeType === 'low' ? '快切到左边！' : '快切到右边！';
          hint = '进入绿区累计 ' + DIFFS[state.difficulty].successTime.toFixed(2) + ' 秒接招 · 落空 -' + DIFFS[state.difficulty].attackDamage
            + (strikeNow.def.flipCenter != null ? ' · 后面还有回马枪' : '');
        }
      }

      if ((round.cue && round.cue.until > round.elapsed) || strikeNow) {
        note = round.status === 'loud' ? '先稳住，别让邻居补刀！'
          : (round.status === 'quiet' ? '太安静了，赶紧开口！' : '盯紧落点，绿区接招！');
      } else if (round.status === 'loud') {
        if (round.neighbor >= 75) note = '邻居正在穿拖鞋！';
        else if (round.neighbor >= 45) note = '隔壁好像听见了…';
        else note = '隔壁正在竖耳朵…';
      } else if (round.status === 'quiet') {
        if (round.viewers <= 650) note = '同接快掉没了…';
        else note = '弹幕都在问人在哪…';
      } else if (round.status === 'perfect') {
        note = '完美！邻居也挑不出毛病';
      } else {
        if (round.stageIndex === 1) note = '午睡时间，轻一点…';
        else if (round.stageIndex === 2) note = '观众想听点动静…';
        else note = '安静中…';
      }
    }

    setText(els.stateBadge, badge);
    setText(els.stateTitle, title);
    setText(els.stateHint, hint);
    setText(els.neighborNote, note);

    var trendText = '+0/s';
    var trendClass = '';
    if (playing) {
      if (round.status === 'good' || round.status === 'perfect') {
        var gain = viewerGainPerSec(round.status === 'perfect');
        trendText = '+' + Math.round(gain) + '/s';
      } else if (round.status === 'quiet') {
        if (round.graceQuiet > 0) {
          trendText = '±0/s';
          trendClass = 'is-neutral';
        } else {
          var gap = Math.max(0, (round.center - round.half) - round.level);
          var loss = Math.round(viewerLossPerSec(gap));
          trendText = '-' + loss + '/s';
          trendClass = 'is-negative';
        }
      } else {
        trendText = '±0/s';
        trendClass = 'is-neutral';
      }
    }
    setText(els.viewerTrend, trendText);
    if (els.viewerTrend.className !== trendClass) els.viewerTrend.className = trendClass;
  }

  function renderStateOnlyForCountdown() {
    // 倒计时期间只需保持“准备开播”的文案与状态
    renderStateUI();
  }

  /* ------------------------------------------------------------------------
     音量输入与生存计算
     ------------------------------------------------------------------------ */

  function updateLevel(dt, now) {
    if (state.inputMode === 'mic') {
      if (!mic.ready) return;
      var target = getMicLevel(now);
      if (target == null) return;
      var tau = target > round.level ? 0.10 : 0.16;
      round.level += (target - round.level) * (1 - Math.exp(-dt / tau));
      round.level = clamp(round.level, 0, 100);
      return;
    }
    var up = held.upKeys.size > 0 || held.upPointers.size > 0;
    var down = held.downKeys.size > 0 || held.downPointers.size > 0;
    if (up && !down) {
      round.level = Math.min(100, round.level + 70 * dt);
    } else if (down && !up) {
      round.level = Math.max(0, round.level - 70 * dt);
    } else {
      // 松手后回落到偏安静的水平：不说话就会冷场，逼玩家持续接话
      round.level += (REST_LEVEL - round.level) * (1 - Math.exp(-dt * 1.0));
      round.level = clamp(round.level, 0, 100);
    }
  }

  function setFaceMeme(isMeme) {
    if (!els.streamerFace) return;
    var targetSrc = isMeme ? MEME_SRC : AVATAR_SRC;
    if (els.streamerFace.getAttribute('src') !== targetSrc) {
      els.streamerFace.setAttribute('src', targetSrc);
    }
    els.streamerFace.classList.toggle('is-meme', !!isMeme);
    els.streamerFace.alt = isMeme ? '折翼纸飞机红温表情包' : '折翼纸飞机头像';
  }

  function onStatusChanged(prev, next) {
    els.app.dataset.state = next;
    var diff = DIFFS[state.difficulty];
    if (next === 'loud') {
      setFaceMeme(true);
      setText(els.neighborBubble, pick(NEIGHBOR_BUBBLES));
      if (round.warnCooldown <= 0) {
        round.warnCooldown = 2.1;
        sfx('warnLoud');
        addChat('loud', pick(CHAT.loud), pick(USERS));
      }
    } else if (next === 'quiet') {
      setFaceMeme(false);
      if (round.warnCooldown <= 0) {
        round.warnCooldown = 2.1;
        sfx('warnQuiet');
        addChat('quiet', pick(CHAT.quiet), pick(USERS));
      }
    } else {
      setFaceMeme(false);
      if (next === 'perfect' && prev !== 'perfect') {
        // 进入完美区时只给极轻的提示，不打断节奏
        if (round.warnCooldown <= 0) {
          round.warnCooldown = 1.2;
          sfx('perfect');
        }
      }
    }
  }

  function triggerComplaint() {
    round.complaintCount++;
    round.hp -= COMPLAINT_DAMAGE;
    round.neighbor = 28;
    round.graceLoud = 1.1;
    round.warnCooldown = 0.8;

    els.neighborPanel.classList.remove('is-knocking');
    void els.neighborPanel.offsetWidth;
    els.neighborPanel.classList.add('is-knocking');
    clearTimeout(knockTimer);
    knockTimer = setTimeout(function () {
      els.neighborPanel.classList.remove('is-knocking');
    }, 780);

    showDamage('-' + COMPLAINT_DAMAGE + ' 邻居上门投诉！', 'loud');
    flash('#ff5c4d');
    shake('hard');
    showBanner('咚！咚！咚！', '邻居上门投诉，直播状态 -' + COMPLAINT_DAMAGE, 1700, 'loud');
    sfx('complaint');
    addChat('event', pick(KNOCK_CHATS), '楼下 1203');
  }

  function triggerCrash() {
    round.crashCount++;
    round.hp -= CRASH_DAMAGE;
    round.viewers = VIEWER_RESET;
    round.graceQuiet = 1.0;
    round.warnCooldown = 0.8;

    showDamage('-' + CRASH_DAMAGE + ' 同接崩盘！', 'quiet');
    flash('#7cc4ff');
    shake('soft');
    showBanner('同接崩盘了！', '弹幕都跑光了，直播状态 -' + CRASH_DAMAGE, 1700, 'quiet');
    sfx('crash');
    addChat('event', pick(CRASH_CHATS), '房管');
  }

  function viewerGainPerSec(perfect) {
    return (20 + (perfect ? 9 : 0) + round.stageIndex * 2) * (round.hypeActive > 0 ? HYPE.viewerMult : 1);
  }

  function viewerLossPerSec(gap) {
    return (160 + gap * 5.5) * DIFFS[state.difficulty].pressure;
  }

  function updateSurvival(dt, now) {
    var diff = DIFFS[state.difficulty];
    var stage = STAGES[round.stageIndex];
    var center = round.center;
    var half = round.half;
    var level = round.level;
    var offset = level - center;
    var rawState = offset > half ? 'loud' : (offset < -half ? 'quiet' : 'good');
    var isPerfect = rawState === 'good' && Math.abs(offset) <= half * 0.34;
    var newStatus = isPerfect ? 'perfect' : rawState;
    var prevStatus = round.status;
    var good = newStatus === 'good' || newStatus === 'perfect';
    var bursting = round.hypeActive > 0;

    round.graceLoud = Math.max(0, round.graceLoud - dt);
    round.graceQuiet = Math.max(0, round.graceQuiet - dt);
    round.warnCooldown = Math.max(0, round.warnCooldown - dt);
    round.isPerfectNow = isPerfect;

    if (good) {
      round.combo += dt;
      if (round.combo > round.maxCombo) round.maxCombo = round.combo;
      if (isPerfect) round.perfectTime += dt;
      round.goodTime += dt;
      round.hp = Math.min(100, round.hp + (1.2 + (bursting ? HYPE.healBonus : 0)) * dt);
      round.neighbor = Math.max(0, round.neighbor - (bursting ? 15 * HYPE.neighborMult : 15) * dt);
      round.viewers = Math.min(99999, round.viewers + viewerGainPerSec(isPerfect) * dt);
      if (round.viewers > round.peakViewers) round.peakViewers = round.viewers;
      var mult = comboMult();
      var rate = 84 + (isPerfect ? 30 : 0);
      round.score += rate * mult * stage.mult * diff.score * (bursting ? HYPE.scoreMult : 1) * dt;
    } else if (newStatus === 'loud') {
      round.combo = 0;
      var gapLoud = Math.max(0.4, level - (center + half));
      round.hp -= (0.95 + gapLoud * 0.25) * diff.pressure * dt;
      if (round.graceLoud <= 0) {
        round.neighbor += (30 + gapLoud * 2.6) * diff.pressure * dt;
        if (round.neighbor >= 100) triggerComplaint();
      }
    } else {
      round.combo = 0;
      var gapQuiet = Math.max(0.4, (center - half) - level);
      round.hp -= (0.8 + gapQuiet * 0.21) * diff.pressure * dt;
      round.neighbor = Math.max(0, round.neighbor - 8 * dt);
      if (round.graceQuiet <= 0) {
        round.viewers -= viewerLossPerSec(gapQuiet) * dt;
        if (round.viewers <= VIEWER_CRASH) triggerCrash();
      }
    }

    if (round.hp < 0) round.hp = 0;
    if (round.viewers < 0) round.viewers = 0;
    if (round.neighbor < 0) round.neighbor = 0;
    if (round.neighbor > 100) round.neighbor = 100;

    if (newStatus !== prevStatus) {
      round.status = newStatus;
      onStatusChanged(prevStatus, newStatus);
    } else {
      round.status = newStatus;
    }

    updateHype(dt);

    if (round.hp > 0 && round.hp <= 35) {
      round.heartbeatTimer -= dt;
      if (round.heartbeatTimer <= 0) {
        round.heartbeatTimer = 0.78;
        sfx('heartbeat');
      }
    } else {
      round.heartbeatTimer = 0.35;
    }

    if (round.hp <= 0) {
      round.hp = 0;
      updateHud();
      endRound(false);
      return true;
    }
    return false;
  }

  function onStageEntered(idx) {
    var st = STAGES[idx];
    setText(els.stageChip, st.name);
    showBanner(st.banner, st.sub, 2000, st.tone);
    addChat('event', st.chat, '房管');
    sfx('stage');
  }

  function maybeChat(dt) {
    round.chatTimer -= dt;
    if (round.chatTimer > 0) return;
    var tone = round.status === 'perfect' ? 'perfect' : round.status;
    var lines = CHAT[tone] || CHAT.good;
    addChat(tone, pick(lines), pick(USERS));
    round.chatTimer = 1.5 + Math.random() * 1.3;
  }

  /* ------------------------------------------------------------------------
     主循环中的各个阶段
     ------------------------------------------------------------------------ */

  function updateCountdown(dt, now) {
    // 麦克风模式可以提前试音；键鼠模式在倒计时期间保持 56，开播后再开始回落
    if (state.inputMode === 'mic') updateLevel(dt, now);
    round.countdownRemaining -= dt;

    var elapsedIn = round.countdownTotal - Math.max(0, round.countdownRemaining);
    var idx = Math.min(3, Math.max(0, Math.floor(elapsedIn / COUNT_STEP)));
    if (idx !== round.lastCount) {
      round.lastCount = idx;
      var numText = idx === 0 ? '3' : (idx === 1 ? '2' : (idx === 2 ? '1' : '开播！'));
      setText(els.countdownNum, numText);
      setText(els.countdownLabel, idx < 3 ? '准备开播' : '稳住声区');
      els.countdown.classList.toggle('is-go', idx === 3);
      els.countdownNum.style.animation = 'none';
      void els.countdownNum.offsetWidth;
      els.countdownNum.style.animation = '';
      if (idx < 3) sfx('tick');
    }

    // 倒计时期间声区固定在开局位置，让玩家先找手感
    round.stageIndex = 0;
    round.bias = 0;
    round.center = 56;
    round.half = 12.5 * DIFFS[state.difficulty].width;
    round.status = 'good';
    round.combo = 0;
    els.app.dataset.state = 'good';

    renderTrack();
    renderStateOnlyForCountdown();
    updateHud();

    if (round.countdownRemaining <= 0) {
      round.countdownRemaining = 0;
      els.countdown.hidden = true;
      round.phase = 'playing';
      round.elapsed = 0;
      round.chatTimer = 1.2;
      round.status = 'good';
      round.warnCooldown = 0;
      addChat('event', STAGES[0].chat, '房管');
      showBanner(STAGES[0].banner, STAGES[0].sub, 1800, 'go');
      sfx('start');
      startMusic();
      renderStateUI();
    }
  }

  function updatePlaying(dt, now) {
    round.elapsed += dt;
    if (round.elapsed > ROUND_LENGTH) round.elapsed = ROUND_LENGTH;

    var nextStage = stageIndexAt(round.elapsed);
    if (nextStage !== round.stageIndex) {
      round.stageIndex = nextStage;
      onStageEntered(nextStage);
    }

    // 阶段切换时让声区目标平滑滑过去
    var targetBias = STAGES[round.stageIndex].bias;
    round.bias += (targetBias - round.bias) * (1 - Math.exp(-dt * 2.8));

    updateLevel(dt, now);
    if (updateStrikeState()) return;
    computeZone();

    var ended = updateSurvival(dt, now);
    if (ended || state.screen !== 'game' || round.phase !== 'playing') return;

    updateStrikeProgress(dt);
    maybeChat(dt);
    updateHud();
    renderTrack();
    renderStateUI();

    var timeLeft = Math.max(0, ROUND_LENGTH - round.elapsed);
    setText(els.timerText, formatClock(timeLeft));
    els.timerText.classList.toggle('is-urgent', timeLeft <= 10 && timeLeft > 0);

    if (round.elapsed >= ROUND_LENGTH) {
      setText(els.timerText, '00:00');
      els.timerText.classList.remove('is-urgent');
      endRound(true);
    }
  }

  /* ------------------------------------------------------------------------
     画布波形与均衡器
     ------------------------------------------------------------------------ */

  function resizeCanvas() {
    if (!els.waveCanvas) return;
    var rect = els.waveCanvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(rect.width));
    var h = Math.max(1, Math.round(rect.height));
    if (wave.w === w && wave.h === h && wave.dpr === dpr && wave.ctx) return;
    wave.w = w;
    wave.h = h;
    wave.dpr = dpr;
    els.waveCanvas.width = Math.round(w * dpr);
    els.waveCanvas.height = Math.round(h * dpr);
    wave.ctx = els.waveCanvas.getContext('2d');
    if (wave.ctx) wave.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawWave() {
    if (!wave.ctx || !wave.w || !round) return;
    var ctx = wave.ctx;
    var w = wave.w;
    var h = wave.h;
    ctx.clearRect(0, 0, w, h);

    var color = '124,255,138';
    if (round.status === 'loud') color = '255,92,77';
    else if (round.status === 'quiet') color = '124,196,255';
    else if (round.status === 'perfect') color = '255,212,59';

    var t = wave.clock * (prefersReducedMotion() ? 0.2 : 1);
    var amp = (5 + (round.level / 100) * h * 0.125) * (round.status === 'quiet' ? 0.65 : 1);
    var mid = h * 0.5;

    for (var layer = 0; layer < 3; layer++) {
      ctx.beginPath();
      var freq = 0.012 + layer * 0.0045;
      var speed = 1.3 + layer * 0.55;
      var phase = layer * 1.7;
      var first = true;
      for (var x = -8; x <= w + 8; x += 8) {
        var edge = Math.sin(clamp(x / w, 0, 1) * Math.PI);
        var y = mid
          + Math.sin(x * freq + t * speed + phase) * amp * edge * (0.72 + 0.28 * Math.sin(x * 0.025 + t * 0.7))
          + (layer - 1) * h * 0.065;
        if (first) {
          ctx.moveTo(x, y);
          first = false;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = 'rgba(' + color + ',' + (0.17 - layer * 0.038).toFixed(3) + ')';
      ctx.lineWidth = layer === 0 ? 2.2 : 1.4;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  }

  function updateEq() {
    if (!round) return;
    var amp = clamp(round.level / 100, 0, 1);
    var t = wave.clock;
    var bars = els.eqBars;
    for (var i = 0; i < bars.length; i++) {
      var wobble = 0.5 + 0.5 * Math.sin(t * (4.4 + i * 0.72) + i * 1.73);
      var centreBias = 0.78 + 0.22 * Math.cos((i - (bars.length - 1) / 2) / bars.length * Math.PI);
      var scale = clamp(0.12 + amp * 0.92 * centreBias * (0.35 + 0.65 * wobble), 0.1, 1);
      bars[i].style.transform = 'scaleY(' + scale.toFixed(2) + ')';
    }
  }

  /* ------------------------------------------------------------------------
     菜单预览（麦克风试音）
     ------------------------------------------------------------------------ */

  function tickMenu(dt, now) {
    if (state.inputMode !== 'mic' || !mic.ready) return;
    var seq = micUiSeq;
    var target = getMicLevel(now);
    if (target == null || seq !== micUiSeq) return;
    var k = 1 - Math.exp(-dt / 0.11);
    ui.previewLevel += (target - ui.previewLevel) * k;
    var lv = clamp(ui.previewLevel, 0, 100);
    setWidth(els.micPreviewFill, lv);
    setText(els.micPreviewNum, String(Math.round(lv)));
    var st = '声音刚刚好，这个状态可以开播';
    if (lv < 42) st = '有点小声，再靠近麦克风一点或调高灵敏度';
    else if (lv > 70) st = '有点炸麦，离麦远一点或调低灵敏度';
    if (ui.previewStatusText !== st) {
      ui.previewStatusText = st;
      setText(els.micPreviewStatus, st);
    }
  }

  /* ------------------------------------------------------------------------
     开始 / 暂停 / 结束
     ------------------------------------------------------------------------ */

  function hideOverlays() {
    els.helpOverlay.hidden = true;
    els.pauseOverlay.hidden = true;
    els.resultOverlay.hidden = true;
  }

  function beginRound() {
    hideOverlays();
    stopMusic();
    releaseAllInputs();
    hideBanner();
    clearTimeout(knockTimer);

    state.screen = 'game';
    els.menuScreen.hidden = true;
    els.gameScreen.hidden = false;
    els.app.dataset.screen = 'game';
    els.app.dataset.state = 'good';
    els.app.classList.remove('is-shaking', 'is-shaking-soft', 'is-burst');
    els.app.dataset.strike = 'none';
    if (els.ghostZone) els.ghostZone.hidden = true;

    round = makeRound();
    round.phase = 'countdown';
    round.countdownTotal = COUNT_STEP * 3 + GO_STEP;
    round.countdownRemaining = round.countdownTotal;
    round.lastCount = -1;
    wave.clock = 0;

    setFaceMeme(false);
    els.chatList.replaceChildren();
    els.damageLayer.replaceChildren();
    els.flash.style.opacity = '0';
    els.neighborPanel.classList.remove('is-knocking');

    els.countdown.hidden = false;
    els.countdown.classList.remove('is-go');
    setText(els.countdownNum, '3');
    setText(els.countdownLabel, '准备开播');
    els.countdownNum.style.animation = 'none';
    void els.countdownNum.offsetWidth;
    els.countdownNum.style.animation = '';

    els.pauseBtn.disabled = false;
    els.timerText.classList.remove('is-urgent');
    setText(els.stageChip, STAGES[0].name);
    setText(els.timerText, formatClock(ROUND_LENGTH));

    addChat('event', '开播准备中，先把音量找一找', '房管');
    updateInputUI();
    updateHud();
    renderTrack();
    renderStateUI();

    // 等浏览器完成布局后再测量画布
    requestAnimationFrame(resizeCanvas);
    setTimeout(resizeCanvas, 80);

    // 避免空格键/回车再次触发首页按钮
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
  }

  function startNewRound() {
    if (micBusy) return;
    hideOverlays();

    if (state.inputMode === 'mic' && !mic.ready) {
      setStartBusy(true);
      ensureMic().then(function () {
        if (state.inputMode !== 'mic') {
          state.inputMode = 'mic';
          updateInputUI();
        }
        setStartBusy(false);
        beginRound();
      }).catch(function (err) {
        state.inputMode = 'sim';
        stopMic();
        setStartBusy(false);
        updateInputUI();
        var msg = micErrorMessage(err);
        setInputError(msg);
        showToast(msg + ' 已切换到键鼠体感。', 'error', 4600);
        beginRound();
      });
      return;
    }

    beginRound();
  }

  function pauseGame() {
    if (state.screen !== 'game' || !round || round.paused) return;
    if (round.phase !== 'playing' && round.phase !== 'countdown') return;
    round.paused = true;
    releaseAllInputs();
    stopMusic();
    els.pauseOverlay.hidden = false;
    els.resumeBtn.focus({ preventScroll: true });
  }

  function resumeGame() {
    if (!round || !round.paused) return;
    round.paused = false;
    els.pauseOverlay.hidden = true;
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    if (round.phase === 'playing' && state.inputMode === 'sim' && state.sound) {
      startMusic();
    }
  }

  function endRound(finished) {
    if (!round || round.phase === 'ended') return;
    round.phase = 'ended';
    round.paused = false;
    stopMusic();
    releaseAllInputs();
    clearTimeout(knockTimer);
    els.neighborPanel.classList.remove('is-knocking');
    els.countdown.hidden = true;
    els.pauseOverlay.hidden = true;
    els.banner.classList.remove('is-show');
    els.pauseBtn.disabled = true;
    els.app.classList.remove('is-shaking', 'is-shaking-soft', 'is-burst');
    resetPressureUI();
    els.app.dataset.strike = 'none';
    if (els.ghostZone) els.ghostZone.hidden = true;
    els.app.dataset.state = 'idle';

    var hp = clamp(round.hp, 0, 100);
    var heat = Math.max(0, Math.round(round.score));
    var hpBonus = Math.round(hp * 80);
    var viewerBonus = Math.round(round.viewers * 0.35);
    var surviveBonus = finished ? 600 : 0;
    var total = heat + hpBonus + viewerBonus + surviveBonus;
    var strikeHits = round.strikeHits || 0;
    var strikeTotal = round.strikeTotal || 0;
    var hypeUses = round.hypeUses || 0;

    var grade, word, title, sub;
    if (finished && hp >= 75 && round.complaintCount <= 1 && round.crashCount === 0
      && strikeHits >= Math.ceil(strikeTotal * 0.8) && hypeUses >= 1) {
      grade = 'S'; word = '神级控音'; title = '平安下播！';
      sub = '邻居在业主群点名表扬了你，观众也没舍得走。';
    } else if (finished && hp >= 45 && strikeHits >= Math.ceil(strikeTotal * 0.5)) {
      grade = 'A'; word = '抗压高手'; title = '平安下播！';
      sub = '邻居没报警，观众也没跑光。这音量，拿捏了。';
    } else if (finished) {
      grade = 'B'; word = '夹缝求生'; title = '平安下播！';
      sub = '活着下播就是胜利，下次把声区再守稳一点。';
    } else {
      grade = 'C'; word = '直播事故'; title = '被迫下播…';
      sub = '要么太吵被敲门，要么太安静被观众遗忘。再试一次？';
    }

    setText(els.resultTitle, title);
    setText(els.resultSub, sub);
    setText(els.gradeLetter, grade);
    setText(els.gradeWord, word);
    els.gradeStamp.dataset.grade = grade;

    setStat('resultScore', fmtInt(total), '');
    setStat('resultHP', String(Math.round(hp)), '%');
    setStat('resultTime', Math.min(ROUND_LENGTH, round.elapsed).toFixed(1), 's');
    setStat('resultPeak', fmtInt(round.peakViewers), '');
    setStat('resultCombo', round.maxCombo.toFixed(1), 's');
    setStat('resultPerfect', round.perfectTime.toFixed(1), 's');
    setStat('resultComplaints', String(round.complaintCount), '次');
    setStat('resultCrashes', String(round.crashCount), '次');
    setStat('resultStrikes', strikeHits + ' / ' + strikeTotal, '次');
    setStat('resultHypes', String(hypeUses), '次');

    setText(els.resultFormula,
      '最终热度 = 直播热度 ' + fmtInt(heat)
      + ' + 状态加成 ' + fmtInt(hpBonus)
      + ' + 同接加成 ' + fmtInt(viewerBonus)
      + ' + ' + (finished ? ('坚持到底 ' + fmtInt(surviveBonus)) : '提前下播 0')
      + ' = ' + fmtInt(total) + '。接招 ' + strikeHits + '/' + strikeTotal + '，爆梗 ' + hypeUses + ' 次。');

    var bestLine;
    var diffName = DIFFS[state.difficulty].name;
    if (IS_DEBUG_ROUND) {
      bestLine = '调试轮次（' + ROUND_LENGTH + ' 秒）· 本局成绩不计入最高纪录';
    } else {
      var prevBest = Number(state.best[state.difficulty]) || 0;
      if (total > prevBest) {
        state.best[state.difficulty] = total;
        bestLine = '🎉 新纪录！' + diffName + ' 最高热度刷新为 ' + fmtInt(total);
      } else {
        bestLine = diffName + ' 最高热度 ' + fmtInt(prevBest) + (total === prevBest ? '（追平纪录！）' : '');
      }
      saveSettings();
      updateBestUI();
    }
    setText(els.resultBest, bestLine);

    round.result = {
      total: total, grade: grade, word: word, title: title, finished: finished,
      hp: hp, heat: heat, diffName: diffName,
      strikeHits: strikeHits, strikeTotal: strikeTotal, hypeUses: hypeUses
    };

    state.screen = 'over';
    els.app.dataset.screen = 'over';
    els.resultOverlay.hidden = false;
    els.resultCard.scrollTop = 0;
    els.resultOverlay.scrollTop = 0;
    try { els.againBtn.focus({ preventScroll: true }); } catch (err) {}

    if (finished) sfx(grade === 'S' || grade === 'A' ? 'win' : 'finish');
    else sfx('fail');
  }

  function goToMenu() {
    stopMusic();
    releaseAllInputs();
    hideBanner();
    clearTimeout(knockTimer);
    hideOverlays();
    els.countdown.hidden = true;
    els.pauseBtn.disabled = false;
    els.app.classList.remove('is-shaking', 'is-shaking-soft', 'is-burst');
    resetPressureUI();
    els.app.dataset.strike = 'none';
    if (els.ghostZone) els.ghostZone.hidden = true;

    if (round) {
      round.phase = 'idle';
      round.paused = false;
    }
    state.screen = 'menu';
    els.gameScreen.hidden = true;
    els.menuScreen.hidden = false;
    els.app.dataset.screen = 'menu';
    els.app.dataset.state = 'idle';
    try { window.scrollTo(0, 0); } catch (err) {}

    updateDifficultyUI();
    updateBestUI();
    setStartBusy(false);

    if (state.inputMode === 'mic') {
      if (mic.ready) {
        preparePreviewLevel();
        ui.previewStatusText = '';
        setText(els.micPreviewStatus, FAKE_MIC ? '演示麦克风已连接 · 说句话试试' : '麦克风已连接 · 对着它说句话试试');
        setInputError('');
        setStartBusy(false);
        updateInputUI();
      } else {
        setInputError('');
        updateInputUI();
        selectInput('mic', { force: true, silent: true });
      }
    } else {
      stopMic();
      setInputError('');
      updateInputUI();
    }
  }

  /* ------------------------------------------------------------------------
     菜单 UI 同步
     ------------------------------------------------------------------------ */

  function updateInputUI() {
    els.segBtns.forEach(function (btn) {
      var on = btn.dataset.input === state.inputMode;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    var isMic = state.inputMode === 'mic';
    els.simPanel.hidden = isMic;
    els.micPanel.hidden = !isMic;
    if (els.simControls) els.simControls.hidden = isMic;
    if (els.micControls) els.micControls.hidden = !isMic;
  }

  function updateDifficultyUI() {
    els.diffBtns.forEach(function (btn) {
      var on = btn.dataset.diff === state.difficulty;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    updateBestUI();
  }

  function updateBestUI() {
    els.diffBestEls.forEach(function (el) {
      var key = el.dataset.best;
      var n = state.best[key] || 0;
      setText(el, n > 0 ? '最佳 ' + fmtInt(n) : '最佳 --');
    });
    var cur = state.best[state.difficulty] || 0;
    setText(els.menuBest, cur > 0 ? fmtInt(cur) : '--');
  }

  function syncSensUI() {
    var pct = String(Math.round(state.sensitivity * 100));
    var label = state.sensitivity.toFixed(2) + '×';
    if (els.micSens && els.micSens.value !== pct) els.micSens.value = pct;
    if (els.micSensGame && els.micSensGame.value !== pct) els.micSensGame.value = pct;
    setText(els.micSensOut, label);
    setText(els.micSensGameOut, label);
  }

  /* ------------------------------------------------------------------------
     弹层：玩法说明
     ------------------------------------------------------------------------ */

  function openHelp() {
    els.helpOverlay.hidden = false;
    try { els.helpClose.focus({ preventScroll: true }); } catch (err) {}
  }

  function closeHelp(focusStart) {
    els.helpOverlay.hidden = true;
    try {
      if (focusStart && els.startBtn && !els.menuScreen.hidden) els.startBtn.focus({ preventScroll: true });
      else els.helpBtn.focus({ preventScroll: true });
    } catch (err) {}
  }

  async function shareResult() {
    if (!round || !round.result) return;
    var r = round.result;
    var text = '我在《分贝求生 · 折翼纸飞机同人小游戏》的【' + r.diffName + '】难度拿到 '
      + r.grade + ' 级「' + r.word + '」，最终热度 ' + fmtInt(r.total) + '！'
      + ' 接招 ' + r.strikeHits + '/' + r.strikeTotal + '，爆梗 ' + r.hypeUses + ' 次。'
      + (r.finished ? '邻居没被吵醒，观众也没跑光。' : '差一点就平安下播了…')
      + ' 你能撑过 60 秒吗？';
    var ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (err) { ok = false; }
    if (!ok) {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (err2) { ok = false; }
    }
    if (ok) showToast('成绩已复制，去群里晒一下吧！', 'ok', 2600);
    else showToast('复制失败，可以截个图分享～', 'error', 3000);
  }

  /* ------------------------------------------------------------------------
     事件绑定
     ------------------------------------------------------------------------ */

  function bindEvents() {
    els.segBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (micBusy) return;
        if (btn.dataset.input === state.inputMode) return;
        selectInput(btn.dataset.input);
      });
    });

    els.diffBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (micBusy) return;
        state.difficulty = btn.dataset.diff;
        updateDifficultyUI();
        saveSettings();
      });
    });

    els.startBtn.addEventListener('click', function () {
      startNewRound();
    });

    els.helpBtn.addEventListener('click', openHelp);
    els.helpClose.addEventListener('click', function () { closeHelp(false); });
    els.helpOk.addEventListener('click', function () { closeHelp(true); });
    els.helpOverlay.addEventListener('click', function (e) {
      if (e.target === els.helpOverlay) closeHelp(false);
    });

    var soundBtns = document.querySelectorAll('.js-sound');
    Array.prototype.forEach.call(soundBtns, function (btn) {
      btn.addEventListener('click', toggleSound);
    });

    els.pauseBtn.addEventListener('click', pauseGame);
    els.resumeBtn.addEventListener('click', resumeGame);
    els.restartBtn.addEventListener('click', function () {
      els.pauseOverlay.hidden = true;
      startNewRound();
    });
    els.quitBtn.addEventListener('click', function () {
      goToMenu();
    });

    els.againBtn.addEventListener('click', function () {
      startNewRound();
    });
    els.backMenuBtn.addEventListener('click', goToMenu);
    els.shareBtn.addEventListener('click', shareResult);

    bindHoldButton(els.loudBtn, 'up');
    bindHoldButton(els.quietBtn, 'down');
    if (els.hypeBtn) {
      els.hypeBtn.addEventListener('click', function () {
        ensureAudio();
        activateHype();
      });
    }

    [els.micSens, els.micSensGame].forEach(function (input) {
      if (!input) return;
      input.addEventListener('input', function () {
        var n = parseInt(input.value, 10);
        if (!isFinite(n)) n = 110;
        state.sensitivity = clamp(n / 100, SENS_MIN, SENS_MAX);
        syncSensUI();
        saveSettings();
      });
    });

    document.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!btn) return;
      if (btn.classList.contains('hold-btn')) return;
      ensureAudio();
      sfx('click');
    });

    window.addEventListener('keydown', function (e) {
      var code = e.code;
      if (state.screen === 'game') {
        if (code === 'KeyP' || code === 'Escape') {
          if (round && (round.phase === 'playing' || round.phase === 'countdown') && !e.repeat) {
            e.preventDefault();
            if (round.paused) resumeGame(); else pauseGame();
          }
          return;
        }
        if (!round || round.paused) return;
        if (code === 'KeyF' && !e.repeat) {
          e.preventDefault();
          activateHype();
          return;
        }
        if (state.inputMode === 'sim' && (round.phase === 'playing' || round.phase === 'countdown')) {
          if (SIM_UP_KEYS.has(code)) {
            e.preventDefault();
            held.upKeys.add(code);
          } else if (SIM_DOWN_KEYS.has(code)) {
            e.preventDefault();
            held.downKeys.add(code);
          }
        }
        return;
      }
      if (state.screen === 'menu' && code === 'Escape' && !els.helpOverlay.hidden) {
        e.preventDefault();
        closeHelp(false);
        return;
      }
      if (state.screen === 'over' && code === 'Escape' && !els.resultOverlay.hidden) {
        e.preventDefault();
        goToMenu();
        return;
      }
      if (state.screen === 'over' && code === 'Enter' && !els.resultOverlay.hidden && e.target === document.body) {
        e.preventDefault();
        startNewRound();
      }
    });

    window.addEventListener('keyup', function (e) {
      held.upKeys.delete(e.code);
      held.downKeys.delete(e.code);
    });

    window.addEventListener('blur', function () {
      held.upKeys.clear();
      held.downKeys.clear();
      if (state.screen === 'game' && round && !round.paused && (round.phase === 'playing' || round.phase === 'countdown')) {
        pauseGame();
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden && state.screen === 'game' && round && !round.paused && (round.phase === 'playing' || round.phase === 'countdown')) {
        pauseGame();
      }
    });

    window.addEventListener('resize', function () {
      if (state.screen === 'game' || state.screen === 'over') resizeCanvas();
    });

    if (window.ResizeObserver) {
      try {
        var ro = new ResizeObserver(function () {
          if (state.screen === 'game' || state.screen === 'over') resizeCanvas();
        });
        ro.observe(els.gameScreen);
      } catch (err) {}
    }

    window.addEventListener('error', function (event) {
      showBootError(event && event.message ? event.message : '未知脚本错误');
    });
    window.addEventListener('unhandledrejection', function (event) {
      var reason = event ? event.reason : null;
      var msg = reason && reason.message ? reason.message : String(reason);
      // 麦克风失败已在业务里处理；这里只显示真正没人接住的异常
      if (/getUserMedia|NotAllowed|NotFound|NotReadable|Permission|麦克风/.test(msg)) return;
      showBootError(msg);
    });
  }

  function showBootError(msg) {
    if (!els.bootError) return;
    setText(els.bootError, '启动出错：' + msg);
    els.bootError.hidden = false;
  }

  /* ------------------------------------------------------------------------
     启动与主循环
     ------------------------------------------------------------------------ */

  var lastFrameTime = performance.now();

  function frame(now) {
    var dt = (now - lastFrameTime) / 1000;
    lastFrameTime = now;
    if (!isFinite(dt) || dt < 0) dt = 0;
    if (dt > 0.06) dt = 0.06;

    if (state.screen === 'menu') {
      tickMenu(dt, now);
    } else if (state.screen === 'game' && round) {
      if (!round.paused) {
        wave.clock += dt;
        if (round.phase === 'countdown') {
          updateCountdown(dt, now);
        } else if (round.phase === 'playing') {
          updatePlaying(dt, now);
        }
        if (state.screen === 'game' && !round.paused) {
          drawWave();
          updateEq();
          if (round.phase === 'playing') musicTick();
        }
      }
    }
    requestAnimationFrame(frame);
  }

  function init() {
    bindEvents();
    updateSoundUI();
    syncSensUI();
    updateInputUI();
    updateDifficultyUI();
    updateBestUI();
    setStartBusy(false);
    resizeCanvas();
    if (state.screen === 'game') {
      // 理论上不会走到，保留以防浏览器恢复表单状态
      state.screen = 'menu';
      els.gameScreen.hidden = true;
      els.menuScreen.hidden = false;
      els.app.dataset.screen = 'menu';
    }
    lastFrameTime = performance.now();
    requestAnimationFrame(frame);
  }

  // 暴露少量调试接口，方便自动化测试与二次开发
  window.__feiji = {
    state: state,
    getRound: function () { return round; },
    startNewRound: startNewRound,
    beginRound: beginRound,
    pauseGame: pauseGame,
    resumeGame: resumeGame,
    endRound: endRound,
    goToMenu: goToMenu,
    activateHype: activateHype,
    selectInput: selectInput,
    toggleSound: toggleSound,
    constants: {
      ROUND_LENGTH: ROUND_LENGTH,
      IS_DEBUG_ROUND: IS_DEBUG_ROUND,
      FAKE_MIC: FAKE_MIC,
      DIFFS: DIFFS,
      STAGES: STAGES,
      STRIKE_SCHEDULE: STRIKE_SCHEDULE,
      STRIKE_WIDTH: STRIKE_WIDTH,
      STRIKE_SUCCESS_TIME: STRIKE_SUCCESS_TIME,
      STRIKE_SUCCESS_BONUS: STRIKE_SUCCESS_BONUS,
      HYPE: HYPE
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
