// lib/carteBatch.js — un lot de fiches, côté serveur : voisins (Deezer), tempo et popularité des titres
// (GetSongBPM, Deezer), et, en secours seulement, style et pays (MusicBrainz).

import { findArtist, relatedArtists, trackFacts } from './deezerMap.js';
import { lookupBpm } from './bpmLookup.js';
import { mbArtist, pause } from './artistFacts.js';

export const LIMITS = { artists: 8, tracks: 6, mbArtists: 3 };
const text = (s, n) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** Nettoie la demande : des noms courts, en petit nombre. */
export function clampBatch(body) {
  const b = body && typeof body === 'object' ? body : {};
  const names = arr => (Array.isArray(arr) ? arr : []).map(s => text(s, 80)).filter(Boolean);
  return {
    artists: names(b.artists).slice(0, LIMITS.artists),
    mbArtists: names(b.mbArtists).slice(0, LIMITS.mbArtists),
    tracks: (Array.isArray(b.tracks) ? b.tracks : [])
      .map(t => ({ title: text(t?.title, 120), artist: text(t?.artist, 80) })).filter(t => t.title && t.artist).slice(0, LIMITS.tracks),
  };
}

/**
 * Réponses : pour chaque entrée, la fiche, null (inconnu de la source) ou 'panne' (à redemander plus tard).
 */
export async function runBatch(batch, env = process.env) {
  const out = { artists: {}, tracks: [], mbArtists: {} };

  await Promise.all(batch.artists.map(async (name) => {
    const a = await findArtist(name);
    if (!a) { out.artists[name] = a === undefined ? 'panne' : null; return; }
    const voisins = await relatedArtists(a.id, 10);
    out.artists[name] = voisins === undefined ? 'panne' : { id: a.id, fans: a.fans, voisins: voisins.map(v => v.name) };
  }));

  out.tracks = await Promise.all(batch.tracks.map(async ({ title, artist }) => {
    const first = artist.split(',')[0].trim();
    const [tempo, dz] = await Promise.all([lookupBpm(title, artist, env.GETSONGBPM_KEY), trackFacts(title, first)]);
    if (dz === undefined && !tempo) return { title, artist, facts: 'panne' };
    return { title, artist, facts: { bpm: tempo?.bpm ?? null, key: tempo?.key ?? null, meter: tempo?.meter ?? null, rank: dz?.rank ?? null, gain: dz?.gain ?? null, edition: dz?.year ?? null } };
  }));

  for (const [i, name] of batch.mbArtists.entries()) {         // MusicBrainz : un appel à la fois, espacé
    if (i) await pause(1500);
    let a = await mbArtist(name);
    if (a === undefined) { await pause(2500); a = await mbArtist(name); }
    out.mbArtists[name] = a === undefined ? 'panne' : a && { type: a.type, country: a.country, area: a.area, begin: a.begin, tags: a.tags };
  }
  return out;
}
