/* Six String Notebook — app state, UI, and strum playback. Data lives in localStorage. */
(function () {
  'use strict';

  const STORE_KEY = 'songtracker.v1';
  const PREFS_KEY = 'songtracker.prefs';
  const SECTION_NAMES = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Post-Chorus', 'Bridge', 'Solo', 'Interlude', 'Breakdown', 'Outro'];
  const TIME_SIGS = ['4/4', '3/4', '2/4', '6/8', '12/8', '5/4', '7/8'];
  const GENRES = ['Alternative Rock', 'Bluegrass', 'Blues', 'Britpop', 'Classic Rock', 'Country', 'Emo', 'Folk', 'Funk', 'Gospel', 'Grunge', 'Indie', 'Jazz', 'Latin', 'Metal', 'Other', 'Pop', 'Punk', 'R&B', 'Reggae', 'Rock', 'Singer-Songwriter', 'Soul'];
  // How far along a library song is. '' = not marked.
  const STATUSES = { want: 'Want to learn', learning: 'Learning', known: 'Can play' };
  // What a song plays with while its own tempo or time signature is blank.
  const DEFAULT_BPM = 90;
  const DEFAULT_TIME_SIG = '4/4';
  const KEY_NAMES = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
  const STRING_NAMES = ['E', 'A', 'D', 'G', 'B', 'e'];
  const SYMBOL = { D: '↓', U: '↑', x: '✕', '': '' };

  const LIBRARY_KEY = 'songtracker.library';
  const SERVER_URL = 'http://localhost:8765/';
  const APP_VERSION = '1.1.0';
  const APP_NAME = 'Six String Notebook';
  const REPO_URL = 'https://github.com/ethanbrownecon/six-string-notebook';
  const TAB_TITLES = { home: 'Home', songs: 'Songs', allsongs: 'Songs', chords: 'Chord Book', progressions: 'Progressions', tunings: 'Tunings', scales: 'Scales', warmups: 'Warm-ups', theory: 'Theory', tone: 'Tone', community: 'Community', settings: 'Settings' };

  let songs = [];
  let currentId = null;
  let view = 'sheet'; // songs open as the song sheet; Edit is one click away
  let tab = 'home';
  let focusTuning = null;
  let library = { chords: [], progressions: [], tunings: [], genres: [], warmups: [], pedals: [] };
  const prefs = { metronome: true, hubBpm: 100 };

  // ---------- helpers ----------
  const $ = (s) => document.querySelector(s);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const str = (v) => (v == null ? '' : String(v));
  const num = (v, d) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : d;
  };
  const current = () => songs.find((s) => s.id === currentId);

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    let deferredValue;
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value' && tag === 'select') deferredValue = v;
      else if (v === true) el.setAttribute(k, '');
      else if (k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v);
    }
    for (const c of kids.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    if (deferredValue !== undefined) el.value = deferredValue;
    // A button that shows only a symbol is read out by its title.
    if (tag === 'button' && el.title && !el.hasAttribute('aria-label') && !/\p{L}/u.test(el.textContent)) el.setAttribute('aria-label', el.title);
    return el;
  }

  // ---------- data ----------
  function normalizeSong(r) {
    r = r || {};
    const s = {
      id: r.id || uid(),
      title: str(r.title),
      artist: str(r.artist),
      album: str(r.album),
      status: Object.keys(STATUSES).includes(r.status) ? r.status : '',
      // 'library' (a song by an artist) or 'mine' (the user's own song). Older saves
      // have no kind: a blank or "you"/"me" artist means the user's own song.
      kind: r.kind === 'mine' || r.kind === 'library' ? r.kind : (/^(|me|you|myself)$/i.test(str(r.artist).trim()) ? 'mine' : 'library'),
      genre: str(r.genre),
      key: str(r.key),
      // Capo and tempo (null), time signature, tuning and guitar ('') can be left blank. A save
      // without the field at all is an older one, which gets the usual value.
      capo: r.capo === null ? null : num(r.capo, 0),
      bpm: r.bpm === null ? null : num(r.bpm, DEFAULT_BPM),
      timeSig: r.timeSig === '' || TIME_SIGS.includes(r.timeSig) ? r.timeSig : DEFAULT_TIME_SIG,
      tuning: r.tuning == null ? 'Standard' : str(r.tuning),
      instrument: ['', 'acoustic', 'electric', 'both'].includes(r.instrument) ? r.instrument : 'acoustic',
      notes: str(r.notes),
      chords: {},
      patterns: [],
      sections: [],
      links: [],
      tones: [],
      tracks: (r.tracks || []).filter(Boolean).map(normalizeTrack),
      syncLinkId: str(r.syncLinkId), // the YouTube link that section times refer to
      migrations: Array.isArray(r.migrations) ? r.migrations.filter((x) => typeof x === 'string') : [], // one-time data updates already done
      updated: num(r.updated, Date.now()),
    };
    for (const t of r.tones || []) s.tones.push(normalizeTone(t, s.instrument === 'electric' ? 'electric' : 'acoustic'));
    for (const l of r.links || []) {
      if (l && typeof l.url === 'string') {
        const link = { id: l.id || uid(), url: l.url, label: str(l.label) };
        // Practice settings for a YouTube video: loop points in seconds and playback speed.
        if (Number.isFinite(l.a) && l.a >= 0) link.a = l.a;
        if (Number.isFinite(l.b) && l.b > 0) link.b = l.b;
        if (YT_RATES.includes(l.rate) && l.rate !== 1) link.rate = l.rate;
        s.links.push(link);
      }
    }
    if (r.chords && typeof r.chords === 'object') {
      for (const [name, v] of Object.entries(r.chords)) {
        if (!v || !Array.isArray(v.frets) || v.frets.length !== 6) continue;
        s.chords[name] = {
          frets: cleanFrets(v.frets),
          baseFret: Math.max(1, Math.min(24, num(v.baseFret, 1))),
          roots: Array.isArray(v.roots) ? v.roots.filter((i) => i >= 0 && i < 6) : undefined,
        };
      }
    }
    for (const p of r.patterns || []) {
      s.patterns.push({
        id: p.id || uid(),
        name: str(p.name),
        // Older saves stored a slot array; turn it into the typed form.
        text: typeof p.text === 'string' ? p.text
          : Array.isArray(p.slots) ? p.slots.map((v) => (v === 'x' ? 'X' : v || ' ')).join('').trimEnd() : '',
      });
    }
    for (const x of r.sections || []) {
      s.sections.push({
        id: x.id || uid(),
        name: str(x.name),
        progression: str(x.progression),
        patternId: str(x.patternId),
        toneId: str(x.toneId),
        repeat: Math.max(1, num(x.repeat, 1)),
        lyrics: str(x.lyrics),
        at: parseClock(x.at), // where the section starts in the song's video, in seconds
      });
    }
    return s;
  }

  function cleanFrets(list) {
    return list.map((f) => {
      const n = parseInt(f, 10);
      return Number.isFinite(n) ? Math.max(-1, Math.min(24, n)) : -1;
    });
  }

  function normalizeLibrary(d) {
    d = d || {};
    return {
      chords: (d.chords || [])
        .filter((c) => c && Array.isArray(c.frets) && c.frets.length === 6)
        .map((c) => ({
          id: c.id || uid(), name: str(c.name), frets: cleanFrets(c.frets),
          baseFret: Math.max(1, Math.min(24, num(c.baseFret, 1))),
          roots: Array.isArray(c.roots) ? c.roots.filter((i) => i >= 0 && i < 6) : undefined,
        })),
      progressions: (d.progressions || []).filter(Boolean)
        .map((p) => ({ id: p.id || uid(), name: str(p.name), text: str(p.text), key: str(p.key), notes: str(p.notes) })),
      tunings: (d.tunings || [])
        .filter((t) => t && Array.isArray(t.notes) && t.notes.length === 6)
        .map((t) => ({ id: t.id || uid(), name: str(t.name), notes: t.notes.map((n) => (((parseInt(n, 10) || 0) % 12) + 12) % 12) })),
      // Warm-ups the user wrote: a name and a typed tab.
      warmups: (d.warmups || []).filter(Boolean).map((w) => ({ id: w.id || uid(), name: str(w.name), focus: str(w.focus), tip: str(w.tip), tab: str(w.tab) })),
      // Pedal layouts the user designed (name, type, color, knob names).
      pedals: (d.pedals || []).filter(Boolean).map(normalizePedalDesign),
      // Genres the user added on top of the built-in GENRES list.
      genres: (d.genres || []).map(str).map((g) => g.trim()).filter(Boolean),
    };
  }

  function saveLibrary() {
    try {
      writeLibrary();
      flashSaved();
    } catch (e) {
      toast('Could not save: ' + e.message);
    }
  }

  const STARTER_PROGRESSIONS = [
    { id: 'prog-pop', name: 'Pop / "four chord"', text: 'G | D | Em | C', key: 'G', notes: 'I – V – vi – IV. Countless songs.' },
    { id: 'prog-50s', name: '50s / doo-wop', text: 'C | Am | F | G', key: 'C', notes: 'I – vi – IV – V.' },
    { id: 'prog-145', name: 'Three-chord rock', text: 'A | D | E | D', key: 'A', notes: 'I – IV – V. The backbone of rock and roll.' },
    { id: 'prog-mixo', name: 'Mixolydian rock', text: 'D | C | G | G', key: 'D', notes: 'I – bVII – IV. Southern rock staple.' },
    { id: 'prog-154', name: 'I – V – IV', text: 'D | A | G | D', key: 'D', notes: '' },
    { id: 'prog-251', name: 'Jazz ii – V – I', text: 'Dm7 | G7 | Cmaj7 | Cmaj7', key: 'C', notes: '' },
    { id: 'prog-andalusian', name: 'Andalusian cadence', text: 'Am | G | F | E', key: 'Am', notes: 'Walks down to the V. Flamenco feel.' },
    { id: 'prog-blues', name: '12-bar blues', text: 'A7 | A7 | A7 | A7\nD7 | D7 | A7 | A7\nE7 | D7 | A7 | E7', key: 'A', notes: '' },
  ];

  let loadProblem = '';

  function load() {
    let loaded = false;
    try {
      const stored = localStorage.getItem(STORE_KEY);
      const d = JSON.parse(stored || 'null');
      if (d && Array.isArray(d.songs)) {
        // Starter songs saved before guitar type and tones existed pick those up here.
        for (const raw of d.songs) {
          const starter = typeof STARTER_SONGS !== 'undefined' && raw && STARTER_SONGS.find((x) => x.id === raw.id);
          if (!starter) continue;
          if (raw.instrument == null && starter.instrument) raw.instrument = starter.instrument;
          if ((!raw.links || !raw.links.length) && starter.links) raw.links = JSON.parse(JSON.stringify(starter.links));
          if (typeof REPLACED_LINKS !== 'undefined') for (const l of raw.links || []) if (l && REPLACED_LINKS[l.url]) l.url = REPLACED_LINKS[l.url];
          // Preset pedalboards, added once to starter tones the user hasn't given pedals of their own.
          raw.migrations = Array.isArray(raw.migrations) ? raw.migrations : [];
          if (!raw.migrations.includes('boards') && raw.tones && starter.tones) {
            for (const t of raw.tones) {
              const st = starter.tones.find((x) => x.id === t.id);
              const untouched = !t.pedals || !t.pedals.length || t.pedals.every((p) => !p.type && (starter.tones.some((x) => (x.pedals || []).some((q) => q.type === p.name || q.type === guessPedalType(p.name)))));
              if (st && st.pedals && untouched) t.pedals = JSON.parse(JSON.stringify(st.pedals));
            }
            raw.migrations.push('boards');
          }
          if (!raw.tones && starter.tones) {
            raw.tones = JSON.parse(JSON.stringify(starter.tones));
            for (const sec of raw.sections || []) {
              const match = (starter.sections || []).find((x) => x.name === sec.name);
              if (match && match.toneId && !sec.toneId) sec.toneId = match.toneId;
            }
          }
        }
        // Retired starter songs leave the Song library. One the user added links,
        // tracks or tones to is kept (under a new id) instead of being deleted.
        const retired = typeof RETIRED_STARTERS !== 'undefined' ? RETIRED_STARTERS : [];
        d.songs = d.songs.filter((raw) => {
          if (!raw || !retired.includes(raw.id)) return true;
          const touched = (raw.links && raw.links.length) || (raw.tracks && raw.tracks.length);
          if (!touched) return false;
          raw.id = 'mine-' + raw.id.slice('starter-'.length);
          if (d.currentId === 'starter-' + raw.id.slice(5)) d.currentId = raw.id;
          return true;
        });
        // The old built-in example song is not part of the Song library: keep it as the user's.
        for (const raw of d.songs) {
          if (raw && raw.id === 'starter-example') {
            raw.id = 'mine-example';
            if (d.currentId === 'starter-example') d.currentId = raw.id;
          }
        }
        songs = d.songs.map(normalizeSong);
        currentId = d.currentId;
        syncedRaw = stored;
        loaded = true;
      }
    } catch (e) {
      console.error('Could not read saved songs', e);
      // Keep the unreadable data so the next save does not destroy it.
      try {
        const raw = localStorage.getItem(STORE_KEY);
        if (raw) localStorage.setItem(STORE_KEY + '.unreadable-' + Date.now(), raw);
      } catch (e2) { /* storage full or blocked */ }
      loadProblem = 'Your saved songs could not be read. A copy was kept in storage, and the app started fresh.';
    }
    try {
      Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));
    } catch (e) { /* ignore */ }
    try {
      const stored = localStorage.getItem(LIBRARY_KEY);
      library = normalizeLibrary(JSON.parse(stored || 'null'));
      syncedLibrary = stored;
    } catch (e) {
      console.error('Could not read library', e);
      // Keep the unreadable data so the next save does not destroy it.
      try {
        const raw = localStorage.getItem(LIBRARY_KEY);
        if (raw) localStorage.setItem(LIBRARY_KEY + '.unreadable-' + Date.now(), raw);
      } catch (e2) { /* storage full or blocked */ }
      loadProblem = loadProblem || 'Your saved chords and progressions could not be read. A copy was kept in storage.';
    }
    if (!prefs.librarySeeded) {
      const have = new Set(library.progressions.map((p) => p.id));
      library.progressions.push(...normalizeLibrary({ progressions: STARTER_PROGRESSIONS }).progressions.filter((p) => !have.has(p.id)));
      prefs.librarySeeded = true;
      savePrefs();
      try { writeLibrary(); } catch (e) { /* storage full: the next save reports it */ }
    }
    const firstRun = !songs.length;
    seedStarterSongs();
    if ((!current() || firstRun) && songs.length) currentId = songs[0].id;
    // Store the updated form of older saves, so every open tab works from the same ids.
    if (loaded) {
      try { writeSongs(); } catch (e) { /* storage full: the next save reports it */ }
    }
  }

  /** Adds each starter song once. A deleted starter song does not come back. */
  function seedStarterSongs() {
    if (typeof STARTER_SONGS === 'undefined') return;
    const seeded = Array.isArray(prefs.seeded) ? prefs.seeded : [];
    let added = false;
    for (const raw of STARTER_SONGS) {
      if (seeded.includes(raw.id)) continue;
      if (!songs.some((s) => s.id === raw.id)) {
        songs.push(normalizeSong({ ...JSON.parse(JSON.stringify(raw)), migrations: ['boards'] }));
        added = true;
      }
      seeded.push(raw.id);
    }
    prefs.seeded = seeded;
    savePrefs();
    if (added) writeSongs();
  }

  let savedTimer;
  function flashSaved() {
    const el = $('#save-status');
    if (!el) return;
    el.textContent = 'Saved';
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (el.textContent = ''), 1200);
  }

  // ---------- more than one open tab ----------
  // Every tab holds all the songs in memory and saves them as one item. Before a save,
  // and whenever another tab saves, the stored songs are merged in: what this tab last
  // read or wrote (syncedRaw) shows which side added, changed or deleted something.
  let syncedRaw = null;

  const sameData = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  /** A list whose items can be matched up by id (songs, sections, links, tones…). */
  const isIdList = (v) => Array.isArray(v) && v.every((x) => isPlain(x) && x.id) && new Set(v.map((x) => x.id)).size === v.length;

  /** Three-way merge of one value. When both sides changed the same thing, mine wins. */
  function mergeValue(base, mine, theirs, key) {
    if (sameData(mine, theirs) || sameData(theirs, base)) return mine;
    if (sameData(mine, base) || mine === undefined) return theirs;
    if (key === 'updated') return Math.max(mine, theirs);
    if (isIdList(mine) && isIdList(theirs)) return mergeLists(isIdList(base) ? base : [], mine, theirs);
    if (isPlain(mine) && isPlain(theirs) && !mine.frets) { // a chord shape is one value
      const out = {};
      for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
        const v = mergeValue(isPlain(base) ? base[k] : undefined, mine[k], theirs[k], k);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    return mine;
  }

  /** Merges lists by item id. An item deleted on one side stays only if the other side changed it. */
  function mergeLists(base, mine, theirs) {
    const [b, m, t] = [base, mine, theirs].map((list) => new Map(list.map((x) => [x.id, x])));
    const mineMoved = !sameData([...b.keys()], [...m.keys()]);
    const [lead, other] = mineMoved ? [m, t] : [t, m];
    const ids = [...lead.keys()];
    let prev = null;
    for (const id of other.keys()) {
      if (!lead.has(id)) ids.splice(ids.indexOf(prev) + 1, 0, id); // after the item it followed
      prev = id;
    }
    const out = [];
    for (const id of ids) {
      if (m.has(id) && t.has(id)) out.push(mergeValue(b.get(id), m.get(id), t.get(id)));
      else {
        const only = m.get(id) || t.get(id);
        if (!b.has(id) || !sameData(b.get(id), only)) out.push(only);
      }
    }
    return out;
  }

  /** Makes target equal to value, keeping its objects, because the open page points at them. */
  function patchObject(target, value) {
    for (const k of Object.keys(target)) if (!(k in value)) delete target[k];
    for (const [k, v] of Object.entries(value)) {
      if (isIdList(target[k]) && isIdList(v)) patchList(target[k], v);
      else if (isPlain(target[k]) && isPlain(v)) patchObject(target[k], v);
      else if (Array.isArray(v) && Array.isArray(target[k]) && v.length === target[k].length && [...v, ...target[k]].every(isPlain)) {
        v.forEach((x, i) => patchObject(target[k][i], x)); // pedal knobs have no ids
      }
      else target[k] = v;
    }
  }

  function patchList(target, list) {
    const old = new Map(target.map((x) => [x.id, x]));
    target.splice(0, target.length, ...list.map((v) => {
      const item = old.get(v.id);
      if (!item) return v;
      patchObject(item, v);
      return item;
    }));
  }

  /** Brings in what other tabs saved since this tab last read or wrote the songs. */
  function pullSongs() {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw === null || raw === syncedRaw) return;
    const parse = (text) => {
      try {
        const d = JSON.parse(text);
        return d && Array.isArray(d.songs) ? d.songs : null;
      } catch (e) { return null; }
    };
    const clean = (list) => JSON.parse(JSON.stringify(list.map(normalizeSong)));
    const theirs = parse(raw);
    if (!theirs) return;
    const mine = clean(songs);
    const merged = mergeLists(clean(parse(syncedRaw) || []), mine, clean(theirs));
    syncedRaw = raw;
    if (sameData(merged, mine)) return;

    const open = current();
    const before = JSON.stringify(mine.find((s) => s.id === currentId));
    patchList(songs, merged);
    if (open && !current()) {
      const next = sortByTitle(songs)[0];
      currentId = next ? next.id : null;
      if (tab === 'songs') {
        setTab('allsongs');
        toast(`"${open.title || 'Untitled'}" was deleted in another tab.`);
      }
    }
    renderSongList();
    const openChanged = before !== JSON.stringify(merged.find((s) => s.id === currentId));
    if (tab === 'songs' ? openChanged : ['home', 'allsongs', 'settings'].includes(tab)) refreshSoon();
  }

  // The library (chords, progressions, tunings, warm-ups, pedals, genres) is saved as one item
  // too, so it is merged the same way.
  let syncedLibrary = null;

  /** Brings in what other tabs saved to the library since this tab last read or wrote it. */
  function pullLibrary() {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (raw === null || raw === syncedLibrary) return;
    const parse = (text) => {
      try { return JSON.parse(JSON.stringify(normalizeLibrary(JSON.parse(text)))); } catch (e) { return null; }
    };
    const theirs = raw && parse(raw);
    if (!theirs) return;
    const base = parse(syncedLibrary) || normalizeLibrary(null);
    const mine = JSON.parse(JSON.stringify(library));
    syncedLibrary = raw;
    for (const k of LIBRARY_KINDS) patchList(library[k], mergeLists(base[k], mine[k], theirs[k]));
    // Genres are plain names: keep each one unless either side removed it.
    library.genres = [...new Set([...mine.genres, ...theirs.genres])]
      .filter((g) => !base.genres.includes(g) || (mine.genres.includes(g) && theirs.genres.includes(g)));
    if (!sameData(library, mine) && ['home', 'chords', 'progressions', 'tunings', 'warmups', 'tone'].includes(tab)) refreshSoon();
  }

  /** Writes the library, together with anything other tabs saved. Throws when storage is full. */
  function writeLibrary() {
    pullLibrary();
    const raw = JSON.stringify(library);
    if (raw !== localStorage.getItem(LIBRARY_KEY)) localStorage.setItem(LIBRARY_KEY, raw);
    syncedLibrary = raw;
  }

  let refreshTimer;
  /** Redraws the page after another tab's change, once nobody is typing in it. */
  function refreshSoon() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      const main = $('#main');
      const el = document.activeElement;
      const typing = document.hasFocus() && main.contains(el) && el.matches('input, textarea, select');
      if (typing || $('#modal-root').firstChild) { refreshSoon(); return; }
      renderInPlace();
    }, 400);
  }

  /** Writes the songs, together with anything other tabs saved. Throws when storage is full. */
  function writeSongs() {
    pullSongs();
    const raw = JSON.stringify({ songs, currentId });
    if (raw !== localStorage.getItem(STORE_KEY)) localStorage.setItem(STORE_KEY, raw);
    syncedRaw = raw;
  }

  function persist() {
    try {
      writeSongs();
      flashSaved();
      return true;
    } catch (e) {
      toast('Could not save: ' + e.message);
      return false;
    }
  }

  function save() {
    const s = current();
    if (s) s.updated = Date.now();
    return persist();
  }

  function savePrefs() {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }

  // ---------- strum patterns ----------
  // A pattern is typed text: D = down, U = up, X = mute/chuck, space or - = skip.
  // Each character is one eighth note when played back.
  function parseStrum(text) {
    const out = [];
    for (const ch of text || '') {
      const c = ch.toUpperCase();
      if (c === 'D' || c === 'U') out.push(c);
      else if (c === 'X') out.push('x');
      else if (c === ' ' || c === '-' || c === '.' || c === '_') out.push('');
    }
    return out;
  }

  // ---------- audio ----------
  const audio = { ctx: null, noise: null, master: null };
  const volumeLevel = () => Math.max(0, Math.min(1, num(prefs.volume, 0.9)));
  const player = { timer: null, raf: null, songId: null, patternId: null, next: 0, step: 0, queue: [] };

  function ac() {
    if (!audio.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audio.ctx = new Ctx();
      // Every sound goes through one master gain, set by the volume in Settings.
      audio.master = audio.ctx.createGain();
      audio.master.gain.value = volumeLevel();
      audio.master.connect(audio.ctx.destination);
      const len = audio.ctx.sampleRate;
      const buf = audio.ctx.createBuffer(1, len, audio.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      audio.noise = buf;
    }
    return audio.ctx;
  }

  function strumSound(type, t) {
    if (!type) return;
    const ctx = ac();
    const src = ctx.createBufferSource();
    src.buffer = audio.noise;
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    let peak, decay, attack;
    if (type === 'D') {
      f.type = 'lowpass';
      f.frequency.setValueAtTime(2800, t);
      f.frequency.exponentialRampToValueAtTime(450, t + 0.25);
      peak = 0.55; decay = 0.28; attack = 0.014;
    } else if (type === 'U') {
      f.type = 'bandpass';
      f.frequency.value = 3200;
      f.Q.value = 0.8;
      peak = 0.32; decay = 0.15; attack = 0.008;
    } else {
      f.type = 'highpass';
      f.frequency.value = 1600;
      peak = 0.45; decay = 0.045; attack = 0.002;
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(audio.master);
    src.start(t);
    src.stop(t + decay + 0.02);
  }

  function clickSound(t, accent) {
    const ctx = ac();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = accent ? 1600 : 1100;
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    o.connect(g).connect(audio.master);
    o.start(t);
    o.stop(t + 0.04);
  }

  // ---------- chord sound ----------
  // Plucked strings made with Karplus-Strong synthesis: a short burst of noise is fed
  // through a delay line one string-period long and averaged each pass, which rings
  // and fades like a guitar string. No recordings needed.
  const STANDARD_MIDI = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4
  const pluckCache = new Map();

  function pluckBuffer(midi) {
    if (pluckCache.has(midi)) return pluckCache.get(midi);
    const ctx = ac();
    const sr = ctx.sampleRate;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const n = Math.max(2, Math.round(sr / freq));
    const len = Math.floor(sr * 3);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    for (let i = 1; i < n; i++) d[i] = 0.55 * d[i] + 0.45 * d[i - 1]; // soften the pick attack
    const decay = 0.9965 - Math.max(0, midi - 55) * 0.00012; // high notes fade a bit sooner
    for (let i = n; i < len; i++) d[i] = decay * 0.5 * (d[i - n] + (i - n - 1 >= 0 ? d[i - n - 1] : 0));
    const fade = Math.floor(sr * 0.15);
    for (let i = 0; i < fade; i++) d[len - 1 - i] *= i / fade;
    pluckCache.set(midi, buf);
    return buf;
  }

  /** Pitch of an open string: the note of that pitch class nearest to standard tuning. */
  function openMidi(i, pc) {
    const base = STANDARD_MIDI[i];
    let m = base + ((pc - (base % 12) + 12) % 12);
    if (m - base > 5) m -= 12;
    return m;
  }

  /** Strums a fingering low string to high. */
  function playFrets(frets, tuning = STANDARD_TUNING, capo = 0) {
    const ctx = ac();
    ctx.resume();
    const out = ctx.createGain();
    out.gain.value = 0.3;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 4200;
    out.connect(tone).connect(audio.master);
    const t0 = ctx.currentTime + 0.03;
    let k = 0;
    frets.forEach((f, i) => {
      if (f < 0) return;
      const src = ctx.createBufferSource();
      src.buffer = pluckBuffer(openMidi(i, tuning[i]) + capo + f);
      src.connect(out);
      src.start(t0 + k * 0.03);
      k++;
    });
  }

  const songSoundTuning = (song) => parseTuning(song.tuning) || STANDARD_TUNING;

  /** Plays a chord by name: the song's drawing first, then the Chord Book, then a built-in shape. */
  function playChordName(song, name) {
    let frets = null;
    if (song) {
      const sh = shapeFor(song, name);
      if (sh) frets = sh.frets;
    }
    if (!frets) {
      const can = canonicalChord(name);
      const mine = library.chords.find((c) => canonicalChord(c.name) === can);
      frets = mine ? mine.frets : lookupShape(name);
    }
    if (!frets) {
      toast(`No shape for ${name} yet. Draw it in the chord box.`);
      return;
    }
    playFrets(frets, song ? songSoundTuning(song) : STANDARD_TUNING, song ? song.capo || 0 : 0);
  }

  function playButton(onPlay, title = 'Hear it') {
    return h('button', {
      class: 'chord-play', type: 'button', title, 'aria-label': title,
      onclick: (e) => { e.stopPropagation(); onPlay(e.currentTarget); },
      html: '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M3 1.5v9l7.5-4.5z" fill="currentColor"/></svg>',
    });
  }

  function tick() {
    const song = songs.find((s) => s.id === player.songId);
    const p = song && song.patterns.find((x) => x.id === player.patternId);
    if (!p) return stopPattern();
    const strums = parseStrum(p.text);
    if (!strums.length) return stopPattern();
    const bpm = Math.max(20, Math.min(400, num(song.bpm, DEFAULT_BPM)));
    const dur = 60 / bpm / 2; // one character = one eighth note
    const ctx = audio.ctx;
    while (player.next < ctx.currentTime + 0.12) {
      const i = player.step % strums.length;
      strumSound(strums[i], player.next);
      if (prefs.metronome && player.step % 2 === 0) clickSound(player.next, i === 0);
      player.queue.push({ t: player.next, i });
      player.next += dur;
      player.step++;
    }
  }

  function drawPlayhead() {
    const ctx = audio.ctx;
    let cur = null;
    while (player.queue.length && player.queue[0].t <= ctx.currentTime) cur = player.queue.shift();
    if (cur) {
      document.querySelectorAll('.arrow-cell.playing').forEach((e) => e.classList.remove('playing'));
      const el = document.querySelector(`.pattern[data-pid="${player.patternId}"] .arrow-cell[data-i="${cur.i}"]`);
      if (el) el.classList.add('playing');
    }
    player.raf = requestAnimationFrame(drawPlayhead);
  }

  function startPattern(song, pid) {
    stopPattern();
    stopMetro();
    const ctx = ac();
    ctx.resume();
    Object.assign(player, { songId: song.id, patternId: pid, next: ctx.currentTime + 0.06, step: 0, queue: [] });
    player.timer = setInterval(tick, 25);
    tick();
    player.raf = requestAnimationFrame(drawPlayhead);
    updatePlayButtons();
  }

  function stopPattern() {
    clearInterval(player.timer);
    cancelAnimationFrame(player.raf);
    player.timer = null;
    player.patternId = null;
    player.queue = [];
    document.querySelectorAll('.arrow-cell.playing').forEach((e) => e.classList.remove('playing'));
    updatePlayButtons();
  }

  function updatePlayButtons() {
    document.querySelectorAll('.pattern').forEach((el) => {
      const btn = el.querySelector('.play-btn');
      if (btn) btn.textContent = player.timer && player.patternId === el.dataset.pid ? '■ Stop' : '▶ Play';
    });
  }

  // ---------- chords ----------
  function songChordNames(song) {
    const out = [];
    for (const s of song.sections) for (const c of [...chordsIn(s.progression), ...lyricChords(s.lyrics)]) if (!out.includes(c)) out.push(c);
    for (const c of Object.keys(song.chords)) if (!out.includes(c)) out.push(c);
    return out;
  }

  /** Song tuning when it changes the shapes' names (e.g. Drop D); else standard.
   *  A uniform shift (half step down) keeps shape names, as guitarists usually do. */
  function namingTuning(song) {
    const t = parseTuning(song.tuning);
    return t && !isUniformShift(t) ? t : STANDARD_TUNING;
  }

  function shapeFor(song, name) {
    const c = song.chords[name];
    const tuning = namingTuning(song);
    if (c) {
      return { frets: c.frets, baseFret: c.baseFret, roots: Array.isArray(c.roots) ? c.roots : autoRoots(name, c.frets, tuning), custom: true };
    }
    const f = lookupShape(name);
    return f ? { frets: f, roots: autoRoots(name, f, tuning) } : null;
  }

  function chordTile(song, name, editable) {
    const sh = shapeFor(song, name);
    const svg = chordSVG(sh ? sh.frets : [-1, -1, -1, -1, -1, -1], {
      baseFret: sh && sh.baseFret,
      roots: sh ? sh.roots : [],
      unknown: !sh,
      scale: 1.35,
    });
    const tile = h(
      editable ? 'button' : 'div',
      {
        class: 'chord-tile',
        type: editable ? 'button' : null,
        title: editable ? `Edit ${name}` : null,
        onclick: editable ? () => openChordEditor(song, name) : null,
      },
      h('div', { class: 'chord-name' }, name),
      h('div', { class: 'chord-diagram', html: svg }),
      sh ? h('div', { class: 'chord-frets', title: 'Fret per string, low E to high e' }, sh.frets.map((f) => (f < 0 ? 'x' : f)).join(' ')) : null,
      editable && !sh ? h('div', { class: 'chord-tag' }, 'tap to draw') : null
    );
    return h('div', { class: 'chord-wrap' }, tile,
      sh ? playButton(() => playFrets(sh.frets, songSoundTuning(song), song.capo || 0), `Hear ${name}`) : null);
  }

  function openChordEditor(song, name) {
    const existing = name ? song.chords[name] : null;
    const used = name && song.sections.some((s) => chordsIn(s.progression).includes(name));
    chordEditor({
      title: name || 'New chord',
      name,
      lockName: !!name,
      existing,
      tuningText: song.tuning,
      onSave: (n, shape) => { song.chords[n] = shape; save(); renderChordsCard(song); },
      remove: existing
        ? { label: used ? 'Reset to default' : 'Remove chord', run: () => { delete song.chords[name]; save(); renderChordsCard(song); } }
        : null,
      onBook: addToBook,
    });
  }

  function addToBook(name, shape) {
    if (library.chords.some((c) => c.name === name && c.frets.join() === shape.frets.join())) {
      toast(`${name} is already in your Chord Book`);
      return;
    }
    library.chords.push({ id: uid(), name, ...shape });
    saveLibrary();
    toast(`Saved ${name} to your Chord Book`);
  }

  /**
   * Chord drawing dialog.
   * cfg: title, name, lockName, existing, tuningText, onSave(name, shape),
   *      remove { label, run }, onBook(name, shape)
   */
  function chordEditor(cfg) {
    const isNew = !cfg.lockName;
    const existing = cfg.existing || null;
    let chordName = cfg.name || '';
    let frets = (existing ? existing.frets : lookupShape(chordName) || [-1, -1, -1, -1, -1, -1]).slice();
    let base = existing ? existing.baseFret || autoBaseFret(frets) : autoBaseFret(frets);
    let roots = existing && Array.isArray(existing.roots) ? existing.roots.slice() : null; // null = auto
    let touched = !!existing;
    let rootMode = false;

    const preview = h('div', { class: 'fe-preview' });
    const grid = h('div', { class: 'fe-grid' });
    const baseLabel = h('span', { class: 'fe-base-label' });
    const rootBtn = h('button', { class: 'btn small', type: 'button', onclick: () => { rootMode = !rootMode; draw(); } });
    const rootAutoBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: () => { roots = null; draw(); } }, 'Auto root');
    const msg = h('p', { class: 'fe-msg' });
    const suggestBox = h('div', { class: 'fe-suggest' });

    // Tuning used to work out note names. Offer the song's tuning when it differs.
    const songTuning = parseTuning(cfg.tuningText);
    const altTuning = songTuning && songTuning.join() !== STANDARD_TUNING.join() ? songTuning : null;
    let useSongTuning = !!altTuning && !isUniformShift(altTuning);
    const tuning = () => (useSongTuning && altTuning ? altTuning : STANDARD_TUNING);
    const tuningToggle = altTuning
      ? h('label', { class: 'check fe-tuning' },
          h('input', { type: 'checkbox', checked: useSongTuning, onchange: (e) => { useSongTuning = e.target.checked; draw(); } }),
          ` name in song tuning (${tuningLabel(altTuning)})`)
      : null;

    function drawSuggestions() {
      const found = identifyChord(frets, tuning());
      const notes = stringNotes(frets, tuning()).filter(Boolean);
      const kids = [h('div', { class: 'fe-suggest-head' }, 'This shape could be')];
      if (!notes.length) {
        kids.push(h('div', { class: 'muted' }, 'Place some fingers to get name ideas.'));
      } else if (!found.length) {
        kids.push(h('div', { class: 'muted' }, 'No common chord name fits. Name it yourself.'));
      } else {
        kids.push(h('div', { class: 'fe-chips' }, found.map((r, i) =>
          h('button', {
            type: 'button',
            class: 'fe-chip' + (i === 0 ? ' best' : '') + (r.name === chordName ? ' picked' : ''),
            title: isNew ? `Name it ${r.name}` : 'Suggested name',
            disabled: !isNew,
            onclick: () => { chordName = r.name; nameInput.value = r.name; touched = true; draw(); },
          }, r.name, r.missing.includes(7) ? h('span', { class: 'fe-chip-note' }, ' no 5th') : null))));
      }
      if (notes.length) kids.push(h('div', { class: 'fe-notes' }, 'Notes: ', notes.join(' ')));
      if (tuningToggle) kids.push(tuningToggle);
      suggestBox.replaceChildren(...kids);
    }

    const currentRoots = () => (roots ? roots : autoRoots(chordName, frets, tuning()));

    function setFret(i, value) {
      frets[i] = value;
      touched = true;
      draw();
    }

    function toggleRoot(i) {
      if (frets[i] < 0) return;
      const r = currentRoots().slice();
      const at = r.indexOf(i);
      if (at >= 0) r.splice(at, 1);
      else r.push(i);
      roots = r;
      draw();
    }

    function draw() {
      preview.innerHTML = chordSVG(frets, { baseFret: base, roots: currentRoots(), scale: 1.9 });
      baseLabel.textContent = base === 1 ? 'Open position' : `Starts at fret ${base}`;
      rootBtn.textContent = rootMode ? 'Done marking roots' : 'Mark root notes';
      rootBtn.classList.toggle('active', rootMode);
      grid.classList.toggle('root-mode', rootMode);
      msg.textContent = rootMode
        ? 'Click a dot or open string to ring it as a root note.'
        : 'Click a fret to place a finger. Click above the nut to switch open ○ / muted ✕.';
      const r = currentRoots();

      const rows = [];
      rows.push(
        h('div', { class: 'fe-row fe-top' }, h('span', { class: 'fe-label' }),
          frets.map((f, i) =>
            h('button', {
              type: 'button',
              class: 'fe-cell fe-open' + (r.includes(i) && f === 0 ? ' root' : ''),
              title: f < 0 ? 'Muted' : f === 0 ? 'Open' : 'Fretted',
              onclick: () => (rootMode ? toggleRoot(i) : setFret(i, f === 0 ? -1 : 0)),
            }, f < 0 ? '✕' : f === 0 ? '○' : '')
          ))
      );
      for (let row = 0; row < 5; row++) {
        const fretNo = base + row;
        rows.push(
          h('div', { class: 'fe-row' + (row === 0 && base === 1 ? ' first' : '') },
            h('span', { class: 'fe-label' }, String(fretNo)),
            frets.map((f, i) =>
              h('button', {
                type: 'button',
                class: 'fe-cell' + (f === fretNo ? ' on' : '') + (f === fretNo && r.includes(i) ? ' root' : ''),
                title: `${STRING_NAMES[i]} string, fret ${fretNo}`,
                onclick: () => (rootMode ? (f === fretNo ? toggleRoot(i) : null) : setFret(i, f === fretNo ? 0 : fretNo)),
              }, h('span', { class: 'fe-dot' }))
            ))
        );
      }
      const open = stringNotes([0, 0, 0, 0, 0, 0], tuning());
      rows.push(h('div', { class: 'fe-row fe-strings' }, h('span', { class: 'fe-label' }), open.map((n, i) => h('span', { class: 'fe-cell' }, i === 5 && n === 'E' ? 'e' : n))));
      grid.replaceChildren(...rows);
      drawSuggestions();
    }

    const nameInput = h('input', {
      class: 'fe-name',
      value: chordName,
      placeholder: 'Chord name, e.g. Emaj13',
      disabled: !isNew,
      oninput: (e) => {
        chordName = e.target.value.trim();
        if (!touched) {
          const f = lookupShape(chordName);
          frets = f || [-1, -1, -1, -1, -1, -1];
          base = autoBaseFret(frets);
        }
        draw();
      },
    });

    const body = h('div', { class: 'fe' },
      h('div', { class: 'fe-left' },
        nameInput,
        grid,
        h('div', { class: 'fe-controls' },
          h('button', { class: 'btn small', type: 'button', title: 'Move window up the neck', onclick: () => { base = Math.max(1, base - 1); draw(); } }, '−'),
          baseLabel,
          h('button', { class: 'btn small', type: 'button', title: 'Move window down the neck', onclick: () => { base = Math.min(20, base + 1); draw(); } }, '+')),
        h('div', { class: 'fe-controls' }, rootBtn, rootAutoBtn),
        msg),
      h('div', { class: 'fe-right' },
        preview,
        suggestBox,
        h('div', { class: 'fe-controls col' },
          h('button', {
            class: 'btn small ghost', type: 'button',
            onclick: () => {
              const f = lookupShape(chordName);
              if (!f) { msg.textContent = `No built-in shape for "${chordName || '?'}". Draw it by hand.`; return; }
              frets = f; base = autoBaseFret(f); roots = null; touched = true; draw();
            },
          }, 'Use suggested shape'),
          h('button', { class: 'btn small', type: 'button', title: 'Strum this shape', onclick: () => playFrets(frets, tuning()) }, '▶ Hear it'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => { frets = [-1, -1, -1, -1, -1, -1]; base = 1; roots = null; touched = true; draw(); } }, 'Clear'))));

    const shapeNow = () => ({ frets: frets.slice(), baseFret: base, roots: roots ? roots.slice() : undefined });
    const needName = () => {
      if (chordName) return false;
      nameInput.focus();
      msg.textContent = 'Give the chord a name first.';
      return true;
    };
    const footer = [
      cfg.remove ? h('button', { class: 'btn small danger', type: 'button', onclick: () => { cfg.remove.run(); closeModal(); } }, cfg.remove.label) : null,
      cfg.onBook ? h('button', { class: 'btn small ghost', type: 'button', title: 'Keep this chord in your Chord Book', onclick: () => { if (!needName()) cfg.onBook(chordName, shapeNow()); } }, '♡ Chord Book') : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small ghost', type: 'button', onclick: closeModal }, 'Cancel'),
      h('button', { class: 'btn small primary', type: 'button', onclick: () => { if (needName()) return; cfg.onSave(chordName, shapeNow()); closeModal(); } }, 'Save chord'),
    ];

    openModal(cfg.title, body, footer);
    draw();
    if (isNew) nameInput.focus();
  }

  // ---------- modal ----------
  /** Like el.append, but flattens arrays and skips null/false (el.append would print "null"). */
  function appendAll(el, ...kids) {
    el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  }

  let focusBeforeModal = null;

  function openModal(title, body, footer) {
    const from = $('#modal-root').firstChild ? focusBeforeModal : document.activeElement;
    closeModal();
    focusBeforeModal = from;
    const backdrop = h('div', { class: 'modal-backdrop' },
      h('div', { class: 'modal', role: 'dialog', tabindex: -1, 'aria-modal': 'true', 'aria-label': title },
        h('div', { class: 'modal-head' },
          h('h2', null, title),
          h('button', { class: 'icon-btn', type: 'button', title: 'Close', onclick: closeModal }, '✕')),
        body,
        h('div', { class: 'modal-foot' }, footer)));
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeModal(); });
    // Tab stays inside the window until it closes.
    backdrop.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const stops = [...backdrop.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex="0"]')].filter((el) => !el.disabled && el.offsetParent);
      const first = stops[0], last = stops[stops.length - 1];
      if (e.shiftKey ? [first, backdrop.firstChild].includes(document.activeElement) : document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    });
    $('#modal-root').append(backdrop);
    backdrop.firstChild.focus({ preventScroll: true });
  }

  // Called when a modal is dismissed without a choice (✕, Escape, click outside).
  let modalOnDismiss = null;

  function closeModal() {
    const dismiss = modalOnDismiss;
    modalOnDismiss = null;
    if ($('#modal-root').firstChild) {
      $('#modal-root').innerHTML = '';
      const back = focusBeforeModal;
      focusBeforeModal = null;
      // A moment later: the Enter that closed the window must not also press the button behind it.
      setTimeout(() => {
        const free = !document.activeElement || document.activeElement === document.body;
        if (free && back && back.isConnected && !$('#modal-root').firstChild) back.focus({ preventScroll: true });
      }, 0);
    }
    if (dismiss) dismiss();
  }

  /**
   * In-app replacement for window.confirm. Runs onOk when confirmed; onCancel when
   * cancelled or dismissed. With need === false it skips the question and runs onOk.
   */
  function askConfirm({ need = true, title, message, ok = 'Delete', cancel = 'Cancel', danger = true }, onOk, onCancel) {
    if (!need) { onOk(); return; }
    const choose = (fn) => () => { modalOnDismiss = null; closeModal(); if (fn) fn(); };
    const okBtn = h('button', { class: 'btn ' + (danger ? 'danger solid' : 'primary'), type: 'button', onclick: choose(onOk) }, ok);
    const cancelBtn = h('button', { class: 'btn ghost', type: 'button', onclick: choose(onCancel) }, cancel);
    openModal(title, h('div', { class: 'modal-body' }, h('p', { class: 'confirm-text' }, message)), [cancelBtn, okBtn]);
    modalOnDismiss = onCancel || null;
    // Enter should never delete by accident: destructive questions focus Cancel.
    setTimeout(() => (danger ? cancelBtn : okBtn).focus(), 0);
  }

  // ---------- rendering: sidebar ----------
  function fillFilter(select, label, values) {
    const keep = select.value;
    select.replaceChildren(h('option', { value: '' }, label), ...values.map((v) => h('option', { value: v }, v)));
    select.value = values.includes(keep) ? keep : '';
  }

  const uniqueSorted = (list) =>
    [...new Set(list.map((v) => v.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

  /** Songs that match the sidebar search and filters, A–Z. */
  function filteredSongs() {
    const q = $('#search').value.trim().toLowerCase();
    const artist = $('#filter-artist').value.toLowerCase();
    const genre = $('#filter-genre').value.toLowerCase();
    const guitar = $('#filter-guitar').value;
    const status = $('#filter-status').value;
    const on = [artist, genre, guitar, status].filter(Boolean).length;
    $('#filters-count').textContent = String(on);
    $('#filters-count').hidden = !on;
    const list = songs
      .filter((s) => !q || `${s.title} ${s.artist} ${s.album} ${s.genre}`.toLowerCase().includes(q))
      .filter((s) => !artist || s.artist.trim().toLowerCase() === artist)
      .filter((s) => !genre || (genre === GENRE_NONE ? !s.genre.trim() : s.genre.trim().toLowerCase() === genre))
      .filter((s) => !status || s.status === status)
      .filter((s) => !guitar || s.instrument === guitar || s.instrument === 'both')
      .sort((a, b) => (a.title || 'Untitled').localeCompare(b.title || 'Untitled', undefined, { sensitivity: 'base' }));
    return { list, filtering: !!(q || artist || genre || guitar || status) };
  }

  function renderSongList() {
    const artistSel = $('#filter-artist');
    const genreSel = $('#filter-genre');
    fillFilter(artistSel, 'All artists', uniqueSorted(songs.map((s) => s.artist)));
    // Genre filter: songs with no genre first, then the genres in use A–Z.
    const keepGenre = genreSel.value;
    const usedGenres = uniqueSorted(songs.map((s) => s.genre));
    genreSel.replaceChildren(h('option', { value: '' }, 'All genres'),
      songs.some((s) => !s.genre.trim()) ? h('option', { value: GENRE_NONE }, 'No genre') : null,
      ...usedGenres.map((g) => h('option', { value: g }, g)));
    genreSel.value = [...genreSel.options].some((o) => o.value === keepGenre) ? keepGenre : '';

    const ul = $('#song-list');
    ul.innerHTML = '';
    const { list, filtering } = filteredSongs();
    $('#song-count').textContent = filtering ? `${list.length} of ${songs.length} songs` : `${songs.length} songs`;
    if (!list.length) {
      ul.append(h('li', { class: 'song-empty' }, filtering
        ? ['No songs match. ', h('button', { class: 'link-btn', type: 'button', onclick: () => { clearFilters(); onFilter(); $('#search').focus(); } }, 'Clear search')]
        : 'No songs yet'));
      return;
    }
    const item = (s) => h('li', null,
      h('button', { class: 'song-item kind-' + songKind(s) + (s.id === currentId ? ' active' : ''), type: 'button', onclick: () => { if (s.id !== currentId) view = openView(); selectSong(s.id); } },
        h('span', { class: 'song-title' }, s.title || 'Untitled'),
        h('span', { class: 'song-sub' }, s.status ? h('span', { class: 'status-dot ' + s.status, title: STATUSES[s.status] }) : null, [s.artist, s.genre].filter(Boolean).join(' · ') || ' ')));
    // Two groups: the user's own songs, then the preloaded Song library.
    // Each group folds up; a search always shows its matches.
    const collapsed = prefs.collapsedGroups || {};
    const group = (key, items) => {
      const open = filtering || !collapsed[key];
      ul.append(h('li', { class: 'song-group ' + key },
        h('div', { class: 'song-group-row' },
          h('button', {
            class: 'song-group-head' + (open ? ' open' : ''), type: 'button', disabled: !!filtering,
            onclick: () => { prefs.collapsedGroups = { ...collapsed, [key]: !collapsed[key] }; savePrefs(); renderSongList(); },
          }, h('span', { class: 'caret' }, open ? '▾' : '▸'), h('span', { class: 'kind-dot ' + key }), KIND_INFO[key].group, h('span', { class: 'song-group-count' }, String(items.length))),
        )));
      if (!open) return;
      if (!items.length) ul.append(h('li', { class: 'song-empty' }, 'No songs yet'));
      items.forEach((s) => ul.append(item(s)));
    };
    const by = (k) => list.filter((s) => songKind(s) === k);
    for (const k of ['mine', 'library']) {
      const items = by(k);
      if (!filtering || items.length) group(k, items);
    }
  }

  let songListTimer;
  /** While typing a title or artist: a long list is not drawn again for every letter. */
  function renderSongListSoon() {
    clearTimeout(songListTimer);
    songListTimer = setTimeout(() => { renderSongList(); writeAddress(); }, 150);
  }

  // ---------- rendering: main ----------
  function renderAll() {
    renderSongList();
    renderMain();
  }

  function renderTabs() {
    const on = tab === 'allsongs' ? 'songs' : tab;
    document.querySelectorAll('#tabs button').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === on);
      if (b.dataset.tab === on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    $('#settings-btn').classList.toggle('active', on === 'settings');
  }

  // ---------- address and history ----------
  // Every page and song has an address (#/chords, #/song/abc), so Back, reload and bookmarks work.
  function pageAddress() {
    if (tab === 'songs' && current()) return `#/song/${encodeURIComponent(currentId)}${view === 'edit' ? '/edit' : ''}`;
    if (tab === 'home') return '';
    return '#/' + (tab === 'allsongs' ? 'songs' : tab);
  }

  const songInAddress = (hash) => {
    const m = /^#\/song\/([^/]+)(\/edit)?$/.exec(hash);
    if (!m) return null;
    try { return { id: decodeURIComponent(m[1]), edit: !!m[2] }; } catch (e) { return null; }
  };

  /** Points the app at the page an address names. An unknown one is Home; a deleted song is Songs. */
  function readAddress(hash) {
    const at = songInAddress(hash);
    if (at) {
      if (!songs.some((s) => s.id === at.id)) { tab = 'allsongs'; return; }
      if (currentId !== at.id) sheetShift = 0;
      currentId = at.id;
      tab = 'songs';
      view = at.edit ? 'edit' : 'sheet';
      return;
    }
    const name = hash.slice(2);
    if (name === 'songs') tab = 'allsongs';
    else if (hash.startsWith('#/') && name !== 'allsongs' && Object.hasOwn(TAB_TITLES, name) && (name !== 'community' || Community.enabled)) tab = name;
    else tab = 'home';
  }

  let started = false; // the first page is already in the history
  /** Puts the page on screen in the address bar and the window title. y: how far the last page was scrolled. */
  function writeAddress(y) {
    const song = tab === 'songs' ? current() : null;
    const name = song ? song.title || 'Untitled' : TAB_TITLES[tab];
    document.title = tab === 'home' ? APP_NAME : `${name} · ${APP_NAME}`;
    $('#page-title').textContent = tab === 'home' ? APP_NAME : name;
    const now = location.hash;
    const want = pageAddress();
    if (now === want || /^#(song|transfer)=/.test(now)) return;
    const was = songInAddress(now);
    // Sheet and Edit are one page, and Back should not lead to a deleted song.
    const replace = !started || (was && (!songs.some((s) => s.id === was.id) || (song && was.id === song.id)));
    try {
      if (!replace) history.replaceState({ y }, '');
      history[replace ? 'replaceState' : 'pushState'](null, '', location.pathname + location.search + want);
    } catch (e) { /* some browsers refuse this for a page opened from a file */ }
  }

  /** Back, Forward, or an address typed by hand. */
  function followAddress(e) {
    if (/^#song=/.test(location.hash)) { receiveShared(); return; }
    closeModal();
    showMenu(false);
    readAddress(location.hash);
    renderTabs();
    renderAll();
    $('#main').scrollTop = (e.state && e.state.y) || 0;
  }

  // ---------- menu on small screens ----------
  const smallScreen = window.matchMedia('(max-width: 860px)');

  function showMenu(open) {
    const app = $('.app');
    if (app.classList.contains('menu-open') === open) return;
    app.classList.toggle('menu-open', open);
    $('#menu-btn').setAttribute('aria-expanded', String(open));
    $('#main').inert = open;
    if (open) ($('#tabs .active') || $('#brand')).focus({ preventScroll: true });
    else if ($('#sidebar').contains(document.activeElement)) $('#menu-btn').focus();
  }

  function setTab(t) {
    tab = t;
    closeModal();
    showMenu(false);
    renderTabs();
    renderMain();
    $('#main').scrollTop = 0;
  }

  /** How songs open: the sheet (default) or the editor, from Settings. */
  const openView = () => (prefs.openView === 'edit' ? 'edit' : 'sheet');

  /** Draws the page again without moving it. */
  function renderInPlace() {
    const main = $('#main');
    const y = main.scrollTop;
    renderMain();
    main.scrollTop = y;
  }

  function openSong(id) {
    view = openView();
    selectSong(id);
  }

  function renderMain() {
    clearTimeout(refreshTimer);
    closePopover();
    stopTuningPlay();
    stopDrill();
    stopPattern();
    destroyNotation();
    const main = $('#main');
    writeAddress(main.scrollTop);
    main.innerHTML = '';
    $('#tuning-names').replaceChildren(...[...TUNINGS.map((t) => t.name), ...library.tunings.map((t) => t.name)].map((n) => h('option', { value: n })));
    if (tab !== 'songs') {
      main.append(h('div', { class: 'toolbar' },
        h('span', { class: 'hub-crumb' }, TAB_TITLES[tab]),
        metronomeWidget(null),
        h('span', { class: 'spacer' }),
        h('span', { id: 'save-status', class: 'tool-label' })));
      const pages = { allsongs: renderSongsPage, home: renderHome, chords: renderChordBook, progressions: renderProgressions, tunings: renderTunings, scales: renderScales, warmups: renderWarmups, theory: renderTheory, tone: renderToneHub, community: renderCommunity, settings: renderSettings };
      main.append(pages[tab]());
      if (tab === 'tunings' && focusTuning) {
        queueMicrotask(() => {
          const el = document.querySelector('.tuning-card.focus');
          if (el) el.scrollIntoView({ block: 'center' });
        });
      }
      return;
    }
    const song = current();
    if (!song) {
      main.append(h('div', { class: 'empty' }, h('p', null, 'No song selected.'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => newSong() }, '+ Add song'),
        h('button', { class: 'btn', type: 'button', onclick: () => addArtist() }, '+ Add artist')));
      return;
    }
    main.append(renderToolbar(song));
    main.append(view === 'sheet' ? renderSheet(song) : renderEditor(song));
  }

  function renderToolbar(song) {
    const seg = (v, label) =>
      h('button', { type: 'button', class: view === v ? 'active' : '', onclick: () => { view = v; renderMain(); } }, label);
    return h('div', { class: 'toolbar' },
      h('button', { class: 'btn small dark back-btn', type: 'button', title: 'All songs', 'aria-label': 'All songs', onclick: () => setTab('allsongs') }, '← ', h('span', { class: 'back-word' }, 'Songs')),
      h('div', { class: 'seg' }, seg('edit', 'Edit'), seg('sheet', 'Sheet')),
      metronomeWidget(song),
      view === 'sheet' ? transposeBar(song) : null,
      h('span', { class: 'spacer' }),
      h('span', { id: 'save-status', class: 'tool-label' }),
      songActions(song));
  }

  /** Share, Print and Delete: a row of buttons, or on small screens a ⋯ menu. */
  function songActions(song) {
    const act = (fn) => () => { open(false); fn(); };
    const more = h('button', { class: 'btn small dark song-more', type: 'button', title: 'More', 'aria-haspopup': 'true', 'aria-expanded': 'false', onclick: () => open(!box.classList.contains('open')) }, '⋯');
    const box = h('div', { class: 'song-actions' }, more, h('div', { class: 'song-menu' },
      h('button', { class: 'btn small dark', type: 'button', title: 'Send this song to someone', onclick: act(() => shareSong(song)) }, 'Share'),
      h('button', { class: 'btn small dark', type: 'button', onclick: act(printSheet) }, 'Print'),
      h('button', { class: 'btn small dark danger', type: 'button', onclick: act(() => deleteSong(song)) }, 'Delete song')));
    const outside = (e) => { if (!box.contains(e.target)) open(false); };
    function open(on) {
      box.classList.toggle('open', on);
      more.setAttribute('aria-expanded', String(on));
      document[on ? 'addEventListener' : 'removeEventListener']('pointerdown', outside);
    }
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && box.classList.contains('open')) { open(false); more.focus(); } });
    return box;
  }

  function boxLabel(text, color) {
    return h('h2', { class: `box-label ${color}` }, text);
  }

  function field(label, input) {
    return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
  }

  // ---------- info board ----------
  // The yellow INFO note at the top of a song: tempo player, time signature,
  // tuning and capo, each with a small diagram. editable = the Edit view.

  /** How to count a bar: [label, strong?] per eighth or beat. */
  function countFor(sig) {
    const [n, d] = sig.split('/').map(Number);
    if (d === 8) {
      const groups = n === 7 ? [2, 2, 3] : Array.from({ length: n / 3 }, () => 3);
      const out = [];
      let k = 1;
      for (const g of groups) for (let i = 0; i < g; i++) out.push([String(k++), i === 0]);
      return out;
    }
    const out = [];
    for (let i = 1; i <= n; i++) out.push([String(i), true], ['&', false]);
    return out;
  }

  function timeSigInfo(sig) {
    const [n, d] = sig.split('/').map(Number);
    if (d === 8 && n % 3 === 0) return `${n / 3} big beats per bar, each split into 3`;
    if (n === 7 && d === 8) return '7 quick counts: 2 + 2 + 3';
    return `${n} beats per bar, the quarter note gets the beat`;
  }

  function capoSVG(capo) {
    const frets = Math.max(5, capo + 1);
    const w = 150, hgt = 64, left = 10, top = 8, fw = (w - left - 6) / frets, sh = (hgt - top - 14) / 5;
    let svg = `<svg viewBox="0 0 ${w} ${hgt}" width="${w}" height="${hgt}" aria-hidden="true">`;
    svg += `<rect x="${left - 3}" y="${top - 1}" width="4" height="${sh * 5 + 2}" fill="#1b1b1d"/>`;
    for (let f = 1; f <= frets; f++) svg += `<line x1="${left + f * fw}" y1="${top}" x2="${left + f * fw}" y2="${top + sh * 5}" stroke="#7a6f4f" stroke-width="1"/>`;
    for (let s = 0; s < 6; s++) svg += `<line x1="${left}" y1="${top + s * sh}" x2="${w - 6}" y2="${top + s * sh}" stroke="#1b1b1d" stroke-width="${1 + (5 - s) * 0.18}"/>`;
    for (const f of [3, 5, 7, 9, 12]) if (f <= frets) svg += `<circle cx="${left + (f - 0.5) * fw}" cy="${top + sh * 2.5}" r="2.2" fill="#b9ab7a"/>`;
    if (capo > 0) {
      const x = left + (capo - 0.28) * fw;
      svg += `<rect x="${x - 4}" y="${top - 5}" width="8" height="${sh * 5 + 10}" rx="4" fill="#d9558f"/>`;
    }
    for (let f = 1; f <= frets; f++) svg += `<text x="${left + (f - 0.5) * fw}" y="${hgt - 1}" text-anchor="middle" font-size="9" fill="#6b6247">${f}</text>`;
    return svg + '</svg>';
  }

  function refreshBeatDots() {
    const n = metroBeats();
    document.querySelectorAll('.metro-dots').forEach((c) => {
      if (c.children.length !== n) c.replaceChildren(...Array.from({ length: n }, (_, i) => h('span', { class: 'metro-dot' + (i === 0 ? ' first' : '') })));
    });
  }

  function infoBoard(song, editable) {
    const pcs = parseTuning(song.tuning);
    const tile = (cls, label, ...kids) => h('div', { class: 'info-tile ' + cls }, h('div', { class: 'info-label' }, label), kids);

    // tempo player
    const tempo = tile('tempo', 'Tempo',
      h('div', { class: 'tempo-main' },
        h('button', { class: 'metro-play big' + (metro.timer ? ' on' : ''), type: 'button', title: 'Start or stop the click', onclick: () => (metro.timer ? stopMetro() : startMetro()) }, metro.timer ? '■' : '▶'),
        h('div', { class: 'tempo-num' },
          h('input', { class: 'metro-bpm info-bpm', type: 'number', min: 20, max: 300, value: shownBpm(), placeholder: '—', title: "This song's tempo", onchange: typeBpm }),
          h('span', { class: 'tempo-unit' }, 'bpm'))),
      h('span', { class: 'metro-dots big' }, Array.from({ length: metroBeats() }, (_, i) => h('span', { class: 'metro-dot' + (i === 0 ? ' first' : '') }))),
      h('div', { class: 'tempo-tools' },
        h('button', { class: 'btn small', type: 'button', title: 'Slower', onclick: () => setBpm(metroBpm() - 5) }, '−5'),
        h('button', { class: 'btn small', type: 'button', title: 'Faster', onclick: () => setBpm(metroBpm() + 5) }, '+5'),
        h('button', { class: 'btn small', type: 'button', title: 'Tap along with the song to set the tempo', onclick: tapTempo }, 'Tap')));

    // time signature
    const countRow = h('div', { class: 'count-row' });
    const sigNum = h('div', { class: 'sig-stack' });
    const sigHint = h('div', { class: 'info-hint' });
    const drawSig = () => {
      if (!song.timeSig) {
        sigNum.replaceChildren(editable ? '' : '—');
        countRow.replaceChildren();
        sigHint.textContent = '';
        return;
      }
      const [n, d] = song.timeSig.split('/');
      sigNum.replaceChildren(h('span', null, n), h('span', null, d));
      countRow.replaceChildren(...countFor(song.timeSig).map(([t, strong], i) => h('span', { class: 'count' + (strong ? ' strong' : '') + (i === 0 ? ' one' : '') }, t)));
      sigHint.textContent = timeSigInfo(song.timeSig);
    };
    drawSig();
    const time = tile('time', 'Time',
      h('div', { class: 'time-main' }, sigNum,
        editable ? h('select', { class: 'info-select', value: song.timeSig, title: 'Time signature', onchange: (e) => { song.timeSig = e.target.value; save(); drawSig(); refreshBeatDots(); } }, h('option', { value: '' }, '—'), TIME_SIGS.map((t) => h('option', { value: t }, t))) : null),
      countRow, sigHint);

    // tuning
    const tuningBody = h('div', { class: 'tuning-body' });
    const drawTuning = () => {
      if (!song.tuning.trim()) {
        tuningBody.replaceChildren(editable ? '' : h('div', { class: 'tuning-name' }, '—'));
        return;
      }
      const p = parseTuning(song.tuning);
      if (!p) {
        tuningBody.replaceChildren(h('div', { class: 'info-hint' }, `"${song.tuning}" (write six notes to see the strings)`));
        return;
      }
      const pills = p.map((x, i) => h('button', { class: 'tstring' + (x !== STANDARD_TUNING[i] ? ' changed' : ''), type: 'button', title: `Play string ${6 - i}`, onclick: () => playString(p, i) }, PREFERRED_NAMES[x]));
      const name = tuningNameFor(p) || tuningLabel(p);
      tuningBody.replaceChildren(
        // In Edit the name is already in the box above.
        h('div', { class: 'tuning-name' }, editable && name.toLowerCase() === song.tuning.trim().toLowerCase() ? null : name, playButton((btn) => playTuning(p, pills, btn), 'Play each string, then all together')),
        h('div', { class: 'tuning-strings' }, pills));
    };
    drawTuning();
    const tuning = tile('tuning', 'Tuning',
      editable ? h('input', { class: 'info-input', list: 'tuning-names', value: song.tuning, placeholder: 'e.g. Standard', oninput: (e) => { song.tuning = e.target.value; save(); drawTuning(); } }) : null,
      tuningBody,
      h('button', { class: 'sticky-link small', type: 'button', title: 'See this tuning and other songs in it', onclick: () => goToTuning(song) }, 'tuner & more ↗'));

    // capo and key
    const capoPic = h('div', { class: 'capo-pic' });
    const capoText = h('div', { class: 'info-hint' });
    const drawCapo = () => {
      capoPic.innerHTML = capoSVG(song.capo);
      const shapes = song.key && song.capo > 0 ? transposeChord(song.key.trim().split(/\s+/)[0], -song.capo) : '';
      capoText.textContent = song.capo > 0
        ? `Capo on fret ${song.capo}.` + (shapes && shapes !== song.key ? ` Play ${shapes} shapes to sound in ${song.key}.` : '')
        : song.capo == null ? '' : 'No capo.';
    };
    drawCapo();
    const capo = tile('capo', 'Capo & key',
      h('div', { class: 'capo-main' },
        h('div', { class: 'key-big' }, h('span', { class: 'info-k' }, 'key'),
          editable ? h('input', { class: 'info-input key-in', list: 'key-names', value: song.key, placeholder: '—', oninput: (e) => { song.key = e.target.value; save(); drawCapo(); } }) : h('b', null, song.key || '—')),
        h('div', { class: 'key-big' }, h('span', { class: 'info-k' }, 'capo'),
          editable ? h('input', { class: 'info-input capo-in', type: 'number', min: 0, max: 12, value: song.capo, placeholder: '—', oninput: (e) => { song.capo = e.target.value.trim() === '' ? null : Math.max(0, Math.min(12, num(e.target.value, 0))); save(); drawCapo(); } }) : h('b', null, song.capo > 0 ? String(song.capo) : '—'))),
      capoPic, capoText,
      h('button', { class: 'sticky-link small', type: 'button', title: 'See the scales for this key on the neck', onclick: () => goToScale(song) }, 'scales for this key ↗'));

    // guitar and genre
    const meta = h('div', { class: 'info-meta' },
      h('span', { class: 'info-k' }, 'guitar'),
      editable
        ? h('select', { class: 'info-select', 'aria-label': 'Guitar', value: song.instrument, onchange: (e) => { song.instrument = e.target.value; save(); renderSongList(); renderTonesCard(song); } }, h('option', { value: '' }, '—'), Object.entries(GUITAR_TYPES).map(([v, label]) => h('option', { value: v }, label)))
        : h('b', null, GUITAR_TYPES[song.instrument] || '—'),
      h('span', { class: 'info-k' }, 'genre'),
      editable
        ? genreSelect(song)
        : h('b', null, song.genre || '—'));

    return h('section', { class: 'info-board' },
      h('div', { class: 'sticky-title' }, 'INFO'),
      h('div', { class: 'info-grid' }, tempo, time, tuning, capo),
      meta);
  }

  /** Shrinks the title input so long titles stay visible. */
  function fitTitle(input) {
    const n = input.value.length;
    input.style.fontSize = n > 30 ? '30px' : n > 22 ? '38px' : n > 16 ? '46px' : '';
    return input;
  }

  function renderEditor(song) {
    const cur = currentTrack(song);
    const page = h('article', { class: 'page' });
    appendAll(page, 
      h('header', { class: 'page-head' },
        h('div', { class: 'page-title' },
          fitTitle(h('input', { class: 'title-input', value: song.title, placeholder: 'Song title', oninput: (e) => { song.title = e.target.value; fitTitle(e.target); save(); renderSongListSoon(); } })),
          h('div', { class: 'by-line' }, 'by ',
            h('input', { class: 'artist-input', value: song.artist, placeholder: 'artist', oninput: (e) => { song.artist = e.target.value; save(); renderSongListSoon(); } })),
          songKind(song) === 'mine' ? null : h('div', { class: 'album-line' }, 'from ',
            h('input', { class: 'album-input', value: song.album, placeholder: 'album', 'aria-label': 'Album', oninput: (e) => { song.album = e.target.value; save(); } })),
          kindRow(song),
          statusRow(song)),
        null),
      infoBoard(song, true),
      chartOffer(song),
      // Lessons and recordings are for learning songs, not for writing your own.
      songKind(song) === 'mine' ? null : h('section', { id: 'links-card', class: 'block' }),
      h('section', { id: 'tones-card', class: 'block' }),
      trackBar(song, true),
      cur
        ? renderTrackView(song, cur, true)
        : h('div', { class: 'rhythm-view' },
            h('section', { id: 'chords-card', class: 'block' }),
            h('section', { id: 'patterns-card', class: 'block' }),
            h('section', { id: 'sections-card', class: 'block' })),
      h('section', { class: 'block' },
        boxLabel(songKind(song) === 'mine' ? 'Ideas' : 'Notes', 'purple'),
        h('textarea', { class: 'notes', rows: 3, value: song.notes, placeholder: songKind(song) === 'mine' ? 'Lyric scraps, melody ideas, what to try next…' : 'Feel, picking, where you learned it, things to remember…', oninput: (e) => { song.notes = e.target.value; save(); } })));
    queueMicrotask(() => {
      renderLinksCard(song);
      if (cur) return renderTonesCard(song);
      renderChordsCard(song);
      renderPatternsCard(song);
      renderTonesCard(song);
      renderSectionsCard(song);
    });
    return page;
  }

  function blockHead(label, color, hint, ...actions) {
    return h('div', { class: 'block-head' },
      boxLabel(label, color),
      h('span', { class: 'spacer' }),
      actions);
  }

  function renderChordsCard(song) {
    const card = $('#chords-card');
    if (!card) return;
    card.innerHTML = '';
    card.append(blockHead('Chords', 'green', 'Chords from your sections show up here. Click one to draw your own fingering.',
      h('button', { class: 'btn small', type: 'button', onclick: () => openChordEditor(song, '') }, '+ Add chord')));
    const names = songChordNames(song);
    const grid = h('div', { class: 'chord-grid' });
    if (!names.length) grid.append(h('p', { class: 'muted' }, 'No chords yet. Type some into a section below, or add one here.'));
    for (const n of names) grid.append(chordTile(song, n, true));
    card.append(grid);
  }

  let chordsTimer;
  function scheduleChordsRefresh(song) {
    clearTimeout(chordsTimer);
    chordsTimer = setTimeout(() => renderChordsCard(song), 350);
  }

  function renderPatternsCard(song) {
    const card = $('#patterns-card');
    if (!card) return;
    card.innerHTML = '';
    const metro = h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: prefs.metronome, onchange: (e) => { prefs.metronome = e.target.checked; savePrefs(); } }),
      ' click track');
    card.append(blockHead('Strumming', 'blue', 'Type D for down, U for up, X for a mute. A space is a skipped strum.', metro,
      h('button', { class: 'btn small', type: 'button', onclick: () => addPattern(song) }, '+ Add pattern')));
    const list = h('div', { class: 'pattern-list' });
    if (!song.patterns.length) list.append(h('p', { class: 'muted' }, 'No patterns yet.'));
    for (const p of song.patterns) list.append(patternRow(song, p));
    card.append(list);
    updatePlayButtons();
  }

  function patternRow(song, p) {
    const arrows = h('div', { class: 'arrow-wrap' }, arrowRow(p.text));
    return h('div', { class: 'pattern', 'data-pid': p.id },
      h('div', { class: 'pattern-head' },
        h('input', { class: 'pattern-name', value: p.name, placeholder: 'Pattern name', oninput: (e) => { p.name = e.target.value; save(); refreshPatternSelects(song); } }),
        h('input', {
          class: 'strum-input', value: p.text, placeholder: 'D DU UDU', spellcheck: false, autocomplete: 'off',
          oninput: (e) => { p.text = e.target.value; save(); arrows.replaceChildren(arrowRow(p.text)); refreshSectionStrums(song); },
        }),
        h('button', { class: 'btn small play-btn', type: 'button', onclick: () => (player.timer && player.patternId === p.id ? stopPattern() : startPattern(song, p.id)) }, '▶ Play'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => deletePattern(song, p) }, 'Delete')),
      arrows);
  }

  /** Big arrows for a typed pattern. */
  function arrowRow(text) {
    const strums = parseStrum(text);
    if (!strums.length) return h('div', { class: 'arrow-row empty' }, 'Type a pattern like DDDUDU');
    return h('div', { class: 'arrow-row' },
      strums.map((v, i) => h('span', { class: 'arrow-cell' + (v ? ' s-' + v : ' skip'), 'data-i': String(i) }, SYMBOL[v] || '·')));
  }

  function miniStrum(song, p) {
    return h('span', { class: 'mini-strum' },
      parseStrum(p.text).map((v) => h('span', { class: 'mini-slot' + (v ? ' s-' + v : '') }, SYMBOL[v] || '·')));
  }

  function addPattern(song) {
    const p = { id: uid(), name: `Pattern ${song.patterns.length + 1}`, text: '' };
    song.patterns.push(p);
    // Sections written before the song had any pattern use the first one.
    if (song.patterns.length === 1) for (const s of song.sections) s.patternId = s.patternId || p.id;
    save();
    renderPatternsCard(song);
    refreshPatternSelects(song);
    const input = document.querySelector(`.pattern[data-pid="${p.id}"] .strum-input`);
    if (input) input.focus();
  }

  function deletePattern(song, p) {
    const users = song.sections.filter((s) => s.patternId === p.id);
    askConfirm({ need: users.length > 0, title: 'Delete pattern?', message: `"${p.name || 'This pattern'}" is used by ${users.length} section(s). Delete it anyway?` }, () => {
      if (player.patternId === p.id) stopPattern();
      const at = song.patterns.indexOf(p);
      song.patterns = song.patterns.filter((x) => x !== p);
      users.forEach((s) => (s.patternId = ''));
      save();
      renderPatternsCard(song);
      refreshPatternSelects(song);
      offerUndo('the pattern', () => song.patterns, p, at, () => { users.forEach((s) => { s.patternId = s.patternId || p.id; }); songChanged(song); });
    });
  }

  // ---------- sections ----------
  /** play(name) is optional; with it, chord names become buttons that sound the chord. */
  function barsView(text, play) {
    const rows = parseProgression(text);
    if (!rows.length) return h('div', { class: 'bars-empty' }, 'No chords yet');
    return h('div', { class: 'bars' },
      rows.map((row) =>
        h('div', { class: 'bar-row' },
          row.map((bar) => h('div', { class: 'bar' }, bar.map((c) => (isChord(c) && play
            ? h('button', { class: 'bar-chord playable', type: 'button', title: `Hear ${c}`, onclick: () => play(c) }, c)
            : h('span', { class: isChord(c) ? 'bar-chord' : 'bar-text' }, c))))))));
  }

  function patternOptions(song) {
    return [h('option', { value: '' }, '— none —'), ...song.patterns.map((p) => h('option', { value: p.id }, p.name || 'Untitled pattern'))];
  }

  function refreshPatternSelects(song) {
    document.querySelectorAll('.section[data-sid]').forEach((el) => {
      const s = song.sections.find((x) => x.id === el.dataset.sid);
      const sel = el.querySelector('.pattern-select');
      if (!s || !sel) return;
      sel.replaceChildren(...patternOptions(song));
      sel.value = s.patternId || '';
      if (el._updateStrum) el._updateStrum();
    });
  }

  function refreshSectionStrums() {
    document.querySelectorAll('.section[data-sid]').forEach((el) => el._updateStrum && el._updateStrum());
  }

  function renderSectionsCard(song) {
    const card = $('#sections-card');
    if (!card) return;
    card.innerHTML = '';
    card.append(blockHead('Song', 'pink', 'Type chords with | between bars and spaces for two chords in one bar. A new line starts a new row.'));
    const list = h('div', { class: 'section-list' });
    if (!song.sections.length) list.append(h('p', { class: 'muted' }, 'Add a section to start.'));
    song.sections.forEach((s, idx) => list.append(sectionCard(song, s, idx)));
    card.append(list,
      h('div', { class: 'add-row' },
        ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Outro'].map((n) =>
          h('button', { class: 'btn small', type: 'button', onclick: () => addSection(song, n) }, '+ ' + n))));
  }

  function iconBtn(sym, title, disabled, fn) {
    return h('button', { class: 'icon-btn', type: 'button', title, disabled, onclick: fn }, sym);
  }

  function sectionCard(song, s, idx) {
    const preview = h('div', { class: 'bars-wrap' });
    const strumInfo = h('div', { class: 'strum-info' });
    const updatePreview = () => preview.replaceChildren(barsView(s.progression, (c) => playChordName(song, c)));
    const updateStrum = () => {
      const p = song.patterns.find((x) => x.id === s.patternId);
      strumInfo.replaceChildren(p ? miniStrum(song, p) : h('span', { class: 'muted' }, ''));
    };
    const sel = h('select', { class: 'pattern-select mini-select', value: s.patternId || '', onchange: (e) => { s.patternId = e.target.value; save(); updateStrum(); } }, patternOptions(song));
    const el = h('div', { class: 'section', 'data-sid': s.id },
      h('div', { class: 'section-head' },
        h('input', { class: 'section-name', list: 'section-names', value: s.name, placeholder: 'Section', oninput: (e) => { s.name = e.target.value; save(); } }),
        h('label', { class: 'repeat', title: 'How many times' }, '×',
          h('input', { type: 'number', min: 1, max: 64, value: s.repeat, oninput: (e) => { s.repeat = Math.max(1, num(e.target.value, 1)); save(); } })),
        h('label', { class: 'strum-label' }, 'strum ', sel),
        strumInfo,
        song.tones.length || song.sections.some((x) => x.toneId)
          ? h('label', { class: 'strum-label' }, 'tone ',
              h('select', { class: 'tone-select mini-select', value: s.toneId || '', onchange: (e) => { s.toneId = e.target.value; save(); } }, toneOptions(song)))
          : null,
        h('span', { class: 'spacer' }),
        sectionTime(song, s, true),
        h('button', { class: 'btn small section-play', type: 'button', title: 'Play this section at the song tempo', onclick: (e) => playSection(song, s, preview, e.currentTarget) }, '▶ Play'),
        iconBtn('↑', 'Move up', idx === 0, () => moveSection(song, idx, -1)),
        iconBtn('↓', 'Move down', idx === song.sections.length - 1, () => moveSection(song, idx, 1)),
        iconBtn('♡', 'Save this progression to Progressions', false, () => saveSectionProgression(song, s)),
        iconBtn('⧉', 'Duplicate', false, () => dupSection(song, idx)),
        iconBtn('✕', 'Delete section', false, () => delSection(song, idx))),
      h('div', { class: 'section-body' },
        h('div', { class: 'col' },
          h('textarea', {
            class: 'progression', rows: 2, spellcheck: false, placeholder: 'E | Amaj7 | E | Amaj7',
            value: s.progression,
            oninput: (e) => { s.progression = e.target.value; save(); updatePreview(); scheduleChordsRefresh(song); },
          }),
          preview),
        h('textarea', { class: 'lyrics', rows: 3, placeholder: 'Lyrics. Put chords in brackets: [G]Here comes the [C]sun', value: s.lyrics, oninput: (e) => { s.lyrics = e.target.value; save(); scheduleChordsRefresh(song); } })));
    el._updateStrum = updateStrum;
    updatePreview();
    updateStrum();
    return el;
  }

  function addSection(song, name) {
    const last = song.sections[song.sections.length - 1];
    const s = {
      id: uid(),
      name,
      progression: '',
      patternId: (last && last.patternId) || (song.patterns[0] && song.patterns[0].id) || '',
      toneId: (last && last.toneId) || '',
      repeat: 1,
      lyrics: '',
    };
    song.sections.push(s);
    save();
    renderSectionsCard(song);
    const ta = document.querySelector(`.section[data-sid="${s.id}"] .progression`);
    if (ta) { ta.focus(); ta.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' }); }
  }

  function moveSection(song, idx, d) {
    const j = idx + d;
    if (j < 0 || j >= song.sections.length) return;
    [song.sections[idx], song.sections[j]] = [song.sections[j], song.sections[idx]];
    save();
    renderSectionsCard(song);
  }

  function dupSection(song, idx) {
    const copy = { ...song.sections[idx], id: uid() };
    song.sections.splice(idx + 1, 0, copy);
    save();
    renderSectionsCard(song);
  }

  function delSection(song, idx) {
    const s = song.sections[idx];
    askConfirm({ need: !!(s.progression.trim() || s.lyrics.trim()), title: 'Delete section?', message: `Delete the "${s.name || 'untitled'}" section?` }, () => {
      const i = song.sections.indexOf(s);
      if (i >= 0) song.sections.splice(i, 1);
      save();
      renderSectionsCard(song);
      scheduleChordsRefresh(song);
      offerUndo('the section', () => song.sections, s, i, () => songChanged(song));
    });
  }

  // ---------- playing a section ----------
  /** Eighth notes in one bar of the song's time signature (6/8 -> 6, 4/4 -> 8). */
  function eighthsPerBar(song) {
    const [n, d] = (song.timeSig || DEFAULT_TIME_SIG).split('/').map(Number);
    return Math.max(2, d === 8 ? n : n * 2);
  }

  /** The chords a section plays: its progression, or else the [chords] in its lyrics, one per bar. */
  function sectionChordText(s) {
    if (chordsIn(s.progression).length) return s.progression;
    return lyricChords(s.lyrics).join(' | ');
  }

  /** Plays a section's chords with its strum pattern at the song's tempo, repeats included. */
  function playSection(song, s, barsEl, btn, shift = 0) {
    const p = song.patterns.find((x) => x.id === s.patternId);
    const steps = p ? parseStrum(p.text).map((v) => (v === 'x' ? '' : v)) : [];
    const text = transposeFor(song, sectionChordText(s), shift);
    playProgression(text, barsEl, btn, {
      bpm: Math.max(30, Math.min(260, num(song.bpm, DEFAULT_BPM))),
      eighths: eighthsPerBar(song),
      steps: steps.some(Boolean) ? steps : null,
      strum: 'beats',
      repeat: s.repeat,
      loop: false,
      click: false,
      shape: (name) => { const sh = shapeFor(song, name) || drillShape(name); return sh ? sh.frets : null; },
      tuning: songSoundTuning(song),
      capo: song.capo || 0,
    });
  }

  function sectionPlayButton(song, s, barsEl, shift = 0) {
    return h('button', { class: 'btn small section-play', type: 'button', title: 'Play this section at the song tempo', onclick: (e) => playSection(song, s, barsEl, e.currentTarget, shift) }, '▶ Play');
  }

  // ---------- transpose (sheet view) ----------
  // The sheet can show a song in another key without changing it; "Save in this key"
  // rewrites the song. sheetShift is in semitones and resets when another song opens.
  let sheetShift = 0;

  /** The song's key moved by shift half steps, spelled the usual way (Ebm, not D#m). */
  function shiftedKey(song, shift) {
    const k = (song.key || '').trim();
    if (!k) return '';
    const sharp = transposeText(k, shift, false);
    return keyPrefersFlats(sharp) ? transposeText(k, shift, true) : sharp;
  }

  /** Transposes chord text for display. Chords are capo shapes, so their spelling
   *  follows the shape key (the sounding key minus the capo). */
  function transposeFor(song, text, shift) {
    if (!shift) return text;
    const k = (song.key || '').trim();
    const flats = k ? keyPrefersFlats(transposeText(k, shift - (song.capo || 0), false)) === true : false;
    return transposeText(text, shift, flats);
  }

  function transposeLyrics(song, text, shift) {
    if (!shift) return text;
    return (text || '').replace(/\[([^\]]+)\]/g, (m, c) => (isChord(c.trim()) ? '[' + transposeFor(song, c.trim(), shift) + ']' : m));
  }

  /** Capo that gives the transposed sound with the song's original shapes, or null. */
  function capoHint(song, shift) {
    const c = (song.capo || 0) + shift;
    return c >= 0 && c <= 9 ? c : null;
  }

  function transposeBar(song) {
    const set = (v, title) => {
      sheetShift = Math.max(-11, Math.min(11, v));
      renderInPlace();
      const again = document.querySelector(`.transpose [title="${title}"]`);
      if (again) again.focus(); // so the key can be pressed again
    };
    const key = song.key ? shiftedKey(song, sheetShift) : '';
    return h('div', { class: 'seg transpose', title: 'Show the song in another key' },
      h('button', { type: 'button', title: 'Down a half step', onclick: (e) => set(sheetShift - 1, e.currentTarget.title) }, '−'),
      h('span', { class: 'transpose-label' }, sheetShift ? `${sheetShift > 0 ? '+' : ''}${sheetShift}${key ? ' · ' + key : ''}` : 'Transpose'),
      h('button', { type: 'button', title: 'Up a half step', onclick: (e) => set(sheetShift + 1, e.currentTarget.title) }, '+'));
  }

  /** Banner on a transposed sheet: the capo alternative and a way to keep the new key. */
  function transposeNote(song) {
    if (!sheetShift) return null;
    const c = capoHint(song, sheetShift);
    const was = song.key ? ` from ${song.key}` : '';
    return h('div', { class: 'banner transpose-note' },
      h('span', null, `Showing ${sheetShift > 0 ? 'up' : 'down'} ${Math.abs(sheetShift)} half step${Math.abs(sheetShift) > 1 ? 's' : ''}${was}.`,
        c != null && c !== (song.capo || 0) ? ` Same sound: the original shapes with ${c ? 'capo ' + c : 'no capo'}.` : ''),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small', type: 'button', onclick: () => { sheetShift = 0; renderInPlace(); } }, 'Reset'),
      h('button', { class: 'btn small primary', type: 'button', onclick: () => saveTransposed(song) }, 'Save in this key'));
  }

  function saveTransposed(song) {
    const shift = sheetShift;
    const drawn = Object.keys(song.chords).length;
    askConfirm({
      title: 'Save in this key?',
      message: `Rewrite the chords of "${song.title || 'Untitled'}" ${shift > 0 ? 'up' : 'down'} ${Math.abs(shift)} half step${Math.abs(shift) > 1 ? 's' : ''}?` + (drawn ? ' Your own chord drawings are for the old chords, so they are removed.' : ''),
      ok: 'Save', danger: false,
    }, () => {
      for (const sec of song.sections) {
        sec.progression = transposeFor(song, sec.progression, shift);
        sec.lyrics = transposeLyrics(song, sec.lyrics, shift);
      }
      if (song.key) song.key = shiftedKey(song, shift);
      song.chords = {};
      sheetShift = 0;
      save();
      renderAll();
    });
  }

  // ---------- chords in lyrics ----------
  /** Chord names written in brackets in lyrics: "[G]Hello [D/F#]there". */
  function lyricChords(text) {
    const out = [];
    for (const m of (text || '').matchAll(/\[([^\]]+)\]/g)) if (isChord(m[1].trim())) out.push(m[1].trim());
    return out;
  }

  /** Lyrics with [chord] marks drawn as chord names above the words. */
  function lyricsView(text, play) {
    if (!/\[[^\]]+\]/.test(text)) return h('pre', { class: 'sheet-lyrics' }, text);
    return h('div', { class: 'sheet-lyrics chord-lyrics' }, text.split('\n').map((line) => {
      if (!/\[[^\]]+\]/.test(line)) return h('div', { class: 'ly-line plain' }, line || '\u00a0');
      const parts = line.split(/\[([^\]]+)\]/);
      const segs = [];
      if (parts[0]) segs.push(h('span', { class: 'ly-seg' }, h('span', { class: 'ly-chord' }, '\u00a0'), h('span', { class: 'ly-text' }, parts[0])));
      for (let i = 1; i < parts.length; i += 2) {
        const name = parts[i].trim();
        const words = parts[i + 1] || '';
        const chord = isChord(name) && play
          ? h('button', { class: 'ly-chord playable', type: 'button', title: `Hear ${name}`, onclick: () => play(name) }, name)
          : h('span', { class: 'ly-chord' }, name);
        segs.push(h('span', { class: 'ly-seg' }, chord, h('span', { class: 'ly-text' }, words || '\u00a0')));
      }
      return h('div', { class: 'ly-line' }, segs);
    }));
  }

  // ---------- sheet view ----------
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const scrollToEl = (el) => { if (el) el.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' }); };

  function renderSheet(song) {
    const cur = currentTrack(song);
    const shift = sheetShift;
    const names = [...new Set(songChordNames(song).map((n) => transposeFor(song, n, shift)))];
    const written = song.patterns.filter((p) => parseStrum(p.text).some(Boolean));
    const used = written.filter((p) => song.sections.some((s) => s.patternId === p.id));
    const patterns = used.length ? used : written;
    return h('article', { class: 'page sheet' },
      h('header', { class: 'page-head' },
        h('div', { class: 'page-title' },
          h('h1', { class: 'title-text' }, song.title || 'Untitled'),
          song.artist ? h('div', { class: 'by-line' }, 'by ', h('span', { class: 'artist-text' }, song.artist)) : null,
          song.album && songKind(song) !== 'mine' ? h('div', { class: 'album-line' }, `from ${song.album}`) : null,
          statusRow(song)),
        null),
      infoBoard(song, false),
      chartOffer(song),
      transposeNote(song),
      versionsButton(song),
      song.sections.length
        ? h('div', { class: 'structure' }, song.sections.map((s, i) => [i ? h('span', { class: 'arrow' }, '→') : null, cur
            ? h('span', { class: 'structure-item' }, (s.name || 'Section') + (s.repeat > 1 ? ` ×${s.repeat}` : ''))
            : h('button', { class: 'structure-item', type: 'button', title: 'Jump to this section', onclick: () => scrollToEl(document.querySelector(`.sheet-section[data-sid="${s.id}"]`)) }, (s.name || 'Section') + (s.repeat > 1 ? ` ×${s.repeat}` : ''))]))
        : null,
      song.links.length && songKind(song) !== 'mine'
        ? h('section', { class: 'block' }, boxLabel('Listen & Learn', 'red'), h('div', { class: 'link-list' }, song.links.map((l) => linkCard(song, l, false))))
        : null,
      song.tones.length
        ? h('section', { class: 'block' }, boxLabel('Tone', 'teal'), h('div', { class: 'tone-list' }, song.tones.map((t) => toneCard(song, t, false))))
        : null,
      song.tracks.length ? trackBar(song, false) : null,
      cur ? renderTrackView(song, cur, false) : null,
      !cur && !names.length && !patterns.length && !song.sections.some((s) => s.progression.trim() || s.lyrics.trim())
        ? h('section', { class: 'block blank-sheet' },
            h('p', { class: 'blank-title' }, 'Nothing to play yet'),
            h('p', { class: 'muted' }, 'Write some chords and they show up here, ready to play.'),
            h('button', { class: 'btn primary', type: 'button', onclick: () => { view = 'edit'; renderMain(); scrollToEl($('#sections-card')); } }, 'Add chords'))
        : null,
      !cur && names.length ? h('section', { class: 'block' }, boxLabel('Chords', 'green'), h('div', { class: 'chord-grid' }, names.map((n) => chordTile(song, n, false)))) : null,
      !cur && patterns.length
        ? h('section', { class: 'block' }, boxLabel('Strumming', 'blue'),
            patterns.map((p) => h('div', { class: 'pattern sheet-pattern' }, h('div', { class: 'sheet-pattern-name' }, p.name || 'Pattern'), arrowRow(p.text))))
        : null,
      !cur && song.sections.some((s) => s.progression.trim() || s.lyrics.trim())
        ? h('section', { class: 'block' }, boxLabel('Song', 'pink'),
            song.sections.map((s) => {
              const p = song.patterns.find((x) => x.id === s.patternId);
              const bars = barsView(transposeFor(song, s.progression, shift), (c) => playChordName(song, c));
              const lyrics = s.lyrics ? lyricsView(transposeLyrics(song, s.lyrics, shift), (c) => playChordName(song, c)) : null;
              const hasChords = chordsIn(s.progression).length || lyricChords(s.lyrics).length;
              return h('div', { class: 'sheet-section', 'data-sid': s.id },
                h('div', { class: 'sheet-section-head' },
                  h('h3', null, s.name || 'Section'),
                  sectionTime(song, s, false),
                  hasChords ? sectionPlayButton(song, s, chordsIn(s.progression).length ? bars : lyrics || bars, shift) : null,
                  s.repeat > 1 ? h('span', { class: 'times' }, `×${s.repeat}`) : null,
                  p ? h('span', { class: 'sheet-strum' }, p.name ? p.name + ' ' : '', miniStrum(song, p)) : null,
                  (() => { const t = song.tones.find((x) => x.id === s.toneId); return t ? h('span', { class: 'chip tone-chip ' + t.kind }, `tone: ${t.name || 'Tone'}`) : null; })()),
                chordsIn(s.progression).length || !lyricChords(s.lyrics).length ? bars : null,
                lyrics);
            }))
        : null,
      song.notes ? h('section', { class: 'block' }, boxLabel(songKind(song) === 'mine' ? 'Ideas' : 'Notes', 'purple'), h('p', { class: 'sheet-notes' }, song.notes)) : null);
  }

  // ---------- song actions ----------
  function selectSong(id) {
    if (id !== currentId) sheetShift = 0;
    stopPattern();
    closeModal();
    showMenu(false);
    prefs.recent = [id, ...(Array.isArray(prefs.recent) ? prefs.recent : []).filter((x) => x !== id)].slice(0, 12);
    savePrefs();
    if (tab !== 'songs') {
      tab = 'songs';
      renderTabs();
    }
    currentId = id;
    persist();
    renderAll();
    $('#main').scrollTop = 0;
  }

  // ---------- song kinds ----------
  // A song lives in the Song library (songs by artists, preloaded or added by the
  // user) or in My songs (the user's own songwriting). Preloaded songs stay in the library.
  const KIND_INFO = {
    mine: { label: 'My own song', group: 'My songs' },
    library: { label: 'Song library', group: 'Song library' },
  };
  const songKind = (s) => (isStarter(s) ? 'library' : s.kind);

  /** Two-way switch between Song library and My own song. */
  function kindSeg(value, onPick) {
    return h('div', { class: 'seg kind-pick' }, ['library', 'mine'].map((k) => h('button', {
      type: 'button', class: (value === k ? 'active ' : '') + k, onclick: () => onPick(k),
    }, KIND_INFO[k].label)));
  }

  /** In the editor, under the by-line: where the song lives (not for preloaded songs). */
  function kindRow(song) {
    if (isStarter(song)) return null;
    return h('div', { class: 'kind-row' }, kindSeg(song.kind, (k) => {
      if (song.kind === k) return;
      song.kind = k;
      save();
      renderSongList();
      renderMain();
    }));
  }

  // ---------- genres ----------
  const GENRE_NONE = '__none';
  const CUSTOM_GENRE = '__custom';

  /** Built-in, user-added and in-use genres, A–Z. */
  function allGenres() {
    return uniqueSorted([...GENRES, ...library.genres, ...songs.map((s) => s.genre)]);
  }

  /** Genre picker: blank on top, genres A–Z, then "+ Custom genre…". */
  function genreSelect(song) {
    const sel = h('select', { class: 'info-select genre-select', 'aria-label': 'Genre' });
    const fill = () => {
      sel.replaceChildren(
        h('option', { value: '' }, '—'),
        ...allGenres().map((g) => h('option', { value: g }, g)),
        h('option', { value: CUSTOM_GENRE }, '+ Custom genre…'));
      sel.value = song.genre.trim();
    };
    fill();
    sel.addEventListener('change', () => {
      if (sel.value !== CUSTOM_GENRE) {
        song.genre = sel.value;
        save();
        renderSongList();
        return;
      }
      sel.value = song.genre.trim();
      addCustomGenre((g) => { song.genre = g; save(); renderSongList(); fill(); });
    });
    return sel;
  }

  /** Asks for a new genre name, saves it with the user's genres and passes it to done. */
  function addCustomGenre(done) {
    const input = h('input', { class: 'modal-input', placeholder: 'e.g. Shoegaze', autocomplete: 'off' });
    const msg = h('p', { class: 'hint' });
    const add = () => {
      const name = input.value.trim();
      if (!name) { msg.textContent = 'Type a genre name.'; input.focus(); return; }
      const existing = allGenres().find((g) => g.toLowerCase() === name.toLowerCase());
      if (!existing) {
        library.genres.push(name);
        saveLibrary();
      }
      closeModal();
      done(existing || name);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
    openModal('Custom genre',
      h('div', { class: 'modal-body cover-form' }, h('label', null, 'Genre', input), msg),
      [h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: add }, 'Add genre')]);
    setTimeout(() => input.focus(), 0);
  }

  /** A new song with only the given fields; everything else is blank until the user adds it. */
  function blankSong(fields) {
    return normalizeSong(Object.assign({ capo: null, bpm: null, timeSig: '', tuning: '', instrument: '' }, fields));
  }

  /**
   * Suggestions under the Add song boxes. Songs that come with chords show at once; other songs
   * follow after a short pause in typing. Picking one fills in the boxes and remembers what else is
   * known (album, chords, key, tempo) for fields(). Typing something else forgets it again.
   */
  function songSuggestions(title, artist) {
    const list = h('div', { class: 'suggest-list', role: 'group', 'aria-label': 'Matching songs' });
    const note = h('div', { class: 'suggest-note', role: 'status' });
    const el = h('div', { class: 'suggest' }, note, list);
    const MAX = 6;
    let on = true, chosen = null, charts = [], timer, search = new AbortController(), online = [];
    const idOf = (x) => ArtistLookup.songKey(x.title) + '|' + ArtistLookup.artistKey(x.artist);
    const typed = () => ({ title: title.value.trim(), artist: artist.value.trim() });
    loadChartSongs().then((c) => { charts = c; if (!chosen) draw(); }).catch(() => {});

    function local(t) {
      const q = chartKey(t.title), who = ArtistLookup.artistKey(t.artist);
      return charts.filter((c) => c.key.startsWith(q) && (!who || [...c.artists].some((a) => a.startsWith(who))))
        .map((c) => ({ title: c.title, artist: c.artist, album: '', chart: c }));
    }

    function draw() {
      const t = typed();
      if (!on || chosen || t.title.length < 2) { list.replaceChildren(); return; }
      const q = chartKey(t.title), who = ArtistLookup.artistKey(t.artist);
      const starts = (x) => chartKey(x.title).startsWith(q);
      // Covers and remixes are rarely what someone wants to learn; chart songs often are.
      const score = (x) => (chartKey(x.title) === q ? 2 : 0) + (x.chart ? 3 : 0)
        + (who && ArtistLookup.artistKey(x.artist).startsWith(who) ? 4 : 0)
        - (/\b(cover|remix|karaoke|tribute|collage|live)\b/i.test(x.title) ? 4 : 0);
      const found = online.map((x) => ({ ...x, chart: findChart(charts, x.title, x.artist) }));
      // The online result comes first for a song in both, because it knows the album.
      let all = [...found, ...local(t).filter((c) => !found.some((x) => x.chart === c.chart))];
      if (all.some(starts)) all = all.filter(starts);
      const seen = new Set();
      all = all.sort((a, b) => score(b) - score(a)).filter((x) => !seen.has(idOf(x)) && seen.add(idOf(x))).slice(0, MAX);
      const have = new Set(songs.filter((s) => songKind(s) === 'library').map(idOf));
      // Keep the focused suggestion focused when more results arrive.
      const at = [...list.children].indexOf(document.activeElement);
      list.replaceChildren(...all.map((x) => h('button', { class: 'artist-result', type: 'button', onclick: () => choose(x) },
        h('b', null, x.title), h('span', { class: 'hint' }, [x.artist, x.album].filter(Boolean).join(' · ')),
        x.chart ? h('span', { class: 'chip' }, 'has chords') : null,
        have.has(idOf(x)) ? h('span', { class: 'chip' }, 'already added') : null)));
      if (at >= 0 && list.children.length) list.children[Math.min(at, list.children.length - 1)].focus();
    }

    function choose(x) {
      search.abort();
      clearTimeout(timer);
      chosen = x;
      title.value = x.title;
      artist.value = x.artist;
      list.replaceChildren();
      const parts = [x.album && `album (${x.album})`, x.chart && 'chords, key and tempo'].filter(Boolean);
      note.textContent = parts.length ? `Also fills in: ${parts.join('; ')}. You can change anything later.` : '';
      title.focus();
    }

    function typing() {
      if (chosen && idOf(typed()) !== idOf(chosen)) { chosen = null; note.textContent = ''; }
      search.abort();
      clearTimeout(timer);
      online = [];
      draw();
      const t = typed();
      if (!on || chosen || t.title.length < 3) return;
      search = new AbortController();
      const { signal } = search;
      timer = setTimeout(async () => {
        try {
          const found = await ArtistLookup.findSongs(t.title, t.artist, signal);
          if (signal.aborted) return;
          online = found;
          draw();
        } catch (e) { /* offline or busy: typing your own always works */ }
      }, 350);
    }

    for (const box of [title, artist]) {
      box.addEventListener('input', typing);
      box.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' && list.firstChild) { e.preventDefault(); list.firstChild.focus(); } });
    }
    list.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const cur = document.activeElement;
      (e.key === 'ArrowDown' ? cur.nextSibling || cur : cur.previousSibling || title).focus();
    });
    return {
      el,
      enable: (v) => { on = v; el.hidden = !v; typing(); },
      stop: () => { search.abort(); clearTimeout(timer); },
      fields: () => (chosen ? { album: chosen.album, ...(chosen.chart ? chartFields(chosen.chart) : {}) } : {}),
    };
  }

  /** Adds a song: to the Song library (default) or as the user's own song. */
  function newSong(kind = 'library') {
    let pick = kind;
    const title = h('input', { class: 'modal-input', placeholder: 'Song title (optional)', autocomplete: 'off' });
    const artist = h('input', { class: 'modal-input', placeholder: 'Artist (optional)', autocomplete: 'off' });
    const artistField = h('label', null, 'Artist', artist);
    const segWrap = h('div');
    const suggest = songSuggestions(title, artist);
    const drawSeg = () => {
      segWrap.replaceChildren(kindSeg(pick, (k) => { pick = k; drawSeg(); }));
      suggest.enable(pick === 'library'); // nothing to look up for the user's own songs
      artist.placeholder = pick === 'mine' ? 'You or your band (optional)' : 'Artist (optional)';
    };
    drawSeg();
    const create = () => {
      const s = blankSong({ ...(pick === 'library' ? suggest.fields() : {}), kind: pick, title: title.value.trim(), artist: artist.value.trim() });
      clearFilters(); // so the new song shows in the sidebar
      songs.push(s);
      closeModal();
      tab = 'songs';
      renderTabs();
      view = 'edit';
      selectSong(s.id);
    };
    for (const el of [title, artist]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
    openModal('Add song',
      h('div', { class: 'modal-body cover-form' }, segWrap, h('label', null, 'Title', title), artistField, suggest.el,
        h('p', { class: 'hint' }, 'Pick a match to fill in what\'s known, or type your own. You can leave these blank and fill them in later.')),
      [h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: create }, 'Add song')]);
    modalOnDismiss = suggest.stop;
    setTimeout(() => title.focus(), 0);
  }

  function onFilter() {
    renderSongList();
    if (tab === 'allsongs') drawSongsTable();
  }

  function clearFilters() {
    for (const id of ['#search', '#filter-artist', '#filter-genre', '#filter-guitar', '#filter-status']) $(id).value = '';
  }

  // ---------- ready-made chords ----------
  // chart-songs.js holds simplified chords for 739 US chart songs from 1958 to 1991. It is only
  // loaded when something needs it.
  const CHART_NOTE = 'Chords simplified from the McGill Billboard project. The tempo is measured from the recording.';
  /** Titles in the set often lack the first word: "Hard Days Night" for "A Hard Day's Night". */
  const chartKey = (title) => ArtistLookup.songKey(title.replace(/^(a|an|the)\s+/i, ''));
  let chartSongs = null; // a promise for [{ title, artist, find(), fields() }]

  function loadChartSongs() {
    chartSongs = chartSongs || new Promise((resolve, reject) => {
      const el = h('script', { src: 'chart-songs.js', onload: resolve, onerror: () => { el.remove(); reject(new Error('Could not load the chords')); } });
      document.head.append(el);
    }).then(() => CHART_SONGS.map((row) => ({
      row, title: row[0], artist: row[1].replace(/,(?=\S)/g, ', '),
      key: chartKey(row[0]),
      // "Roberta Flack,Donny Hathaway" matches the pair and each of them.
      artists: new Set([row[1], ...row[1].split(',')].map(ArtistLookup.artistKey)),
    })));
    chartSongs.catch(() => { chartSongs = null; });
    return chartSongs;
  }

  const findChart = (charts, title, artist) => {
    const key = chartKey(title), who = ArtistLookup.artistKey(artist);
    return who ? charts.find((c) => c.key === key && c.artists.has(who)) : undefined;
  };

  /** The song fields a chart fills in. */
  function chartFields(chart) {
    const [, , key, bpm, timeSig, sections] = chart.row;
    return { key, bpm, timeSig, tuning: 'Standard', notes: CHART_NOTE, sections: sections.map(([name, progression, repeat]) => ({ name, progression, repeat })) };
  }

  /** On a song with no chords yet: offers the ready-made ones when there are some. Returns an empty box at first. */
  function chartOffer(song) {
    const box = h('div', { class: 'chart-offer', hidden: true });
    if (songKind(song) === 'mine' || !song.title || !song.artist || song.sections.some((s) => s.progression.trim() || s.lyrics.trim())) return box;
    loadChartSongs().then((charts) => {
      const chart = findChart(charts, song.title, song.artist);
      if (!chart) return;
      box.hidden = false;
      box.append(h('span', null, 'Ready-made chords are available for this song.'),
        h('button', { class: 'btn small', type: 'button', onclick: () => {
          const f = chartFields(chart);
          // Only blanks are filled in; what the user wrote stays.
          for (const k of ['key', 'bpm', 'timeSig', 'tuning', 'notes']) if (song[k] == null || song[k] === '') song[k] = f[k];
          song.sections = normalizeSong({ sections: f.sections }).sections;
          save();
          renderAll();
        } }, 'Fill in chords'));
    }).catch(() => {});
    return box;
  }

  // ---------- add an artist ----------
  // Search for an artist, tick albums or single songs, and each becomes a library song
  // with its title, artist and album. ArtistLookup (artists.js) does the looking up.
  const ALBUM_GROUPS = [['album', 'Albums'], ['ep', 'EPs and singles'], ['other', 'Live, compilations and more']];

  function addArtist() {
    const stop = new AbortController();
    const body = h('div', { class: 'modal-body artist-add' });
    const foot = h('div', { class: 'artist-foot' });
    openModal('Add artist', body, foot);
    modalOnDismiss = () => stop.abort();
    const lookupError = (e) => (e instanceof TypeError || !navigator.onLine
      ? "Couldn't reach MusicBrainz. Check that you're online, then try again."
      : `Couldn't get the song list (${e.message}). Try again in a minute; anything already loaded is kept.`);
    const SLOW = 'This can take a minute when MusicBrainz is busy.';
    const credit = () => h('p', { class: 'hint credit' }, 'Song lists come from ', h('a', { href: 'https://musicbrainz.org', target: '_blank', rel: 'noopener noreferrer' }, 'MusicBrainz'), '.');

    // Step 1: find the artist.
    function searchStep(text = '') {
      const input = h('input', { class: 'modal-input', placeholder: 'Artist or band', value: text, autocomplete: 'off', 'aria-label': 'Artist or band' });
      const results = h('div', { class: 'artist-results', 'aria-live': 'polite' });
      let run = 0;
      const go = async () => {
        const q = input.value.trim();
        if (!q) { input.focus(); return; }
        const mine = ++run;
        results.replaceChildren(h('p', { class: 'hint' }, 'Searching… ' + SLOW));
        try {
          const list = await ArtistLookup.search(q, stop.signal);
          if (mine !== run) return;
          results.replaceChildren(...(list.length
            ? list.map((a) => h('button', { class: 'artist-result', type: 'button', onclick: () => albumStep(a, input.value) },
                h('b', null, a.name), a.detail ? h('span', { class: 'hint' }, a.detail) : null))
            : [h('p', { class: 'hint' }, `No artist called "${q}" found.`)]));
        } catch (e) {
          if (mine === run && !stop.signal.aborted) results.replaceChildren(h('p', { class: 'hint' }, lookupError(e)));
        }
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      body.replaceChildren(
        h('p', { class: 'hint' }, 'Find an artist, then pick the albums or songs you want to learn.'),
        h('div', { class: 'artist-search' }, input, h('button', { class: 'btn primary', type: 'button', onclick: go }, 'Search')),
        results, credit());
      foot.replaceChildren(h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn', type: 'button', title: 'Chart songs from 1958 to 1991 that come with chords', onclick: () => chartStep() }, 'Browse songs with chords'));
      setTimeout(() => input.focus(), 0);
      if (text) go();
    }

    // Or: pick from the songs that come with chords.
    async function chartStep() {
      const back = h('button', { class: 'btn ghost', type: 'button', onclick: () => searchStep() }, '← Back');
      body.replaceChildren(h('p', { class: 'hint' }, 'Getting the songs…'));
      foot.replaceChildren(back);
      let charts;
      try { charts = await loadChartSongs(); } catch (e) {
        body.replaceChildren(h('p', { class: 'hint' }, `${e.message}. Check that you're online, then try again.`));
        return;
      }
      if (stop.signal.aborted || !back.isConnected) return;
      const library = songs.filter((s) => songKind(s) === 'library');
      const owned = new Set(library.map((s) => findChart(charts, s.title, s.artist)).filter(Boolean));
      const picked = new Set();
      const LIMIT = 60;
      const input = h('input', { class: 'modal-input', placeholder: 'Song or artist', autocomplete: 'off', 'aria-label': 'Song or artist', oninput: () => draw() });
      const results = h('div', { class: 'chart-list' });
      const status = statusPick();
      const add = h('button', { class: 'btn primary', type: 'button', onclick: () => {
        const added = [...picked].map((c) => blankSong({ kind: 'library', title: c.title, artist: c.artist, status: status.value, ...chartFields(c) }));
        songs.push(...added);
        if (!persist()) { songs = songs.filter((s) => !added.includes(s)); return; }
        closeModal();
        if (new Set(added.map((s) => s.artist)).size === 1) showArtist(added[0].artist);
        else { clearFilters(); renderSongList(); setTab('allsongs'); }
        toast(`Added ${added.length} song${added.length === 1 ? '' : 's'} with chords`);
      } });
      const drawAdd = () => {
        add.disabled = !picked.size;
        add.textContent = picked.size ? `Add ${picked.size} song${picked.size === 1 ? '' : 's'}` : 'Add songs';
      };
      const draw = () => {
        const q = input.value.trim().toLowerCase();
        const found = charts.filter((c) => !q || `${c.title} ${c.artist}`.toLowerCase().includes(q));
        results.replaceChildren(...found.slice(0, LIMIT).map((c) => h('label', { class: 'check album-song' },
          h('input', { type: 'checkbox', disabled: owned.has(c), checked: owned.has(c) || picked.has(c), onchange: (e) => { if (e.target.checked) picked.add(c); else picked.delete(c); drawAdd(); } }),
          h('span', null, c.title), h('span', { class: 'hint' }, owned.has(c) ? `${c.artist} · already added` : c.artist))),
          found.length > LIMIT ? h('p', { class: 'hint' }, `And ${found.length - LIMIT} more. Type to narrow the list.`) : '',
          found.length ? '' : h('p', { class: 'hint' }, 'No songs with chords match that.'));
      };
      body.replaceChildren(
        h('p', { class: 'hint' }, `${charts.length} US chart songs from 1958 to 1991, with chords, sections, key and tempo.`),
        input, results,
        h('p', { class: 'hint credit' }, 'Chords are simplified from the ', h('a', { href: 'https://ddmal.music.mcgill.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)', target: '_blank', rel: 'noopener noreferrer' }, 'McGill Billboard project'), '.'));
      foot.replaceChildren(back, h('span', { class: 'spacer' }), h('label', { class: 'hint mark-as' }, 'Mark as ', status), add);
      draw();
      drawAdd();
      input.focus();
    }

    const statusPick = () => h('select', { class: 'btn small', value: 'want', 'aria-label': 'Mark the songs as' },
      Object.entries(STATUSES).map(([k, label]) => h('option', { value: k }, label)), h('option', { value: '' }, 'No status'));

    // Step 2: pick albums and songs.
    async function albumStep(artist, searched) {
      const back = h('button', { class: 'btn ghost', type: 'button', onclick: () => searchStep(searched) }, '← Back');
      body.replaceChildren(h('p', { class: 'hint' }, `Getting ${artist.name}'s albums… ${SLOW}`));
      foot.replaceChildren(back);
      let left = false;
      back.addEventListener('click', () => { left = true; });
      let list;
      try {
        list = await ArtistLookup.albums(artist.id, stop.signal);
      } catch (e) {
        if (left || stop.signal.aborted) return;
        body.replaceChildren(h('p', { class: 'hint' }, lookupError(e)),
          h('button', { class: 'btn small', type: 'button', onclick: () => albumStep(artist, searched) }, 'Try again'));
        return;
      }
      if (left || stop.signal.aborted) return;
      if (!list.length) {
        body.replaceChildren(h('p', { class: 'hint' }, `MusicBrainz has no albums for ${artist.name}.`), credit());
        return;
      }

      const mineKey = ArtistLookup.artistKey(artist.name);
      const have = new Set(songs.filter((s) => songKind(s) === 'library' && ArtistLookup.artistKey(s.artist) === mineKey).map((s) => ArtistLookup.songKey(s.title)));
      const owned = (title) => have.has(ArtistLookup.songKey(title));
      // Songs that come with chords. Without the file, songs are added blank.
      const charts = await loadChartSongs().catch(() => []);
      if (left || stop.signal.aborted) return;
      // Before an album's songs are loaded, ticking it means all of them.
      const rows = list.map((album) => ({ album, titles: null, all: false, picked: new Set(), loading: null }));
      let busy = false;

      const free = (r) => r.titles.filter((t) => !owned(t));
      const wanted = (r) => (r.titles ? r.picked.size > 0 : r.all);
      const load = (r) => {
        r.loading = r.loading || ArtistLookup.songs(r.album, stop.signal).then((titles) => {
          r.titles = titles;
          if (r.all) r.picked = new Set(free(r));
          drawRow(r);
          drawFoot();
        }).finally(() => { r.loading = null; });
        return r.loading;
      };

      function buildRow(r) {
        r.box = h('input', { type: 'checkbox', 'aria-label': r.album.title, onchange: () => {
          r.all = r.box.checked;
          if (r.titles) r.picked = new Set(r.all ? free(r) : []);
          drawRow(r); drawFoot();
        } });
        r.songs = h('div', { class: 'album-songs', hidden: true });
        r.toggle = h('button', { class: 'album-toggle', type: 'button', 'aria-expanded': 'false', onclick: async () => {
          r.songs.hidden = !r.songs.hidden;
          drawRow(r);
          if (r.songs.hidden || r.titles) return;
          r.songs.replaceChildren(h('p', { class: 'hint' }, 'Getting the songs… ' + SLOW));
          try { await load(r); } catch (e) {
            if (!stop.signal.aborted) r.songs.replaceChildren(h('p', { class: 'hint' }, lookupError(e)));
          }
        } });
        r.el = h('div', { class: 'album-row' }, h('div', { class: 'album-head' },
          h('label', { class: 'check' }, r.box, h('span', { class: 'album-title' }, r.album.title), r.album.year ? h('span', { class: 'hint' }, r.album.year) : null), r.toggle), r.songs);
        drawRow(r);
        return r.el;
      }

      function drawRow(r) {
        r.toggle.textContent = r.songs.hidden ? 'Pick songs ▾' : 'Hide songs ▴';
        r.toggle.setAttribute('aria-expanded', String(!r.songs.hidden));
        r.box.disabled = busy || (!!r.titles && !free(r).length);
        r.box.checked = r.titles ? r.picked.size > 0 && r.picked.size === free(r).length : r.all;
        r.box.indeterminate = !!r.titles && r.picked.size > 0 && r.picked.size < free(r).length;
        if (!r.titles) return;
        r.songs.replaceChildren(...(r.titles.length ? r.titles.map((t) => h('label', { class: 'check album-song' },
          h('input', { type: 'checkbox', disabled: busy || owned(t), checked: owned(t) || r.picked.has(t), onchange: (e) => {
            if (e.target.checked) r.picked.add(t); else r.picked.delete(t);
            r.box.checked = r.picked.size === free(r).length;
            r.box.indeterminate = r.picked.size > 0 && !r.box.checked;
            drawFoot();
          } }), t, owned(t) ? h('span', { class: 'hint' }, 'already added') : findChart(charts, t, artist.name) ? h('span', { class: 'chip' }, 'has chords') : null))
          : [h('p', { class: 'hint' }, 'No songs listed for this one.')]));
      }

      const status = statusPick();
      const add = h('button', { class: 'btn primary', type: 'button', onclick: addPicked });
      const note = h('span', { class: 'hint', role: 'status' });
      function drawFoot() {
        if (busy) return;
        const on = rows.filter(wanted);
        const known = on.every((r) => r.titles);
        const n = known ? pickedTitles(on).length : 0;
        add.disabled = !on.length;
        add.textContent = !on.length ? 'Add songs' : known ? `Add ${n} song${n === 1 ? '' : 's'}` : `Add songs from ${on.length} ${on.length === 1 ? 'release' : 'releases'}`;
      }

      /** What to add, each song once: albums come first in rows, so a song keeps its album over a single or live set. */
      function pickedTitles(on) {
        const seen = new Set(have);
        const out = [];
        for (const [g] of ALBUM_GROUPS) {
          for (const r of on.filter((x) => x.album.group === g)) {
            for (const title of r.titles.filter((t) => r.picked.has(t))) {
              const k = ArtistLookup.songKey(title);
              if (seen.has(k)) continue;
              seen.add(k);
              out.push({ title, album: r.album.title });
            }
          }
        }
        return out;
      }

      function setBusy(v) {
        busy = v;
        for (const r of rows) drawRow(r);
        add.disabled = status.disabled = v;
        if (!v) drawFoot();
      }

      async function addPicked() {
        const on = rows.filter(wanted);
        setBusy(true);
        try {
          for (const [i, r] of on.entries()) {
            if (r.titles) continue;
            note.textContent = `Getting songs: ${i + 1} of ${on.length}… ${SLOW}`;
            await load(r);
          }
        } catch (e) {
          if (left || stop.signal.aborted) return;
          setBusy(false);
          note.textContent = lookupError(e);
          return;
        }
        if (left || stop.signal.aborted) return;
        note.textContent = '';
        let withChords = 0;
        const added = pickedTitles(on).map((x) => {
          const chart = findChart(charts, x.title, artist.name);
          if (chart) withChords++;
          return blankSong({ kind: 'library', title: x.title, album: x.album, artist: artist.name, status: status.value, ...(chart ? chartFields(chart) : {}) });
        });
        if (!added.length) {
          setBusy(false);
          note.textContent = 'Those songs are already in your library.';
          return;
        }
        songs.push(...added);
        if (!persist()) { // storage is full: keep what was there before
          songs = songs.filter((s) => !added.includes(s));
          setBusy(false);
          return;
        }
        closeModal();
        showArtist(artist.name);
        toast(`Added ${added.length} song${added.length === 1 ? '' : 's'} by ${artist.name}` + (withChords ? `, ${withChords} with chords` : ''));
      }

      const groups = ALBUM_GROUPS.map(([g, label]) => {
        const mine = rows.filter((r) => r.album.group === g);
        if (!mine.length) return null;
        const tickAll = h('button', { class: 'btn small ghost', type: 'button', onclick: () => {
          if (busy) return;
          const turnOn = !mine.every((r) => r.box.checked || r.box.disabled);
          for (const r of mine) {
            r.all = turnOn;
            if (r.titles) r.picked = new Set(turnOn ? free(r) : []);
            drawRow(r);
          }
          drawFoot();
        } }, 'Tick all');
        return h('details', { class: 'album-group', open: g === 'album' || !rows.some((r) => r.album.group === 'album') },
          h('summary', null, `${label} (${mine.length})`), tickAll, mine.map(buildRow));
      });
      body.replaceChildren(h('h3', { class: 'genre-title' }, artist.name), ...groups.filter(Boolean), credit());
      foot.replaceChildren(back, note, h('span', { class: 'spacer' }), h('label', { class: 'hint mark-as' }, 'Mark as ', status), add);
      drawFoot();
    }

    searchStep();
  }

  function deleteSong(song) {
    askConfirm({ title: 'Delete song?', message: `Delete "${song.title || 'Untitled'}" from this browser?` }, () => {
      stopPattern();
      // Open the song next to it in the sidebar's order, in the same group when possible.
      const group = sortByTitle(songs.filter((s) => songKind(s) === songKind(song)));
      const at = group.indexOf(song);
      const next = group[at + 1] || group[at - 1] || sortByTitle(songs.filter((s) => s !== song))[0];
      const place = songs.indexOf(song);
      songs = songs.filter((s) => s !== song);
      currentId = next ? next.id : null;
      persist();
      renderAll();
      $('#main').scrollTop = 0;
      offerUndo(`"${song.title || 'Untitled'}"`, () => songs, song, place, () => { persist(); openSong(song.id); });
    });
  }

  function printSheet() {
    if (view !== 'sheet') {
      view = 'sheet';
      renderMain();
    }
    setTimeout(() => window.print(), 80);
  }

  // ---------- small shared helpers ----------
  const sortByTitle = (list) =>
    [...list].sort((a, b) => (a.title || 'Untitled').localeCompare(b.title || 'Untitled', undefined, { sensitivity: 'base' }));
  const isStarter = (s) => s.id.startsWith('starter-');

  /** A short message at the bottom. action: { label, run } adds a button and leaves it up longer. */
  function toast(text, action) {
    const box = $('#toasts');
    const t = h('div', { class: 'toast' }, h('span', null, text),
      action ? h('button', { class: 'toast-action', type: 'button', onclick: () => { hide(); action.run(); } }, action.label) : null);
    while (box.children.length > 1) box.firstChild.remove();
    box.append(t);
    requestAnimationFrame(() => t.classList.add('show'));
    const hide = () => {
      t.classList.remove('show');
      setTimeout(() => t.remove(), 300);
    };
    // Long messages need longer to read, and it waits while the pointer or keyboard is on it.
    let timer;
    const start = () => { timer = setTimeout(hide, action ? 8000 : Math.max(2600, text.length * 60)); };
    for (const on of ['pointerenter', 'focusin']) t.addEventListener(on, () => clearTimeout(timer));
    for (const off of ['pointerleave', 'focusout']) t.addEventListener(off, () => { clearTimeout(timer); start(); });
    start();
  }

  /**
   * Says that item was deleted, with a button that puts it back.
   * getList returns the list it was in, at is its old place, and done saves and redraws.
   */
  function offerUndo(what, getList, item, at, done) {
    toast(`Deleted ${what}.`, { label: 'Undo', run: () => {
      const list = getList();
      if (list.some((x) => x.id === item.id)) return;
      list.splice(Math.max(0, Math.min(at, list.length)), 0, item);
      done();
    } });
  }

  /** After Undo inside a song: save it, and redraw it if it is still open. */
  function songChanged(song) {
    song.updated = Date.now();
    persist();
    if (tab === 'songs' && current() === song) renderInPlace();
  }

  /** After Undo in the library. */
  function libraryChanged() {
    saveLibrary();
    if (tab !== 'songs') renderInPlace();
  }

  /** Buttons that open songs. items: [{ song, label }] */
  /**
   * One small "N songs ▾" button that opens a scrolling list, so a chord used
   * by hundreds of songs still takes one line. items: [{ song, detail }]
   */
  function songLinks(items, empty) {
    if (!items.length) return empty ? [h('span', { class: 'muted' }, empty)] : [];
    const n = new Set(items.map((x) => x.song.id)).size;
    const btn = h('button', {
      class: 'used-toggle', type: 'button', 'aria-expanded': 'false', 'aria-haspopup': 'true',
      onclick: (e) => { e.stopPropagation(); toggleSongPopover(btn, items); },
    }, `${n} song${n === 1 ? '' : 's'}`, h('span', { class: 'caret' }, '▾'));
    return [btn];
  }

  let openPop = null;
  function closePopover() {
    if (!openPop) return;
    openPop._owner.setAttribute('aria-expanded', 'false');
    openPop.remove();
    openPop = null;
  }

  function toggleSongPopover(btn, items) {
    const same = openPop && openPop._owner === btn;
    closePopover();
    if (same) return;
    const list = h('div', { class: 'pop-list' });
    const draw = (q) => {
      const shown = items.filter((x) => !q || `${x.song.title} ${x.song.artist} ${x.detail || ''}`.toLowerCase().includes(q));
      list.replaceChildren(...(shown.length
        ? shown.map((x) => h('button', { class: 'pop-item', type: 'button', onclick: () => { closePopover(); openSong(x.song.id); } },
            h('span', { class: 'pop-title' }, x.song.title || 'Untitled'),
            h('span', { class: 'pop-sub' }, x.detail || x.song.artist || '')))
        : [h('div', { class: 'pop-empty' }, 'No matches')]));
    };
    const search = items.length > 6
      ? h('input', { class: 'pop-search', type: 'search', placeholder: 'Filter songs…', oninput: (e) => draw(e.target.value.trim().toLowerCase()) })
      : null;
    const pop = h('div', { class: 'popover' }, search, list);
    draw('');
    document.body.append(pop);
    const r = btn.getBoundingClientRect();
    pop.style.left = `${Math.min(window.innerWidth - pop.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - pop.offsetWidth / 2))}px`;
    if (r.bottom + pop.offsetHeight + 8 > window.innerHeight) pop.style.top = `${Math.max(8, r.top - pop.offsetHeight - 6)}px`;
    else pop.style.top = `${r.bottom + 6}px`;
    pop._owner = btn;
    openPop = pop;
    btn.setAttribute('aria-expanded', 'true');
    if (search) search.focus();
  }

  /** Grid that shows the first few items and a "Show all" button. */
  const expanded = new Set();
  function limitedGrid(key, cls, items, render, limit = 12) {
    const grid = h('div', { class: cls });
    const all = expanded.has(key) || items.length <= limit + 2;
    for (const it of all ? items : items.slice(0, limit)) grid.append(render(it));
    if (all) return grid;
    return h('div', null, grid,
      h('button', { class: 'btn small show-all', type: 'button', onclick: (e) => { expanded.add(key); e.currentTarget.parentNode.replaceWith(limitedGrid(key, cls, items, render, limit)); } },
        `Show all ${items.length}`));
  }

  function hubHead(title, hint, ...actions) {
    return h('header', { class: 'hub-head' },
      h('h1', { class: 'title-text' }, title),
      actions.length ? h('div', { class: 'hub-actions' }, actions) : null);
  }

  // ---------- metronome ----------
  const metro = { timer: null, raf: null, next: 0, beat: 0, queue: [], taps: [] };

  const metroSong = () => (tab === 'songs' ? current() : null);

  function metroBpm() {
    const s = metroSong();
    return Math.max(20, Math.min(300, s ? num(s.bpm, DEFAULT_BPM) : num(prefs.hubBpm, 100)));
  }

  /** What a tempo box shows: nothing when the song has no tempo yet. */
  function shownBpm() {
    const s = metroSong();
    return s && s.bpm == null ? '' : metroBpm();
  }

  /** A tempo typed into a tempo box. Clearing the box clears the song's tempo. */
  function typeBpm(e) {
    const s = metroSong();
    if (s && !e.target.value.trim()) {
      s.bpm = null;
      save();
      syncBpmInputs(null);
    } else setBpm(num(e.target.value, metroBpm()));
  }

  function metroBeats() {
    const s = metroSong();
    if (!s || !s.timeSig) return 4;
    const [n, d] = s.timeSig.split('/').map(Number);
    return d === 8 && n % 3 === 0 && n > 3 ? n / 3 : n;
  }

  function setBpm(v) {
    v = Math.round(Math.max(20, Math.min(300, v)));
    const s = metroSong();
    if (s) {
      s.bpm = v;
      save();
    } else {
      prefs.hubBpm = v;
      savePrefs();
    }
    syncBpmInputs(null);
  }

  function syncBpmInputs(except) {
    document.querySelectorAll('.metro-bpm').forEach((el) => {
      if (el !== except) el.value = shownBpm();
    });
  }

  function metroTick() {
    const ctx = audio.ctx;
    const beats = metroBeats();
    const dur = 60 / metroBpm();
    while (metro.next < ctx.currentTime + 0.12) {
      const b = metro.beat % beats;
      clickSound(metro.next, b === 0);
      metro.queue.push({ t: metro.next, b });
      metro.next += dur;
      metro.beat++;
    }
  }

  function metroDraw() {
    let cur = null;
    while (metro.queue.length && metro.queue[0].t <= audio.ctx.currentTime) cur = metro.queue.shift();
    if (cur) document.querySelectorAll('.metro-dots').forEach((c) => [...c.children].forEach((d, i) => d.classList.toggle('lit', i === cur.b)));
    metro.raf = requestAnimationFrame(metroDraw);
  }

  function startMetro() {
    stopPattern();
    const ctx = ac();
    ctx.resume();
    Object.assign(metro, { next: ctx.currentTime + 0.06, beat: 0, queue: [] });
    metro.timer = setInterval(metroTick, 25);
    metroTick();
    metro.raf = requestAnimationFrame(metroDraw);
    updateMetroButtons();
  }

  function stopMetro() {
    clearInterval(metro.timer);
    cancelAnimationFrame(metro.raf);
    metro.timer = null;
    metro.queue = [];
    document.querySelectorAll('.metro-dot.lit').forEach((d) => d.classList.remove('lit'));
    updateMetroButtons();
  }

  function updateMetroButtons() {
    document.querySelectorAll('.metro-play').forEach((b) => {
      b.textContent = metro.timer ? '■' : '▶';
      b.classList.toggle('on', !!metro.timer);
    });
  }

  function tapTempo() {
    const now = performance.now();
    metro.taps = metro.taps.filter((t) => now - t < 2500);
    metro.taps.push(now);
    if (metro.taps.length < 2) return;
    const gaps = [];
    for (let i = 1; i < metro.taps.length; i++) gaps.push(metro.taps[i] - metro.taps[i - 1]);
    const recent = gaps.slice(-4);
    setBpm(60000 / (recent.reduce((a, b) => a + b, 0) / recent.length));
  }

  function metronomeWidget(song) {
    return h('div', { class: 'metro' },
      h('button', {
        class: 'metro-play' + (metro.timer ? ' on' : ''), type: 'button', title: 'Start or stop the metronome',
        onclick: () => (metro.timer ? stopMetro() : startMetro()),
      }, metro.timer ? '■' : '▶'),
      h('input', {
        class: 'metro-bpm', type: 'number', min: 20, max: 300, value: shownBpm(), placeholder: '—',
        title: song ? "This song's tempo" : 'Tempo', onchange: typeBpm,
      }),
      h('span', { class: 'tool-label' }, 'bpm'),
      h('span', { class: 'metro-dots' }, Array.from({ length: metroBeats() }, (_, i) => h('span', { class: 'metro-dot' + (i === 0 ? ' first' : '') }))),
      h('button', { class: 'btn small dark', type: 'button', title: 'Tap along with the song to set the tempo', onclick: tapTempo }, 'Tap'));
  }

  // ---------- listen & learn ----------
  const enc = encodeURIComponent;
  const SEARCHES = [
    { label: '▶ Guitar lesson', title: 'Search YouTube for a lesson', url: (q) => `https://www.youtube.com/results?search_query=${enc(q + ' guitar lesson')}` },
    { label: '▶ YouTube', title: 'Search YouTube for the song', url: (q) => `https://www.youtube.com/results?search_query=${enc(q)}` },
    { label: '♫ Spotify', title: 'Search Spotify', url: (q) => `https://open.spotify.com/search/${enc(q)}` },
    { label: 'Chords & tabs', title: 'Search Ultimate Guitar', url: (q) => `https://www.ultimate-guitar.com/search.php?search_type=title&value=${enc(q)}` },
  ];

  function parseStart(t) {
    if (!t) return 0;
    if (/^\d+$/.test(t)) return +t;
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
    return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
  }

  /** Works out what a pasted link points to. Returns null for things that are not links. */
  // ---------- section times ----------
  // Each section can store where it starts in one of the song's YouTube videos.
  // The video is driven through YouTube's iframe messages (enablejsapi=1).

  /** "1:23", "83" or 83 to seconds; null when blank or not a time. */
  function parseClock(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
    const parts = String(v).trim().split(':');
    if (parts.length > 3 || !parts.every((p) => /^\d+$/.test(p))) return null;
    return parts.reduce((t, p) => t * 60 + +p, 0);
  }

  const fmtClock = (sec) => {
    const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
    return (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
  };

  /** The YouTube link section times refer to: the chosen one, else the first YouTube link. */
  function syncLink(song) {
    if (songKind(song) === 'mine') return null;
    const yt = song.links.filter((l) => (parseMedia(l.url) || {}).kind === 'youtube');
    return yt.find((l) => l.id === song.syncLinkId) || yt[0] || null;
  }

  const ytState = new WeakMap(); // iframe -> { t, playing }

  function ytListen(iframe) {
    try { iframe.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: iframe.dataset.linkId || 'yt', channel: 'widget' }), 'https://www.youtube.com'); } catch (e) { /* not loaded */ }
  }

  function ytCommand(iframe, func, args = []) {
    iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube.com');
  }

  window.addEventListener('message', (e) => {
    if (e.origin !== 'https://www.youtube.com' || typeof e.data !== 'string') return;
    let data;
    try { data = JSON.parse(e.data); } catch (err) { return; }
    if (data.event !== 'infoDelivery' || !data.info) return;
    const iframe = [...document.querySelectorAll('iframe[data-link-id]')].find((f) => f.contentWindow === e.source);
    if (!iframe) return;
    const st = ytState.get(iframe) || { t: 0, playing: false };
    if (typeof data.info.currentTime === 'number') st.t = data.info.currentTime;
    if (typeof data.info.playerState === 'number') st.playing = data.info.playerState === 1;
    if (typeof data.info.playbackRate === 'number') st.rate = data.info.playbackRate;
    ytState.set(iframe, st);
    practiceTick(iframe, st, data.info.playerState);
    markPlayingSection(iframe, st);
  });

  /* ---------- practice tools for a YouTube video: slow down and A-B loop ---------- */
  const YT_RATES = [0.25, 0.5, 0.75, 1];
  const ytLooping = new Set(); // ids of links whose loop is on (not saved: a fresh visit starts unlooped)
  const frameFor = (link) => document.querySelector(`iframe[data-link-id="${link.id}"]`);
  const linkById = (id) => { const song = current(); return song ? song.links.find((l) => l.id === id) : null; };
  const loopReady = (link) => link.a != null && link.b != null && link.b > link.a;

  /** Runs on every update from a video: keeps the speed and turns the loop around at B. */
  function practiceTick(iframe, st, state) {
    const link = linkById(iframe.dataset.linkId);
    if (!link) return;
    const want = link.rate || 1;
    if (st.playing && !st.rateSet) {
      // YouTube resets the speed when a video loads, so set it once playback starts.
      st.rateSet = true;
      if (want !== 1) { ytCommand(iframe, 'setPlaybackRate', [want]); st.rate = want; st.rateAt = Date.now(); }
    } else if (st.rateSet && st.rate != null && st.rate !== want && YT_RATES.includes(st.rate) && Date.now() - (st.rateAt || 0) > 1500) {
      // The speed was changed in YouTube's own menu: follow it.
      if (st.rate === 1) delete link.rate; else link.rate = st.rate;
      save();
      refreshPractice(link);
    }
    if (!ytLooping.has(link.id) || !loopReady(link)) return;
    const ended = state === 0;
    if ((st.playing && st.t >= link.b) || ended) {
      ytCommand(iframe, 'seekTo', [link.a, true]);
      if (ended) ytCommand(iframe, 'playVideo');
      st.t = link.a;
    }
  }

  function startLoop(link) {
    const f = frameFor(link);
    if (!f || !loopReady(link)) return;
    stopPattern();
    stopTuningPlay();
    ytLooping.add(link.id);
    ytCommand(f, 'seekTo', [link.a, true]);
    ytCommand(f, 'playVideo');
    refreshPractice(link);
  }

  function stopLoop(link) {
    ytLooping.delete(link.id);
    refreshPractice(link);
  }

  /** Redraws a video's practice bar and the section loop buttons after a change. */
  function refreshPractice(link) {
    const bar = document.querySelector(`.yt-practice[data-link-id="${link.id}"]`);
    if (bar) drawPractice(bar, link);
    const on = ytLooping.has(link.id);
    for (const b of document.querySelectorAll('.loop-chip')) {
      b.classList.toggle('active', on && +b.dataset.a === link.a && +b.dataset.b === link.b);
    }
  }

  function drawPractice(bar, link) {
    const f = () => frameFor(link);
    const mark = (key) => {
      const iframe = f();
      const st = iframe && ytState.get(iframe);
      if (!st) { toast(`Play the video first, then press ${key.toUpperCase()} where the loop should ${key === 'a' ? 'start' : 'end'}.`); return; }
      link[key] = Math.round(st.t * 10) / 10;
      if (link.a != null && link.b != null && link.b < link.a) [link.a, link.b] = [link.b, link.a];
      if (link.a === link.b) delete link[key === 'a' ? 'b' : 'a'];
      if (!loopReady(link)) ytLooping.delete(link.id);
      save();
      refreshPractice(link);
    };
    const looping = ytLooping.has(link.id);
    bar.innerHTML = '';
    appendAll(bar,
      h('select', {
        class: 'yt-speed', title: 'Video speed', 'aria-label': 'Video speed', value: String(link.rate || 1),
        onchange: (e) => {
          const r = +e.target.value;
          if (r === 1) delete link.rate; else link.rate = r;
          save();
          const iframe = f();
          if (iframe) {
            ytCommand(iframe, 'setPlaybackRate', [r]);
            const st = ytState.get(iframe);
            if (st) { st.rate = r; st.rateSet = true; st.rateAt = Date.now(); }
          }
        },
      }, YT_RATES.map((r) => h('option', { value: String(r) }, r === 1 ? 'Normal speed' : `${r}× speed`))),
      h('span', { class: 'yt-ab' },
        h('button', { class: 'btn small ghost ab-btn' + (link.a != null ? ' set' : ''), type: 'button', title: 'Set the loop start to now', onclick: () => mark('a') },
          'A', link.a != null ? h('span', { class: 'ab-time' }, fmtClock(Math.floor(link.a))) : null),
        h('button', { class: 'btn small ghost ab-btn' + (link.b != null ? ' set' : ''), type: 'button', title: 'Set the loop end to now', onclick: () => mark('b') },
          'B', link.b != null ? h('span', { class: 'ab-time' }, fmtClock(Math.floor(link.b))) : null),
        h('button', {
          class: 'btn small loop-btn' + (looping ? ' active' : ''), type: 'button', disabled: !loopReady(link),
          title: loopReady(link) ? (looping ? 'Stop looping' : 'Play A to B over and over') : 'Set A and B first',
          onclick: () => (looping ? stopLoop(link) : startLoop(link)),
        }, looping ? '⟲ Looping' : '⟲ Loop'),
        link.a != null || link.b != null
          ? iconBtn('✕', 'Clear the loop', false, () => { delete link.a; delete link.b; ytLooping.delete(link.id); save(); refreshPractice(link); })
          : null));
  }

  function practiceBar(link) {
    const bar = h('div', { class: 'yt-practice', 'data-link-id': link.id });
    drawPractice(bar, link);
    return bar;
  }

  /** Loops one section of the song's video, from its start time to the next section's. */
  function sectionLoopButton(song, s) {
    const l = syncLink(song);
    const next = song.sections.filter((x) => x.at != null && x.at > s.at).sort((x, y) => x.at - y.at)[0];
    if (!l || !next || location.protocol === 'file:') return null;
    const on = ytLooping.has(l.id) && l.a === s.at && l.b === next.at;
    return h('button', {
      class: 'chip time-chip loop-chip' + (on ? ' active' : ''), type: 'button', 'data-a': s.at, 'data-b': next.at,
      title: `Loop this section (${fmtClock(s.at)} to ${fmtClock(next.at)})`,
      onclick: (e) => {
        if (ytLooping.has(l.id) && l.a === s.at && l.b === next.at) { stopLoop(l); return; }
        if (!frameFor(l)) return;
        l.a = s.at; l.b = next.at; save();
        startLoop(l);
      },
    }, '⟲');
  }

  const syncFrame = (song) => { const l = syncLink(song); return l ? document.querySelector(`iframe[data-link-id="${l.id}"]`) : null; };

  /** Jumps the song's video to a section and plays it. Opens YouTube when the video can't play here. */
  function seekToSection(song, s) {
    const l = syncLink(song);
    if (!l || s.at == null) return;
    const f = syncFrame(song);
    if (!f) {
      const m = parseMedia(l.url);
      window.open(`https://www.youtube.com/watch?v=${m.id}&t=${s.at}s`, '_blank', 'noopener');
      return;
    }
    stopPattern();
    stopTuningPlay();
    ytCommand(f, 'seekTo', [s.at, true]);
    ytCommand(f, 'playVideo');
  }

  /** While the video plays, outlines the section it is in on the sheet. */
  function markPlayingSection(iframe, st) {
    const song = current();
    if (!song || !syncLink(song) || iframe.dataset.linkId !== syncLink(song).id) return;
    const timed = song.sections.filter((x) => x.at != null).sort((a, b) => a.at - b.at);
    let now = null;
    if (st.playing) for (const x of timed) if (x.at <= st.t + 0.3) now = x;
    for (const el of document.querySelectorAll('.sheet-section[data-sid], .section[data-sid]')) {
      el.classList.toggle('now-playing', !!now && el.dataset.sid === now.id);
    }
  }

  /** Section start time: a jump button on the sheet, an input on the editor. */
  function sectionTime(song, s, editable) {
    const l = syncLink(song);
    if (!l) return null;
    if (!editable) {
      return s.at == null ? null : h('span', { class: 'time-group' },
        h('button', { class: 'chip time-chip', type: 'button', title: 'Play the video from here', onclick: () => seekToSection(song, s) }, '▶ ' + fmtClock(s.at)),
        sectionLoopButton(song, s));
    }
    const input = h('input', {
      class: 'section-time', value: s.at == null ? '' : fmtClock(s.at), placeholder: '0:00', title: 'Where this section starts in the video', 'aria-label': 'Start time',
      onchange: (e) => {
        const v = parseClock(e.target.value);
        if (v == null && e.target.value.trim()) { e.target.value = s.at == null ? '' : fmtClock(s.at); return; }
        s.at = v; save();
        e.target.value = v == null ? '' : fmtClock(v);
      },
    });
    return h('span', { class: 'time-group' },
      input,
      h('button', {
        class: 'icon-btn', type: 'button', title: "Use the video's current time",
        onclick: () => {
          const f = syncFrame(song);
          const st = f && ytState.get(f);
          if (!st) { toast('Play the video above first, then press ⏱ where the section starts.'); return; }
          s.at = Math.floor(st.t); save();
          input.value = fmtClock(s.at);
        },
      }, '⏱'),
      s.at != null ? h('button', { class: 'icon-btn', type: 'button', title: 'Play the video from here', onclick: () => seekToSection(song, s) }, '▶') : null);
  }

  function parseMedia(raw) {
    const text = (raw || '').trim();
    const uri = /^spotify:(track|album|playlist|artist|episode|show):([A-Za-z0-9]{22})$/.exec(text);
    if (uri) return { kind: 'spotify', type: uri[1], id: uri[2], href: `https://open.spotify.com/${uri[1]}/${uri[2]}` };
    let u;
    try {
      u = new URL(/^[a-z]+:/i.test(text) ? text : 'https://' + text);
    } catch (e) {
      return null;
    }
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be') id = u.pathname.split('/')[1];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v');
      else {
        const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname);
        if (m) id = m[1];
      }
    }
    if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {
      return { kind: 'youtube', id, start: parseStart(u.searchParams.get('t') || u.searchParams.get('start')), href: u.href };
    }
    if (host === 'open.spotify.com') {
      const m = /^\/(?:intl-[a-z-]+\/)?(?:embed\/)?(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]{22})/.exec(u.pathname);
      if (m) return { kind: 'spotify', type: m[1], id: m[2], href: u.href };
    }
    return { kind: 'link', host, href: u.href };
  }

  function defaultLinkLabel(m) {
    if (m.kind === 'youtube') return 'YouTube video';
    if (m.kind === 'spotify') return 'Spotify ' + m.type;
    return m.host;
  }

  function mediaEmbed(m, label, linkId) {
    if (m.kind === 'youtube') {
      // YouTube refuses to play inside a page opened from a file (error 153), so link out instead.
      if (location.protocol === 'file:') {
        return h('a', {
          class: 'embed yt-fallback', target: '_blank', rel: 'noopener noreferrer', title: 'Watch on YouTube',
          href: `https://www.youtube.com/watch?v=${m.id}${m.start ? `&t=${m.start}s` : ''}`,
        }, h('img', { src: `https://i.ytimg.com/vi/${m.id}/hqdefault.jpg`, alt: '' }), h('span', { class: 'yt-play' }, '▶'));
      }
      return h('div', { class: 'embed yt' }, h('iframe', {
        src: `https://www.youtube.com/embed/${m.id}?rel=0&enablejsapi=1&origin=${encodeURIComponent(location.origin)}${m.start ? `&start=${m.start}` : ''}`,
        title: label || 'YouTube video', loading: linkId ? 'eager' : 'lazy', allowfullscreen: true,
        'data-link-id': linkId || null,
        onload: (e) => ytListen(e.target),
        allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
        referrerpolicy: 'strict-origin-when-cross-origin',
      }));
    }
    if (m.kind === 'spotify') {
      const tall = m.type !== 'track' && m.type !== 'episode';
      return h('div', { class: 'embed sp' }, h('iframe', {
        src: `https://open.spotify.com/embed/${m.type}/${m.id}`, height: tall ? 352 : 152,
        title: label || 'Spotify player', loading: 'lazy',
        allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture',
      }));
    }
    return null;
  }

  function removeLink(song, link) {
    const at = song.links.indexOf(link);
    song.links = song.links.filter((x) => x !== link);
    save();
    if ($('#links-card')) renderLinksCard(song);
    else renderInPlace();
    offerUndo('the link', () => song.links, link, at, () => songChanged(song));
  }

  function linkCard(song, link, editable) {
    const m = parseMedia(link.url);
    // A track or episode player is a short bar, so it gets its own full-width row.
    const bar = m && m.kind === 'spotify' && (m.type === 'track' || m.type === 'episode');
    return h('div', { class: 'link-card' + (m && m.kind !== 'link' ? ' media' : '') + (bar ? ' wide' : '') },
      m ? mediaEmbed(m, link.label, link.id) : null,
      m && m.kind === 'youtube' && location.protocol !== 'file:' ? practiceBar(link) : null,
      h('div', { class: 'link-row' },
        editable
          ? h('input', { class: 'link-label', value: link.label, placeholder: 'Label', oninput: (e) => { link.label = e.target.value; save(); } })
          : h('span', { class: 'link-label' }, link.label || (m ? defaultLinkLabel(m) : link.url)),
        editable && m && m.kind === 'youtube' && song.links.filter((l) => (parseMedia(l.url) || {}).kind === 'youtube').length > 1
          ? h('button', {
              class: 'btn small ghost sync-pick' + (syncLink(song) === link ? ' active' : ''), type: 'button', title: 'Section start times follow this video',
              onclick: () => { song.syncLinkId = link.id; save(); renderInPlace(); },
            }, syncLink(song) === link ? '⏱ Section times' : '⏱ Use for section times')
          : null,
        m ? h('a', { class: 'link-open', href: m.href, target: '_blank', rel: 'noopener noreferrer', title: m.href }, 'open ↗') : null,
        iconBtn('✎', 'Edit link', false, () => editLink(song, link)),
        editable ? iconBtn('✕', 'Remove link', false, () => removeLink(song, link)) : null));
  }

  /** Change a link's name or address, or remove it. Works from the sheet and the editor. */
  function editLink(song, link) {
    const label = h('input', { class: 'modal-input', value: link.label, placeholder: 'Name, like Guitar lesson', autocomplete: 'off' });
    const url = h('input', { class: 'modal-input', value: link.url, placeholder: 'Paste a YouTube, Spotify, or any link', autocomplete: 'off', spellcheck: false });
    const msg = h('p', { class: 'hint' });
    const redraw = () => { if ($('#links-card')) renderLinksCard(song); else renderMain(); };
    const saveIt = () => {
      const m = parseMedia(url.value);
      if (!m) { msg.textContent = "That doesn't look like a link."; url.focus(); return; }
      link.url = m.href;
      link.label = label.value.trim() || defaultLinkLabel(m);
      save();
      closeModal();
      redraw();
    };
    for (const el of [label, url]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveIt(); });
    openModal('Edit link',
      h('div', { class: 'modal-body cover-form' }, h('label', null, 'Name', label), h('label', null, 'Link', url), msg),
      [h('button', { class: 'btn danger', type: 'button', onclick: () => { closeModal(); removeLink(song, link); } }, 'Remove'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'),
        h('button', { class: 'btn primary', type: 'button', onclick: saveIt }, 'Save')]);
    setTimeout(() => url.select(), 0);
  }

  function fileModeBanner(song) {
    if (location.protocol !== 'file:') return null;
    if (!song.links.some((l) => (parseMedia(l.url) || {}).kind === 'youtube')) return null;
    return h('div', { class: 'banner' },
      h('b', null, 'YouTube videos can only play inside the app when it runs from start.command. '),
      'Double-click start.command in the app folder, then ',
      h('button', { class: 'btn small', type: 'button', onclick: moveToServer }, 'move my songs there'),
      '. Until then, the thumbnails open on YouTube.');
  }

  function renderLinksCard(song) {
    const card = $('#links-card');
    if (!card) return;
    card.innerHTML = '';
    const q = [song.title, song.artist].filter(Boolean).join(' ');
    const msg = h('span', { class: 'hint' });
    const input = h('input', {
      class: 'link-input', placeholder: 'Paste a YouTube, Spotify, or any link', spellcheck: false,
      onkeydown: (e) => { if (e.key === 'Enter') add(); },
    });
    function add() {
      const m = parseMedia(input.value);
      if (!m) {
        msg.textContent = "That doesn't look like a link.";
        return;
      }
      song.links.push({ id: uid(), url: m.href, label: defaultLinkLabel(m) });
      save();
      renderLinksCard(song);
    }
    const parts = [
      blockHead('Listen & Learn', 'red', null),
      h('div', { class: 'search-row' },
        h('span', { class: 'search-label' }, 'Look it up:'),
        SEARCHES.map((x) => h('a', { class: 'btn small', href: q ? x.url(q) : null, target: '_blank', rel: 'noopener noreferrer', title: q ? x.title : 'Add a title first' }, x.label))),
      h('div', { class: 'link-add' }, input, h('button', { class: 'btn small', type: 'button', onclick: add }, '+ Add link'), msg),
      fileModeBanner(song),
      song.links.length ? h('div', { class: 'link-list' }, song.links.map((l) => linkCard(song, l, true))) : null,
    ];
    card.append(...parts.filter(Boolean)); // DOM append would print "null" for empty slots
  }

  // ---------- sharing a song ----------
  // A shared song travels inside the link itself, or in a small file. Nothing is uploaded.
  const PUBLIC_URL = 'https://ethanbrownecon.github.io/six-string-notebook/';
  // Chat apps cut off or refuse very long links, so past this the file is the way to go.
  const LONG_LINK = 8000;

  /** The address shared links open: this copy of the app, or the website when this copy only runs here. */
  function shareBase() {
    const local = !location.protocol.startsWith('http') || /^(localhost|127\.|\[::1\])/.test(location.hostname);
    return local ? PUBLIC_URL : location.origin + location.pathname;
  }

  function shareSong(song) {
    const own = songKind(song) === 'mine';
    const byInput = h('input', { class: 'modal-input', value: str(prefs.shareName), placeholder: 'Your name (optional)', maxlength: 60, autocomplete: 'off' });
    const notesBox = h('input', { type: 'checkbox' });
    const linkInput = h('input', { class: 'modal-input share-link', readonly: true, 'aria-label': 'Link to this song', onfocus: (e) => e.target.select() });
    const msg = h('p', { class: 'hint' });
    const copyBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => copy() }, 'Copy link');
    const sendBtn = navigator.share ? h('button', { class: 'btn', type: 'button', onclick: () => navigator.share({ title: song.title || 'Untitled', url: linkInput.value }).catch(() => {}) }, 'Send…') : null;
    const packed = () => SongShare.pack(song, { by: byInput.value.trim(), notes: notesBox.checked, lyrics: own, isChord });

    let turn = 0;
    async function refresh() {
      const mine = ++turn;
      let url = '';
      try { url = shareBase() + '#song=' + await SongShare.encode(packed()); } catch (e) { /* old browser: the file still works */ }
      if (mine !== turn) return;
      const usable = !!url && url.length <= LONG_LINK;
      linkInput.value = usable ? url : '';
      linkInput.hidden = !usable;
      copyBtn.disabled = !usable;
      if (sendBtn) sendBtn.disabled = !usable;
      msg.textContent = usable ? '' : url ? 'This song is too long for a link. Download the file and send that instead.' : "This browser can't make links. Download the file and send that instead.";
    }
    async function copy() {
      try {
        await navigator.clipboard.writeText(linkInput.value);
        toast('Link copied.');
      } catch (e) {
        linkInput.focus();
        msg.textContent = 'Press Ctrl+C or ⌘C to copy the link.';
      }
    }
    function download() {
      const blob = new Blob([JSON.stringify(packed(), null, 1)], { type: 'application/json' });
      const name = (song.title || 'untitled').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'song';
      const a = h('a', { href: URL.createObjectURL(blob), download: `${name}.song.json` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    byInput.addEventListener('input', () => { prefs.shareName = byInput.value.trim(); savePrefs(); refresh(); });
    notesBox.addEventListener('change', refresh);
    const hasLyrics = song.sections.some((s) => s.lyrics.trim());
    openModal('Share song',
      h('div', { class: 'modal-body cover-form' },
        h('p', { class: 'confirm-text' }, `Anyone with the link can see "${song.title || 'Untitled'}" and add a copy to their own notebook. Changes you make later don't reach copies already shared.`),
        h('label', null, 'From', byInput),
        song.notes ? h('label', { class: 'share-check' }, notesBox, own ? ' Include my ideas' : ' Include my notes') : null,
        hasLyrics ? h('p', { class: 'hint' }, own ? 'Your lyrics are included.' : 'Lyrics are left out, because this is not marked as your own song. The chords are kept.') : null,
        linkInput, msg),
      [h('button', { class: 'btn ghost', type: 'button', onclick: download }, 'Download file'), h('span', { class: 'spacer' }),
        Community.enabled ? h('button', { class: 'btn', type: 'button', title: 'Let every player see these chords', onclick: () => publishSong(song) }, 'Publish') : null, sendBtn, copyBtn]);
    refresh();
  }

  /** A shared song made safe to use: known fields only, sensible numbers, and ids of its own. */
  function readShared(d) {
    const s = normalizeSong(SongShare.withNewIds(d.song, uid));
    s.id = uid();
    s.kind = 'library'; // someone else's song, so not one of "My songs"
    s.updated = Date.now();
    if (s.capo != null) s.capo = Math.round(Math.max(0, Math.min(12, s.capo)));
    if (s.bpm != null) s.bpm = Math.max(20, Math.min(300, s.bpm));
    for (const x of s.sections) x.repeat = Math.round(Math.min(64, x.repeat));
    if (!s.artist) s.artist = str(d.by).slice(0, 60);
    return s;
  }

  const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const hasMusic = (s) => s.tracks.length > 0 || s.sections.some((x) => x.progression.trim() || x.lyrics.trim());

  /** Puts a shared version into a song that has no chords yet. What the user filled in stays. */
  function fillSong(song, from) {
    for (const k of ['album', 'genre', 'key', 'capo', 'bpm', 'timeSig', 'tuning', 'instrument', 'notes']) {
      if ((song[k] == null || song[k] === '') && from[k] != null) song[k] = from[k];
    }
    song.chords = { ...from.chords, ...song.chords };
    song.patterns.push(...from.patterns);
    song.sections = from.sections;
    song.tones.push(...from.tones);
    song.tracks = from.tracks;
    if (!song.links.length) { song.links = from.links; song.syncLinkId = from.syncLinkId; }
    song.updated = Date.now();
  }

  /** Shows a shared song and asks what to do with it. Nothing is saved before the user picks. */
  function offerShared(d) {
    let s;
    try { s = readShared(d); } catch (e) { toast('That shared song could not be read.'); return; }
    const by = str(d.by).slice(0, 60);
    const open = (id) => {
      for (const f of ['#search', '#filter-artist', '#filter-genre', '#filter-guitar', '#filter-status']) if ($(f)) $(f).value = '';
      view = 'sheet';
      selectSong(id);
    };
    const add = () => { songs.push(s); open(s.id); toast('Added to your Song library.'); };
    const twin = s.title.trim() ? songs.find((x) => sameName(x.title, s.title) && sameName(x.artist, s.artist)) : null;
    const fillable = twin && !hasMusic(twin) && hasMusic(s);
    const chips = [s.key && `key ${s.key}`, s.capo > 0 && `capo ${s.capo}`, s.bpm && `${s.bpm} bpm`, s.tuning && s.tuning !== 'Standard' && s.tuning, ...s.tracks.map((t) => t.name || 'Extra part')].filter(Boolean);
    openModal('Shared song',
      h('div', { class: 'modal-body' },
        h('div', { class: 'share-title' }, s.title || 'Untitled'),
        h('p', { class: 'hint' }, [s.artist && `by ${s.artist}`, by && by !== s.artist && `shared by ${by}`].filter(Boolean).join(' · ')),
        h('div', { class: 'song-card-chips' }, chips.map((t) => h('span', { class: 'chip' }, t))),
        h('div', { class: 'share-preview' }, s.sections.map((x) => h('div', null,
          h('h3', null, (x.name || 'Section') + (x.repeat > 1 ? ` ×${x.repeat}` : '')),
          x.progression.trim() || !x.lyrics ? barsView(x.progression, (c) => playChordName(s, c)) : null,
          x.lyrics ? lyricsView(x.lyrics, (c) => playChordName(s, c)) : null))),
        twin ? h('p', { class: 'hint' }, fillable
          ? 'You have this song without chords. You can fill it in with this version.'
          : 'You already have a song with this name. Adding this one keeps both.') : null),
      [h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Not now'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn' + (fillable ? '' : ' primary'), type: 'button', onclick: add }, fillable ? 'Add as a new song' : 'Add to Song library'),
        fillable ? h('button', { class: 'btn primary', type: 'button', onclick: () => {
          if (!songs.includes(twin)) { add(); return; } // deleted meanwhile, for example in another tab
          fillSong(twin, s);
          open(twin.id);
          toast('Chords filled in.');
        } }, 'Fill in my song') : null].filter(Boolean));
  }

  async function openShareCode(code) {
    let d;
    try { d = await SongShare.decode(code); } catch (e) {
      toast('That link does not hold a whole song. Ask for it again.');
      return;
    }
    offerShared(d);
  }

  /** Opens the song in the page's own address, then clears it so a reload doesn't ask again. */
  function receiveShared() {
    const code = SongShare.codeIn(location.hash);
    if (!code) return;
    history.replaceState(null, '', location.pathname + location.search + pageAddress());
    openShareCode(code);
  }

  /** For links opened in another browser than the notebook, such as an app on the home screen. */
  function openSharedDialog() {
    const input = h('input', { class: 'modal-input', placeholder: 'Paste the link', autocomplete: 'off', spellcheck: false });
    const msg = h('p', { class: 'hint' });
    const go = () => {
      const code = SongShare.codeIn(input.value);
      if (!code) { msg.textContent = "That doesn't look like a shared song link."; input.focus(); return; }
      openShareCode(code);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    openModal('Open a shared song',
      h('div', { class: 'modal-body cover-form' }, h('label', null, 'Link', input), msg),
      [h('button', { class: 'btn ghost', type: 'button', onclick: () => { closeModal(); $('#restore-file').click(); } }, 'Choose a file'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', type: 'button', onclick: go }, 'Open')]);
    setTimeout(() => input.focus(), 0);
  }

  // ---------- community ----------
  // Players' own chord versions of songs, with votes. community.js talks to the database.
  const RESUME_KEY = 'songtracker.community.resume'; // the song to go on publishing after signing in
  const REPORT_REASONS = [['rights', "It's copied from a paid book or site"], ['lyrics', 'It has lyrics'], ['rude', 'It is rude or hateful'], ['spam', 'It is spam or not a song']];
  let communityWords = '';
  let communityMine = false;

  const providerName = () => { const p = COMMUNITY_CONFIG.provider; return p === 'github' ? 'GitHub' : p[0].toUpperCase() + p.slice(1); };
  const signInButton = (cls = 'btn small', before) => h('button', { class: cls, type: 'button', onclick: () => { if (before) before(); Community.signIn().catch((e) => toast(e.message)); } }, `Sign in with ${providerName()}`);

  function askSignIn(why, resume) {
    openModal('Sign in', h('div', { class: 'modal-body' }, h('p', { class: 'confirm-text' }, why)),
      [h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'), h('span', { class: 'spacer' }), signInButton('btn primary', resume)]);
  }

  /** One player's version: votes, who made it, and what can be done with it. */
  function versionRow(v, redraw) {
    const own = v.user_id === Community.userId();
    const by = v.profiles ? v.profiles.name : 'a player';
    const cast = (value) => async () => {
      if (!Community.userId()) { askSignIn('Sign in to vote on versions.'); return; }
      const next = v.vote === value ? 0 : value;
      try {
        await Community.vote(v.id, next);
        if (v.vote === 1) v.up--; else if (v.vote === -1) v.down--;
        if (next === 1) v.up++; else if (next === -1) v.down++;
        v.vote = next;
        drawVotes();
      } catch (e) { toast(e.message); }
    };
    const votes = h('div', { class: 'version-votes' });
    const drawVotes = () => {
      const btn = (value, sign, count, label) => h('button', {
        class: 'vote' + (v.vote === value ? ' on' : ''), type: 'button', disabled: own, 'aria-pressed': String(v.vote === value),
        title: own ? 'This is your own version' : label, 'aria-label': `${label}, ${count}`, onclick: cast(value),
      }, `${sign} ${count}`);
      votes.replaceChildren(btn(1, '▲', v.up, 'These chords work'), btn(-1, '▼', v.down, "These chords don't work"));
    };
    drawVotes();
    const chords = [...new Set((Array.isArray(v.data.sections) ? v.data.sections : []).flatMap((s) => chordsIn(str(s && s.progression))))];
    const show = () => offerShared({ song: { ...v.data, title: v.title, artist: v.artist }, by });
    return h('div', { class: 'version', 'data-version': v.id }, votes,
      h('div', { class: 'version-main' },
        h('button', { class: 'version-title', type: 'button', title: 'See the chords', onclick: show }, v.title),
        h('div', { class: 'hint' }, [v.artist ? `by ${v.artist}` : 'original song', `version by ${by}`, v.own && v.artist && 'original song'].filter(Boolean).join(' · ')),
        v.tip ? h('p', { class: 'version-tip' }, v.tip) : null,
        h('div', { class: 'song-card-chips' }, chords.slice(0, 8).map((c) => h('span', { class: 'chip' }, c)), chords.length > 8 ? h('span', { class: 'chip' }, `+${chords.length - 8}`) : null),
        v.hidden ? h('p', { class: 'hint' }, 'Players reported this version, so only you can see it for now.') : null),
      h('div', { class: 'version-actions' },
        h('button', { class: 'btn small', type: 'button', onclick: show }, 'Open'),
        own
          ? v.hidden ? null : h('button', { class: 'btn small ghost', type: 'button', onclick: () => askConfirm({ title: 'Remove version?', message: `Remove your version of "${v.title}" from the Community? Its votes go too. The song in your notebook stays.`, ok: 'Remove' }, async () => {
              try { await Community.remove(v.id); redraw(); } catch (e) { toast(e.message); }
            }) }, 'Remove')
          : h('button', { class: 'btn small ghost', type: 'button', onclick: () => reportVersion(v) }, 'Report')));
  }

  function reportVersion(v) {
    if (!Community.userId()) {
      openModal('Report', h('div', { class: 'modal-body' }, h('p', { class: 'confirm-text' }, 'Sign in to report a version. For a rights question you can also ',
        h('a', { href: Community.contact, target: '_blank', rel: 'noopener noreferrer' }, 'write to us without an account'), '.')),
      [h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'), h('span', { class: 'spacer' }), signInButton('btn primary')]);
      return;
    }
    const reason = h('select', { class: 'modal-input' }, REPORT_REASONS.map(([k, l]) => h('option', { value: k }, l)));
    const details = h('textarea', { class: 'modal-input', rows: 3, maxlength: 500, placeholder: 'Anything that helps us check (optional)' });
    openModal('Report version', h('div', { class: 'modal-body cover-form' },
      h('p', { class: 'hint' }, 'If the chords are only wrong, vote ▼ instead, or publish a better version.'),
      h('label', null, 'What is wrong?', reason), h('label', null, 'Details', details)),
    [h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn danger solid', type: 'button', onclick: async () => {
        try { await Community.report(v.id, reason.value, details.value.trim()); closeModal(); toast('Thanks, your report was sent.'); } catch (e) { toast(e.message); }
      } }, 'Send report')]);
  }

  function renderCommunity() {
    const list = h('div', { class: 'versions' });
    const account = h('div', { class: 'community-account' });
    const more = h('button', { class: 'btn small', type: 'button', hidden: true, onclick: () => load(page + 1) }, 'Show more');
    let page = 0;
    let turn = 0;
    async function load(p) {
      const now = ++turn;
      page = p;
      if (!p) list.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
      more.hidden = true;
      try {
        const got = communityMine ? await Community.mine() : await Community.search(communityWords, p);
        if (now !== turn) return;
        const rows = got.map((v) => versionRow(v, () => load(0)));
        if (p) list.append(...rows);
        else list.replaceChildren(...(rows.length ? rows : [h('p', { class: 'muted' }, communityMine ? 'You have not published any songs yet. Open a song, press Share, then Publish.' : communityWords ? 'No versions found. You could publish the first one.' : 'No songs here yet. Open one of yours, press Share, then Publish.')]));
        more.hidden = communityMine || got.length < 20;
      } catch (e) {
        if (now === turn) list.replaceChildren(h('p', { class: 'muted' }, e.message), h('button', { class: 'btn small', type: 'button', onclick: () => load(0) }, 'Try again'));
      }
    }
    async function drawAccount() {
      if (!Community.userId()) {
        communityMine = false;
        account.replaceChildren(h('span', { class: 'hint' }, 'You can look around freely. Sign in to vote and publish.'), signInButton());
        return;
      }
      const name = await Community.myName().catch(() => '');
      if (!Community.userId()) { drawAccount(); return; } // the sign-in had run out
      account.replaceChildren(
        h('span', { class: 'hint' }, name ? `Signed in as ${name}` : 'Signed in'),
        h('button', { class: 'btn small' + (communityMine ? ' active' : ''), type: 'button', onclick: () => { communityMine = !communityMine; drawAccount(); load(0); } }, 'My versions'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { await Community.signOut(); drawAccount(); load(0); } }, 'Sign out'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => askConfirm({
          title: 'Delete account?', message: 'This deletes your Community account, the versions you published and your votes. Songs in your notebook stay.', ok: 'Delete account',
        }, async () => {
          try { await Community.deleteAccount(); drawAccount(); load(0); toast('Account deleted.'); } catch (e) { toast(e.message); }
        }) }, 'Delete account'));
    }
    let timer;
    const box = h('input', { class: 'modal-input community-search', type: 'search', value: communityWords, placeholder: 'Search songs and artists', 'aria-label': 'Search the Community',
      oninput: (e) => { communityWords = e.target.value.trim(); clearTimeout(timer); timer = setTimeout(() => { if (communityMine) { communityMine = false; drawAccount(); } load(0); }, 350); } });
    drawAccount();
    load(0);
    return h('article', { class: 'page hub community' },
      hubHead('Community'),
      h('p', { class: 'hint' }, "Chords worked out by other players, best rated first. Open one to look at it, play its chords and add it to your notebook."),
      account, box, list, more,
      h('p', { class: 'hint community-rules' }, 'Chords only, no lyrics. Do you own the rights to a song and want a version taken down? ',
        h('a', { href: Community.contact, target: '_blank', rel: 'noopener noreferrer' }, 'Tell us'), '.'));
  }

  /** On a song's sheet: a button that looks up other players' versions. Nothing is looked up before the click. */
  function versionsButton(song) {
    if (!Community.enabled || songKind(song) === 'mine' || !song.title.trim() || !song.artist.trim()) return null;
    return h('div', { class: 'versions-ask' }, h('button', { class: 'btn small', type: 'button', onclick: () => showVersions(song) }, "See players' versions"));
  }

  async function showVersions(song) {
    const list = h('div', { class: 'versions' });
    openModal('Players\' versions', h('div', { class: 'modal-body' }, h('p', { class: 'hint' }, `${song.title} by ${song.artist}`), list),
      [h('span', { class: 'spacer' }), h('button', { class: 'btn', type: 'button', onclick: () => publishSong(song) }, 'Publish mine')]);
    const load = async () => {
      list.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
      try {
        const got = await Community.versionsOf(song.title, song.artist);
        list.replaceChildren(...(got.length ? got.map((v) => versionRow(v, () => showVersions(song))) : [h('p', { class: 'muted' }, 'Nobody has published this song yet.')]));
      } catch (e) { list.replaceChildren(h('p', { class: 'muted' }, e.message), h('button', { class: 'btn small', type: 'button', onclick: load }, 'Try again')); }
    };
    await load();
  }

  async function publishSong(song) {
    const own = songKind(song) === 'mine';
    const data = Community.chordsOnly(song, isChord);
    if (!song.title.trim()) { toast('Give the song a title first.'); return; }
    if (!own && !song.artist.trim()) { toast('Add the artist first, so players can find it.'); return; }
    if (!data.sections.some((s) => chordsIn(s.progression).length)) { toast('Add some chords first.'); return; }
    if (!Community.userId()) {
      askSignIn('Sign in to publish songs. Players see the name you pick, not your email address.', () => sessionStorage.setItem(RESUME_KEY, song.id));
      return;
    }
    let had, before;
    try {
      had = await Community.myName();
      before = had ? (await Community.mine()).find((v) => sameName(v.title, song.title) && sameName(v.artist, song.artist)) : null;
    } catch (e) {
      if (Community.userId()) { toast(e.message); return; }
    }
    if (!Community.userId()) { publishSong(song); return; } // the sign-in had run out
    const name = h('input', { class: 'modal-input', value: had || str(prefs.shareName), placeholder: 'Name other players see', maxlength: 30, autocomplete: 'off' });
    const tip = h('input', { class: 'modal-input', value: before ? before.tip : '', placeholder: 'Like "easy version" or "matches the live recording"', maxlength: 200, autocomplete: 'off' });
    const agree = h('input', { type: 'checkbox' });
    const msg = h('p', { class: 'hint' });
    const go = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (name.value.trim().length < 2) { msg.textContent = 'Pick a name of at least 2 letters.'; name.focus(); return; }
      if (!agree.checked) { msg.textContent = 'Tick the box to publish.'; return; }
      go.disabled = true;
      try {
        if (name.value.trim() !== had) await Community.setName(name.value.trim());
        await Community.publish({ title: song.title, artist: song.artist, own, tip: tip.value, data });
        closeModal();
        communityMine = true;
        setTab('community');
        toast('Published. Thank you!');
      } catch (e) { msg.textContent = e.message; go.disabled = false; }
    } }, 'Publish');
    openModal('Publish to the Community', h('div', { class: 'modal-body cover-form' },
      h('p', { class: 'confirm-text' }, `Everyone will be able to see your chords for "${song.title}". Lyrics, tabs, notes and links stay private. Publishing it again replaces your version.`),
      h('label', null, 'Your name', name), h('label', null, 'About this version (optional)', tip),
      h('label', { class: 'share-check' }, agree, own ? ' I wrote this song' : ' I worked these chords out myself, not from a paid book or site'), msg),
    [h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'), h('span', { class: 'spacer' }), go]);
  }

  /** Runs once at the start: picks up where a sign-in left off. */
  async function resumeCommunity() {
    try {
      if (!await Community.finishSignIn()) return;
      const song = songs.find((s) => s.id === sessionStorage.getItem(RESUME_KEY));
      sessionStorage.removeItem(RESUME_KEY);
      if (song) { selectSong(song.id); publishSong(song); } else setTab('community');
    } catch (e) { toast(e.message); }
  }

  // ---------- backup ----------
  /** Downloads songs, library and settings as one JSON file. */
  function downloadBackup() {
    const data = { app: 'six-string-notebook', version: 1, savedAt: new Date().toISOString(), songs, library, prefs };
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `six-string-notebook-backup-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Backup downloaded. Keep the file somewhere safe.');
  }

  /** Reads a backup file and asks whether to replace everything or add its songs. */
  function restoreBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let d;
      try { d = JSON.parse(reader.result); } catch (e) { d = null; }
      if (SongShare.isShared(d)) { offerShared(d); return; }
      if (!d || !['six-string-notebook', 'songtracker'].includes(d.app) || !Array.isArray(d.songs)) {
        toast(`That file is not a ${APP_NAME} backup.`);
        return;
      }
      const incoming = d.songs.map(normalizeSong);
      const when = d.savedAt ? new Date(d.savedAt).toLocaleDateString() : 'an unknown date';
      const finish = (replace) => {
        closeModal();
        const lib = normalizeLibrary(d.library);
        if (replace) {
          songs = incoming;
          library = lib;
          if (d.prefs && typeof d.prefs === 'object') Object.assign(prefs, d.prefs);
        } else {
          const untouched = untouchedChecker();
          mergeKeepingBoth(songs, incoming, untouched, 'from backup');
          for (const k of LIBRARY_KINDS) mergeKeepingBoth(library[k], lib[k], untouched, 'from backup');
          library.genres = uniqueSorted([...library.genres, ...lib.genres]);
        }
        if (!current() && songs.length) currentId = songs[0].id;
        persist();
        saveLibrary();
        savePrefs();
        renderAll();
        toast(`Restored ${incoming.length} song${incoming.length === 1 ? '' : 's'} from ${when}.`);
      };
      openModal('Restore backup',
        h('div', { class: 'modal-body' }, h('p', { class: 'confirm-text' }, `This backup from ${when} has ${incoming.length} song${incoming.length === 1 ? '' : 's'}. Replace everything in the app with it, or add its songs to the ones here?`)),
        [h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'),
          h('button', { class: 'btn', type: 'button', onclick: () => finish(false) }, 'Add to mine'),
          h('button', { class: 'btn danger solid', type: 'button', onclick: () => finish(true) }, 'Replace all')]);
    };
    reader.readAsText(file);
  }

  // Copies everything to the copy of the app served by start.command.
  function moveToServer() {
    const payload = JSON.stringify({ songs, library, seeded: prefs.seeded || [], currentId });
    const b64 = btoa(unescape(encodeURIComponent(payload)));
    window.open(`${SERVER_URL}#transfer=${b64}`, '_blank');
  }

  const LIBRARY_KINDS = ['chords', 'progressions', 'tunings', 'warmups', 'pedals'];

  /** Text that is equal for two items with the same content, whatever their ids and save times. */
  function contentKey(item) {
    const ids = new Map();
    return JSON.stringify({ ...item, id: '' }, (k, v) => {
      if (k === 'updated' || k === 'migrations') return undefined;
      // Number ids by first appearance, so a section still has to point at the same pattern and tone.
      if (v && typeof v === 'string' && ['id', 'patternId', 'toneId', 'syncLinkId'].includes(k)) {
        if (!ids.has(v)) ids.set(v, ids.size + 1);
        return ids.get(v);
      }
      return v;
    });
  }

  /** Tells whether an item is a starter song or progression the user has not changed. */
  function untouchedChecker() {
    const starters = [
      ...(typeof STARTER_SONGS === 'undefined' ? [] : STARTER_SONGS.map(normalizeSong)),
      ...normalizeLibrary({ progressions: STARTER_PROGRESSIONS }).progressions,
    ];
    const keys = new Map(starters.map((x) => [x.id, contentKey(x)]));
    return (item) => keys.has(item.id) && keys.get(item.id) === contentKey(item);
  }

  /**
   * Adds incoming items to list without losing any version. When both sides changed the
   * same item, the incoming one is added under a new id, with the tag after its name.
   * Returns a map from incoming ids to the ids they have in list, where those differ.
   */
  function mergeKeepingBoth(list, incoming, untouched, tag = 'moved') {
    const newIds = new Map();
    const here = new Map(list.map((x) => [contentKey(x), x.id]));
    for (const item of incoming) {
      const key = contentKey(item);
      if (here.has(key)) { newIds.set(item.id, here.get(key)); continue; }
      const at = list.findIndex((x) => x.id === item.id);
      // The same song with only another learning status is not a second version of it.
      if (at >= 0 && 'status' in item && contentKey({ ...item, status: '' }) === contentKey({ ...list[at], status: '' })) {
        if (!list[at].status) list[at].status = item.status;
        continue;
      }
      if (at < 0) list.push(item);
      else if (untouched(list[at])) list[at] = item;
      else if (!untouched(item)) {
        const copy = { ...item, id: uid() };
        // A chord keeps its name, because the name is what says which chord it is.
        if ('title' in copy) copy.title = `${copy.title || 'Untitled'} (${tag})`;
        else if (!Array.isArray(copy.frets)) copy.name = `${copy.name || 'Untitled'} (${tag})`;
        const copyKey = contentKey(copy);
        // Moving the same songs twice should not add a second copy.
        if (here.has(copyKey)) copy.id = here.get(copyKey);
        else list.push(copy);
        newIds.set(item.id, copy.id);
      }
    }
    return newIds;
  }

  function receiveTransfer() {
    const m = /^#transfer=(.+)$/.exec(location.hash);
    if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    try {
      const d = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
      const incoming = (d.songs || []).map(normalizeSong);
      const lib = d.library ? normalizeLibrary(d.library) : null;
      const untouched = untouchedChecker();
      // Whether replacing list with moved would lose something the user made or changed here.
      const losesWork = (list, moved) => {
        const keys = new Set(moved.map(contentKey));
        return list.some((x) => !untouched(x) && !keys.has(contentKey(x)));
      };
      const hasOwnWork = losesWork(songs, incoming) || (!!lib && (
        LIBRARY_KINDS.some((k) => losesWork(library[k], lib[k])) || library.genres.some((g) => !lib.genres.includes(g))));
      const finish = (replace) => {
        let openId = d.currentId;
        if (replace) {
          songs = incoming;
          if (lib) library = lib;
        } else {
          openId = mergeKeepingBoth(songs, incoming, untouched).get(openId) || openId;
          if (lib) {
            for (const k of LIBRARY_KINDS) mergeKeepingBoth(library[k], lib[k], untouched);
            library.genres = uniqueSorted([...library.genres, ...lib.genres]);
          }
        }
        prefs.seeded = [...new Set([...(prefs.seeded || []), ...(d.seeded || [])])];
        prefs.librarySeeded = true;
        savePrefs();
        if (openId && songs.some((s) => s.id === openId)) currentId = openId;
        if (!current() && songs.length) currentId = songs[0].id;
        persist();
        saveLibrary();
        renderAll();
        setTimeout(() => toast(`Moved ${incoming.length} songs here. Use this window from now on.`), 300);
      };
      if (!hasOwnWork) finish(true);
      else {
        // Runs after the first render, so the question shows over the app.
        setTimeout(() => askConfirm({
          title: 'Moving songs',
          message: `This window has songs, chords or other work that you did not move. Replace everything here with the ${incoming.length} songs and the saved items you moved, or keep both sets?`,
          ok: 'Replace', cancel: 'Keep both', danger: false,
        }, () => finish(true), () => finish(false)), 0);
      }
    } catch (e) {
      toast('Could not move songs: ' + e.message);
    }
  }

  // ---------- home ----------
  function songCard(s) {
    const pcs = parseTuning(s.tuning);
    const tname = pcs ? tuningNameFor(pcs) || tuningLabel(pcs) : s.tuning;
    const chips = [GUITAR_TYPES[s.instrument], s.tracks.length && `${s.tracks.length + 1} tracks`, s.key && `key ${s.key}`, s.capo > 0 && `capo ${s.capo}`, tname && tname !== 'Standard' && tname, s.genre].filter(Boolean);
    return h('button', { class: 'song-card kind-' + songKind(s), type: 'button', onclick: () => openSong(s.id) },
      h('span', { class: 'song-card-title' }, s.title || 'Untitled'),
      h('span', { class: 'song-card-artist' }, s.artist ? `by ${s.artist}` : ' '),
      h('span', { class: 'song-card-chips' }, chips.map((t) => h('span', { class: 'chip' }, t))));
  }

  // ---------- songs page ----------
  // Every song in one sortable table. The sidebar search and filters narrow it.
  const SONG_COLS = [
    ['title', 'Song', (s) => (s.title || 'Untitled').toLowerCase()],
    ['artist', 'Artist', (s) => s.artist.toLowerCase() || '\uffff'],
    ['status', 'Status', (s) => (s.status ? Object.keys(STATUSES).indexOf(s.status) : 9)],
    ['genre', 'Genre', (s) => s.genre.toLowerCase() || '\uffff'],
    ['key', 'Key', (s) => (s.key ? rootPc(s.key) * 2 + (/m(?!aj)/.test(s.key) ? 1 : 0) : 999)],
    ['bpm', 'Tempo', (s) => (s.bpm == null ? 999 : s.bpm)],
    ['tuning', 'Tuning', (s) => s.tuning.toLowerCase() || '\uffff'],
    ['capo', 'Capo', (s) => s.capo || 0],
    ['parts', 'Parts', (s) => s.tracks.length],
    ['updated', 'Edited', (s) => -s.updated],
  ];

  function songsSort() {
    const st = Object.assign({ by: 'title', dir: 1 }, prefs.songsSort || {});
    if (!SONG_COLS.some(([k]) => k === st.by)) st.by = 'title';
    return st;
  }

  const agoText = (t) => {
    const d = (Date.now() - t) / 86400000;
    if (d < 1) return 'today';
    if (d < 2) return 'yesterday';
    if (d < 30) return `${Math.floor(d)} days ago`;
    return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };

  function drawSongsTable() {
    const holder = $('#songs-table');
    if (!holder) return;
    const st = songsSort();
    const kind = prefs.songsKind === 'mine' || prefs.songsKind === 'library' ? prefs.songsKind : 'all';
    const { list, filtering } = filteredSongs();
    const rows = list.filter((s) => kind === 'all' || songKind(s) === kind);
    const get = SONG_COLS.find(([k]) => k === st.by)[2];
    rows.sort((a, b) => {
      const x = get(a), y = get(b);
      return (x < y ? -1 : x > y ? 1 : 0) * st.dir || (a.title || '').localeCompare(b.title || '');
    });
    const head = h('tr', null, SONG_COLS.map(([k, label]) => h('th', { class: 'col-' + k },
      h('button', {
        class: 'th-sort' + (st.by === k ? ' on' : ''), type: 'button',
        onclick: () => { prefs.songsSort = { by: k, dir: st.by === k ? -st.dir : 1 }; savePrefs(); drawSongsTable(); },
      }, label, st.by === k ? (st.dir > 0 ? ' ▴' : ' ▾') : ''))));
    const body = rows.map((s) => h('tr', { class: 'song-row kind-' + songKind(s), tabindex: 0, onclick: () => openSong(s.id), onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openSong(s.id); } },
      h('td', { class: 'col-title' }, h('span', { class: 'kind-dot ' + songKind(s) }), s.title || 'Untitled'),
      h('td', { class: 'col-artist' }, s.artist),
      h('td', { class: 'col-status' }, songKind(s) === 'mine' ? null : statusSelect(s)),
      h('td', { class: 'col-genre' }, s.genre),
      h('td', { class: 'col-key' }, s.key),
      h('td', { class: 'col-bpm' }, s.bpm == null ? '' : String(s.bpm)),
      h('td', { class: 'col-tuning' }, s.tuning),
      h('td', { class: 'col-capo' }, s.capo ? String(s.capo) : ''),
      h('td', { class: 'col-parts' }, s.tracks.length ? String(s.tracks.length + 1) : ''),
      h('td', { class: 'col-updated' }, agoText(s.updated))));
    holder.replaceChildren(rows.length
      ? h('table', { class: 'songs-table' }, h('thead', null, head), h('tbody', null, body))
      : h('p', { class: 'muted' }, filtering ? 'No songs match the search and filters.' : 'No songs here yet.'));
    drawArtistProgress();
    const count = $('#songs-count');
    if (count) count.textContent = `${rows.length} song${rows.length === 1 ? '' : 's'}` + (filtering ? ' match' : '');
  }

  // ---------- learning status ----------
  function setStatus(song, status) {
    song.status = status;
    song.updated = Date.now();
    persist();
    renderSongList();
  }

  /** On a song's page: Want to learn / Learning / Can play. Clicking the marked one clears it. */
  function statusRow(song) {
    if (songKind(song) === 'mine') return null;
    const row = h('div', { class: 'status-row', role: 'group', 'aria-label': 'Learning status' });
    const draw = () => row.replaceChildren(...Object.entries(STATUSES).map(([k, label]) => h('button', {
      type: 'button', class: 'status-btn ' + k + (song.status === k ? ' on' : ''), 'aria-pressed': String(song.status === k),
      onclick: () => { setStatus(song, song.status === k ? '' : k); draw(); },
    }, label)));
    draw();
    return row;
  }

  /** In the Songs table: change the status without opening the song. */
  function statusSelect(song) {
    const stop = (e) => e.stopPropagation();
    const sel = h('select', {
      class: 'status-select ' + song.status, value: song.status, 'aria-label': `Learning status of ${song.title || 'Untitled'}`,
      onclick: stop, onkeydown: stop,
      onchange: () => { setStatus(song, sel.value); sel.className = 'status-select ' + sel.value; drawArtistProgress(); },
    }, h('option', { value: '' }, '—'), Object.entries(STATUSES).map(([k, label]) => h('option', { value: k }, label)));
    return sel;
  }

  /** Library songs by each artist, with how many can be played: [{ name, total, known, learning, marked }] */
  function artistTotals() {
    const map = new Map();
    for (const s of songs) {
      const key = s.artist.trim().toLowerCase();
      if (!key || songKind(s) === 'mine') continue;
      if (!map.has(key)) map.set(key, { name: s.artist.trim(), total: 0, known: 0, learning: 0, marked: 0 });
      const a = map.get(key);
      a.total++;
      if (s.status) a.marked++;
      if (s.status === 'known') a.known++;
      if (s.status === 'learning') a.learning++;
    }
    return [...map.values()];
  }

  function progressBar(a) {
    return h('span', { class: 'progress', 'aria-hidden': 'true' },
      h('span', { class: 'progress-known', style: `width:${(a.known / a.total) * 100}%` }),
      h('span', { class: 'progress-learning', style: `width:${(a.learning / a.total) * 100}%` }));
  }

  const progressText = (a) => `Can play ${a.known} of ${a.total}` + (a.learning ? ` · learning ${a.learning}` : '');

  /** On the Songs page, above the table, while the sidebar filters to one artist. */
  function drawArtistProgress() {
    const holder = $('#artist-progress');
    if (!holder) return;
    const name = $('#filter-artist').value.trim().toLowerCase();
    const a = name && artistTotals().find((x) => x.name.toLowerCase() === name);
    holder.replaceChildren(...(a ? [h('div', { class: 'artist-progress' }, h('b', null, a.name), progressBar(a), h('span', { class: 'hint' }, progressText(a)))] : []));
  }

  /** The Songs page with only this artist's songs. */
  function showArtist(name) {
    clearFilters();
    renderSongList();
    const sel = $('#filter-artist');
    const opt = [...sel.options].find((o) => o.value.trim().toLowerCase() === name.trim().toLowerCase());
    if (opt) sel.value = opt.value;
    prefs.songsKind = 'all';
    savePrefs();
    renderSongList();
    setTab('allsongs');
  }

  function artistCard(a) {
    return h('button', { class: 'artist-card', type: 'button', onclick: () => showArtist(a.name) },
      h('span', { class: 'song-card-title' }, a.name), progressBar(a), h('span', { class: 'song-card-artist' }, progressText(a)));
  }

  function renderSongsPage() {
    const page = h('article', { class: 'page hub songs-page' });
    const kind = prefs.songsKind === 'mine' || prefs.songsKind === 'library' ? prefs.songsKind : 'all';
    const seg = h('div', { class: 'seg kind-pick' }, [['all', 'All'], ['mine', 'My songs'], ['library', 'Song library']].map(([k, l]) =>
      h('button', { type: 'button', class: kind === k ? 'active library' : '', onclick: () => { prefs.songsKind = k; savePrefs(); renderMain(); } }, l)));
    const pickRandom = () => {
      const pool = filteredSongs().list.filter((s) => kind === 'all' || songKind(s) === kind);
      if (!pool.length) return;
      openSong(pool[Math.floor(Math.random() * pool.length)].id);
    };
    appendAll(page,
      hubHead('Songs', null),
      h('div', { class: 'songs-bar' }, seg, h('span', { id: 'songs-count', class: 'hint' }), h('span', { class: 'spacer' }),
        h('select', { class: 'btn small sort-pick', 'aria-label': 'Sort songs', value: songsSort().by, onchange: (e) => { prefs.songsSort = { by: e.target.value, dir: 1 }; savePrefs(); drawSongsTable(); } },
          SONG_COLS.filter(([k]) => k !== 'parts').map(([k, label]) => h('option', { value: k }, label === 'Song' ? 'Sort: title' : `Sort: ${label.toLowerCase()}`))),
        h('button', { class: 'btn small ghost', type: 'button', title: 'Open a random song from this list', onclick: pickRandom }, 'Random song'),
        h('button', { class: 'btn small', type: 'button', title: "Add an artist's albums and songs", onclick: () => addArtist() }, '+ Add artist')),
      h('div', { id: 'artist-progress' }),
      h('div', { id: 'songs-table', class: 'songs-table-wrap' }));
    queueMicrotask(drawSongsTable);
    return page;
  }

  function renderHome() {
    const mine = songs.filter((s) => songKind(s) === 'mine');
    const starters = songs.filter((s) => songKind(s) === 'library');
    const recent = (Array.isArray(prefs.recent) ? prefs.recent : []).map((id) => songs.find((s) => s.id === id)).filter(Boolean).slice(0, 4);
    const learning = songs.filter((s) => s.status === 'learning' && !recent.includes(s)).sort((a, b) => b.updated - a.updated);
    // Totals: everything each hub shows, not only what the user created.
    const tuningList = allTunings();
    const chordNames = new Set(allSongChords().map((c) => canonicalChord(c.name)));
    for (const c of library.chords) chordNames.add(canonicalChord(c.name));
    const chordTotal = chordNames.size;
    const tile = (t, title, count, color) =>
      h('button', { class: `home-tile ${color}`, type: 'button', onclick: () => { focusTuning = null; setTab(t); } },
        h('span', { class: 'home-tile-title' }, title),
        h('span', { class: 'home-tile-count' }, String(count)));
    const genres = new Map();
    for (const s of sortByTitle(starters)) {
      const g = s.genre || 'Other';
      if (!genres.has(g)) genres.set(g, []);
      genres.get(g).push(s);
    }
    // Artists with several songs where at least one is marked, the ones being learned first.
    const artists = artistTotals().filter((a) => a.total > 1 && a.marked)
      .sort((a, b) => b.learning - a.learning || b.known - a.known || a.name.localeCompare(b.name));
    return h('article', { class: 'page hub' },
      hubHead(APP_NAME),
      h('div', { class: 'home-tiles' },
        tile('chords', 'Chord Book', chordTotal, 'green'),
        tile('progressions', 'Progressions', library.progressions.length, 'pink'),
        tile('tunings', 'Tunings', tuningList.length, 'blue'),
        tile('scales', 'Scales', SCALES.length, 'teal'),
        tile('warmups', 'Warm-ups', WARMUPS.length + 1, 'orange')),
      recent.length ? h('section', { class: 'block' }, boxLabel('Recent', 'orange'), h('div', { class: 'song-cards' }, recent.map(songCard))) : null,
      learning.length ? h('section', { class: 'block' }, boxLabel('Learning', 'orange'), limitedGrid('home-learning', 'song-cards', learning, songCard, 8)) : null,
      artists.length ? h('section', { class: 'block' }, boxLabel('Artists', 'teal'), limitedGrid('home-artists', 'song-cards', artists, artistCard, 8)) : null,
      h('section', { class: 'block' },
        boxLabel('My songs', 'purple'),
        mine.length ? limitedGrid('home-mine', 'song-cards', sortByTitle(mine), songCard, 12) : h('p', { class: 'muted' }, 'Songs you write show up here. ', h('button', { class: 'linkish', type: 'button', onclick: () => newSong('mine') }, 'Start one'))),
      starters.length
        ? h('section', { class: 'block' }, boxLabel('Song Library', 'red'),
            // Genre headings only help when genres hold several songs; otherwise one grid
            // (each card already shows its genre as a chip).
            [...genres.values()].some((list) => list.length > 2)
              ? [...genres].sort(([a], [b]) => (a === 'Other' ? -1 : b === 'Other' ? 1 : a.localeCompare(b))).map(([g, list]) => h('div', { class: 'genre-group' }, h('h3', { class: 'genre-title' }, g), limitedGrid('home-genre-' + g, 'song-cards', list, songCard, 9)))
              : limitedGrid('home-library', 'song-cards', sortByTitle(starters), songCard, 12))
        : null);
  }

  // ---------- chord book ----------
  function songsUsingChord(name) {
    const can = canonicalChord(name);
    return sortByTitle(songs.filter((s) => s.sections.some((sec) => chordsIn(sec.progression).some((c) => canonicalChord(c) === can))))
      .map((song) => ({ song }));
  }

  function allSongChords() {
    const map = new Map();
    for (const s of songs) {
      for (const name of songChordNames(s)) {
        const can = canonicalChord(name);
        if (!map.has(can)) map.set(can, { name, song: s });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  function chordCardBody(name, shape, onclick) {
    const svg = chordSVG(shape ? shape.frets : [-1, -1, -1, -1, -1, -1], {
      baseFret: shape && shape.baseFret,
      roots: shape ? (Array.isArray(shape.roots) ? shape.roots : autoRoots(name, shape.frets)) : [],
      unknown: !shape,
      scale: 1.35,
    });
    const tile = h(onclick ? 'button' : 'div', { class: 'chord-tile', type: onclick ? 'button' : null, title: onclick ? `Edit ${name}` : null, onclick },
      h('div', { class: 'chord-name' }, name || '?'),
      h('div', { class: 'chord-diagram', html: svg }),
      shape ? h('div', { class: 'chord-frets' }, shape.frets.map((f) => (f < 0 ? 'x' : f)).join(' ')) : null);
    return h('div', { class: 'chord-wrap' }, tile, shape ? playButton(() => playFrets(shape.frets), `Hear ${name || 'chord'}`) : null);
  }

  function removeBookChord(c) {
    const at = library.chords.indexOf(c);
    library.chords = library.chords.filter((x) => x !== c);
    saveLibrary();
    renderInPlace();
    offerUndo(`${c.name || 'the chord'} from your Chord Book`, () => library.chords, c, at, libraryChanged);
  }

  function editBookChord(c) {
    chordEditor({
      title: c ? c.name || 'Chord' : 'New chord',
      name: c ? c.name : '',
      lockName: false,
      existing: c,
      tuningText: '',
      onSave: (n, shape) => {
        if (c) Object.assign(c, { name: n }, shape);
        else library.chords.push({ id: uid(), name: n, ...shape });
        saveLibrary();
        renderMain();
      },
      remove: c ? { label: 'Delete', run: () => removeBookChord(c) } : null,
    });
  }

  let bookQuery = '';
  const BOOK_SORTS = [['az', 'A–Z'], ['root', 'By root note'], ['used', 'Most used'], ['saved', 'Saved first']];
  const ROOT_PC = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
  const rootPc = (name) => { const m = /^([A-G][#b]?)/.exec(name || ''); return m && m[1] in ROOT_PC ? ROOT_PC[m[1]] : 99; };

  /** One list: chords saved in the book plus every chord your songs use. */
  function chordBookEntries() {
    // Every saved shape gets its own card, also when two share a name.
    const entries = library.chords.map((c) => ({ name: c.name, saved: c, shape: c, songs: [] }));
    const names = new Set(library.chords.map((c) => canonicalChord(c.name)));
    for (const x of allSongChords()) {
      if (!names.has(canonicalChord(x.name))) entries.push({ name: x.name, saved: null, shape: shapeFor(x.song, x.name), songs: [] });
    }
    for (const e of entries) e.songs = songsUsingChord(e.name);
    return entries;
  }

  function renderChordBook() {
    const page = h('article', { class: 'page hub' });
    const sort = BOOK_SORTS.some(([k]) => k === prefs.bookSort) ? prefs.bookSort : 'az';
    appendAll(page, hubHead('Chord Book', null,
      h('button', { class: 'btn small', type: 'button', onclick: () => editBookChord(null) }, '+ Add chord')));
    const entries = chordBookEntries();
    const card = (e) => h('div', { class: 'book-card' + (e.saved ? ' saved' : '') },
      chordCardBody(e.name, e.shape, e.saved ? () => editBookChord(e.saved) : null),
      h('button', {
        class: 'btn small' + (e.saved ? ' active' : ''), type: 'button', disabled: !e.saved && !e.shape,
        title: e.saved ? 'Saved in your Chord Book. Click to unsave.' : 'Save this chord to your Chord Book',
        onclick: () => {
          if (e.saved) {
            const drop = () => removeBookChord(e.saved);
            // A saved chord no song uses would disappear completely, so ask first.
            askConfirm({ need: !e.songs.length, title: 'Unsave chord?', message: `${e.name} isn't in any song, so it will be removed from the Chord Book.`, ok: 'Remove' }, drop);
            return;
          }
          addToBook(e.name, {
            frets: e.shape.frets.slice(),
            baseFret: e.shape.baseFret || autoBaseFret(e.shape.frets),
            roots: e.shape.custom && Array.isArray(e.shape.roots) ? e.shape.roots.slice() : undefined,
          });
          renderMain();
        },
      }, e.saved ? '♥ Saved' : '♡ Save'),
      h('div', { class: 'used-in' }, songLinks(e.songs, 'Not in any song yet')));
    const holder = h('div');
    const draw = () => {
      const q = bookQuery.trim().toLowerCase();
      const list = (q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries.slice());
      const az = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
      const order = {
        az,
        root: (a, b) => rootPc(a.name) - rootPc(b.name) || az(a, b),
        used: (a, b) => b.songs.length - a.songs.length || az(a, b),
        saved: (a, b) => (b.saved ? 1 : 0) - (a.saved ? 1 : 0) || az(a, b),
      }[sort];
      list.sort(order);
      holder.replaceChildren(list.length
        ? limitedGrid('book-all', 'book-grid', list, card, q ? 1000 : 24)
        : h('p', { class: 'muted' }, entries.length ? 'No chords match.' : 'No chords yet. Add one, or write chords in a song.'));
    };
    draw();
    const filter = h('input', {
      class: 'book-filter', type: 'search', placeholder: 'Find a chord…', value: bookQuery,
      oninput: (e) => { bookQuery = e.target.value; draw(); },
    });
    const sortSel = h('select', { class: 'btn small scale-select', 'aria-label': 'Sort chords', value: sort, onchange: (e) => { prefs.bookSort = e.target.value; savePrefs(); renderMain(); } },
      BOOK_SORTS.map(([k, l]) => h('option', { value: k }, l)));
    appendAll(page, h('section', { class: 'block' },
      h('div', { class: 'block-head' }, boxLabel(`Chords · ${entries.length}`, 'green'), h('span', { class: 'spacer' }), filter, sortSel),
      holder));
    return page;
  }

  // ---------- progressions ----------
  function saveSectionProgression(song, s) {
    if (!chordSeq(s.progression).length) {
      toast('Add some chords to this section first');
      return;
    }
    if (library.progressions.some((p) => p.text.trim() === s.progression.trim())) {
      toast('That progression is already saved');
      return;
    }
    library.progressions.unshift({ id: uid(), name: `${song.title || 'Untitled'} – ${s.name || 'Section'}`, text: s.progression, key: song.key, notes: '' });
    saveLibrary();
    toast('Saved to Progressions');
  }

  function progUsedIn(p) {
    const hits = [];
    for (const s of sortByTitle(songs)) {
      for (const sec of s.sections) {
        const m = findProgression(p.text, sec.progression);
        if (m) hits.push({ song: s, detail: `${sec.name || 'section'}${m.shift ? ` · starts on ${PREFERRED_NAMES[m.start]}` : ''}` });
      }
    }
    const enough = chordSeq(p.text).length >= 2;
    return [h('span', { class: 'used-label' }, 'Heard in'), ...songLinks(hits, enough ? 'No songs with this progression yet.' : 'Add two or more chords to find songs that use it.')];
  }

  // ---------- progression playback ----------
  // Strums a progression bar by bar. Chords in one bar share it equally.
  const PROG_STRUMS = [
    ['once', 'One strum per chord'],
    ['beats', 'Every beat (D D D D)'],
    ['pop', 'Pop strum (D DU UDU)'],
    ['eighths', 'Eighths (DUDUDUDU)'],
  ];

  /** Schedules one strum of `frets` at time `when` into `out`; up strums go high to low and softer. */
  function strumInto(out, frets, when, up, tuning = STANDARD_TUNING, capo = 0) {
    const ctx = ac();
    const order = up ? [5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5];
    const g = ctx.createGain();
    g.gain.value = up ? 0.55 : 0.85;
    g.connect(out);
    let k = 0;
    for (const i of order) {
      if (frets[i] < 0) continue;
      if (up && k >= 4) break; // upstrokes catch only the higher strings
      const src = ctx.createBufferSource();
      src.buffer = pluckBuffer(openMidi(i, tuning[i]) + capo + frets[i]);
      src.connect(g);
      src.start(when + k * (up ? 0.018 : 0.025));
      k++;
    }
  }

  /** Strum symbols for one bar: one character per eighth note. */
  function barStrums(style, beats) {
    const n = beats * 2;
    if (style === 'beats') return Array.from({ length: n }, (_, i) => (i % 2 ? ' ' : 'D')).join('');
    if (style === 'eighths') return Array.from({ length: n }, (_, i) => (i % 2 ? 'U' : 'D')).join('');
    if (style === 'pop') return 'D DU UDU'.repeat(2).slice(0, n);
    return 'D' + ' '.repeat(n - 1);
  }

  function playProgression(text, barsEl, btn, cfg) {
    const wasThis = tuningPlay.btn === btn;
    stopTuningPlay();
    if (wasThis) return;
    const rows = parseProgression(text);
    const bars = rows.flat().map((bar) => bar.filter((c) => isChord(c)));
    if (!bars.some((b) => b.length)) { toast('Write some chords first, like G | D | Em | C'); return; }
    const ctx = ac();
    ctx.resume();
    const out = ctx.createGain();
    out.gain.value = 0.3;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 4200;
    out.connect(lp).connect(audio.master);
    const buttons = [...barsEl.querySelectorAll('.bar-chord, button.ly-chord')];
    Object.assign(tuningPlay, { out, timers: [], pills: buttons, btn, label: btn.innerHTML });
    btn.classList.add('playing');
    btn.innerHTML = '■ Stop';
    const shape = cfg.shape || ((name) => { const sh = drillShape(name); return sh ? sh.frets : null; });
    const tuning = cfg.tuning || STANDARD_TUNING;
    const capo = cfg.capo || 0;
    const perBar = cfg.eighths || cfg.beats * 2;
    // One symbol per eighth note: 'D', 'U' or '' (rest). A song's own pattern is
    // repeated or cut to fill the bar.
    const strums = cfg.steps
      ? Array.from({ length: perBar }, (_, i) => cfg.steps[i % cfg.steps.length])
      : [...barStrums(cfg.strum, perBar / 2)].map((c) => (c === ' ' ? '' : c));
    const once = !cfg.steps && cfg.strum === 'once';
    const perCopy = bars.reduce((n, b) => n + b.length, 0);
    const playBars = Array.from({ length: Math.max(1, cfg.repeat || 1) }, () => bars).flat();
    const pass = (t0) => {
      const eighth = 30 / cfg.bpm;
      let t = t0, btnIndex = 0;
      for (const bar of playBars) {
        if (cfg.click) for (let b = 0; b < perBar / 2; b++) clickSound(t + b * 2 * eighth, b === 0);
        bar.forEach((name, ci) => {
          const startE = Math.round((ci * perBar) / bar.length);
          const endE = Math.round(((ci + 1) * perBar) / bar.length);
          const frets = shape(name);
          const el = buttons.length === perCopy ? buttons[btnIndex++ % perCopy] : null;
          const at = (t + startE * eighth - ctx.currentTime) * 1000;
          if (el) tuningPlay.timers.push(setTimeout(() => el.classList.add('ringing'), at), setTimeout(() => el.classList.remove('ringing'), at + (endE - startE) * eighth * 1000));
          if (!frets) return;
          if (once) { strumInto(out, frets, t + startE * eighth, false, tuning, capo); return; }
          for (let e = startE; e < endE; e++) {
            // a new chord always gets a downstroke on its first eighth
            const sym = e === startE && !strums[e] ? 'D' : strums[e];
            if (sym === 'D' || sym === 'U') strumInto(out, frets, t + e * eighth, sym === 'U', tuning, capo);
          }
        });
        t += perBar * eighth;
      }
      tuningPlay.timers.push(setTimeout(() => {
        if (tuningPlay.out !== out) return;
        if (cfg.loop) pass(t);
        else tuningPlay.timers.push(setTimeout(() => { if (tuningPlay.out === out) stopTuningPlay(); }, 1500));
      }, Math.max(0, (t - ctx.currentTime - 0.25) * 1000)));
    };
    pass(ctx.currentTime + 0.1);
  }

  function progPlayRow(p, barsHolder) {
    prefs.progPlay = prefs.progPlay || {};
    const cfg = Object.assign({ bpm: 90, beats: 4, strum: 'pop', loop: true, click: true }, prefs.progPlay[p.id] || {});
    const save = () => { prefs.progPlay[p.id] = cfg; savePrefs(); };
    const bpmIn = h('input', { class: 'speed-bpm', 'aria-label': 'Tempo', type: 'number', min: 30, max: 240, value: cfg.bpm, onchange: (e) => { cfg.bpm = Math.max(30, Math.min(240, num(e.target.value, 90))); e.target.value = cfg.bpm; save(); } });
    const setTo = (v) => { cfg.bpm = Math.max(30, Math.min(240, v)); bpmIn.value = cfg.bpm; save(); };
    return h('div', { class: 'speed-row compact prog-play' },
      h('button', { class: 'btn small play-scale', type: 'button', onclick: (e) => playProgression(p.text, barsHolder, e.currentTarget, cfg) }, '▶ Play'),
      h('span', { class: 'speed-group' },
        h('button', { class: 'btn small', type: 'button', title: 'Slower', onclick: () => setTo(cfg.bpm - 5) }, '−'),
        bpmIn, h('span', { class: 'tool-label' }, 'bpm'),
        h('button', { class: 'btn small', type: 'button', title: 'Faster', onclick: () => setTo(cfg.bpm + 5) }, '+')),
      h('select', { class: 'btn small scale-select', value: String(cfg.beats), title: 'Beats in each bar', onchange: (e) => { cfg.beats = +e.target.value; save(); } },
        [[4, '4 beats a bar'], [3, '3 beats a bar'], [2, '2 beats a bar']].map(([v, l]) => h('option', { value: String(v) }, l))),
      h('select', { class: 'btn small scale-select', 'aria-label': 'Strum', value: cfg.strum, onchange: (e) => { cfg.strum = e.target.value; save(); } },
        PROG_STRUMS.map(([v, l]) => h('option', { value: v }, l))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg.loop, onchange: (e) => { cfg.loop = e.target.checked; save(); } }), ' loop'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg.click, onchange: (e) => { cfg.click = e.target.checked; save(); } }), ' click'));
  }

  function progCard(p) {
    const bars = h('div', { class: 'bars-wrap' });
    const roman = h('div', { class: 'roman' });
    const used = h('div', { class: 'used-in' });
    const refresh = () => {
      if (tuningPlay.pills.length && tuningPlay.pills[0] && bars.contains(tuningPlay.pills[0])) stopTuningPlay(); // text changed under the player
      bars.replaceChildren(barsView(p.text, (c) => playChordName(null, c)));
      roman.textContent = romanNumerals(p.text, p.key);
      used.replaceChildren(...progUsedIn(p));
    };
    const songSel = h('select', {
      class: 'mini-select', 'aria-label': 'Add to a song',
      onchange: (e) => {
        const s = songs.find((x) => x.id === e.target.value);
        e.target.value = '';
        if (!s) return;
        s.sections.push({ id: uid(), name: p.name || 'Progression', progression: p.text, patternId: (s.patterns[0] && s.patterns[0].id) || '', repeat: 1, lyrics: '' });
        s.updated = Date.now();
        persist();
        toast(`Added to ${s.title || 'Untitled'}`);
        refresh();
      },
    }, h('option', { value: '' }, 'Add to a song…'), sortByTitle(songs).map((s) => h('option', { value: s.id }, s.title || 'Untitled')));
    const el = h('div', { class: 'section prog-card', 'data-prog': p.id },
      h('div', { class: 'section-head' },
        h('input', { class: 'section-name prog-name', value: p.name, placeholder: 'Name', oninput: (e) => { p.name = e.target.value; saveLibrary(); } }),
        h('label', { class: 'strum-label' }, 'key ',
          h('input', { class: 'key-input', list: 'key-names', value: p.key, placeholder: 'G', oninput: (e) => { p.key = e.target.value; saveLibrary(); refresh(); } })),
        songSel,
        h('span', { class: 'spacer' }),
        iconBtn('✕', 'Delete progression', false, () => {
          askConfirm({ need: !!p.text.trim(), title: 'Delete progression?', message: `Delete "${p.name || 'this progression'}"?` }, () => {
            const at = library.progressions.indexOf(p);
            library.progressions = library.progressions.filter((x) => x !== p);
            saveLibrary();
            renderInPlace();
            offerUndo('the progression', () => library.progressions, p, at, libraryChanged);
          });
        })),
      h('div', { class: 'section-body' },
        h('div', { class: 'col' },
          h('textarea', { class: 'progression', rows: 2, spellcheck: false, placeholder: 'G | D | Em | C', value: p.text, oninput: (e) => { p.text = e.target.value; saveLibrary(); refresh(); } }),
          bars,
          roman,
          progPlayRow(p, bars)),
        h('div', { class: 'col' },
          h('textarea', { class: 'lyrics', rows: 2, placeholder: 'Notes', value: p.notes, oninput: (e) => { p.notes = e.target.value; saveLibrary(); } }),
          used)));
    refresh();
    return el;
  }

  function renderProgressions() {
    const page = h('article', { class: 'page hub' });
    appendAll(page, hubHead('Progressions', 'Chord progressions you like. Each one lists the songs that use it, in any key.',
      h('button', {
        class: 'btn small', type: 'button',
        onclick: () => {
          const p = { id: uid(), name: 'New progression', text: '', key: '', notes: '' };
          library.progressions.unshift(p);
          saveLibrary();
          renderMain();
          const ta = document.querySelector(`[data-prog="${p.id}"] .progression`);
          if (ta) ta.focus();
        },
      }, '+ Add progression')));
    const list = h('div', { class: 'section-list' });
    if (!library.progressions.length) list.append(h('p', { class: 'muted' }, 'Nothing saved yet. Add one here, or tap ♡ on a song section.'));
    for (const p of library.progressions) list.append(progCard(p));
    appendAll(page, h('section', { class: 'block' }, list));
    return page;
  }

  // ---------- tunings ----------
  /** Known tunings plus any found in songs, each with the songs that use it. */
  function allTunings() {
    const list = TUNINGS.map((t) => ({ id: 'preset:' + tuningKey(t.name), name: t.name, notes: t.notes, info: t.info, songs: [] }));
    for (const t of library.tunings) list.push({ id: t.id, name: t.name || tuningLabel(t.notes), notes: t.notes, custom: t, songs: [] });
    const byNotes = new Map();
    for (const t of list) if (!byNotes.has(t.notes.join())) byNotes.set(t.notes.join(), t);
    for (const s of songs) {
      if (!s.tuning.trim()) continue; // tuning left blank
      const pcs = parseTuning(s.tuning);
      if (pcs) {
        let t = byNotes.get(pcs.join());
        if (!t) {
          t = { id: 'auto:' + pcs.join(), name: tuningLabel(pcs), notes: pcs, songs: [] };
          list.push(t);
          byNotes.set(pcs.join(), t);
        }
        t.songs.push(s);
      } else {
        const id = 'text:' + tuningKey(s.tuning);
        let t = list.find((x) => x.id === id);
        if (!t) {
          t = { id, name: s.tuning.trim(), notes: null, songs: [] };
          list.push(t);
        }
        t.songs.push(s);
      }
    }
    return list;
  }

  function goToTuning(song) {
    const t = allTunings().find((x) => x.songs.includes(song));
    focusTuning = t ? t.id : null;
    setTab('tunings');
  }

  function tuningCard(t) {
    return h('div', { class: 'tuning-card' + (t.id === focusTuning ? ' focus' : '') },
      h('div', { class: 'tuning-head' },
        h('h3', null, t.name),
        t.songs.length ? h('span', { class: 'count-badge' }, `${t.songs.length} song${t.songs.length === 1 ? '' : 's'}`) : null,
        h('span', { class: 'spacer' }),
        t.custom ? iconBtn('✕', 'Delete this tuning', false, () => {
          const at = library.tunings.indexOf(t.custom);
          library.tunings = library.tunings.filter((x) => x !== t.custom);
          saveLibrary();
          renderInPlace();
          offerUndo(`the tuning "${t.name}"`, () => library.tunings, t.custom, at, libraryChanged);
        }) : null),
      t.notes
        ? (() => {
            const pills = t.notes.map((p, i) => h('button', {
              class: 'tstring' + (p !== STANDARD_TUNING[i] ? ' changed' : ''), type: 'button', title: `Play string ${6 - i}`,
              onclick: () => playString(t.notes, i),
            }, PREFERRED_NAMES[p]));
            return h('div', { class: 'tuning-strings' }, pills,
              playButton((btn) => playTuning(t.notes, pills, btn), 'Play each string, then all together'));
          })()
        : h('p', { class: 'hint' }, "Can't read these notes. Write the tuning as six notes, like D A D G B E."),
      t.info ? h('p', { class: 'hint' }, t.info) : null,
      h('div', { class: 'used-in' }, songLinks(sortByTitle(t.songs).map((song) => ({ song })), 'No songs yet')));
  }

  function renderTunings() {
    const onlyUsed = !!prefs.onlyUsedTunings;
    const page = h('article', { class: 'page hub' });
    const nameIn = h('input', { class: 'tuning-new-name', placeholder: 'Name, e.g. Open Cmaj7' });
    const notesIn = h('input', { class: 'tuning-new-notes', placeholder: 'Six notes, low to high: C G C G B E', spellcheck: false });
    const msg = h('span', { class: 'hint' });
    const addTuning = () => {
      const text = notesIn.value.trim();
      if (!/^(?:[A-Ga-g][#b]?[\s,\-]*){6}$/.test(text)) {
        msg.textContent = 'Write six notes, low string first.';
        return;
      }
      const pcs = parseTuning(text);
      library.tunings.push({ id: uid(), name: nameIn.value.trim() || tuningLabel(pcs), notes: pcs });
      saveLibrary();
      renderMain();
    };
    appendAll(page, hubHead('Tunings', 'Every tuning, with the songs that use it. Strings that differ from standard are highlighted.',
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: onlyUsed, onchange: (e) => { prefs.onlyUsedTunings = e.target.checked; savePrefs(); renderMain(); } }),
        ' only tunings in my songs')));
    const grid = h('div', { class: 'tuning-grid' });
    for (const t of allTunings()) if (!onlyUsed || t.songs.length) grid.append(tuningCard(t));
    appendAll(page, 
      h('section', { class: 'block' }, boxLabel('Tuner', 'green'), renderTunerCard()),
      h('section', { class: 'block' }, grid),
      h('section', { class: 'block' }, boxLabel('Add a tuning', 'purple'),
        h('div', { class: 'link-add' }, nameIn, notesIn, h('button', { class: 'btn small', type: 'button', onclick: addTuning }, '+ Add'), msg)));
    return page;
  }

  // ---------- tuning playback ----------
  // Only one tuning plays at a time. Clicking play again (or another tuning) stops
  // the one that is playing instead of stacking a second copy on top of it.
  const tuningPlay = { out: null, timers: [], pills: [], btn: null, label: '' };

  function stopTuningPlay() {
    const tp = tuningPlay;
    if (tp.out) {
      const ctx = ac();
      tp.out.gain.cancelScheduledValues(ctx.currentTime);
      tp.out.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
      const old = tp.out;
      setTimeout(() => old.disconnect(), 300);
    }
    tp.timers.forEach(clearTimeout);
    tp.pills.forEach((p) => p && p.classList.remove('ringing'));
    if (tp.btn) {
      tp.btn.classList.remove('playing');
      if (tp.label) tp.btn.innerHTML = tp.label;
    }
    Object.assign(tp, { out: null, timers: [], pills: [], btn: null, label: '' });
  }

  /**
   * Plays each open string low to high, then strums them all together.
   * btn is the button that started it: it shows a stop square while playing.
   */
  function playTuning(notes, pills, btn) {
    const wasThisOne = btn && tuningPlay.btn === btn;
    stopTuningPlay();
    if (wasThisOne) return; // second click on a playing button = stop
    const ctx = ac();
    ctx.resume();
    const out = ctx.createGain();
    out.gain.value = 0.32;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 4200;
    out.connect(lp).connect(audio.master);
    const tp = tuningPlay;
    tp.out = out;
    tp.pills = pills || [];
    if (btn) {
      tp.btn = btn;
      tp.label = btn.innerHTML;
      btn.classList.add('playing');
      btn.innerHTML = btn.classList.contains('chord-play')
        ? '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="1" fill="currentColor"/></svg>'
        : '■ Stop';
    }
    const t0 = ctx.currentTime + 0.05;
    const gap = 0.55;
    const later = (ms, fn) => tp.timers.push(setTimeout(fn, ms));
    const pluck = (i, when) => {
      const src = ctx.createBufferSource();
      src.buffer = pluckBuffer(openMidi(i, notes[i]));
      src.connect(out);
      src.start(when);
      const pill = tp.pills[i];
      if (pill) {
        const at = (when - ctx.currentTime) * 1000;
        later(at, () => pill.classList.add('ringing'));
        later(at + 420, () => pill.classList.remove('ringing'));
      }
    };
    notes.forEach((_, i) => pluck(i, t0 + i * gap));
    const strum = t0 + notes.length * gap + 0.35;
    notes.forEach((_, i) => pluck(i, strum + i * 0.035));
    // let the strum ring, then reset the button
    later((strum - ctx.currentTime + 2.6) * 1000, () => { if (tuningPlay.out === out) stopTuningPlay(); });
  }

  function playString(notes, i) {
    stopTuningPlay();
    const f = [-1, -1, -1, -1, -1, -1];
    f[i] = 0;
    playFrets(f, notes);
  }

  // ---------- tuner ----------
  // Reads the microphone, finds the pitch with the YIN method, and shows how far
  // the note is from the nearest string of the chosen tuning.
  const tuner = { stream: null, ctx: null, analyser: null, buf: null, raf: 0, last: 0, history: [], lock: -1 };
  const midiFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

  function detectPitch(x, sr) {
    let rms = 0;
    for (let i = 0; i < x.length; i++) rms += x[i] * x[i];
    if (Math.sqrt(rms / x.length) < 0.008) return null; // too quiet
    const minLag = Math.floor(sr / 1100);
    const maxLag = Math.min(Math.floor(sr / 55), Math.floor(x.length / 2));
    const w = x.length - maxLag;
    const d = new Float32Array(maxLag + 1);
    for (let tau = 1; tau <= maxLag; tau++) {
      let sum = 0;
      for (let i = 0; i < w; i++) { const v = x[i] - x[i + tau]; sum += v * v; }
      d[tau] = sum;
    }
    // cumulative mean normalized difference
    let run = 0;
    d[0] = 1;
    for (let tau = 1; tau <= maxLag; tau++) { run += d[tau]; d[tau] = run ? d[tau] * tau / run : 1; }
    let tau = -1;
    for (let t = minLag; t <= maxLag; t++) {
      if (d[t] < 0.15) { while (t + 1 <= maxLag && d[t + 1] < d[t]) t++; tau = t; break; }
    }
    if (tau < 0) return null;
    const a = d[tau - 1], b = d[tau], c = tau + 1 <= maxLag ? d[tau + 1] : b;
    const shift = (a - 2 * b + c) ? (a - c) / (2 * (a - 2 * b + c)) : 0;
    return sr / (tau + shift);
  }

  function stopTuner() {
    cancelAnimationFrame(tuner.raf);
    if (tuner.stream) tuner.stream.getTracks().forEach((t) => t.stop());
    if (tuner.ctx) tuner.ctx.close();
    tuner.stream = tuner.ctx = tuner.analyser = null;
    tuner.history = [];
  }

  function tunerTuningOptions() {
    return allTunings().filter((t) => t.notes);
  }

  function renderTunerCard() {
    const list = tunerTuningOptions();
    let chosen = list.find((t) => t.id === focusTuning) || list.find((t) => t.id === prefs.tunerTuning) || list[0];
    const midis = () => chosen.notes.map((p, i) => openMidi(i, p));

    const noteEl = h('div', { class: 'tuner-note' }, '–');
    const centsEl = h('div', { class: 'tuner-cents' }, 'Play one string');
    const needle = h('div', { class: 'tuner-needle' });
    const meter = h('div', { class: 'tuner-meter' },
      h('div', { class: 'tuner-zone' }), needle,
      h('span', { class: 'tuner-tick l' }, '♭'), h('span', { class: 'tuner-tick r' }, '♯'));
    const status = h('p', { class: 'hint tuner-status' }, 'The tuner listens through your microphone. Nothing is recorded or saved.');
    const strings = h('div', { class: 'tuner-strings' });
    const drawStrings = () => {
      strings.replaceChildren(...chosen.notes.map((p, i) => h('button', {
        class: 'tstring tuner-string' + (tuner.lock === i ? ' locked' : ''), type: 'button',
        title: 'Hear this string and tune only to it. Click again for auto.',
        onclick: () => { tuner.lock = tuner.lock === i ? -1 : i; playString(chosen.notes, i); drawStrings(); },
      }, PREFERRED_NAMES[p], h('small', null, String(6 - i)))));
    };
    drawStrings();

    const startBtn = h('button', { class: 'btn', type: 'button' }, '🎤 Start tuner');
    const sel = h('select', {
      class: 'mini-select', 'aria-label': 'Tuning', value: chosen.id,
      onchange: (e) => { chosen = list.find((t) => t.id === e.target.value) || chosen; prefs.tunerTuning = chosen.id; savePrefs(); tuner.lock = -1; drawStrings(); },
    }, list.map((t) => h('option', { value: t.id }, `${t.name} (${t.notes.map((p) => PREFERRED_NAMES[p]).join(' ')})`)));

    const show = (freq) => {
      if (!freq) { needle.style.left = '50%'; card.classList.remove('in-tune'); return; }
      const m = 69 + 12 * Math.log2(freq / 440);
      const ms = midis();
      let idx = tuner.lock;
      if (idx < 0) { idx = 0; ms.forEach((x, i) => { if (Math.abs(x - m) < Math.abs(ms[idx] - m)) idx = i; }); }
      const target = ms[idx];
      const cents = Math.round((m - target) * 100);
      const clamped = Math.max(-50, Math.min(50, cents));
      needle.style.left = (50 + clamped) + '%';
      const near = Math.round(m);
      noteEl.textContent = NOTE_NAMES[((near % 12) + 12) % 12];
      const inTune = Math.abs(cents) <= 5;
      card.classList.toggle('in-tune', inTune);
      centsEl.textContent = Math.abs(cents) > 300
        ? `${freq.toFixed(1)} Hz · far from string ${6 - idx} (${PREFERRED_NAMES[chosen.notes[idx]]})`
        : inTune ? `In tune · string ${6 - idx} ${PREFERRED_NAMES[chosen.notes[idx]]}`
        : `${cents > 0 ? '+' : ''}${cents}¢ · tune ${cents > 0 ? 'down' : 'up'} to ${PREFERRED_NAMES[chosen.notes[idx]]} (string ${6 - idx})`;
      [...strings.children].forEach((b, i) => b.classList.toggle('target', i === idx));
    };

    const loop = (now) => {
      if (!card.isConnected) { stopTuner(); return; }
      tuner.raf = requestAnimationFrame(loop);
      if (now - tuner.last < 45) return;
      tuner.last = now;
      tuner.analyser.getFloatTimeDomainData(tuner.buf);
      const f = detectPitch(tuner.buf, tuner.ctx.sampleRate);
      if (f && f > 55 && f < 1100) {
        tuner.history.push(f);
        if (tuner.history.length > 5) tuner.history.shift();
        const sorted = [...tuner.history].sort((a, b) => a - b);
        show(sorted[Math.floor(sorted.length / 2)]);
      } else if (!f) {
        tuner.history = [];
      }
    };

    startBtn.onclick = async () => {
      if (tuner.stream) { stopTuner(); startBtn.textContent = '🎤 Start tuner'; noteEl.textContent = '–'; centsEl.textContent = 'Play one string'; show(null); return; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        status.textContent = "This browser can't use the microphone here. Open the app with start.command (localhost) in Chrome.";
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        const Ctx = window.AudioContext || window.webkitAudioContext;
        tuner.stream = stream;
        tuner.ctx = new Ctx();
        const srcNode = tuner.ctx.createMediaStreamSource(stream);
        tuner.analyser = tuner.ctx.createAnalyser();
        tuner.analyser.fftSize = 4096;
        tuner.buf = new Float32Array(tuner.analyser.fftSize);
        srcNode.connect(tuner.analyser);
        startBtn.textContent = '■ Stop tuner';
        status.textContent = 'Listening… pluck one string and let it ring.';
        tuner.raf = requestAnimationFrame(loop);
      } catch (err) {
        status.textContent = 'Microphone blocked. Allow mic access for this page in the browser, then try again.';
      }
    };

    const card = h('div', { class: 'tuner-card' },
      h('div', { class: 'tuner-top' }, startBtn, h('label', { class: 'strum-label' }, 'tuning ', sel),
        h('button', { class: 'btn small ghost', type: 'button', onclick: (e) => playTuning(chosen.notes, [...strings.children], e.currentTarget) }, '▶ Play all strings')),
      h('div', { class: 'tuner-display' }, noteEl, meter, centsEl),
      strings,
      status);
    return card;
  }

  // ---------- scales ----------
  // A fretboard map of any scale in any key, with playback, the chords that
  // belong to the key, and the songs written in that key.
  const SCALES = [
    { id: 'major', name: 'Major (Ionian)', steps: [0, 2, 4, 5, 7, 9, 11], quality: '', use: 'The happy, bright sound. Melodies and solos over major-key songs.' },
    { id: 'minor', name: 'Natural minor (Aeolian)', steps: [0, 2, 3, 5, 7, 8, 10], quality: 'm', use: 'The sad, dark sound. Melodies and solos over minor-key songs.' },
    { id: 'minor-pent', name: 'Minor pentatonic', steps: [0, 3, 5, 7, 10], quality: 'm', use: 'The rock and blues soloing scale. Five notes, hard to hit a wrong one. Start here.' },
    { id: 'major-pent', name: 'Major pentatonic', steps: [0, 2, 4, 7, 9], quality: '', use: 'Sweet, country and pop leads over major-key songs.' },
    { id: 'blues', name: 'Blues', steps: [0, 3, 5, 6, 7, 10], quality: 'm', use: 'Minor pentatonic plus the "blue note" (b5). Bend into it or pass through it.' },
    { id: 'dorian', name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10], quality: 'm', use: 'Minor with a brighter 6th. Funk, jazz and Santana-style leads.' },
    { id: 'mixolydian', name: 'Mixolydian', steps: [0, 2, 4, 5, 7, 9, 10], quality: '', use: 'Major with a flat 7th. Classic rock and jam-band songs (Sweet Home Alabama lives here).' },
    { id: 'harmonic-minor', name: 'Harmonic minor', steps: [0, 2, 3, 5, 7, 8, 11], quality: 'm', use: 'Minor with a raised 7th. Neoclassical, metal and Spanish sounds.' },
    { id: 'phrygian', name: 'Phrygian', steps: [0, 1, 3, 5, 7, 8, 10], quality: 'm', use: 'Minor with a flat 2nd. Dark, flamenco and metal riffs.' },
    { id: 'lydian', name: 'Lydian', steps: [0, 2, 4, 6, 7, 9, 11], quality: '', use: 'Major with a raised 4th. Dreamy, film-score sound.' },
  ];
  const INTERVALS = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];
  const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  const FRETS = 15;

  function scaleState() {
    const st = Object.assign({ root: 9, type: 'minor-pent', tuning: 'preset:standard', labels: 'notes', pos: -1 }, prefs.scale || {});
    if (!SCALES.some((x) => x.id === st.type)) st.type = 'minor-pent';
    return st;
  }

  function setScale(patch) {
    prefs.scale = Object.assign(scaleState(), patch);
    savePrefs();
    renderMain();
  }

  /** Opens the Scales tab on a song's key. */
  function goToScale(song) {
    const c = parseChord((song.key || '').trim().split(/\s+/)[0]);
    if (c) {
      const minor = /^m(?!aj)/.test(c.suffix);
      prefs.scale = Object.assign(scaleState(), { root: c.root, type: minor ? 'minor-pent' : 'major-pent', pos: -1 });
      if (song.tuning) {
        const t = allTunings().find((x) => x.notes && x.songs.includes(song));
        if (t) prefs.scale.tuning = t.id;
      }
      savePrefs();
    }
    focusTuning = null;
    setTab('scales');
  }

  /** Triads built on each degree of a 7-note scale. */
  function diatonicChords(root, steps, flats) {
    if (steps.length !== 7) return [];
    return steps.map((s, i) => {
      const third = (steps[(i + 2) % 7] - s + 12) % 12;
      const fifth = (steps[(i + 4) % 7] - s + 12) % 12;
      const kind = third === 4 && fifth === 7 ? '' : third === 3 && fifth === 7 ? 'm' : third === 3 && fifth === 6 ? 'dim' : third === 4 && fifth === 8 ? 'aug' : '?';
      const diff = s - MAJOR_STEPS[i];
      let num = ROMAN[i];
      if (kind === 'm' || kind === 'dim') num = num.toLowerCase();
      num = (diff < 0 ? 'b' : diff > 0 ? '#' : '') + num + (kind === 'dim' ? '°' : kind === 'aug' ? '+' : '');
      return { name: noteName(root + s, flats) + (kind === '?' ? '' : kind), num };
    });
  }

  function songsInKey(root, quality) {
    return songs.filter((s) => {
      const c = parseChord((s.key || '').trim().split(/\s+/)[0]);
      if (!c || c.root !== root) return false;
      const minor = /^m(?!aj)/.test(c.suffix);
      return quality === 'm' ? minor : !minor;
    });
  }

  /** Fretboard from fret `from` to fret `to`; from 0 draws the nut and the open-string column. */
  function fretboardSVG(cells, opts) {
    const from = opts.from || 0, to = opts.to || FRETS;
    const span = to - from;
    const left = 64, top = 22, fw = span <= 8 ? 78 : 52, sh = 26, w = left + fw * span + 20, hgt = top + sh * 5 + 34;
    const fx = (f) => left + (f - from) * fw; // x of a fret wire
    const x = (f) => (f === 0 ? left - 24 : fx(f) - fw / 2);
    const y = (s) => top + (5 - s) * sh; // high e on top, like tab
    let svg = `<svg class="fretboard" viewBox="0 0 ${w} ${hgt}" width="${w}" height="${hgt}" role="img" aria-label="Fretboard">`;
    for (const f of [3, 5, 7, 9, 15]) if (f > from && f <= to) svg += `<circle cx="${fx(f) - fw / 2}" cy="${top + sh * 2.5}" r="5" class="fb-inlay"/>`;
    if (12 > from && 12 <= to) svg += `<circle cx="${fx(12) - fw / 2}" cy="${top + sh * 1.5}" r="5" class="fb-inlay"/><circle cx="${fx(12) - fw / 2}" cy="${top + sh * 3.5}" r="5" class="fb-inlay"/>`;
    svg += from === 0
      ? `<rect x="${left - 4}" y="${top - 2}" width="6" height="${sh * 5 + 4}" fill="#1b1b1d"/>`
      : `<line x1="${left}" y1="${top}" x2="${left}" y2="${top + sh * 5}" class="fb-fret"/>`;
    for (let f = from + 1; f <= to; f++) svg += `<line x1="${fx(f)}" y1="${top}" x2="${fx(f)}" y2="${top + sh * 5}" class="fb-fret"/>`;
    for (let s = 0; s < 6; s++) svg += `<line x1="${left}" y1="${y(s)}" x2="${fx(to)}" y2="${y(s)}" class="fb-string" stroke-width="${1 + s * 0.25}"/>`;
    for (let s = 0; s < 6; s++) svg += `<text x="4" y="${y(s) + 5}" class="fb-open">${opts.openNames[s]}</text>`;
    for (let f = from + 1; f <= to; f++) svg += `<text x="${fx(f) - fw / 2}" y="${hgt - 6}" text-anchor="middle" class="fb-num">${f}</text>`;
    for (const c of cells) {
      svg += `<g class="fb-note${c.root ? ' root' : ''}${c.cls ? ' ' + c.cls : ''}" data-midi="${c.midi}" data-s="${c.s}" data-f="${c.f}">` +
        `<circle cx="${x(c.f)}" cy="${y(c.s)}" r="11"/>` +
        (c.label ? `<text x="${x(c.f)}" y="${y(c.s) + 4}" text-anchor="middle">${c.label}</text>` : '') + '</g>';
    }
    return svg + '</svg>';
  }

  // ---------- theory ----------
  // Fretboard explorer (find a note, chord tones, every note), the circle of fifths,
  // and intervals you can hear.
  const CHORD_TYPES = [
    { id: '', label: 'Major', steps: [0, 4, 7] },
    { id: 'm', label: 'Minor', steps: [0, 3, 7] },
    { id: '7', label: '7', steps: [0, 4, 7, 10] },
    { id: 'maj7', label: 'Major 7', steps: [0, 4, 7, 11] },
    { id: 'm7', label: 'Minor 7', steps: [0, 3, 7, 10] },
    { id: 'sus2', label: 'Sus2', steps: [0, 2, 7] },
    { id: 'sus4', label: 'Sus4', steps: [0, 5, 7] },
    { id: 'add9', label: 'Add9', steps: [0, 2, 4, 7], names: { 2: '9' } },
    { id: '6', label: '6', steps: [0, 4, 7, 9] },
    { id: 'dim', label: 'Diminished', steps: [0, 3, 6] },
    { id: 'aug', label: 'Augmented', steps: [0, 4, 8] },
    { id: '5', label: 'Power chord (5)', steps: [0, 7] },
  ];
  const INTERVAL_INFO = [
    [1, 'Minor 2nd', 'Jaws theme'],
    [2, 'Major 2nd', 'Happy Birthday'],
    [3, 'Minor 3rd', 'Greensleeves'],
    [4, 'Major 3rd', 'When the Saints Go Marching In'],
    [5, 'Perfect 4th', 'Here Comes the Bride'],
    [6, 'Tritone', 'The Simpsons theme'],
    [7, 'Perfect 5th', 'Twinkle Twinkle Little Star'],
    [8, 'Minor 6th', 'The Entertainer'],
    [9, 'Major 6th', 'My Bonnie Lies Over the Ocean'],
    [10, 'Minor 7th', 'Star Trek theme'],
    [11, 'Major 7th', 'Take On Me (chorus)'],
    [12, 'Octave', 'Somewhere Over the Rainbow'],
  ];
  // Circle of fifths, clockwise from C: major roots and their relative minors.
  const CIRCLE = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
  const SHARP_ORDER = ['F#', 'C#', 'G#', 'D#', 'A#', 'E#', 'B#'];
  const FLAT_ORDER = ['Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb', 'Fb'];
  const circleFlats = (i) => i >= 7;
  const circleName = (i) => (i === 6 ? 'F#/Gb' : noteName(CIRCLE[i], circleFlats(i)));

  function theoryState() {
    const st = Object.assign({ mode: 'find', notes: [4], root: 0, type: '', labels: 'notes', tuning: 'preset:standard', circle: 0 }, prefs.theory || {});
    if (!Array.isArray(st.notes) || !st.notes.length) st.notes = [4];
    return st;
  }

  /** Saves theory settings and redraws without losing the scroll position. */
  function setTheory(patch) {
    prefs.theory = Object.assign(theoryState(), patch);
    savePrefs();
    const main = $('#main');
    const y = main.scrollTop;
    renderMain();
    main.scrollTop = y;
  }

  /** Twelve note buttons; label shows both spellings for sharps/flats. */
  function notePicker(isOn, onPick) {
    return h('div', { class: 'note-picker' }, Array.from({ length: 12 }, (_, pc) => {
      const sharp = noteName(pc, false), flat = noteName(pc, true);
      return h('button', { type: 'button', class: 'note-btn' + (isOn(pc) ? ' active' : ''), onclick: () => onPick(pc) }, sharp === flat ? sharp : `${sharp}/${flat}`);
    }));
  }

  /** Two notes, one after the other, on the A string. */
  function playInterval(n) {
    stopTuningPlay();
    const f = (fret) => [-1, fret, -1, -1, -1, -1];
    playFrets(f(0));
    setTimeout(() => playFrets(f(n)), 550);
  }

  function renderTheory() {
    const st = theoryState();
    const tunings = allTunings().filter((t) => t.notes);
    const tuning = tunings.find((t) => t.id === st.tuning) || tunings[0];
    const notes = tuning.notes;
    const page = h('article', { class: 'page hub' });
    appendAll(page, hubHead('Theory'));

    // --- fretboard ---
    const type = CHORD_TYPES.find((t) => t.id === st.type) || CHORD_TYPES[0];
    const chordFlats = [5, 10, 3, 8, 1].includes(st.root);
    const ivClass = (iv) => (iv === 0 ? 'iv-root' : iv === 3 || iv === 4 ? 'iv-third' : iv === 6 || iv === 7 || iv === 8 ? 'iv-fifth' : iv === 10 || iv === 11 ? 'iv-seventh' : 'iv-other');
    const cells = [];
    for (let sIdx = 0; sIdx < 6; sIdx++) {
      for (let f = 0; f <= FRETS; f++) {
        const pc = (notes[sIdx] + f) % 12;
        const cell = { s: sIdx, f, midi: openMidi(sIdx, notes[sIdx]) + f };
        if (st.mode === 'find') {
          const k = st.notes.indexOf(pc);
          if (k < 0) continue;
          cells.push(Object.assign(cell, { label: noteName(pc, false), cls: 'pick-' + (k % 4) }));
        } else if (st.mode === 'chord') {
          const iv = (pc - st.root + 12) % 12;
          if (!type.steps.includes(iv)) continue;
          const ivName = (type.names && type.names[iv]) || (iv === 0 ? 'R' : INTERVALS[iv]);
          cells.push(Object.assign(cell, { label: st.labels === 'notes' ? noteName(pc, chordFlats) : ivName, cls: ivClass(iv) }));
        } else {
          const natural = [0, 2, 4, 5, 7, 9, 11].includes(pc);
          cells.push(Object.assign(cell, { label: noteName(pc, false), cls: natural ? 'natural' : 'accidental' }));
        }
      }
    }
    const board = h('div', { class: 'fretboard-wrap', html: fretboardSVG(cells, { from: 0, to: FRETS, openNames: notes.map((p) => noteName(p, false)) }) });
    board.addEventListener('click', (e) => {
      const g = e.target.closest('.fb-note');
      if (!g) return;
      stopTuningPlay();
      const f = [-1, -1, -1, -1, -1, -1];
      f[+g.dataset.s] = +g.dataset.f;
      playFrets(f, notes);
      g.classList.add('ringing');
      setTimeout(() => g.classList.remove('ringing'), 350);
    });
    const modeSeg = h('div', { class: 'seg kind-pick' }, [['find', 'Find a note'], ['chord', 'Chord tones'], ['all', 'All notes']].map(([v, l]) =>
      h('button', { type: 'button', class: st.mode === v ? 'active library' : '', onclick: () => setTheory({ mode: v }) }, l)));
    const tuningSel = h('select', { class: 'btn small scale-select', 'aria-label': 'Tuning', value: tuning.id, onchange: (e) => setTheory({ tuning: e.target.value }) },
      tunings.map((t) => h('option', { value: t.id }, t.name)));
    const tips = {
      find: 'Pick notes to see every place they live. A note repeats 12 frets up, and its octave sits two strings up and two frets over.',
      chord: 'Every shape of a chord uses these notes. R names the chord, the 3rd makes it major or minor, the 5th adds power, the 7th adds color.',
      all: 'Learn the dark notes first. Sharps and flats sit between them, except between B–C and E–F.',
    };
    const controls = st.mode === 'find'
      ? notePicker((pc) => st.notes.includes(pc), (pc) => {
          const has = st.notes.includes(pc);
          const next = has ? st.notes.filter((x) => x !== pc) : [...st.notes, pc].slice(-4);
          setTheory({ notes: next.length ? next : [pc] });
        })
      : st.mode === 'chord'
        ? h('div', { class: 'theory-controls' },
            notePicker((pc) => pc === st.root, (pc) => setTheory({ root: pc })),
            h('div', { class: 'speed-row compact' },
              h('select', { class: 'btn small scale-select', 'aria-label': 'Chord type', value: type.id, onchange: (e) => setTheory({ type: e.target.value }) }, CHORD_TYPES.map((t) => h('option', { value: t.id }, t.label))),
              h('div', { class: 'seg kind-pick small-seg' }, [['notes', 'Note names'], ['intervals', 'Intervals']].map(([v, l]) =>
                h('button', { type: 'button', class: st.labels === v ? 'active library' : '', onclick: () => setTheory({ labels: v }) }, l))),
              h('span', { class: 'chord-tones' }, `${noteName(st.root, chordFlats)}${type.id}: ${type.steps.map((x) => noteName(st.root + x, chordFlats)).join(' · ')}`),
              h('button', { class: 'btn small', type: 'button', onclick: () => playChordName(null, noteName(st.root, chordFlats) + type.id) }, '▶ Hear it')),
            h('div', { class: 'iv-legend' }, [['iv-root', 'Root'], ['iv-third', '3rd'], ['iv-fifth', '5th'], ['iv-seventh', '7th'], ['iv-other', 'Other']]
              .filter(([c]) => cells.some((x) => x.cls === c)).map(([c, l]) => h('span', { class: 'iv-key ' + c }, l))))
        : null;
    appendAll(page, h('section', { class: 'block' },
      boxLabel('Fretboard', 'blue'),
      h('div', { class: 'speed-row compact theory-top' }, modeSeg, tuningSel),
      h('p', { class: 'hint theory-tip' }, tips[st.mode]),
      controls,
      board));

    // --- circle of fifths ---
    const sel = Math.max(0, Math.min(11, st.circle | 0));
    const root = CIRCLE[sel];
    const flats = circleFlats(sel);
    const size = 340, cx = size / 2, cy = size / 2, rOut = 160, rMid = 112, rIn = 68;
    const arc = (r1, r2, a0, a1) => {
      const p = (r, a) => `${(cx + r * Math.sin(a)).toFixed(1)} ${(cy - r * Math.cos(a)).toFixed(1)}`;
      return `M ${p(r1, a0)} A ${r1} ${r1} 0 0 1 ${p(r1, a1)} L ${p(r2, a1)} A ${r2} ${r2} 0 0 0 ${p(r2, a0)} Z`;
    };
    let svg = `<svg class="circle5" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Circle of fifths">`;
    for (let i = 0; i < 12; i++) {
      const a0 = ((i - 0.5) * Math.PI) / 6, a1 = ((i + 0.5) * Math.PI) / 6, am = (i * Math.PI) / 6;
      const near = i === (sel + 1) % 12 || i === (sel + 11) % 12;
      const cls = i === sel ? ' sel' : near ? ' near' : '';
      const minorName = noteName(CIRCLE[i] + 9, i >= 6) + 'm';
      const tx = (r) => (cx + r * Math.sin(am)).toFixed(1), ty = (r) => (cy - r * Math.cos(am) + 5).toFixed(1);
      svg += `<g class="c5-seg${cls}" data-i="${i}">` +
        `<path class="c5-major" d="${arc(rOut, rMid, a0, a1)}"/><path class="c5-minor" d="${arc(rMid, rIn, a0, a1)}"/>` +
        `<text class="c5-major-t" x="${tx((rOut + rMid) / 2)}" y="${ty((rOut + rMid) / 2)}" text-anchor="middle">${circleName(i)}</text>` +
        `<text class="c5-minor-t" x="${tx((rMid + rIn) / 2)}" y="${ty((rMid + rIn) / 2)}" text-anchor="middle">${minorName}</text></g>`;
    }
    svg += '</svg>';
    const circle = h('div', { class: 'circle-wrap', html: svg });
    circle.addEventListener('click', (e) => {
      const g = e.target.closest('.c5-seg');
      if (g) setTheory({ circle: +g.dataset.i });
    });
    const keyName = sel === 6 ? 'F# / Gb' : noteName(root, flats);
    const relMinor = noteName(root + 9, flats) + 'm';
    const sig = sel === 0 ? 'No sharps or flats'
      : sel <= 5 ? `${sel} sharp${sel > 1 ? 's' : ''}: ${SHARP_ORDER.slice(0, sel).join(' ')}`
        : sel === 6 ? `6 sharps (F#) or 6 flats (Gb)`
          : `${12 - sel} flat${12 - sel > 1 ? 's' : ''}: ${FLAT_ORDER.slice(0, 12 - sel).join(' ')}`;
    const chords = diatonicChords(root, MAJOR_STEPS, flats);
    const panel = h('div', { class: 'circle-panel' },
      h('h3', { class: 'scale-title' }, `${keyName} major`),
      h('p', { class: 'circle-line' }, `Relative minor: ${relMinor} — same notes, same chords, sadder home.`),
      h('p', { class: 'circle-line' }, `Key signature: ${sig}`),
      h('div', { class: 'key-chords' }, chords.map((c) => h('button', { class: 'key-chord', type: 'button', title: `Hear ${c.name}`, onclick: () => playChordName(null, c.name) },
        h('b', null, c.name), h('small', null, c.num)))),
      h('p', { class: 'hint' }, 'Neighbors on the circle share all but one note, so songs move between them easily. I, IV and V are the three major chords in a key.'),
      h('button', { class: 'sticky-link', type: 'button', onclick: () => {
        prefs.scale = Object.assign(scaleState(), { root, type: 'major', pos: -1 });
        savePrefs();
        setTab('scales');
      } }, `${keyName} major scale ↗`));
    appendAll(page, h('section', { class: 'block' }, boxLabel('Circle of fifths', 'orange'), h('div', { class: 'circle-row' }, circle, panel)));

    // --- intervals ---
    appendAll(page, h('section', { class: 'block' },
      boxLabel('Intervals', 'green'),
      h('p', { class: 'hint theory-tip' }, 'The distance between two notes. Each fret is one half step. Tap to hear it, and remember it by the song that starts with it.'),
      h('div', { class: 'interval-list' }, INTERVAL_INFO.map(([n, name, song]) =>
        h('button', { class: 'interval-item', type: 'button', onclick: () => playInterval(n) },
          h('span', { class: 'iv-name' }, name),
          h('span', { class: 'iv-frets' }, `${n} fret${n > 1 ? 's' : ''}`),
          h('span', { class: 'iv-song' }, song))))));
    return page;
  }

  function renderScales() {
    const st = scaleState();
    const scale = SCALES.find((x) => x.id === st.type);
    const tunings = allTunings().filter((t) => t.notes);
    const tuning = tunings.find((t) => t.id === st.tuning) || tunings[0];
    const notes = tuning.notes;
    // spell with flats in flat keys (F, Bb, Eb, Ab, Db major; D, G, C, F, Bb, Eb minor)
    const flats = scale.quality === 'm' ? [2, 7, 0, 5, 10, 3].includes(st.root) : [5, 10, 3, 8, 1].includes(st.root);
    const nm = (pc) => noteName(pc, flats);
    const rootName = nm(st.root);
    const inScale = (pc) => scale.steps.includes((pc - st.root + 12) % 12);

    // Positions: a 5-fret box starting at each scale note on the low string.
    const lowOpen = notes[0];
    const positions = [];
    for (let f = 0; f <= 11; f++) if (inScale(lowOpen + f)) positions.push(f);
    const pos = positions.includes(st.pos) ? st.pos : -1;
    const from = pos < 0 ? 0 : Math.max(0, pos - 1);
    const to = pos < 0 ? FRETS : Math.min(FRETS, pos + 4);

    // Only the notes of the chosen view: the whole neck, or one box.
    const cells = [];
    for (let s = 0; s < 6; s++) {
      for (let f = 0; f <= FRETS; f++) {
        if (pos >= 0 && (f < pos || f > pos + 4)) continue;
        const pc = (notes[s] + f) % 12;
        if (!inScale(pc)) continue;
        const iv = (pc - st.root + 12) % 12;
        cells.push({ s, f, midi: openMidi(s, notes[s]) + f, root: iv === 0, label: st.labels === 'notes' ? nm(pc) : st.labels === 'intervals' ? INTERVALS[iv] : '' });
      }
    }

    // What Play plays: exactly the notes on screen, low to high and back down.
    // In a box: string by string, skipping a note already played on the string below.
    // On the whole neck: every pitch once, lowest to highest.
    let path = [];
    if (pos >= 0) {
      let last = -Infinity;
      for (let s = 0; s < 6; s++) for (const c of cells.filter((x) => x.s === s).sort((a, b) => a.f - b.f)) if (c.midi > last) { path.push(c); last = c.midi; }
    } else {
      const byPitch = new Map();
      for (const c of cells) if (!byPitch.has(c.midi) || c.f < byPitch.get(c.midi).f) byPitch.set(c.midi, c);
      path = [...byPitch.values()].sort((a, b) => a.midi - b.midi);
    }
    const seq = [...path, ...path.slice(0, -1).reverse()];

    const board = h('div', { class: 'fretboard-wrap', html: fretboardSVG(cells, { from, to, openNames: notes.map((p) => nm(p)) }) });
    const dotAt = (c) => board.querySelector(`.fb-note[data-s="${c.s}"][data-f="${c.f}"]`);
    board.addEventListener('click', (e) => {
      const g = e.target.closest('.fb-note');
      if (!g) return;
      stopTuningPlay();
      const f = [-1, -1, -1, -1, -1, -1];
      f[+g.dataset.s] = +g.dataset.f;
      playFrets(f, notes);
      g.classList.add('ringing');
      setTimeout(() => g.classList.remove('ringing'), 350);
    });

    // speed: the scale's own tempo and note value, kept apart from the metronome
    const speed = { bpm: Math.max(30, Math.min(240, num(st.bpm, 80))), per: [1, 2, 3, 4].includes(st.per) ? st.per : 2, loop: !!st.loop, click: st.click !== false };
    const saveSpeed = () => { prefs.scale = Object.assign(scaleState(), { bpm: speed.bpm, per: speed.per, loop: speed.loop, click: speed.click }); savePrefs(); };

    const playScale = (btn) => {
      const wasThis = tuningPlay.btn === btn;
      stopTuningPlay();
      if (wasThis || !seq.length) return;
      const ctx = ac();
      ctx.resume();
      const out = ctx.createGain();
      out.gain.value = 0.32;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4200;
      out.connect(lp).connect(audio.master);
      Object.assign(tuningPlay, { out, timers: [], pills: [...board.querySelectorAll('.fb-note')], btn, label: btn.innerHTML });
      btn.classList.add('playing');
      btn.innerHTML = '■ Stop';
      const pass = (t0) => {
        // tempo is read each pass, so changing it while looping takes effect next time round
        const gap = 60 / speed.bpm / speed.per;
        seq.forEach((c, i) => {
          const when = t0 + i * gap;
          if (speed.click && i % speed.per === 0) clickSound(when, i % (speed.per * 4) === 0);
          const src = ctx.createBufferSource();
          src.buffer = pluckBuffer(c.midi);
          src.connect(out);
          src.start(when);
          const dot = dotAt(c);
          if (dot) {
            const at = (when - ctx.currentTime) * 1000;
            tuningPlay.timers.push(setTimeout(() => dot.classList.add('ringing'), at), setTimeout(() => dot.classList.remove('ringing'), at + gap * 900));
          }
        });
        // pad the pass to a whole beat so a loop stays in time with the click
        const beats = Math.ceil(seq.length / speed.per);
        const end = t0 + beats * speed.per * gap;
        tuningPlay.timers.push(setTimeout(() => {
          if (tuningPlay.out !== out) return;
          if (speed.loop) pass(end);
          else tuningPlay.timers.push(setTimeout(() => { if (tuningPlay.out === out) stopTuningPlay(); }, 1200));
        }, Math.max(0, (end - ctx.currentTime - 0.25) * 1000)));
      };
      pass(ctx.currentTime + 0.08);
    };

    const sel = (value, options, onchange, label) => h('select', { class: 'btn small scale-select', 'aria-label': label, value: String(value), onchange: (e) => onchange(e.target.value) },
      options.map(([v, label]) => h('option', { value: String(v) }, label)));

    const rootBtns = h('div', { class: 'root-picker' }, Array.from({ length: 12 }, (_, pc) =>
      h('button', { class: 'root-btn' + (pc === st.root ? ' active' : ''), type: 'button', onclick: () => setScale({ root: pc, pos: -1 }) }, [1, 3, 6, 8, 10].includes(pc) ? `${noteName(pc, false)}/${noteName(pc, true)}` : noteName(pc, false))));

    const controls = h('div', { class: 'scale-controls' },
      h('label', { class: 'strum-label' }, 'scale ', sel(st.type, SCALES.map((x) => [x.id, x.name]), (v) => setScale({ type: v, pos: -1 }))),
      h('label', { class: 'strum-label' }, 'tuning ', sel(tuning.id, tunings.map((t) => [t.id, t.name]), (v) => setScale({ tuning: v, pos: -1 }))),
      h('label', { class: 'strum-label' }, 'show ', sel(st.labels, [['notes', 'note names'], ['intervals', 'intervals (1 b3 5…)'], ['none', 'dots only']], (v) => setScale({ labels: v }))));

    const bpmIn = h('input', { class: 'speed-bpm', 'aria-label': 'Tempo', type: 'number', min: 30, max: 240, value: speed.bpm, onchange: (e) => { speed.bpm = Math.max(30, Math.min(240, num(e.target.value, 80))); e.target.value = speed.bpm; saveSpeed(); } });
    const nudge = (d) => { speed.bpm = Math.max(30, Math.min(240, speed.bpm + d)); bpmIn.value = speed.bpm; saveSpeed(); };
    const playBtn = h('button', { class: 'btn play-scale', type: 'button', onclick: (e) => playScale(e.currentTarget) }, pos < 0 ? '▶ Play full scale' : '▶ Play this box');
    const speedRow = h('div', { class: 'speed-row' },
      playBtn,
      h('span', { class: 'speed-group' },
        h('button', { class: 'btn small', type: 'button', title: 'Slower', onclick: () => nudge(-5) }, '−'),
        bpmIn, h('span', { class: 'tool-label' }, 'bpm'),
        h('button', { class: 'btn small', type: 'button', title: 'Faster', onclick: () => nudge(5) }, '+')),
      h('span', { class: 'speed-group presets' }, [['Slow', 60], ['Medium', 90], ['Fast', 120]].map(([label, v]) =>
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { speed.bpm = v; bpmIn.value = v; saveSpeed(); } }, label))),
      sel(speed.per, [[1, '♩ quarter notes'], [2, '♫ eighth notes'], [3, '3 triplets'], [4, '♬ sixteenths']], (v) => { speed.per = +v; saveSpeed(); }, 'Note length'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: speed.loop, onchange: (e) => { speed.loop = e.target.checked; saveSpeed(); } }), ' loop'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: speed.click, onchange: (e) => { speed.click = e.target.checked; saveSpeed(); } }), ' click'));

    // one tab for the whole neck, then one per box
    const posTabs = h('nav', { class: 'track-bar pos-tabs', 'aria-label': 'Positions' },
      h('button', { class: 'track-tab' + (pos < 0 ? ' active' : ''), type: 'button', onclick: () => setScale({ pos: -1 }) }, 'Full scale'),
      positions.map((f, i) => h('button', {
        class: 'track-tab' + (pos === f ? ' active' : ''), type: 'button', onclick: () => setScale({ pos: f }),
      }, `Box ${i + 1}`, h('small', null, f === 0 ? ' open–4' : ` ${f}–${f + 4}`))));

    const spelled = h('div', { class: 'scale-notes' }, scale.steps.map((s) =>
      h('span', { class: 'scale-note' + (s === 0 ? ' root' : '') }, h('b', null, nm(st.root + s)), h('small', null, INTERVALS[s]))));

    const chords = diatonicChords(st.root, scale.steps, flats);
    const inKey = sortByTitle(songsInKey(st.root, scale.quality));

    const page = h('article', { class: 'page hub' });
    appendAll(page, 
      hubHead('Scales'),
      h('section', { class: 'block' },
        rootBtns, controls,
        h('h2', { class: 'scale-title' }, `${rootName} ${scale.name}`),
        h('p', { class: 'hint' }, scale.use),
        spelled,
        posTabs,
        speedRow,
        board),
      chords.length
        ? h('section', { class: 'block' }, boxLabel(`Chords in ${rootName}${scale.quality} (${scale.name.split(' ')[0].toLowerCase()})`, 'green'),
            h('div', { class: 'key-chords' }, chords.map((c) =>
              h('button', { class: 'key-chord', type: 'button', onclick: () => playChordName(null, c.name) }, h('b', null, c.name), h('small', null, c.num)))))
        : h('section', { class: 'block' }, boxLabel('Where to use it', 'green'),
            h('p', { class: 'hint' }, scale.quality === 'm'
              ? `Solo with it over songs in ${rootName} minor, and over ${rootName} blues (${rootName}7, ${nm(st.root + 5)}7, ${nm(st.root + 7)}7).`
              : `Solo with it over songs in ${rootName} major: ${rootName}, ${nm(st.root + 5)}, ${nm(st.root + 7)} and ${nm(st.root + 9)}m.`)),
      h('section', { class: 'block' }, boxLabel(`Songs in ${rootName}${scale.quality === 'm' ? ' minor' : ' major'}`, 'blue'),
        h('div', { class: 'used-in' }, songLinks(inKey.map((song) => ({ song })), 'No songs in this key yet'))));
    return page;
  }

  // ---------- warm-ups ----------
  // Finger exercises written as note lists ({ s: string 0 = low E, f: fret, t: 'h' | 'p' }),
  // drawn as tab and played back at the tempo in the top bar with a click on each beat.
  const STD = STANDARD_TUNING;
  const up6 = [0, 1, 2, 3, 4, 5];
  const WARMUPS = [
    {
      id: 'chromatic', name: 'Chromatic 1-2-3-4', focus: 'Accuracy', movable: true, start: 1,
      tip: 'One finger per fret. Keep fingers close to the strings and lift only the one you need.',
      notes: (st) => [...up6.flatMap((s) => [0, 1, 2, 3].map((k) => ({ s, f: st + k }))), ...[...up6].reverse().flatMap((s) => [3, 2, 1, 0].map((k) => ({ s, f: st + k })))],
    },
    {
      id: 'spider', name: 'Spider 1-3-2-4', focus: 'Independence', movable: true, start: 5,
      tip: 'Same box, scrambled finger order. Slow is fine; clean notes matter more than speed.',
      notes: (st) => up6.flatMap((s) => [0, 2, 1, 3].map((k) => ({ s, f: st + k }))),
    },
    {
      id: 'crawl', name: 'Two-string crawl', focus: 'Independence', movable: true, start: 5,
      tip: 'Fingers 1 and 3, then 2 and 4, across two strings. Leave each finger down until it has to move.',
      notes: (st) => [0, 1, 2, 3, 4].flatMap((s) => [{ s, f: st }, { s: s + 1, f: st + 2 }, { s, f: st + 1 }, { s: s + 1, f: st + 3 }]),
    },
    {
      id: 'skip', name: 'String skipping', focus: 'Picking', movable: true, start: 5,
      tip: 'Jump over a string without hitting it. Watch the picking hand.',
      notes: (st) => [[0, 2], [1, 3], [2, 4], [3, 5]].flatMap(([a, b]) => [{ s: a, f: st }, { s: b, f: st + 2 }, { s: a, f: st + 2 }, { s: b, f: st }]),
    },
    {
      id: 'legato', name: 'Hammer-on / pull-off trills', focus: 'Strength', movable: true, start: 5,
      tip: 'Pick only the first note. Hammer down hard with the fingertip, then pull off slightly downward.',
      notes: (st) => [3, 2].flatMap((s) => [1, 2, 3].flatMap((k) => [{ s, f: st }, { s, f: st + k, t: 'h' }, { s, f: st, t: 'p' }, { s, f: st + k, t: 'h' }])),
    },
    {
      id: 'stretch', name: 'Walk-down stretch', focus: 'Stretch', movable: false, start: 9,
      tip: 'Start high where frets are close, move down one fret each time. Stop if anything hurts.',
      notes: () => [9, 8, 7, 6, 5, 4, 3, 2, 1].flatMap((p) => [0, 1, 2, 3].map((k) => ({ s: 0, f: p + k }))),
    },
    {
      id: 'power', name: 'Power chord shifts', focus: 'Shifting', movable: true, start: 3,
      tip: 'Root with finger 1, the 5th and octave with fingers 3 and 4. Slide the same shape; mute the other strings with your fretting hand.',
      notes: (st) => {
        // Root on the low E or A string, plus the 5th and octave two frets up on the next two strings.
        const pc = (s, f) => ({ s, f, with: [{ s: s + 1, f: f + 2 }, { s: s + 2, f: f + 2 }] });
        return [[0, 0], [0, 3], [0, 5], [0, 3], [1, 0], [1, 2], [1, 3], [0, 5]].flatMap(([s, k]) => [pc(s, st + k), pc(s, st + k)]);
      },
    },
    {
      id: 'pentatonic', name: 'Minor pentatonic run', focus: 'Speed', movable: true, start: 5,
      tip: 'Box 1 up and down. The start fret is the key: fret 5 = A minor, fret 7 = B minor.',
      notes: (st) => {
        const box = [[0, 3], [0, 2], [0, 2], [0, 2], [0, 3], [0, 3]];
        const upNotes = up6.flatMap((s) => box[s].map((k) => ({ s, f: st + k })));
        return [...upNotes, ...upNotes.slice(0, -1).reverse()];
      },
    },
  ];
  const CHANGE_CHORDS = ['G', 'C', 'D', 'Em', 'Am', 'A', 'E', 'Dm', 'F', 'Cadd9', 'Asus2', 'Dsus2', 'Dsus4', 'Em7', 'Am7', 'Fmaj7', 'G7', 'C7', 'B7', 'E7', 'A7', 'D7', 'Bm', 'F#m'];

  // Remembers each exercise's start fret.
  function warmupStarts() {
    prefs.warmupStart = prefs.warmupStart || (prefs.practice && prefs.practice.start) || {};
    return prefs.warmupStart;
  }

  /** Tab as columns of text, so a column can light up while it plays. */
  function exerciseTab(notes) {
    const names = ['e', 'B', 'G', 'D', 'A', 'E'];
    const col = (lines, cls) => h('span', { class: 'tcol' + (cls ? ' ' + cls : '') }, lines.join('\n'));
    const cols = [col(names.map((n) => n + '|'), 'head')];
    for (const n of notes) {
      const all = [n, ...(n.with || [])];
      const txt = (x) => (x.t || '') + x.f;
      const w = Math.max(...all.map((x) => txt(x).length)) + 1;
      cols.push(col([5, 4, 3, 2, 1, 0].map((s) => { const x = all.find((y) => y.s === s); return x ? txt(x).padEnd(w, '-') : '-'.repeat(w); }), 'note'));
    }
    cols.push(col(names.map(() => '-|')));
    return h('div', { class: 'ex-tab' }, cols);
  }

  /** speed: { bpm, per (notes per beat), loop, click }; read live, so changes apply on the next pass. */
  function playExercise(notes, tabEl, btn, speed) {
    const wasThis = tuningPlay.btn === btn;
    stopTuningPlay();
    if (wasThis) return;
    const ctx = ac();
    ctx.resume();
    const out = ctx.createGain();
    out.gain.value = 0.34;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 4200;
    out.connect(lp).connect(audio.master);
    const cols = tabEl ? [...tabEl.querySelectorAll('.tcol.note')] : [];
    Object.assign(tuningPlay, { out, timers: [], pills: cols, btn, label: btn.innerHTML });
    btn.classList.add('playing');
    btn.innerHTML = '■ Stop';
    const tuning = speed.tuning || STD;
    const capo = speed.capo || 0;
    const top = Math.max(...notes.flatMap((n) => [n, ...(n.with || [])].map((x) => x.f)));
    let round = 0;
    const pass = (t0) => {
      const gap = 60 / speed.bpm / speed.per;
      // "climb": each time round, play everything one fret higher, back to the start past fret 15
      const shift = speed.climb ? round % Math.max(1, 16 - top) : 0;
      round++;
      notes.forEach((n, i) => {
        const when = t0 + i * gap;
        if (speed.click && i % speed.per === 0) clickSound(when, i % (speed.per * 4) === 0);
        for (const x of [n, ...(n.with || [])]) {
          const src = ctx.createBufferSource();
          src.buffer = pluckBuffer(openMidi(x.s, tuning[x.s]) + capo + x.f + shift);
          const g = ctx.createGain();
          g.gain.value = x.t ? 0.6 : n.with && n.with.length ? 0.7 : 1; // hammer-ons, pull-offs and chord notes are softer
          src.connect(g).connect(out);
          src.start(when);
        }
        const c = cols[i];
        if (!c) return;
        const at = (when - ctx.currentTime) * 1000;
        tuningPlay.timers.push(setTimeout(() => { c.classList.add('ringing'); c.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, at), setTimeout(() => c.classList.remove('ringing'), at + gap * 1000));
      });
      const end = t0 + Math.ceil(notes.length / speed.per) * speed.per * gap; // pad to a whole beat
      tuningPlay.timers.push(setTimeout(() => {
        if (tuningPlay.out !== out) return;
        if (speed.loop) pass(end);
        else tuningPlay.timers.push(setTimeout(() => { if (tuningPlay.out === out) stopTuningPlay(); }, 1000));
      }, Math.max(0, (end - ctx.currentTime - 0.25) * 1000)));
    };
    pass(ctx.currentTime + 0.1);
  }

  /** Tempo, note value, loop and click controls; save() is called after each change. */
  function speedControls(speed, save) {
    const bpmIn = h('input', { class: 'speed-bpm', 'aria-label': 'Tempo', type: 'number', min: 30, max: 240, value: speed.bpm, onchange: (e) => { speed.bpm = Math.max(30, Math.min(240, num(e.target.value, 80))); e.target.value = speed.bpm; save(); } });
    const setBpmTo = (v) => { speed.bpm = Math.max(30, Math.min(240, v)); bpmIn.value = speed.bpm; save(); };
    return h('div', { class: 'speed-row compact' },
      h('span', { class: 'speed-group' },
        h('button', { class: 'btn small', type: 'button', title: 'Slower', onclick: () => setBpmTo(speed.bpm - 5) }, '−'),
        bpmIn, h('span', { class: 'tool-label' }, 'bpm'),
        h('button', { class: 'btn small', type: 'button', title: 'Faster', onclick: () => setBpmTo(speed.bpm + 5) }, '+')),
      h('span', { class: 'speed-group presets' }, [['Slow', 60], ['Medium', 90], ['Fast', 120]].map(([label, v]) =>
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => setBpmTo(v) }, label))),
      h('select', { class: 'btn small scale-select', 'aria-label': 'Note length', value: String(speed.per), onchange: (e) => { speed.per = +e.target.value; save(); } },
        [[1, '♩ quarter notes'], [2, '♫ eighth notes'], [3, '3 triplets'], [4, '♬ sixteenths']].map(([v, l]) => h('option', { value: String(v) }, l))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: speed.loop, onchange: (e) => { speed.loop = e.target.checked; save(); } }), ' loop'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: speed.click, onchange: (e) => { speed.click = e.target.checked; save(); } }), ' click'));
  }

  function warmupCard(ex) {
    const starts = warmupStarts();
    let st = starts[ex.id] || ex.start;
    prefs.warmupSpeed = prefs.warmupSpeed || {};
    const speed = Object.assign({ bpm: 70, per: 2, loop: false, click: true }, prefs.warmupSpeed[ex.id] || {});
    const saveSpeed = () => { prefs.warmupSpeed[ex.id] = speed; savePrefs(); };
    const playBtn = h('button', { class: 'btn small play-scale', type: 'button', onclick: (e) => playExercise(ex.notes(st), tabHolder, e.currentTarget, speed) }, '▶ Play along');
    const tabHolder = h('div', { class: 'ex-tab-wrap' });
    const draw = () => {
      if (tuningPlay.btn === playBtn) stopTuningPlay(); // the old tab is going away
      tabHolder.replaceChildren(exerciseTab(ex.notes(st)));
    };
    draw();
    return h('div', { class: 'warmup-card' },
      h('div', { class: 'warmup-head' },
        h('h3', null, ex.name),
        h('span', { class: 'chip focus-chip' }, ex.focus),
        h('span', { class: 'spacer' }),
        ex.movable
          ? h('label', { class: 'strum-label' }, 'start fret ',
              h('select', { class: 'mini-select', 'aria-label': 'Start fret', value: String(st), onchange: (e) => { st = +e.target.value; starts[ex.id] = st; savePrefs(); draw(); } },
                Array.from({ length: 12 }, (_, i) => h('option', { value: String(i + 1) }, String(i + 1)))))
          : null),
      h('p', { class: 'warmup-tip' }, ex.tip),
      tabHolder,
      h('div', { class: 'warmup-actions' }, playBtn, speedControls(speed, saveSpeed),
        h('button', { class: 'btn small ghost', type: 'button', title: 'Copy this into My warm-ups to change it', onclick: () => addCustomWarmup(Object.assign({}, ex, { start: st })) }, '⧉ Make it mine')));
  }

  // Chord-change drill: 2 to 4 chords, the app calls out the next one at random
  // every few beats, with a click and an optional strum of the new chord.
  const drill = { timer: null, ctx: null, next: 0, beat: 0, cur: null, upcoming: null, timeouts: [] };

  function stopDrill() {
    clearInterval(drill.timer);
    drill.timeouts.forEach(clearTimeout);
    Object.assign(drill, { timer: null, timeouts: [], cur: null, upcoming: null });
  }

  function drillShape(name) {
    const can = canonicalChord(name);
    const mine = library.chords.find((c) => canonicalChord(c.name) === can);
    const frets = mine ? mine.frets : lookupShape(name);
    return frets ? { frets, baseFret: mine ? mine.baseFret : undefined, roots: autoRoots(name, frets, STANDARD_TUNING) } : null;
  }

  // Chord banks for the drill, easiest first. "mine" and "songs" are built from the user's data.
  const DRILL_BANKS = [
    { id: 'beginner', name: 'Beginner', chords: ['G', 'C', 'D', 'Em', 'Am', 'A', 'E', 'Dm'] },
    { id: 'intermediate', name: '7ths & sus', chords: ['A7', 'D7', 'E7', 'G7', 'C7', 'B7', 'Am7', 'Em7', 'Dm7', 'Cmaj7', 'Fmaj7', 'Asus2', 'Dsus2', 'Dsus4', 'Asus4', 'Esus4', 'Cadd9'] },
    { id: 'barre', name: 'Barre chords', chords: ['F', 'Bm', 'F#m', 'B', 'C#m', 'Gm', 'Cm', 'Bb', 'Fm', 'G#m', 'Ab', 'F7', 'Bb7'] },
    { id: 'power', name: 'Power chords', chords: ['E5', 'A5', 'D5', 'G5', 'C5', 'F5', 'B5', 'F#5', 'Bb5', 'D#5', 'G#5', 'C#5'] },
    { id: 'all', name: 'Everything', chords: null },
    { id: 'songs', name: 'From my songs', chords: null },
    { id: 'mine', name: 'My Chord Book', chords: null },
  ];

  function drillBank(id) {
    let list;
    if (id === 'all') list = DRILL_BANKS.filter((b) => b.chords).flatMap((b) => b.chords);
    else if (id === 'songs') list = allSongChords().map((c) => c.name);
    else if (id === 'mine') list = library.chords.map((c) => c.name);
    else list = (DRILL_BANKS.find((b) => b.id === id) || DRILL_BANKS[0]).chords;
    return [...new Set(list)].filter((n) => drillShape(n));
  }

  function chordChangesCard() {
    const cfg = Object.assign({ mode: 'pick', count: 2, chords: ['G', 'C', 'D', 'Em'], every: 4, bpm: 60, random: true, strum: true, click: true, mute: false, shapes: false, off: {} }, prefs.drill || {});
    cfg.off = cfg.off || {};
    const saveCfg = () => { prefs.drill = cfg; savePrefs(); };
    // pick mode: the 2-4 chosen chords; bank mode: the bank minus chords switched off
    const active = () => {
      if (cfg.mode === 'pick') return cfg.chords.slice(0, cfg.count);
      const off = cfg.off[cfg.mode] || [];
      const list = drillBank(cfg.mode).filter((c) => !off.includes(c));
      return list.length ? list : drillBank(cfg.mode).slice(0, 1);
    };

    // The big name is the chord coming up, so you prepare for it; the one you are playing is small.
    const nextLabel = h('div', { class: 'dr-label' }, 'first');
    const bigName = h('div', { class: 'dr-name' }, '–');
    const nowEl = h('div', { class: 'dr-now-playing' });
    const bigPic = h('div', { class: 'dr-pic' });
    const beatDots = h('div', { class: 'dr-beats' });
    const drawBeats = (lit) => {
      beatDots.replaceChildren(...Array.from({ length: cfg.every }, (_, i) => h('span', { class: 'dr-beat' + (i === lit ? ' lit' : '') + (i < lit ? ' past' : '') })));
      const left = lit < 0 ? 0 : cfg.every - lit;
      nextLabel.textContent = lit < 0 ? 'first' : left === 1 ? 'next · now!' : `next · in ${left}`;
      nextLabel.classList.toggle('soon', lit >= 0 && left === 1);
    };
    // The next chord's shape shows only when "show shapes" is ticked.
    let shown = null;
    const drawPic = () => {
      const sh = cfg.shapes && shown && drillShape(shown);
      bigPic.classList.toggle('hidden', !sh);
      if (sh) bigPic.innerHTML = chordSVG(sh.frets, { baseFret: sh.baseFret, roots: sh.roots, scale: 1.25 });
      else bigPic.replaceChildren();
    };
    const showNow = (name) => {
      bigName.textContent = name;
      shown = name;
      drawPic();
      nowEl.replaceChildren();
      nextLabel.textContent = 'now';
      nextLabel.classList.add('soon');
    };
    const show = (playing, upcoming) => {
      bigName.textContent = upcoming;
      shown = upcoming;
      drawPic();
      nowEl.replaceChildren(...(playing ? ['playing ', h('b', null, playing)] : []));
    };
    const pickNext = (after) => {
      const list = active();
      if (!cfg.random) return list[(list.indexOf(after) + 1) % list.length];
      const choices = list.filter((c) => c !== after);
      return choices[Math.floor(Math.random() * choices.length)] || list[0];
    };
    // Before Start nothing is shown, so there is no head start on the first chord.
    const COUNT_IN = 4;
    const countIn = (k) => {
      beatDots.replaceChildren(...Array.from({ length: COUNT_IN }, (_, i) => h('span', { class: 'dr-beat' + (i === k ? ' lit' : '') + (i < k ? ' past' : '') })));
      nextLabel.textContent = `get ready · ${COUNT_IN - k}`;
      nextLabel.classList.toggle('soon', k === COUNT_IN - 1);
    };
    const idle = () => {
      shown = null;
      bigName.textContent = '?';
      nowEl.replaceChildren();
      drawPic();
      drawBeats(-1);
      nextLabel.textContent = 'press start';
    };

    const startBtn = h('button', { class: 'btn play-scale', type: 'button' }, '▶ Start');
    const start = () => {
      stopTuningPlay();
      stopDrill();
      const ctx = ac();
      ctx.resume();
      drill.ctx = ctx;
      drill.next = ctx.currentTime + 0.15;
      drill.beat = -COUNT_IN; // one bar of count-in clicks to get your fingers on the first chord
      drill.upcoming = pickNext(null);
      const first = drill.upcoming;
      startBtn.textContent = '■ Stop';
      startBtn.classList.add('playing');
      drill.timer = setInterval(() => {
        if (!startBtn.isConnected) { stopDrill(); return; }
        while (drill.next < ctx.currentTime + 0.12) {
          const when = drill.next;
          if (drill.beat < 0) {
            const k = drill.beat + COUNT_IN; // 0..3
            if (cfg.click && !cfg.mute) clickSound(when, k === 0);
            drill.timeouts.push(setTimeout(() => {
              if (k === 0) show(null, first);
              countIn(k);
            }, Math.max(0, (when - ctx.currentTime) * 1000)));
            drill.next += 60 / cfg.bpm;
            drill.beat++;
            continue;
          }
          const b = drill.beat % cfg.every;
          if (cfg.click && !cfg.mute) clickSound(when, b === 0);
          if (b === 0) {
            drill.cur = drill.upcoming;
            drill.upcoming = pickNext(drill.cur);
          }
          const cur = drill.cur, up = drill.upcoming;
          const delay = Math.max(0, (when - ctx.currentTime) * 1000);
          // On the change beat the chord you switch to stays big (and strums) for one beat,
          // then the display moves on to the chord after it.
          drill.timeouts.push(setTimeout(() => {
            drawBeats(b);
            if (b === 0) {
              showNow(cur);
              if (cfg.strum && !cfg.mute) playChordName(null, cur);
            }
            if (b === 1 || (b === 0 && cfg.every === 1)) {
              show(cur, up);
              bigName.classList.remove('pop');
              void bigName.offsetWidth; // restart the pop animation
              bigName.classList.add('pop');
            }
          }, delay));
          if (drill.timeouts.length > 64) drill.timeouts.splice(0, 32);
          drill.next += 60 / cfg.bpm;
          drill.beat++;
        }
      }, 25);
    };
    const stop = () => { stopDrill(); startBtn.textContent = '▶ Start'; startBtn.classList.remove('playing'); idle(); };
    startBtn.onclick = () => (drill.timer ? stop() : start());

    const restartIfRunning = () => { if (drill.timer) start(); else idle(); };
    const chordPickers = h('div', { class: 'dr-chords' });
    const drawPickers = () => {
      if (cfg.mode === 'pick') {
        chordPickers.replaceChildren(
          seg([[2, '2 chords'], [3, '3'], [4, '4']], cfg.count, 'chords', (v) => { cfg.count = v; saveCfg(); drawPickers(); restartIfRunning(); }),
          ...active().map((c, i) =>
            h('select', { class: 'btn small scale-select', 'aria-label': `Chord ${i + 1}`, value: c, onchange: (e) => { cfg.chords[i] = e.target.value; saveCfg(); restartIfRunning(); } },
              CHANGE_CHORDS.map((n) => h('option', { value: n }, n)))));
        return;
      }
      // bank: every chord as a chip; click one to leave it out
      const bank = drillBank(cfg.mode);
      const off = cfg.off[cfg.mode] || [];
      if (!bank.length) {
        chordPickers.replaceChildren(h('span', { class: 'muted' }, cfg.mode === 'mine' ? 'Your Chord Book is empty.' : 'No chords with shapes yet.'));
        return;
      }
      chordPickers.replaceChildren(...bank.map((c) => h('button', {
        class: 'dr-chip' + (off.includes(c) ? ' off' : ''), type: 'button', title: off.includes(c) ? 'Add back' : 'Leave out',
        onclick: () => {
          const now = cfg.off[cfg.mode] || [];
          cfg.off[cfg.mode] = now.includes(c) ? now.filter((x) => x !== c) : [...now, c];
          if (bank.every((x) => cfg.off[cfg.mode].includes(x))) cfg.off[cfg.mode] = []; // never leave the bank empty
          saveCfg(); drawPickers(); restartIfRunning();
        },
      }, c)), h('span', { class: 'dr-count' }, `${active().length} in play`));
    };

    const bpmIn = h('input', { class: 'speed-bpm', 'aria-label': 'Tempo', type: 'number', min: 30, max: 200, value: cfg.bpm, onchange: (e) => { cfg.bpm = Math.max(30, Math.min(200, num(e.target.value, 60))); e.target.value = cfg.bpm; saveCfg(); } });
    const nudge = (d) => { cfg.bpm = Math.max(30, Math.min(200, cfg.bpm + d)); bpmIn.value = cfg.bpm; saveCfg(); };
    function seg(values, cur, label, onpick) { return segEl(values, cur, onpick); }
    const segEl = (values, cur, onpick) => h('div', { class: 'seg dr-seg' }, values.map(([v, text]) =>
      h('button', { type: 'button', class: v === cur ? 'active' : '', onclick: (e) => { [...e.currentTarget.parentNode.children].forEach((b) => b.classList.toggle('active', b === e.currentTarget)); onpick(v); } }, text)));

    drawPickers();
    idle();
    return h('div', { class: 'warmup-card changes' },
      h('div', { class: 'warmup-head' }, h('h3', null, 'Chord changes'), h('span', { class: 'chip focus-chip' }, 'Chords'),
        h('span', { class: 'spacer' }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg.shapes, onchange: (e) => { cfg.shapes = e.target.checked; saveCfg(); drawPic(); } }), ' show shapes')),
      h('div', { class: 'dr-row' },
        h('span', { class: 'tool-label-dark' }, 'chords'),
        h('select', { class: 'btn small scale-select', 'aria-label': 'Which chords', value: cfg.mode, onchange: (e) => { cfg.mode = e.target.value; saveCfg(); drawPickers(); restartIfRunning(); } },
          h('option', { value: 'pick' }, 'Pick 2–4'),
          h('optgroup', { label: 'Banks' }, DRILL_BANKS.map((b) => h('option', { value: b.id }, b.name))))),
      h('div', { class: 'dr-row' }, chordPickers),
      h('div', { class: 'dr-row' },
        h('span', { class: 'tool-label-dark' }, 'change every'),
        seg([[2, '2 beats'], [4, '1 bar'], [8, '2 bars']], cfg.every, 'every', (v) => { cfg.every = v; saveCfg(); restartIfRunning(); }),
        h('span', { class: 'speed-group' },
          h('button', { class: 'btn small', type: 'button', title: 'Slower', onclick: () => nudge(-5) }, '−'), bpmIn, h('span', { class: 'tool-label' }, 'bpm'),
          h('button', { class: 'btn small', type: 'button', title: 'Faster', onclick: () => nudge(5) }, '+')),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg.random, onchange: (e) => { cfg.random = e.target.checked; saveCfg(); } }), ' random order'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg.click, onchange: (e) => { cfg.click = e.target.checked; saveCfg(); } }), ' click'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg.strum, onchange: (e) => { cfg.strum = e.target.checked; saveCfg(); } }), ' strum chord')),
      h('div', { class: 'dr-stage' },
        h('div', { class: 'dr-now' }, nextLabel, bigName, beatDots, nowEl,
          h('div', { class: 'dr-buttons' }, startBtn,
            h('button', {
              class: 'btn small' + (cfg.mute ? ' muted-on' : ''), type: 'button', title: 'Silence the click and the strum',
              onclick: (e) => { cfg.mute = !cfg.mute; saveCfg(); e.currentTarget.textContent = cfg.mute ? 'Unmute' : 'Mute'; e.currentTarget.classList.toggle('muted-on', cfg.mute); },
            }, cfg.mute ? 'Unmute' : 'Mute'))),
        bigPic));
  }

  function renderWarmups() {
    const page = h('article', { class: 'page hub' });
    appendAll(page,
      hubHead('Warm-ups'),
      h('section', { class: 'block' }, h('div', { class: 'warmup-list' }, chordChangesCard(), WARMUPS.map(warmupCard))),
      h('section', { class: 'block', id: 'my-warmups' },
        h('div', { class: 'block-head' }, boxLabel('My warm-ups', 'purple'),
          h('button', { class: 'btn small', type: 'button', onclick: () => addCustomWarmup() }, '+ New warm-up')),
        library.warmups.length
          ? h('div', { class: 'warmup-list' }, library.warmups.map(customWarmupCard))
          : h('p', { class: 'muted' }, 'Write your own exercise as tab, or press "Make it mine" on any warm-up above to start from it.')));
    return page;
  }

  // ---------- my warm-ups ----------
  // Warm-ups open for editing: id -> copy from before editing, or null for a brand-new one (Cancel deletes it).
  const editingWarmups = new Map();

  /** Six-line text tab for a list of notes, wrapped every 16 notes. */
  function notesToTabText(notes) {
    const names = ['e', 'B', 'G', 'D', 'A', 'E'];
    const blocks = [];
    for (let i = 0; i < notes.length; i += 16) {
      const rows = names.map((n) => n + '|-');
      for (const n of notes.slice(i, i + 16)) {
        const all = [n, ...(n.with || [])];
        const txt = (x) => (x.t || '') + x.f;
        const w = Math.max(...all.map((x) => txt(x).length)) + 1;
        [5, 4, 3, 2, 1, 0].forEach((s, r) => { const x = all.find((y) => y.s === s); rows[r] += x ? txt(x).padEnd(w, '-') : '-'.repeat(w); });
      }
      blocks.push(rows.map((r) => r + '|').join('\n'));
    }
    return blocks.join('\n\n');
  }

  function addCustomWarmup(from) {
    const w = { id: uid(), name: from ? `${from.name} (mine)` : 'My warm-up', focus: from ? from.focus : '', tip: '', tab: from ? notesToTabText(from.notes(from.start || 1)) : TAB_TEMPLATE };
    library.warmups.push(w);
    editingWarmups.set(w.id, null);
    saveLibrary();
    renderMain();
    setTimeout(() => { const el = document.querySelector(`[data-wid="${w.id}"]`); if (el) el.scrollIntoView({ block: 'center' }); }, 0);
  }

  function customWarmupCard(w) {
    prefs.warmupSpeed = prefs.warmupSpeed || {};
    const speed = Object.assign({ bpm: 70, per: 2, loop: false, click: true, climb: false }, prefs.warmupSpeed[w.id] || {});
    const saveSpeed = () => { prefs.warmupSpeed[w.id] = speed; savePrefs(); };
    const redraw = () => { const old = document.querySelector(`[data-wid="${w.id}"]`); if (old) old.replaceWith(customWarmupCard(w)); };
    if (editingWarmups.has(w.id)) {
      const tab = h('textarea', { class: 'tab-input', spellcheck: false, wrap: 'off', value: w.tab, placeholder: TAB_TEMPLATE, oninput: (e) => { w.tab = e.target.value; fitRows(e.target); count.textContent = `${parseTab(w.tab).length} notes`; saveLibrary(); } });
      fitRows(tab);
      const count = h('span', { class: 'hint' }, `${parseTab(w.tab).length} notes`);
      return h('div', { class: 'warmup-card editing', 'data-wid': w.id },
        h('div', { class: 'warmup-head' },
          h('input', { class: 'section-name warmup-name', value: w.name, placeholder: 'Name', oninput: (e) => { w.name = e.target.value; saveLibrary(); } }),
          h('input', { class: 'section-name warmup-focus', value: w.focus, placeholder: 'Focus', oninput: (e) => { w.focus = e.target.value; saveLibrary(); } }),
          h('span', { class: 'spacer' }),
          h('button', {
            class: 'btn small ghost', type: 'button', title: 'Undo the changes',
            onclick: () => {
              const before = editingWarmups.get(w.id);
              editingWarmups.delete(w.id);
              if (before) { Object.assign(w, before); saveLibrary(); redraw(); return; }
              library.warmups = library.warmups.filter((x) => x !== w); // never saved with Done
              saveLibrary();
              renderMain();
            },
          }, 'Cancel'),
          h('button', { class: 'btn small primary', type: 'button', onclick: () => { editingWarmups.delete(w.id); redraw(); } }, 'Done')),
        h('textarea', { class: 'lyrics', rows: 2, placeholder: 'A tip for yourself: what to focus on', value: w.tip, oninput: (e) => { w.tip = e.target.value; saveLibrary(); } }),
        tab,
        h('div', { class: 'part-tools' }, count));
    }
    const notes = parseTab(w.tab);
    const tabHolder = h('div', { class: 'ex-tab-wrap' }, notes.length ? exerciseTab(notes) : h('p', { class: 'muted' }, 'No notes yet. Edit to write the tab.'));
    const playBtn = h('button', { class: 'btn small play-scale', type: 'button', disabled: !notes.length, onclick: (e) => playExercise(notes, tabHolder, e.currentTarget, speed) }, '▶ Play along');
    return h('div', { class: 'warmup-card', 'data-wid': w.id },
      h('div', { class: 'warmup-head' },
        h('h3', null, w.name || 'Untitled warm-up'),
        w.focus ? h('span', { class: 'chip focus-chip' }, w.focus) : null,
        h('span', { class: 'spacer' }),
        iconBtn('✎', 'Edit', false, () => { if (tuningPlay.btn === playBtn) stopTuningPlay(); editingWarmups.set(w.id, { ...w }); redraw(); }),
        iconBtn('✕', 'Delete', false, () => askConfirm({ title: 'Delete warm-up?', message: `Delete "${w.name || 'this warm-up'}"?` }, () => {
          const at = library.warmups.indexOf(w);
          library.warmups = library.warmups.filter((x) => x !== w);
          saveLibrary();
          renderInPlace();
          offerUndo('the warm-up', () => library.warmups, w, at, libraryChanged);
        }))),
      w.tip ? h('p', { class: 'warmup-tip' }, w.tip) : null,
      tabHolder,
      h('div', { class: 'warmup-actions' }, playBtn, speedControls(speed, saveSpeed),
        h('label', { class: 'check', title: 'Each time it loops, play it one fret higher' }, h('input', { type: 'checkbox', checked: speed.climb, onchange: (e) => { speed.climb = e.target.checked; if (speed.climb) speed.loop = true; saveSpeed(); redraw(); } }), ' climb a fret each loop')));
  }

  // ---------- tone ----------
  const GUITAR_TYPES = { acoustic: 'Acoustic', electric: 'Electric', both: 'Acoustic + Electric' };
  const KNOBS = [['gain', 'Gain'], ['bass', 'Bass'], ['mid', 'Mid'], ['treble', 'Treble'], ['presence', 'Presence'], ['reverb', 'Reverb'], ['volume', 'Volume']];
  const PICKUPS = ['Neck', 'Neck + Mid', 'Middle', 'Mid + Bridge', 'Bridge', 'Neck + Bridge'];
  const PEDALS = ['Tuner', 'Wah', 'Compressor', 'Boost', 'Overdrive', 'Distortion', 'Fuzz', 'Octave', 'EQ', 'Chorus', 'Phaser', 'Flanger', 'Vibe', 'Tremolo', 'Delay', 'Reverb', 'Looper', 'Volume'];
  const ACOUSTIC_FIELDS = [
    ['guitar', 'Guitar', 'Dreadnought, parlor, 12-string…', 'acoustic-guitars'],
    ['strings', 'Strings', 'Light (12s)', 'acoustic-strings'],
    ['pick', 'Pick', 'Medium (.73)', 'picks'],
    ['playing', 'Playing', 'Strummed, fingerpicked…', 'playing-styles'],
  ];
  const DATALISTS = {
    'acoustic-guitars': ['Dreadnought', 'Concert / OM', 'Jumbo', 'Parlor', '12-string', 'Classical (nylon)'],
    'acoustic-strings': ['Extra light (10s)', 'Custom light (11s)', 'Light (12s)', 'Medium (13s)', 'Silk & steel', 'Nylon'],
    picks: ['Thin (.46)', 'Medium (.60)', 'Medium (.73)', 'Heavy (.88)', 'Extra heavy (1.0+)', 'Fingers', 'Thumb pick'],
    'playing-styles': ['Strummed', 'Fingerpicked', 'Hybrid (pick + fingers)', 'Travis picking', 'Palm muted'],
    'electric-guitars': ['Strat-style (single coils)', 'Tele-style', 'Les Paul-style (humbuckers)', 'SG-style', 'Semi-hollow', 'Offset (Jazzmaster/Jaguar)'],
    pedals: PEDALS,
  };
  const TONE_PRESETS = {
    acoustic: [
      { name: 'Strum', strings: 'Light (12s)', pick: 'Medium (.73)', playing: 'Strummed' },
      { name: 'Fingerpicked', strings: 'Light (12s)', pick: 'Fingers', playing: 'Fingerpicked' },
    ],
    electric: [
      { name: 'Clean', pickup: 'Neck', knobs: { gain: 2, bass: 5, mid: 5, treble: 6, presence: 5, reverb: 3, volume: 5 } },
      { name: 'Crunch', pickup: 'Bridge', knobs: { gain: 5, bass: 5, mid: 6, treble: 6, presence: 5, reverb: 2, volume: 5 } },
      { name: 'Lead', pickup: 'Neck', knobs: { gain: 7, bass: 5, mid: 7, treble: 5, presence: 5, reverb: 3, volume: 6 }, pedals: [{ name: 'Overdrive', settings: 'drive 4, level 6' }, { name: 'Delay', settings: 'short, low mix' }] },
    ],
  };

  function normalizeTone(t, fallbackKind) {
    t = t || {};
    const knobs = {};
    for (const [k] of KNOBS) knobs[k] = Math.max(0, Math.min(10, num(t.knobs && t.knobs[k], 5)));
    return {
      id: t.id || uid(),
      name: str(t.name),
      kind: t.kind === 'electric' || t.kind === 'acoustic' ? t.kind : fallbackKind || 'acoustic',
      guitar: str(t.guitar), strings: str(t.strings), pick: str(t.pick), playing: str(t.playing),
      pickup: str(t.pickup), amp: str(t.amp), knobs,
      pedals: (t.pedals || []).filter(Boolean).map(normalizePedal),
      notes: str(t.notes),
    };
  }

  const defaultToneKind = (song) => (song.instrument === 'electric' ? 'electric' : 'acoustic');

  function toneSummary(t) {
    if (t.kind === 'acoustic') return [t.guitar, t.strings && `${t.strings} strings`, t.pick && `pick: ${t.pick}`, t.playing].filter(Boolean).join(' · ');
    const chain = t.pedals.filter((p) => p.on && p.name).map((p) => p.name);
    return [t.guitar, t.pickup && `${t.pickup} pickup`, t.amp, `gain ${t.knobs.gain}`, chain.length && chain.join(' → ')].filter(Boolean).join(' · ');
  }

  /** Drawn knob: 0 points down-left, 10 points down-right. */
  function knobSVG(v) {
    const a = (-135 + (v / 10) * 270) * (Math.PI / 180);
    const x = 20 + Math.sin(a) * 12, y = 20 - Math.cos(a) * 12;
    return `<svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"><circle cx="20" cy="20" r="16" class="knob-body"/><line x1="20" y1="20" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="knob-pointer"/></svg>`;
  }

  function knobControl(t, key, label, editable) {
    const face = h('div', { class: 'knob-face', html: knobSVG(t.knobs[key]) });
    const val = h('span', { class: 'knob-val' }, String(t.knobs[key]));
    return h('label', { class: 'knob' },
      face,
      editable
        ? h('input', {
            type: 'range', min: 0, max: 10, step: 0.5, value: t.knobs[key], 'aria-label': label,
            oninput: (e) => { t.knobs[key] = +e.target.value; face.innerHTML = knobSVG(t.knobs[key]); val.textContent = String(t.knobs[key]); save(); },
          })
        : null,
      h('span', { class: 'knob-label' }, label, ' ', val));
  }

  function toneField(t, key, label, placeholder, list, editable) {
    return h('label', { class: 'tone-field' },
      h('span', { class: 'tone-field-label' }, label),
      editable
        ? h('input', { value: t[key], placeholder, list, oninput: (e) => { t[key] = e.target.value; save(); } })
        : h('span', { class: 'tone-field-value' }, t[key] || '—'));
  }

  // ---------- pedalboard ----------
  // Pedals are drawn, not photos: a colored box with its knobs and a footswitch.
  // Types give the usual knobs; MODELS are well-known pedals by name with their knob labels;
  // My pedals (library.pedals) are layouts the user designs for anything else.
  const PEDAL_TYPES = {
    Tuner: { color: '#5b6470', knobs: [] },
    Wah: { color: '#3a3a3a', knobs: [], treadle: true },
    Compressor: { color: '#2f7fc1', knobs: ['Sustain', 'Attack', 'Level'] },
    Boost: { color: '#c9c3b5', knobs: ['Boost'] },
    Overdrive: { color: '#e0892b', knobs: ['Drive', 'Tone', 'Level'] },
    Distortion: { color: '#d4462f', knobs: ['Dist', 'Tone', 'Level'] },
    Fuzz: { color: '#8a5a2b', knobs: ['Fuzz', 'Tone', 'Volume'] },
    Octave: { color: '#6a4bb3', knobs: ['Dry', 'Octave'] },
    EQ: { color: '#e8e4da', knobs: ['Bass', 'Mid', 'Treble', 'Level'] },
    Preamp: { color: '#b0773a', knobs: ['Bass', 'Mid', 'Treble', 'Volume'] }, // acoustic preamp / DI
    Chorus: { color: '#4fb3bf', knobs: ['Rate', 'Depth', 'Level'] },
    Phaser: { color: '#e7a6c3', knobs: ['Speed'] },
    Flanger: { color: '#7b8fd6', knobs: ['Rate', 'Depth', 'Regen'] },
    Vibe: { color: '#3d8f5c', knobs: ['Speed', 'Intensity'] },
    Tremolo: { color: '#2e9e8f', knobs: ['Rate', 'Depth'] },
    Delay: { color: '#f0f0ea', knobs: ['Time', 'Feedback', 'Mix'] },
    Reverb: { color: '#1f4e8c', knobs: ['Decay', 'Tone', 'Mix'] },
    Looper: { color: '#b8bcc2', knobs: ['Level'] },
    Volume: { color: '#2a2a2a', knobs: [], treadle: true },
    Other: { color: '#777777', knobs: ['Level'] },
  };

  // Well-known pedals, by name, with the knobs printed on them. Each is drawn in the color
  // it is known by, in a simple shape ('compact' = the big-plate stompbox, 'round' = a round
  // fuzz), with no maker logos.
  const PEDAL_MODELS = [
    // Boss
    ['TU-3 Chromatic Tuner', 'Boss', 'Tuner', [], '#2b2b2b', 'compact'],
    ['CS-3 Compression Sustainer', 'Boss', 'Compressor', ['Level', 'Tone', 'Attack', 'Sustain'], '#2f5fb3', 'compact'],
    ['SD-1 Super OverDrive', 'Boss', 'Overdrive', ['Level', 'Tone', 'Drive'], '#f2c81e', 'compact'],
    ['BD-2 Blues Driver', 'Boss', 'Overdrive', ['Level', 'Tone', 'Gain'], '#2a6fc0', 'compact'],
    ['OD-3 OverDrive', 'Boss', 'Overdrive', ['Level', 'Tone', 'Drive'], '#f5d33a', 'compact'],
    ['DS-1 Distortion', 'Boss', 'Distortion', ['Tone', 'Level', 'Dist'], '#f07f1f', 'compact'],
    ['DS-2 Turbo Distortion', 'Boss', 'Distortion', ['Level', 'Tone', 'Dist', 'Mode'], '#f26a1b', 'compact'],
    ['MT-2 Metal Zone', 'Boss', 'Distortion', ['Level', 'Low', 'High', 'Middle', 'Mid Freq', 'Dist'], '#3a3a3c', 'compact'],
    ['GE-7 Equalizer', 'Boss', 'EQ', ['100', '200', '400', '800', '1.6k', '3.2k', '6.4k', 'Level'], '#e9e9e4', 'compact'],
    ['CE-2W Chorus', 'Boss', 'Chorus', ['Rate', 'Depth'], '#6fb7e5', 'compact'],
    ['CH-1 Super Chorus', 'Boss', 'Chorus', ['E. Level', 'EQ', 'Rate', 'Depth'], '#4fbde8', 'compact'],
    ['PH-3 Phase Shifter', 'Boss', 'Phaser', ['Rate', 'Depth', 'Res', 'Mode'], '#6ab04c', 'compact'],
    ['TR-2 Tremolo', 'Boss', 'Tremolo', ['Rate', 'Wave', 'Depth'], '#2a8f4f', 'compact'],
    ['DD-3 Digital Delay', 'Boss', 'Delay', ['E. Level', 'F. Back', 'D. Time', 'Mode'], '#f2f2ee', 'compact'],
    ['DD-8 Digital Delay', 'Boss', 'Delay', ['E. Level', 'F. Back', 'D. Time', 'Mode'], '#f4f4f0', 'compact'],
    ['RV-6 Reverb', 'Boss', 'Reverb', ['E. Level', 'Tone', 'Time', 'Mode'], '#253a7a', 'compact'],
    ['RC-1 Loop Station', 'Boss', 'Looper', ['Loop Level'], '#ececec', 'compact'],
    // Electro-Harmonix
    ['Big Muff Pi', 'Electro-Harmonix', 'Fuzz', ['Volume', 'Tone', 'Sustain'], '#c9cacc', ''],
    ['Small Clone', 'Electro-Harmonix', 'Chorus', ['Rate'], '#9fb8d6', ''],
    ['Holy Grail', 'Electro-Harmonix', 'Reverb', ['Reverb'], '#cfd0d2', ''],
    ['Deluxe Memory Man', 'Electro-Harmonix', 'Delay', ['Level', 'Blend', 'Feedback', 'Delay', 'Depth'], '#a7a9ac', ''],
    ['Micro POG', 'Electro-Harmonix', 'Octave', ['Sub Octave', 'Dry', 'Octave Up'], '#bfc1c4', ''],
    // MXR / Dunlop
    ['Phase 90', 'MXR', 'Phaser', ['Speed'], '#f28c28', ''],
    ['Dyna Comp', 'MXR', 'Compressor', ['Output', 'Sensitivity'], '#c8102e', ''],
    ['Distortion+', 'MXR', 'Distortion', ['Output', 'Distortion'], '#f5d000', ''],
    ['Micro Amp', 'MXR', 'Boost', ['Gain'], '#bdbdbd', ''],
    ['Carbon Copy', 'MXR', 'Delay', ['Regen', 'Mix', 'Delay'], '#2e7d32', ''],
    ['Flanger', 'MXR', 'Flanger', ['Manual', 'Width', 'Speed', 'Regen'], '#6b6b8a', ''],
    ['Cry Baby Wah', 'Dunlop', 'Wah', [], '#1f1f1f', ''],
    ['Fuzz Face', 'Dunlop', 'Fuzz', ['Volume', 'Fuzz'], '#cf2a27', 'round'],
    ['Uni-Vibe', 'Dunlop', 'Vibe', ['Speed', 'Intensity'], '#3f3f42', ''],
    // Others
    ['TS9 Tube Screamer', 'Ibanez', 'Overdrive', ['Drive', 'Tone', 'Level'], '#3d9a4b', ''],
    ['TS808 Tube Screamer', 'Ibanez', 'Overdrive', ['Overdrive', 'Tone', 'Level'], '#4c9a3f', ''],
    ['RAT 2', 'ProCo', 'Distortion', ['Distortion', 'Filter', 'Volume'], '#1f1f1f', ''],
    ['Centaur', 'Klon', 'Overdrive', ['Gain', 'Treble', 'Output'], '#c9a227', ''],
    ['OCD', 'Fulltone', 'Overdrive', ['Volume', 'Tone', 'Drive'], '#ece6d6', ''],
    ['Morning Glory', 'JHS', 'Overdrive', ['Volume', 'Drive', 'Tone'], '#7fb7d9', ''],
    ['EP Booster', 'Xotic', 'Boost', ['Volume'], '#e8dcc0', ''],
    ['PolyTune', 'TC Electronic', 'Tuner', [], '#ededed', ''],
    ['Hall of Fame Reverb', 'TC Electronic', 'Reverb', ['Decay', 'Tone', 'Level', 'Type'], '#9fa3a8', ''],
    ['Flashback Delay', 'TC Electronic', 'Delay', ['Delay', 'Feedback', 'Level', 'Type'], '#b7b7b7', ''],
    ['Ditto Looper', 'TC Electronic', 'Looper', ['Loop Level'], '#c7c7c7', ''],
    ['Volume Pedal', 'Ernie Ball', 'Volume', [], '#2a2a2a', ''],
  ].map(([name, brand, type, knobs, color, shape]) => ({ id: 'm:' + (brand + ' ' + name).toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, brand, type, knobs, color, shape }));

  const HEX = /^#[0-9a-f]{6}$/i;
  const guessPedalType = (name) => Object.keys(PEDAL_TYPES).find((k) => new RegExp('\\b' + k, 'i').test(name || '')) || 'Other';

  function normalizePedal(p) {
    p = p || {};
    const type = PEDAL_TYPES[p.type] ? p.type : guessPedalType(p.name);
    // knobs: [{ label, v }]; the presets use values: [3, 6, 6] for the type's own knobs.
    const knobs = Array.isArray(p.knobs)
      ? p.knobs.filter(Boolean).slice(0, 8).map((k) => ({ label: str(typeof k === 'string' ? k : k.label), v: Math.max(0, Math.min(10, num(k.v, 5))) }))
      : PEDAL_TYPES[type].knobs.map((label, i) => ({ label, v: Math.max(0, Math.min(10, num(Array.isArray(p.values) ? p.values[i] : null, 5))) }));
    return {
      id: p.id || uid(),
      name: str(p.name) || type,
      brand: str(p.brand),
      type,
      color: HEX.test(p.color) ? p.color : PEDAL_TYPES[type].color,
      shape: ['compact', 'round'].includes(p.shape) ? p.shape : '',
      knobs,
      settings: str(p.settings), // free notes, like "just before breakup"
      on: p.on !== false,
    };
  }

  /** A pedal design saved in My pedals: knob labels only, no settings. */
  function normalizePedalDesign(p) {
    const n = normalizePedal(p);
    return { id: n.id, name: n.name, brand: n.brand, type: n.type, color: n.color, shape: n.shape, knobs: n.knobs.map((k) => k.label) };
  }

  /** Dark text on light pedals, light text on dark ones. */
  function inkFor(hex) {
    const n = parseInt(hex.slice(1), 16);
    const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.6 ? '#1b1b1d' : '#fbf7e8';
  }

  function pedalKnobSVG(v) {
    const a = (-135 + (v / 10) * 270) * (Math.PI / 180);
    const x = 14 + Math.sin(a) * 8, y = 14 - Math.cos(a) * 8;
    return `<svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><circle cx="14" cy="14" r="11" class="pk-body"/><line x1="14" y1="14" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="pk-pointer"/></svg>`;
  }

  /**
   * The drawn pedal. opts: { small, showValues, onBody(el), onSwitch() }.
   * Knob values show on the board; the shop shows the layout only.
   */
  function pedalEl(p, opts = {}) {
    const ink = inkFor(p.color);
    const treadle = PEDAL_TYPES[p.type] && PEDAL_TYPES[p.type].treadle;
    const el = h('div', {
      class: 'pedal' + (opts.small ? ' small' : '') + (treadle ? ' treadle' : '') + (p.shape ? ' ' + p.shape : '') + (p.on === false ? ' off' : ''),
      style: `--pc:${p.color};--pt:${ink}`,
      title: [p.brand, p.name].filter(Boolean).join(' ') + (p.settings ? ` — ${p.settings}` : ''),
    },
      p.knobs.length
        ? h('div', { class: 'pedal-knobs' }, p.knobs.map((k) => h('div', { class: 'pk' },
            h('span', { class: 'pk-face', html: pedalKnobSVG(opts.showValues ? k.v : 5) }),
            h('span', { class: 'pk-label' }, k.label || ' '))))
        : treadle ? h('div', { class: 'treadle-grip' }) : h('div', { class: 'pedal-screen' }, '♪'),
      h('div', { class: 'pedal-name' }, p.name),
      p.brand ? h('div', { class: 'pedal-brand' }, p.brand) : h('div', { class: 'pedal-brand' }, p.type !== p.name ? p.type : ' '),
      h(opts.onSwitch ? 'button' : 'span', {
        class: 'pedal-switch', type: opts.onSwitch ? 'button' : null, title: opts.onSwitch ? 'On / off' : null,
        onclick: opts.onSwitch ? (e) => { e.stopPropagation(); opts.onSwitch(); } : null,
      }, h('span', { class: 'led' + (p.on === false ? '' : ' lit') })));
    if (opts.onBody) { el.classList.add('clickable'); el.addEventListener('click', () => opts.onBody(el)); }
    return el;
  }

  /** Guitar → pedals → Amp, drawn as a board. Editable boards reorder by dragging. */
  function pedalBoard(song, t, editable) {
    const wrap = h('div', { class: 'board-wrap' });
    const draw = () => {
      const board = h('div', { class: 'pedalboard' });
      board.append(h('div', { class: 'jack' }, 'Guitar'));
      t.pedals.forEach((p, i) => {
        board.append(h('span', { class: 'cable' }));
        const el = pedalEl(p, {
          showValues: true,
          onSwitch: editable ? () => { p.on = !p.on; save(); draw(); } : null,
          onBody: editable ? () => editPedal(song, t, p, draw) : null,
        });
        if (editable) {
          el.draggable = true;
          el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', String(i)); el.classList.add('dragging'); });
          el.addEventListener('dragend', () => el.classList.remove('dragging'));
          el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop-here'); });
          el.addEventListener('dragleave', () => el.classList.remove('drop-here'));
          el.addEventListener('drop', (e) => {
            e.preventDefault();
            const from = +e.dataTransfer.getData('text/plain');
            if (Number.isNaN(from) || from === i) return draw();
            const [moved] = t.pedals.splice(from, 1);
            t.pedals.splice(i, 0, moved);
            save(); draw();
          });
        }
        board.append(el);
      });
      board.append(h('span', { class: 'cable' }));
      if (editable) board.append(h('button', { class: 'add-pedal', type: 'button', title: 'Add a pedal', onclick: () => openPedalShop((p) => { t.pedals.push(normalizePedal(p)); save(); draw(); }) }, '+', h('small', null, 'Pedal')));
      board.append(h('div', { class: 'jack amp' }, 'Amp'));
      const notes = editable ? [] : t.pedals.filter((p) => p.on && p.settings).map((p) => h('div', { class: 'pedal-note' }, h('b', null, p.name), ': ', p.settings));
      wrap.replaceChildren(board, ...notes);
    };
    draw();
    return wrap;
  }

  /** Knobs, on/off, notes and order for one pedal on a board. */
  function editPedal(song, t, p, redraw) {
    const preview = h('div', { class: 'pedal-preview' });
    const drawPreview = () => preview.replaceChildren(pedalEl(p, { showValues: true }));
    drawPreview();
    const knobs = h('div', { class: 'pedal-sliders' }, p.knobs.map((k) => {
      const val = h('span', { class: 'set-value' }, String(k.v));
      return h('label', { class: 'pedal-slider' }, h('span', null, k.label || 'Knob'),
        h('input', { type: 'range', min: 0, max: 10, step: 0.5, value: k.v, oninput: (e) => { k.v = +e.target.value; val.textContent = String(k.v); save(); drawPreview(); } }), val);
    }));
    const i = () => t.pedals.indexOf(p);
    const move = (d) => { const a = i(), b = a + d; if (a < 0 || b < 0 || b >= t.pedals.length) return; [t.pedals[a], t.pedals[b]] = [t.pedals[b], t.pedals[a]]; save(); redraw(); };
    const done = () => { modalOnDismiss = null; closeModal(); redraw(); };
    openModal(p.name || 'Pedal',
      h('div', { class: 'modal-body pedal-edit' },
        preview,
        h('div', { class: 'pedal-edit-side' },
          p.knobs.length ? knobs : null,
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: p.on, onchange: (e) => { p.on = e.target.checked; save(); drawPreview(); } }), ' On'),
          h('label', { class: 'pedal-color' }, 'Color ', h('input', { type: 'color', value: p.color, oninput: (e) => { p.color = e.target.value; save(); drawPreview(); } })),
          h('textarea', { class: 'modal-input', rows: 2, placeholder: 'Notes: when to step on it, how it should sound…', value: p.settings, oninput: (e) => { p.settings = e.target.value; save(); } }))),
      [h('button', { class: 'btn danger', type: 'button', onclick: () => { if (i() >= 0) t.pedals.splice(i(), 1); save(); done(); } }, 'Remove'),
        h('button', { class: 'btn ghost', type: 'button', title: 'Earlier in the chain', onclick: () => move(-1) }, '← Move'),
        h('button', { class: 'btn ghost', type: 'button', title: 'Later in the chain', onclick: () => move(1) }, 'Move →'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', type: 'button', onclick: done }, 'Done')]);
    modalOnDismiss = redraw;
    $('#modal-root .modal').classList.add('wide');
  }

  /** The pedal shop: every type, the well-known models and My pedals. onPick(pedal) adds one. */
  function openPedalShop(onPick) {
    let filter = 'All';
    let query = '';
    const grid = h('div', { class: 'shop-grid' });
    const item = (p, sub, extra) => h('div', { class: 'shop-item' },
      pedalEl(normalizePedal({ ...p, knobs: p.knobs.map((label) => ({ label, v: 5 })) }), { small: true, onBody: () => { closeModal(); onPick({ ...p, id: null, knobs: p.knobs.map((label) => ({ label, v: 5 })) }); } }),
      h('div', { class: 'shop-caption' }, sub), extra || null);
    const drawGrid = () => {
      const q = query.trim().toLowerCase();
      const match = (p) => (filter === 'All' || p.type === filter) && (!q || [p.name, p.brand, p.type].join(' ').toLowerCase().includes(q));
      const mine = library.pedals.filter(match);
      const types = Object.entries(PEDAL_TYPES).map(([type, v]) => ({ id: 't:' + type, name: type, brand: '', type, knobs: v.knobs })).filter(match);
      const models = PEDAL_MODELS.filter(match);
      const groups = [];
      groups.push(h('h3', { class: 'shop-head' }, 'My pedals'),
        h('div', { class: 'shop-row' },
          mine.map((p) => item(p, 'Your design')),
          h('button', { class: 'shop-item design-new', type: 'button', onclick: () => designPedal(null, (d) => { closeModal(); onPick(d); }) }, h('span', { class: 'plus' }, '+'), h('span', null, 'Design a pedal'))));
      for (const brand of [...new Set(models.map((p) => p.brand))]) {
        groups.push(h('h3', { class: 'shop-head' }, brand), h('div', { class: 'shop-row' }, models.filter((p) => p.brand === brand).map((p) => item(p, p.type))));
      }
      if (types.length) groups.push(h('h3', { class: 'shop-head' }, 'Any pedal by type'), h('div', { class: 'shop-row' }, types.map((p) => item(p, p.knobs.length ? p.knobs.join(' · ') : 'no knobs'))));
      if (!types.length && !models.length && !mine.length) groups.push(h('p', { class: 'muted' }, 'Nothing matches. Design your own with "+ Design a pedal".'));
      grid.replaceChildren(...groups);
    };
    const chips = h('div', { class: 'shop-filters' });
    const drawChips = () => chips.replaceChildren(...['All', ...Object.keys(PEDAL_TYPES)].map((k) =>
      h('button', { class: 'chip shop-chip' + (filter === k ? ' on' : ''), type: 'button', onclick: () => { filter = k; drawChips(); drawGrid(); } }, k)));
    drawChips();
    drawGrid();
    const search = h('input', { class: 'modal-input', placeholder: 'Search pedals, brands or types', autocomplete: 'off', oninput: (e) => { query = e.target.value; drawGrid(); } });
    openModal('Pedal shop',
      h('div', { class: 'modal-body shop' }, search, chips, grid,
        h('p', { class: 'hint shop-note' }, 'Drawings, not photos. Click a pedal on your board to set its knobs or change its color.')),
      [h('span', { class: 'spacer' }), h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Close')]);
    $('#modal-root .modal').classList.add('wide');
    setTimeout(() => search.focus(), 0);
  }

  /** Design (or change) a pedal layout for My pedals. onSaved(design) runs after saving. */
  function designPedal(existing, onSaved) {
    const d = normalizePedalDesign(existing || { name: '', type: 'Overdrive' });
    const preview = h('div', { class: 'pedal-preview' });
    const drawPreview = () => preview.replaceChildren(pedalEl(normalizePedal({ ...d, name: d.name || 'My pedal', knobs: d.knobs.map((label) => ({ label, v: 5 })) })));
    const knobList = h('div', { class: 'design-knobs' });
    const drawKnobs = () => {
      knobList.replaceChildren(
        ...d.knobs.map((label, i) => h('div', { class: 'design-knob' },
          h('input', { class: 'modal-input', value: label, placeholder: 'Knob name', oninput: (e) => { d.knobs[i] = e.target.value; drawPreview(); } }),
          iconBtn('✕', 'Remove knob', false, () => { d.knobs.splice(i, 1); drawKnobs(); drawPreview(); }))),
        d.knobs.length < 8 ? h('button', { class: 'btn small', type: 'button', onclick: () => { d.knobs.push(''); drawKnobs(); drawPreview(); knobList.querySelector('.design-knob:last-of-type input')?.focus(); } }, '+ Knob') : null);
    };
    drawKnobs();
    drawPreview();
    const typeSel = h('select', { class: 'modal-input', value: d.type, onchange: (e) => {
      const was = PEDAL_TYPES[d.type];
      d.type = e.target.value;
      if (d.color === was.color) { d.color = PEDAL_TYPES[d.type].color; colorIn.value = d.color; }
      if (!d.knobs.some(Boolean) || d.knobs.join('|') === was.knobs.join('|')) { d.knobs = [...PEDAL_TYPES[d.type].knobs]; drawKnobs(); }
      drawPreview();
    } }, Object.keys(PEDAL_TYPES).map((k) => h('option', { value: k }, k)));
    const colorIn = h('input', { type: 'color', value: d.color, oninput: (e) => { d.color = e.target.value; drawPreview(); } });
    const saveIt = () => {
      d.name = d.name.trim() || 'My pedal';
      d.knobs = d.knobs.map((k) => k.trim()).filter(Boolean);
      const at = library.pedals.findIndex((x) => x.id === d.id);
      if (at >= 0) library.pedals[at] = d; else library.pedals.push(d);
      saveLibrary();
      closeModal();
      if (onSaved) onSaved({ ...d, id: null, knobs: d.knobs.map((label) => ({ label, v: 5 })) });
    };
    openModal(existing ? 'Change pedal' : 'Design a pedal',
      h('div', { class: 'modal-body pedal-edit' },
        preview,
        h('div', { class: 'pedal-edit-side cover-form' },
          h('label', null, 'Name', h('input', { class: 'modal-input', value: d.name, placeholder: 'Like Fuzz Factory', oninput: (e) => { d.name = e.target.value; drawPreview(); } })),
          h('label', null, 'Maker', h('input', { class: 'modal-input', value: d.brand, placeholder: 'Optional', oninput: (e) => { d.brand = e.target.value; drawPreview(); } })),
          h('label', null, 'Type', typeSel),
          h('label', { class: 'pedal-color' }, 'Color ', colorIn),
          h('div', null, h('span', { class: 'tone-field-label' }, 'Knobs'), knobList))),
      [h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'),
        h('button', { class: 'btn primary', type: 'button', onclick: saveIt }, existing ? 'Save' : 'Save to My pedals')]);
    $('#modal-root .modal').classList.add('wide');
  }

  /** My pedals on the Tone page: designs to change or delete. */
  function myPedalsBlock() {
    return h('section', { class: 'block', id: 'my-pedals' },
      h('div', { class: 'block-head' }, boxLabel('My pedals', 'purple'),
        h('button', { class: 'btn small', type: 'button', onclick: () => designPedal(null, () => renderMain()) }, '+ Design a pedal')),
      library.pedals.length
        ? h('div', { class: 'shop-row' }, library.pedals.map((d) => h('div', { class: 'shop-item' },
            pedalEl(normalizePedal({ ...d, knobs: d.knobs.map((label) => ({ label, v: 5 })) }), { small: true, onBody: () => designPedal(d, () => renderMain()) }),
            h('div', { class: 'shop-caption' },
              h('button', { class: 'linkish', type: 'button', onclick: () => designPedal(d, () => renderMain()) }, 'change'), ' · ',
              h('button', { class: 'linkish', type: 'button', onclick: () => askConfirm({ title: 'Delete pedal?', message: `Delete "${d.name}" from My pedals? Boards that use it keep their copy.` }, () => { const at = library.pedals.indexOf(d); library.pedals = library.pedals.filter((x) => x !== d); saveLibrary(); renderInPlace(); offerUndo('the pedal', () => library.pedals, d, at, libraryChanged); }) }, 'delete')))))
        : h('p', { class: 'muted' }, 'Got a pedal that isn\'t in the shop? Design it here with its own knobs and color, then add it to any song.'));
  }

  function toneCard(song, t, editable) {
    const body = h('div', { class: 'tone-body' });
    const drawBody = () => {
      const parts = [];
      if (t.kind === 'acoustic') {
        parts.push(h('div', { class: 'tone-fields' }, ACOUSTIC_FIELDS.map(([k, label, ph, list]) => toneField(t, k, label, ph, list, editable))));
        if (editable || t.pedals.length) parts.push(h('div', { class: 'tone-sub' }, h('span', { class: 'tone-field-label' }, 'Pedalboard'), pedalBoard(song, t, editable)));
      } else {
        parts.push(h('div', { class: 'tone-fields' },
          toneField(t, 'guitar', 'Guitar', 'Strat, Les Paul…', 'electric-guitars', editable),
          toneField(t, 'amp', 'Amp', 'Fender-style clean, Marshall-style crunch…', null, editable),
          toneField(t, 'pick', 'Pick', 'Medium (.73)', 'picks', editable)));
        parts.push(h('div', { class: 'pickup-row' },
          h('span', { class: 'tone-field-label' }, 'Pickup'),
          PICKUPS.map((p) => h(editable ? 'button' : 'span', {
            class: 'pickup' + (t.pickup === p ? ' on' : ''), type: editable ? 'button' : null,
            onclick: editable ? () => { t.pickup = t.pickup === p ? '' : p; save(); drawBody(); } : null,
          }, p))));
        parts.push(h('div', { class: 'knobs' }, KNOBS.map(([k, label]) => knobControl(t, k, label, editable))));
        if (editable || t.pedals.length) parts.push(h('div', { class: 'tone-sub' }, h('span', { class: 'tone-field-label' }, 'Pedalboard'), pedalBoard(song, t, editable)));
      }
      parts.push(editable
        ? h('textarea', { class: 'lyrics tone-notes', rows: 2, placeholder: 'Tone notes: what to listen for, where it changes…', value: t.notes, oninput: (e) => { t.notes = e.target.value; save(); } })
        : t.notes ? h('p', { class: 'sheet-notes' }, t.notes) : null);
      body.replaceChildren(...parts.filter(Boolean));
    };
    drawBody();
    const kindSeg = h('div', { class: 'kind-seg' },
      ['acoustic', 'electric'].map((k) => h(editable ? 'button' : 'span', {
        class: t.kind === k ? 'active' : '', type: editable ? 'button' : null,
        onclick: editable ? () => { t.kind = k; save(); kindSeg.querySelectorAll('button').forEach((b, i) => b.classList.toggle('active', ['acoustic', 'electric'][i] === k)); drawBody(); refreshSectionStrums(); } : null,
      }, GUITAR_TYPES[k])));
    return h('div', { class: 'tone-card ' + t.kind, 'data-tid': t.id },
      h('div', { class: 'pattern-head' },
        editable
          ? h('input', { class: 'pattern-name', value: t.name, placeholder: 'Tone name', oninput: (e) => { t.name = e.target.value; save(); refreshToneSelects(song); } })
          : h('div', { class: 'sheet-pattern-name' }, t.name || 'Tone'),
        editable ? kindSeg : h('span', { class: 'chip tone-chip ' + t.kind }, GUITAR_TYPES[t.kind]),
        h('span', { class: 'spacer' }),
        editable ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => deleteTone(song, t) }, 'Delete') : null),
      body);
  }

  function addTone(song, kind, preset) {
    const t = normalizeTone({ ...(preset || {}), name: preset ? preset.name : `Tone ${song.tones.length + 1}`, kind }, kind);
    song.tones.push(t);
    save();
    renderTonesCard(song);
    refreshToneSelects(song);
  }

  function deleteTone(song, t) {
    const users = song.sections.filter((s) => s.toneId === t.id);
    askConfirm({ need: users.length > 0, title: 'Delete tone?', message: `"${t.name || 'This tone'}" is used by ${users.length} section(s). Delete it anyway?` }, () => {
      const at = song.tones.indexOf(t);
      song.tones = song.tones.filter((x) => x !== t);
      const using = [...users, ...song.tracks.filter((tr) => tr.toneId === t.id)];
      using.forEach((x) => (x.toneId = ''));
      save();
      renderTonesCard(song);
      refreshToneSelects(song);
      offerUndo('the tone', () => song.tones, t, at, () => { using.forEach((x) => { x.toneId = x.toneId || t.id; }); songChanged(song); });
    });
  }

  function renderTonesCard(song) {
    const card = $('#tones-card');
    if (!card) return;
    card.innerHTML = '';
    const kinds = song.instrument === 'both' || !song.instrument ? ['acoustic', 'electric'] : [defaultToneKind(song)];
    const addSel = h('select', {
      class: 'btn small', 'aria-label': 'Add a tone',
      onchange: (e) => {
        const [kind, i] = e.target.value.split(':');
        if (kind) addTone(song, kind, i === 'blank' ? null : TONE_PRESETS[kind][+i]);
      },
    }, h('option', { value: '' }, '+ Add tone…'),
      kinds.map((k) => h('optgroup', { label: GUITAR_TYPES[k] },
        h('option', { value: `${k}:blank` }, `Blank ${GUITAR_TYPES[k].toLowerCase()} tone`),
        TONE_PRESETS[k].map((p, i) => h('option', { value: `${k}:${i}` }, p.name)))));
    card.append(blockHead('Tone', 'teal', song.instrument === 'electric'
      ? 'Pickup, amp knobs and pedals. Give each section the tone it uses.'
      : song.instrument === 'both' ? 'Acoustic and electric tones. Give each section the one it uses.'
        : 'Guitar, strings, pick and how you play it. Give each section the tone it uses.', addSel));
    const list = h('div', { class: 'tone-list' });
    if (!song.tones.length) list.append(h('p', { class: 'muted' }, 'No tones yet. Add one to note how this song should sound.'));
    for (const t of song.tones) list.append(toneCard(song, t, true));
    card.append(list);
  }

  function toneOptions(song) {
    return [h('option', { value: '' }, '— none —'), ...song.tones.map((t) => h('option', { value: t.id }, t.name || 'Untitled tone'))];
  }

  function refreshToneSelects(song) {
    const tsel = document.querySelector('.track-tone-select');
    const cur = currentTrack(song);
    if (tsel && cur) {
      tsel.replaceChildren(...toneOptions(song));
      tsel.value = cur.toneId || '';
    }
    document.querySelectorAll('.section[data-sid]').forEach((el) => {
      const s = song.sections.find((x) => x.id === el.dataset.sid);
      const sel = el.querySelector('.tone-select');
      if (!s || !sel) return;
      sel.replaceChildren(...toneOptions(song));
      sel.value = s.toneId || '';
    });
  }

  // Tone tab: a short guide plus songs by guitar type and every tone in your songs.
  const TONE_GUIDE = {
    acoustic: [
      ['Body size', 'Big bodies (dreadnought, jumbo) give a bassy, loud strum. Small bodies (parlor, concert) sound tighter and suit fingerpicking.'],
      ['Strings', 'Lighter strings are easier to play but thinner sounding. Heavier strings are louder and fuller. Old strings go dull, so change them often.'],
      ['Pick', 'A thin pick gives a bright, papery strum. A heavy pick gives more body and control for single notes. Bare fingers are the warmest.'],
      ['Where you strum', 'Near the bridge is brighter and tighter. Over the sound hole or neck is rounder and warmer.'],
      ['Capo', 'Moves the key up and keeps open-string ring. Higher capo positions sound brighter and more jangly.'],
    ],
    electric: [
      ['Pickups', 'Single coils (Strat, Tele) are bright and clear. Humbuckers (Les Paul, SG) are thicker and louder with less hum.'],
      ['Pickup position', 'Neck is warm and round, good for leads and blues. Bridge is bright and biting, good for rhythm and rock. In-between settings are glassy and funky.'],
      ['Gain', 'Clean, then crunch, then high gain. Less gain than you think usually sounds bigger and clearer.'],
      ['EQ knobs', 'Bass adds thump. Mid helps you cut through a band. Treble adds bite and sparkle. Presence adds top-end air.'],
      ['Volume knob', 'Rolling back the guitar volume cleans up a dirty amp without touching the pedals.'],
      ['Pedal order', 'A common order: tuner, wah, compressor, overdrive or distortion, modulation (chorus, phaser), delay, reverb.'],
    ],
  };

  function renderToneHub() {
    const page = h('article', { class: 'page hub' });
    appendAll(page, hubHead('Tone', 'How acoustic and electric guitars get their sound, plus every tone saved in your songs.'));
    const byType = (k) => songs.filter((s) => s.instrument === k || s.instrument === 'both');
    appendAll(page, h('div', { class: 'guide-cols' },
      ['acoustic', 'electric'].map((k) => {
        const list = byType(k);
        return h('section', { class: 'guide-col ' + k },
          h('div', { class: 'guide-head' }, boxLabel(GUITAR_TYPES[k], k === 'acoustic' ? 'orange' : 'teal'), h('span', { class: 'spacer' }),
            h('div', { class: 'used-in' }, songLinks(sortByTitle(list).map((song) => ({ song })), 'No songs yet'))),
          h('dl', { class: 'guide' }, TONE_GUIDE[k].map(([term, text]) => [h('dt', null, term), h('dd', null, text)])));
      })));
    appendAll(page, myPedalsBlock());
    const all = [];
    for (const s of sortByTitle(songs)) for (const t of s.tones) all.push({ s, t });
    appendAll(page, h('section', { class: 'block' },
      blockHead('Tones in your songs', 'purple', all.length ? null : 'Add tones on a song page and they show up here.'),
      all.length
        ? limitedGrid('tone-hub', 'tone-summary-grid', all, ({ s, t }) =>
            h('button', { class: 'tone-summary ' + t.kind, type: 'button', onclick: () => openSong(s.id) },
              h('span', { class: 'tone-summary-name' }, t.name || 'Tone', h('span', { class: 'chip' }, GUITAR_TYPES[t.kind])),
              h('span', { class: 'tone-summary-song' }, s.title || 'Untitled'),
              h('span', { class: 'tone-summary-text' }, toneSummary(t) || 'No details yet')), 12)
        : null));
    return page;
  }

  // ---------- tracks ----------
  // Extra parts of a song (lead, solo, riffs) beside the main rhythm/chords view.
  const TRACK_ROLES = ['Lead guitar', 'Rhythm guitar', 'Solo', 'Riff', 'Fingerpicking', 'Slide', 'Harmony guitar', 'Bass'];
  const TAB_TEMPLATE = 'e|----------------|\nB|----------------|\nG|----------------|\nD|----------------|\nA|----------------|\nE|----------------|';
  const activeTrack = new Map(); // song id -> track id; missing = rhythm view

  function normalizeTrack(t) {
    t = t || {};
    return {
      id: t.id || uid(),
      name: str(t.name),
      toneId: str(t.toneId),
      notes: str(t.notes),
      parts: (t.parts || []).filter(Boolean).map((p) => ({ id: p.id || uid(), name: str(p.name), tab: str(p.tab), notes: str(p.notes) })),
      // 'tab' = typed text tab in parts; 'notation' = sheet music (alphaTex text or an imported file)
      kind: t.kind === 'notation' ? 'notation' : 'tab',
      tex: str(t.tex),
      file: str(t.file), // base64 of an imported Guitar Pro / MusicXML file
      fileName: str(t.fileName),
      scoreTrack: Math.max(0, num(t.scoreTrack, 0)),
      view: ['score-tab', 'tab', 'score'].includes(t.view) ? t.view : 'score-tab',
      speed: Math.max(0.25, Math.min(1, num(t.speed, 1))),
      loop: !!t.loop,
      metro: !!t.metro,
      countIn: !!t.countIn,
    };
  }

  function currentTrack(song) {
    const id = activeTrack.get(song.id);
    return song.tracks.find((t) => t.id === id) || null;
  }

  function switchTrack(song, id) {
    stopPattern();
    activeTrack.set(song.id, id);
    renderInPlace();
  }

  const trackLabel = (t) => (t.name || 'Untitled part') + (t.kind === 'notation' ? ' · sheet music' : ' · tab');

  /** One dropdown to switch between the rhythm view and each guitar part. */
  function trackBar(song, editable) {
    const cur = currentTrack(song);
    const pick = h('select', {
      class: 'track-select', 'aria-label': 'Guitar part', value: cur ? cur.id : 'rhythm',
      onchange: (e) => {
        if (e.target.value === '__add') { e.target.value = cur ? cur.id : 'rhythm'; addTrack(song); return; }
        switchTrack(song, e.target.value);
      },
    },
      h('option', { value: 'rhythm' }, 'Rhythm · chords & strumming'),
      song.tracks.map((t) => h('option', { value: t.id }, trackLabel(t))),
      editable ? h('option', { value: '__add' }, '+ Add a part…') : null);
    return h('nav', { class: 'track-bar', 'aria-label': 'Guitar parts' },
      h('span', { class: 'track-bar-label' }, 'Guitar part'),
      pick,
      editable ? h('button', { class: 'btn small', type: 'button', title: 'Add a lead, solo, riff or sheet music part', onclick: () => addTrack(song) }, '+ Add part') : null);
  }

  /** Asks for a name and a kind (tab or sheet music), then adds the part. */
  function addTrack(song) {
    const names = song.tracks.map((t) => t.name);
    const nameIn = h('input', { class: 'modal-input', list: 'track-roles', autocomplete: 'off',
      value: ['Lead guitar', 'Solo', 'Riff'].find((n) => !names.includes(n)) || `Part ${song.tracks.length + 2}` });
    let kind = 'tab';
    const kinds = [['tab', 'Tab'], ['notation', 'Sheet music']];
    const segEl = h('div', { class: 'seg kind-pick' });
    const drawSeg = () => segEl.replaceChildren(...kinds.map(([v, l]) =>
      h('button', { type: 'button', class: kind === v ? 'active library' : '', onclick: () => { kind = v; drawSeg(); } }, l)));
    drawSeg();
    const create = () => {
      const name = nameIn.value.trim() || 'Untitled part';
      const t = kind === 'notation'
        ? normalizeTrack({ name, kind: 'notation', tex: texTemplate(song) })
        : normalizeTrack({ name, parts: [{ name: name === 'Solo' ? 'Solo' : 'Main riff', tab: TAB_TEMPLATE }] });
      song.tracks.push(t);
      save();
      closeModal();
      switchTrack(song, t.id);
    };
    nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
    openModal('Add a guitar part',
      h('div', { class: 'modal-body cover-form' }, segEl, h('label', null, 'Name', nameIn)),
      [h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Cancel'),
        h('button', { class: 'btn primary', type: 'button', onclick: create }, 'Add part')]);
    setTimeout(() => nameIn.select(), 0);
  }

  function deleteTrack(song, t) {
    const hasWork = t.kind === 'notation' ? !!(t.file || t.tex.trim() !== texTemplate(song).trim()) : t.parts.some((p) => p.tab.replace(/[eBGDAE|\-\s]/g, '') || p.notes.trim());
    askConfirm({ need: hasWork, title: 'Delete part?', message: `Delete the "${t.name || 'untitled'}" part?` }, () => {
      const at = song.tracks.indexOf(t);
      song.tracks = song.tracks.filter((x) => x !== t);
      save();
      switchTrack(song, 'rhythm');
      offerUndo('the part', () => song.tracks, t, at, () => { activeTrack.set(song.id, t.id); songChanged(song); });
    });
  }

  const fitRows = (ta) => { ta.rows = Math.max(6, ta.value.split('\n').length); };

  // ---------- reading typed tab ----------
  /**
   * Reads plain-text tab (six lines per staff, high e on top) into notes in time order:
   * [{ s, f, t, with }], where s is the string (0 = low E … 5 = high e), f the fret,
   * t a technique mark (h, p, /, \) and with the other notes struck at the same time.
   * Bend targets (the 9 in 7b9) and dead notes (x) are skipped.
   */
  function parseTab(text) {
    const isTabLine = (l) => /-/.test(l) && /^\s*([A-Ga-g][#b]?\s*)?[|:]?[\s\d\-|:hpbrvtx~/\\()<>.^*sSPHBRL]*$/.test(l) && (l.match(/-/g) || []).length >= 3;
    const lines = String(text || '').split('\n');
    const staves = [];
    let run = [];
    const flush = () => { for (let i = 0; i + 6 <= run.length; i += 6) staves.push(run.slice(i, i + 6)); run = []; };
    for (const l of lines) { if (isTabLine(l)) run.push(l); else flush(); }
    flush();
    const events = [];
    for (const staff of staves) {
      const rows = staff.map((l) => { const m = l.match(/^\s*[A-Ga-g][#b]?\s*(?=[|:])/); return m ? l.slice(m[0].length) : l; });
      const width = Math.max(...rows.map((r) => r.length));
      for (let c = 0; c < width; c++) {
        const here = [];
        rows.forEach((r, row) => {
          if (!/\d/.test(r[c] || '') || /\d/.test(r[c - 1] || '')) return;
          let j = c;
          while (j < r.length && /\d/.test(r[j]) && j - c < 2) j++;
          const before = (r[c - 1] || '').toLowerCase();
          if (before === 'b' || before === 'r') return; // bend target, not a new note
          const f = +r.slice(c, j);
          if (f > 24) return;
          here.push({ s: 5 - row, f, t: 'hp/\\'.includes(before) && before ? before : '' });
        });
        if (here.length) {
          here.sort((a, b) => a.s - b.s);
          events.push(Object.assign(here[0], here.length > 1 ? { with: here.slice(1) } : {}));
        }
      }
    }
    return events;
  }

  /** Note name with octave for alphaTex, like E4 or F#2. */
  const midiName = (m) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][m % 12] + (Math.floor(m / 12) - 1);

  /** The song's tuning, high string first, in alphaTex form. */
  function texTuning(song) {
    const t = songSoundTuning(song);
    return [5, 4, 3, 2, 1, 0].map((i) => midiName(openMidi(i, t[i]))).join(' ');
  }

  function texHeader(song, name) {
    const [beats, unit] = (song.timeSig || DEFAULT_TIME_SIG).split('/');
    return [
      `\\title "${(song.title || 'Untitled').replace(/"/g, "'")}"`,
      `\\tempo ${Math.round(num(song.bpm, DEFAULT_BPM))}`,
      `\\track "${(name || 'Guitar').replace(/"/g, "'")}"`,
      `\\tuning (${texTuning(song)})`,
      song.capo > 0 ? `\\capo ${song.capo}` : null,
      `\\ts (${beats} ${unit})`,
    ].filter((l) => l != null).join('\n');
  }

  function texTemplate(song) {
    return texHeader(song, 'Guitar') + '\n// fret.string: string 6 is the low E, string 1 the high e. :4 = quarter notes, :8 = eighths.\n:4 0.6 2.6 3.6 0.5 | 2.5 3.5 0.4 2.4 | (3.6 2.5 0.4 0.3 0.2 3.1).1 |\n';
  }

  /** Turns tab notes into alphaTex: eighth notes, a bar line every bar of the song's time signature. */
  function tabToTex(song, name, parts) {
    const [beats, unit] = (song.timeSig || DEFAULT_TIME_SIG).split('/').map(Number);
    const perBar = Math.max(1, Math.round(beats * 8 / (unit || 4)));
    const lines = [texHeader(song, name)];
    for (const p of parts) {
      const ev = parseTab(p.tab);
      if (!ev.length) continue;
      lines.push(`// ${p.name || 'Part'}`);
      const beatsOut = [];
      ev.forEach((n, i) => {
        const all = [n, ...(n.with || [])];
        const next = ev[i + 1];
        // a hammer-on, pull-off or slide is marked on the note it starts from
        const fx = next && !next.with && !n.with && next.s === n.s && next.t ? (next.t === 'h' || next.t === 'p' ? '{h}' : '{sl}') : '';
        const one = (x) => `${x.f}.${6 - x.s}`;
        beatsOut.push(all.length > 1 ? `(${all.map(one).join(' ')})` : one(n) + fx);
      });
      let bar = [];
      const bars = [];
      beatsOut.forEach((b) => { bar.push(b); if (bar.length === perBar) { bars.push(bar.join(' ')); bar = []; } });
      if (bar.length) { while (bar.length < perBar) bar.push('r'); bars.push(bar.join(' ')); }
      lines.push(':8 ' + bars.join(' |\n') + ' |');
    }
    return lines.join('\n') + '\n';
  }

  /** Makes a sheet music part from a tab part's notes and switches to it. */
  function tabToNotation(song, t) {
    const parts = t.parts.filter((p) => parseTab(p.tab).length);
    if (!parts.length) { toast('Write some notes in the tab first.'); return; }
    const n = normalizeTrack({ name: t.name || 'Part', kind: 'notation', tex: tabToTex(song, t.name, parts) });
    song.tracks.splice(song.tracks.indexOf(t) + 1, 0, n);
    save();
    switchTrack(song, n.id);
    toast('Made sheet music from the tab. Rhythm is all eighth notes: change the :8 values to fix it.');
  }

  /** ▶ Play for typed tab, in the song's tuning and capo. */
  function tabPlayer(song, p, tabEl) {
    prefs.partSpeed = prefs.partSpeed || {};
    const speed = Object.assign({ bpm: 80, per: 2, loop: false, click: false }, prefs.partSpeed[p.id] || {});
    const saveSpeed = () => { prefs.partSpeed[p.id] = { bpm: speed.bpm, per: speed.per, loop: speed.loop, click: speed.click }; savePrefs(); };
    const btn = h('button', {
      class: 'btn small play-scale', type: 'button', title: 'Play this tab',
      onclick: (e) => {
        const ev = parseTab(p.tab);
        if (!ev.length) { toast('No notes to play yet. Write fret numbers on the lines.'); return; }
        playExercise(ev, tabEl(), e.currentTarget, Object.assign(speed, { tuning: songSoundTuning(song), capo: song.capo || 0 }));
      },
    }, '▶ Play');
    return h('div', { class: 'tab-player' }, btn, speedControls(speed, saveSpeed));
  }

  function partCard(song, t, p, i, editable, redraw) {
    if (!editable) {
      const ev = parseTab(p.tab);
      return h('div', { class: 'sheet-section part' },
        h('div', { class: 'sheet-section-head' }, h('h3', null, p.name || 'Part'), ev.length ? tabPlayer(song, p, () => null) : null),
        p.tab.trim() ? h('pre', { class: 'tab-view' }, p.tab) : null,
        p.notes ? h('pre', { class: 'sheet-lyrics' }, p.notes) : null);
    }
    const ta = h('textarea', {
      class: 'tab-input', spellcheck: false, wrap: 'off', value: p.tab, placeholder: TAB_TEMPLATE,
      oninput: (e) => { p.tab = e.target.value; fitRows(e.target); save(); },
    });
    fitRows(ta);
    return h('div', { class: 'section part' },
      h('div', { class: 'section-head' },
        h('input', { class: 'section-name', list: 'section-names', value: p.name, placeholder: 'Part', oninput: (e) => { p.name = e.target.value; save(); } }),
        h('span', { class: 'spacer' }),
        iconBtn('↑', 'Move up', i === 0, () => { [t.parts[i - 1], t.parts[i]] = [t.parts[i], t.parts[i - 1]]; save(); redraw(); }),
        iconBtn('↓', 'Move down', i === t.parts.length - 1, () => { [t.parts[i + 1], t.parts[i]] = [t.parts[i], t.parts[i + 1]]; save(); redraw(); }),
        iconBtn('⧉', 'Duplicate', false, () => { t.parts.splice(i + 1, 0, { ...p, id: uid() }); save(); redraw(); }),
        iconBtn('✕', 'Delete', false, () => {
          askConfirm({ need: !!(p.tab.replace(/[eBGDAE|\-\s]/g, '') || p.notes.trim()), title: 'Delete section?', message: `Delete "${p.name || 'this section'}"?` }, () => {
            const at = t.parts.indexOf(p);
            if (at >= 0) t.parts.splice(at, 1);
            save(); redraw();
          });
        })),
      ta,
      h('div', { class: 'part-tools' },
        h('button', {
          class: 'btn small ghost', type: 'button', title: 'Add another tab staff below',
          onclick: () => { p.tab = (p.tab.trimEnd() ? p.tab.trimEnd() + '\n\n' : '') + TAB_TEMPLATE; ta.value = p.tab; fitRows(ta); save(); ta.focus(); },
        }, '+ Staff'),
        tabPlayer(song, p, () => null)),
      h('textarea', { class: 'lyrics', rows: 2, placeholder: 'Notes: counting, where it comes in, video timestamp…', value: p.notes, oninput: (e) => { p.notes = e.target.value; save(); } }));
  }

  function trackHead(song, t, editable) {
    const tone = song.tones.find((x) => x.id === t.toneId);
    if (!editable) return h('div', { class: 'track-head' }, h('h2', { class: 'track-title' }, t.name || 'Part'), tone ? h('span', { class: 'chip tone-chip ' + tone.kind }, `tone: ${tone.name || 'Tone'}`) : null);
    return h('div', { class: 'track-head' },
      h('input', {
        class: 'track-name', list: 'track-roles', value: t.name, placeholder: 'Part name',
        oninput: (e) => { t.name = e.target.value; save(); const o = document.querySelector(`.track-select option[value="${t.id}"]`); if (o) o.textContent = trackLabel(t); },
      }),
      h('label', { class: 'strum-label' }, 'tone ',
        h('select', { class: 'track-tone-select mini-select', value: t.toneId || '', onchange: (e) => { t.toneId = e.target.value; save(); } }, toneOptions(song))),
      h('span', { class: 'spacer' }),
      t.kind === 'tab' ? h('button', { class: 'btn small ghost', type: 'button', title: 'Make a sheet music part from this tab', onclick: () => tabToNotation(song, t) }, '♪ Make sheet music') : null,
      h('button', { class: 'btn small danger', type: 'button', onclick: () => deleteTrack(song, t) }, 'Delete part'));
  }

  function renderTrackView(song, t, editable) {
    if (t.kind === 'notation') return renderNotationView(song, t, editable);
    const parts = h('div', { class: 'section-list' });
    const drawParts = () => parts.replaceChildren(...(t.parts.length
      ? t.parts.map((p, i) => partCard(song, t, p, i, editable, drawParts))
      : [h('p', { class: 'muted' }, 'No tab yet.')]));
    drawParts();
    return h('section', { class: 'block track-view' },
      trackHead(song, t, editable),
      editable
        ? h('textarea', { class: 'lyrics', rows: 2, placeholder: 'About this part: who plays it, tips, what to practice first…', value: t.notes, oninput: (e) => { t.notes = e.target.value; save(); } })
        : t.notes ? h('p', { class: 'sheet-notes' }, t.notes) : null,
      parts,
      editable
        ? h('div', { class: 'add-row' },
            h('select', {
              class: 'btn small add-section-select', 'aria-label': 'Add a section', value: '',
              onchange: (e) => { const n = e.target.value; e.target.value = ''; if (!n) return; t.parts.push({ id: uid(), name: n, tab: TAB_TEMPLATE, notes: '' }); save(); drawParts(); },
            }, h('option', { value: '' }, '+ Add section…'), ['Intro', 'Riff', 'Verse', 'Chorus', 'Bridge', 'Solo', 'Outro', 'Fill'].map((n) => h('option', { value: n }, n))))
        : null);
  }

  // ---------- sheet music (alphaTab) ----------
  // alphaTab draws standard notation and tab and plays it with a soundfont. It is big
  // (about 1 MB), so it loads the first time a sheet music part opens.
  const AT_BASE = () => new URL('vendor/alphatab/', location.href).href;
  let alphaTabLoading = null;
  let notation = null; // { api, el } for the score on screen

  function loadAlphaTab() {
    if (window.alphaTab) return Promise.resolve(window.alphaTab);
    if (!alphaTabLoading) {
      alphaTabLoading = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = AT_BASE() + 'alphaTab.min.js';
        s.onload = () => resolve(window.alphaTab);
        s.onerror = () => { alphaTabLoading = null; reject(new Error('Could not load the sheet music player.')); };
        document.head.append(s);
      });
    }
    return alphaTabLoading;
  }

  function destroyNotation() {
    if (!notation) return;
    try { notation.api.destroy(); } catch (e) { /* already gone */ }
    notation = null;
  }

  const b64encode = (buf) => {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const b64decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  /** Readable lines from an alphaTex error, like "Line 7: Unexpected token". */
  function texErrorText(e) {
    const inner = e && (e.inner || e.cause);
    const all = [];
    for (const k of ['lexerDiagnostics', 'parserDiagnostics', 'semanticDiagnostics']) {
      const bag = inner && inner[k];
      const items = bag ? (Array.isArray(bag) ? bag : bag.items || (bag[Symbol.iterator] ? [...bag] : [])) : [];
      for (const d of items) if (d && d.message) all.push(d);
    }
    // severity: 0 hint, 1 warning, 2 error. Show errors; hints only when nothing else is there.
    const errors = all.filter((d) => d.severity >= 2);
    const out = (errors.length ? errors : all).map((d) => (d.start && d.start.line ? `Line ${d.start.line}: ` : '') + d.message);
    if (!out.length) out.push((inner && inner.message) || (e && e.message) || String(e));
    return out.slice(0, 4).join('\n');
  }

  const TEX_HELP = [
    ['3.6', 'Fret 3 on string 6 (low E). String 1 is the high e.'],
    [':4  :8  :16', 'Note length for the notes after it: quarter, eighth, sixteenth.'],
    ['3.6.2', 'One note with its own length (here a half note).'],
    ['(0.6 2.5 2.4)', 'Notes played together, like a chord.'],
    ['r', 'A rest.'],
    ['|', 'Bar line.'],
    ['5.3{h} 7.3', 'Hammer-on (or pull-off) from the first note to the next.'],
    ['5.3{sl} 7.3', 'Slide.'],
    ['7.3{b (0 4)}', 'Bend up a whole step.'],
    ['5.3{v}  0.6{pm}', 'Vibrato, palm mute.'],
    ['x.6', 'Dead (muted) note.'],
    ['-.3', 'Tie: keep the last note on string 3 ringing.'],
    ['\\ts (3 4)', 'Change the time signature (at the start of a bar).'],
    ['\\track "Lead"', 'Start another part in the same score.'],
  ];

  function renderNotationView(song, t, editable) {
    destroyNotation();
    const paper = h('div', { class: 'notation-paper' }, h('p', { class: 'muted' }, 'Loading sheet music…'));
    const msg = h('pre', { class: 'notation-error', hidden: true });
    const showError = (text) => { msg.textContent = text || ''; msg.hidden = !text; };

    // player controls
    const playBtn = h('button', { class: 'btn small play-scale', type: 'button', disabled: true, title: 'Play / pause', onclick: () => { stopTuningPlay(); stopPattern(); if (notation) notation.api.playPause(); } }, '▶ Play');
    const stopBtn = h('button', { class: 'btn small', type: 'button', disabled: true, title: 'Back to the start', onclick: () => notation && notation.api.stop() }, '■');
    const status = h('span', { class: 'hint' }, 'Loading sound…');
    const setOpt = (patch) => { Object.assign(t, patch); save(); applyPlayer(); };
    const applyPlayer = () => {
      if (!notation) return;
      const api = notation.api;
      api.playbackSpeed = t.speed;
      api.isLooping = t.loop;
      api.metronomeVolume = t.metro ? 1 : 0;
      api.countInVolume = t.countIn ? 1 : 0;
      api.masterVolume = volumeLevel();
    };
    const speedSel = h('select', { class: 'btn small scale-select', 'aria-label': 'Speed', value: String(t.speed), onchange: (e) => setOpt({ speed: +e.target.value }) },
      [[0.25, '25% speed'], [0.5, '50% speed'], [0.75, '75% speed'], [0.9, '90% speed'], [1, '100% speed']].map(([v, l]) => h('option', { value: String(v) }, l)));
    const check = (key, label, title) => h('label', { class: 'check', title }, h('input', { type: 'checkbox', checked: t[key], onchange: (e) => setOpt({ [key]: e.target.checked }) }), ' ' + label);
    const viewSel = h('select', {
      class: 'btn small scale-select', 'aria-label': 'Show', value: t.view,
      onchange: (e) => {
        t.view = e.target.value; save();
        if (!notation) return;
        notation.api.settings.display.staveProfile = staveProfile();
        notation.api.updateSettings();
        notation.api.render();
      },
    }, [['score-tab', 'Notation + tab'], ['tab', 'Tab only'], ['score', 'Notation only']].map(([v, l]) => h('option', { value: v }, l)));
    const trackSel = h('select', {
      class: 'btn small scale-select', 'aria-label': 'Score part', hidden: true,
      onchange: (e) => {
        t.scoreTrack = +e.target.value; save();
        const score = notation && notation.api.score;
        if (score && score.tracks[t.scoreTrack]) notation.api.renderTracks([score.tracks[t.scoreTrack]]);
      },
    });
    const staveProfile = () => {
      const P = window.alphaTab.StaveProfile;
      return t.view === 'tab' ? P.Tab : t.view === 'score' ? P.Score : P.ScoreTab;
    };

    const load = () => {
      if (!notation) return;
      showError('');
      try {
        if (t.file) notation.api.load(b64decode(t.file), [t.scoreTrack]);
        else notation.api.tex(t.tex || texTemplate(song));
      } catch (e) { showError(texErrorText(e)); }
    };

    loadAlphaTab().then((alphaTab) => {
      if (!paper.isConnected) return;
      const el = h('div', { class: 'at-host' });
      paper.replaceChildren(el);
      const base = AT_BASE();
      const fileMode = location.protocol === 'file:';
      const api = new alphaTab.AlphaTabApi(el, {
        core: { fontDirectory: base + 'font/', scriptFile: base + 'alphaTab.min.js', useWorkers: !fileMode, enableLazyLoading: false },
        display: { staveProfile: staveProfile(), scale: 0.95 },
        player: {
          // Browsers block loading the soundfont from a file:// page, so sound needs start.command or the website.
          playerMode: fileMode ? alphaTab.PlayerMode.Disabled : alphaTab.PlayerMode.EnabledSynthesizer,
          soundFont: base + 'soundfont/sonivox.sf3',
          enableCursor: true,
          scrollElement: $('#main'),
        },
      });
      // The part already has its name above the score, so leave it off the staff.
      api.settings.notation.elements.set(alphaTab.NotationElement.TrackNames, false);
      api.updateSettings();
      notation = { api, el };
      if (fileMode) status.textContent = 'To hear sheet music, open the app with start.command or the website.';
      api.error.on((e) => showError(t.file ? 'Could not read this file. Try exporting it again as Guitar Pro (.gp, .gp5) or MusicXML.' : texErrorText(e)));
      api.scoreLoaded.on((score) => {
        showError('');
        if (score.tracks.length > 1) {
          trackSel.replaceChildren(...score.tracks.map((tr, i) => h('option', { value: String(i) }, tr.name || `Part ${i + 1}`)));
          trackSel.value = String(Math.min(t.scoreTrack, score.tracks.length - 1));
          trackSel.hidden = false;
        } else trackSel.hidden = true;
      });
      api.playerReady.on(() => { playBtn.disabled = false; stopBtn.disabled = false; status.textContent = ''; applyPlayer(); });
      api.soundFontLoad && api.soundFontLoad.on((e) => { if (e && e.total) status.textContent = `Loading sound… ${Math.round((e.loaded / e.total) * 100)}%`; });
      api.playerStateChanged.on((e) => {
        const playing = e.state === 1;
        playBtn.innerHTML = playing ? '❚❚ Pause' : '▶ Play';
        playBtn.classList.toggle('playing', playing);
      });
      load();
    }).catch((e) => { paper.replaceChildren(h('p', { class: 'muted' }, e.message)); });

    // editing: write alphaTex or import a file
    let editor = null;
    if (editable) {
      let timer = null;
      const ta = h('textarea', {
        class: 'tab-input tex-input', spellcheck: false, wrap: 'off', value: t.tex,
        oninput: (e) => { t.tex = e.target.value; fitRows(e.target); save(); clearTimeout(timer); timer = setTimeout(load, 600); },
      });
      fitRows(ta);
      const fileIn = h('input', {
        type: 'file', hidden: true, accept: '.gp,.gp3,.gp4,.gp5,.gpx,.xml,.musicxml,.mxl',
        onchange: (e) => {
          const f = e.target.files[0];
          e.target.value = '';
          if (!f) return;
          if (f.size > 1.5 * 1024 * 1024) { toast('That file is over 1.5 MB, too big to keep in the app.'); return; }
          f.arrayBuffer().then((buf) => {
            t.file = b64encode(buf);
            t.fileName = f.name;
            t.scoreTrack = 0;
            if (!t.name || /^Part \d+$/.test(t.name)) t.name = f.name.replace(/\.[^.]+$/, '');
            if (!save()) { t.file = ''; t.fileName = ''; save(); toast('Not enough room to save that file. Try a smaller one.'); return; }
            renderMain();
          });
        },
      });
      const importBtn = h('button', { class: 'btn small', type: 'button', title: 'Guitar Pro (.gp, .gp3–.gp5, .gpx) or MusicXML', onclick: () => fileIn.click() }, t.file ? 'Replace file…' : '⇪ Import Guitar Pro / MusicXML');
      editor = t.file
        ? h('div', { class: 'notation-source' },
            h('span', { class: 'chip' }, '♪ ' + (t.fileName || 'Imported file')),
            importBtn, fileIn,
            h('button', { class: 'btn small ghost', type: 'button', onclick: () => askConfirm({ title: 'Remove file?', message: 'Remove the imported file and go back to writing the music by hand?', ok: 'Remove' }, () => { t.file = ''; t.fileName = ''; t.scoreTrack = 0; save(); renderMain(); }) }, 'Remove file'))
        : h('div', { class: 'notation-source' },
            h('div', { class: 'notation-source-head' }, importBtn, fileIn,
              h('button', { class: 'btn small ghost', type: 'button', title: 'Start again from the song\'s tempo, tuning and time signature', onclick: () => askConfirm({ title: 'Start over?', message: 'Replace what you wrote with a fresh start?', ok: 'Start over' }, () => { t.tex = texTemplate(song); save(); renderMain(); }) }, 'Start over')),
            ta,
            h('details', { class: 'tex-help' }, h('summary', null, 'How to write it'),
              h('dl', null, TEX_HELP.map(([code, text]) => [h('dt', null, h('code', null, code)), h('dd', null, text)]))));
    }

    return h('section', { class: 'block track-view notation-view' },
      trackHead(song, t, editable),
      editable
        ? h('textarea', { class: 'lyrics', rows: 2, placeholder: 'About this part: who plays it, tips, what to practice first…', value: t.notes, oninput: (e) => { t.notes = e.target.value; save(); } })
        : t.notes ? h('p', { class: 'sheet-notes' }, t.notes) : null,
      h('div', { class: 'notation-bar' }, playBtn, stopBtn, speedSel,
        check('loop', 'loop', 'Start again at the end'),
        check('metro', 'click', 'Metronome'),
        check('countIn', 'count-in', 'One bar of clicks before it starts'),
        viewSel, trackSel, status),
      msg,
      paper,
      editor);
  }

  // ---------- settings ----------
  let installPrompt = null; // the browser's "install app" offer, when it makes one

  function renderSettings() {
    const page = h('article', { class: 'page hub settings' });
    const row = (label, ...controls) => h('div', { class: 'set-row' }, h('span', { class: 'set-label' }, label), h('div', { class: 'set-controls' }, controls));
    const seg = (value, options, onPick) => h('div', { class: 'seg kind-pick' }, options.map(([v, l]) =>
      h('button', { type: 'button', class: value === v ? 'active library' : '', onclick: () => onPick(v) }, l)));
    const set = (patch) => { Object.assign(prefs, patch); savePrefs(); renderMain(); };

    const vol = h('input', { type: 'range', min: 0, max: 100, value: Math.round(volumeLevel() * 100), class: 'vol-range', 'aria-label': 'Volume',
      oninput: (e) => {
        prefs.volume = +e.target.value / 100;
        volOut.textContent = e.target.value + '%';
        if (audio.master) audio.master.gain.value = prefs.volume;
      },
      onchange: () => { savePrefs(); playChordName(null, 'G'); } });
    const volOut = h('span', { class: 'set-value' }, Math.round(volumeLevel() * 100) + '%');

    const storageLine = h('span', { class: 'set-value' }, '…');
    const kb = Math.round(([STORE_KEY, PREFS_KEY, LIBRARY_KEY].reduce((n, k) => n + (localStorage.getItem(k) || '').length, 0)) / 1024);
    const mine = songs.filter((x) => songKind(x) === 'mine').length;
    storageLine.textContent = `${songs.length} songs (${mine} of your own) · ${kb} KB`;
    if (navigator.storage && navigator.storage.persisted) {
      navigator.storage.persisted().then((p) => { storageLine.textContent += p ? ' · protected from clean-up' : ''; });
    }
    const missingPresets = typeof STARTER_SONGS === 'undefined' ? [] : STARTER_SONGS.filter((r) => !songs.some((x) => x.id === r.id));

    appendAll(page,
      hubHead('Settings'),
      h('section', { class: 'block' }, boxLabel('Sound', 'blue'),
        row('Volume', vol, volOut)),
      h('section', { class: 'block' }, boxLabel('Songs', 'pink'),
        row('Open songs in', seg(openView(), [['sheet', 'Sheet'], ['edit', 'Edit']], (v) => set({ openView: v }))),
        row('Strum patterns click along', seg(prefs.metronome ? 'on' : 'off', [['on', 'On'], ['off', 'Off']], (v) => set({ metronome: v === 'on' })))),
      h('section', { class: 'block' }, boxLabel('Your data', 'green'),
        h('p', { class: 'hint' }, 'Songs save automatically in this browser. Back up now and then to keep a copy, or to move to another computer.'),
        row('Saved', storageLine),
        row('Backup',
          h('button', { class: 'btn', type: 'button', onclick: downloadBackup }, 'Download backup'),
          h('button', { class: 'btn', type: 'button', onclick: () => $('#restore-file').click() }, 'Restore from file')),
        row('Shared songs', h('button', { class: 'btn', type: 'button', onclick: openSharedDialog }, 'Open a shared song')),
        row('Song library',
          missingPresets.length
            ? h('button', { class: 'btn', type: 'button', onclick: () => {
                for (const r of missingPresets) songs.push(normalizeSong({ ...JSON.parse(JSON.stringify(r)), migrations: ['boards'] }));
                persist();
                renderAll();
                toast(`Added back ${missingPresets.length} library song${missingPresets.length > 1 ? 's' : ''}.`);
              } }, `Add back ${missingPresets.length} deleted preset song${missingPresets.length > 1 ? 's' : ''}`)
            : h('span', { class: 'set-value' }, `All ${STARTER_SONGS.length} preset songs are here`)),
        row('Start over',
          h('button', { class: 'btn danger', type: 'button', onclick: () => askConfirm({
            title: 'Delete everything?',
            message: 'This removes all your songs, chords, progressions and settings from this browser. Download a backup first if you might want them.',
            ok: 'Delete everything',
          }, () => {
            for (const k of [STORE_KEY, PREFS_KEY, LIBRARY_KEY]) localStorage.removeItem(k);
            location.reload();
          }) }, 'Delete all data'))),
      h('section', { class: 'block' }, boxLabel('App', 'orange'),
        row('Install',
          installPrompt
            ? h('button', { class: 'btn primary', type: 'button', onclick: async () => {
                installPrompt.prompt();
                await installPrompt.userChoice;
                installPrompt = null;
                renderMain();
              } }, `Install ${APP_NAME} as an app`)
            : h('span', { class: 'set-value' }, window.matchMedia('(display-mode: standalone)').matches
              ? 'Running as an installed app'
              : 'Chrome or Edge: the install icon in the address bar. Safari on Mac: File → Add to Dock. iPhone or iPad: Share → Add to Home Screen.')),
        row('Tour', h('button', { class: 'btn', type: 'button', onclick: () => showTour(0) }, 'Show the tour again')),
        row('About', h('span', { class: 'set-value' }, `${APP_NAME} ${APP_VERSION} · `, h('a', { href: REPO_URL, target: '_blank', rel: 'noopener' }, 'GitHub'), ' · free and open source (MIT)'))));
    return page;
  }

  // ---------- tour ----------
  const TOUR = [
    { title: `Welcome to ${APP_NAME}`, text: 'A notebook for guitar songs. Learn songs by other artists, write your own, and practice in between. Everything saves on its own.' },
    { title: 'Song library & My songs', text: 'The Song library starts with 15 songs to play. "+ Add song" puts a new song in the library, or in My songs if you wrote it.' },
    { title: 'Sheet and Edit', text: 'Songs open as a sheet to play from. Edit to change chords, strums and lyrics. Click any chord to hear it, or draw your own shape.' },
    { title: 'Write and play sections', text: 'Type chords with | between bars, or put them in the lyrics like [G]this. ▶ Play hears a section at the song tempo. Transpose sits on the sheet.' },
    { title: 'Lead parts and sheet music', text: 'The Guitar part menu on a song holds extra parts: lead, solo, riffs. Type tab and press ▶ Play, or add sheet music and import a Guitar Pro file.' },
    { title: 'Practice', text: 'Scales, Warm-ups (write your own too), Theory with the fretboard and circle of fifths, and Tunings with a built-in tuner.' },
    { title: 'Keep your songs safe', text: 'Your songs live in this browser. Settings has Back up and Restore, and a button to install the app.' },
  ];

  function showTour(step) {
    const i = Math.max(0, Math.min(TOUR.length - 1, step));
    const s = TOUR[i];
    const done = () => { prefs.tourDone = true; savePrefs(); modalOnDismiss = null; closeModal(); };
    const last = i === TOUR.length - 1;
    const nextBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => (last ? done() : showTour(i + 1)) }, last ? "Let's play" : 'Next');
    openModal(s.title,
      h('div', { class: 'modal-body tour' },
        h('p', { class: 'confirm-text' }, s.text),
        h('div', { class: 'tour-dots' }, TOUR.map((_, k) => h('span', { class: 'tour-dot' + (k === i ? ' on' : '') })))),
      [i ? h('button', { class: 'btn ghost', type: 'button', onclick: () => showTour(i - 1) }, 'Back') : h('button', { class: 'btn ghost', type: 'button', onclick: done }, 'Skip'),
        h('span', { class: 'spacer' }), nextBtn]);
    modalOnDismiss = () => { prefs.tourDone = true; savePrefs(); };
    setTimeout(() => nextBtn.focus(), 0);
  }

  // ---------- keyboard shortcuts ----------
  const SHORTCUTS = [
    ['/', 'Search your songs', () => openSearch()],
    ['n', 'Add a song', () => newSong()],
    ['e', 'Switch a song between Sheet and Edit', () => { if (tab === 'songs' && current()) { view = view === 'edit' ? 'sheet' : 'edit'; renderMain(); } }],
    ['m', 'Start or stop the metronome', () => (metro.timer ? stopMetro() : startMetro())],
    ['?', 'Show this list', () => showShortcuts()],
  ];

  function openSearch() {
    if (smallScreen.matches) showMenu(true);
    $('#search').focus();
    $('#search').select();
  }

  function showShortcuts() {
    openModal('Keyboard shortcuts',
      h('dl', { class: 'modal-body shortcuts' }, [...SHORTCUTS, ['Esc', 'Close a window or menu']].map(([key, what]) => [h('dt', null, h('kbd', null, key)), h('dd', null, what)])),
      [h('span', { class: 'spacer' }), h('button', { class: 'btn primary', type: 'button', onclick: closeModal }, 'Done')]);
  }

  function onShortcut(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.repeat || $('#modal-root').firstChild) return;
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    const hit = SHORTCUTS.find(([key]) => key === e.key.toLowerCase());
    if (!hit) return;
    e.preventDefault();
    hit[2]();
  }

  // ---------- boot ----------
  function init() {
    load();
    if (loadProblem) setTimeout(() => toast(loadProblem), 500);
    $('#section-names').append(...SECTION_NAMES.map((n) => h('option', { value: n })));
    $('#key-names').append(...KEY_NAMES.flatMap((k) => [h('option', { value: k }), h('option', { value: k + 'm' })]));
    $('#search').addEventListener('input', onFilter);
    $('#filter-artist').addEventListener('change', onFilter);
    $('#filter-genre').addEventListener('change', onFilter);
    $('#filter-guitar').addEventListener('change', onFilter);
    $('#filter-status').addEventListener('change', onFilter);
    document.body.append(h('datalist', { id: 'track-roles' }, TRACK_ROLES.map((v) => h('option', { value: v }))));
    for (const [id, values] of Object.entries(DATALISTS)) {
      document.body.append(h('datalist', { id }, values.map((v) => h('option', { value: v }))));
    }
    $('#new-song').addEventListener('click', () => newSong());
    $('#new-artist').addEventListener('click', () => addArtist());
    $('#settings-btn').addEventListener('click', () => { focusTuning = null; setTab('settings'); });
    const restoreInput = $('#restore-file');
    restoreInput.addEventListener('change', () => { if (restoreInput.files[0]) restoreBackup(restoreInput.files[0]); restoreInput.value = ''; });
    $('#brand').addEventListener('click', () => { focusTuning = null; setTab('home'); });
    document.querySelectorAll('#tabs button').forEach((b) =>
      b.addEventListener('click', () => {
        focusTuning = null;
        setTab(b.dataset.tab === 'songs' ? 'allsongs' : b.dataset.tab);
      }));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (openPop) closePopover();
      else if ($('#modal-root').firstChild) closeModal();
      else showMenu(false);
    });
    document.addEventListener('keydown', onShortcut);
    $('#menu-btn').addEventListener('click', () => showMenu(true));
    $('#menu-backdrop').addEventListener('click', () => showMenu(false));
    $('#top-search').addEventListener('click', openSearch);
    $('#top-add').addEventListener('click', () => newSong());
    $('#help-btn').addEventListener('click', showShortcuts);
    $('#filters-btn').addEventListener('click', () => {
      const box = $('#filters');
      box.hidden = !box.hidden;
      $('#filters-btn').setAttribute('aria-expanded', String(!box.hidden));
    });
    smallScreen.addEventListener('change', () => showMenu(false));
    window.addEventListener('popstate', followAddress);
    window.addEventListener('hashchange', () => { if (/^#song=/.test(location.hash)) receiveShared(); });
    document.addEventListener('mousedown', (e) => {
      if (openPop && !openPop.contains(e.target) && !openPop._owner.contains(e.target)) closePopover();
    });
    $('#main').addEventListener('scroll', closePopover, { passive: true });
    window.addEventListener('hashchange', receiveShared); // a shared link opened in this same tab
    window.addEventListener('resize', closePopover);
    // Another tab saved. A tab restored from the back/forward cache missed those events.
    window.addEventListener('storage', (e) => {
      if (e.key === STORE_KEY) pullSongs();
      if (e.key === LIBRARY_KEY) pullLibrary();
      if (e.key === PREFS_KEY && e.newValue) {
        // Without this, the next setting changed here would put the other tab's settings back.
        try { Object.assign(prefs, JSON.parse(e.newValue)); } catch (err) { /* ignore */ }
      }
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { pullSongs(); pullLibrary(); } });
    receiveTransfer();
    if (!Community.enabled) $('#tabs [data-tab="community"]').remove();
    readAddress(location.hash);
    renderTabs();
    renderAll();
    started = true;
    // Not over an open question, such as the one about moved songs: closing it would answer it.
    if (!prefs.tourDone) setTimeout(() => { if (!$('.modal')) showTour(0); }, 400);
    // Ask the browser not to clear saved songs when space runs low.
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    // Offline support and "install as app" (needs http/https, not file://).
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      installPrompt = e;
      if (tab === 'settings') renderMain();
    });
  }

  init();
  receiveShared();
  resumeCommunity();
})();
