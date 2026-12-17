// src/brain.js — côté navigateur : mémoire de la soirée et appel au cerveau (/api/suggest).
// L'ancien moteur par catalogue (engine.js) reste en place et sert de secours.

import { SLOTS, trackKey } from '../lib/suggestCore.js';

// ── Mémoire de la soirée (remise à zéro au rechargement de la page) ─────────
const played = [];             // [{ title, artist, key, at }]
const proposed = new Map();    // key → { title, artist }

/** À appeler chaque fois que Spotify signale un nouveau morceau en lecture. */
export function recordPlayed(title, artist) {
  if (!title || !artist) return;
  const key = trackKey(title, artist);
  if (played.length && played[played.length - 1].key === key) return;
  played.push({ title, artist, key, at: Date.now() });
}

export function getPlayed() {
  return played.map(({ title, artist }) => ({ title, artist }));
}

export function resetMemory() {
  played.length = 0;
  proposed.clear();
}

function hhmm(d = new Date()) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Construit le corps de la requête à partir de la mémoire. Fonction pure, testable.
 * @param current   le point de départ : le morceau en cours, ou le dernier choix humain de la liste
 * @param upcoming  ce qui est déjà prévu avant ce point de départ (liste d'attente), dans l'ordre
 * @param note      consigne de la régie (suivre un choix, revenir vers le plan de la soirée)
 */
export function buildRequest({ current, intention, excludedArtists = [], upcoming = [], note = null, now = hhmm() }) {
  const currentKey = current ? trackKey(current.title, current.artist) : null;
  const path = [...getPlayed(), ...upcoming.map(({ title, artist }) => ({ title, artist }))];
  const before = path.filter(t => trackKey(t.title, t.artist) !== currentKey);
  return {
    now,
    intention,
    current: current ? { title: current.title, artist: current.artist } : null,
    recent: before.slice(-12),
    played: before,
    avoid: [...proposed.values()].slice(-80),
    excludedArtists: [...excludedArtists],
    note,
  };
}

function toTrack(candidate, slot) {
  return {
    id: `b:${trackKey(candidate.title, candidate.artist)}`,
    title: candidate.title,
    artist: candidate.artist,
    why: candidate.why ?? null,
    bpm: candidate.bpm ?? null,
    bpmSource: candidate.bpmSource ?? null,
    onTarget: candidate.onTarget ?? null,
    slot,
    source: 'claude',
  };
}

/**
 * Demande trois emplacements au cerveau.
 * @returns {{confort: object[], decouverte: object[], surprise: object[]}}
 * @throws en cas d'échec : l'appelant bascule alors sur le catalogue de secours.
 */
export async function fetchSuggestions({ token, current, intention, excludedArtists, upcoming, note, signal }) {
  const res = await fetch('/api/suggest', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(buildRequest({ current, intention, excludedArtists, upcoming, note })),
  });
  if (!res.ok) {
    let code = `http_${res.status}`;
    try { code = (await res.json())?.error ?? code; } catch { /* corps illisible : on garde le code HTTP */ }
    throw new Error(code);
  }
  const data = await res.json();
  const out = {};
  for (const slot of SLOTS) {
    out[slot] = (data?.suggestions?.[slot] ?? []).map(c => toTrack(c, slot));
    for (const t of out[slot]) proposed.set(t.id, { title: t.title, artist: t.artist });
  }
  out.tempo = data?.tempo ?? null;      // { current, key, window } : tempo mesuré du point de départ et fourchette visée
  return out;
}

/** Pour chaque emplacement, le premier candidat qui n'a pas été déclaré introuvable sur Spotify. */
export function visibleSuggestions(result, unavailableIds = new Set()) {
  if (!result) return [];
  const out = [];
  for (const slot of SLOTS) {
    const track = (result[slot] ?? []).find(t => !unavailableIds.has(t.id));
    if (track) out.push({ slot, track });
  }
  return out;
}
