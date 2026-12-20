// src/carte.js — côté navigateur : garder la carte musicale sur l'appareil et la compléter peu à peu.
//
// Deux files tournent en parallèle, parce qu'elles sollicitent des services différents :
//   · le serveur de Disquaire (/api/carte) pour Deezer et GetSongBPM, par petits lots ;
//   · MusicBrainz, appelé directement depuis ce navigateur, un appel à la fois. MusicBrainz limite le
//     débit par adresse : depuis notre serveur, qui partage la sienne, la plupart des appels sont refusés.
//     Si l'appel direct échoue à répétition, on repasse par le serveur, plus lentement.

import { reviveCarte, plan, setArtist, setTrack, firstArtistName } from '../lib/carteCore.js';
import { mbArtistUrl, mbRecordingUrl, parseMbArtist, parseMbFirstYear } from '../lib/artistFacts.js';

const KEY = 'dq_carte_v1';
const MB_INTERVAL_MS = Number(localStorage.getItem('dq_mb_interval_ms')) || 1300;
const sleep = (ms, signal) => new Promise((resolve) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

export function loadCarte() {
  try { return reviveCarte(JSON.parse(localStorage.getItem(KEY))); } catch { return reviveCarte(null); }
}
export function saveCarte(carte) {
  try { localStorage.setItem(KEY, JSON.stringify(carte)); return true; } catch { return false; }
}
export function clearCarte() {
  try { localStorage.removeItem(KEY); } catch { /* rien à effacer */ }
}

/** Nom d'un pays en français à partir de son code (« DZ » → « Algérie »). */
let regions = null;
export function regionName(code) {
  try {
    regions ??= new Intl.DisplayNames(['fr'], { type: 'region' });
    return regions.of(code) ?? code;
  } catch { return code; }
}

async function mbDirect(url, signal) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const r = await fetch(url, { signal });
    if (r.ok) return r.json();
    if (r.status !== 503 && r.status !== 429) throw new Error(`HTTP ${r.status}`);
    await sleep(3000, signal);                             // MusicBrainz demande de ralentir
  }
  throw new Error('débit');
}

/**
 * Complète la carte pour ces titres. S'arrête quand tout est su, ou quand signal est annulé.
 * @param getCarte  () => carte courante       @param apply  (fonction carte → carte) => void
 * @param getToken  () => Promise<jeton Spotify>
 * @param onState   ({ mb: 'direct' | 'serveur' | 'arrêt', erreurs }) => void
 */
export async function completeCarte({ tracks, getCarte, apply, getToken, signal, onState = () => {} }) {
  const state = { mb: 'direct', erreurs: 0 };
  const failed = new Set();                                  // ne pas redemander en boucle ce qui vient d'échouer
  const post = async (body) => {
    const token = await getToken();
    if (!token) throw new Error('spotify_token_required');
    const r = await fetch('/api/carte', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };

  // ── File 1 : le serveur (voisins des artistes, puis tempo et popularité des titres) ──
  const serverLoop = async () => {
    let misses = 0;
    while (!signal.aborted && misses < 4) {
      const todo = plan(getCarte(), tracks);
      const artists = todo.dzArtists.filter(a => !failed.has(`dz:${a.key}`)).slice(0, 8);
      const facts = artists.length ? [] : todo.facts.filter(t => !failed.has(`f:${t.key}`)).slice(0, 6);
      if (!artists.length && !facts.length) return;
      try {
        const res = await post({ artists: artists.map(a => a.name), tracks: facts.map(t => ({ title: t.title, artist: t.artist })) });
        apply((carte) => {
          let next = carte;
          for (const a of artists) {
            const v = res.artists?.[a.name];
            if (v === 'panne' || v === undefined) failed.add(`dz:${a.key}`);
            else next = setArtist(next, a.key, a.name, { dz: v });
          }
          facts.forEach((t, i) => {
            const v = res.tracks?.[i]?.facts;
            if (!v || v === 'panne') failed.add(`f:${t.key}`);
            else next = setTrack(next, t.key, { facts: v });
          });
          return next;
        });
        misses = 0;
      } catch {
        if (signal.aborted) return;
        misses += 1; state.erreurs += 1; onState({ ...state });
        await sleep(4000 * misses, signal);
      }
      await sleep(250, signal);
    }
  };

  // ── File 2 : MusicBrainz (style et pays des artistes, puis année de parution des titres) ──
  const mbLoop = async () => {
    let directFails = 0;
    while (!signal.aborted) {
      const todo = plan(getCarte(), tracks);
      const artist = todo.mbArtists.find(a => !failed.has(`mb:${a.key}`));
      const track = artist ? null : todo.years.find(t => !failed.has(`y:${t.key}`));
      if (!artist && !track) return;
      try {
        if (state.mb === 'direct') {
          if (artist) {
            const d = await mbDirect(mbArtistUrl(artist.name), signal);
            const a = parseMbArtist(d, artist.name);
            apply(c => setArtist(c, artist.key, artist.name, { mb: a && { type: a.type, country: a.country, area: a.area, begin: a.begin, tags: a.tags } }));
          } else {
            const d = await mbDirect(mbRecordingUrl(track.title, firstArtistName(track.artist)), signal);
            apply(c => setTrack(c, track.key, { year: parseMbFirstYear(d) }));
          }
          directFails = 0;
        } else if (artist) {
          const batch = todo.mbArtists.filter(a => !failed.has(`mb:${a.key}`)).slice(0, 3);
          const res = await post({ mbArtists: batch.map(a => a.name) });
          apply((carte) => {
            let next = carte;
            for (const a of batch) {
              const v = res.mbArtists?.[a.name];
              if (v === 'panne' || v === undefined) failed.add(`mb:${a.key}`);
              else next = setArtist(next, a.key, a.name, { mb: v });
            }
            return next;
          });
        } else {
          return;                                           // en secours, on renonce aux années : trop d'appels pour le serveur
        }
      } catch {
        if (signal.aborted) return;
        state.erreurs += 1;
        if (state.mb === 'direct') {
          directFails += 1;
          if (directFails >= 3) {                           // l'appel direct ne passe pas : on repart par le serveur
            state.mb = 'serveur'; directFails = 0;
            for (const k of [...failed]) if (k.startsWith('mb:')) failed.delete(k);
          }
          else failed.add(artist ? `mb:${artist.key}` : `y:${track.key}`);
        } else {
          state.mb = 'arrêt'; onState({ ...state });
          return;
        }
        onState({ ...state });
      }
      await sleep(MB_INTERVAL_MS, signal);
    }
  };

  onState({ ...state });
  await Promise.all([serverLoop(), mbLoop()]);
}
