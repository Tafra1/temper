// lib/queueCore.js — la liste d'attente de Disquaire. Logique pure, sans réseau ni interface.
//
// Pourquoi une liste à nous plutôt que la file de Spotify : Spotify permet d'ajouter un titre
// à sa file et de la lire, mais pas d'en retirer un titre ni de la réordonner. Disquaire garde
// donc sa propre liste, et ne confie à Spotify qu'un morceau à la fois, au dernier moment.
//
// Vocabulaire :
//   items    ce qui est prévu, dans l'ordre. Les choix humains d'abord ; au plus une proposition
//            automatique (« auto »), toujours en dernier.
//   pending  ce qui a déjà été transmis à la file de Spotify et n'a pas encore commencé.
//            Un élément « stale » (périmé) sera sauté dès qu'il démarre.
//   streak   nombre de morceaux automatiques enchaînés depuis le dernier choix humain.

let counter = 0;
function newId() {
  counter += 1;
  return `q${Date.now().toString(36)}${counter.toString(36)}`;
}

export function emptyQueue() {
  return { items: [], pending: [], streak: 0 };
}

/** Répare un état relu depuis le stockage local (ou vide s'il est illisible). */
export function reviveQueue(raw) {
  const ok = t => t && typeof t === 'object' && t.key && t.uri && t.title;
  if (!raw || typeof raw !== 'object') return emptyQueue();
  return {
    items: (Array.isArray(raw.items) ? raw.items : []).filter(ok),
    pending: [],                    // après un rechargement, on ne sait plus ce que Spotify a en file
    streak: Number.isInteger(raw.streak) ? raw.streak : 0,
  };
}

const humans = q => q.items.filter(i => i.source === 'human');
const knows = (q, key) => q.items.some(i => i.key === key) || q.pending.some(i => i.key === key && !i.stale);

/** Dernier choix humain de la liste : c'est après lui qu'on cherche la suite. */
export function humanTail(q) {
  const h = humans(q);
  return h.length ? h[h.length - 1] : null;
}

export function autoItem(q) {
  return q.items.find(i => i.source === 'auto') ?? null;
}

/** Y a-t-il déjà, dans la file de Spotify, un morceau valable qui jouera juste après ? */
export function hasValidPending(q) {
  return q.pending.some(i => !i.stale);
}

/** Faut-il demander une proposition automatique ? (rien de prévu, rien de transmis) */
export function needsAutoFill(q) {
  return q.items.length === 0 && !hasValidPending(q);
}

/**
 * Ajoute un choix humain. position : 'end' (à la suite) ou 'next' (jouera juste après le morceau en cours).
 * Un choix humain chasse la proposition automatique : elle avait été calculée pour un autre enchaînement.
 */
export function addHuman(q, track, { position = 'end', addedBy = 'Régie' } = {}) {
  if (!track?.key || !track?.uri) return q;
  const kept = humans(q);
  if (kept.some(i => i.key === track.key) || q.pending.some(i => i.key === track.key && !i.stale)) return q;
  const item = {
    id: newId(), key: track.key, title: track.title, artist: track.artist, uri: track.uri,
    image: track.image ?? null, durationMs: track.durationMs ?? null,
    bpm: track.bpm ?? null, bpmSource: track.bpmSource ?? null,
    source: 'human', addedBy, why: track.why ?? null,
  };
  const items = position === 'next' ? [item, ...kept] : [...kept, item];
  return { ...q, items };
}

/** Pose (ou retire, avec null) la proposition automatique en fin de liste. */
export function setAuto(q, track) {
  const kept = humans(q);
  if (!track) return { ...q, items: kept };
  if (!track.key || !track.uri || knows({ ...q, items: kept }, track.key)) return { ...q, items: kept };
  const item = {
    id: newId(), key: track.key, title: track.title, artist: track.artist, uri: track.uri,
    image: track.image ?? null, durationMs: track.durationMs ?? null,
    bpm: track.bpm ?? null, bpmSource: track.bpmSource ?? null,
    source: 'auto', addedBy: 'Disquaire', why: track.why ?? null, slot: track.slot ?? null, proposed: track.proposed ?? null,
  };
  return { ...q, items: [...kept, item] };
}

export function removeItem(q, id) {
  return { ...q, items: q.items.filter(i => i.id !== id) };
}

/** Monte (delta = -1) ou descend (delta = +1) un choix humain. La proposition automatique reste en dernier. */
export function moveItem(q, id, delta) {
  const h = humans(q);
  const from = h.findIndex(i => i.id === id);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= h.length) return q;
  const next = [...h];
  [next[from], next[to]] = [next[to], next[from]];
  const auto = autoItem(q);
  return { ...q, items: auto ? [...next, auto] : next };
}

/**
 * Sort la tête de liste pour la transmettre à Spotify.
 * @returns {{queue, item}} item vaut null s'il n'y a rien à transmettre.
 */
export function takeHead(q) {
  if (!q.items.length) return { queue: q, item: null };
  const [item, ...rest] = q.items;
  return { queue: { ...q, items: rest, pending: [...q.pending, { ...item, stale: false }] }, item };
}

/** Annule un takeHead dont l'envoi à Spotify a échoué : le morceau revient en tête de liste. */
export function restoreHead(q, item) {
  if (!item) return q;
  const { stale: _stale, ...clean } = item;
  return {
    ...q,
    pending: q.pending.filter(i => i.id !== item.id),
    items: [clean, ...q.items.filter(i => i.id !== item.id)],
  };
}

/**
 * À appeler quand Spotify commence un nouveau morceau.
 * @returns {{queue, event}} event.type :
 *   'delivered'  c'est le morceau que nous avions transmis (event.item)
 *   'skip'       c'est un morceau transmis devenu périmé : il faut le sauter
 *   'external'   quelqu'un a lancé autre chose (un invité, ou Spotify de lui-même)
 */
export function onTrackStarted(q, key) {
  const index = q.pending.findIndex(i => i.key === key);

  if (index !== -1) {
    const item = q.pending[index];
    const pending = q.pending.slice(index + 1);        // ce qui précédait a forcément été joué ou sauté
    if (item.stale) return { queue: { ...q, pending }, event: { type: 'skip', item } };
    const streak = item.source === 'human' ? 0 : q.streak + 1;
    return { queue: { ...q, pending, streak }, event: { type: 'delivered', item } };
  }

  // Morceau inattendu : la direction a changé. Les propositions automatiques, en liste ou déjà
  // transmises, ne valent plus ; les choix humains restent prévus.
  return {
    queue: {
      items: humans(q),
      pending: q.pending.map(i => (i.source === 'auto' ? { ...i, stale: true } : i)),
      streak: 0,
    },
    event: { type: 'external' },
  };
}
