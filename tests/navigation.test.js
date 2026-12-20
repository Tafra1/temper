import test from 'node:test';
import assert from 'node:assert/strict';
import { targetWindow } from '../lib/tempo.js';
import { pickAuto } from '../lib/autopilot.js';
import { buildNote } from '../lib/arc.js';
import { clampContext, buildUserPrompt } from '../lib/suggestCore.js';
import { reviveMemory, EVENING_MS, buildRequest, resetMemory } from '../src/brain.js';

test('Stable ancré : la fourchette reste centrée sur le repère, elle ne dérive pas', () => {
  assert.deepEqual(targetWindow('STABLE', 104, { anchor: 100 }), { min: 95, max: 105 });
  assert.deepEqual(targetWindow('STABLE', null, { anchor: 100 }), { min: 95, max: 105 });   // tempo du morceau inconnu : le repère suffit
  assert.deepEqual(targetWindow('STABLE', 104), { min: 99, max: 109 });                     // sans repère : comme avant
  assert.deepEqual(targetWindow('MONTER', 104, { anchor: 100 }), { min: 107, max: 114 });   // le repère ne concerne que Stable

  // Dix morceaux en prenant chaque fois le haut de la fourchette : sans repère on glisse de 50 BPM, avec lui de 5.
  let free = 100, anchored = 100;
  for (let i = 0; i < 10; i += 1) {
    free = targetWindow('STABLE', free).max;
    anchored = targetWindow('STABLE', anchored, { anchor: 100 }).max;
  }
  assert.equal(free, 150);
  assert.equal(anchored, 105);
});

test('le repère voyage dans la demande et arrive dans la consigne du cerveau', () => {
  resetMemory();
  const body = buildRequest({ current: { title: 'A', artist: 'B' }, intention: 'STABLE', anchorBpm: 116, now: '23:00' });
  assert.equal(body.anchorBpm, 116);
  const ctx = clampContext(body);
  assert.equal(ctx.anchorBpm, 116);
  assert.equal(clampContext({ ...body, anchorBpm: 999 }).anchorBpm, null);
  assert.equal(clampContext({ ...body, anchorBpm: '116' }).anchorBpm, null);
  const prompt = buildUserPrompt({ ...ctx, tempo: { current: 120, anchor: 116 } });
  assert.match(prompt, /Tempo de référence de ce passage : 116 BPM/);
  assert.doesNotMatch(prompt, /très proche du point de départ/);
});

const slot = (name, bpm, onTarget) => ({ slot: name, track: { title: name, bpm, onTarget } });
const first = () => 0;        // tirage : confort d'abord
const second = () => 0.9;     // tirage : découverte d'abord

test('pilote : dans la fourchette d’abord, sinon le plus proche, jamais la surprise par défaut', () => {
  const w = { min: 95, max: 105 };
  // les deux dans la cible : l'ordre tiré au sort décide
  let s = [slot('confort', 100, true), slot('decouverte', 101, true), slot('surprise', 140, null)];
  assert.equal(pickAuto(s, 'STABLE', w, first).slot, 'confort');
  assert.equal(pickAuto(s, 'STABLE', w, second).slot, 'decouverte');
  // un seul dans la cible : c'est lui, quel que soit le tirage
  s = [slot('confort', 120, false), slot('decouverte', 101, true), slot('surprise', 100, null)];
  assert.equal(pickAuto(s, 'STABLE', w, first).slot, 'decouverte');
  // aucun dans la cible : le plus proche de la fourchette, pas la surprise (c'était le défaut corrigé)
  s = [slot('confort', 130, false), slot('decouverte', 109, false), slot('surprise', 100, null)];
  assert.equal(pickAuto(s, 'STABLE', w, first).slot, 'decouverte');
  assert.equal(pickAuto(s, 'STABLE', w, second).slot, 'decouverte');
  // tempos inconnus : on garde l'ordre tiré au sort
  s = [slot('confort', null, false), slot('decouverte', null, false), slot('surprise', 100, null)];
  assert.equal(pickAuto(s, 'STABLE', w, first).slot, 'confort');
  // pas de fourchette (tempo de départ inconnu) : premier de l'ordre
  s = [slot('confort', 100, null), slot('decouverte', 100, null), slot('surprise', 100, null)];
  assert.equal(pickAuto(s, 'STABLE', null, second).slot, 'decouverte');
  // la surprise ne sert que s'il ne reste qu'elle, ou en mode Surprendre
  assert.equal(pickAuto([slot('surprise', 100, null)], 'STABLE', w, first).slot, 'surprise');
  assert.equal(pickAuto([slot('confort', 100, true), slot('surprise', 140, null)], 'SURPRENDRE', null, first).slot, 'surprise');
  assert.equal(pickAuto([], 'STABLE', w, first), null);
});

test('consigne : avec une intention de tempo, le plan de la soirée n’oriente plus que la couleur', () => {
  for (const intention of ['STABLE', 'MONTER', 'DESCENDRE']) {
    const note = buildNote({ now: '21:00', streak: 4, humanLed: true, intention });
    assert.match(note, /L'intention prime/);
    assert.doesNotMatch(note, /reviens-y/);
    assert.doesNotMatch(note, /énergie monte/);               // l'indication d'énergie de la phase n'est plus transmise
    assert.ok(note.length <= 300);
  }
  assert.match(buildNote({ now: '21:00', streak: 4, humanLed: true, intention: 'SURPRENDRE' }), /reviens-y en douceur/);
  assert.match(buildNote({ now: '21:00', streak: 0, humanLed: true, intention: 'STABLE' }), /suis sa direction/);
  assert.match(buildNote({ now: '21:00', streak: 4, stay: true, intention: 'STABLE' }), /rester sur cette ambiance/);
});

test('mémoire de la soirée : relue après un rechargement, oubliée après douze heures', () => {
  const now = 1_800_000_000_000;
  const raw = { at: now - 60_000, played: [{ title: 'Kiss', artist: 'Prince', at: now - 120_000 }, { title: '', artist: 'x' }], proposed: [{ title: 'Cola', artist: 'CamelPhat' }, null] };
  const m = reviveMemory(raw, now);
  assert.deepEqual(m.played.map(t => [t.title, t.key]), [['Kiss', 'kiss|prince']]);
  assert.deepEqual(m.proposed, [{ title: 'Cola', artist: 'CamelPhat' }]);
  assert.deepEqual(reviveMemory({ ...raw, at: now - EVENING_MS - 1 }, now), { played: [], proposed: [] });
  assert.deepEqual(reviveMemory(null, now), { played: [], proposed: [] });
  assert.deepEqual(reviveMemory({ at: 'hier', played: 3 }, now), { played: [], proposed: [] });
});
