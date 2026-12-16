/**
 * scripts/enrich-v2.mjs
 * Enrichit tracks.js avec : pays, decennie, langue, sous_genre[], popularite
 * Sources : Spotify (Client Credentials), MusicBrainz, Last.fm
 *
 * Usage :
 *   SPOTIFY_CLIENT_ID=xxx SPOTIFY_CLIENT_SECRET=yyy LASTFM_API_KEY=zzz node scripts/enrich-v2.mjs
 *   Ajouter --force pour ré-enrichir même les artistes déjà en cache
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { createRequire } from 'module';

const __dir   = dirname(fileURLToPath(import.meta.url));
const TRACKS_PATH = join(__dir, '../src/data/tracks.js');
const CACHE_PATH  = join(__dir, '../.enrich-v2-cache.json');
const FORCE       = process.argv.includes('--force');

// ── Credentials ───────────────────────────────────────────────────────────────
const SPOTIFY_CLIENT_ID     = process.env.SPOTIFY_CLIENT_ID;
const SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
const LASTFM_API_KEY        = process.env.LASTFM_API_KEY;

if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) {
  console.error('❌  SPOTIFY_CLIENT_ID et SPOTIFY_CLIENT_SECRET requis');
  process.exit(1);
}
if (!LASTFM_API_KEY) console.warn('⚠️  LASTFM_API_KEY absent — tags Last.fm ignorés');

// ── Helpers ───────────────────────────────────────────────────────────────────
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── Load existing tracks ──────────────────────────────────────────────────────
const rawFile = readFileSync(TRACKS_PATH, 'utf8');

// Extract TERRITORY_NAMES block verbatim to re-inject at the top
const tnMatch = rawFile.match(/export const TERRITORY_NAMES[\s\S]*?;/);
const TERRITORY_NAMES_BLOCK = tnMatch ? tnMatch[0] : '';

// Import TRACKS via dynamic import
const { TRACKS } = await import('../src/data/tracks.js');
const tracks = TRACKS.map(t => ({ ...t })); // mutable copies

// ── Cache ─────────────────────────────────────────────────────────────────────
let cache = { artists: {} };
if (existsSync(CACHE_PATH)) {
  try { cache = JSON.parse(readFileSync(CACHE_PATH, 'utf8')); } catch (_) {}
}
cache.artists ??= {};
const saveCache = () => writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2));

// ── Spotify ───────────────────────────────────────────────────────────────────
let spotToken = null;
async function getSpotToken() {
  if (spotToken) return spotToken;
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  const d = await r.json();
  if (!d.access_token) { console.error('Spotify auth failed', d); process.exit(1); }
  spotToken = d.access_token;
  return spotToken;
}

async function spotifyArtist(name) {
  const tok = await getSpotToken();
  const r = await fetch(
    `https://api.spotify.com/v1/search?q=${encodeURIComponent(name)}&type=artist&limit=3`,
    { headers: { Authorization: `Bearer ${tok}` } }
  );
  if (!r.ok) return null;
  const d = await r.json();
  const items = d.artists?.items ?? [];
  // Pick best match: exact name (case-insensitive)
  const norm = name.toLowerCase();
  return items.find(a => a.name.toLowerCase() === norm) ?? items[0] ?? null;
}

// ── MusicBrainz ───────────────────────────────────────────────────────────────
const MB_UA = 'Disquaire/1.0 (contact@disquaire.app)';
let mbLastCall = 0;

async function mbFetch(url) {
  const wait = 1100 - (Date.now() - mbLastCall);
  if (wait > 0) await sleep(wait);
  mbLastCall = Date.now();
  const r = await fetch(url, { headers: { 'User-Agent': MB_UA } });
  if (!r.ok) return null;
  return r.json();
}

async function mbArtist(name) {
  const q = encodeURIComponent(`artist:"${name}"`);
  const d = await mbFetch(`https://musicbrainz.org/ws/2/artist?query=${q}&limit=3&fmt=json`);
  if (!d) return null;
  const items = d.artists ?? [];
  const norm  = name.toLowerCase();
  return items.find(a => a.name.toLowerCase() === norm) ?? items[0] ?? null;
}

// ── Last.fm ───────────────────────────────────────────────────────────────────
async function lfmGet(params) {
  if (!LASTFM_API_KEY) return null;
  const qs = new URLSearchParams({ ...params, api_key: LASTFM_API_KEY, format: 'json' });
  const r  = await fetch(`https://ws.audioscrobbler.com/2.0/?${qs}`);
  if (!r.ok) return null;
  return r.json();
}

async function lfmArtistData(name) {
  const [info, tags] = await Promise.all([
    lfmGet({ method: 'artist.getInfo',    artist: name }),
    lfmGet({ method: 'artist.getTopTags', artist: name }),
  ]);
  const listeners = parseInt(info?.artist?.stats?.listeners ?? '0');
  const rawTags   = (tags?.toptags?.tag ?? []).slice(0, 15).map(t => t.name.toLowerCase());
  // listeners → 1-10 logarithmic (100k=4, 1M=6, 5M=8, 10M+≈10)
  const popularite = listeners > 0
    ? Math.max(1, Math.min(10, Math.round(Math.log10(listeners) * 2.2 - 3.5)))
    : null;
  return { rawTags, popularite };
}

// ── Langue mapping ────────────────────────────────────────────────────────────
const TERR_LANGUE = {
  T1A:'instrumental', T1B:'es', T1C:'ar',
  T2A:'es', T2B:'ar', T2D:'instrumental',
  T3:'fr', T4:'instrumental', T5:'en', T6:'en',
};

const TAG_LANGUE = {
  french:'fr', 'chanson française':'fr', 'chanson francaise':'fr', 'musique française':'fr', chanson:'fr',
  arabic:'ar', 'arabic music':'ar', arab:'ar', rai:'ar', raï:'ar',
  spanish:'es', latin:'es', salsa:'es', cumbia:'es', 'en español':'es',
  portuguese:'pt', 'bossa nova':'pt', mpb:'pt', samba:'pt',
  instrumental:'instrumental', 'no vocals':'instrumental', 'no lyrics':'instrumental',
};

function detectLangue(territoire, tags) {
  for (const tag of tags) {
    if (TAG_LANGUE[tag]) return TAG_LANGUE[tag];
  }
  return TERR_LANGUE[territoire] ?? null;
}

// ── Genre normalization ───────────────────────────────────────────────────────
const GENRE_NOISE = new Set([
  'pop','rock','music','albums i own','seen live','favorite','favorites',
  'love','good','classic','best','awesome','spotify','under 2000 listeners',
  'beautiful','amazing','great','listen','sexy',
]);

// Tags that are actually language markers, not genres
const LANGUE_TAGS = new Set(Object.keys(TAG_LANGUE));

function buildSousGenre(spotifyGenres, lfmTags) {
  const genre_tags = lfmTags.filter(t => !LANGUE_TAGS.has(t) && !GENRE_NOISE.has(t) && t.length > 2);
  const combined   = [
    ...spotifyGenres.map(g => g.toLowerCase()),
    ...genre_tags,
  ];
  return [...new Set(combined)]
    .filter(g => !GENRE_NOISE.has(g))
    .slice(0, 6);
}

// ── Main enrichment loop ──────────────────────────────────────────────────────
const uniqueArtists = [...new Set(tracks.map(t => t.artist))];
console.log(`\n🎵  Disquaire — Enrichissement v2`);
console.log(`📀  ${tracks.length} morceaux · ${uniqueArtists.length} artistes uniques\n`);

// Phase 1 : fetch data per unique artist
const artistData = {};

for (const [i, artist] of uniqueArtists.entries()) {
  const pct = `[${String(i+1).padStart(3)}/${uniqueArtists.length}]`;

  if (!FORCE && cache.artists[artist]) {
    artistData[artist] = cache.artists[artist];
    console.log(`${pct} ✓ cache    ${artist}`);
    continue;
  }

  process.stdout.write(`${pct} ⏳ fetching ${artist} … `);

  const data = {
    pays: null, decennie: null,
    genres_spotify: [], tags_lfm: [], popularite: null,
  };

  // Spotify
  try {
    const sa = await spotifyArtist(artist);
    if (sa) {
      data.genres_spotify = sa.genres ?? [];
      // popularity 0-100 → 1-10
      if (sa.popularity != null)
        data.popularite = Math.max(1, Math.min(10, Math.round(sa.popularity / 10)));
    }
  } catch (_) {}

  // MusicBrainz
  try {
    const mb = await mbArtist(artist);
    if (mb) {
      data.pays = mb.country ?? null;
      // Try area country code if no top-level country
      if (!data.pays && mb.area?.['iso-3166-1-codes']?.length)
        data.pays = mb.area['iso-3166-1-codes'][0];
      const beginYear = parseInt(mb['life-span']?.begin?.split('-')[0]);
      if (!isNaN(beginYear)) data.decennie = Math.floor(beginYear / 10) * 10;
    }
  } catch (_) {}

  // Last.fm
  try {
    const lf = await lfmArtistData(artist);
    data.tags_lfm  = lf.rawTags;
    data.popularite ??= lf.popularite;
  } catch (_) {}

  artistData[artist]      = data;
  cache.artists[artist]   = data;
  saveCache();

  const genres_str = data.genres_spotify.slice(0,2).join(', ') || data.tags_lfm.slice(0,2).join(', ') || '—';
  console.log(`✓  ${data.pays ?? '??'} | ${data.decennie ?? '????'} | ${genres_str}`);
}

// Phase 2 : apply to each track
console.log('\n📝  Application aux morceaux…');

const enriched = tracks.map(t => {
  const a = artistData[t.artist] ?? {};
  const sous_genre = buildSousGenre(a.genres_spotify ?? [], a.tags_lfm ?? []);
  const langue     = detectLangue(t.territoire, a.tags_lfm ?? []);

  return {
    ...t,
    pays:       a.pays      ?? null,
    decennie:   a.decennie  ?? null,
    langue,
    sous_genre,
    popularite: a.popularite ?? null,
  };
});

// ── Serialize tracks.js ───────────────────────────────────────────────────────
function ser(v) {
  if (v === null)              return 'null';
  if (typeof v === 'string')   return JSON.stringify(v);
  if (typeof v === 'number')   return String(v);
  if (Array.isArray(v))        return JSON.stringify(v);
  return String(v);
}

const rows = enriched.map(t =>
  `  { id:${String(t.id).padEnd(3)}, ` +
  `title:${JSON.stringify(t.title).padEnd(55)}, ` +
  `artist:${JSON.stringify(t.artist).padEnd(42)}, ` +
  `territoire:${JSON.stringify(t.territoire)}, ` +
  `couche:${JSON.stringify(t.couche).padEnd(14)}, ` +
  `energie:${String(t.energie ?? 5).padEnd(2)}, ` +
  `bpm:${String(t.bpm ?? 'null').padEnd(4)}, ` +
  `key:${ser(t.key).padEnd(6)}, ` +
  `mode:${JSON.stringify(t.mode).padEnd(9)}, ` +
  `pays:${ser(t.pays).padEnd(5)}, ` +
  `decennie:${String(t.decennie ?? 'null').padEnd(5)}, ` +
  `langue:${ser(t.langue).padEnd(15)}, ` +
  `sous_genre:${JSON.stringify(t.sous_genre).padEnd(50)}, ` +
  `popularite:${ser(t.popularite)} }`
);

const header = `// Disquaire — Catalogue complet (enrichi v2)
// Schema : { id, title, artist, territoire, couche, energie(1-10), bpm, key, mode,
//            pays(ISO), decennie, langue, sous_genre[], popularite(1-10) }
// mode dérivé par territoire : T1A→neutre T1B→chaud T1C→chaud T2A→chaud T2B→chaud T2D→froid T3→neutre T4→neutre T5→chaud T6→froid

${TERRITORY_NAMES_BLOCK}

export const TRACKS = [
${rows.join(',\n')}
];
`;

writeFileSync(TRACKS_PATH, header);
console.log(`\n✅  ${enriched.length} morceaux enrichis → tracks.js`);

// Stats
const withPays     = enriched.filter(t => t.pays).length;
const withGenres   = enriched.filter(t => t.sous_genre?.length).length;
const withLangue   = enriched.filter(t => t.langue).length;
const withPop      = enriched.filter(t => t.popularite).length;
console.log(`\n📊  Couverture :`);
console.log(`    pays       : ${withPays}/${enriched.length}`);
console.log(`    sous_genre : ${withGenres}/${enriched.length}`);
console.log(`    langue     : ${withLangue}/${enriched.length}`);
console.log(`    popularite : ${withPop}/${enriched.length}`);
