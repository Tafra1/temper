import test from 'node:test';
import assert from 'node:assert/strict';
import { sameArtist, sameTitle, matchesProposal } from '../lib/matchCore.js';

const item = (name, ...artists) => ({ name, artists: artists.map(n => ({ name: n })) });

test('titre : identique aux mentions près, jamais un autre morceau', () => {
  assert.ok(sameTitle('Chan Chan', 'Chan Chan'));
  assert.ok(sameTitle('Chan Chan - Remastered 2021', 'Chan Chan'));
  assert.ok(sameTitle('Aïcha (Version mixte)', 'Aicha'));
  assert.ok(sameTitle('Veinte Años (feat. Compay Segundo)', 'Veinte años'));
  assert.ok(sameTitle('Billie Jean Live', 'Billie Jean'));
  assert.ok(!sameTitle('10 janvier', 'Veinte Años'));
  assert.ok(!sameTitle('Chanson', 'Chan'));                 // un début de mot ne suffit pas
  assert.ok(!sameTitle('Go West', 'Go'));                   // trop court pour un rapprochement
  assert.ok(!sameTitle('', 'Chan Chan'));
});

test('artiste : mots entiers, pas un bout de nom', () => {
  assert.ok(sameArtist(['Khaled'], 'Cheb Khaled'));
  assert.ok(sameArtist(['Omara Portuondo', 'Ibrahim Ferrer'], 'Ibrahim Ferrer'));
  assert.ok(sameArtist(['Celia Cruz'], 'Celia Cruz, Johnny Pacheco'));
  assert.ok(sameArtist(['Earth, Wind & Fire'], 'Earth, Wind & Fire'));
  assert.ok(!sameArtist(['Valen'], 'Valentín Elizalde'));   // « valen » est un bout de mot : c'était accepté avant
  assert.ok(!sameArtist(['Al'], 'Al Green'));               // trop court pour un rapprochement
  assert.ok(!sameArtist(['Valen'], 'Omara Portuondo'));
  assert.ok(!sameArtist([], 'Khaled'));
});

test('proposition retrouvée : il faut le bon titre ET le bon artiste', () => {
  assert.ok(matchesProposal(item('Veinte Años', 'Omara Portuondo'), 'Veinte años', 'Omara Portuondo'));
  assert.ok(!matchesProposal(item('10 janvier', 'Omara Portuondo'), 'Veinte años', 'Omara Portuondo'));   // bon artiste, autre titre
  assert.ok(!matchesProposal(item('Veinte Años', 'Valen'), 'Veinte años', 'Omara Portuondo'));            // bon titre, autre artiste
  assert.ok(!matchesProposal(null, 'x', 'y'));
});
