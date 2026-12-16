import test from 'node:test';
import assert from 'node:assert/strict';
import { recordPlayed, getPlayed, resetMemory, buildRequest, fetchSuggestions, visibleSuggestions } from '../src/brain.js';

test('mémoire de la soirée : pas de doublon consécutif, morceau en cours exclu de l’historique', () => {
  resetMemory();
  recordPlayed('Kiss', 'Prince');
  recordPlayed('Kiss', 'Prince');
  recordPlayed('Billie Jean', 'Michael Jackson');
  assert.equal(getPlayed().length, 2);
  const r = buildRequest({ current: { title: 'Billie Jean', artist: 'Michael Jackson' }, intention: 'MONTER', excludedArtists: new Set(['Tycho']), now: '22:10' });
  assert.deepEqual(r.recent, [{ title: 'Kiss', artist: 'Prince' }]);
  assert.deepEqual(r.excludedArtists, ['Tycho']);
  assert.equal(r.now, '22:10');
});

test('fetchSuggestions : envoie le jeton, mémorise les propositions, remplaçant si introuvable', async () => {
  resetMemory();
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = { url, init };
    return { ok: true, json: async () => ({ suggestions: {
      confort: [{ title: 'Rock with You', artist: 'Michael Jackson', why: 'groove' }, { title: 'September', artist: 'Earth, Wind & Fire' }],
      decouverte: [{ title: 'Got to Be Real', artist: 'Cheryl Lynn' }],
      surprise: [],
    } }) };
  };
  const result = await fetchSuggestions({ token: 'abc', current: { title: 'Billie Jean', artist: 'Michael Jackson' }, intention: 'STABLE', excludedArtists: [] });
  assert.equal(sent.url, '/api/suggest');
  assert.equal(sent.init.headers.Authorization, 'Bearer abc');

  let vis = visibleSuggestions(result);
  assert.deepEqual(vis.map(v => [v.slot, v.track.title]), [['confort', 'Rock with You'], ['decouverte', 'Got to Be Real']]);
  assert.equal(vis[0].track.why, 'groove');

  vis = visibleSuggestions(result, new Set([result.confort[0].id]));
  assert.equal(vis[0].track.title, 'September');

  // au tirage suivant, tout ce qui a été proposé est signalé « à éviter »
  const next = buildRequest({ current: null, intention: 'STABLE' });
  assert.equal(next.avoid.length, 3);
});

test('fetchSuggestions : une erreur serveur remonte avec son code', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => ({ error: 'anthropic_error' }) });
  await assert.rejects(() => fetchSuggestions({ token: 'x', current: null, intention: 'STABLE' }), /anthropic_error/);
  assert.deepEqual(visibleSuggestions(null), []);
});

test('buildRequest : la liste d’attente compte dans le chemin parcouru', () => {
  resetMemory();
  recordPlayed('Kiss', 'Prince');
  recordPlayed('Billie Jean', 'Michael Jackson');
  const r = buildRequest({
    current: { title: 'Aïcha', artist: 'Khaled' },            // dernier choix humain de la liste
    upcoming: [{ title: 'Didi', artist: 'Khaled' }, { title: 'Aïcha', artist: 'Khaled' }],
    intention: 'STABLE', note: 'suis sa direction', now: '23:00',
  });
  assert.deepEqual(r.recent.map(t => t.title), ['Kiss', 'Billie Jean', 'Didi']);
  assert.equal(r.note, 'suis sa direction');
});
