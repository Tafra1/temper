// lib/deezerMap.js — le voisinage des artistes, d'après Deezer (API publique, sans clé).
// Sert à dessiner la carte musicale sans passer par un modèle d'IA : pour un artiste, Deezer donne
// la liste des artistes que ses auditeurs écoutent aussi, et le genre de ses albums.

const BASE = 'https://api.deezer.com';

async function getJson(url, timeoutMs = 5000, retry = true) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: controller.signal });
    if (!r.ok) return undefined;
    const d = await r.json();
    if (d?.error?.code === 4 && retry) {                // quota Deezer (50 appels par 5 secondes) : on attend, une fois
      await new Promise(resolve => setTimeout(resolve, 1500));
      return getJson(url, timeoutMs, false);
    }
    return d?.error ? undefined : d;
  } catch {
    return undefined;                                   // panne ou délai dépassé
  } finally {
    clearTimeout(timer);
  }
}

const simple = s => (s ?? '').toString().normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** L'artiste Deezer qui porte ce nom : { id, name, fans }, null s'il est inconnu, undefined en cas de panne. */
export async function findArtist(name) {
  const d = await getJson(`${BASE}/search/artist?${new URLSearchParams({ q: name, limit: '5' })}`);
  if (d === undefined) return undefined;
  const want = simple(name);
  const list = Array.isArray(d.data) ? d.data : [];
  const hit = list.find(a => simple(a?.name) === want) ?? list.find(a => simple(a?.name).includes(want) || want.includes(simple(a?.name)));
  return hit ? { id: hit.id, name: hit.name, fans: hit.nb_fan ?? null } : null;
}

/** Les artistes voisins : [{ id, name, fans }], du plus proche au moins proche selon Deezer. */
export async function relatedArtists(id, limit = 10) {
  const d = await getJson(`${BASE}/artist/${id}/related?limit=${limit}`);
  if (d === undefined) return undefined;
  return (Array.isArray(d.data) ? d.data : []).map(a => ({ id: a.id, name: a.name, fans: a.nb_fan ?? null }));
}

/** Les genres de l'artiste, lus sur l'album de son titre le plus écouté : ['Raï', 'Musique arabe']. */
export async function artistGenres(id) {
  const top = await getJson(`${BASE}/artist/${id}/top?limit=1`);
  const albumId = top?.data?.[0]?.album?.id;
  if (!albumId) return top === undefined ? undefined : [];
  const album = await getJson(`${BASE}/album/${albumId}`);
  if (album === undefined) return undefined;
  return (album?.genres?.data ?? []).map(g => g.name).filter(Boolean);
}

const bare = t => (t ?? '').toString().replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\s[-–—]\s.*$/, ' ').replace(/\s+/g, ' ').trim();

/**
 * Le titre chez Deezer : son identifiant, null s'il est inconnu, undefined en cas de panne.
 * La recherche stricte (artiste et titre exacts) échoue souvent sur un accent ou une apostrophe :
 * on retente alors en recherche libre, en vérifiant que l'artiste et le titre correspondent bien.
 */
export async function findTrackId(title, artist) {
  const wantArtist = simple(artist);
  const wantTitle = simple(bare(title));
  if (!wantArtist || !wantTitle) return null;
  const sameArtist = t => { const a = simple(t?.artist?.name); return !!a && (a.includes(wantArtist) || wantArtist.includes(a)); };
  const sameTitle = t => { const x = simple(bare(t?.title)); return !!x && (x === wantTitle || x.startsWith(wantTitle) || wantTitle.startsWith(x)); };

  const strict = await getJson(`${BASE}/search?${new URLSearchParams({ q: `artist:"${artist}" track:"${bare(title)}"`, limit: '5' })}`);
  if (strict === undefined) return undefined;
  const hit = (strict.data ?? []).find(sameArtist);
  if (hit) return hit.id;
  const loose = await getJson(`${BASE}/search?${new URLSearchParams({ q: `${artist} ${bare(title)}`, limit: '10' })}`);
  if (loose === undefined) return undefined;
  return (loose.data ?? []).find(t => sameArtist(t) && sameTitle(t))?.id ?? null;
}

/** Fiche Deezer d'un titre : { rank, gain, bpm, year }, null s'il est inconnu, undefined en cas de panne. */
export async function trackFacts(title, artist) {
  const id = await findTrackId(title, artist);
  if (!id) return id;
  const t = await getJson(`${BASE}/track/${id}`);
  if (t === undefined) return undefined;
  return { rank: t.rank ?? null, gain: t.gain ?? null, bpm: t.bpm || null, year: parseInt((t.release_date ?? '').slice(0, 4), 10) || null, matched: `${t.title} — ${t.artist?.name ?? '?'}` };
}
