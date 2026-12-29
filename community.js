/* Six String Notebook — talks to the Community database (Supabase): sign-in, players'
   versions of songs, votes and reports. Nothing is sent before the user opens the
   Community or asks for a song's versions. supabase/schema.sql decides who may do what. */
const Community = (function () {
  'use strict';

  const CONFIG = typeof COMMUNITY_CONFIG === 'undefined' ? {} : COMMUNITY_CONFIG;
  const SESSION_KEY = 'songtracker.community';
  const VERIFIER_KEY = 'songtracker.community.signin';
  const FIELDS = 'id,user_id,title,artist,own,tip,data,up,down,hidden,updated,profiles(name)';
  const SONG_FIELDS = ['genre', 'key', 'capo', 'bpm', 'timeSig', 'tuning', 'instrument', 'chords', 'patterns'];
  const enabled = !!(CONFIG.url && CONFIG.key) && location.protocol.startsWith('http');
  const base = String(CONFIG.url || '').replace(/\/+$/, '');

  // ---------- requests ----------
  async function request(path, { method = 'GET', body, prefer, token } = {}) {
    const headers = { apikey: CONFIG.key };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    let res, text;
    // A connection that hangs is given up on, so nobody looks at "Loading…" forever.
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 20000);
    try {
      res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: stop.signal });
      text = await res.text();
    } catch (e) {
      throw new Error("Can't reach the Community. Check your connection and try again.");
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { /* an error page, not data */ }
    if (!res.ok) {
      const err = new Error((data && data.code === 'P0001' && data.message) || 'The Community could not do that. Try again in a moment.');
      err.status = res.status;
      err.code = data && data.code;
      throw err;
    }
    return data;
  }

  // ---------- signing in ----------
  function session() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || null; } catch (e) { return null; }
  }
  function keepSession(d) {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ access: d.access_token, refresh: d.refresh_token, expires: Date.now() + d.expires_in * 1000, user: d.user.id }));
  }
  const userId = () => (session() || {}).user || null;

  /** A valid access token, renewed when it is about to run out. One tab renews at a time, since each renewal works once. */
  async function token() {
    const fresh = () => { const s = session(); return s && s.expires - Date.now() > 60000 ? s.access : null; };
    if (!session()) return null;
    if (fresh()) return fresh();
    const renew = async () => {
      if (!session() || fresh()) return fresh();
      try {
        keepSession(await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session().refresh } }));
      } catch (e) {
        if (!(e.status >= 400 && e.status < 500 && e.status !== 429)) throw e;
        localStorage.removeItem(SESSION_KEY); // signed out elsewhere, or away for too long
      }
      return fresh();
    };
    return navigator.locks ? navigator.locks.request(SESSION_KEY, renew) : renew();
  }

  async function signedIn() {
    const t = await token();
    if (!t) throw new Error('Sign in first.');
    return t;
  }

  const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  /** Leaves for the sign-in page. The way back runs finishSignIn. */
  async function signIn() {
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    localStorage.setItem(VERIFIER_KEY, verifier);
    const q = new URLSearchParams({ provider: CONFIG.provider, redirect_to: location.origin + location.pathname, code_challenge: challenge, code_challenge_method: 's256' });
    location.assign(`${base}/auth/v1/authorize?${q}`);
  }

  /** On the page the sign-in returns to: true once signed in, false when this is an ordinary visit. */
  async function finishSignIn() {
    const q = new URLSearchParams(location.search);
    const verifier = localStorage.getItem(VERIFIER_KEY);
    if (!enabled || !verifier || !(q.get('code') || q.get('error'))) return false;
    localStorage.removeItem(VERIFIER_KEY);
    history.replaceState(null, '', location.pathname);
    if (!q.get('code')) throw new Error('You were not signed in.');
    keepSession(await request('/auth/v1/token?grant_type=pkce', { method: 'POST', body: { auth_code: q.get('code'), code_verifier: verifier } }));
    return true;
  }

  async function signOut() {
    const t = await token().catch(() => null);
    localStorage.removeItem(SESSION_KEY);
    if (t) await request('/auth/v1/logout?scope=local', { method: 'POST', token: t }).catch(() => {});
  }

  async function deleteAccount() {
    await request('/rest/v1/rpc/delete_my_account', { method: 'POST', body: {}, token: await signedIn() });
    localStorage.removeItem(SESSION_KEY);
  }

  /** The signed-in player's name, or '' before they picked one. */
  async function myName() {
    const t = await token();
    if (!t) return '';
    const rows = await request(`/rest/v1/profiles?select=name&id=eq.${userId()}`, { token: t });
    return rows.length ? rows[0].name : '';
  }

  async function setName(name) {
    const t = await signedIn();
    try {
      if (await myName()) await request(`/rest/v1/profiles?id=eq.${userId()}`, { method: 'PATCH', body: { name }, prefer: 'return=minimal', token: t });
      else await request('/rest/v1/profiles', { method: 'POST', body: { name }, prefer: 'return=minimal', token: t });
    } catch (e) {
      if (e.code === '23505') throw new Error('Someone already uses that name. Pick another.');
      if (e.code === '23514') throw new Error('Use a name of 2 to 30 letters.');
      throw e;
    }
  }

  // ---------- versions ----------
  /** Adds the player's own vote to each version. */
  async function withVotes(list, t) {
    if (!t || !list.length) return list;
    const votes = await request(`/rest/v1/votes?select=version_id,value&version_id=in.(${list.map((v) => v.id).join(',')})`, { token: t });
    const mine = new Map(votes.map((v) => [v.version_id, v.value]));
    return list.map((v) => ({ ...v, vote: mine.get(v.id) || 0 }));
  }

  async function search(words, page = 0) {
    const t = await token();
    return withVotes(await request(`/rest/v1/rpc/search_versions?${new URLSearchParams({ words, page, select: FIELDS })}`, { token: t }), t);
  }

  async function versionsOf(title, artist) {
    const t = await token();
    return withVotes(await request(`/rest/v1/rpc/song_versions?${new URLSearchParams({ song_title: title, song_artist: artist, select: FIELDS })}`, { token: t }), t);
  }

  async function mine() {
    const t = await signedIn();
    return withVotes(await request(`/rest/v1/versions?${new URLSearchParams({ user_id: 'eq.' + userId(), order: 'updated.desc', select: FIELDS })}`, { token: t }), t);
  }

  /** What gets published: chords, strumming and song facts. No lyrics, tabs, files, notes or links. */
  function chordsOnly(song, isChord) {
    const from = SongShare.pack(song, { isChord, lyrics: false, notes: false }).song;
    const data = {};
    for (const k of SONG_FIELDS) if (from[k] !== undefined) data[k] = from[k];
    data.sections = (from.sections || []).map((s) => {
      const out = {};
      for (const k of ['id', 'name', 'progression', 'patternId', 'repeat']) if (s[k] !== undefined) out[k] = s[k];
      return out;
    });
    return data;
  }

  async function publish({ title, artist, own, tip, data }) {
    try {
      await request('/rest/v1/versions?on_conflict=user_id,song_key', {
        method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', token: await signedIn(),
        body: { title: title.trim(), artist: artist.trim(), own, tip: tip.trim(), data },
      });
    } catch (e) {
      if (e.code === '23514') throw new Error('This song is too long, or a part of it can\'t be published.');
      if (e.code === '42501') throw new Error("Your account can't publish.");
      throw e;
    }
  }

  async function remove(id) {
    await request(`/rest/v1/versions?id=eq.${id}`, { method: 'DELETE', prefer: 'return=minimal', token: await signedIn() });
  }

  /** value: 1, -1, or 0 to take the vote back. */
  async function vote(id, value) {
    const t = await signedIn();
    if (value) await request('/rest/v1/votes?on_conflict=version_id,user_id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { version_id: id, value }, token: t });
    else await request(`/rest/v1/votes?version_id=eq.${id}&user_id=eq.${userId()}`, { method: 'DELETE', prefer: 'return=minimal', token: t });
  }

  async function report(id, reason, details) {
    try {
      await request('/rest/v1/reports', { method: 'POST', prefer: 'return=minimal', body: { version_id: id, reason, details }, token: await signedIn() });
    } catch (e) {
      if (e.code !== '23505') throw e; // already reported by this player
    }
  }

  return { enabled, contact: CONFIG.contact, userId, signIn, finishSignIn, signOut, deleteAccount, myName, setName, search, versionsOf, mine, chordsOnly, publish, remove, vote, report };
})();
