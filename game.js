(function () {
  'use strict';
  const C = window.SlantloomCore;
  const SYMBOLS = ['', '●', '▲', '■', '◆', '✚', '☰'];
  const $ = id => document.getElementById(id);
  const SAVE_KEY = 'slantloom-poki-save-v1';
  let memorySave = null;
  let storageWorks = true;

  function loadSave() {
    try {
      const raw = window.localStorage.getItem(SAVE_KEY);
      return C.sanitizeSave(raw ? JSON.parse(raw) : null);
    } catch (e) {
      storageWorks = false;
      return C.sanitizeSave(memorySave);
    }
  }
  let save = loadSave();
  function persist() {
    memorySave = JSON.parse(JSON.stringify(save));
    try {
      window.localStorage.setItem(SAVE_KEY, JSON.stringify(save));
      storageWorks = true;
    } catch (e) {
      storageWorks = false;
      if (!storageNoticeShown && document.body) {
        storageNoticeShown = true;
        setTimeout(() => toast('Progress cannot be saved in this browser session.'), 600);
      }
    }
  }

  const els = {};
  [
    'screen-home', 'screen-game', 'screen-gallery', 'screen-quilt',
    'btn-play-daily', 'btn-continue', 'btn-next-gallery', 'home-stars',
    'home-gallery-count', 'home-streak', 'daily-name', 'daily-meta',
    'daily-badge', 'home-board', 'game-title', 'game-subtitle', 'target-board',
    'match-percent', 'match-caption', 'star-caption', 'thread-block',
    'thread-left', 'thread-fill', 'free-size-block', 'game-message',
    'preview-message', 'spools', 'btn-undo', 'btn-redo', 'btn-hint',
    'btn-finish', 'btn-extra-spool', 'btn-restart', 'btn-share-game',
    'btn-clear-free', 'board', 'coach', 'coach-title', 'coach-text',
    'gallery-summary', 'gallery-list', 'quilt-grid', 'stats-list',
    'modal-backdrop', 'modal-card', 'modal-content', 'modal-close',
    'toast', 'confetti', 'sr-live', 'btn-sound'
  ].forEach(id => { els[id] = $(id); });

  let screen = 'home';
  let mode = '';
  let level = null;
  let game = null;
  let palette = C.freeWeavePalette();
  let selectedColor = 1;
  let pendingHint = null;
  let recordedThisAttempt = false;
  let wasFinished = false;
  let resultMatch = 0;
  let hasPlayed = false;
  let transitioning = false;
  let modalReturnFocus = null;
  let modalOnClose = null;
  let toastTimer = 0;
  let coachDismissed = false;
  let pokiReady = null;
  let storageNoticeShown = false;

  const boardState = {
    dragPeg: -1, selectedPeg: -1, snappedPeg: -1, focusPeg: 0,
    x: 0, y: 0, downX: 0, downY: 0, downTime: 0, pointerId: null,
    lastLayAt: 0, raf: 0, size: 300
  };

  // ------------------------------------------------------------------ Audio
  const audio = {
    ctx: null, master: null, breakMuted: false,
    ensure() {
      if (!save.settings.sound || this.breakMuted) return null;
      try {
        if (!this.ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return null;
          this.ctx = new AC();
          this.master = this.ctx.createGain();
          this.master.gain.value = 0.5;
          this.master.connect(this.ctx.destination);
        }
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return this.ctx;
      } catch (e) { return null; }
    },
    tone(freq, delay, duration, type, gainValue) {
      const ctx = this.ensure();
      if (!ctx) return;
      const t = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(gainValue || 0.16, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + (duration || 0.22));
      osc.connect(gain); gain.connect(this.master);
      osc.start(t); osc.stop(t + (duration || 0.22) + 0.03);
    },
    pluck(color) {
      const scale = [392, 440, 523.25, 587.33, 659.25, 783.99];
      this.tone(scale[Math.min(color, scale.length - 1)], 0, 0.28, 'triangle', 0.18);
      this.tone(scale[Math.min(color, scale.length - 1)] * 2, 0.01, 0.14, 'sine', 0.05);
    },
    click() { this.tone(660, 0, 0.07, 'sine', 0.06); },
    snap() { this.tone(880, 0, 0.06, 'sine', 0.045); },
    success() { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, i * 0.09, 0.34, 'triangle', 0.16)); },
    setBreakMuted(muted) {
      this.breakMuted = muted;
      if (this.master && this.ctx) {
        this.master.gain.setTargetAtTime(muted ? 0 : 0.5, this.ctx.currentTime, 0.01);
      }
    }
  };
  function vibrate(pattern) {
    if (!save.settings.haptics) return;
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* optional */ }
  }

  // --------------------------------------------------------------- Poki SDK
  const poki = window.SlantloomPoki.createAdapter({
    onBreakStart() {
      audio.setBreakMuted(true);
      document.body.classList.add('ad-break');
      cancelDrag();
    },
    onBreakEnd() {
      audio.setBreakMuted(false);
      document.body.classList.remove('ad-break');
    }
  });

  // ----------------------------------------------------------------- Theme
  function applyTheme() {
    const dark = save.settings.themeMode === 2 ||
      (save.settings.themeMode === 0 && window.matchMedia &&
       window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.reduceMotion = save.settings.reduceMotion ? 'true' : 'false';
    els['btn-sound'].textContent = save.settings.sound ? '♪' : '∅';
    els['btn-sound'].setAttribute('aria-label', save.settings.sound ? 'Mute sound' : 'Unmute sound');
  }
  function displayPalette(base) {
    if (!save.settings.highContrast) return base.slice();
    return base.map((_, i) => C.HIGH_CONTRAST[Math.min(i, C.HIGH_CONTRAST.length - 1)]);
  }
  function themeColors() {
    const dark = document.documentElement.dataset.theme === 'dark';
    return dark
      ? { frame: '#4a3b2c', frameDark: '#382b20', peg: '#d9b36c', pegHole: '#3a2e1e', accent2: '#e08a5f' }
      : { frame: '#8a6844', frameDark: '#6f5234', peg: '#c9973f', pegHole: '#5c4326', accent2: '#b44e2c' };
  }

  // -------------------------------------------------------------- Rendering
  function roundedRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function contrastingInk(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#2e2a26' : '#ffffff';
  }
  function drawSymbol(ctx, index, cx, cy, r, ink) {
    ctx.save();
    ctx.fillStyle = ink; ctx.strokeStyle = ink; ctx.globalAlpha = 0.78;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    switch (index % 6) {
      case 1:
        ctx.beginPath(); ctx.arc(cx, cy, r * 0.75, 0, Math.PI * 2); ctx.fill(); break;
      case 2:
        ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx - r * 0.9, cy + r * 0.8);
        ctx.lineTo(cx + r * 0.9, cy + r * 0.8); ctx.closePath(); ctx.fill(); break;
      case 3:
        ctx.fillRect(cx - r * 0.75, cy - r * 0.75, r * 1.5, r * 1.5); break;
      case 4:
        ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 0.8, cy);
        ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r * 0.8, cy); ctx.closePath(); ctx.fill(); break;
      case 5:
        ctx.lineWidth = r * 0.45; ctx.beginPath();
        ctx.moveTo(cx - r * 0.7, cy); ctx.lineTo(cx + r * 0.7, cy);
        ctx.moveTo(cx, cy - r * 0.7); ctx.lineTo(cx, cy + r * 0.7); ctx.stroke(); break;
      default:
        ctx.lineWidth = r * 0.4; ctx.beginPath();
        ctx.moveTo(cx - r * 0.7, cy - r * 0.4); ctx.lineTo(cx + r * 0.7, cy - r * 0.4);
        ctx.moveTo(cx - r * 0.7, cy + r * 0.4); ctx.lineTo(cx + r * 0.7, cy + r * 0.4); ctx.stroke();
    }
    ctx.restore();
  }
  function drawBoard(ctx, left, top, size, n, board, pal, chords, opts) {
    const o = opts || {};
    const theme = themeColors();
    const pad = size * 0.085;
    const inner = size - pad * 2;
    const cell = inner / n;
    const ox = left + pad, oy = top + pad;
    ctx.save();
    // Wooden frame with subtle grain.
    const grad = ctx.createLinearGradient(left, top, left + size, top + size);
    grad.addColorStop(0, theme.frame); grad.addColorStop(1, theme.frameDark);
    ctx.fillStyle = grad;
    roundedRect(ctx, left, top, size, size, size * 0.055); ctx.fill();
    ctx.strokeStyle = 'rgba(255,244,214,.16)'; ctx.lineWidth = Math.max(1, size * 0.004);
    for (let i = 1; i < 7; i++) {
      ctx.beginPath();
      ctx.moveTo(left + size * 0.03, top + size * i / 7);
      ctx.bezierCurveTo(left + size * 0.35, top + size * i / 7 - size * 0.012,
        left + size * 0.65, top + size * i / 7 + size * 0.012,
        left + size * 0.97, top + size * i / 7);
      ctx.stroke();
    }
    ctx.fillStyle = theme.frameDark;
    roundedRect(ctx, left + pad * 0.45, top + pad * 0.45,
      size - pad * 0.9, size - pad * 0.9, size * 0.04); ctx.fill();

    const gap = Math.max(1, cell * 0.045);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const idx = y * n + x;
        const ci = board && idx < board.length ? board[idx] : 0;
        const colour = pal[C.clamp(ci, 0, pal.length - 1)];
        ctx.fillStyle = colour;
        roundedRect(ctx, ox + x * cell + gap, oy + y * cell + gap,
          cell - gap * 2, cell - gap * 2, cell * 0.16);
        ctx.fill();
        if (save.settings.patternSymbols && ci > 0) {
          drawSymbol(ctx, ci, ox + (x + 0.5) * cell, oy + (y + 0.5) * cell,
            cell * 0.2, contrastingInk(colour));
        }
      }
    }

    function px(peg) { return ox + C.pegX(n, peg) * cell; }
    function py(peg) { return oy + C.pegY(n, peg) * cell; }
    if (chords) {
      ctx.lineCap = 'round';
      for (const c of chords) {
        ctx.strokeStyle = 'rgba(0,0,0,.20)';
        ctx.lineWidth = cell * 0.27;
        ctx.beginPath(); ctx.moveTo(px(c.a), py(c.a) + cell * 0.045);
        ctx.lineTo(px(c.b), py(c.b) + cell * 0.045); ctx.stroke();
        ctx.strokeStyle = pal[C.clamp(c.color, 0, pal.length - 1)];
        ctx.lineWidth = cell * 0.21;
        ctx.beginPath(); ctx.moveTo(px(c.a), py(c.a)); ctx.lineTo(px(c.b), py(c.b)); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.28)';
        ctx.lineWidth = Math.max(1, cell * 0.035);
        ctx.beginPath(); ctx.moveTo(px(c.a), py(c.a) - cell * 0.035);
        ctx.lineTo(px(c.b), py(c.b) - cell * 0.035); ctx.stroke();
      }
    }

    if (o.hint) {
      const pulse = save.settings.reduceMotion ? 0.85 : 0.58 + 0.34 * Math.sin(Date.now() / 220);
      ctx.save();
      ctx.globalAlpha = Math.max(0.2, pulse);
      ctx.strokeStyle = theme.accent2; ctx.lineWidth = cell * 0.3; ctx.lineCap = 'round';
      ctx.setLineDash([cell * 0.34, cell * 0.2]);
      ctx.beginPath(); ctx.moveTo(px(o.hint.a), py(o.hint.a));
      ctx.lineTo(px(o.hint.b), py(o.hint.b)); ctx.stroke();
      ctx.restore();
    }
    if (o.preview) {
      const p = o.preview;
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = cell * 0.24; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(px(p.a), py(p.a) + cell * 0.05); ctx.lineTo(p.x, p.y + cell * 0.05); ctx.stroke();
      ctx.strokeStyle = pal[C.clamp(p.color, 0, pal.length - 1)];
      ctx.lineWidth = cell * 0.2;
      ctx.beginPath(); ctx.moveTo(px(p.a), py(p.a)); ctx.lineTo(p.x, p.y); ctx.stroke();
      ctx.restore();
    }
    if (o.glowChord && !save.settings.reduceMotion) {
      ctx.save();
      ctx.globalAlpha = o.glowAlpha || 0.45;
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = cell * 0.34; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(px(o.glowChord.a), py(o.glowChord.a));
      ctx.lineTo(px(o.glowChord.b), py(o.glowChord.b)); ctx.stroke();
      ctx.restore();
    }

    if (o.showPegs !== false) {
      const r = Math.max(cell * 0.2, size * 0.012);
      for (let peg = 0; peg < C.pegCount(n); peg++) {
        const highlighted = o.highlightPegs && o.highlightPegs.includes(peg);
        const focused = o.focusPeg === peg;
        if (highlighted || focused) {
          ctx.fillStyle = theme.accent2;
          ctx.beginPath(); ctx.arc(px(peg), py(peg), r * 1.6, 0, Math.PI * 2); ctx.fill();
        }
        const pegGrad = ctx.createRadialGradient(px(peg) - r * 0.35, py(peg) - r * 0.35, r * 0.1, px(peg), py(peg), r);
        pegGrad.addColorStop(0, '#f0d18a'); pegGrad.addColorStop(1, theme.peg);
        ctx.fillStyle = pegGrad;
        ctx.beginPath(); ctx.arc(px(peg), py(peg), r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = theme.pegHole;
        ctx.beginPath(); ctx.arc(px(peg), py(peg), r * 0.42, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
    return { ox, oy, cell, pad };
  }
  function paintMini(canvas, n, board, pal, chords, showPegs) {
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    ctx.clearRect(0, 0, size, size);
    drawBoard(ctx, 0, 0, size, n, board, pal, chords || null, { showPegs: showPegs !== undefined ? showPegs : !!chords });
  }

  // ------------------------------------------------------------------- Home
  function nextGalleryIndex() {
    const unfinished = save.galleryBest.findIndex(v => v < C.FINISH_MATCH);
    return unfinished >= 0 ? unfinished : 0;
  }
  function renderHome() {
    const today = C.todayInfo();
    const daily = C.dailyLevel(today.dateKey);
    const result = save.dailyResults[today.dateKey];
    const streak = C.currentStreak(C.completedDailyEpochDays(save), today.epochDay);
    els['daily-name'].textContent = daily.motifName;
    els['daily-meta'].textContent = C.prettyDate(today.dateKey) + ' · ' +
      (daily.palette.length - 1) + ' threads · one shared picture each day';
    els['home-stars'].textContent = '★ ' + C.totalStars(save);
    els['home-gallery-count'].textContent = C.galleryFinishedCount(save) + '/60 Gallery';
    els['home-streak'].textContent = 'Daily streak ' + streak;
    const badge = els['daily-badge'];
    if (result && result[0] >= C.FINISH_MATCH) {
      badge.textContent = result[0] + '% ' + '★'.repeat(result[1]);
      badge.classList.remove('hidden');
      els['btn-play-daily'].textContent = '▶ Play today’s Daily again';
    } else {
      badge.classList.add('hidden');
      els['btn-play-daily'].textContent = '▶ Play today’s Daily';
    }
    const p = save.inProgress;
    const canContinue = p && p.chords;
    els['btn-continue'].classList.toggle('hidden', !canContinue);
    if (canContinue) {
      els['btn-continue'].textContent = 'Continue ' +
        (p.mode === 'daily' ? 'Daily · ' + C.prettyDate(p.dateKey) : C.galleryLevel(p.level).title);
    }
    const next = nextGalleryIndex();
    els['btn-next-gallery'].textContent = 'Next Gallery · ' + C.galleryLevel(next).title;
    paintMini(els['home-board'], daily.n, daily.target, displayPalette(daily.palette), null, true);
  }

  function showScreen(name) {
    screen = name;
    for (const id of ['home', 'game', 'gallery', 'quilt']) {
      els['screen-' + id].classList.toggle('hidden', id !== name);
    }
    if (name !== 'game') poki.gameplayStop();
    if (name === 'home') renderHome();
    if (name === 'gallery') renderGallery();
    if (name === 'quilt') renderQuilt();
    if (name === 'game') requestAnimationFrame(resizeBoard);
  }
  function goHome() {
    closeModal(true);
    persistInProgress();
    showScreen('home');
  }

  // ---------------------------------------------------------------- Gallery
  function renderGallery() {
    els['gallery-summary'].textContent = C.galleryFinishedCount(save) + ' of 60 finished · ' +
      C.totalStars(save) + ' stars · every picture is open';
    const list = els['gallery-list'];
    list.innerHTML = '';
    for (let chapter = 0; chapter < C.CHAPTERS; chapter++) {
      const section = document.createElement('section');
      section.className = 'chapter';
      const head = document.createElement('div');
      head.className = 'chapter-head';
      const finished = save.galleryBest.slice(chapter * 15, chapter * 15 + 15)
        .filter(v => v >= C.FINISH_MATCH).length;
      head.innerHTML = '<h3>Chapter ' + (chapter + 1) + ' · ' + C.CHAPTER_NAMES[chapter] +
        '</h3><span class="muted">' + finished + '/15 finished</span>';
      section.appendChild(head);
      const grid = document.createElement('div');
      grid.className = 'gallery-grid';
      for (let i = chapter * 15; i < chapter * 15 + 15; i++) {
        const lvl = C.galleryLevel(i);
        const best = save.galleryBest[i];
        const status = best >= C.FINISH_MATCH
          ? '★'.repeat(save.galleryStars[i]) + ' ' + best + '%'
          : best > 0 ? 'Best ' + best + '%' : lvl.n + '×' + lvl.n;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'level-card';
        btn.setAttribute('aria-label', 'Play level ' + lvl.title + ', ' + status);
        const canvas = document.createElement('canvas');
        canvas.width = 300; canvas.height = 300;
        paintMini(canvas, lvl.n, lvl.target, displayPalette(lvl.palette), null);
        const strong = document.createElement('strong');
        strong.textContent = lvl.title;
        const small = document.createElement('small');
        small.textContent = status;
        btn.append(canvas, strong, small);
        btn.addEventListener('click', () => startGallery(i));
        grid.appendChild(btn);
      }
      section.appendChild(grid);
      list.appendChild(section);
    }
  }

  // ------------------------------------------------------------------ Quilt
  function renderQuilt() {
    const today = C.todayInfo();
    const done = C.completedDailyEpochDays(save);
    const grid = els['quilt-grid'];
    grid.innerHTML = '';
    for (const epoch of C.quiltWeek(today.epochDay)) {
      const key = C.dateKeyOfEpoch(epoch);
      const lvl = C.dailyLevel(key);
      const result = save.dailyResults[key];
      const savedBoard = C.decodeBoard(save.dailyBoards[key], lvl.n);
      const future = epoch > today.epochDay;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quilt-day';
      btn.disabled = future;
      const canvas = document.createElement('canvas');
      canvas.width = 300; canvas.height = 300;
      const board = result && result[0] >= C.FINISH_MATCH && savedBoard
        ? savedBoard : future ? new Array(lvl.n * lvl.n).fill(0) : lvl.target;
      paintMini(canvas, lvl.n, board, displayPalette(lvl.palette), null);
      const strong = document.createElement('strong');
      strong.textContent = C.dayName(epoch);
      const small = document.createElement('small');
      small.textContent = future ? 'soon'
        : result && result[0] >= C.FINISH_MATCH ? '★'.repeat(result[1]) + ' ' + result[0] + '%'
        : epoch === today.epochDay ? 'today' : 'open';
      btn.append(canvas, strong, small);
      btn.setAttribute('aria-label', C.dayName(epoch) + ' ' + C.prettyDate(key) + ', ' + small.textContent);
      if (!future) btn.addEventListener('click', () => startDaily(key));
      grid.appendChild(btn);
    }
    const rows = [
      ['Current streak', C.currentStreak(done, today.epochDay) + (C.currentStreak(done, today.epochDay) === 1 ? ' day' : ' days')],
      ['Longest streak', C.longestStreak(done) + (C.longestStreak(done) === 1 ? ' day' : ' days')],
      ['Daily pictures finished', String(done.size)],
      ['Gallery finished', C.galleryFinishedCount(save) + ' / 60'],
      ['Stars', String(C.totalStars(save))],
      ['Pictures finished', String(save.stats.totalFinished)],
      ['Best match', save.stats.bestMatch + '%'],
      ['Threads laid', String(save.stats.totalChordsLaid)]
    ];
    els['stats-list'].innerHTML = rows.map(r =>
      '<div><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>').join('');
  }

  // -------------------------------------------------------------- Game flow
  async function enterGame(setup, useCommercialBreak) {
    if (transitioning) return;
    transitioning = true;
    try {
      if (pokiReady) await pokiReady;
      closeModal(true);
      if (useCommercialBreak && hasPlayed) await poki.commercialBreak();
      setup();
      showScreen('game');
      hasPlayed = true;
      poki.gameplayStart();
      updateGameUi();
      requestAnimationFrame(() => { resizeBoard(); drawGame(); });
    } finally {
      transitioning = false;
    }
  }
  function preparePuzzle(newMode, newLevel, restore) {
    mode = newMode;
    level = newLevel;
    palette = displayPalette(level.palette);
    game = new C.GameState(level.n, level.target, level.palette.length, level.budget);
    selectedColor = 1;
    pendingHint = null;
    recordedThisAttempt = false;
    wasFinished = false;
    boardState.selectedPeg = -1;
    boardState.dragPeg = -1;
    boardState.focusPeg = 0;
    if (restore) {
      const p = save.inProgress;
      if (p && p.mode === mode &&
          ((mode === 'daily' && p.dateKey === level.dateKey) ||
           (mode === 'gallery' && p.level === level.galleryIndex))) {
        game.restore(p.chords, p.extraBudget || 0, p.hintsUsed || 0);
        if (p.hint) {
          const h = C.decodeChords(p.hint, game.n, palette.length);
          if (h.length) pendingHint = h[0];
        }
        if (game.matchPercent() >= C.FINISH_MATCH) {
          wasFinished = true;
          const prior = mode === 'gallery' ? save.galleryBest[level.galleryIndex]
            : (save.dailyResults[level.dateKey] || [0])[0];
          if (prior >= C.FINISH_MATCH) recordedThisAttempt = true;
        }
      }
    }
    setupGameChrome();
  }
  function startDaily(dateKey, restore) {
    const lvl = C.dailyLevel(dateKey);
    return enterGame(() => preparePuzzle('daily', lvl, restore !== false), true);
  }
  function startGallery(index, restore) {
    const lvl = C.galleryLevel(index);
    return enterGame(() => preparePuzzle('gallery', lvl, restore !== false), true);
  }
  function startFree(size) {
    return enterGame(() => {
      mode = 'free';
      level = null;
      palette = displayPalette(C.freeWeavePalette());
      const n = size || save.free.size || 9;
      game = new C.GameState(n, null, 6, Infinity);
      game.restore(save.free.chords || '');
      selectedColor = 1;
      pendingHint = null;
      recordedThisAttempt = false;
      wasFinished = false;
      boardState.selectedPeg = -1;
      boardState.dragPeg = -1;
      boardState.focusPeg = 0;
      setupGameChrome();
    }, true);
  }
  function setupGameChrome() {
    if (mode === 'free') {
      els['game-title'].textContent = 'Free Weave';
      els['game-subtitle'].textContent = game.n + '×' + game.n + ' · no target, no budget';
    } else {
      els['game-title'].textContent = level.title;
      els['game-subtitle'].textContent = level.subtitle + ' · ' + level.n + '×' + level.n;
    }
    els['thread-block'].classList.toggle('hidden', mode === 'free');
    els['free-size-block'].classList.toggle('hidden', mode !== 'free');
    els['btn-hint'].classList.toggle('hidden', mode === 'free');
    els['btn-finish'].textContent = mode === 'free' ? 'Done' : 'Finish';
    els['btn-share-game'].classList.toggle('hidden', mode !== 'free');
    els['btn-clear-free'].classList.toggle('hidden', mode !== 'free');
    document.querySelectorAll('[data-free-size]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.freeSize) === game.n));
    });
    renderSpools();
    paintTarget();
    updateCoach();
  }
  function paintTarget() {
    const canvas = els['target-board'];
    if (mode === 'free') {
      paintMini(canvas, game.n, game.board(), palette, game.chords);
    } else {
      paintMini(canvas, level.n, level.target, palette, null);
    }
  }
  function renderSpools() {
    const wrap = els.spools;
    wrap.innerHTML = '';
    palette.forEach((colour, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'spool';
      btn.style.background = colour;
      btn.style.color = contrastingInk(colour);
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(i === selectedColor));
      btn.setAttribute('aria-label', (i === 0 ? 'Cloth colour' : 'Thread colour ' + i) +
        (save.settings.patternSymbols && i > 0 ? ', symbol ' + C.SYMBOL_NAMES[i] : ''));
      if (i === 0) {
        const slash = document.createElement('span');
        slash.className = 'cloth-slash';
        btn.appendChild(slash);
      } else if (save.settings.patternSymbols) {
        btn.textContent = SYMBOLS[i];
      }
      btn.addEventListener('click', () => selectColour(i, true));
      wrap.appendChild(btn);
    });
  }
  function selectColour(i, announce) {
    if (i < 0 || i >= palette.length) return;
    selectedColor = i;
    renderSpools();
    if (announce) {
      audio.click();
      setMessage(i === 0
        ? 'Cloth thread — use it to cover threads back to the background.'
        : 'Thread colour ' + i + ' selected. Drag from peg to peg.');
    }
    drawGame();
  }
  function setMessage(text) {
    els['game-message'].textContent = text;
    els['sr-live'].textContent = text;
  }
  function updateCoach() {
    const show = screen === 'game' && !coachDismissed && game && game.chords.length === 0 &&
      save.stats.totalChordsLaid < 3;
    els.coach.classList.toggle('hidden', !show);
    if (show) {
      els['coach-title'].textContent = 'Drag peg to peg';
      els['coach-text'].textContent = mode === 'free'
        ? 'Pull any straight thread across the cloth.'
        : 'Match the picture — longer threads cost more.';
    }
  }
  function updateGameUi(message) {
    if (!game) return;
    const match = mode === 'free' ? null : game.matchPercent();
    els['match-percent'].textContent = mode === 'free' ? game.chords.length : match + '%';
    els['match-caption'].textContent = mode === 'free'
      ? (game.chords.length === 1 ? 'thread laid' : 'threads laid')
      : match >= C.FINISH_MATCH ? 'finished · keep weaving for stars' : 'match · finish 85%';
    els['star-caption'].textContent = mode === 'free'
      ? 'Undo is free · save your picture when done'
      : '★ 85% · ★★ 92% · ★★★ 97%';
    if (mode !== 'free') {
      const left = Math.max(0, game.remaining());
      const total = game.budget + game.extraBudget;
      els['thread-left'].textContent = Math.floor(left) + ' of ' + Math.floor(total);
      els['thread-fill'].style.width = Math.max(0, Math.min(100, left / total * 100)) + '%';
      els['thread-fill'].classList.toggle('low', left < total * 0.18);
    }
    els['btn-undo'].disabled = !game.canUndo();
    els['btn-redo'].disabled = !game.canRedo();
    els['btn-extra-spool'].classList.toggle('hidden',
      !(mode !== 'free' && game.outOfThread() && match < 100));
    if (pendingHint) {
      els['btn-hint'].textContent = 'Lay hint';
    } else if (mode !== 'free') {
      els['btn-hint'].textContent = game.hintsUsed === 0 ? 'Free hint' : '🎬 Hint';
    }
    if (message) setMessage(message);
    else if (mode === 'free') setMessage(game.chords.length
      ? 'Keep weaving, undo freely, or save the picture.'
      : 'Drag from one brass peg to another.');
    else if (game.outOfThread()) setMessage('Out of thread — undo, restart free, or take an extra spool.');
    else if (match >= C.FINISH_MATCH) setMessage('Picture finished at ' + match + '%. Keep weaving for more stars, or Finish.');
    else if (game.chords.length === 0) setMessage('Drag from one brass peg to another. Match the small picture.');
    else setMessage(match + '% match. ' + Math.max(0, Math.floor(game.remaining())) + ' thread left.');
    updateCoach();
    paintTarget();
    drawGame();
  }
  function persistInProgress() {
    if (!game) return;
    if (mode === 'free') {
      save.free = { size: game.n, chords: game.encodeChords() };
    } else if (mode === 'daily' || mode === 'gallery') {
      save.inProgress = {
        mode,
        level: mode === 'gallery' ? level.galleryIndex : -1,
        dateKey: mode === 'daily' ? level.dateKey : 0,
        chords: game.encodeChords(),
        extraBudget: game.extraBudget,
        hintsUsed: game.hintsUsed,
        hint: pendingHint ? C.encodeChords([pendingHint]) : ''
      };
    }
    persist();
  }
  function afterBoardChange(message) {
    if (pendingHint && mode !== 'free') {
      const after = C.matchPercent(C.boardFromChords(game.n, game.chords.concat([pendingHint])), level.target);
      if (after <= game.matchPercent()) pendingHint = null;
    }
    persistInProgress();
    updateGameUi(message);
    if (mode !== 'free') {
      const match = game.matchPercent();
      if (match >= C.FINISH_MATCH && !wasFinished) {
        wasFinished = true;
        audio.success();
        vibrate([25, 40, 25]);
        confettiBurst(42);
        setMessage('Finished at ' + match + '%! Keep weaving for stars, or press Finish.');
      } else if (match < C.FINISH_MATCH) {
        wasFinished = false;
      }
    }
  }

  // ------------------------------------------------------------ Board input
  function resizeBoard() {
    const wrap = els.board.parentElement;
    if (!wrap || screen !== 'game') return;
    const rect = wrap.getBoundingClientRect();
    const style = getComputedStyle(wrap);
    const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const coachH = els.coach.classList.contains('hidden') ? 0 : els.coach.offsetHeight + 8;
    const size = Math.max(180, Math.floor(Math.min(rect.width - padX, rect.height - padY - coachH)));
    boardState.size = size;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    els.board.style.width = size + 'px';
    els.board.style.height = size + 'px';
    els.board.width = Math.round(size * dpr);
    els.board.height = Math.round(size * dpr);
    drawGame();
  }
  function boardGeometry() {
    const size = boardState.size;
    const pad = size * 0.085;
    const cell = (size - pad * 2) / game.n;
    return { size, pad, cell, ox: pad, oy: pad };
  }
  function pegPoint(peg) {
    const g = boardGeometry();
    return { x: g.ox + C.pegX(game.n, peg) * g.cell, y: g.oy + C.pegY(game.n, peg) * g.cell };
  }
  function nearestPeg(x, y) {
    let best = -1, bestDist = Infinity;
    for (let peg = 0; peg < C.pegCount(game.n); peg++) {
      const p = pegPoint(peg);
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < bestDist) { bestDist = d; best = peg; }
    }
    const threshold = Math.max(34, boardGeometry().cell * 0.95);
    return bestDist <= threshold ? best : -1;
  }
  function previewChord(a, b) {
    if (a < 0 || b < 0 || a === b) return null;
    const cost = C.chordCost(game.n, a, b);
    let delta = null;
    if (mode !== 'free') {
      const before = game.matchPercent();
      const after = C.matchPercent(
        C.boardFromChords(game.n, game.chords.concat([{ a, b, color: selectedColor }])),
        level.target);
      delta = after - before;
    }
    return { a, b, cost, delta, affordable: mode === 'free' || cost <= game.remaining() + 1e-9 };
  }
  function updatePreview(a, b) {
    const p = previewChord(a, b);
    if (!p) { els['preview-message'].textContent = ''; return null; }
    if (mode === 'free') {
      els['preview-message'].textContent = 'Thread length ' + Math.ceil(p.cost);
    } else {
      els['preview-message'].textContent = 'Costs ' + Math.ceil(p.cost) + ' thread · match ' +
        (p.delta > 0 ? '+' : '') + p.delta + '%' + (p.affordable ? '' : ' · not enough thread');
    }
    return p;
  }
  function drawGame() {
    if (!game || screen !== 'game') return;
    const canvas = els.board;
    const ctx = canvas.getContext('2d');
    const dpr = canvas.width / Math.max(1, boardState.size);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, boardState.size, boardState.size);
    let preview = null;
    const anchor = boardState.dragPeg >= 0 ? boardState.dragPeg : boardState.selectedPeg;
    if (anchor >= 0) {
      let end = { x: boardState.x, y: boardState.y };
      if (boardState.snappedPeg >= 0 && boardState.snappedPeg !== anchor) end = pegPoint(boardState.snappedPeg);
      else if (boardState.dragPeg < 0 && boardState.selectedPeg >= 0) end = pegPoint(boardState.selectedPeg);
      preview = { a: anchor, x: end.x, y: end.y, color: selectedColor };
    }
    const highlights = [];
    if (boardState.selectedPeg >= 0) highlights.push(boardState.selectedPeg);
    if (boardState.dragPeg >= 0) highlights.push(boardState.dragPeg);
    if (boardState.snappedPeg >= 0) highlights.push(boardState.snappedPeg);
    const sinceLay = Date.now() - boardState.lastLayAt;
    const glow = game.chords.length && sinceLay < 450 && !save.settings.reduceMotion
      ? game.chords[game.chords.length - 1] : null;
    drawBoard(ctx, 0, 0, boardState.size, game.n, game.board(), palette, game.chords, {
      hint: pendingHint,
      preview,
      highlightPegs: highlights,
      focusPeg: document.activeElement === canvas ? boardState.focusPeg : -1,
      glowChord: glow,
      glowAlpha: glow ? 0.45 * (1 - sinceLay / 450) : 0
    });
    if ((pendingHint || glow) && !save.settings.reduceMotion && !boardState.raf) {
      boardState.raf = requestAnimationFrame(() => { boardState.raf = 0; drawGame(); });
    }
  }
  function cancelDrag() {
    boardState.dragPeg = -1;
    boardState.snappedPeg = -1;
    boardState.pointerId = null;
    els['preview-message'].textContent = '';
    drawGame();
  }
  function layChord(a, b, color) {
    const cost = C.chordCost(game.n, a, b);
    if (!game.canAfford({ a, b, color })) {
      setMessage('Not enough thread for that chord. Try a shorter thread or undo.');
      vibrate(35);
      return false;
    }
    const before = mode === 'free' ? null : game.matchPercent();
    if (!game.lay({ a, b, color })) return false;
    if (pendingHint && pendingHint.a === a && pendingHint.b === b && pendingHint.color === color) {
      pendingHint = null;
    }
    save.stats.totalChordsLaid++;
    boardState.selectedPeg = -1;
    boardState.lastLayAt = Date.now();
    audio.pluck(color);
    vibrate(12);
    const after = mode === 'free' ? null : game.matchPercent();
    let message;
    if (mode === 'free') message = 'Thread laid. ' + game.chords.length + ' on the loom.';
    else if (after >= C.FINISH_MATCH) message = 'Finished at ' + after + '%! Keep weaving for stars, or press Finish.';
    else if (game.outOfThread()) message = 'Out of thread at ' + after + '%. Undo, restart free, or take an extra spool.';
    else message = 'Thread laid · match ' + (after - before >= 0 ? '+' : '') + (after - before) + '% → ' + after + '%.';
    afterBoardChange(message);
    return true;
  }
  function boardPointerPos(event) {
    const rect = els.board.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  els.board.addEventListener('pointerdown', event => {
    if (screen !== 'game' || poki.isInBreak() || transitioning) return;
    event.preventDefault();
    els.board.focus({ preventScroll: true });
    const pos = boardPointerPos(event);
    const peg = nearestPeg(pos.x, pos.y);
    boardState.x = pos.x; boardState.y = pos.y;
    boardState.downX = pos.x; boardState.downY = pos.y;
    boardState.downTime = Date.now();
    boardState.pointerId = event.pointerId;
    try { els.board.setPointerCapture(event.pointerId); } catch (e) { /* optional */ }
    if (peg >= 0) {
      boardState.focusPeg = peg;
      if (boardState.selectedPeg >= 0 && peg !== boardState.selectedPeg) {
        const a = boardState.selectedPeg;
        boardState.dragPeg = -1;
        layChord(a, peg, selectedColor);
        els['preview-message'].textContent = '';
        return;
      }
      boardState.dragPeg = peg;
      boardState.snappedPeg = peg;
      audio.snap();
      drawGame();
    } else {
      boardState.selectedPeg = -1;
      drawGame();
    }
  });
  els.board.addEventListener('pointermove', event => {
    if (boardState.pointerId !== event.pointerId || boardState.dragPeg < 0) return;
    event.preventDefault();
    const pos = boardPointerPos(event);
    boardState.x = pos.x; boardState.y = pos.y;
    const peg = nearestPeg(pos.x, pos.y);
    if (peg !== boardState.snappedPeg) {
      boardState.snappedPeg = peg;
      if (peg >= 0 && peg !== boardState.dragPeg) audio.snap();
    }
    if (peg >= 0 && peg !== boardState.dragPeg) updatePreview(boardState.dragPeg, peg);
    else els['preview-message'].textContent = '';
    drawGame();
  });
  function finishPointer(event) {
    if (boardState.pointerId !== event.pointerId) return;
    const pos = boardPointerPos(event);
    const peg = nearestPeg(pos.x, pos.y);
    const moved = Math.hypot(pos.x - boardState.downX, pos.y - boardState.downY);
    const quickTap = Date.now() - boardState.downTime < 350 && moved < 18;
    if (boardState.dragPeg >= 0 && peg >= 0 && peg !== boardState.dragPeg) {
      layChord(boardState.dragPeg, peg, selectedColor);
    } else if (boardState.dragPeg >= 0 && quickTap) {
      if (boardState.selectedPeg === boardState.dragPeg) {
        boardState.selectedPeg = -1;
        setMessage('Peg deselected. Tap or drag from another peg.');
      } else {
        boardState.selectedPeg = boardState.dragPeg;
        setMessage('Peg selected. Tap another peg to lay the thread.');
      }
    }
    boardState.dragPeg = -1;
    boardState.snappedPeg = -1;
    boardState.pointerId = null;
    els['preview-message'].textContent = '';
    drawGame();
  }
  els.board.addEventListener('pointerup', finishPointer);
  els.board.addEventListener('pointercancel', cancelDrag);
  els.board.addEventListener('contextmenu', event => event.preventDefault());

  // --------------------------------------------------------------- Controls
  $('btn-game-back').addEventListener('click', goHome);
  $('btn-pause').addEventListener('click', showPause);
  els['btn-sound'].addEventListener('click', () => {
    save.settings.sound = !save.settings.sound;
    persist(); applyTheme();
    toast(save.settings.sound ? 'Sound on' : 'Sound off');
    if (save.settings.sound) audio.click();
  });
  els['btn-undo'].addEventListener('click', () => {
    if (game && game.undo()) { audio.click(); afterBoardChange('Thread lifted. Undo is always free.'); }
  });
  els['btn-redo'].addEventListener('click', () => {
    if (game && game.redo()) { audio.click(); afterBoardChange('Thread laid again.'); }
  });
  els['btn-restart'].addEventListener('click', restartPuzzle);
  els['btn-clear-free'].addEventListener('click', () => {
    if (!game || mode !== 'free') return;
    poki.gameplayStop();
    confirmModal('Clear this canvas?', 'Your Free Weave threads will be removed. This cannot be undone.',
      'Clear canvas', () => {
        game.clear(); pendingHint = null; poki.gameplayStart();
        afterBoardChange('Fresh cloth. Drag from peg to peg.');
      }, 'Keep weaving', () => poki.gameplayStart());
  });
  document.querySelectorAll('[data-free-size]').forEach(btn => {
    btn.addEventListener('click', () => {
      const size = Number(btn.dataset.freeSize);
      if (mode !== 'free' || !game || size === game.n) return;
      const change = () => {
        game = new C.GameState(size, null, 6, Infinity);
        save.free = { size, chords: '' };
        boardState.selectedPeg = -1; boardState.focusPeg = 0;
        setupGameChrome(); persistInProgress(); resizeBoard();
        updateGameUi('Fresh ' + size + '×' + size + ' cloth. Drag from peg to peg.');
      };
      if (game.chords.length) {
        poki.gameplayStop();
        confirmModal('Change board size?', 'Changing size clears the current Free Weave canvas.',
          'Change size', () => { change(); poki.gameplayStart(); },
          'Keep this size', () => poki.gameplayStart());
      } else change();
    });
  });
  $('btn-coach-close').addEventListener('click', () => {
    coachDismissed = true; updateCoach();
  });

  async function restartPuzzle() {
    if (!game || transitioning) return;
    if (mode === 'free') {
      if (!game.chords.length) return;
      poki.gameplayStop();
      confirmModal('Clear this canvas?', 'Your Free Weave threads will be removed.',
        'Clear canvas', () => { game.clear(); poki.gameplayStart(); afterBoardChange('Fresh cloth.'); },
        'Keep weaving', () => poki.gameplayStart());
      return;
    }
    transitioning = true;
    try {
      if (pokiReady) await pokiReady;
      closeModal(true);
      await poki.commercialBreak();
      game.clear();
      game.hintsUsed = 0;
      pendingHint = null;
      recordedThisAttempt = false;
      wasFinished = false;
      boardState.selectedPeg = -1;
      persistInProgress();
      poki.gameplayStart();
      updateGameUi('Fresh start. Drag from peg to peg.');
    } finally { transitioning = false; }
  }

  // ------------------------------------------------------- Hints and rewards
  function rewardedChoiceModal(title, body, rewardLabel, alternativeLabel, onReward, onAlternative) {
    openModal(
      '<h2 id="modal-title">' + title + '</h2><p>' + body + '</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-secondary btn-xl" id="reward-alternative" type="button">' + alternativeLabel + '</button>' +
      '<button class="btn btn-rewarded btn-xl" id="reward-watch" type="button">🎬 ' + rewardLabel + '</button>' +
      '</div>',
      { dismissible: true, onClose: () => { poki.gameplayStart(); updateGameUi(); } });
    $('reward-alternative').addEventListener('click', () => {
      modalOnClose = null;
      closeModal(true);
      if (onAlternative) onAlternative();
    });
    $('reward-watch').addEventListener('click', async () => {
      modalOnClose = null;
      closeModal(true);
      const earned = await poki.rewardedBreak();
      if (earned) {
        onReward();
        confettiBurst(26);
        audio.success();
      } else {
        toast('No reward this time — your picture is unchanged.');
        poki.gameplayStart();
        updateGameUi();
      }
    });
  }
  function revealHint() {
    const found = C.bestChord(game.board(), level.target, game.n, palette.length, game.remaining());
    const hint = found ? found.chord : null;
    if (!hint) {
      setMessage('No single thread improves this picture. Try undoing the last few threads.');
      return;
    }
    pendingHint = hint;
    selectColour(hint.color, false);
    persistInProgress();
    const cost = C.chordCost(game.n, hint.a, hint.b);
    const delta = C.matchPercent(
      C.boardFromChords(game.n, game.chords.concat([hint])), level.target) - game.matchPercent();
    updateGameUi('Hint glowing: ' + (hint.color === 0 ? 'cloth' : 'colour ' + hint.color) +
      ' thread, costs ' + Math.ceil(cost) + ', match +' + delta + '%. Press Lay hint.');
    drawGame();
  }
  els['btn-hint'].addEventListener('click', () => {
    if (!game || mode === 'free' || transitioning) return;
    if (pendingHint) {
      const hint = pendingHint;
      if (!game.canAfford(hint)) {
        setMessage('That hint needs more thread. Undo a thread or take an extra spool.');
        return;
      }
      selectedColor = hint.color;
      renderSpools();
      layChord(hint.a, hint.b, hint.color);
      return;
    }
    if (game.hintsUsed === 0) {
      game.hintsUsed++;
      revealHint();
      return;
    }
    rewardedChoiceModal(
      'Reveal another hint?',
      'Your first hint was free. You can watch a short ad for another glowing thread, or keep weaving without one.',
      'Watch ad for hint',
      'Keep weaving without a hint',
      () => { game.hintsUsed++; poki.gameplayStart(); revealHint(); },
      () => { poki.gameplayStart(); updateGameUi('No hint taken. Undo and retry are always free.'); }
    );
    poki.gameplayStop();
  });
  function grantExtraSpool() {
    const amount = C.extraSpoolAmount(game.budget);
    game.extraBudget += amount;
    persistInProgress();
    poki.gameplayStart();
    updateGameUi('Extra spool granted: +' + amount + ' thread. Keep weaving.');
    toast('+' + amount + ' thread');
  }
  function requestExtraSpool() {
    if (!game || mode === 'free') return;
    rewardedChoiceModal(
      'Take an extra spool?',
      'Watch a short ad to add ' + C.extraSpoolAmount(game.budget) +
        ' thread. Or restart free, undo threads, and finish with what you have.',
      'Watch ad for extra spool',
      'Continue without extra thread',
      grantExtraSpool,
      () => { poki.gameplayStart(); updateGameUi('No extra spool taken. Undo and restart are free.'); }
    );
    poki.gameplayStop();
  }
  els['btn-extra-spool'].addEventListener('click', requestExtraSpool);

  // ---------------------------------------------------------- Finish/result
  els['btn-finish'].addEventListener('click', requestFinish);
  els['btn-share-game'].addEventListener('click', () => savePictureCard());
  function requestFinish() {
    if (!game) return;
    if (mode === 'free') {
      if (!game.chords.length) { setMessage('Lay a thread first, then save your picture.'); return; }
      poki.gameplayStop();
      showFreeResult();
      return;
    }
    if (!game.chords.length) {
      setMessage('Lay a thread first — then Finish scores your picture.');
      return;
    }
    const match = game.matchPercent();
    if (match < C.FINISH_MATCH && !game.outOfThread()) {
      poki.gameplayStop();
      confirmModal('Finish at ' + match + '%?',
        '85% finishes the picture, and you still have thread left. You can keep weaving and finish later.',
        'Finish anyway', () => doFinish(match),
        'Keep weaving', () => { poki.gameplayStart(); updateGameUi(); });
    } else {
      doFinish(match);
    }
  }
  function doFinish(match) {
    resultMatch = match;
    poki.gameplayStop();
    if (mode === 'gallery') C.recordGallery(save, level.galleryIndex, match);
    if (mode === 'daily') C.recordDaily(save, level.dateKey, match, C.encodeBoard(game.board()));
    if (match >= C.FINISH_MATCH && !recordedThisAttempt) {
      recordedThisAttempt = true;
      save.stats.totalFinished++;
      audio.success();
      confettiBurst(match >= 97 ? 90 : match >= 92 ? 64 : 44);
    }
    persistInProgress();
    showResult(match);
  }
  function resultHeading(match) {
    return match >= 97 ? 'Masterful weaving'
      : match >= 92 ? 'Beautifully woven'
      : match >= 85 ? 'Picture finished'
      : 'Your picture, as woven';
  }
  function showResult(match) {
    const stars = C.starsFor(match);
    let note = match >= 97 ? 'Three stars. The loom is impressed.'
      : match >= 92 ? 'Two stars — 97% earns the third.'
      : match >= 85 ? 'Finished. 92% earns a second star if you keep weaving.'
      : '85% finishes a picture. Retry is free, and undo is your friend.';
    if (mode === 'daily' && match >= C.FINISH_MATCH) {
      const streak = C.currentStreak(C.completedDailyEpochDays(save), C.todayInfo().epochDay);
      note += ' Patch sewn into this week’s quilt' + (streak ? ' · ' + streak + '-day streak.' : '.');
    }
    const nextButton = mode === 'gallery' && level.galleryIndex + 1 < C.GALLERY_COUNT
      ? '<button class="btn btn-primary btn-xl" id="result-next" type="button">Next picture</button>'
      : mode === 'gallery'
        ? '<button class="btn btn-primary btn-xl" id="result-gallery" type="button">Gallery</button>'
        : '<button class="btn btn-primary btn-xl" id="result-quilt" type="button">Weekly quilt</button>';
    const keepButton = match < 100 && !game.outOfThread()
      ? '<button class="btn btn-secondary" id="result-keep" type="button">Keep weaving</button>' : '';
    const spoolButton = match < 100 && game.outOfThread()
      ? '<button class="btn btn-rewarded" id="result-spool" type="button">🎬 Extra spool &amp; keep weaving</button>' : '';
    openModal(
      '<h2 id="modal-title">' + resultHeading(match) + '</h2>' +
      '<p class="muted">' + level.title + ' · ' + level.subtitle + '</p>' +
      '<canvas id="result-board" class="result-board" width="720" height="720"></canvas>' +
      '<div class="result-stars" aria-label="' + stars + ' stars">' + '★'.repeat(stars) + '☆'.repeat(3 - stars) + '</div>' +
      '<div class="result-score">' + match + '% match</div>' +
      '<p style="text-align:center">' + note + '</p>' +
      '<p class="muted" style="text-align:center">' + game.chords.length + ' threads · ' +
        Math.round(game.spent()) + ' thread used</p>' +
      '<div class="modal-actions result-actions">' + nextButton + keepButton + spoolButton +
      '<button class="btn btn-secondary" id="result-retry" type="button">Retry free</button>' +
      '<button class="btn btn-secondary" id="result-share" type="button">Save picture card</button>' +
      '<button class="btn btn-ghost" id="result-home" type="button">Home</button></div>',
      { dismissible: false });
    paintMini($('result-board'), game.n, game.board(), palette, game.chords);
    const next = $('result-next');
    if (next) next.addEventListener('click', () => startGallery(level.galleryIndex + 1, false));
    const gallery = $('result-gallery');
    if (gallery) gallery.addEventListener('click', () => { closeModal(true); showScreen('gallery'); });
    const quilt = $('result-quilt');
    if (quilt) quilt.addEventListener('click', () => { closeModal(true); showScreen('quilt'); });
    const keep = $('result-keep');
    if (keep) keep.addEventListener('click', async () => {
      closeModal(true);
      await poki.commercialBreak();
      poki.gameplayStart();
      updateGameUi('Back to the loom — ' + game.matchPercent() + '% so far.');
    });
    const spool = $('result-spool');
    if (spool) spool.addEventListener('click', requestExtraSpool);
    $('result-retry').addEventListener('click', restartPuzzle);
    $('result-share').addEventListener('click', () => savePictureCard(match));
    $('result-home').addEventListener('click', goHome);
  }
  function showFreeResult() {
    openModal(
      '<h2 id="modal-title">Your Free Weave</h2>' +
      '<p class="muted">' + game.n + '×' + game.n + ' · ' + game.chords.length + ' threads</p>' +
      '<canvas id="result-board" class="result-board" width="720" height="720"></canvas>' +
      '<div class="modal-actions result-actions">' +
      '<button class="btn btn-primary btn-xl" id="free-save" type="button">Save picture card</button>' +
      '<button class="btn btn-secondary" id="free-keep" type="button">Keep weaving</button>' +
      '<button class="btn btn-ghost" id="free-home" type="button">Home</button></div>',
      { dismissible: false });
    paintMini($('result-board'), game.n, game.board(), palette, game.chords);
    $('free-save').addEventListener('click', () => savePictureCard());
    $('free-keep').addEventListener('click', async () => {
      closeModal(true);
      await poki.commercialBreak();
      poki.gameplayStart();
      updateGameUi('Back to the loom.');
    });
    $('free-home').addEventListener('click', goHome);
  }
  function savePictureCard(match) {
    const canvas = document.createElement('canvas');
    canvas.width = 1080; canvas.height = 1350;
    const ctx = canvas.getContext('2d');
    const dark = document.documentElement.dataset.theme === 'dark';
    ctx.fillStyle = dark ? '#26221c' : '#fffbf2';
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.fillStyle = dark ? '#f3ead8' : '#2e2a26';
    ctx.textAlign = 'center';
    ctx.font = '900 76px system-ui, sans-serif';
    ctx.fillText('Slantloom', 540, 112);
    ctx.font = '600 38px system-ui, sans-serif';
    ctx.fillStyle = dark ? '#b8ab98' : '#6f6558';
    const subtitle = mode === 'free' ? 'Free Weave · ' + game.n + '×' + game.n
      : level.title + ' · ' + level.subtitle;
    ctx.fillText(subtitle, 540, 168);
    drawBoard(ctx, 90, 205, 900, game.n, game.board(), palette, game.chords, { showPegs: true });
    ctx.fillStyle = dark ? '#f3ead8' : '#2e2a26';
    ctx.font = '900 58px system-ui, sans-serif';
    ctx.fillText(mode === 'free' ? game.chords.length + ' threads woven'
      : match + '% match  ' + '★'.repeat(C.starsFor(match)), 540, 1205);
    ctx.font = '600 34px system-ui, sans-serif';
    ctx.fillStyle = dark ? '#b8ab98' : '#6f6558';
    ctx.fillText('One picture a day, woven from straight threads.', 540, 1265);
    canvas.toBlob(blob => {
      if (!blob) { toast('Picture could not be saved in this browser.'); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'slantloom-' + (mode === 'free' ? 'free-weave' : level.motifName.toLowerCase()) + '.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Picture card saved.');
    }, 'image/png');
  }

  // ----------------------------------------------------------------- Modals
  function openModal(html, options) {
    const opts = options || {};
    modalReturnFocus = document.activeElement;
    modalOnClose = typeof opts.onClose === 'function' ? opts.onClose : null;
    els['modal-content'].innerHTML = html;
    els['modal-card'].classList.toggle('wide', !!opts.wide);
    els['modal-backdrop'].classList.remove('hidden');
    els['modal-close'].classList.toggle('hidden', opts.dismissible === false);
    const first = els['modal-content'].querySelector('button, input, [tabindex]');
    if (first) first.focus({ preventScroll: true });
  }
  function closeModal(silent) {
    if (els['modal-backdrop'].classList.contains('hidden')) return;
    els['modal-backdrop'].classList.add('hidden');
    els['modal-content'].innerHTML = '';
    const cb = modalOnClose;
    modalOnClose = null;
    if (!silent && cb) cb();
    if (modalReturnFocus && modalReturnFocus.focus) {
      try { modalReturnFocus.focus({ preventScroll: true }); } catch (e) { /* optional */ }
    }
  }
  els['modal-close'].addEventListener('click', () => closeModal());
  els['modal-backdrop'].addEventListener('pointerdown', event => {
    if (event.target === els['modal-backdrop'] && !els['modal-close'].classList.contains('hidden')) {
      closeModal();
    }
  });
  function confirmModal(title, body, confirmLabel, onConfirm, cancelLabel, onCancel) {
    openModal('<h2 id="modal-title">' + title + '</h2><p>' + body + '</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-secondary btn-xl" id="confirm-cancel" type="button">' +
        (cancelLabel || 'Cancel') + '</button>' +
      '<button class="btn btn-primary btn-xl" id="confirm-ok" type="button">' + confirmLabel + '</button>' +
      '</div>', { dismissible: true, onClose: onCancel });
    $('confirm-cancel').addEventListener('click', () => closeModal());
    $('confirm-ok').addEventListener('click', () => {
      modalOnClose = null;
      closeModal(true);
      onConfirm();
    });
  }
  function toast(text) {
    els.toast.textContent = text;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2800);
  }
  function confettiBurst(count) {
    if (save.settings.reduceMotion) return;
    const colours = ['#d96c47', '#5f8d6b', '#e0a81c', '#2a7f7f', '#8b5e9e', '#d45d7a'];
    for (let i = 0; i < count; i++) {
      const piece = document.createElement('i');
      piece.style.left = Math.random() * 100 + 'vw';
      piece.style.background = colours[i % colours.length];
      piece.style.setProperty('--drift', (Math.random() * 180 - 90) + 'px');
      piece.style.animationDelay = (Math.random() * 0.25) + 's';
      els.confetti.appendChild(piece);
      setTimeout(() => piece.remove(), 2200);
    }
  }

  // ------------------------------------------------------- Pause/settings/etc
  function showPause() {
    if (screen !== 'game') return;
    poki.gameplayStop();
    openModal('<h2 id="modal-title">Paused</h2><p>The loom will wait. No timer, no rush.</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-primary btn-xl" id="pause-resume" type="button">Resume weaving</button>' +
      '<button class="btn btn-secondary" id="pause-how" type="button">How to play</button>' +
      '<button class="btn btn-secondary" id="pause-settings" type="button">Settings</button>' +
      '<button class="btn btn-ghost" id="pause-home" type="button">Save &amp; home</button></div>',
      { dismissible: true, onClose: () => { if (screen === 'game') poki.gameplayStart(); } });
    $('pause-resume').addEventListener('click', async () => {
      modalOnClose = null;
      closeModal(true);
      await poki.commercialBreak();
      poki.gameplayStart();
      updateGameUi();
    });
    $('pause-how').addEventListener('click', () => showHow(true));
    $('pause-settings').addEventListener('click', () => showSettings(true));
    $('pause-home').addEventListener('click', goHome);
  }
  function showHow(fromPause) {
    const wasPlaying = poki.isPlaying();
    if (wasPlaying) poki.gameplayStop();
    openModal('<h2 id="modal-title">How to play</h2>' +
      '<p>Weave the small target picture by laying straight threads between brass pegs.</p>' +
      '<div class="how-grid">' +
      '<div class="how-item"><strong>1 · Drag or tap-tap</strong><p>Pull from one peg to another, or tap two pegs. Every crossed cell takes the thread colour.</p></div>' +
      '<div class="how-item"><strong>2 · Later covers earlier</strong><p>Use cloth thread to cover mistakes back to the background. Undo and redo are free.</p></div>' +
      '<div class="how-item"><strong>3 · Thread is the budget</strong><p>Longer chords cost more. The preview shows cost and match change before you let go.</p></div>' +
      '<div class="how-item"><strong>4 · Finish at 85%</strong><p>92% earns two stars and 97% earns three. Keep weaving after 85% if you want more.</p></div>' +
      '</div><p>Everyone gets one shared Daily picture each day. Finish it to sew a patch into the weekly quilt; one rest day never breaks your streak.</p>' +
      '<div class="modal-actions"><button class="btn btn-primary btn-xl" id="how-done" type="button">Start weaving</button></div>',
      { wide: true, dismissible: true, onClose: () => {
        if (fromPause && screen === 'game') showPause();
        else if (wasPlaying) poki.gameplayStart();
      } });
    $('how-done').addEventListener('click', () => closeModal());
  }
  function settingRow(key, label, description) {
    return '<div class="setting-row"><div><strong>' + label + '</strong><small>' + description +
      '</small></div><label class="switch"><input type="checkbox" data-setting="' + key + '"' +
      (save.settings[key] ? ' checked' : '') + ' aria-label="' + label + '"><span></span></label></div>';
  }
  function showSettings(fromPause) {
    const wasPlaying = poki.isPlaying();
    if (wasPlaying) poki.gameplayStop();
    openModal('<h2 id="modal-title">Settings</h2>' +
      settingRow('sound', 'Sound', 'Soft pluck as each thread lands') +
      settingRow('haptics', 'Haptics', 'Gentle tick on devices that support vibration') +
      settingRow('reduceMotion', 'Reduce motion', 'Calm pulsing hints, glow, and confetti') +
      settingRow('patternSymbols', 'Pattern symbols', 'A shape on every colour, so colour is never the only clue') +
      settingRow('highContrast', 'High contrast threads', 'Stronger thread colours against the cloth') +
      '<div class="setting-row"><div><strong>Appearance</strong><small>Light, dark, or follow your device</small></div>' +
      '<div class="theme-segmented" role="group" aria-label="Appearance">' +
      ['System', 'Light', 'Dark'].map((label, i) =>
        '<button type="button" data-theme-mode="' + i + '" aria-pressed="' +
        (save.settings.themeMode === i) + '">' + label + '</button>').join('') +
      '</div></div>' +
      '<p class="muted">Progress saves on this device when storage is available. No account is needed.</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-secondary" id="settings-how" type="button">How to play</button>' +
      '<button class="btn btn-ghost" id="settings-reset" type="button">Reset progress</button>' +
      '<button class="btn btn-primary btn-xl" id="settings-done" type="button">Done</button></div>',
      { dismissible: true, onClose: () => {
        if (fromPause && screen === 'game') showPause();
        else if (wasPlaying) poki.gameplayStart();
      } });
    els['modal-content'].querySelectorAll('[data-setting]').forEach(input => {
      input.addEventListener('change', () => {
        save.settings[input.dataset.setting] = input.checked;
        persist(); applyTheme();
        if (game) { palette = displayPalette(mode === 'free' ? C.freeWeavePalette() : level.palette); renderSpools(); paintTarget(); drawGame(); }
        if (screen === 'home') renderHome();
      });
    });
    els['modal-content'].querySelectorAll('[data-theme-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        save.settings.themeMode = Number(btn.dataset.themeMode);
        persist(); applyTheme(); showSettings(fromPause);
      });
    });
    $('settings-how').addEventListener('click', () => showHow(fromPause));
    $('settings-reset').addEventListener('click', () => {
      confirmModal('Reset progress?',
        'Stars, streaks, quilt patches, and saved weavings will be cleared. Settings stay. This cannot be undone.',
        'Reset everything', () => {
          const settings = save.settings;
          save = C.defaultSave();
          save.settings = settings;
          game = null; level = null; mode = '';
          persist();
          toast('Progress reset. Fresh cloth.');
          showScreen('home');
        }, 'Keep my progress', () => showSettings(fromPause));
    });
    $('settings-done').addEventListener('click', () => closeModal());
  }

  // ------------------------------------------------------------- Navigation
  els['btn-play-daily'].addEventListener('click', () => startDaily(C.todayInfo().dateKey));
  els['btn-continue'].addEventListener('click', () => {
    const p = save.inProgress;
    if (!p) return;
    if (p.mode === 'daily') startDaily(p.dateKey, true);
    else startGallery(p.level, true);
  });
  els['btn-next-gallery'].addEventListener('click', () => startGallery(nextGalleryIndex()));
  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.addEventListener('click', () => {
      audio.click();
      if (btn.dataset.nav === 'gallery') showScreen('gallery');
      else if (btn.dataset.nav === 'free') startFree();
      else if (btn.dataset.nav === 'quilt') showScreen('quilt');
    });
  });
  document.querySelectorAll('[data-back-home]').forEach(btn => {
    btn.addEventListener('click', goHome);
  });
  $('btn-how-home').addEventListener('click', () => showHow(false));
  $('btn-settings-home').addEventListener('click', () => showSettings(false));
  $('btn-quilt-daily').addEventListener('click', () => startDaily(C.todayInfo().dateKey));

  // --------------------------------------------------------------- Keyboard
  function moveFocusPeg(dx, dy) {
    if (!game) return;
    const n = game.n;
    const cx = C.pegX(n, boardState.focusPeg);
    const cy = C.pegY(n, boardState.focusPeg);
    let best = -1, bestScore = Infinity;
    for (let peg = 0; peg < C.pegCount(n); peg++) {
      if (peg === boardState.focusPeg) continue;
      const vx = C.pegX(n, peg) - cx;
      const vy = C.pegY(n, peg) - cy;
      const dist = Math.hypot(vx, vy);
      const dot = (vx * dx + vy * dy) / dist;
      if (dot < 0.35) continue;
      const perp = Math.abs(vx * dy - vy * dx);
      const score = dist + perp * 1.6;
      if (score < bestScore) { bestScore = score; best = peg; }
    }
    if (best < 0) {
      best = (boardState.focusPeg + (dx + dy > 0 ? 1 : -1) + C.pegCount(n)) % C.pegCount(n);
    }
    boardState.focusPeg = best;
    if (boardState.selectedPeg >= 0 && best !== boardState.selectedPeg) {
      updatePreview(boardState.selectedPeg, best);
    }
    drawGame();
  }
  document.addEventListener('keydown', event => {
    if (poki.isInBreak()) { event.preventDefault(); return; }
    const modalOpen = !els['modal-backdrop'].classList.contains('hidden');
    if (modalOpen && event.key === 'Tab') {
      const focusables = Array.from(els['modal-card'].querySelectorAll(
        'button:not([disabled]):not(.hidden), input:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter(el => el.offsetParent !== null);
      if (focusables.length) {
        const first = focusables[0], last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        else if (!focusables.includes(document.activeElement)) { event.preventDefault(); first.focus(); }
      }
      return;
    }
    if (['ArrowDown', 'ArrowUp', ' '].includes(event.key) &&
        !(event.target instanceof HTMLButtonElement) &&
        !(event.target instanceof HTMLInputElement)) {
      event.preventDefault();
    }
    if (event.key === 'Escape') {
      if (modalOpen) {
        if (!els['modal-close'].classList.contains('hidden')) closeModal();
      } else if (screen === 'game') showPause();
      else if (screen !== 'home') goHome();
      return;
    }
    if (modalOpen || screen !== 'game' || !game || poki.isInBreak()) return;
    const key = event.key.toLowerCase();
    if (/^[1-6]$/.test(key)) { selectColour(Number(key) - 1, true); return; }
    if ((event.ctrlKey || event.metaKey) && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) els['btn-redo'].click(); else els['btn-undo'].click();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === 'y') {
      event.preventDefault(); els['btn-redo'].click(); return;
    }
    if (key === 'u') { els['btn-undo'].click(); return; }
    if (key === 'r') { els['btn-redo'].click(); return; }
    if (key === 'h') { els['btn-hint'].click(); return; }
    if (key === 'f') { requestFinish(); return; }
    if (key === 'p') { showPause(); return; }
    if (document.activeElement !== els.board) return;
    if (event.key === 'ArrowLeft') moveFocusPeg(-1, 0);
    else if (event.key === 'ArrowRight') moveFocusPeg(1, 0);
    else if (event.key === 'ArrowUp') moveFocusPeg(0, -1);
    else if (event.key === 'ArrowDown') moveFocusPeg(0, 1);
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const peg = boardState.focusPeg;
      if (boardState.selectedPeg >= 0 && peg !== boardState.selectedPeg) {
        layChord(boardState.selectedPeg, peg, selectedColor);
        els['preview-message'].textContent = '';
      } else {
        boardState.selectedPeg = boardState.selectedPeg === peg ? -1 : peg;
        setMessage(boardState.selectedPeg >= 0
          ? 'Peg selected. Move with arrow keys, then press Enter on another peg.'
          : 'Peg deselected.');
        drawGame();
      }
    }
  });
  window.addEventListener('wheel', event => {
    if (!event.target.closest('.gallery-list, .modal-card, .stats-panel')) event.preventDefault();
  }, { passive: false });
  window.addEventListener('resize', () => {
    resizeBoard();
    if (screen === 'home') renderHome();
  });
  window.addEventListener('orientationchange', () => setTimeout(resizeBoard, 80));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      persistInProgress();
      if (screen === 'game') poki.gameplayStop();
    } else if (screen === 'game' && els['modal-backdrop'].classList.contains('hidden')) {
      poki.gameplayStart();
    }
  });
  window.addEventListener('beforeunload', persistInProgress);
  if (window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    if (media.addEventListener) media.addEventListener('change', () => {
      applyTheme(); if (screen === 'home') renderHome(); drawGame();
    });
  }

  // -------------------------------------------------------------------- Init
  applyTheme();
  renderHome();
  pokiReady = Promise.race([
    poki.init(),
    new Promise(resolve => setTimeout(resolve, 5000))
  ]).then(() => {
    poki.gameLoadingFinished();
    poki.movePill(0, 8);
  });

})();
