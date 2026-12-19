// src/spotify.js — connexion à Spotify (PKCE, sans secret) et appels à son API.
// Utilisé par la régie (Regie.jsx). L'ancienne interface (App.jsx) garde ses propres copies.

import { trackKey } from '../lib/suggestCore.js';

const CLIENT_ID    = import.meta.env.VITE_SPOTIFY_CLIENT_ID;
const REDIRECT_URI = `${window.location.protocol}//${window.location.host}/callback`;
const SCOPES = [
  'user-read-currently-playing',
  'user-read-playback-state',
  'user-modify-playback-state',
  'playlist-read-private',
  'playlist-read-collaborative',
].join(' ');

// ── Connexion ───────────────────────────────────────────────────────────────

async function codeVerifier() {
  const arr = new Uint32Array(56);
  crypto.getRandomValues(arr);
  return Array.from(arr, d => d.toString(36)).join('').slice(0, 128);
}
async function codeChallenge(v) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  return btoa(String.fromCharCode(...new Uint8Array(d)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

export async function redirectToSpotify() {
  const v = await codeVerifier();
  localStorage.setItem('pkce_verifier', v);
  window.location = `https://accounts.spotify.com/authorize?${new URLSearchParams({
    client_id: CLIENT_ID, response_type: 'code',
    redirect_uri: REDIRECT_URI, scope: SCOPES,
    code_challenge_method: 'S256', code_challenge: await codeChallenge(v),
  })}`;
}

function storeTokens(d) {
  localStorage.setItem('spotify_token', d.access_token);
  localStorage.setItem('spotify_expires', Date.now() + d.expires_in * 1000);
  if (d.refresh_token) localStorage.setItem('spotify_refresh', d.refresh_token);
}

export function clearTokens() {
  for (const k of ['spotify_token', 'spotify_refresh', 'spotify_expires', 'pkce_verifier']) {
    localStorage.removeItem(k);
  }
}

/** Échange le code renvoyé par Spotify contre un jeton. Renvoie { ok, error }. */
export async function exchangeCode(code) {
  try {
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CLIENT_ID, grant_type: 'authorization_code',
        code, redirect_uri: REDIRECT_URI, code_verifier: localStorage.getItem('pkce_verifier') ?? '',
      }),
    });
    const d = await r.json();
    if (!d.access_token) return { ok: false, error: d.error_description ?? d.error ?? `HTTP ${r.status}` };
    storeTokens(d);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function refresh() {
  const rf = localStorage.getItem('spotify_refresh');
  if (!rf) return null;
  try {
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, grant_type: 'refresh_token', refresh_token: rf }),
    });
    const d = await r.json();
    if (d.access_token) { storeTokens(d); return d.access_token; }
    // Autorisation expirée (six mois) ou révoquée : il faut se reconnecter.
    if (d.error === 'invalid_grant') clearTokens();
    return null;
  } catch {
    return localStorage.getItem('spotify_token');   // coupure réseau : on garde le jeton courant
  }
}

/** Jeton valide, rafraîchi si besoin. null = il faut se reconnecter. */
export async function getToken() {
  const exp = parseInt(localStorage.getItem('spotify_expires') || '0', 10);
  if (Date.now() > exp - 60000) return refresh();
  return localStorage.getItem('spotify_token');
}

export function hasSession() {
  return !!localStorage.getItem('spotify_refresh');
}

// ── Morceaux ────────────────────────────────────────────────────────────────

/** Forme commune d'un morceau, à partir d'un objet « track » de Spotify. */
export function toTrack(item) {
  const artist = item.artists?.map(a => a.name).join(', ') ?? '';
  const images = item.album?.images ?? [];
  return {
    id: item.id,
    key: trackKey(item.name, artist),
    title: item.name,
    artist,
    uri: item.uri,
    image: (images[1] ?? images[0])?.url ?? null,
    durationMs: item.duration_ms ?? null,
  };
}

// Spotify répond en JSON, sauf pour certains refus (compte non autorisé) qui arrivent en texte brut.
async function errorMessage(r) {
  let text = '';
  try { text = await r.text(); } catch { return `HTTP ${r.status}`; }
  try { return JSON.parse(text)?.error?.message ?? `HTTP ${r.status}`; } catch { return text.trim().slice(0, 200) || `HTTP ${r.status}`; }
}

// ── Lecture ─────────────────────────────────────────────────────────────────

