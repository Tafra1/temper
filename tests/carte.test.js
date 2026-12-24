import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyCarte, reviveCarte, carnetTracks, plan, progress, setArtist, setTrack, ficheOf, ficheLine, cleanTags, popularity, artistKeyOf,
} from '../lib/carteCore.js';
import { parseMbArtist, parseMbFirstYear } from '../lib/artistFacts.js';
import { clampBatch, runBatch, LIMITS } from '../lib/carteBatch.js';
import { findTrackId } from '../lib/deezerMap.js';

const carnet = { playlists: [
  { id: 'a', name: 'Raï', tracks: [
    { key: 'aicha|khaled', title: 'Aïcha', artist: 'Khaled' },
    { key: 'didi|khaled', title: 'Didi', artist: 'Khaled' },
    { key: 'ya rayah|rachid taha', title: 'Ya Rayah', artist: 'Rachid Taha' }] },
  { id: 'b', name: 'Fourre-tout', tracks: [
    { key: 'aicha|khaled', title: 'Aïcha', artist: 'Khaled' },                    // doublon entre playlists
    { key: 'quimbara|celia cruz', title: 'Quimbara', artist: 'Celia Cruz, Johnny Pacheco' }] },
] };

test('carnet à plat, plan de travail et avancement', () => {
  const tracks = carnetTracks(carnet);
  assert.equal(tracks.length, 4);
  let carte = emptyCarte();
  let todo = plan(carte, tracks);
  assert.deepEqual(todo.dzArtists.map(a => a.name), ['Khaled', 'Rachid Taha', 'Celia Cruz']);   // un artiste une seule fois, premier nom seulement
  assert.equal(todo.mbArtists.length, 3);
  assert.equal(todo.facts.length, 4);
  assert.equal(progress(carte, tracks).done, false);

  carte = setArtist(carte, 'khaled', 'Khaled', { dz: { id: 1, fans: 10, voisins: ['Cheb Mami'] } });
  carte = setArtist(carte, 'khaled', 'Khaled', { mb: { type: 'Person', country: 'DZ', area: 'Algeria', begin: '1960-02-29', tags: ['raï', 'arabic'] } });
  carte = setArtist(carte, 'rachid taha', 'Rachid Taha', { dz: null, mb: null });                 // inconnu : ne sera pas redemandé
  carte = setTrack(carte, 'aicha|khaled', { facts: { bpm: 85, key: 'Gm', meter: null, rank: 716040, gain: -12, edition: 2008 }, year: 1996 });
  todo = plan(carte, tracks);
  assert.deepEqual(todo.dzArtists.map(a => a.name), ['Celia Cruz']);
  assert.deepEqual(todo.mbArtists.map(a => a.name), ['Celia Cruz']);
  assert.equal(todo.facts.length, 3);
  assert.equal(todo.years.length, 3);
  const p = progress(carte, tracks);
  assert.deepEqual(p.artists, { total: 3, voisins: 2, styles: 2 });
  assert.deepEqual(p.tracks, { total: 4, facts: 1, years: 1 });
  assert.deepEqual(reviveCarte(JSON.parse(JSON.stringify(carte))), carte);
  assert.deepEqual(reviveCarte({ v: 0, artists: [] }), emptyCarte());
  // une fiche d'avant la prise en compte du rythme est redemandée
  const old = setTrack(carte, 'didi|khaled', { facts: { bpm: 99, key: null, rank: 1, gain: 0, edition: 1992 } });
  assert.ok(plan(old, tracks).facts.some(t => t.key === 'didi|khaled'));
});

test('fiche d’un titre : complète, partielle, vide', () => {
  let carte = emptyCarte();
  const aicha = { key: 'aicha|khaled', title: 'Aïcha', artist: 'Khaled' };
  assert.equal(ficheOf(carte, aicha).known, false);
  assert.equal(ficheLine(ficheOf(carte, aicha)), '');

  carte = setArtist(carte, 'khaled', 'Khaled', { dz: { id: 1, fans: 10, voisins: ['Cheb Mami', 'Faudel'] }, mb: { type: 'Person', country: 'DZ', area: 'Algeria', begin: '1960-02-29', tags: ['raï', 'arabic', 'worldwide', 'north african'] } });
  carte = setTrack(carte, aicha.key, { facts: { bpm: 85, key: 'Gm', meter: null, rank: 716040, gain: -12, edition: 2008 } });
  let f = ficheOf(carte, aicha);
  assert.deepEqual(f.tags, ['raï', 'arabic', 'north african']);                                   // « worldwide » ne dit rien du style
  assert.equal(f.begin, 1960);
  assert.equal(f.yearIsEdition, true);                                                            // seule l'année de l'édition est connue
  assert.equal(ficheLine(f, c => ({ DZ: 'Algérie' })[c]), 'raï, arabic · Algérie · ≈ 2008 · 85 BPM');

  carte = setTrack(carte, aicha.key, { year: 1996 });
  f = ficheOf(carte, aicha);
  assert.equal(ficheLine(f, c => ({ DZ: 'Algérie' })[c]), 'raï, arabic · Algérie · 1996 · 85 BPM');
  assert.deepEqual(f.voisins, ['Cheb Mami', 'Faudel']);
  assert.equal(popularity(716040), 7);
  assert.equal(popularity(null), null);
  assert.equal(artistKeyOf('Celia Cruz, Johnny Pacheco'), 'celia cruz');
  assert.deepEqual(cleanTags(['Raï', 'raï', 'seen live', '1990s', '', null, 'x'.repeat(40)]), ['raï']);
});

