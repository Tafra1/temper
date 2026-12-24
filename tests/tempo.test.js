import test from 'node:test';
import assert from 'node:assert/strict';
import { isTernary, targetWindow, inWindow, distance, parseTempo, rankByTempo, feltTempo } from '../lib/tempo.js';
import { cleanTitle, firstArtist, pickResult, lookupBpm } from '../lib/bpmLookup.js';
import { suggest } from '../lib/pipeline.js';
import { clampContext, buildUserPrompt, sanitizeSuggestions } from '../lib/suggestCore.js';

test('fourchettes de tempo par intention', () => {
  assert.deepEqual(targetWindow('MONTER', 80), { min: 83, max: 90 });
  assert.deepEqual(targetWindow('DESCENDRE', 120), { min: 110, max: 117 });
  assert.deepEqual(targetWindow('STABLE', 100), { min: 95, max: 105 });
  assert.equal(targetWindow('SURPRENDRE', 100), null);
  assert.equal(targetWindow('MONTER', null), null);
  assert.equal(inWindow(86, { min: 83, max: 90 }), true);
  assert.equal(inWindow(null, { min: 83, max: 90 }), false);
  assert.equal(distance(80, { min: 83, max: 90 }), 3);
  assert.equal(distance(96, { min: 83, max: 90 }), 6);
  assert.equal(parseTempo('116'), 116);
  assert.equal(parseTempo(''), null);
  assert.equal(parseTempo(0), null);
  assert.equal(parseTempo(999), null);
});

test('de 80 à 132 BPM en « Monter » : entre 6 et 18 morceaux, jamais un saut', () => {
  for (const [step, expected] of [[10, 6], [3, 18]]) {
    let bpm = 80, n = 0;
    while (bpm < 132) { const w = targetWindow('MONTER', bpm); bpm = step === 10 ? w.max : w.min; n += 1; }
    assert.equal(n, expected);
  }
});

test('classement : tempo mesuré dans la fourchette d’abord, puis estimé, puis le plus proche', () => {
  const window = { min: 119, max: 126 };
  const ranked = rankByTempo([
    { title: 'A', bpm: 122 },                         // estimé dans la cible, non mesuré
    { title: 'B', bpm: 121, measuredBpm: 98 },        // le cerveau se trompait : mesuré hors cible
    { title: 'C', bpm: 110, measuredBpm: 124 },       // mesuré dans la cible
    { title: 'D' },                                   // aucun tempo
    { title: 'E', bpm: 128, measuredBpm: 128 },       // mesuré, 2 BPM au-dessus
  ], window);
  assert.deepEqual(ranked.map(c => c.title), ['C', 'A', 'E', 'B', 'D']);
  assert.deepEqual(ranked.map(c => [c.bpm, c.bpmSource, c.onTarget]), [
    [124, 'mesure', true], [122, 'estimation', true], [128, 'mesure', false], [98, 'mesure', false], [null, null, false],
  ]);
  assert.equal(ranked[0].measuredBpm, undefined);
  const free = rankByTempo([{ title: 'X', bpm: 90 }, { title: 'Y', measuredBpm: 140 }], null);
  assert.deepEqual(free.map(c => [c.title, c.onTarget]), [['X', null], ['Y', null]]);   // sans fourchette : ordre conservé
});

test('lecture de la réponse GetSongBPM', () => {
  assert.equal(cleanTitle('Billie Jean - 2008 Remaster (Single Version) feat. X'), 'Billie Jean');
  assert.equal(firstArtist('CamelPhat, Elderbrook'), 'CamelPhat');
  const data = { search: [
    { title: 'Immortal Megamix: Billie Jean', artist: { name: 'Michael Jackson' }, tempo: '124', key_of: 'F♯m' },
    { title: 'Billie Jean', artist: { name: 'Quelqu’un d’autre' }, tempo: '100' },
    { title: 'Billie Jean', artist: { name: 'Michael Jackson' }, tempo: '116', key_of: 'F♯m' },
  ] };
  assert.deepEqual(pickResult(data, 'Billie Jean - Remastered', 'Michael Jackson'), { bpm: 116, key: 'F♯m' });
  assert.equal(pickResult({ search: { error: 'no result' } }, 'X', 'Y'), null);
  assert.equal(pickResult(null, 'X', 'Y'), null);
});

test('lookupBpm : sans clé pas d’appel ; une panne ne casse rien', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('réseau'); };
  assert.equal(await lookupBpm('Titre unique 1', 'Artiste', ''), null);
  assert.equal(calls, 1);                               // sans clé GetSongBPM, seul Deezer est interrogé
  assert.equal(await lookupBpm('Titre unique 2', 'Artiste', 'cle'), null);
  assert.equal(calls, 3);                               // puis GetSongBPM et Deezer, tous deux en panne
});

