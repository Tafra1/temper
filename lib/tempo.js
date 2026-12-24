// lib/tempo.js — le tempo comme indicateur objectif des intentions. Logique pure, testable.
//
// « Monter » et « Descendre » ne sont plus laissés à l'appréciation du cerveau : chaque intention
// définit une fourchette de BPM à partir du tempo mesuré du point de départ, et les candidats
// sont classés selon qu'ils y tombent ou non.

// Pas par morceau, en BPM. La toute première version (Temper v0.1) récompensait une hausse
// de 10 BPM au plus : on garde ce plafond, avec un plancher pour que la montée s'entende.
export const STEP_MIN = 3;
export const STEP_MAX = 10;
export const STABLE_SPAN = 5;

/**
 * Fourchette de tempo visée pour une intention, ou null si le tempo de départ est inconnu.
 * En « Stable », la fourchette se centre sur un repère (anchor) quand il existe : le tempo du moment
 * où l'on s'est mis en Stable. Sans repère, elle se recentrerait à chaque morceau sur le précédent
 * et le tempo dériverait de proche en proche.
 */
export function targetWindow(intention, bpm, { anchor = null } = {}) {
  if (intention === 'STABLE' && Number.isFinite(anchor)) return { min: anchor - STABLE_SPAN, max: anchor + STABLE_SPAN };
  if (!Number.isFinite(bpm)) return null;
  if (intention === 'MONTER') return { min: bpm + STEP_MIN, max: bpm + STEP_MAX };
  if (intention === 'DESCENDRE') return { min: bpm - STEP_MAX, max: bpm - STEP_MIN };
  if (intention === 'STABLE') return { min: bpm - STABLE_SPAN, max: bpm + STABLE_SPAN };
  return null;                                          // SURPRENDRE : pas de contrainte de tempo
}

export function inWindow(bpm, window) {
  return !!window && Number.isFinite(bpm) && bpm >= window.min && bpm <= window.max;
}

/** Écart d'un tempo à la fourchette (0 s'il est dedans). */
export function distance(bpm, window) {
  if (!window || !Number.isFinite(bpm)) return Infinity;
  if (bpm < window.min) return window.min - bpm;
  if (bpm > window.max) return bpm - window.max;
  return 0;
}

/**
 * Ramène un tempo dans la plage « ressentie ». Les bases de tempos comptent parfois un morceau
 * en double (Aïcha annoncée à 170 BPM pour un tempo ressenti de 85) ou, plus rarement, en moitié.
 * Au-delà de 160 on divise par deux, en dessous de 60 on double.
 */
export function feltTempo(bpm, meter = null) {
  if (!Number.isFinite(bpm)) return null;
  // Rythme ternaire (3/4, 6/8, 12/8) annoncé rapide : la base a compté la petite pulsation. Le
  // balancement qu'on ressent en vaut les deux tiers (134 en 3/4 se danse comme 89).
  const v = isTernary(meter) && bpm >= 100 ? (bpm * 2) / 3 : bpm;
  if (v >= 160) return Math.round(v / 2);
  if (v < 60) return Math.round(v * 2);
  return Math.round(v);
}

/** Vrai pour une mesure ternaire : « 3/4 », « 6/8 », « 9/8 », « 12/8 ». */
export function isTernary(meter) {
  const m = /^\s*(\d+)\s*\/\s*\d+\s*$/.exec(meter ?? '');
  return !!m && [3, 6, 9, 12].includes(Number(m[1]));
}
const meterKnown = meter => /^\s*\d+\s*\/\s*\d+\s*$/.test(meter ?? '');

/** Tempo plausible ? Écarte les valeurs aberrantes et les chaînes vides. */
export function parseTempo(v) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) && n >= 40 && n <= 220 ? Math.round(n) : null;
}

/**
 * Classe les candidats d'un emplacement : d'abord ceux dont le tempo MESURÉ est dans la fourchette,
 * puis ceux dont le tempo ESTIMÉ y est, puis les autres, du plus proche au plus éloigné.
 * Chaque candidat reçoit : bpm, bpmSource ('mesure' | 'estimation' | null), onTarget.
 * Sans fourchette (tempo de départ inconnu, ou SURPRENDRE), l'ordre du cerveau est conservé.
 * Un candidat dont le rythme (binaire ou ternaire) diffère de celui du point de départ passe après les
 * autres et n'est pas « dans la cible », même à tempo égal : l'enchaînement boite.
 */
export function rankByTempo(candidates, window, { baseMeter = null } = {}) {
  const tagged = candidates.map((c, index) => {
    const measured = parseTempo(c.measuredBpm);
    const estimated = parseTempo(c.bpm);
    const bpm = measured ?? estimated;
    const { measuredBpm: _m, measuredMeter: meter = null, ...rest } = c;
    const clash = !!window && meterKnown(baseMeter) && meterKnown(meter) && isTernary(baseMeter) !== isTernary(meter);
    return {
      ...rest,
      bpm,
      meter: meter ?? null,
      meterClash: clash,
      bpmSource: measured != null ? 'mesure' : estimated != null ? 'estimation' : null,
      onTarget: window ? inWindow(bpm, window) && !clash : null,
      _index: index,
      _rank: !window ? 0
        : clash ? 3
        : inWindow(measured, window) ? 0
        : measured == null && inWindow(estimated, window) ? 1
        : 2,
      _dist: window ? distance(bpm, window) : 0,
    };
  });
  tagged.sort((a, b) => a._rank - b._rank || a._dist - b._dist || a._index - b._index);
  return tagged.map(({ _index, _rank, _dist, ...c }) => c);
}
