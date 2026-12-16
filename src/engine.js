import { TRACKS } from './data/tracks.js';

// ── Constants ────────────────────────────────────────────────────────────────

// Ces artistes n'apparaissent qu'en slot 3 (surprise) — jamais en confort/découverte ni en autopilot
const SURPRISE_ONLY_ARTISTS = ['Britney Spears', 'Backstreet Boys'];

// Artistes rock classique — pas deux d'affilée en autopilot
const ROCK_ARTISTS = [
  'The Smiths', 'The Beatles', 'The Rolling Stones',
  'Led Zeppelin', 'Jefferson Airplane', 'The Zombies',
];

// Limite de passages par session par artiste
const SESSION_LIMITS = {
  'Frank Ocean':          2,
  'Cigarettes After Sex': 1,
};

// Profil énergétique par territoire — utilisé pour l'expansion cross-territoire en MONTER
// Tier 1 = soft (3-6), Tier 2 = medium (5-7), Tier 3 = medium-high (5-8), Tier 4 = high (7-10)
const TERRITOIRE_ENERGY_TIER = {
  T1A: 1, T1B: 1, T1C: 1, T6: 1,
  T2A: 2, T2B: 2, T2D: 2,
  T3:  3,
  T4:  4, T5:  4,
};

// En dessous de ce seuil de tracks, MONTER emprunte aux territoires voisins de tier supérieur
const MONTER_MIN_POOL = 3;

// ── Session state (module-level, reset à chaque page load) ──────────────────
export const excludedArtists = new Set();    // artistes exclus pour cette session («Pas ce soir»)
export const sessionPlayCount = {};          // { artistName: count }
let lastAutopilotArtist = null;              // pour éviter deux rock consécutifs

// ── Increment session play count (appelé depuis App.jsx) ────────────────────
export function recordPlay(artistName) {
  if (!artistName) return;
  sessionPlayCount[artistName] = (sessionPlayCount[artistName] ?? 0) + 1;
}

// ── Eligibility guards ───────────────────────────────────────────────────────
function isAllowed(track) {
  return !excludedArtists.has(track.artist);
}

function isWithinSessionLimit(track) {
  const limit = SESSION_LIMITS[track.artist];
  if (!limit) return true;
  return (sessionPlayCount[track.artist] ?? 0) < limit;
}

function isEligible(track) {
  return isAllowed(track) && isWithinSessionLimit(track);
}

// ── Autopilot: choisit parmi les suggestions visibles (slot 1 ou 2) ─────────
// Ne touche JAMAIS au slot 3 (surprise) ni aux artistes SURPRISE_ONLY
export function chooseAutopilotSuggestion(suggestions) {
  if (!suggestions?.length) return null;

  // Slots 1 et 2 uniquement (confort, decouverte)
  const eligible = suggestions
    .filter(s => s.slot !== 'surprise')
    .filter(s => !SURPRISE_ONLY_ARTISTS.includes(s.track.artist))
    .filter(s => isEligible(s.track));

  if (eligible.length === 0) return null;

  // Anti rock-consécutif
  const nonRock = eligible.filter(s => !ROCK_ARTISTS.includes(s.track.artist));
  const pool = (lastAutopilotArtist && ROCK_ARTISTS.includes(lastAutopilotArtist) && nonRock.length > 0)
    ? nonRock
    : eligible;

  const pick = pool[Math.floor(Math.random() * pool.length)];
  lastAutopilotArtist = pick?.track.artist ?? null;
  return pick ?? null;
}

