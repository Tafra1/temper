// lib/carteCore.js — la carte musicale : ce qu'on sait de chaque artiste et de chaque titre du carnet.
// Logique pure, sans réseau. Les données viennent de bases ouvertes (Deezer, MusicBrainz, GetSongBPM),
// jamais d'un modèle d'IA.
//
//   artists[clé] = { name, dz, mb }
//       dz : { id, fans, voisins: [noms] }                      (Deezer)      null = inconnu de Deezer
//       mb : { type, country, area, begin, tags: [étiquettes] } (MusicBrainz) null = inconnu de MusicBrainz
//   tracks[clé]  = { facts, year }
//       facts : { bpm, key, rank, gain, edition }               (GetSongBPM, Deezer)
//       year  : année de première parution                      (MusicBrainz) null = inconnue
// Un champ absent (undefined) veut dire « pas encore demandé » : c'est ce qui reste à faire.

import { norm } from './suggestCore.js';

export function firstArtistName(artist) {
  return (artist ?? '').toString().split(/,|;|\sfeat\.?\s|\sfeaturing\s|\sft\.?\s/i)[0].trim();
}
export function artistKeyOf(artist) {
  return norm(firstArtistName(artist));
}

export function emptyCarte() {
  return { v: 1, artists: {}, tracks: {} };
}
export function reviveCarte(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return emptyCarte();
  const obj = o => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  return { v: 1, artists: obj(raw.artists), tracks: obj(raw.tracks) };
}

/** Tous les titres du carnet, sans doublon : [{ key, title, artist }]. */
export function carnetTracks(carnet) {
  const seen = new Set();
  const out = [];
  for (const p of carnet?.playlists ?? []) {
    for (const t of p.tracks ?? []) {
      if (!t?.key || seen.has(t.key)) continue;
      seen.add(t.key);
      out.push({ key: t.key, title: t.title, artist: t.artist });
    }
  }
  return out;
}

/** Ce qui reste à demander, source par source. */
export function plan(carte, tracks) {
  const names = new Map();
  for (const t of tracks) {
    const key = artistKeyOf(t.artist);
    if (key && !names.has(key)) names.set(key, firstArtistName(t.artist));
  }
  const todo = { dzArtists: [], mbArtists: [], facts: [], years: [] };
  for (const [key, name] of names) {
    const a = carte.artists[key];
    if (a?.dz === undefined) todo.dzArtists.push({ key, name });
    if (a?.mb === undefined) todo.mbArtists.push({ key, name });
  }
  for (const t of tracks) {
    const k = carte.tracks[t.key];
    // Les fiches d'avant la version 0.13 ignoraient le rythme (binaire ou ternaire) : on les redemande une fois.
    if (k?.facts === undefined || !('meter' in k.facts)) todo.facts.push(t);
    if (k?.year === undefined) todo.years.push(t);
  }
  return todo;
}

export function progress(carte, tracks) {
  const todo = plan(carte, tracks);
  const artists = new Set(tracks.map(t => artistKeyOf(t.artist)).filter(Boolean)).size;
  return {
    artists: { total: artists, voisins: artists - todo.dzArtists.length, styles: artists - todo.mbArtists.length },
    tracks: { total: tracks.length, facts: tracks.length - todo.facts.length, years: tracks.length - todo.years.length },
    done: !todo.dzArtists.length && !todo.mbArtists.length && !todo.facts.length && !todo.years.length,
  };
}

export function setArtist(carte, key, name, patch) {
  return { ...carte, artists: { ...carte.artists, [key]: { name, ...carte.artists[key], ...patch } } };
}
export function setTrack(carte, key, patch) {
  return { ...carte, tracks: { ...carte.tracks, [key]: { ...carte.tracks[key], ...patch } } };
}

// Étiquettes de MusicBrainz qui ne disent rien du style.
const NOISE = new Set(['seen live', 'favorites', 'favourite', 'favorite', 'worldwide', 'international', 'music', 'artist', 'male vocalists', 'female vocalists', 'singer']);
export function cleanTags(tags, max = 5) {
  const out = [];
  for (const t of Array.isArray(tags) ? tags : []) {
    const tag = (t ?? '').toString().trim().toLowerCase();
    if (!tag || tag.length > 30 || NOISE.has(tag) || /^\d{4}s?$/.test(tag) || out.includes(tag)) continue;
    out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

/** La fiche d'un titre : tout ce que la carte sait de lui et de son artiste. */
export function ficheOf(carte, track) {
  const a = carte.artists[artistKeyOf(track.artist)] ?? {};
  const k = carte.tracks[track.key] ?? {};
  const f = k.facts ?? {};
  const year = k.year ?? null;
  return {
    tags: cleanTags(a.mb?.tags),
    country: a.mb?.country ?? null,
    area: a.mb?.area ?? null,
    type: a.mb?.type ?? null,
    begin: a.mb?.begin ? parseInt(a.mb.begin.slice(0, 4), 10) || null : null,
    year: year ?? f.edition ?? null,
    yearIsEdition: year == null && f.edition != null,     // faute de mieux : l'année de l'édition, pas de la chanson
    bpm: f.bpm ?? null,
    key: f.key ?? null,
    meter: f.meter ?? null,
    rank: f.rank ?? null,
    voisins: a.dz?.voisins ?? [],
    known: !!(a.mb || a.dz || k.facts || year),
  };
}

/** La fiche en une ligne : « raï, arabic · Algérie · 1993 · 101 BPM ». regionName traduit un code pays. */
export function ficheLine(fiche, regionName = code => code) {
  const parts = [];
  if (fiche.tags.length) parts.push(fiche.tags.slice(0, 2).join(', '));
  const place = fiche.country ? regionName(fiche.country) : fiche.area;
  if (place) parts.push(place);
  if (fiche.year) parts.push(`${fiche.yearIsEdition ? '≈ ' : ''}${fiche.year}`);
  if (fiche.bpm) parts.push(`${fiche.bpm} BPM`);
  return parts.join(' · ');
}

/** Popularité sur 10, d'après le rang Deezer (de 0 à un million environ). */
export function popularity(rank) {
  return Number.isFinite(rank) && rank > 0 ? Math.max(1, Math.min(10, Math.round(rank / 100000))) : null;
}
