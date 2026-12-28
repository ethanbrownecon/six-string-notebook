/* Six String Notebook — looks up an artist's albums and songs for "Add artist",
 * and songs by title for "Add song".
 * Song lists come from MusicBrainz (https://musicbrainz.org), a free, open music
 * database whose core data is public domain (CC0). It asks for at most one request
 * per second, so requests wait in line here. Only the search text and MusicBrainz ids are sent.
 * Song search uses ListenBrainz (https://listenbrainz.org), from the same people: it answers
 * quickly and puts well-known recordings first more often. It matches whole words only. */
const ArtistLookup = (function () {
  'use strict';

  const API = 'https://musicbrainz.org/ws/2/';
  const SONG_API = 'https://labs.api.listenbrainz.org/recording-search/json?query=';
  const GAP = 1100; // ms between requests
  const RETRIES = 12; // it often answers "busy" several times in a row before it works
  const cache = new Map();
  let line = Promise.resolve();
  let last = 0;

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function request(path, signal) {
    for (let attempt = 0; ; attempt++) {
      if (signal) signal.throwIfAborted();
      await wait(Math.max(0, last + GAP + Math.min(attempt * 300, 1500) - Date.now()));
      if (signal) signal.throwIfAborted();
      last = Date.now();
      const res = await fetch(API + path, { signal, headers: { Accept: 'application/json' } });
      if (res.ok) return res.json();
      const busy = [429, 503].includes(res.status);
      if (!busy || attempt >= RETRIES) throw new Error(busy ? 'MusicBrainz is busy' : `MusicBrainz answered ${res.status}`);
    }
  }

  /** One request at a time. Answers are kept until the page closes. */
  function get(path, signal) {
    if (cache.has(path)) return Promise.resolve(cache.get(path));
    const job = line.then(async () => {
      if (!cache.has(path)) cache.set(path, await request(path, signal));
      return cache.get(path);
    });
    line = job.catch(() => {});
    return job;
  }

  /** Artists matching a name: [{ id, name, detail }] */
  async function search(name, signal) {
    const d = await get(`artist?query=${encodeURIComponent(name.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1'))}&limit=8&fmt=json`, signal);
    return (d.artists || []).map((a) => ({
      id: a.id,
      name: a.name,
      detail: [a.disambiguation, a.area && a.area.name, a['life-span'] && a['life-span'].begin && `since ${a['life-span'].begin.slice(0, 4)}`].filter(Boolean).join(' · '),
    }));
  }

  /** Everything an artist released: [{ id, title, year, group }], oldest first. group: album, ep or other. */
  async function albums(artistId, signal) {
    const found = [];
    for (let offset = 0; ;) {
      const d = await get(`release-group?artist=${artistId}&type=album|ep|single&release-group-status=website-default&limit=100&offset=${offset}&fmt=json`, signal);
      const list = d['release-groups'] || [];
      found.push(...list);
      offset += list.length;
      if (!list.length || offset >= d['release-group-count']) break;
    }
    return found
      .map((g) => {
        // Live, compilation, remix… A soundtrack can be a regular album: Purple Rain, A Hard Day's Night.
        const extra = (g['secondary-types'] || []).some((x) => x !== 'Soundtrack');
        return {
          id: g.id,
          title: g.title,
          year: (g['first-release-date'] || '').slice(0, 4),
          group: extra ? 'other' : g['primary-type'] === 'Album' ? 'album' : 'ep',
        };
      })
      .sort((a, b) => (a.year || '9999').localeCompare(b.year || '9999') || a.title.localeCompare(b.title));
  }

  /**
   * Song titles on an album, in order, from its first official release (later ones add bonus tracks).
   * Releases with the album's own title come first: other titles can be a different track list for another country.
   */
  async function songs(album, signal) {
    const d = await get(`release?release-group=${album.id}&status=official&limit=100&fmt=json`, signal);
    const releases = d.releases || [];
    if (!releases.length) return [];
    const renamed = (r) => (plain(r.title) === plain(album.title) ? 0 : 1);
    const first = [...releases].sort((a, b) => renamed(a) - renamed(b) || (a.date || '9999').localeCompare(b.date || '9999'))[0];
    const full = await get(`release/${first.id}?inc=recordings&fmt=json`, signal);
    const titles = (full.media || [])
      .flatMap((m) => m.tracks || [])
      .filter((t) => !(t.recording && t.recording.video) && !/^\[.*\]$/.test(t.title)) // [silence], [untitled]
      .map((t) => t.title);
    const seen = new Set();
    return titles.filter((t) => { const k = songKey(t); if (seen.has(k)) return false; seen.add(k); return true; });
  }

  /** Songs matching what is being typed: [{ title, artist, album }], best first. */
  async function findSongs(title, artist, signal) {
    const query = `${title} ${artist}`.trim().replace(/\s+/g, ' ').toLowerCase();
    const path = SONG_API + encodeURIComponent(query);
    if (!cache.has(path)) {
      const res = await fetch(path, { signal });
      if (!res.ok) throw new Error(`ListenBrainz answered ${res.status}`);
      cache.set(path, await res.json());
    }
    return cache.get(path).map((r) => ({ title: r.recording_name || '', artist: r.artist_credit_name || '', album: r.release_name || '' })).filter((r) => r.title && r.artist);
  }

  const plain = (text) => {
    const s = String(text).toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/&/g, ' and ');
    return s.replace(/[^\p{L}\p{N}]/gu, '') || s.trim();
  };

  const VERSION = /\b(remaster(ed)?|live|demo|mix|remix|mono|stereo|version|edit|acoustic|unplugged|instrumental|vocal|take \d+|bonus track)\b/i;

  /** Same key for the same song: "Lithium", "Lithium (live)" and "Lithium - 2011 Remaster" match. */
  function songKey(title) {
    const short = String(title)
      .replace(/\s*[([]([^)\]]*)[)\]]/g, (all, inner) => (VERSION.test(inner) ? '' : all))
      .replace(/\s+[-–—]\s+(.*)$/, (all, tail) => (VERSION.test(tail) ? '' : all));
    return plain(short.trim() || title);
  }

  const artistKey = (name) => plain(String(name).trim().replace(/^the\s+/i, ''));

  return { search, albums, songs, findSongs, songKey, artistKey };
})();
