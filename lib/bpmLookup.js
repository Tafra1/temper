// lib/bpmLookup.js — mesure du tempo d'un titre par le service GetSongBPM (côté serveur).
// Ce n'est pas une IA : une base de données de tempos, interrogée par titre et artiste.

import { parseTempo, feltTempo } from './tempo.js';

const TIMEOUT_MS = 2500;
const cache = new Map();          // « titre|artiste » nettoyés → { bpm, key } | null
const MAX_CACHE = 2000;
const SUSPECT_BPM = 150;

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

async function getJson(url, timeoutMs = TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: controller.signal });
    return r.ok ? await r.json() : undefined;            // undefined = panne (à ne pas mettre en cache)
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Source 1 : GetSongBPM. Renvoie { bpm, key } brut, null si inconnu, undefined en cas de panne. */
export async function getsongBpm(title, artist, apiKey) {
  if (!apiKey) return null;
  const lookup = `song:${cleanTitle(title)} artist:${firstArtist(artist)}`;
  const data = await getJson(`https://api.getsong.co/search/?${new URLSearchParams({ api_key: apiKey, type: 'both', lookup })}`);
  return data === undefined ? undefined : pickResult(data, title, artist);
}

/** Source 2 : Deezer (sans clé). Renvoie { bpm, key: null } brut, null si inconnu, undefined en cas de panne. */
export async function deezerBpm(title, artist) {
  const q = `artist:"${firstArtist(artist)}" track:"${cleanTitle(title)}"`;
  const found = await getJson(`https://api.deezer.com/search?${new URLSearchParams({ q, limit: '5' })}`);
  if (found === undefined) return undefined;
  const wantArtist = simple(firstArtist(artist));
  const hit = (Array.isArray(found?.data) ? found.data : []).find((t) => {
    const a = simple(t?.artist?.name);
    return t?.id && a && (a === wantArtist || a.includes(wantArtist) || wantArtist.includes(a));
  });
  if (!hit) return null;
  const track = await getJson(`https://api.deezer.com/track/${hit.id}`);
  if (track === undefined) return undefined;
  const bpm = parseTempo(track?.bpm);
  return bpm ? { bpm, key: null } : null;
}

/**
 * Tempo mesuré d'un titre : { bpm, key, source, raw }, ou null s'il est inconnu des deux services.
 * bpm est le tempo ressenti (voir feltTempo) ; raw est la valeur brute de la source.
 */
export async function lookupBpm(title, artist, apiKey) {
  if (!title || !artist) return null;
  const id = `${simple(cleanTitle(title))}|${simple(firstArtist(artist))}`;
  if (cache.has(id)) return cache.get(id);

  // GetSongBPM d'abord. Deezer est consulté quand GetSongBPM ne connaît pas le titre, ou annonce un
  // tempo suspect (150 et plus : souvent un double compte, parfois une erreur). Si Deezer répond, il prime.
  let outage = false;
  let result = null;
  const g = await getsongBpm(title, artist, apiKey);
  if (g === undefined) outage = true;
  const suspect = !g || g.bpm >= SUSPECT_BPM;
  const d = suspect ? await deezerBpm(title, artist) : null;
  if (d === undefined) outage = true;
  if (d) result = { bpm: feltTempo(d.bpm), key: g?.key ?? null, source: 'Deezer', raw: d.bpm };
  else if (g) result = { bpm: feltTempo(g.bpm), key: g.key, source: 'GetSongBPM', raw: g.bpm };
  if (result || !outage) {                               // un « inconnu » dû à une panne ne se met pas en cache
    if (cache.size >= MAX_CACHE) cache.clear();
    cache.set(id, result);
  }
  return result;
}

/** Mesure plusieurs titres en parallèle, sans jamais dépasser le délai global. */
export async function lookupMany(tracks, apiKey, budgetMs = 4500) {
  const all = Promise.all(tracks.map(t => lookupBpm(t.title, t.artist, apiKey)));
  const timeout = new Promise(resolve => setTimeout(() => resolve(null), budgetMs));
  const done = await Promise.race([all, timeout]);
  return done ?? tracks.map(() => null);
}
