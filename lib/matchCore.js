// lib/matchCore.js — le morceau trouvé sur Spotify est-il bien celui qu'on cherchait ? Logique pure.
// Une recherche renvoie toujours quelque chose ; sans cette vérification, un titre introuvable était
// remplacé en silence par un morceau sans rapport, qui partait ensuite dans la liste d'attente.

const words = s => (s ?? '').toString().normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const bareTitle = t => (t ?? '').toString().replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\s[-–—]\s.*$/, ' ').replace(/\sfeat\.?\s.*$/i, ' ');
const artistsOf = a => (a ?? '').toString().split(/,|;|&|\sfeat\.?\s|\sfeaturing\s|\sft\.?\s|\sx\s|\set\s|\sy\s|\sand\s/i).map(words).filter(Boolean);

/** Vrai si l'un contient l'autre en mots entiers, le plus court faisant au moins `min` caractères. */
function wholeWords(a, b, min) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= min && ` ${long} `.includes(` ${short} `);
}

/** Même artiste : noms identiques, ou l'un contenu dans l'autre en mots entiers (« Khaled » / « Cheb Khaled »). */
export function sameArtist(foundNames, wanted) {
  const want = artistsOf(wanted);
  const found = (Array.isArray(foundNames) ? foundNames : [foundNames]).flatMap(artistsOf);
  return want.some(w => found.some(f => wholeWords(f, w, 4)));
}

/** Même titre, aux mentions près (« Remasterisé », « Live », « feat. »). */
export function sameTitle(found, wanted) {
  const f = words(bareTitle(found));
  const w = words(bareTitle(wanted));
  if (!f || !w) return false;
  if (f === w) return true;
  const [short, long] = f.length <= w.length ? [f, w] : [w, f];
  return short.length >= 4 && long.startsWith(`${short} `);
}

/** Le résultat de recherche { name, artists: [{ name }] } correspond-il au titre et à l'artiste demandés ? */
export function matchesProposal(item, title, artist) {
  return sameTitle(item?.name, title) && sameArtist((item?.artists ?? []).map(a => a?.name), artist);
}
