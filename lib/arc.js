// lib/arc.js — la trajectoire prévue de la soirée, heure par heure.
// Sert à rédiger la consigne envoyée au cerveau : suivre un choix humain, ou revenir vers le plan.
// Les horaires sont des valeurs de départ, à régler après la première soirée d'essai.

export const DEFAULT_ARC = [
  { from: '18:00', to: '20:30', label: 'apéritif et dîner',
    hint: 'musique de conversation, énergie basse à moyenne, rien qui couvre les voix' },
  { from: '20:30', to: '22:30', label: 'montée',
    hint: "on quitte la table, l'énergie monte par paliers" },
  { from: '22:30', to: '01:00', label: 'piste de danse',
    hint: 'la salle danse, énergie haute, titres fédérateurs entrecoupés de découvertes' },
  { from: '01:00', to: '03:30', label: 'fin de nuit',
    hint: 'énergie encore soutenue puis redescente, sons plus enveloppants' },
];

// Nombre de morceaux pendant lesquels on suit la direction donnée par un humain avant de revenir au plan.
export const FOLLOW_TRACKS = 2;

function minutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Phase de la soirée à une heure donnée ('23:40'), ou null en dehors de la soirée. */
export function phaseAt(now, arc = DEFAULT_ARC) {
  if (!/^\d{1,2}:\d{2}$/.test(now ?? '')) return null;
  const t = minutes(now);
  for (const p of arc) {
    const a = minutes(p.from);
    const b = minutes(p.to);
    const inside = a <= b ? (t >= a && t < b) : (t >= a || t < b);   // tranche à cheval sur minuit
    if (inside) return p;
  }
  return null;
}

/**
 * Consigne pour le cerveau.
 * @param now     heure 'HH:MM'
 * @param streak  morceaux automatiques enchaînés depuis le dernier choix humain
 * @param humanLed  true si le point de départ a été choisi par quelqu'un (invité, hôte, copilote)
 * @param stay    true si la régie a demandé « on reste là-dessus »
 * @param intention  'STABLE' | 'MONTER' | 'DESCENDRE' : l'intention décide alors seule du tempo et de
 *                   l'énergie ; le moment de la soirée n'oriente plus que la couleur des morceaux.
 */
export function buildNote({ now, streak = 0, humanLed = false, stay = false, intention = null, arc = DEFAULT_ARC } = {}) {
  const phase = phaseAt(now, arc);
  if (stay) {
    return "La régie demande de rester sur cette ambiance : reste dans l'univers du point de départ.";
  }
  if (humanLed && streak < FOLLOW_TRACKS) {
    return "Ce point de départ vient d'être choisi par quelqu'un dans la salle : suis sa direction, reste dans son univers.";
  }
  if (phase && ['STABLE', 'MONTER', 'DESCENDRE'].includes(intention)) {
    return `Moment de la soirée : ${phase.label}. L'intention prime sur le plan de la soirée : elle seule décide du tempo et de l'énergie. Le moment de la soirée ne sert qu'à orienter la couleur des morceaux.`;
  }
  if (phase) {
    return `Moment de la soirée : ${phase.label} (${phase.hint}). Si le point de départ s'en écarte, reviens-y en douceur, en un ou deux morceaux.`;
  }
  return null;
}
