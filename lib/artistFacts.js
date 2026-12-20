// lib/artistFacts.js — les caractéristiques d'un artiste et d'un titre, tirées de bases ouvertes :
// MusicBrainz (pays, début de carrière, étiquettes de style, année de première parution d'un titre)
// et Wikidata (genres, pays, langue : les données structurées des notices Wikipédia).
// Aucun modèle d'IA dans cette chaîne.

const UA = 'Disquaire/0.10 (https://temper-lyart.vercel.app)';

async function getJson(url, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!r.ok) return undefined;
    return await r.json();
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const simple = s => (s ?? '').toString().normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const MB = 'https://musicbrainz.org/ws/2';
export function mbArtistUrl(name) {
  return `${MB}/artist?${new URLSearchParams({ query: `artist:"${name.replace(/"/g, '')}"`, fmt: 'json', limit: '3' })}`;
}
export function mbRecordingUrl(title, artist) {
  const q = `recording:"${title.replace(/"/g, '')}" AND artist:"${artist.replace(/"/g, '')}"`;
  return `${MB}/recording?${new URLSearchParams({ query: q, fmt: 'json', limit: '10' })}`;
}

/** Lit une réponse de recherche d'artiste : { mbid, name, type, country, area, begin, tags[] } ou null. */
export function parseMbArtist(d, name) {
  const list = Array.isArray(d?.artists) ? d.artists : [];
  const want = simple(name);
  const hit = list.find(a => simple(a.name) === want) ?? list.find(a => (a.aliases ?? []).some(al => simple(al.name) === want)) ?? null;
  if (!hit) return null;
  return {
    mbid: hit.id, name: hit.name, type: hit.type ?? null,
    country: hit.country ?? null, area: hit.area?.name ?? null,
    begin: hit['life-span']?.begin ?? null,
    tags: (hit.tags ?? []).filter(t => t.count > 0).sort((a, b) => b.count - a.count).slice(0, 8).map(t => t.name),
  };
}

/** Lit une réponse de recherche d'enregistrement : l'année de première parution la plus ancienne, ou null. */
export function parseMbFirstYear(d) {
  const years = (d?.recordings ?? []).map(r => parseInt((r['first-release-date'] ?? '').slice(0, 4), 10)).filter(y => y > 1900);
  return years.length ? Math.min(...years) : null;
}

/** MusicBrainz, depuis le serveur : fiche de l'artiste, null si inconnu, undefined si panne. */
export async function mbArtist(name) {
  const d = await getJson(mbArtistUrl(name));
  return d === undefined ? undefined : parseMbArtist(d, name);
}

/** MusicBrainz, depuis le serveur : année de première parution d'un titre, null si inconnue, undefined si panne. */
export async function mbFirstYear(title, artist) {
  const d = await getJson(mbRecordingUrl(title, artist));
  return d === undefined ? undefined : parseMbFirstYear(d);
}

/** Wikidata, par identifiants MusicBrainz : { mbid → { genres[], pays[], langues[], notice } }. */
export async function wikidataFacts(mbids) {
  const ids = mbids.filter(id => /^[0-9a-f-]{36}$/.test(id));
  if (!ids.length) return {};
  const query = `SELECT ?mbid ?genreLabel ?paysLabel ?origineLabel ?langueLabel ?notice WHERE {
    VALUES ?mbid { ${ids.map(id => `"${id}"`).join(' ')} }
    ?item wdt:P434 ?mbid.
    OPTIONAL { ?item wdt:P136 ?genre. }
    OPTIONAL { ?item wdt:P27 ?pays. }
    OPTIONAL { ?item wdt:P495 ?origine. }
    OPTIONAL { ?item wdt:P1412 ?langue. }
    OPTIONAL { ?notice schema:about ?item; schema:isPartOf <https://fr.wikipedia.org/>. }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en". }
  }`;
  const d = await getJson(`https://query.wikidata.org/sparql?${new URLSearchParams({ format: 'json', query })}`, 5000);
  if (d === undefined) return undefined;
  const out = {};
  const add = (set, v) => { if (v && !/^Q\d+$/.test(v)) set.add(v); };
  for (const b of d?.results?.bindings ?? []) {
    const id = b.mbid?.value;
    if (!id) continue;
    out[id] ??= { genres: new Set(), pays: new Set(), langues: new Set(), notice: null };
    add(out[id].genres, b.genreLabel?.value);
    add(out[id].pays, b.paysLabel?.value);
    add(out[id].pays, b.origineLabel?.value);
    add(out[id].langues, b.langueLabel?.value);
    if (b.notice?.value) out[id].notice = decodeURIComponent(b.notice.value.split('/wiki/')[1] ?? '').replace(/_/g, ' ');
  }
  for (const id of Object.keys(out)) out[id] = { genres: [...out[id].genres], pays: [...out[id].pays], langues: [...out[id].langues], notice: out[id].notice };
  return out;
}
