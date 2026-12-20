// lib/autopilot.js — quelle proposition le pilote automatique retient. Logique pure, testable.

import { distance } from './tempo.js';

/**
 * @param slots     [{ slot: 'confort' | 'decouverte' | 'surprise', track }] : une proposition par emplacement
 * @param intention 'STABLE' | 'MONTER' | 'DESCENDRE' | 'SURPRENDRE'
 * @param window    fourchette de tempo visée { min, max }, ou null si elle est inconnue
 * @param rand      tirage entre 0 et 1 (injectable pour les tests)
 *
 * Règles :
 *  · « Surprendre » : la surprise d'abord.
 *  · Sinon, confort d'abord 6 fois sur 10, découverte d'abord 4 fois sur 10.
 *  · On retient la première des deux qui tombe dans la fourchette de tempo.
 *  · Si aucune n'y tombe, on retient celle dont le tempo en est le plus proche : jamais la surprise,
 *    dont le tempo n'est pas contrôlé, tant qu'une des deux autres existe.
 */
export function pickAuto(slots, intention, window = null, rand = Math.random) {
  const by = {};
  for (const s of slots ?? []) if (s?.track && !by[s.slot]) by[s.slot] = s;
  if (intention === 'SURPRENDRE') return by.surprise ?? by.decouverte ?? by.confort ?? null;

  const order = rand() < 0.6 ? ['confort', 'decouverte'] : ['decouverte', 'confort'];
  const main = order.map(slot => by[slot]).filter(Boolean);
  if (!main.length) return by.surprise ?? null;
  if (!window) return main[0];

  const onTarget = main.find(o => o.track.onTarget === true);
  if (onTarget) return onTarget;
  const known = main.filter(o => Number.isFinite(o.track.bpm));
  if (!known.length) return main[0];
  return known.reduce((best, o) => (distance(o.track.bpm, window) < distance(best.track.bpm, window) ? o : best));
}
