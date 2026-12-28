/* Six String Notebook — packs one song into a link or a file, and reads it back.
   The song sits after the # in the link, a part browsers never send to a server. */
const SongShare = (function () {
  'use strict';

  const APP = 'six-string-notebook';
  const MAX_BYTES = 6 * 1024 * 1024; // more than any real song, so a bad link can't fill the memory
  const ID_KEYS = ['id', 'patternId', 'toneId', 'syncLinkId'];
  // Blank means something for these (see normalizeSong in app.js), so blanks are sent too.
  const KEEP_BLANK = ['bpm', 'capo', 'timeSig', 'tuning', 'instrument'];

  /** A deep copy where every id is swapped for a new one, still pointing at the same things. */
  function withNewIds(value, makeId) {
    const ids = new Map();
    return JSON.parse(JSON.stringify(value, (k, v) => {
      if (!ID_KEYS.includes(k) || !v) return v;
      const old = String(v);
      if (!ids.has(old)) ids.set(old, makeId(ids.size + 1));
      return ids.get(old);
    }));
  }

  /** Lyrics with [G] marks turned into plain chords, one line of bars per line of words. */
  function lyricsToChords(lyrics, isChord) {
    return lyrics.split('\n')
      .map((line) => [...line.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].trim()).filter(isChord).join(' | '))
      .filter(Boolean).join('\n');
  }

  /**
   * What gets shared: the music, without anything about the person's own practice.
   * opts: { by, notes, lyrics, isChord }
   */
  function pack(song, opts) {
    const s = JSON.parse(JSON.stringify(song));
    for (const k of ['id', 'updated', 'migrations', 'status']) delete s[k];
    if (!opts.notes) delete s.notes;
    for (const l of s.links || []) for (const k of ['a', 'b', 'rate']) delete l[k];
    for (const t of s.tracks || []) for (const k of ['speed', 'loop', 'metro', 'countIn']) delete t[k];
    if (!opts.lyrics) {
      for (const x of s.sections || []) {
        if (!(x.progression || '').trim() && x.lyrics) x.progression = lyricsToChords(x.lyrics, opts.isChord);
        delete x.lyrics;
      }
    }
    const small = JSON.parse(JSON.stringify(withNewIds(s, String), (k, v) => {
      if (KEEP_BLANK.includes(k)) return v;
      if (v === '' || v === null || v === false && k !== 'on') return undefined;
      if (Array.isArray(v) && !v.length && k !== 'knobs' && k !== 'roots') return undefined;
      return v;
    }));
    const out = { app: APP, type: 'song', version: 1, song: small };
    if (opts.by) out.by = opts.by;
    return out;
  }

  const isShared = (d) => !!d && d.app === APP && d.type === 'song' && !!d.song && typeof d.song === 'object' && !Array.isArray(d.song);

  async function pipe(bytes, stream, limit) {
    const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) { reader.cancel().catch(() => {}); throw new Error('too big'); }
      chunks.push(value);
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }

  /** The part of a link after "#song=". */
  async function encode(shared) {
    const bytes = await pipe(new TextEncoder().encode(JSON.stringify(shared)), new CompressionStream('deflate-raw'), Infinity);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /** Reads what encode made. Throws when the link is cut off or is not a song. */
  async function decode(text) {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = await pipe(Uint8Array.from(bin, (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw'), MAX_BYTES);
    const d = JSON.parse(new TextDecoder().decode(bytes));
    if (!isShared(d)) throw new Error('not a song');
    return d;
  }

  /** The song part of a shared link, or '' when the text has none. */
  function codeIn(text) {
    const m = /#song=([A-Za-z0-9_-]+)/.exec(text || '');
    return m ? m[1] : '';
  }

  return { pack, encode, decode, codeIn, isShared, withNewIds, MAX_BYTES };
})();
