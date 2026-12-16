import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyQueue, reviveQueue, addHuman, setAuto, removeItem, moveItem, takeHead, restoreHead,
  onTrackStarted, humanTail, autoItem, hasValidPending, needsAutoFill,
} from '../lib/queueCore.js';
import { phaseAt, buildNote } from '../lib/arc.js';

const T = (n, extra = {}) => ({ key: `k${n}`, title: `Titre ${n}`, artist: `Artiste ${n}`, uri: `spotify:track:${n}`, ...extra });
const titles = q => q.items.map(i => i.title);

test('les choix humains passent avant la proposition automatique, qui reste unique et en dernier', () => {
  let q = setAuto(emptyQueue(), T(9));
  assert.deepEqual(titles(q), ['Titre 9']);
  q = setAuto(q, T(8));                              // une seule proposition automatique à la fois
  assert.deepEqual(titles(q), ['Titre 8']);
  q = addHuman(q, T(1));                             // un choix humain chasse la proposition
  assert.deepEqual(titles(q), ['Titre 1']);
  q = setAuto(addHuman(q, T(2)), T(7));
  q = addHuman(q, T(3), { position: 'next', addedBy: 'Sara' });
  assert.deepEqual(titles(q), ['Titre 3', 'Titre 1', 'Titre 2']);
  assert.equal(q.items[0].addedBy, 'Sara');
  assert.equal(autoItem(q), null);
  assert.equal(humanTail(q).title, 'Titre 2');
});

test('pas de doublon, pas de morceau sans lien Spotify', () => {
  let q = addHuman(addHuman(emptyQueue(), T(1)), T(1));
  assert.equal(q.items.length, 1);
  q = addHuman(q, { key: 'x', title: 'Sans uri', artist: 'A' });
  assert.equal(q.items.length, 1);
  q = setAuto(q, T(1));                              // déjà prévu par un humain : pas de proposition en double
  assert.deepEqual(titles(q), ['Titre 1']);
});

test('retirer et réordonner', () => {
  let q = [1, 2, 3].reduce((acc, n) => addHuman(acc, T(n)), emptyQueue());
  q = setAuto(q, T(9));
  q = moveItem(q, q.items[2].id, -1);
  assert.deepEqual(titles(q), ['Titre 1', 'Titre 3', 'Titre 2', 'Titre 9']);
  q = moveItem(q, q.items[0].id, -1);                // déjà en tête : sans effet
  assert.deepEqual(titles(q), ['Titre 1', 'Titre 3', 'Titre 2', 'Titre 9']);
  q = moveItem(q, q.items[3].id, -1);                // la proposition automatique ne remonte pas
  assert.equal(q.items[3].title, 'Titre 9');
  q = removeItem(q, q.items[1].id);
  assert.deepEqual(titles(q), ['Titre 1', 'Titre 2', 'Titre 9']);
});

test('déroulé normal : transmis à Spotify, puis reconnu quand il démarre', () => {
  let q = addHuman(emptyQueue(), T(1));
  assert.equal(needsAutoFill(q), false);
  let r = takeHead(q);
  assert.equal(r.item.title, 'Titre 1');
  q = r.queue;
  assert.equal(q.items.length, 0);
  assert.equal(hasValidPending(q), true);
  assert.equal(needsAutoFill(q), false);             // quelque chose est déjà en route
  const s = onTrackStarted(q, 'k1');
  assert.equal(s.event.type, 'delivered');
  assert.equal(s.queue.pending.length, 0);
  assert.equal(s.queue.streak, 0);                   // choix humain : la série automatique repart de zéro
  assert.equal(needsAutoFill(s.queue), true);
  assert.equal(takeHead(emptyQueue()).item, null);
});

test('la série automatique compte les morceaux enchaînés sans choix humain', () => {
  let q = emptyQueue();
  for (const n of [1, 2, 3]) {
    q = takeHead(setAuto(q, T(n))).queue;
    q = onTrackStarted(q, `k${n}`).queue;
  }
  assert.equal(q.streak, 3);
  q = onTrackStarted(q, 'inconnu').queue;            // un invité lance autre chose
  assert.equal(q.streak, 0);
});

