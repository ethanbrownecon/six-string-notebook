#!/usr/bin/env node
/* Builds chart-songs.js from the McGill Billboard chord annotations (CC0, public domain):
 * https://ddmal.music.mcgill.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)
 * Download billboard-2.0-salami_chords.tar.gz there, unpack it, then run:
 *   node tools/build-chart-songs.js path/to/McGill-Billboard
 * The app doesn't need this script; chart-songs.js is already built. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(root, 'chords.js'), 'utf8') +
  '\nthis.lib = { SHAPES, lookupShape, parseChord, noteIndex, noteName, keyPrefersFlats, canonicalChord };', ctx);
const lib = ctx.lib;

const NO_CHORD = 'N.C.';
const TIME_SIGS = ['4/4', '3/4', '2/4', '6/8', '12/8', '5/4', '7/8'];
// Annotated quality -> the guitar chord to show. Anything more exotic is cut to its nearest common chord.
const QUALITY = {
  maj: '', min: 'm', 1: '5', 5: '5', 7: '7', min7: 'm7', maj7: 'maj7', sus4: 'sus4', sus2: 'sus2', aug: 'aug', dim: 'dim', dim7: 'dim7',
  hdim7: 'm7b5', minmaj7: 'm', maj6: '6', min6: 'm6', 9: '9', maj9: 'maj7', min9: 'm7', 11: '7sus4', min11: 'm7', maj11: 'maj7', 13: '7', maj13: 'maj7', min13: 'm7',
};

function quality(text) {
  const [, base, extra = ''] = /^([^(]*)(?:\((.*)\))?$/.exec(text) || [];
  const has = (x) => extra.split(',').includes(x);
  if (!(base in QUALITY)) return null;
  if (base === 'sus4' && has('b7')) return '7sus4';
  if (base === 'maj' && has('9') && !has('b7')) return 'add9';
  if ((base === 'maj' || base === 'aug') && has('b7')) return '7';
  if (base === 'min' && has('b7')) return 'm7';
  if (base === '1' && has('3')) return has('b7') ? '7' : '';
  if (base === '1' && has('b3')) return has('b7') ? 'm7' : 'm';
  return QUALITY[base];
}

const INTERVALS = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11, 9: 2, 11: 5, 13: 9 };

function pitch(name) {
  let p = lib.noteIndex(name[0], '');
  for (const a of name.slice(1)) p += a === '#' ? 1 : -1;
  return ((p % 12) + 12) % 12;
}

/** "Bb:maj7/3" -> "Bbmaj7". The bass note stays only when the app knows that shape (G/B, D/F#…). */
function chordName(token, flats, unknown) {
  const m = /^([A-G][b#]*):([^/]+)(?:\/([b#]*)(\d+))?$/.exec(token);
  if (!m) { if (token !== 'N' && token !== '*' && token !== 'x') unknown.push(token); return NO_CHORD; }
  const p = pitch(m[1]);
  const q = quality(m[2]);
  if (q == null) { unknown.push(token); return NO_CHORD; }
  const name = lib.noteName(p, flats) + q;
  if (m[4] && INTERVALS[m[4]] != null) {
    let bass = p + INTERVALS[m[4]];
    for (const a of m[3]) bass += a === '#' ? 1 : -1;
    const slash = `${name}/${lib.noteName(bass, flats)}`;
    if (lib.SHAPES[lib.canonicalChord(slash)]) return slash;
  }
  return name;
}

/** The app splits a bar evenly between its chords, so [F F G G] becomes "F G" and [F F F G] stays. */
function shortBar(beats) {
  for (let n = 1; n < beats.length; n++) {
    if (beats.length % n) continue;
    const size = beats.length / n;
    if (beats.every((c, i) => c === beats[i - (i % size)])) return beats.filter((_, i) => i % size === 0).join(' ');
  }
  return beats.join(' ');
}

const NAMES = [
  [/pre.?chorus/, 'Pre-Chorus'], [/pre.?verse/, 'Pre-Verse'], [/pre.?intro|intro|fade ?in/, 'Intro'], [/chorus|refrain/, 'Chorus'], [/verse/, 'Verse'],
  [/bridge/, 'Bridge'], [/solo/, 'Solo'], [/interlude|instrumental/, 'Interlude'], [/outro|coda|ending|fade ?out/, 'Outro'],
  [/trans/, 'Transition'], [/theme/, 'Theme'], [/key change/, 'Key change'], [/vocal|voice/, 'Vocal'],
];

function convert(text, unknown) {
  const head = Object.fromEntries([...text.matchAll(/^# (\w+): (.*)$/gm)].reverse().map((m) => [m[1], m[2].trim()]));
  const lines = text.split('\n').filter((l) => /^\d/.test(l)).map((l) => {
    const [at, ...rest] = l.split('\t');
    return { at: +at, body: rest.join('\t') };
  });

  // Major or minor: whichever quality the home chord has more often.
  const home = pitch(head.tonic || 'C');
  let minor = 0;
  for (const m of text.matchAll(/([A-G][b#]*):(maj|min|7|9|5)/g)) if (pitch(m[1]) === home) minor += m[2] === 'min' ? 1 : m[2] === '5' ? 0 : -1;
  const suffix = minor > 0 ? 'm' : '';
  const key = /^[A-G]/.test(head.tonic || '') ? lib.noteName(home, lib.keyPrefersFlats(lib.noteName(home) + suffix)) + suffix : '';
  const flats = !!lib.keyPrefersFlats(key);

  const [num, den] = head.metre.split('/').map(Number);
  const beatsOf = (n, d) => (d === 8 && n % 3 === 0 && n > 3 ? n / 3 : d === 8 ? n / 2 : n);
  const sections = [];
  const letterNames = {};
  const tempos = [];
  let cur = null;
  lines.forEach((line, i) => {
    const bar1 = line.body.indexOf('|');
    const label = bar1 < 0 ? line.body : line.body.slice(0, bar1);
    const parts = label.split(',').map((x) => x.trim()).filter(Boolean);
    const letter = parts.find((x) => /^[A-Z]'*$/.test(x));
    const word = parts.filter((x) => x !== letter).map((x) => (NAMES.find(([re]) => re.test(x.toLowerCase())) || [])[1]).find(Boolean);
    if (letter || word) {
      const id = letter && letter[0];
      if (id && word) letterNames[id] = letterNames[id] || word;
      cur = { name: word || letterNames[id] || 'Section', rows: [] };
      sections.push(cur);
    }
    if (bar1 < 0) return;
    if (!cur) { cur = { name: 'Intro', rows: [] }; sections.push(cur); }

    const bars = [];
    let beats = 0, clean = true;
    const inner = line.body.slice(bar1 + 1, line.body.lastIndexOf('|'));
    for (const raw of inner.split('|')) {
      let t = raw.trim();
      if (!t) continue;
      if (t === '&pause') { clean = false; continue; }
      const odd = /^\((\d+)\/(\d+)\)\s*/.exec(t);
      if (odd) t = t.slice(odd[0].length);
      const chords = [];
      for (const tok of t.split(/\s+/)) {
        if (tok === '&pause') { clean = false; continue; }
        chords.push(tok === '.' ? chords[chords.length - 1] || NO_CHORD : chordName(tok, flats, unknown));
      }
      if (!chords.length) continue;
      bars.push(shortBar(chords));
      beats += odd ? beatsOf(+odd[1], +odd[2]) : beatsOf(num, den);
    }
    const times = +(/\bx(\d+)/.exec(line.body.slice(line.body.lastIndexOf('|'))) || [0, 1])[1];
    const next = lines[i + 1];
    if (clean && next && bars.length > 1) tempos.push((beats * times * 60) / (next.at - line.at));
    if (bars.length) cur.rows.push({ text: bars.join(' | '), times });
  });

  const out = [];
  for (const s of sections) {
    if (!s.rows.some((r) => r.text.split(/[\s|]+/).some((c) => c && c !== NO_CHORD))) continue;
    const one = s.rows.length === 1;
    const prog = s.rows.flatMap((r) => (one ? [r.text] : Array(Math.min(r.times, 8)).fill(r.text))).join('\n');
    const repeat = one ? s.rows[0].times : 1;
    const last = out[out.length - 1];
    if (last && last[0] === s.name && last[1] === prog) last[2] += repeat;
    else out.push([s.name, prog, repeat]);
  }
  tempos.sort((a, b) => a - b);
  const bpm = tempos.length ? Math.round(tempos[tempos.length >> 1]) : null;
  return {
    title: head.title, artist: head.artist, key,
    bpm: bpm >= 40 && bpm <= 240 ? bpm : null,
    timeSig: TIME_SIGS.includes(head.metre) ? head.metre : '',
    sections: out,
  };
}

const dir = process.argv[2];
if (!dir) { console.error('Usage: node tools/build-chart-songs.js path/to/McGill-Billboard'); process.exit(1); }
const songs = new Map();
const unknown = [];
for (const id of fs.readdirSync(dir).sort()) {
  const file = path.join(dir, id, 'salami_chords.txt');
  if (!fs.existsSync(file)) continue;
  const s = convert(fs.readFileSync(file, 'utf8'), unknown);
  const k = `${s.title}\n${s.artist}`.toLowerCase();
  if (!songs.has(k) && s.sections.length) songs.set(k, s); // some songs are in the set twice
}
const list = [...songs.values()].sort((a, b) => a.artist.localeCompare(b.artist, 'en') || a.title.localeCompare(b.title, 'en'));
fs.writeFileSync(path.join(root, 'chart-songs.js'),
  `/* Six String Notebook — chords for ${list.length} US chart songs, 1958 to 1991. Built by tools/build-chart-songs.js; don't edit.\n` +
  ' * Simplified from the McGill Billboard annotations, which are public domain (CC0):\n' +
  ' * https://ddmal.music.mcgill.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)\n' +
  ' * Each song: [title, artist, key, bpm, time signature, [[section, chords, repeats], …]] */\n' +
  `const CHART_SONGS = [\n${list.map((s) => JSON.stringify([s.title, s.artist, s.key, s.bpm, s.timeSig, s.sections])).join(',\n')}\n];\n`);

const names = new Set(list.flatMap((s) => s.sections.flatMap((x) => x[1].split(/[\s|]+/))).filter((c) => c && c !== NO_CHORD));
const noShape = [...names].filter((n) => !lib.lookupShape(n));
console.log(`${list.length} songs, ${names.size} chords. No shape for: ${noShape.join(' ') || 'none'}. Not understood: ${[...new Set(unknown)].join(' ') || 'none'}`);