test('chaîne complète : tempo mesuré, fourchette transmise au cerveau, candidats classés', async () => {
  const tempos = { 'kiss': 111, 'let s groove': 125, 'uptown funk': 115, 'get lucky': 116, 'billie jean': 116 };
  let prompt = '';
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('api.getsong.co')) {
      const lookup = new URL(u).searchParams.get('lookup');
      const title = lookup.match(/^song:(.+) artist:/)[1];
      const artist = lookup.match(/artist:(.+)$/)[1];
      const bpm = tempos[title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()];
      return { ok: true, json: async () => ({ search: bpm ? [{ title, artist: { name: artist }, tempo: String(bpm), key_of: 'Am' }] : { error: 'no result' } }) };
    }
    if (u.includes('api.deezer.com')) return { ok: true, json: async () => ({ data: [] }) };
    if (u.includes('api.anthropic.com')) {
      prompt = JSON.parse(init.body).messages[0].content;
      return { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({
        confort: [
          { title: 'Kiss', artist: 'Prince', bpm: 122, why: 'estimé dans la cible, mesuré en dessous' },
          { title: 'Uptown Funk', artist: 'Mark Ronson', bpm: 115, why: 'trop lent' },
          { title: "Let's Groove", artist: 'Earth, Wind & Fire', bpm: 125, why: 'dans la cible' },
        ],
        decouverte: [{ title: 'Inconnu au bataillon', artist: 'Personne', bpm: 121, why: 'non mesurable' }],
        surprise: [{ title: 'Get Lucky', artist: 'Daft Punk', bpm: 116, why: 'pont' }],
      }) }] }) };
    }
    throw new Error('appel inattendu ' + u);
  };
  const ctx = clampContext({ now: '23:30', intention: 'MONTER', current: { title: 'Billie Jean', artist: 'Michael Jackson' } });
  const out = await suggest(ctx, { ANTHROPIC_API_KEY: 'k', GETSONGBPM_KEY: 'g' });
  assert.equal(out.ok, true);
  assert.deepEqual(out.tempo, { current: 116, key: 'Am', source: 'GetSongBPM', window: { min: 119, max: 126 }, anchor: null, meter: null, raw: 116 });
  assert.match(prompt, /Tempo mesuré du point de départ : 116 BPM/);
  assert.match(prompt, /un peu plus rapides/);
  assert.doesNotMatch(prompt, /119|126/);               // la fourchette exacte n'est pas dictée au cerveau
  assert.deepEqual(out.suggestions.confort.map(c => [c.title, c.bpm, c.bpmSource, c.onTarget]), [
    ["Let's Groove", 125, 'mesure', true], ['Uptown Funk', 115, 'mesure', false], ['Kiss', 111, 'mesure', false],
  ]);
  assert.deepEqual(out.suggestions.decouverte.map(c => [c.bpm, c.bpmSource, c.onTarget]), [[121, 'estimation', true]]);
  assert.equal(out.suggestions.surprise[0].onTarget, null);          // la surprise n'est pas contrainte par le tempo
  assert.equal(out.suggestions.surprise[0].bpm, 116);

  // Point de départ inconnu des deux services : pas de fourchette, l'ordre du cerveau est conservé.
  const unknown = clampContext({ intention: 'MONTER', current: { title: 'Morceau jamais mesuré', artist: 'Inconnu' } });
  const plain = await suggest(unknown, { ANTHROPIC_API_KEY: 'k', GETSONGBPM_KEY: 'g' });
  assert.equal(plain.tempo.current, null);
  assert.equal(plain.tempo.window, null);
  assert.equal(plain.suggestions.confort[0].title, 'Kiss');
  assert.equal(plain.suggestions.confort[0].onTarget, null);
  assert.equal(out.suggestions.confort.find(c => c.title === 'Kiss').estimate, 122);   // l'estimation reste visible à côté de la mesure
});

test('le prompt ne parle de tempo que s’il est connu', () => {
  const ctx = clampContext({ intention: 'MONTER', current: { title: 'X', artist: 'Y' } });
  assert.doesNotMatch(buildUserPrompt(ctx), /Tempo mesuré/);
});

test('tempo ressenti : les doubles comptes sont ramenés à la moitié', () => {
  assert.equal(feltTempo(170), 85);
  assert.equal(feltTempo(159), 159);
  assert.equal(feltTempo(55), 110);
  assert.equal(feltTempo(116), 116);
  assert.equal(feltTempo(null), null);
});

test('deuxième source : Deezer prend le relais quand GetSongBPM ne connaît pas le titre', async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('api.getsong.co')) return { ok: true, json: async () => ({ search: { error: 'no result' } }) };
    if (u.includes('api.deezer.com/search')) return { ok: true, json: async () => ({ data: [{ id: 1, artist: { name: 'Autre' } }, { id: 42, artist: { name: 'Cheb Khaled' } }] }) };
    if (u.endsWith('/track/42')) return { ok: true, json: async () => ({ id: 42, bpm: 170.2 }) };
    throw new Error('appel inattendu ' + u);
  };
  assert.deepEqual(await lookupBpm('Aïcha (Version mixte)', 'Khaled', 'cle'), { bpm: 85, key: null, source: 'Deezer', raw: 170, meter: null });
});

