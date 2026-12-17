// lib/bpmLookup.js — mesure du tempo d'un titre par le service GetSongBPM (côté serveur).
// Ce n'est pas une IA : une base de données de tempos, interrogée par titre et artiste.

import { parseTempo } from './tempo.js';

const TIMEOUT_MS = 2500;
const cache = new Map();          // « titre|artiste » nettoyés → { bpm, key } | null
const MAX_CACHE = 2000;

const simple = s => (s || '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Titre tel qu'une base de tempos le connaît : sans « (Remastered) », « - Radio Edit », « feat. ». */
export function cleanTitle(title) {
  return (title || '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\s[-–—]\s.*$/, ' ')
    .replace(/\sfeat\.?\s.*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function firstArtist(artist) {
  return (artist || '').split(/,|;|&|\sfeat\.?\s|\sfeaturing\s|\sft\.?\s|\sx\s/i)[0].trim();
}

/** Choisit, dans la réponse de GetSongBPM, le résultat qui correspond au titre et à l'artiste demandés. */
export function pickResult(data, title, artist) {
  const list = Array.isArray(data?.search) ? data.search : [];
  const wantTitle = simple(cleanTitle(title));
  const wantArtist = simple(firstArtist(artist));
  for (const r of list) {
    const gotTitle = simple(cleanTitle(r?.title ?? r?.song_title));
    const gotArtist = simple(r?.artist?.name ?? r?.artist_name ?? (typeof r?.artist === 'string' ? r.artist : ''));
    const bpm = parseTempo(r?.tempo);
    if (!bpm || !gotTitle || !gotArtist) continue;
    const titleOk = gotTitle === wantTitle || gotTitle.startsWith(wantTitle) || wantTitle.startsWith(gotTitle);
    const artistOk = gotArtist === wantArtist || gotArtist.includes(wantArtist) || wantArtist.includes(gotArtist);
    if (titleOk && artistOk) return { bpm, key: r.key_of || null };
  }
  return null;
}

/** Tempo mesuré d'un titre : { bpm, key }, ou null s'il est inconnu du service ou en cas de panne. */
export async function lookupBpm(title, artist, apiKey) {
  if (!apiKey || !title || !artist) return null;
  const id = `${simple(cleanTitle(title))}|${simple(firstArtist(artist))}`;
  if (cache.has(id)) return cache.get(id);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const lookup = `song:${cleanTitle(title)} artist:${firstArtist(artist)}`;
    const url = `https://api.getsong.co/search/?${new URLSearchParams({ api_key: apiKey, type: 'both', lookup })}`;
    const r = await fetch(url, { signal: controller.signal });
    if (!r.ok) return null;                              // panne : on ne met rien en cache
    const result = pickResult(await r.json(), title, artist);
    if (cache.size >= MAX_CACHE) cache.clear();
    cache.set(id, result);
    return result;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Mesure plusieurs titres en parallèle, sans jamais dépasser le délai global. */
export async function lookupMany(tracks, apiKey, budgetMs = 3500) {
  const all = Promise.all(tracks.map(t => lookupBpm(t.title, t.artist, apiKey)));
  const timeout = new Promise(resolve => setTimeout(() => resolve(null), budgetMs));
  const done = await Promise.race([all, timeout]);
  return done ?? tracks.map(() => null);
}
