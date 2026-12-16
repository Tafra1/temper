/**
 * enrich-tracks.mjs — Enrichit tracks.js avec de vraies données
 *
 * Sources :
 *   - GetSongBPM : bpm, key, energie (via danceability 0-100 → 1-10)
 *   - Territoire  : mode (mapping fixe — Spotify audio-features n'est plus dispo)
 *
 * Usage :
 *   GETSONGBPM_KEY=xxx node scripts/enrich-tracks.mjs
 *   GETSONGBPM_KEY=xxx node scripts/enrich-tracks.mjs --force   (retraite tout)
 */

import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TRACKS_PATH = join(__dirname, '../src/data/tracks.js');
const FORCE = process.argv.includes('--force');

const GETSONGBPM_KEY = process.env.GETSONGBPM_KEY;
if (!GETSONGBPM_KEY) { console.error('GETSONGBPM_KEY manquante'); process.exit(1); }

const TERRITORY_MODE = {
  T1A: 'neutre', T1B: 'chaud', T1C: 'chaud',
  T2A: 'chaud',  T2B: 'chaud', T2D: 'froid',
  T3:  'neutre', T4:  'neutre', T5:  'chaud', T6: 'froid',
};

// ── Helpers ──────────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function normalizeKey(k) {
  if (!k) return null;
  return k.replace(/♯/g, '#').replace(/♭/g, 'b').trim();
}

function normalizeStr(s) {
  return (s || '').toLowerCase()
    .replace(/[àáâ]/g, 'a').replace(/[éèêë]/g, 'e')
    .replace(/[íîï]/g, 'i').replace(/[óôö]/g, 'o')
    .replace(/[úûü]/g, 'u').replace(/ø/g, 'o').replace(/ñ/g, 'n')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function artistMatch(resultArtist, targetArtist) {
  const a = normalizeStr(resultArtist);
  const b = normalizeStr(targetArtist);
  return a === b || a.includes(b) || b.includes(a);
}

async function fetchWithRetry(url, opts = {}, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, opts);
      if (res.status === 429) {
        const wait = (parseInt(res.headers.get('Retry-After') || '5', 10) + 1) * 1000;
        console.warn(`  429 Rate limit — attente ${wait}ms`);
        await sleep(wait);
        continue;
      }
      return res;
    } catch (e) {
      if (i === retries - 1) return null;
      await sleep(1000 * (i + 1));
    }
  }
  return null;
}

// ── GetSongBPM ───────────────────────────────────────────────────────────────
async function enrich(title, artist) {
  try {
    const q = new URLSearchParams({
      api_key: GETSONGBPM_KEY,
      type: 'song',
      lookup: title,           // titre seul, pas de préfixe song:
    });
    const res = await fetchWithRetry(`https://api.getsong.co/search/?${q}`);
    if (!res || !res.ok) return {};
    const data = await res.json();

    const results = Array.isArray(data?.search) ? data.search : [];
    if (!results.length) return {};

    // 1er résultat dont l'artiste correspond
    const match = results.find(r => artistMatch(r?.artist?.name, artist));
    // Pas de fallback — si l'artiste ne correspond pas, on laisse null

    if (!match) return {};

    const bpm     = match.tempo       ? Math.round(parseFloat(match.tempo)) : null;
    const key     = normalizeKey(match.key_of) || null;
    // danceability 0-100 → energie 1-10
    const energie = match.danceability != null
      ? Math.max(1, Math.min(10, Math.round(parseFloat(match.danceability) / 10)))
      : null;

    return { bpm, key, energie };
  } catch (e) {
    return {};
  }
}

// ── Load / write ─────────────────────────────────────────────────────────────
function loadTracks() {
  const src = readFileSync(TRACKS_PATH, 'utf8');
  const match = src.match(/export const TRACKS\s*=\s*\[([\s\S]*?)\];/);
  if (!match) throw new Error('TRACKS array not found');
  return new Function(`return [${match[1]}]`)();
}

function writeTracks(tracks) {
  const src = readFileSync(TRACKS_PATH, 'utf8');

  const lines = tracks.map(t => {
    const bpm     = t.bpm     != null ? t.bpm     : 'null';
    const key     = t.key     != null ? `"${t.key}"` : 'null';
    const energie = t.energie != null ? t.energie : 'null';
    const mode    = t.mode    != null ? `"${t.mode}"` : 'null';
    const title   = JSON.stringify(t.title).padEnd(45);
    const artist  = JSON.stringify(t.artist).padEnd(32);
    return `  { id:${String(t.id).padEnd(3)}, title:${title}, artist:${artist}, territoire:${JSON.stringify(t.territoire)}, couche:${JSON.stringify(t.couche).padEnd(14)}, energie:${String(energie).padEnd(4)}, bpm:${String(bpm).padEnd(4)}, key:${String(key).padEnd(6)}, mode:${mode} }`;
  });

  const newBlock = `export const TRACKS = [\n${lines.join(',\n')},\n];`;
  const updated  = src.replace(/export const TRACKS\s*=\s*\[[\s\S]*?\];/, newBlock);
  writeFileSync(TRACKS_PATH, updated, 'utf8');
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`Disquaire — enrichissement${FORCE ? ' (--force)' : ''}\n`);

  const tracks = loadTracks();
  console.log(`${tracks.length} morceaux chargés\n`);

  const missing = [];
  let enriched = 0;
  let skipped  = 0;

  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    const needsEnrich = FORCE || t.bpm == null || t.energie == null;

    if (!needsEnrich) { skipped++; continue; }

    process.stdout.write(`[${i + 1}/${tracks.length}] "${t.title}" — ${t.artist} … `);

    const data = await enrich(t.title, t.artist);

    if (data.bpm     != null) t.bpm     = data.bpm;
    if (data.key     != null) t.key     = data.key;
    if (data.energie != null) t.energie = data.energie;

    // mode toujours depuis territoire (Spotify audio-features non dispo)
    t.mode = TERRITORY_MODE[t.territoire] ?? null;

    const ok = (v, l) => v != null ? `${l}:${v}` : `${l}:✗`;
    console.log(`${ok(t.bpm,'bpm')} ${ok(t.key,'key')} ${ok(t.energie,'eng')} mode:${t.mode}`);

    if (t.bpm == null || t.energie == null) {
      missing.push({ id: t.id, title: t.title, artist: t.artist });
    } else {
      enriched++;
    }

    // Sauvegarde intermédiaire toutes les 50 tracks (en cas d'interruption)
    if ((i + 1) % 50 === 0) {
      writeTracks(tracks);
      console.log(`  → Sauvegarde intermédiaire à [${i + 1}/${tracks.length}]`);
    }

    await sleep(350); // ~2.8 req/s, safe pour GetSongBPM
  }

  writeTracks(tracks);

  console.log(`\n✓ Terminé — ${enriched} enrichis, ${skipped} ignorés (déjà complets), ${missing.length} sans données`);

  if (missing.length) {
    console.log('\nManquants :');
    missing.forEach(m => console.log(`  [${m.id}] "${m.title}" — ${m.artist}`));
  }
}

main().catch(e => { console.error(e); process.exit(1); });
