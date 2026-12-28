/* Six String Notebook — chord theory helpers and chord diagram rendering. */

const NOTES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const STANDARD_TUNING = [4, 9, 2, 7, 11, 4]; // E A D G B E, low to high

// Root, accidental, quality suffix, optional slash bass. The suffix only allows
// characters that appear in chord names, so words like "Bridge" are not chords.
const CHORD_RE = /^([A-G])([#b]?)((?:maj|min|dim|aug|sus|add|alt|no|m|M|o|ø|°|\+|\d|#|b|\(|\)|,)*)(?:\/([A-G])([#b]?))?$/;

function noteIndex(letter, acc) {
  let i = NOTES_SHARP.indexOf(letter);
  if (acc === '#') i++;
  else if (acc === 'b') i--;
  return (i + 12) % 12;
}

function noteName(i, flats) {
  return (flats ? NOTES_FLAT : NOTES_SHARP)[((i % 12) + 12) % 12];
}

function parseChord(s) {
  const m = CHORD_RE.exec(s);
  if (!m) return null;
  return {
    root: noteIndex(m[1], m[2]),
    suffix: m[3],
    bass: m[4] ? noteIndex(m[4], m[5]) : null,
  };
}

function isChord(s) {
  return CHORD_RE.test(s);
}

function canonicalChord(name) {
  const c = parseChord(name);
  if (!c) return name;
  return noteName(c.root) + c.suffix + (c.bass != null ? '/' + noteName(c.bass) : '');
}

function transposeChord(s, n, flats) {
  const c = parseChord(s);
  if (!c) return s;
  return noteName(c.root + n, flats) + c.suffix + (c.bass != null ? '/' + noteName(c.bass + n, flats) : '');
}

function transposeText(text, n, flats) {
  return (text || '')
    .split(/(\s+|\|)/)
    .map((t) => (isChord(t) ? transposeChord(t, n, flats) : t))
    .join('');
}

const FLAT_MAJOR_KEYS = new Set([5, 10, 3, 8, 1, 6]); // F Bb Eb Ab Db Gb
const FLAT_MINOR_KEYS = new Set([2, 7, 0, 5, 10, 3]); // Dm Gm Cm Fm Bbm Ebm

/** Returns true/false for a parseable key, null otherwise. */
function keyPrefersFlats(key) {
  const first = (key || '').trim().split(/\s+/)[0];
  const c = parseChord(first);
  if (!c) return null;
  const minor = /^m(?!aj)/.test(c.suffix) || /minor/i.test(key);
  return (minor ? FLAT_MINOR_KEYS : FLAT_MAJOR_KEYS).has(c.root);
}

/** "G | D | Em C\nC | D" -> [[["G"],["D"],["Em","C"]],[["C"],["D"]]] */
function parseProgression(text) {
  return (text || '')
    .split('\n')
    .map((line) =>
      line
        .split('|')
        .map((b) => b.trim())
        .filter(Boolean)
        .map((b) => b.split(/\s+/))
    )
    .filter((row) => row.length);
}

function chordsIn(text) {
  const out = [];
  for (const t of (text || '').split(/[\s|]+/)) {
    if (t && isChord(t) && !out.includes(t)) out.push(t);
  }
  return out;
}

// Built-in shapes, low E string first. -1 = muted, 0 = open. Keys use sharps.
const SHAPES = {
  C: [-1, 3, 2, 0, 1, 0], C7: [-1, 3, 2, 3, 1, 0], Cmaj7: [-1, 3, 2, 0, 0, 0],
  Cadd9: [-1, 3, 2, 0, 3, 0], Csus2: [-1, 3, 0, 0, 1, 3], Csus4: [-1, 3, 3, 0, 1, 1],
  'C/G': [3, 3, 2, 0, 1, 0], 'C/B': [-1, 2, 2, 0, 1, 0], Cm: [-1, 3, 5, 5, 4, 3],
  'C#': [-1, 4, 6, 6, 6, 4], 'C#m': [-1, 4, 6, 6, 5, 4], 'C#m7': [-1, 4, 2, 4, 0, 0],
  D: [-1, -1, 0, 2, 3, 2], Dm: [-1, -1, 0, 2, 3, 1], D7: [-1, -1, 0, 2, 1, 2],
  Dm7: [-1, -1, 0, 2, 1, 1], Dmaj7: [-1, -1, 0, 2, 2, 2], Dsus2: [-1, -1, 0, 2, 3, 0],
  Dsus4: [-1, -1, 0, 2, 3, 3], 'D/F#': [2, 0, 0, 2, 3, 2], 'D/A': [-1, 0, 0, 2, 3, 2],
  'D#': [-1, -1, 1, 3, 4, 3],
  D5: [-1, -1, 0, 2, 3, -1],
  E: [0, 2, 2, 1, 0, 0], Em: [0, 2, 2, 0, 0, 0], E7: [0, 2, 0, 1, 0, 0],
  Em7: [0, 2, 0, 0, 0, 0], Emaj7: [0, 2, 1, 1, 0, 0], Esus4: [0, 2, 2, 2, 0, 0],
  F: [1, 3, 3, 2, 1, 1], Fm: [1, 3, 3, 1, 1, 1], F7: [1, 3, 1, 2, 1, 1],
  Fmaj7: [-1, -1, 3, 2, 1, 0], 'F#': [2, 4, 4, 3, 2, 2], 'F#m': [2, 4, 4, 2, 2, 2],
  'F#7': [2, 4, 2, 3, 2, 2], 'F#m7': [2, 4, 2, 2, 2, 2],
  G: [3, 2, 0, 0, 0, 3], G7: [3, 2, 0, 0, 0, 1], Gmaj7: [3, 2, 0, 0, 0, 2],
  G6: [3, 2, 0, 0, 0, 0], Gsus4: [3, 3, 0, 0, 1, 3], 'G/B': [-1, 2, 0, 0, 0, 3],
  Gm: [3, 5, 5, 3, 3, 3], 'G#': [4, 6, 6, 5, 4, 4], 'G#m': [4, 6, 6, 4, 4, 4],
  A: [-1, 0, 2, 2, 2, 0], Am: [-1, 0, 2, 2, 1, 0], A7: [-1, 0, 2, 0, 2, 0],
  Am7: [-1, 0, 2, 0, 1, 0], Amaj7: [-1, 0, 2, 1, 2, 0], Asus2: [-1, 0, 2, 2, 0, 0],
  Asus4: [-1, 0, 2, 2, 3, 0], 'A/C#': [-1, 4, 2, 2, 2, 0],
  'A#': [-1, 1, 3, 3, 3, 1], 'A#m': [-1, 1, 3, 3, 2, 1],
  B: [-1, 2, 4, 4, 4, 2], Bm: [-1, 2, 4, 4, 3, 2], B7: [-1, 2, 1, 2, 0, 2],
  Bm7: [-1, 2, 0, 2, 0, 2],
};

// Movable barre shapes relative to the root fret (null = muted).
const E_SHAPES = {
  '': [0, 2, 2, 1, 0, 0], m: [0, 2, 2, 0, 0, 0], 7: [0, 2, 0, 1, 0, 0],
  m7: [0, 2, 0, 0, 0, 0], maj7: [0, 2, 1, 1, 0, 0], sus4: [0, 2, 2, 2, 0, 0],
  5: [0, 2, 2, null, null, null], m7b5: [0, null, 0, 0, -1, null],
  6: [0, 2, 2, 1, 2, 0], m6: [0, 2, 2, 0, 2, 0], '7sus4': [0, 2, 0, 2, 0, 0],
};
const A_SHAPES = {
  '': [null, 0, 2, 2, 2, 0], m: [null, 0, 2, 2, 1, 0], 7: [null, 0, 2, 0, 2, 0],
  m7: [null, 0, 2, 0, 1, 0], maj7: [null, 0, 2, 1, 2, 0], sus4: [null, 0, 2, 2, 3, 0],
  sus2: [null, 0, 2, 2, 0, 0], 5: [null, 0, 2, 2, null, null], m7b5: [null, 0, 1, 0, 1, null],
  6: [null, 0, 2, 2, 2, 2], m6: [null, 0, 2, 2, 1, 2], '7sus4': [null, 0, 2, 0, 3, 0], 9: [null, 0, -1, 0, 0, 0],
  add9: [null, 0, 2, 4, 2, 0], dim: [null, 0, 1, 2, 1, null], dim7: [null, 0, 1, 2, 1, 2], aug: [null, 0, 3, 2, 2, 1],
};
const SUFFIX_ALIAS = { min: 'm', M7: 'maj7', sus: 'sus4', min7: 'm7' };

function generateShape(name) {
  const c = parseChord(name);
  if (!c) return null;
  const q = SUFFIX_ALIAS[c.suffix] ?? c.suffix;
  const options = [];
  const rE = (c.root - 4 + 12) % 12 || 12;
  const rA = (c.root - 9 + 12) % 12 || 12;
  // Power chords on E and A use the open strings.
  const open = (r) => (q === '5' && r === 12 ? 0 : r);
  if (E_SHAPES[q]) options.push({ r: open(rE), t: E_SHAPES[q] });
  if (A_SHAPES[q]) options.push({ r: open(rA), t: A_SHAPES[q] });
  if (!options.length) return null;
  options.sort((a, b) => a.r - b.r);
  const { r, t } = options[0];
  return t.map((o) => (o == null ? -1 : o + r));
}

/** Suggested fingering for a chord name, or null when unknown. */
function lookupShape(name) {
  if (!name) return null;
  const can = canonicalChord(name);
  if (SHAPES[can]) return SHAPES[can].slice();
  const c = parseChord(name);
  if (!c) return null;
  if (c.bass != null) {
    const plain = noteName(c.root) + c.suffix;
    if (SHAPES[plain]) return SHAPES[plain].slice();
    return generateShape(plain);
  }
  return generateShape(can);
}

function autoBaseFret(frets) {
  const played = frets.filter((f) => f > 0);
  if (!played.length) return 1;
  return Math.max(...played) <= 5 ? 1 : Math.min(...played);
}

/** Lowest string that sounds the chord's root note. */
function autoRoots(name, frets, tuning = STANDARD_TUNING) {
  const c = parseChord(name || '');
  if (!c) return [];
  for (let i = 0; i < 6; i++) {
    if (frets[i] >= 0 && (tuning[i] + frets[i]) % 12 === c.root) return [i];
  }
  return [];
}

/**
 * Hand-drawn style chord box. frets: 6 numbers, low E first.
 * opts: baseFret, roots (string indexes to ring), unknown, scale.
 */
function chordSVG(frets, opts = {}) {
  const sx = 14, fy = 17, left = 30, top = 22, nF = 5, right = 10, bottom = 6;
  const base = opts.baseFret || autoBaseFret(frets);
  const roots = opts.roots || [];
  const W = left + sx * 5 + right;
  const H = top + fy * nF + bottom;
  const sc = opts.scale || 1;
  let o = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * sc}" height="${H * sc}" class="chord-svg" aria-hidden="true">`;

  if (base === 1) {
    o += `<line class="nut" x1="${left}" y1="${top}" x2="${left + sx * 5}" y2="${top}"/>`;
  }
  // Fret number beside every row; the first row is bold when the box starts up the neck.
  for (let r = 0; r < nF; r++) {
    const cls = r === 0 && base > 1 ? 'fret-num' : 'fret-num minor';
    o += `<text class="${cls}" x="${left - 11}" y="${top + (r + 0.5) * fy + 4}" text-anchor="end">${base + r}</text>`;
  }
  for (let i = 0; i <= nF; i++) {
    o += `<line class="fret" x1="${left}" y1="${top + i * fy}" x2="${left + sx * 5}" y2="${top + i * fy}"/>`;
  }
  for (let i = 0; i < 6; i++) {
    o += `<line class="string" x1="${left + i * sx}" y1="${top}" x2="${left + i * sx}" y2="${top + nF * fy}"/>`;
  }

  // Barre: lowest fret used on 3+ string spans with nothing lower in between.
  let barre = null;
  const played = frets.map((f, i) => ({ f, i })).filter((x) => x.f > 0);
  if (played.length) {
    const minF = Math.min(...played.map((x) => x.f));
    const at = played.filter((x) => x.f === minF);
    if (at.length >= 2) {
      const from = at[0].i, to = at[at.length - 1].i;
      const rel = minF - base + 1;
      const lowest = frets.findIndex((f) => f >= 0); // lowest sounding string must start the barre
      if (to - from >= 2 && from === lowest && frets.slice(from, to + 1).every((f) => f >= minF) && rel >= 1 && rel <= nF) {
        barre = { f: minF, from, to };
        const y = top + (rel - 0.5) * fy;
        o += `<rect class="dot" x="${left + from * sx - 5.5}" y="${y - 5.5}" width="${(to - from) * sx + 11}" height="11" rx="5.5"/>`;
      }
    }
  }

  frets.forEach((f, i) => {
    const x = left + i * sx;
    const isRoot = roots.includes(i);
    if (f < 0) {
      const y = top - 10, d = 3.2;
      o += `<path class="mute" d="M${x - d} ${y - d}L${x + d} ${y + d}M${x + d} ${y - d}L${x - d} ${y + d}"/>`;
    } else if (f === 0) {
      o += `<circle class="open" cx="${x}" cy="${top - 10}" r="3.4"/>`;
      if (isRoot) o += `<circle class="root-ring" cx="${x}" cy="${top - 10}" r="6.2"/>`;
    } else {
      const rel = f - base + 1;
      if (rel < 1 || rel > nF) return;
      const y = top + (rel - 0.5) * fy;
      const onBarre = barre && f === barre.f && i >= barre.from && i <= barre.to;
      if (!onBarre || isRoot) o += `<circle class="dot" cx="${x}" cy="${y}" r="5.5"/>`;
      if (isRoot) o += `<circle class="root-ring" cx="${x}" cy="${y}" r="7.6"/>`;
    }
  });

  if (opts.unknown) {
    o += `<text class="unknown" x="${left + sx * 2.5}" y="${top + fy * 2.5 + 6}" text-anchor="middle">?</text>`;
  }
  return o + '</svg>';
}

// ---------- tuning ----------

/**
 * Reads a free-text tuning into 6 pitch classes (low string first).
 * Understands "Standard", six note names ("DADGAD", "D A D G B E"),
 * "Drop D", "half step down" / "Eb standard", "whole step down",
 * and "low E to Eb". Returns null when it cannot tell.
 */
function parseTuning(text) {
  const t = (text || '').trim();
  if (!t || /^(e\s*)?standard(\s*\(?eadgbe\)?)?$/i.test(t)) return STANDARD_TUNING.slice();
  const named = findTuningByName(t);
  if (named) return named.notes.slice();
  if (/^(?:[A-Ga-g][#b]?[\s,\-]*){6}$/.test(t)) {
    return t.match(/[A-Ga-g][#b]?/g).map((n) => noteIndex(n[0].toUpperCase(), n[1] || ''));
  }
  const shift = (n) => STANDARD_TUNING.map((p) => (p + n + 12) % 12);
  if (/half[\s-]*step\s*down|^e[b♭]\s*(standard)?$|e[b♭]\s*standard/i.test(t)) return shift(-1);
  if (/whole[\s-]*step\s*down|^d\s*standard$/i.test(t)) return shift(-2);
  let m = /drop\s*([A-G])([#b]?)/i.exec(t);
  if (m) {
    const out = STANDARD_TUNING.slice();
    out[0] = noteIndex(m[1].toUpperCase(), m[2]);
    return out;
  }
  m = /low\s*e\s*(?:to|→|->|=)\s*([A-G])([#b]?)/i.exec(t);
  if (m) {
    const out = STANDARD_TUNING.slice();
    out[0] = noteIndex(m[1].toUpperCase(), m[2]);
    return out;
  }
  return null;
}

/** True when every string moved by the same amount (e.g. half step down). */
function isUniformShift(tuning) {
  const d = (tuning[0] - STANDARD_TUNING[0] + 12) % 12;
  return tuning.every((p, i) => (p - STANDARD_TUNING[i] + 12) % 12 === d);
}

function tuningLabel(tuning) {
  return tuning.map((p) => PREFERRED_NAMES[p]).join(' ');
}

// ---------- chord identification ----------

// How guitarists usually spell each pitch class.
const PREFERRED_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

// [suffix, required intervals, optional intervals]. Order = simplest first.
const CHORD_TYPES = [
  ['', [0, 4], [7]],
  ['m', [0, 3], [7]],
  ['5', [0, 7], []],
  ['sus2', [0, 2, 7], []],
  ['sus4', [0, 5, 7], []],
  ['7', [0, 4, 10], [7]],
  ['maj7', [0, 4, 11], [7]],
  ['m7', [0, 3, 10], [7]],
  ['6', [0, 4, 9], [7]],
  ['m6', [0, 3, 9], [7]],
  ['add9', [0, 4, 2], [7]],
  ['madd9', [0, 3, 2], [7]],
  ['dim', [0, 3, 6], []],
  ['aug', [0, 4, 8], []],
  ['7sus4', [0, 5, 10], [7]],
  ['m(maj7)', [0, 3, 11], [7]],
  ['m7b5', [0, 3, 6, 10], []],
  ['dim7', [0, 3, 6, 9], []],
  ['9', [0, 4, 10, 2], [7]],
  ['maj9', [0, 4, 11, 2], [7]],
  ['m9', [0, 3, 10, 2], [7]],
  ['6/9', [0, 4, 9, 2], [7]],
  ['add11', [0, 4, 5], [7]],
  ['maj7sus2', [0, 2, 11], [7]],
  ['7sus2', [0, 2, 10], [7]],
  ['11', [0, 10, 5], [7, 2]],
  ['m11', [0, 3, 10, 5], [7, 2]],
  ['13', [0, 4, 10, 9], [7, 2]],
  ['maj13', [0, 4, 11, 9], [7, 2, 6]],
  ['m13', [0, 3, 10, 9], [7, 2, 5]],
  ['7#9', [0, 4, 10, 3], [7]],
  ['7b9', [0, 4, 10, 1], [7]],
  ['7b5', [0, 4, 6, 10], []],
  ['7#5', [0, 4, 8, 10], []],
  ['7#11', [0, 4, 10, 6], [7, 2]],
  ['maj7#11', [0, 4, 11, 6], [7]],
  ['maj9(#11)', [0, 4, 11, 2, 6], [7]],
];

/** Note name of each string (null when muted). */
function stringNotes(frets, tuning = STANDARD_TUNING) {
  return frets.map((f, i) => (f < 0 ? null : PREFERRED_NAMES[(tuning[i] + f) % 12]));
}

/**
 * Names that fit a fingering, best first. Each: { name, missing } where
 * missing lists optional tones left out (e.g. "no 5th").
 */
function identifyChord(frets, tuning = STANDARD_TUNING) {
  const sounding = frets.map((f, i) => (f < 0 ? null : (tuning[i] + f) % 12)).filter((p) => p != null);
  const pcs = [...new Set(sounding)];
  if (pcs.length < 2) return [];
  const bass = sounding[0];
  const results = [];
  pcs.forEach((root) => {
    const ints = new Set(pcs.map((p) => (p - root + 12) % 12));
    CHORD_TYPES.forEach(([suffix, req, opt], idx) => {
      if (!req.every((i) => ints.has(i))) return;
      if (![...ints].every((i) => req.includes(i) || opt.includes(i))) return;
      const missing = opt.filter((i) => !ints.has(i));
      const name = PREFERRED_NAMES[root] + suffix + (root !== bass ? '/' + PREFERRED_NAMES[bass] : '');
      const score = idx * 0.1 + missing.length + (root !== bass ? 1.5 : 0);
      results.push({ name, score, missing });
    });
  });
  results.sort((a, b) => a.score - b.score);
  const seen = new Set();
  return results.filter((r) => !seen.has(r.name) && seen.add(r.name)).slice(0, 5);
}

// ---------- named tunings ----------
// notes: pitch classes, low string first. aliases are matched loosely.
const TUNINGS = [
  { name: 'Standard', notes: [4, 9, 2, 7, 11, 4], aliases: ['e standard', 'eadgbe'], info: 'The default tuning.' },
  { name: 'Half Step Down', notes: [3, 8, 1, 6, 10, 3], aliases: ['eb standard', 'e flat standard', 'eb', 'ebabdbgbbbeb'], info: 'Every string down a half step. Same shapes, lower and looser.' },
  { name: 'Whole Step Down', notes: [2, 7, 0, 5, 9, 2], aliases: ['d standard', 'dgcfad'], info: 'Every string down a whole step.' },
  { name: 'Drop D', notes: [2, 9, 2, 7, 11, 4], aliases: ['dropd', 'dadgbe'], info: 'Low E down to D. One-finger power chords on the low strings.' },
  { name: 'Drop C#', notes: [1, 8, 1, 6, 10, 3], aliases: ['drop db', 'half step down drop d'], info: 'Drop D, then everything down a half step.' },
  { name: 'Drop C', notes: [0, 7, 0, 5, 9, 2], aliases: ['cgcfad'], info: 'Drop D, then everything down a whole step.' },
  { name: 'Double Drop D', notes: [2, 9, 2, 7, 11, 2], aliases: ['dadgbd'], info: 'Both E strings down to D.' },
  { name: 'DADGAD', notes: [2, 9, 2, 7, 9, 2], aliases: ['d modal', 'dsus4'], info: 'Open Dsus4. Droney, Celtic sound.' },
  { name: 'Open D', notes: [2, 9, 2, 6, 9, 2], aliases: ['dadf#ad'], info: 'Strums a D major chord open.' },
  { name: 'Open G', notes: [2, 7, 2, 7, 11, 2], aliases: ['dgdgbd'], info: 'Strums a G major chord open. Slide and blues favorite.' },
  { name: 'Open E', notes: [4, 11, 4, 8, 11, 4], aliases: ['ebeg#be'], info: 'Strums an E major chord open.' },
  { name: 'Open A', notes: [4, 9, 4, 9, 1, 4], aliases: ['eaeac#e'], info: 'Strums an A major chord open.' },
  { name: 'Open C', notes: [0, 7, 0, 7, 0, 4], aliases: ['cgcgce'], info: 'Strums a C major chord open. Big and ringing.' },
  { name: 'C Standard', notes: [0, 5, 10, 3, 7, 0], aliases: ['cfa#d#gc', 'cfbbebgc'], info: 'Every string down two whole steps.' },
];

const tuningKey = (s) => (s || '').toLowerCase().replace(/♭/g, 'b').replace(/[^a-z0-9#]/g, '');

function findTuningByName(text) {
  const k = tuningKey(text);
  if (!k) return null;
  return TUNINGS.find((t) => tuningKey(t.name) === k || t.aliases.some((a) => tuningKey(a) === k)) || null;
}

function tuningNameFor(notes) {
  const t = TUNINGS.find((x) => x.notes.join() === notes.join());
  return t ? t.name : null;
}

// ---------- progressions ----------
function qualityClass(suffix) {
  if (/^(dim|o|°)/.test(suffix) || /m7b5|ø/.test(suffix)) return 'dim';
  if (/^(m(?!aj)|min)/.test(suffix)) return 'm';
  return '';
}

/** Chord sequence of a progression; repeated neighbors collapse into one. */
function chordSeq(text) {
  const out = [];
  for (const row of parseProgression(text)) {
    for (const bar of row) {
      for (const t of bar) {
        const c = parseChord(t);
        if (!c) continue;
        const q = qualityClass(c.suffix);
        const last = out[out.length - 1];
        if (last && last.root === c.root && last.q === q) continue;
        out.push({ root: c.root, q, suffix: c.suffix });
      }
    }
  }
  return out;
}

const NUMERALS = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII'];

/** "I – V – vi – IV". Uses the key if it parses, else the first chord as home. */
function romanNumerals(text, key) {
  const seq = chordSeq(text);
  if (!seq.length) return '';
  const k = parseChord(((key || '').trim().split(/\s+/)[0]) || '');
  const tonic = k ? k.root : seq[0].root;
  return seq.map((c) => {
    let n = NUMERALS[(c.root - tonic + 12) % 12];
    if (c.q === 'm' || c.q === 'dim') n = n.replace(/[IV]+/, (x) => x.toLowerCase());
    if (c.q === 'dim') n += '°';
    if (/maj7/.test(c.suffix)) n += 'maj7';
    else if (/7/.test(c.suffix) && c.q !== 'dim') n += '7';
    return n;
  }).join(' – ');
}

/**
 * Where a progression shows up inside another chord text, in any key.
 * The text is treated as a loop, so "Em C G D" is found in "G D Em C".
 * Returns { shift } (semitones from the progression) or null.
 */
function findProgression(progText, text) {
  const p = chordSeq(progText);
  let s = chordSeq(text);
  if (p.length < 2 || s.length < p.length) return null;
  if (s.length > 1 && s[0].root === s[s.length - 1].root && s[0].q === s[s.length - 1].q) s = s.slice(0, -1);
  const loop = s.concat(s);
  for (let i = 0; i < s.length; i++) {
    const shift = (loop[i].root - p[0].root + 12) % 12;
    let ok = true;
    for (let j = 0; j < p.length && ok; j++) {
      const a = p[j], b = loop[i + j];
      ok = !!b && (a.root + shift) % 12 === b.root && a.q === b.q;
    }
    if (ok) return { shift, start: loop[i].root };
  }
  return null;
}