// ── LCG seeded shuffle ──────────────────────────────────────────────────────
function lcgShuffle(arr, seed) {
  const a = 1664525, c = 1013904223, m = 2 ** 32;
  let s = (seed ^ 0x9e3779b9) >>> 0;
  const result = [...arr];
  for (let i = result.length - 1; i > 0; i--) {
    s = (Math.imul(a, s) + c) >>> 0;
    const j = s % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// ── LCG seeded boolean (returns true with given probability) ─────────────────
function lcgChance(probability, seed) {
  const a = 1664525, c = 1013904223, m = 2 ** 32;
  const s = ((seed ^ 0x9e3779b9) >>> 0);
  const val = (Math.imul(a, s) + c) >>> 0;
  return (val / 0xFFFFFFFF) < probability;
}

// ── Mode compatibility ──────────────────────────────────────────────────────
function modesCompatibles(a, b) {
  if (!a || !b) return true;
  if (a === b)  return true;
  if (a === 'neutre' || b === 'neutre') return true;
  return false; // chaud ↔ froid incompatible
}

// ── Multi-dimensional affinity score ────────────────────────────────────────
function affinityScore(candidate, current) {
  let score = 0;

  if (current.bpm && candidate.bpm) {
    const diff = Math.abs(candidate.bpm - current.bpm);
    if (diff < 10)  score += 3;
    else if (diff < 20) score += 1;
  }

  const cg = candidate.sous_genre ?? [];
  const tg = current.sous_genre   ?? [];
  score += cg.filter(g => tg.includes(g)).length * 2;

  if (candidate.pays && current.pays && candidate.pays === current.pays) score += 3;

  if (candidate.decennie && current.decennie) {
    const ddiff = Math.abs(candidate.decennie - current.decennie);
    if (ddiff === 0)    score += 2;
    else if (ddiff <= 10) score += 1;
  }

  if (candidate.langue && current.langue && candidate.langue === current.langue) score += 1;

  return score;
}

// ── Pick one track from pool via seeded shuffle ─────────────────────────────
function pickOne(pool, seed) {
  if (!pool.length) return null;
  return lcgShuffle(pool, seed)[0];
}

// ── Classify via API (memory cache) ────────────────────────────────────────
const classifyCache = new Map();

export async function classifyArtist(artistName, trackTitle) {
  const key = `${artistName}::${trackTitle}`;
  if (classifyCache.has(key)) return classifyCache.get(key);
  try {
    const res = await fetch('/api/classify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artist: artistName, track: trackTitle }),
    });
    if (!res.ok) throw new Error('classify failed');
    const data = await res.json();
    if (data.confidence >= 0.6 && data.territoire) {
      classifyCache.set(key, data.territoire);
      return data.territoire;
    }
  } catch (_) {}
  return null;
}

// ── Find track in catalogue ─────────────────────────────────────────────────
export function findTrack(spotifyTitle, spotifyArtist) {
  if (!spotifyTitle || !spotifyArtist) return null;

  const normTitle  = spotifyTitle.toLowerCase().trim();
  const normArtist = spotifyArtist.toLowerCase().trim();

  let hit = TRACKS.find(
    t => t.title.toLowerCase() === normTitle &&
         t.artist.toLowerCase() === normArtist
  );
  if (hit) return hit;

  hit = TRACKS.find(
    t => t.title.toLowerCase() === normTitle && (
      t.artist.toLowerCase().includes(normArtist) ||
      normArtist.includes(t.artist.toLowerCase())
    )
  );
  if (hit) return hit;

  const byArtist = TRACKS.filter(t =>
    t.artist.toLowerCase().includes(normArtist) ||
    normArtist.includes(t.artist.toLowerCase())
  );
  if (byArtist.length === 0) return null;

  const scored = byArtist.map(t => {
    const tl = t.title.toLowerCase();
    const score =
      tl === normTitle                                              ? 3 :
      tl.includes(normTitle) || normTitle.includes(tl)             ? 2 :
      tl.split(' ').some(w => normTitle.includes(w) && w.length > 3) ? 1 : 0;
    return { t, score };
  }).sort((a, b) => b.score - a.score);

  return scored[0].score > 0 ? scored[0].t : null;
}

// ── Core suggestion engine ──────────────────────────────────────────────────
/**
 * getSuggestions(currentTrack, intention, diceRoll, fallbackTerritoire?)
 *
 * @param {object|null} currentTrack   — track from TRACKS, or null
 * @param {'STABLE'|'MONTER'|'DESCENDRE'|'SURPRENDRE'} intention
 * @param {number}      diceRoll       — integer seed
 * @param {string}      [fallbackTerritoire]
 *
 * @returns {Array<{slot:string, track:object}>}
 */
export function getSuggestions(
  currentTrack,
  intention,
  diceRoll,
  fallbackTerritoire = 'T1A'
) {
  const territoire = currentTrack?.territoire ?? fallbackTerritoire;
  const energie    = currentTrack?.energie    ?? 5;
  const bpm        = currentTrack?.bpm        ?? null;
  const mode       = currentTrack?.mode       ?? 'neutre';

  // T4 ↔ T5 mixing : 30 % de chance d'emprunter le territoire adjacent
  let effectiveTerritoire = territoire;
  if (territoire === 'T4' && lcgChance(0.30, diceRoll + 1111)) effectiveTerritoire = 'T5';
  if (territoire === 'T5' && lcgChance(0.30, diceRoll + 2222)) effectiveTerritoire = 'T4';

  // Base pool — never ancres, never current track, always eligible
  const eligible = TRACKS.filter(
    t => t.couche !== 'ancre' && t.id !== currentTrack?.id && isEligible(t)
  );

  const inHome = (t) => t.territoire === effectiveTerritoire;

  let confortPool, decouvertePool, surprisePool;

  if (intention === 'SURPRENDRE') {
    const otherTerrs = [...new Set(eligible.map(t => t.territoire))]
      .filter(t => t !== territoire);
    const [tA, tB, tC] = lcgShuffle(otherTerrs, diceRoll + 9999);
    // SURPRISE_ONLY tracks can appear in any slot in SURPRENDRE mode
    confortPool    = eligible.filter(t => t.territoire === tA);
    decouvertePool = eligible.filter(t => t.territoire === tB);
    surprisePool   = eligible.filter(t => t.territoire === tC);

  } else {
    // STABLE / MONTER / DESCENDRE
    const energyFilter = (t) => {
      if (t.energie == null) return true;
      if (intention === 'MONTER')    return t.energie >= energie + 1;
      if (intention === 'DESCENDRE') return t.energie <= energie - 1;
      return true;
    };

    // SURPRISE_ONLY_ARTISTS exclus des slots 1 et 2
    const notSurpriseOnly = (t) => !SURPRISE_ONLY_ARTISTS.includes(t.artist);

    confortPool    = eligible.filter(t => inHome(t) && t.couche === 'confort'    && energyFilter(t) && notSurpriseOnly(t));
    decouvertePool = eligible.filter(t => inHome(t) && t.couche === 'decouverte' && energyFilter(t) && notSurpriseOnly(t));
    surprisePool   = eligible.filter(t => inHome(t) && t.couche === 'surprise'   && energyFilter(t));

    // ── MONTER : expansion cross-territoire si pool local trop mince ──────────
    // Quand le territoire courant n'a pas assez de pistes à haute énergie,
    // on emprunte aux territoires de tier supérieur, triées par affinité.
    if (intention === 'MONTER') {
      const currentTier  = TERRITOIRE_ENERGY_TIER[territoire] ?? 2;
      const higherTerrs  = Object.entries(TERRITOIRE_ENERGY_TIER)
        .filter(([terr, tier]) => tier > currentTier)
        .map(([terr]) => terr);

      if (confortPool.length < MONTER_MIN_POOL && higherTerrs.length > 0) {
        let extra = eligible.filter(t =>
          higherTerrs.includes(t.territoire) &&
          t.couche === 'confort' &&
          energyFilter(t) &&
          notSurpriseOnly(t)
        );
        if (extra.length > 0 && currentTrack) {
          extra = extra
            .map(t => ({ t, score: affinityScore(t, currentTrack) }))
            .sort((a, b) => b.score - a.score)
            .map(s => s.t);
        }
        confortPool = [...confortPool, ...extra];
      }

      if (decouvertePool.length < MONTER_MIN_POOL && higherTerrs.length > 0) {
        let extra = eligible.filter(t =>
          higherTerrs.includes(t.territoire) &&
          t.couche === 'decouverte' &&
          energyFilter(t) &&
          notSurpriseOnly(t)
        );
        if (extra.length > 0 && currentTrack) {
          extra = extra
            .map(t => ({ t, score: affinityScore(t, currentTrack) }))
            .sort((a, b) => b.score - a.score)
            .map(s => s.t);
        }
        decouvertePool = [...decouvertePool, ...extra];
      }
    }

    // Fallback ultime si contrainte énergie vide toujours le pool — on reste in-home sans filtre énergie
    if (!confortPool.length)    confortPool    = eligible.filter(t => inHome(t) && t.couche === 'confort'    && notSurpriseOnly(t));
    if (!decouvertePool.length) decouvertePool = eligible.filter(t => inHome(t) && t.couche === 'decouverte' && notSurpriseOnly(t));

    // ── Slot SURPRISE : bridge inter-territoires multi-dimensionnel ──────────
    // Règle T3 → T5 interdite
    const forbiddenBridge = territoire === 'T3' ? ['T5'] : [];

    const bridgeBase = eligible.filter(t =>
      t.territoire !== territoire &&
      !forbiddenBridge.includes(t.territoire) &&
      t.couche === 'surprise' &&
      (bpm == null || t.bpm == null || Math.abs(t.bpm - bpm) < 20) &&
      modesCompatibles(t.mode, mode)
    );

    if (bridgeBase.length > 0 && currentTrack) {
      const scored = bridgeBase
        .map(t => ({ t, score: affinityScore(t, currentTrack) }))
        .sort((a, b) => b.score - a.score);

      const cutoff = Math.max(1, Math.ceil(scored.length / 2));
      surprisePool = scored.slice(0, cutoff).map(s => s.t);
    } else if (bridgeBase.length > 0) {
      surprisePool = bridgeBase;
    } else if (!surprisePool.length) {
      surprisePool = eligible.filter(t => inHome(t) && t.couche === 'surprise');
    }
  }

  const base = diceRoll * 7;
  const confortPick  = pickOne(confortPool,    base + 1);
  const decouvPick   = pickOne(decouvertePool, base + 3);
  const surprisePick = pickOne(surprisePool,   base + 5);

  return [
    { slot: 'confort',    track: confortPick  },
    { slot: 'decouverte', track: decouvPick   },
    { slot: 'surprise',   track: surprisePick },
  ].filter(s => s.track !== null);
}