test('lecture des réponses de MusicBrainz', () => {
  const d = { artists: [
    { id: 'x', name: 'Khaled Habib', tags: [] },
    { id: 'y', name: 'Khaled', type: 'Person', country: 'DZ', area: { name: 'Algeria' }, 'life-span': { begin: '1960-02-29' },
      tags: [{ name: 'arabic', count: 2 }, { name: 'raï', count: 5 }, { name: 'bad', count: 0 }] }] };
  assert.deepEqual(parseMbArtist(d, 'Khaled'), { mbid: 'y', name: 'Khaled', type: 'Person', country: 'DZ', area: 'Algeria', begin: '1960-02-29', tags: ['raï', 'arabic'] });
  assert.equal(parseMbArtist({ artists: [{ id: 'z', name: 'Autre' }] }, 'Khaled'), null);
  assert.equal(parseMbArtist({ artists: [{ id: 'z', name: 'Cheb Khaled', aliases: [{ name: 'Khaled' }] }] }, 'Khaled').mbid, 'z');
  assert.equal(parseMbFirstYear({ recordings: [{ 'first-release-date': '2008-01-01' }, { 'first-release-date': '1993' }, {}] }), 1993);
  assert.equal(parseMbFirstYear({ recordings: [] }), null);
});

test('lot serveur : plafonds, voisins, tempo, et une panne ne casse rien', async () => {
  const big = clampBatch({ artists: Array.from({ length: 30 }, (_, i) => `A${i}`), tracks: [{ title: 'T', artist: 'A' }, { title: '', artist: 'A' }, 'x'], mbArtists: ['a', 'b', 'c', 'd', 5] });
  assert.equal(big.artists.length, LIMITS.artists);
  assert.deepEqual(big.tracks, [{ title: 'T', artist: 'A' }]);
  assert.equal(big.mbArtists.length, LIMITS.mbArtists);
  assert.deepEqual(clampBatch(null), { artists: [], mbArtists: [], tracks: [] });

  globalThis.fetch = async (url) => {
    const u = String(url);
    const json = body => ({ ok: true, status: 200, json: async () => body });
    if (u.includes('/search/artist')) {
      if (u.includes('Inconnu')) return json({ data: [] });
      if (u.includes('Panne')) throw new Error('réseau');
      return json({ data: [{ id: 7, name: 'Khaled', nb_fan: 100 }] });
    }
    if (u.includes('/artist/7/related')) return json({ data: [{ id: 8, name: 'Cheb Mami' }, { id: 9, name: 'Faudel' }] });
    if (u.includes('api.deezer.com/search')) return json({ data: [{ id: 55, artist: { name: 'Khaled' } }] });
    if (u.includes('/track/55')) return json({ id: 55, rank: 716040, gain: -12.2, bpm: 170, release_date: '2008-03-01' });
    if (u.includes('api.getsong.co')) return json({ search: { error: 'no result' } });
    throw new Error('appel inattendu ' + u);
  };
  const out = await runBatch(clampBatch({ artists: ['Khaled', 'Inconnu', 'Panne'], tracks: [{ title: 'Aïcha du test', artist: 'Khaled' }] }), { GETSONGBPM_KEY: 'k' });
  assert.deepEqual(out.artists, { Khaled: { id: 7, fans: 100, voisins: ['Cheb Mami', 'Faudel'] }, Inconnu: null, Panne: 'panne' });
  assert.deepEqual(out.tracks[0].facts, { bpm: 85, key: null, meter: null, rank: 716040, gain: -12.2, edition: 2008 });   // 170 compté double → 85 ressenti
});

test('Deezer : la recherche libre rattrape un titre que la recherche stricte manque', async () => {
  const queries = [];
  globalThis.fetch = async (url) => {
    const q = new URL(String(url)).searchParams.get('q');
    queries.push(q);
    const data = q.startsWith('artist:') ? [] : [
      { id: 1, title: 'Aïcha (Live)', artist: { name: 'Autre Artiste' } },
      { id: 2, title: "L'Aventurier (Remasterisé)", artist: { name: 'Indochine' } },
    ];
    return { ok: true, status: 200, json: async () => ({ data }) };
  };
  assert.equal(await findTrackId("L'aventurier - Remasterisé 2010", 'Indochine'), 2);
  assert.deepEqual(queries, ['artist:"Indochine" track:"L\'aventurier"', "Indochine L'aventurier"]);
  assert.equal(await findTrackId('Titre absent', 'Indochine'), null);         // bon artiste, mauvais titre : on ne prend pas au hasard
  assert.equal(await findTrackId('', 'Indochine'), null);
});
