import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseRefusal } from '../lib/spotifyAccess.js';

test('compte absent de la liste des utilisateurs autorisés', () => {
  assert.equal(diagnoseRefusal(403, 'Check settings on https://developer.spotify.com/dashboard, the user may not be registered.'), 'allowlist');
  assert.equal(diagnoseRefusal(403, 'User not registered in the Developer Dashboard'), 'allowlist');
});
test('compte sans abonnement Premium', () => {
  assert.equal(diagnoseRefusal(403, 'Player command failed: Premium required'), 'premium');
});
test('autres cas', () => {
  assert.equal(diagnoseRefusal(403, 'Forbidden'), 'forbidden');
  assert.equal(diagnoseRefusal(401, 'The access token expired'), null);
  assert.equal(diagnoseRefusal(404, 'Player command failed: No active device found'), null);
  assert.equal(diagnoseRefusal(403, undefined), 'forbidden');
});