test('artiste exclu reconnu malgré une variante de nom', () => {
  const ctx = clampContext({ current: { title: 'Aïcha', artist: 'Khaled' } });
  const out = sanitizeSuggestions({ confort: [
    { title: 'Didi', artist: 'Cheb Khaled' }, { title: 'Abdel Kader', artist: 'Khaled, Rachid Taha, Faudel' },
    { title: 'Ya Rayah', artist: 'Rachid Taha' }, { title: 'Tellement N\'brick', artist: 'Faudel' },
  ] }, ctx);
  assert.deepEqual(out.confort.map(t => t.artist), ['Rachid Taha', 'Faudel']);
});

test('tempo suspect : Deezer corrige GetSongBPM, sinon on ramène au tempo ressenti', async () => {
  const getsong = { 'danza kuduro': 176, 'chan chan': 166, 'la vida': 103 };
  const deezer = { 'danza kuduro': 130 };
  let deezerCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const find = (table, text) => Object.entries(table).find(([k]) => text.toLowerCase().includes(k))?.[1];
    if (u.includes('api.getsong.co')) {
      const lookup = new URL(u).searchParams.get('lookup');
      const bpm = find(getsong, lookup);
      const title = lookup.match(/^song:(.+) artist:/)[1], artist = lookup.match(/artist:(.+)$/)[1];
      return { ok: true, json: async () => ({ search: bpm ? [{ title, artist: { name: artist }, tempo: String(bpm), key_of: 'Am' }] : { error: 'no result' } }) };
    }
    if (u.includes('api.deezer.com/search')) {
      deezerCalls += 1;
      const q = new URL(u).searchParams.get('q');
      const bpm = find(deezer, q);
      return { ok: true, json: async () => ({ data: bpm ? [{ id: bpm, artist: { name: q.match(/artist:"(.+?)"/)[1] } }] : [] }) };
    }
    if (u.includes('api.deezer.com/track/')) return { ok: true, json: async () => ({ bpm: Number(u.split('/').pop()) }) };
    throw new Error('appel inattendu ' + u);
  };
  assert.deepEqual(await lookupBpm('Danza Kuduro', 'Don Omar', 'k'), { bpm: 130, key: 'Am', source: 'Deezer', raw: 130, meter: null });
  assert.deepEqual(await lookupBpm('Chan Chan', 'Buena Vista Social Club', 'k'), { bpm: 83, key: 'Am', source: 'GetSongBPM', raw: 166, meter: null });
  assert.equal(deezerCalls, 3);                           // Chan Chan : recherche stricte, puis recherche libre, toutes deux vides
  assert.deepEqual(await lookupBpm('La Vida Es Un Carnaval', 'Celia Cruz', 'k'), { bpm: 103, key: 'Am', source: 'GetSongBPM', raw: 103, meter: null });
  assert.equal(deezerCalls, 3, 'tempo plausible : Deezer n’est pas sollicité');
});

test('rythme ternaire : le tempo compté sur la petite pulsation est ramené au balancement ressenti', async () => {
  assert.equal(isTernary('3/4'), true);
  assert.equal(isTernary('12/8'), true);
  assert.equal(isTernary('4/4'), false);
  assert.equal(isTernary(null), false);
  assert.equal(feltTempo(134, '3/4'), 89);            // Ténéré Tàqqàl : 134 chez GetSongBPM, en 3/4
  assert.equal(feltTempo(134, '4/4'), 134);
  assert.equal(feltTempo(134), 134);
  assert.equal(feltTempo(72, '6/8'), 72);             // déjà compté sur le balancement : inchangé
  assert.equal(feltTempo(252, '12/8'), 84);           // deux tiers, puis moitié

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('api.getsong.co')) return { ok: true, json: async () => ({ search: [{ title: 'Ténéré Tàqqàl', artist: { name: 'Tinariwen' }, tempo: '134', time_sig: '3/4', key_of: 'D' }] }) };
    throw new Error('appel inattendu ' + u);
  };
  assert.deepEqual(await lookupBpm('Ténéré Tàqqàl', 'Tinariwen', 'k'), { bpm: 89, key: 'D', source: 'GetSongBPM', raw: 134, meter: '3/4' });
});

test('classement : à tempo égal, un candidat d’un autre rythme passe après et sort de la cible', () => {
  const w = { min: 84, max: 94 };
  const ranked = rankByTempo([
    { title: 'Binaire', bpm: 90, measuredBpm: 89, measuredMeter: '4/4' },
    { title: 'Ternaire', bpm: 90, measuredBpm: 92, measuredMeter: '6/8' },
    { title: 'Inconnu', bpm: 90, measuredBpm: 90, measuredMeter: null },
  ], w, { baseMeter: '3/4' });
  assert.deepEqual(ranked.map(c => c.title), ['Ternaire', 'Inconnu', 'Binaire']);
  assert.deepEqual(ranked.map(c => c.onTarget), [true, true, false]);
  assert.equal(ranked[2].meterClash, true);
  // sans rythme connu au départ, rien ne change
  assert.deepEqual(rankByTempo([{ title: 'Binaire', bpm: 90, measuredBpm: 89, measuredMeter: '4/4' }], w).map(c => c.onTarget), [true]);
});
