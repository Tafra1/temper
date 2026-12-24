/**
 * api/health.js — auto-diagnostic de Disquaire.
 *
 * GET /api/health        → vérifie que la clé Anthropic et le modèle répondent, sur un scénario fixe.
 * GET /api/health?s=2    → autre scénario fixe (1 à 4).
 *
 * Sans authentification, donc volontairement bridé : les scénarios sont figés (aucun texte libre)
 * et chaque réponse est gardée dix minutes en mémoire, pour qu'on ne puisse pas s'en servir
 * pour dépenser la clé.
 */

import { clampContext } from '../lib/suggestCore.js';
import { DEFAULT_MODEL } from '../lib/claudeClient.js';
import { suggest } from '../lib/pipeline.js';
import { getsongBpm, deezerBpm, lookupBpm } from '../lib/bpmLookup.js';
import { findArtist, relatedArtists, artistGenres, trackFacts } from '../lib/deezerMap.js';
import { mbArtist, mbFirstYear, wikidataFacts, pause } from '../lib/artistFacts.js';
import { clampBatch, runBatch } from '../lib/carteBatch.js';

export const config = { maxDuration: 30 };

const SCENARIOS = {
  1: { now: '23:30', intention: 'STABLE',
       current: { title: 'Billie Jean', artist: 'Michael Jackson' },
       recent: [{ title: 'Le Freak', artist: 'Chic' }, { title: 'Kiss', artist: 'Prince' }] },
  2: { now: '22:15', intention: 'MONTER',
       current: { title: 'Aïcha', artist: 'Khaled' },
       recent: [{ title: 'Chan Chan', artist: 'Buena Vista Social Club' }, { title: 'Ya Rayah', artist: 'Rachid Taha' }] },
  3: { now: '01:10', intention: 'STABLE',
       current: { title: 'Cola', artist: 'CamelPhat, Elderbrook' },
       recent: [{ title: 'Losing It', artist: 'FISHER' }, { title: 'Opus', artist: 'Eric Prydz' }] },
  4: { now: '20:30', intention: 'STABLE',
       current: { title: 'Chan Chan', artist: 'Buena Vista Social Club' },
       recent: [{ title: 'Sodade', artist: 'Cesária Évora' }] },
};

const PROBE = [
  ['Billie Jean', 'Michael Jackson'], ['One More Time', 'Daft Punk'], ['Losing It', 'FISHER'],
  ['Aïcha', 'Khaled'], ['Didi', 'Khaled'], ['Ya Rayah', 'Rachid Taha'], ['Alf Leila Wa Leila', 'Umm Kulthum'],
  ['Chan Chan', 'Buena Vista Social Club'], ['La Vida Es Un Carnaval', 'Celia Cruz'], ['Danza Kuduro', 'Don Omar'],
  ['Désenchantée', 'Mylène Farmer'], ["L'aventurier", 'Indochine'], ['Hips Don\'t Lie', 'Shakira'], ['Time (You and I)', 'Khruangbin'],
];

// Titres dont on veut connaître l'origine exacte du tempo (?origine=1).
const ORIGINE = [
  ['Ténéré Tàqqàl', 'Tinariwen'], ['Sastanàqqàm', 'Tinariwen'], ['Toumast Tincha', 'Tinariwen'],
  ['Yègellé Tezeta', 'Mulatu Astatke'], ['Yekermo Sew', 'Mulatu Astatke'], ['Tezeta', 'Mulatu Astatke'],
];

// Artistes de sondage pour la carte des voisinages (?voisins=1) : des univers volontairement éloignés.
const ARTISTS = ['Khaled', 'Rachid Taha', 'Cheb Mami', 'Nass El Ghiwane', 'Umm Kulthum', 'Buena Vista Social Club', 'Celia Cruz',
  'Indochine', 'Mylène Farmer', 'Daft Punk', 'Michael Jackson', 'Ricchi E Poveri', 'CamelPhat', 'Khruangbin'];

const TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // scénario → { at, body }

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });

  // GET /api/health?voisins=1 : pour une liste fixe d'artistes, leurs voisins et leurs genres selon Deezer.
  if (req.query?.voisins) {
    const hit = cache.get('voisins');
    if (hit && Date.now() - hit.at < TTL_MS) return res.status(200).json({ ...hit.body, cached: true });
    const rows = [];
    for (let i = 0; i < ARTISTS.length; i += 4) {          // par petits paquets : Deezer limite le débit
      rows.push(...await Promise.all(ARTISTS.slice(i, i + 4).map(async (name) => {
        const artist = await findArtist(name);
        if (!artist) return { artiste: name, trouve: artist === undefined ? 'panne' : false };
        const [voisins, genres] = await Promise.all([relatedArtists(artist.id, 8), artistGenres(artist.id)]);
        return { artiste: name, trouve: artist.name, genres: genres ?? 'panne', voisins: voisins ? voisins.map(v => v.name) : 'panne' };
      })));
    }
    const body = { ok: true, source: 'Deezer', artistes: rows };
    cache.set('voisins', { at: Date.now(), body });
    return res.status(200).json(body);
  }

  // GET /api/health?carte=1 : le lot de fiches que sert /api/carte, sur une demande fixe.
  if (req.query?.carte) {
    const hit = cache.get('carte');
    if (hit && Date.now() - hit.at < TTL_MS) return res.status(200).json({ ...hit.body, cached: true });
    const started = Date.now();
    const out = await runBatch(clampBatch({
      artists: ['Khaled', 'CamelPhat', 'Khruangbin', 'Indochine', 'Celia Cruz', 'Nass El Ghiwane'],
      tracks: [{ title: 'Aïcha', artist: 'Khaled' }, { title: 'Chan Chan', artist: 'Buena Vista Social Club' }, { title: "L'aventurier", artist: 'Indochine' }, { title: 'Cola', artist: 'CamelPhat, Elderbrook' }],
    }));
    const body = { ok: true, ms: Date.now() - started, ...out };
    cache.set('carte', { at: Date.now(), body });
    return res.status(200).json(body);
  }

  // GET /api/health?fiches=1 : ce que MusicBrainz et Wikidata savent d'une liste fixe d'artistes.
  if (req.query?.fiches) {
    const page = Math.max(1, parseInt(req.query.fiches, 10) || 1);
    const names = ARTISTS.slice((page - 1) * 3, page * 3);
    const started = Date.now();
    const hit = cache.get(`fiches${page}`);
    if (hit && Date.now() - hit.at < TTL_MS) return res.status(200).json({ ...hit.body, cached: true });
    const mb = [];
    for (const [i, name] of names.entries()) { if (i) await pause(1050); mb.push(await mbArtist(name)); }   // MusicBrainz : un appel par seconde
    const msMb = Date.now() - started;
    const wd = await wikidataFacts(mb.filter(Boolean).map(a => a.mbid));
    const rows = names.map((name, i) => {
      const a = mb[i];
      if (!a) return { artiste: name, musicbrainz: a === undefined ? 'panne' : false };
      const w = wd === undefined ? 'panne' : wd[a.mbid] ?? null;
      return { artiste: name, type: a.type, pays: a.country, lieu: a.area, debut: a.begin, etiquettes: a.tags, wikidata: w };
    });
    const body = { ok: true, sources: ['MusicBrainz', 'Wikidata'], msMusicBrainz: msMb, msTotal: Date.now() - started, artistes: rows };
    cache.set(`fiches${page}`, { at: Date.now(), body });
    return res.status(200).json(body);
  }

  // GET /api/health?titres=1 : ce que Deezer et MusicBrainz savent d'une liste fixe de titres.
  if (req.query?.titres) {
    const page = Math.max(1, parseInt(req.query.titres, 10) || 1);
    const hit = cache.get(`titres${page}`);
    if (hit && Date.now() - hit.at < TTL_MS) return res.status(200).json({ ...hit.body, cached: true });
    const rows = [];
    for (const [title, artist] of PROBE.slice((page - 1) * 5, page * 5)) {
      const [d, year] = await Promise.all([trackFacts(title, artist), mbFirstYear(title, artist)]);
      rows.push({ titre: title, artiste: artist, deezer: d === undefined ? 'panne' : d, premiereParution: year === undefined ? 'panne' : year });
      await pause(1050);
    }
    const body = { ok: true, sources: ['Deezer', 'MusicBrainz'], titres: rows };
    cache.set(`titres${page}`, { at: Date.now(), body });
    return res.status(200).json(body);
  }

  // GET /api/health?tempo=1 : compare les deux sources de tempo sur une liste fixe de titres.
  // GET /api/health?origine=1 : pour quelques titres fixes, ce que chaque source répond exactement
  // (valeur brute, enregistrement retenu) et le tempo que Disquaire en tire.
  if (req.query?.origine) {
    const hit = cache.get('origine');
    if (hit && Date.now() - hit.at < TTL_MS) return res.status(200).json({ ...hit.body, cached: true });
    const rows = await Promise.all(ORIGINE.map(async ([title, artist]) => {
      const [g, d, kept] = await Promise.all([
        getsongBpm(title, artist, process.env.GETSONGBPM_KEY, { detail: true }), trackFacts(title, artist), lookupBpm(title, artist, process.env.GETSONGBPM_KEY),
      ]);
      return {
        titre: `${title} — ${artist}`,
        getsongbpm: g === undefined ? 'panne' : g && { brut: g.bpm, mesure: g.timeSig, tonalite: g.key, enregistrement: g.matched },
        deezer: d === undefined ? 'panne' : d && { brut: d.bpm, enregistrement: d.matched },
        retenu: kept && { bpm: kept.bpm, source: kept.source, brut: kept.raw, mesure: kept.meter },
      };
    }));
    const body = { ok: true, titres: rows };
    cache.set('origine', { at: Date.now(), body });
    return res.status(200).json(body);
  }

  if (req.query?.tempo) {
    const hit = cache.get('tempo');
    if (hit && Date.now() - hit.at < TTL_MS) return res.status(200).json({ ...hit.body, cached: true });
    const rows = await Promise.all(PROBE.map(async ([title, artist]) => {
      const [a, b] = await Promise.all([getsongBpm(title, artist, process.env.GETSONGBPM_KEY), deezerBpm(title, artist)]);
      const show = r => (r === undefined ? 'panne' : r ? r.bpm : null);
      return { title, artist, getsongbpm: show(a), deezer: show(b) };
    }));
    const body = { ok: true, version: '0.6', probe: rows };
    cache.set('tempo', { at: Date.now(), body });
    return res.status(200).json(body);
  }

  const id = Number(req.query?.s ?? 1);
  const scenario = SCENARIOS[id];
  if (!scenario) return res.status(400).json({ error: 'unknown_scenario' });

  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) {
    return res.status(200).json({ ...hit.body, cached: true });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(200).json({ ok: false, error: 'anthropic_key_missing' });

  const model = process.env.SUGGEST_MODEL || DEFAULT_MODEL;
  const result = await suggest(clampContext(scenario));

  const { status: _status, ok, suggestions, ...rest } = result;
  const body = ok
    ? { ok: true, version: '0.6', ...rest, scenario, suggestions }
    : { ok: false, version: '0.6', model, ...rest };

  if (result.ok) cache.set(id, { at: Date.now(), body });
  return res.status(200).json(body);
}
