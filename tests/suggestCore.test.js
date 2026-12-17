import test from 'node:test';
import assert from 'node:assert/strict';
import {
  norm, trackKey, clampContext, buildUserPrompt, buildSystemPrompt,
  parseModelJson, sanitizeSuggestions, countSuggestions,
} from '../lib/suggestCore.js';

test('trackKey reconnaît le même titre malgré les variantes Spotify', () => {
  assert.equal(trackKey('One More Time', 'Daft Punk'), trackKey('One More Time - Radio Edit', 'Daft Punk'));
  assert.equal(trackKey('Désenchantée', 'Mylène Farmer'), trackKey('Desenchantee (Remasterisé 2021)', 'MYLENE FARMER'));
  assert.equal(trackKey('Get Lucky', 'Daft Punk, Pharrell Williams'), trackKey('Get Lucky', 'Daft Punk'));
  assert.notEqual(trackKey('One More Time', 'Daft Punk'), trackKey('Around the World', 'Daft Punk'));
});

test('norm conserve les écritures non latines', () => {
  assert.equal(norm('ألف ليلة وليلة'), 'الف ليلة وليلة');   // la hamza tombe, les lettres restent
  assert.equal(norm('Ya Rayah — يا رايح'), 'ya rayah');     // suffixe après tiret retiré
  assert.ok(trackKey('ألف ليلة وليلة', 'أم كلثوم').length > 3);
});

test('clampContext borne et nettoie une requête hostile ou mal formée', () => {
  const ctx = clampContext({
    now: 'minuit', intention: 'DETRUIRE',
    current: { title: '  Kiara ', artist: 'Bonobo' },
    recent: [{ title: 'x' }, null, 'abc', { title: 'A', artist: 'B' }],
    played: Array.from({ length: 400 }, (_, i) => ({ title: `T${i}`, artist: 'A' })),
    excludedArtists: ['  Tycho  ', '', 42],
    note: 'x'.repeat(1000),
  });
  assert.equal(ctx.now, null);
  assert.equal(ctx.intention, 'STABLE');
  assert.deepEqual(ctx.current, { title: 'Kiara', artist: 'Bonobo' });
  assert.equal(ctx.recent.length, 1);
  assert.equal(ctx.played.length, 250);
  assert.equal(ctx.played.at(-1).title, 'T399');           // on garde les plus récents
  assert.deepEqual(ctx.excludedArtists, ['Tycho', '42']);
  assert.equal(ctx.note.length, 300);
  assert.deepEqual(clampContext(undefined).recent, []);
});

test('buildUserPrompt contient le point de départ, l’historique et les interdits', () => {
  const ctx = clampContext({
    now: '23:40', intention: 'MONTER',
    current: { title: 'Billie Jean', artist: 'Michael Jackson' },
    recent: [{ title: 'Kiss', artist: 'Prince' }],
    played: [{ title: 'Kiss', artist: 'Prince' }, { title: 'Kiara', artist: 'Bonobo' }],
    avoid: [{ title: 'Le Freak', artist: 'Chic' }],
    excludedArtists: ['Britney Spears'],
  });
  const p = buildUserPrompt(ctx);
  assert.match(p, /Heure : 23:40/);
  assert.match(p, /Intention : MONTER/);
  assert.match(p, /Point de départ : Billie Jean — Michael Jackson/);
  assert.match(p, /Derniers morceaux joués[\s\S]*Kiss — Prince/);
  assert.match(p, /Déjà joués plus tôt[\s\S]*Kiara — Bonobo/);
  assert.equal(p.split('Kiss — Prince').length - 1, 1);    // pas répété dans les deux listes
  assert.match(p, /Déjà proposés[\s\S]*Le Freak — Chic/);
  assert.match(p, /Artistes exclus ce soir : Britney Spears/);
  assert.match(buildSystemPrompt(), /"confort"/);
});

test('parseModelJson tolère le texte et les balises autour du JSON', () => {
  assert.deepEqual(parseModelJson('```json\n{"confort":[]}\n```'), { confort: [] });
  assert.deepEqual(parseModelJson('Voici : {"a":{"b":1}} fin'), { a: { b: 1 } });
  assert.equal(parseModelJson('pas de json'), null);
  assert.equal(parseModelJson('{cassé'), null);
  assert.equal(parseModelJson(null), null);
});

test('sanitizeSuggestions retire déjà joué, déjà proposé, exclu, doublons et excédent', () => {
  const ctx = clampContext({
    current: { title: 'Billie Jean', artist: 'Michael Jackson' },
    played: [{ title: 'Kiss', artist: 'Prince' }],
    avoid: [{ title: 'Le Freak', artist: 'Chic' }],
    excludedArtists: ['Britney Spears'],
  });
  const out = sanitizeSuggestions({
    confort: [
      { title: 'Billie Jean - Single Version', artist: 'Michael Jackson', why: 'le même' },  // morceau en cours
      { title: 'Kiss', artist: 'Prince' },                                                     // déjà joué
      { title: 'Rock with You', artist: 'Michael Jackson', why: 'Même artiste, même groove' },
      { title: 'Toxic', artist: 'Britney Spears' },                                            // exclue
      { title: 'September', artist: 'Earth, Wind & Fire' },
      { title: 'Got to Be Real', artist: 'Cheryl Lynn' },
      { title: 'Boogie Wonderland', artist: 'Earth, Wind & Fire' },
      { title: 'Good Times', artist: 'Chic', bpm: 111 },
      { title: 'Lady Marmalade', artist: 'Labelle', bpm: 999 },                                // 5e : coupé
    ],
    decouverte: [
      { title: 'Le Freak', artist: 'CHIC' },                                                   // déjà proposé
      { title: 'September', artist: 'Earth, Wind & Fire' },                                    // doublon inter-emplacements
      { title: '', artist: 'Personne' }, 'chaîne', null,
      { title: 'Cola', artist: 'CamelPhat, Elderbrook', why: 'x'.repeat(500) },
    ],
    surprise: 'pas un tableau',
  }, ctx);

  // « Rock with You » tombe aussi : même artiste que le morceau en cours
  assert.deepEqual(out.confort.map(t => t.title), ['September', 'Got to Be Real', 'Boogie Wonderland', 'Good Times']);
  assert.deepEqual(out.decouverte.map(t => t.title), ['Cola']);
  assert.equal(out.decouverte[0].why.length, 140);
  assert.deepEqual(out.surprise, []);
  assert.equal(out.confort[3].bpm, 111);                       // l'estimation de tempo est conservée
  assert.equal(countSuggestions(out), 5);
});