test('un invité lance autre chose : la proposition automatique déjà transmise sera sautée', () => {
  let q = setAuto(emptyQueue(), T(9));
  q = takeHead(q).queue;                             // « Titre 9 » est dans la file de Spotify
  let s = onTrackStarted(q, 'morceau-invite');
  assert.equal(s.event.type, 'external');
  assert.equal(s.queue.pending[0].stale, true);
  assert.equal(hasValidPending(s.queue), false);     // il faut prévoir une vraie suite
  assert.equal(needsAutoFill(s.queue), true);

  q = takeHead(setAuto(s.queue, T(5))).queue;        // nouvelle suite, cohérente avec l'invité
  assert.deepEqual(q.pending.map(i => [i.title, i.stale]), [['Titre 9', true], ['Titre 5', false]]);

  s = onTrackStarted(q, 'k9');                       // le périmé démarre : on le saute
  assert.equal(s.event.type, 'skip');
  s = onTrackStarted(s.queue, 'k5');
  assert.equal(s.event.type, 'delivered');
  assert.equal(s.queue.pending.length, 0);
});

test('un invité lance autre chose : les choix humains restent prévus', () => {
  let q = addHuman(addHuman(emptyQueue(), T(1)), T(2));
  q = setAuto(q, T(9));
  q = takeHead(q).queue;                             // « Titre 1 » transmis
  const s = onTrackStarted(q, 'morceau-invite');
  assert.equal(s.queue.pending[0].stale, false);     // choisi par un humain : il jouera quand même
  assert.deepEqual(titles(s.queue), ['Titre 2']);    // la proposition automatique en liste est retirée
  assert.equal(hasValidPending(s.queue), true);
});

test('envoi à Spotify en échec : le morceau revient en tête', () => {
  let q = addHuman(addHuman(emptyQueue(), T(1)), T(2));
  const r = takeHead(q);
  q = restoreHead(r.queue, r.queue.pending[0]);
  assert.deepEqual(titles(q), ['Titre 1', 'Titre 2']);
  assert.equal(q.pending.length, 0);
  assert.equal(q.items[0].stale, undefined);
});

test('relecture du stockage local : tolère un contenu abîmé, oublie ce qui était transmis', () => {
  assert.deepEqual(reviveQueue(null), emptyQueue());
  assert.deepEqual(reviveQueue('n importe quoi'), emptyQueue());
  const q = reviveQueue({ items: [T(1), { title: 'cassé' }, null], pending: [T(2)], streak: 4 });
  assert.equal(q.items.length, 1);
  assert.equal(q.pending.length, 0);
  assert.equal(q.streak, 4);
});

test('trajectoire de la soirée et consigne au cerveau', () => {
  assert.equal(phaseAt('19:00').label, 'apéritif et dîner');
  assert.equal(phaseAt('23:40').label, 'piste de danse');
  assert.equal(phaseAt('00:30').label, 'piste de danse');     // tranche à cheval sur minuit
  assert.equal(phaseAt('02:00').label, 'fin de nuit');
  assert.equal(phaseAt('11:00'), null);
  assert.equal(phaseAt('pas une heure'), null);

  assert.match(buildNote({ now: '23:40', streak: 0, humanLed: true }), /suis sa direction/);
  assert.match(buildNote({ now: '23:40', streak: 2, humanLed: true }), /piste de danse.*reviens-y en douceur/);
  assert.match(buildNote({ now: '23:40', streak: 5, stay: true }), /rester sur cette ambiance/);
  assert.equal(buildNote({ now: '11:00', streak: 3 }), null);
  for (const now of ['19:00', '21:00', '23:40', '02:00']) {
    assert.ok(buildNote({ now, streak: 9 }).length <= 300, 'la consigne doit tenir dans la limite du serveur');
  }
});
