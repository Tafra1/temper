// src/carnet.js — le carnet de la soirée : les playlists Spotify de l'hôte, lues directement
// par l'application et gardées dans le navigateur de la régie. Rien n'en sort.

import { listMyPlaylists, getPlaylistTracks } from './spotify.js';

const STORAGE_KEY = 'dq_carnet_v1';

// Playlists retenues par défaut pour la soirée (comparaison sans accents ni majuscules).
const WANTED = ['no spain', 'le lycee', 'sidi reveillon', 'birthday elephant blanc', 'congiura di tangeri'];

const simple = s => (s || '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function isWanted(name) {
  const n = simple(name);
  return WANTED.some(w => n === w || n.includes(w));
}

export function loadCarnet() {
  try {
    const c = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return c && Array.isArray(c.playlists) ? c : null;
  } catch {
    return null;
  }
}

export function saveCarnet(carnet) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(carnet)); return true; } catch { return false; }
}

export function clearCarnet() {
  localStorage.removeItem(STORAGE_KEY);
}

/** Lit sur Spotify les playlists choisies. onProgress(nom, fait, total) suit l'avancement. */
export async function fetchCarnet(token, chosen, onProgress = () => {}) {
  const playlists = [];
  let done = 0;
  for (const p of chosen) {
    onProgress(p.name, done, chosen.length);
    const tracks = await getPlaylistTracks(token, p.id);
    playlists.push({ id: p.id, name: p.name, tracks });
    done += 1;
  }
  onProgress(null, done, chosen.length);
  return { playlists, loadedAt: Date.now() };
}

export function carnetSize(carnet) {
  return (carnet?.playlists ?? []).reduce((n, p) => n + p.tracks.length, 0);
}

export { listMyPlaylists };