/** Morceau en cours. Renvoie { ok, track } ; track vaut null si rien ne joue. */
export async function getPlayback(token) {
  try {
    const r = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (r.status === 204) return { ok: true, track: null };
    if (!r.ok) return { ok: false, status: r.status, error: await errorMessage(r) };
    const d = await r.json();
    if (!d?.item || d.item.type !== 'track') return { ok: true, track: null };
    return {
      ok: true,
      track: { ...toTrack(d.item), progressMs: d.progress_ms ?? 0, isPlaying: !!d.is_playing, fetchedAt: Date.now() },
    };
  } catch (e) {
    return { ok: false, status: 0, error: e.message };
  }
}

async function command(token, method, path) {
  try {
    const r = await fetch(`https://api.spotify.com/v1/me/player/${path}`, {
      method, headers: { Authorization: `Bearer ${token}` },
    });
    if (r.ok) return { ok: true, status: r.status };
    return { ok: false, status: r.status, error: await errorMessage(r) };
  } catch (e) {
    return { ok: false, status: 0, error: e.message };
  }
}

/** Ajoute un morceau à la fin de la file de Spotify (on ne peut ni l'en retirer ni la réordonner). */
export const addToQueue = (token, uri) => command(token, 'POST', `queue?uri=${encodeURIComponent(uri)}`);

/** Passe au morceau suivant de la file de Spotify. */
export const skipNext = token => command(token, 'POST', 'next');

// ── Recherche ───────────────────────────────────────────────────────────────

async function searchRaw(token, q, limit) {
  const r = await fetch(
    `https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track&limit=${limit}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json())?.tracks?.items ?? [];
}

/** Recherche libre, pour le champ de recherche de la régie. Renvoie { ok, tracks, error }. */
export async function searchTracks(token, q, limit = 6) {
  try {
    return { ok: true, tracks: (await searchRaw(token, q, limit)).map(toTrack) };
  } catch (e) {
    return { ok: false, tracks: [], error: e.message };
  }
}

const simple = s => (s || '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const lookupCache = new Map();   // clé du cerveau → { track, failed }

/**
 * Retrouve sur Spotify un titre proposé par le cerveau. Renvoie { track, failed }.
 *   track  : le morceau, ou null s'il est introuvable (titre inventé, absent du catalogue)
 *   failed : true si la recherche elle-même a échoué (réseau, quota) — à ne pas confondre avec « introuvable »
 */
export async function lookupTrack(token, title, artist) {
  const cacheKey = trackKey(title, artist);
  if (lookupCache.has(cacheKey)) return lookupCache.get(cacheKey);

  const wanted = simple(artist.split(/,|&|\sfeat/i)[0]);
  const sameArtist = item => item.artists.some(a => {
    const n = simple(a.name);
    return n && wanted && (n === wanted || n.includes(wanted) || wanted.includes(n));
  });

  let failed = false;
  let match = null;
  for (const [q, limit] of [[`track:${title} artist:${artist}`, 5], [`${title} ${artist}`, 8]]) {
    try {
      match = (await searchRaw(token, q, limit)).find(sameArtist) ?? null;
    } catch {
      failed = true;
    }
    if (match) break;
  }

  const result = { track: match ? toTrack(match) : null, failed: !match && failed };
  if (!result.failed) lookupCache.set(cacheKey, result);   // un échec réseau ne se met pas en cache
  return result;
}

// ── Playlists (pour le carnet de la soirée) ─────────────────────────────────

async function getJson(token, url) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(await errorMessage(r));
  return r.json();
}

/** Toutes les playlists du compte : [{ id, name, total, owner }]. Lève une erreur si Spotify refuse. */
export async function listMyPlaylists(token) {
  const out = [];
  let url = 'https://api.spotify.com/v1/me/playlists?limit=50';
  for (let page = 0; url && page < 20; page += 1) {
    const d = await getJson(token, url);
    for (const p of d.items ?? []) {
      if (!p?.id) continue;
      out.push({
        id: p.id,
        name: p.name ?? '(sans nom)',
        total: p.items?.total ?? p.tracks?.total ?? null,   // « tracks » est l'ancien nom du champ
        owner: p.owner?.display_name ?? p.owner?.id ?? '',
      });
    }
    url = d.next;
  }
  return out;
}

/** Tous les morceaux d'une playlist, dans l'ordre. Ignore les fichiers locaux et les podcasts. */
export async function getPlaylistTracks(token, playlistId) {
  const out = [];
  const seen = new Set();
  let url = `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/items?limit=100`;
  for (let page = 0; url && page < 30; page += 1) {
    const d = await getJson(token, url);
    for (const entry of d.items ?? []) {
      const t = entry?.item ?? entry?.track;                // « track » est l'ancien nom du champ
      if (!t || entry.is_local || t.type !== 'track' || !t.id || !t.uri) continue;
      const track = toTrack(t);
      if (seen.has(track.key)) continue;
      seen.add(track.key);
      out.push(track);
    }
    url = d.next;
  }
  return out;
}
