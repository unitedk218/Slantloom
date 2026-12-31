/*
 * Slantloom core logic, ported faithfully from the native Java game.
 * Pure logic only: no DOM, no network, no Poki SDK. The same file is loaded
 * by the browser game and by the Node test suite.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SlantloomCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FINISH_MATCH = 85;
  const STAR2_MATCH = 92;
  const STAR3_MATCH = 97;
  const GALLERY_COUNT = 60;
  const CHAPTERS = 4;
  const CHAPTER_NAMES = ['First Threads', 'Wider Frames', 'Crossings', 'Master Loom'];
  const MOTIF_NAMES = [
    'Moon', 'Star', 'Heart', 'Leaf', 'Wave', 'Sun', 'Flower', 'Sailboat',
    'Mountains', 'Fish', 'Butterfly', 'Pine', 'Diamond', 'Rainbow', 'Spiral', 'Mushroom'
  ];
  const PALETTE_SET_NAMES = [
    'Meadow', 'Dusk', 'Ocean', 'Berry', 'Desert', 'Forest', 'Citrus', 'Ink & Clay'
  ];
  const PALETTE_SETS = [
    ['#f3ead8', '#d96c47', '#5f8d6b', '#e0a81c', '#2a7f7f'],
    ['#f1e6f0', '#7d4e7a', '#e07856', '#3e5c76', '#c9a227'],
    ['#e8f0ee', '#1f6f8b', '#38a3a5', '#e9c46a', '#264653'],
    ['#f7e8ec', '#b23a5e', '#6d597a', '#e88ca0', '#355070'],
    ['#f6ebd9', '#c1662e', '#8a7b3c', '#a63d40', '#38686a'],
    ['#eaf0e2', '#3e6b48', '#a3b18a', '#bc6c25', '#283618'],
    ['#fff3d6', '#f08a24', '#7fb069', '#e4572e', '#2e86ab'],
    ['#f2eee6', '#33302b', '#b5542d', '#7a7a72', '#31556e']
  ];
  const HIGH_CONTRAST = ['#ffffff', '#000000', '#0033cc', '#cc0000', '#006600', '#7a3b00'];
  const SYMBOL_NAMES = ['cloth (plain)', 'circle', 'triangle', 'square', 'diamond', 'cross', 'bars'];
  const THREAD_NAMES = ['Cloth', 'Thread 1', 'Thread 2', 'Thread 3', 'Thread 4', 'Thread 5'];

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function mod(v, m) { const r = v % m; return r < 0 ? r + m : r; }

  // ------------------------------------------------------------------ Board
  const cellCache = new Map();
  function pegCount(n) { return 4 * n; }
  function pegX(n, peg) {
    const side = Math.floor(peg / n), idx = peg % n;
    if (side === 0 || side === 2) return idx + 0.5;
    return side === 1 ? n : 0;
  }
  function pegY(n, peg) {
    const side = Math.floor(peg / n), idx = peg % n;
    if (side === 0) return 0;
    if (side === 2) return n;
    return idx + 0.5;
  }
  function chordCost(n, a, b) {
    if (b === undefined && a && typeof a === 'object') { b = a.b; a = a.a; }
    return Math.hypot(pegX(n, a) - pegX(n, b), pegY(n, a) - pegY(n, b));
  }
  function cellsFor(n, a, b) {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const key = (n * 1000 + lo) * 1000 + hi;
    const hit = cellCache.get(key);
    if (hit) return hit;
    const x0 = pegX(n, a), y0 = pegY(n, a), x1 = pegX(n, b), y1 = pegY(n, b);
    const len = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(2, Math.ceil(len * 48));
    const seen = new Uint8Array(n * n);
    const out = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t;
      const cx = clamp(Math.floor(x), 0, n - 1);
      const cy = clamp(Math.floor(y), 0, n - 1);
      const idx = cy * n + cx;
      if (!seen[idx]) { seen[idx] = 1; out.push(idx); }
    }
    cellCache.set(key, out);
    return out;
  }
  function applyChord(board, n, chord) {
    for (const idx of cellsFor(n, chord.a, chord.b)) board[idx] = chord.color;
  }
  function boardFromChords(n, chords) {
    const board = new Array(n * n).fill(0);
    if (Array.isArray(chords)) {
      for (const c of chords) {
        if (c && c.a >= 0 && c.b >= 0 && c.a < pegCount(n) && c.b < pegCount(n) && c.a !== c.b) {
          applyChord(board, n, c);
        }
      }
    }
    return board;
  }
  function matchCount(board, target) {
    let m = 0;
    const len = Math.min(board.length, target.length);
    for (let i = 0; i < len; i++) if (board[i] === target[i]) m++;
    return m;
  }
  function cellWeight(targetColour) { return targetColour === 0 ? 1 : 3; }
  function matchPercent(board, target) {
    if (!target || target.length === 0) return 100;
    let got = 0, total = 0;
    for (let i = 0; i < target.length; i++) {
      const w = cellWeight(target[i]);
      total += w;
      if (board && i < board.length && board[i] === target[i]) got += w;
    }
    return Math.floor(100 * got / total);
  }
  function gainScore(board, target, n, chord) {
    let gain = 0;
    if (!board || !target || !chord) return 0;
    for (const idx of cellsFor(n, chord.a, chord.b)) {
      if (idx >= board.length || idx >= target.length) continue;
      const before = board[idx] === target[idx];
      const after = chord.color === target[idx];
      const w = cellWeight(target[idx]);
      if (after && !before) gain += w;
      else if (before && !after) gain -= w;
    }
    return gain;
  }
  function starsFor(match) {
    if (match >= STAR3_MATCH) return 3;
    if (match >= STAR2_MATCH) return 2;
    if (match >= FINISH_MATCH) return 1;
    return 0;
  }
  function encodeBoard(board) { return board.map(v => String(clamp(v | 0, 0, 9))).join(''); }
  function decodeBoard(s, n) {
    if (typeof s !== 'string' || s.length !== n * n || /[^0-9]/.test(s)) return null;
    return Array.from(s, ch => ch.charCodeAt(0) - 48);
  }

  // ---------------------------------------------------------------- Palette
  function resolvePalette(setIndex, size, rotate) {
    const set = PALETTE_SETS[mod(setIndex, PALETTE_SETS.length)];
    const sz = clamp(size, 2, set.length);
    const out = [set[0]];
    const threads = set.length - 1;
    for (let i = 1; i < sz; i++) out.push(set[1 + mod(i - 1 + rotate, threads)]);
    return out;
  }
  function freeWeavePalette() {
    return ['#f3ead8', '#d96c47', '#5f8d6b', '#e0a81c', '#2a7f7f', '#7d4e7a'];
  }

  // ----------------------------------------------------------------- Solver
  function bestChord(board, target, n, paletteSize, remainingThread) {
    if (!(remainingThread >= 0)) return null;
    let best = null, bestScore = 0;
    const pegs = pegCount(n);
    for (let a = 0; a < pegs; a++) {
      for (let b = a + 1; b < pegs; b++) {
        const cost = chordCost(n, a, b);
        if (cost > remainingThread) continue;
        for (let color = 0; color < paletteSize; color++) {
          const chord = { a, b, color };
          const gain = gainScore(board, target, n, chord);
          if (gain <= 0) continue;
          const score = gain - 0.9 * cost;
          if (best === null || score > bestScore + 1e-9) {
            best = { chord, gainScore: gain, cost };
            bestScore = score;
          }
        }
      }
    }
    return best;
  }
  function construct(n, motif, paletteSize, maxChords) {
    const board = new Array(n * n).fill(0);
    const solution = [];
    let cost = 0;
    for (let i = 0; i < maxChords; i++) {
      const s = bestChord(board, motif, n, paletteSize, Number.MAX_VALUE);
      if (!s) break;
      if (s.gainScore < 2 && solution.length >= 8) break;
      applyChord(board, n, s.chord);
      solution.push(s.chord);
      cost += s.cost;
    }
    return { target: board, solution, solutionCost: cost, motifMatch: matchPercent(board, motif) };
  }
  function simulateGreedy(n, target, paletteSize, budget) {
    const board = new Array(n * n).fill(0);
    let spent = 0, used = 0;
    while (true) {
      const s = bestChord(board, target, n, paletteSize, budget - spent);
      if (!s) break;
      applyChord(board, n, s.chord);
      spent += s.cost;
      used++;
      if (used > 200) break;
    }
    return { match: matchPercent(board, target), spent, chordsUsed: used };
  }

  // ------------------------------------------------------------- Java Random
  // Exact java.util.Random algorithm (48-bit LCG), using BigInt for the seed.
  class JavaRandom {
    constructor(seed) {
      const mask = (1n << 48n) - 1n;
      this.mask = mask;
      this.seed = (BigInt(seed) ^ 0x5DEECE66Dn) & mask;
    }
    next(bits) {
      this.seed = (this.seed * 0x5DEECE66Dn + 0xBn) & this.mask;
      return Number(this.seed >> BigInt(48 - bits));
    }
    nextInt(bound) {
      if (bound === undefined) return this.next(32) | 0;
      if (bound <= 0) throw new RangeError('bound must be positive');
      if ((bound & -bound) === bound) {
        return Math.floor(bound * this.next(31) / 2147483648);
      }
      let bits, val;
      do {
        bits = this.next(31);
        val = bits % bound;
        // Java checks bits - val + (bound - 1) < 0 in signed 32-bit overflow.
      } while (((bits - val + (bound - 1)) | 0) < 0);
      return val;
    }
  }

  // ------------------------------------------------------------------ Dates
  function epochDay(y, m, d) {
    const yy = m <= 2 ? y - 1 : y;
    const era = Math.floor((yy >= 0 ? yy : yy - 399) / 400);
    const yoe = yy - era * 400;
    const mp = mod(m + 9, 12);
    const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
    const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }
  function ymd(epoch) {
    const z = epoch + 719468;
    const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
    const doe = z - era * 146097;
    const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    const y = yoe + era * 400;
    const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    const mp = Math.floor((5 * doy + 2) / 153);
    const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
    const m = mp < 10 ? mp + 3 : mp - 9;
    return [m <= 2 ? y + 1 : y, m, d];
  }
  function dateKey(y, m, d) { return y * 10000 + m * 100 + d; }
  function dateKeyOfEpoch(epoch) { const p = ymd(epoch); return dateKey(p[0], p[1], p[2]); }
  function epochOfDateKey(key) {
    return epochDay(Math.floor(key / 10000), Math.floor(key / 100) % 100, key % 100);
  }
  function isValidDateKey(key) {
    if (!Number.isInteger(key)) return false;
    const y = Math.floor(key / 10000), m = Math.floor(key / 100) % 100, d = key % 100;
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const back = ymd(epochDay(y, m, d));
    return back[0] === y && back[1] === m && back[2] === d;
  }
  function weekdayMon0(epoch) { return mod(epoch + 3, 7); }
  function mondayOfWeek(epoch) { return epoch - weekdayMon0(epoch); }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  function prettyDate(key) {
    const y = Math.floor(key / 10000), m = Math.floor(key / 100) % 100, d = key % 100;
    return d + ' ' + (m >= 1 && m <= 12 ? MONTHS[m - 1] : '?') + ' ' + y;
  }
  function dayName(epoch) { return DAYS[weekdayMon0(epoch)]; }
  function todayInfo(now) {
    const d = now instanceof Date ? now : new Date();
    const key = dateKey(d.getFullYear(), d.getMonth() + 1, d.getDate());
    return { dateKey: key, epochDay: epochOfDateKey(key) };
  }

  // ----------------------------------------------------------------- Levels
  const galleryCache = new Array(GALLERY_COUNT).fill(null);
  const dailyCache = new Map();
  function chapterOf(index) { return clamp(Math.floor(index / 15), 0, CHAPTERS - 1); }

  function galleryLevel(index) {
    const i = clamp(index | 0, 0, GALLERY_COUNT - 1);
    if (galleryCache[i]) return galleryCache[i];
    const chapter = chapterOf(i);
    const n = 7 + chapter;
    const paletteSize = i < 5 ? 3 : (chapter === 3 ? 5 : 4);
    const motif = (i * 5 + chapter * 3 + 1) % MOTIF_NAMES.length;
    const paletteSet = (i * 3 + chapter) % PALETTE_SETS.length;
    const transform = i % 8;
    const rotate = i % 4;
    const weaveChords = 9 + chapter * 2 + (i % 3);
    const budgetFactor = 1.58 - chapter * 0.07;
    const def = buildLevel(i, 0, (i + 1) + ' · ' + MOTIF_NAMES[motif],
      CHAPTER_NAMES[chapter] + ' · ' + PALETTE_SET_NAMES[paletteSet],
      motif, n, paletteSize, paletteSet, transform, rotate, weaveChords, budgetFactor);
    galleryCache[i] = def;
    return def;
  }

  function dailyLevel(key) {
    if (dailyCache.has(key)) return dailyCache.get(key);
    const r = new JavaRandom(BigInt(key) * 2654435761n + 97n);
    const motif = r.nextInt(MOTIF_NAMES.length);
    const paletteSet = r.nextInt(PALETTE_SETS.length);
    const transform = r.nextInt(8);
    const rotate = r.nextInt(4);
    const paletteSize = 4 + r.nextInt(2);
    const weaveChords = 12 + r.nextInt(4);
    const def = buildLevel(-1, key, 'Daily · ' + MOTIF_NAMES[motif],
      prettyDate(key) + ' · ' + PALETTE_SET_NAMES[paletteSet],
      motif, 9, paletteSize, paletteSet, transform, rotate, weaveChords, 1.48);
    if (dailyCache.size >= 21) dailyCache.clear();
    dailyCache.set(key, def);
    return def;
  }

  function buildLevel(galleryIndex, key, title, subtitle, motif, n, paletteSize,
                      paletteSet, transform, rotate, weaveChords, budgetFactor) {
    const motifBoardValue = motifBoard(motif, n, transform, paletteSize);
    const c = construct(n, motifBoardValue, paletteSize, weaveChords);
    return {
      galleryIndex, dateKey: key, title, subtitle,
      motifName: MOTIF_NAMES[motif], motif, n,
      palette: resolvePalette(paletteSet, paletteSize, rotate),
      paletteSet, paletteSize,
      target: c.target,
      budget: Math.ceil(c.solutionCost * budgetFactor + 8),
      solution: c.solution,
      solutionCost: c.solutionCost
    };
  }

  function motifBoard(motif, n, transform, paletteSize) {
    paletteSize = Math.max(2, paletteSize);
    const out = new Array(n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const u = (x + 0.5) / n, v = (y + 0.5) / n;
        const p = transformPoint(u, v, transform);
        let value = motifAt(motif, p[0], p[1]);
        if (value >= paletteSize) value = 1 + (value - 1) % (paletteSize - 1);
        out[y * n + x] = value;
      }
    }
    return out;
  }
  function transformPoint(u, v, t) {
    switch (t & 7) {
      case 1: return [1 - u, v];
      case 2: return [u, 1 - v];
      case 3: return [1 - u, 1 - v];
      case 4: return [v, u];
      case 5: return [1 - v, u];
      case 6: return [v, 1 - u];
      case 7: return [1 - v, 1 - u];
      default: return [u, v];
    }
  }
  function circle(u, v, cx, cy, r) {
    const dx = u - cx, dy = v - cy;
    return dx * dx + dy * dy <= r * r;
  }
  function ellipse(u, v, cx, cy, rx, ry) {
    const dx = (u - cx) / rx, dy = (v - cy) / ry;
    return dx * dx + dy * dy <= 1;
  }
  function tri(u, v, x1, y1, x2, y2, x3, y3) {
    const d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
    if (Math.abs(d) < 1e-9) return false;
    const a = ((y2 - y3) * (u - x3) + (x3 - x2) * (v - y3)) / d;
    const b = ((y3 - y1) * (u - x3) + (x1 - x3) * (v - y3)) / d;
    const c = 1 - a - b;
    return a >= 0 && b >= 0 && c >= 0;
  }
  function star(u, v, cx, cy, outer, inner) {
    const dx = u - cx, dy = v - cy;
    const rad = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx) + Math.PI / 2;
    const sector = mod(ang, 2 * Math.PI / 5);
    const t = Math.abs(sector - Math.PI / 5) / (Math.PI / 5);
    return rad <= outer + (inner - outer) * t;
  }
  function motifAt(motif, u, v) {
    switch (mod(motif, MOTIF_NAMES.length)) {
      case 0:
        if (circle(u, v, 0.42, 0.5, 0.34) && !circle(u, v, 0.60, 0.42, 0.30)) return 1;
        if (circle(u, v, 0.78, 0.24, 0.07) || circle(u, v, 0.70, 0.72, 0.055)) return 2;
        return 0;
      case 1:
        return star(u, v, 0.5, 0.5, 0.42, 0.19) ? 1 : (circle(u, v, 0.5, 0.5, 0.10) ? 2 : 0);
      case 2:
        if (circle(u, v, 0.34, 0.36, 0.19) || circle(u, v, 0.66, 0.36, 0.19) ||
            tri(u, v, 0.17, 0.42, 0.83, 0.42, 0.5, 0.88)) return v < 0.34 ? 2 : 1;
        return 0;
      case 3: {
        const lu = (u - 0.5) * 0.707 + (v - 0.5) * 0.707;
        const lv = -(u - 0.5) * 0.707 + (v - 0.5) * 0.707;
        if (ellipse(lu + 0.5, lv + 0.5, 0.5, 0.5, 0.42, 0.20)) return Math.abs(lv) < 0.035 ? 2 : 1;
        if (Math.abs(u - v) < 0.03 && u < 0.3 && v > 0.7) return 3;
        return 0;
      }
      case 4: {
        if (circle(u, v, 0.80, 0.18, 0.11)) return 4;
        const w = v + 0.10 * Math.sin(u * Math.PI * 3);
        if (w > 0.78) return 3;
        if (w > 0.58) return 1;
        if (w > 0.40) return 2;
        return 0;
      }
      case 5: {
        const ang = Math.atan2(v - 0.5, u - 0.5);
        const rad = Math.hypot(u - 0.5, v - 0.5);
        if (rad <= 0.24) return 1;
        if (rad <= 0.44 && Math.sin(ang * 8) > 0.55) return 2;
        return 0;
      }
      case 6: {
        for (let k = 0; k < 6; k++) {
          const a = k * Math.PI / 3;
          if (circle(u, v, 0.5 + 0.24 * Math.cos(a), 0.38 + 0.24 * Math.sin(a), 0.16)) return 1;
        }
        if (circle(u, v, 0.5, 0.38, 0.13)) return 2;
        if (Math.abs(u - 0.5) < 0.035 && v > 0.55) return 3;
        if (ellipse(u, v, 0.63, 0.74, 0.14, 0.07)) return 3;
        return 0;
      }
      case 7:
        if (tri(u, v, 0.52, 0.14, 0.52, 0.58, 0.82, 0.58)) return 1;
        if (tri(u, v, 0.47, 0.24, 0.47, 0.58, 0.22, 0.58)) return 2;
        if (v > 0.62 && v < 0.78 && u > 0.18 + (v - 0.62) * 0.8 && u < 0.84 - (v - 0.62) * 0.8) return 3;
        if (v > 0.86) return 4;
        return 0;
      case 8:
        if (tri(u, v, 0.02, 0.86, 0.38, 0.30, 0.72, 0.86)) {
          return tri(u, v, 0.30, 0.44, 0.38, 0.30, 0.46, 0.44) ? 2 : 1;
        }
        if (tri(u, v, 0.42, 0.86, 0.70, 0.44, 0.98, 0.86)) return 3;
        if (circle(u, v, 0.84, 0.18, 0.09)) return 4;
        return 0;
      case 9:
        if (ellipse(u, v, 0.44, 0.5, 0.34, 0.21)) {
          if (circle(u, v, 0.28, 0.45, 0.045)) return 0;
          return u > 0.52 ? 2 : 1;
        }
        if (tri(u, v, 0.74, 0.5, 0.96, 0.30, 0.96, 0.70)) return 3;
        if (circle(u, v, 0.16, 0.22, 0.05) || circle(u, v, 0.26, 0.14, 0.04)) return 4;
        return 0;
      case 10: {
        const du = Math.abs(u - 0.5);
        if (ellipse(du, v, 0.24, 0.34, 0.22, 0.18)) return 1;
        if (ellipse(du, v, 0.22, 0.66, 0.19, 0.16)) return 2;
        if (du < 0.045 && v > 0.22 && v < 0.82) return 3;
        return 0;
      }
      case 11:
        if (tri(u, v, 0.5, 0.08, 0.26, 0.44, 0.74, 0.44)) return 1;
        if (tri(u, v, 0.5, 0.30, 0.18, 0.68, 0.82, 0.68)) return 2;
        if (Math.abs(u - 0.5) < 0.06 && v >= 0.68 && v < 0.90) return 3;
        return 0;
      case 12: {
        const d = Math.abs(u - 0.5) + Math.abs(v - 0.5);
        if (d < 0.14) return 2;
        if (d < 0.30) return 1;
        if (d < 0.44) return 3;
        return 0;
      }
      case 13: {
        const rr = Math.hypot(u - 0.5, v - 0.86);
        if (v <= 0.86) {
          if (rr < 0.30 && rr >= 0.20) return 3;
          if (rr < 0.44 && rr >= 0.30) return 2;
          if (rr < 0.58 && rr >= 0.44) return 1;
        }
        if (ellipse(u, v, 0.16, 0.86, 0.16, 0.08) || ellipse(u, v, 0.84, 0.86, 0.16, 0.08)) return 4;
        return 0;
      }
      case 14: {
        const sr = Math.hypot(u - 0.5, v - 0.5);
        const sa = Math.atan2(v - 0.5, u - 0.5);
        if (sr > 0.46) return 0;
        let band = (sr * 3.2 + sa / (2 * Math.PI)) % 1;
        if (band < 0) band += 1;
        return band < 0.5 ? 1 : 2;
      }
      default:
        if (ellipse(u, v, 0.5, 0.42, 0.38, 0.28) && v < 0.52) {
          if (circle(u, v, 0.36, 0.34, 0.07) || circle(u, v, 0.62, 0.28, 0.06) ||
              circle(u, v, 0.55, 0.44, 0.05)) return 2;
          return 1;
        }
        if (Math.abs(u - 0.5) < 0.13 && v >= 0.52 && v < 0.86) return 3;
        if (v >= 0.88) return 4;
        return 0;
    }
  }

  // -------------------------------------------------------------- GameState
  function encodeChord(c) { return c.a + '-' + c.b + '-' + c.color; }
  function decodeChord(token) {
    if (typeof token !== 'string') return null;
    const p = token.split('-');
    if (p.length !== 3) return null;
    const a = Number(p[0]), b = Number(p[1]), color = Number(p[2]);
    if (![a, b, color].every(Number.isInteger) || a < 0 || b < 0 || color < 0 || a === b) return null;
    return { a, b, color };
  }
  function encodeChords(list) { return (list || []).map(encodeChord).join(','); }
  function decodeChords(s, n, paletteSize) {
    const out = [];
    if (typeof s !== 'string' || !s) return out;
    for (const token of s.split(',')) {
      const c = decodeChord(token);
      if (!c || c.a >= pegCount(n) || c.b >= pegCount(n) || c.color >= paletteSize) continue;
      out.push(c);
      if (out.length >= 5000) break;
    }
    return out;
  }

  class GameState {
    constructor(n, target, paletteSize, budget) {
      this.n = n;
      this.target = target || null;
      this.paletteSize = paletteSize;
      this.budget = budget;
      this.extraBudget = 0;
      this.hintsUsed = 0;
      this.chords = [];
      this.redoStack = [];
    }
    board() { return boardFromChords(this.n, this.chords); }
    spent() { return this.chords.reduce((s, c) => s + chordCost(this.n, c), 0); }
    remaining() {
      return Number.isFinite(this.budget) ? this.budget + this.extraBudget - this.spent() : Infinity;
    }
    canAfford(c) { return chordCost(this.n, c) <= this.remaining() + 1e-9; }
    lay(c) {
      if (!c || c.a === c.b) return false;
      if (c.a < 0 || c.b < 0 || c.a >= pegCount(this.n) || c.b >= pegCount(this.n)) return false;
      if (c.color < 0 || c.color >= this.paletteSize) return false;
      if (!this.canAfford(c)) return false;
      this.chords.push({ a: c.a, b: c.b, color: c.color });
      this.redoStack.length = 0;
      return true;
    }
    undo() {
      if (!this.chords.length) return false;
      this.redoStack.push(this.chords.pop());
      return true;
    }
    redo() {
      if (!this.redoStack.length) return false;
      const c = this.redoStack[this.redoStack.length - 1];
      if (!this.canAfford(c)) return false;
      this.redoStack.pop();
      this.chords.push(c);
      return true;
    }
    canUndo() { return this.chords.length > 0; }
    canRedo() { return this.redoStack.length > 0; }
    clear() { this.chords.length = 0; this.redoStack.length = 0; }
    matchPercent() { return this.target ? matchPercent(this.board(), this.target) : -1; }
    isFinished() { return !!this.target && this.matchPercent() >= FINISH_MATCH; }
    cheapestChord() { return Math.hypot(0.5, 0.5); }
    outOfThread() { return Number.isFinite(this.budget) && this.remaining() < this.cheapestChord(); }
    encodeChords() { return encodeChords(this.chords); }
    restore(encoded, extraBudget, hintsUsed) {
      this.chords = decodeChords(encoded, this.n, this.paletteSize);
      this.redoStack = [];
      this.extraBudget = extraBudget > 0 && Number.isFinite(extraBudget) ? extraBudget : 0;
      this.hintsUsed = clamp(hintsUsed | 0, 0, 100);
    }
  }

  // ---------------------------------------------------------------- Streaks
  function currentStreak(completed, todayEpoch) {
    const set = completed instanceof Set ? completed : new Set(completed || []);
    if (!set.size) return 0;
    let cursor;
    if (set.has(todayEpoch)) cursor = todayEpoch;
    else if (set.has(todayEpoch - 1)) cursor = todayEpoch - 1;
    else if (set.has(todayEpoch - 2)) cursor = todayEpoch - 2;
    else return 0;
    let streak = 0, day = cursor, restUsed = 0;
    while (true) {
      if (set.has(day)) { streak++; restUsed = 0; day--; }
      else if (restUsed === 0 && set.has(day - 1)) { restUsed = 1; day--; }
      else break;
      if (streak > 3650) break;
    }
    return streak;
  }
  function longestStreak(completed) {
    const set = completed instanceof Set ? completed : new Set(completed || []);
    let best = 0;
    for (const day of set) {
      if (set.has(day + 1)) continue;
      best = Math.max(best, currentStreak(set, day));
    }
    return best;
  }
  function quiltWeek(todayEpoch) {
    const monday = mondayOfWeek(todayEpoch);
    return Array.from({ length: 7 }, (_, i) => monday + i);
  }

  // ------------------------------------------------------------------- Save
  function defaultSave() {
    return {
      version: 1,
      settings: {
        sound: true, haptics: true, reduceMotion: false,
        patternSymbols: false, highContrast: false, themeMode: 0,
        tutorialSeen: false
      },
      galleryBest: new Array(GALLERY_COUNT).fill(0),
      galleryStars: new Array(GALLERY_COUNT).fill(0),
      dailyResults: {},
      dailyBoards: {},
      stats: { totalChordsLaid: 0, totalFinished: 0, bestMatch: 0 },
      inProgress: null,
      free: { size: 9, chords: '' }
    };
  }
  function safeInt(v, lo, hi, fallback) {
    return Number.isFinite(v) ? clamp(Math.round(v), lo, hi) : fallback;
  }
  function sanitizeSave(raw) {
    const save = defaultSave();
    if (!raw || typeof raw !== 'object') return save;
    const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    for (const k of ['sound', 'haptics', 'reduceMotion', 'patternSymbols', 'highContrast', 'tutorialSeen']) {
      if (typeof s[k] === 'boolean') save.settings[k] = s[k];
    }
    save.settings.themeMode = safeInt(s.themeMode, 0, 2, 0);
    if (Array.isArray(raw.galleryBest)) {
      for (let i = 0; i < GALLERY_COUNT; i++) save.galleryBest[i] = safeInt(raw.galleryBest[i], 0, 100, 0);
    }
    if (Array.isArray(raw.galleryStars)) {
      for (let i = 0; i < GALLERY_COUNT; i++) save.galleryStars[i] = safeInt(raw.galleryStars[i], 0, 3, 0);
    }
    if (raw.dailyResults && typeof raw.dailyResults === 'object') {
      for (const [k, v] of Object.entries(raw.dailyResults)) {
        const key = Number(k);
        if (!isValidDateKey(key) || !Array.isArray(v)) continue;
        const match = safeInt(v[0], 0, 100, 0);
        save.dailyResults[key] = [match, starsFor(match)];
      }
    }
    if (raw.dailyBoards && typeof raw.dailyBoards === 'object') {
      for (const [k, v] of Object.entries(raw.dailyBoards)) {
        const key = Number(k);
        if (isValidDateKey(key) && decodeBoard(v, 9)) save.dailyBoards[key] = v;
      }
    }
    const st = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
    save.stats.totalChordsLaid = safeInt(st.totalChordsLaid, 0, 100000000, 0);
    save.stats.totalFinished = safeInt(st.totalFinished, 0, 1000000, 0);
    save.stats.bestMatch = safeInt(st.bestMatch, 0, 100, 0);
    if (raw.free && typeof raw.free === 'object') {
      save.free.size = [7, 9, 11].includes(raw.free.size) ? raw.free.size : 9;
      save.free.chords = typeof raw.free.chords === 'string'
        ? encodeChords(decodeChords(raw.free.chords, save.free.size, 6)) : '';
    }
    if (raw.inProgress && typeof raw.inProgress === 'object') {
      const p = raw.inProgress;
      if (p.mode === 'gallery' || p.mode === 'daily') {
        save.inProgress = {
          mode: p.mode,
          level: safeInt(p.level, 0, GALLERY_COUNT - 1, 0),
          dateKey: isValidDateKey(p.dateKey) ? p.dateKey : 0,
          chords: typeof p.chords === 'string' ? p.chords.slice(0, 100000) : '',
          extraBudget: Number.isFinite(p.extraBudget) ? clamp(p.extraBudget, 0, 10000) : 0,
          hintsUsed: safeInt(p.hintsUsed, 0, 100, 0),
          hint: typeof p.hint === 'string' ? p.hint.slice(0, 40) : ''
        };
        if (save.inProgress.mode === 'daily' && !save.inProgress.dateKey) save.inProgress = null;
      }
    }
    return save;
  }
  function completedDailyEpochDays(save) {
    const out = new Set();
    for (const [k, v] of Object.entries(save.dailyResults || {})) {
      const key = Number(k);
      if (v[0] >= FINISH_MATCH && isValidDateKey(key)) out.add(epochOfDateKey(key));
    }
    return out;
  }
  function totalStars(save) {
    let s = (save.galleryStars || []).reduce((a, b) => a + b, 0);
    for (const r of Object.values(save.dailyResults || {})) s += r[1] || 0;
    return s;
  }
  function galleryFinishedCount(save) {
    return (save.galleryBest || []).filter(v => v >= FINISH_MATCH).length;
  }
  function recordGallery(save, index, match) {
    if (index < 0 || index >= GALLERY_COUNT) return;
    match = clamp(match, 0, 100);
    save.galleryBest[index] = Math.max(save.galleryBest[index], match);
    save.galleryStars[index] = Math.max(save.galleryStars[index], starsFor(match));
    save.stats.bestMatch = Math.max(save.stats.bestMatch, match);
  }
  function recordDaily(save, key, match, boardDigits) {
    if (!isValidDateKey(key)) return;
    match = clamp(match, 0, 100);
    const prev = save.dailyResults[key];
    if (!prev || match >= prev[0]) {
      save.dailyResults[key] = [match, starsFor(match)];
      if (boardDigits) save.dailyBoards[key] = boardDigits;
    }
    save.stats.bestMatch = Math.max(save.stats.bestMatch, match);
  }
  function extraSpoolAmount(budget) { return Math.max(18, Math.ceil(budget * 0.30)); }
  function hintNeedsRewardedAd(hintsUsed) { return hintsUsed >= 1; }

  return {
    FINISH_MATCH, STAR2_MATCH, STAR3_MATCH, GALLERY_COUNT, CHAPTERS,
    CHAPTER_NAMES, MOTIF_NAMES, PALETTE_SET_NAMES, PALETTE_SETS,
    HIGH_CONTRAST, SYMBOL_NAMES, THREAD_NAMES,
    clamp, mod, pegCount, pegX, pegY, chordCost, cellsFor, applyChord,
    boardFromChords, matchCount, cellWeight, matchPercent, gainScore,
    starsFor, encodeBoard, decodeBoard, resolvePalette, freeWeavePalette,
    bestChord, construct, simulateGreedy, JavaRandom,
    epochDay, ymd, dateKey, dateKeyOfEpoch, epochOfDateKey, isValidDateKey,
    weekdayMon0, mondayOfWeek, prettyDate, dayName, todayInfo,
    chapterOf, galleryLevel, dailyLevel, motifBoard,
    encodeChord, decodeChord, encodeChords, decodeChords, GameState,
    currentStreak, longestStreak, quiltWeek,
    defaultSave, sanitizeSave, completedDailyEpochDays, totalStars,
    galleryFinishedCount, recordGallery, recordDaily,
    extraSpoolAmount, hintNeedsRewardedAd
  };
});
