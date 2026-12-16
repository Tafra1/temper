import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/suggest.js';

function mockRes() {
  return {
    statusCode: null, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

const goodAnswer = JSON.stringify({
  confort: [{ title: 'Rock with You', artist: 'Michael Jackson', why: 'Même époque, même groove' }],
  decouverte: [{ title: 'Got to Be Real', artist: 'Cheryl Lynn' }],
  surprise: [{ title: 'Voyage voyage', artist: 'Desireless' }],
});

function installFetch({ spotifyOk = true, spotifyId = 'younes', anthropicStatus = 200, text = goodAnswer } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('api.spotify.com/v1/me')) {
      return { ok: spotifyOk, status: spotifyOk ? 200 : 401, json: async () => ({ id: spotifyId }) };
    }
    if (String(url).includes('api.anthropic.com')) {
      return {
        ok: anthropicStatus === 200, status: anthropicStatus,
        json: async () => ({ content: [{ type: 'text', text }] }),
        text: async () => 'erreur amont',
      };
    }
    throw new Error('appel inattendu : ' + url);
  };
  return calls;
}

const body = { now: '23:40', intention: 'STABLE', current: { title: 'Billie Jean', artist: 'Michael Jackson' } };
const req = (over = {}) => ({ method: 'POST', headers: { authorization: 'Bearer tok-' + Math.random() }, body, ...over });

test('refuse sans clé Anthropic, sans jeton Spotify, ou avec un jeton invalide', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  installFetch();
  let res = mockRes(); await handler(req(), res);
  assert.equal(res.statusCode, 500);

  process.env.ANTHROPIC_API_KEY = 'test';
  res = mockRes(); await handler(req({ headers: {} }), res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'spotify_token_required');

  const calls = installFetch({ spotifyOk: false });
  res = mockRes(); await handler(req(), res);
  assert.equal(res.statusCode, 401);
  assert.ok(!calls.some(c => c.url.includes('anthropic')), 'la clé Anthropic ne doit pas être dépensée');

  res = mockRes(); await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 405);
});

test('liste blanche ALLOWED_SPOTIFY_IDS', async () => {
  process.env.ANTHROPIC_API_KEY = 'test';
  process.env.ALLOWED_SPOTIFY_IDS = 'younes, sara';
  installFetch({ spotifyId: 'inconnu' });
  let res = mockRes(); await handler(req(), res);
  assert.equal(res.statusCode, 403);
  installFetch({ spotifyId: 'sara' });
  res = mockRes(); await handler(req(), res);
  assert.equal(res.statusCode, 200);
  delete process.env.ALLOWED_SPOTIFY_IDS;
});

test('cas nominal : appelle Claude avec le bon modèle et renvoie trois emplacements', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  delete process.env.SUGGEST_MODEL;
  const calls = installFetch();
  const res = mockRes(); await handler(req(), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.suggestions.confort[0].title, 'Rock with You');
  assert.equal(res.body.suggestions.surprise[0].artist, 'Desireless');
  const call = calls.find(c => c.url.includes('anthropic'));
  const sent = JSON.parse(call.init.body);
  assert.equal(sent.model, 'claude-sonnet-5-5');
  assert.equal(call.init.headers['x-api-key'], 'test-key');
  assert.match(sent.messages[0].content, /Billie Jean — Michael Jackson/);
  assert.ok(!JSON.stringify(res.body).includes('test-key'));
});

test('erreurs amont : 502 propre, jamais de plantage', async () => {
  process.env.ANTHROPIC_API_KEY = 'test';
  installFetch({ anthropicStatus: 529 });
  let res = mockRes(); await handler(req(), res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error, 'anthropic_error');

  installFetch({ text: 'Désolé, je ne peux pas.' });
  res = mockRes(); await handler(req(), res);
  assert.equal(res.body.error, 'model_output_unreadable');

  installFetch({ text: JSON.stringify({ confort: [{ title: 'Billie Jean', artist: 'Michael Jackson' }] }) });
  res = mockRes(); await handler(req(), res);
  assert.equal(res.body.error, 'no_usable_suggestion');
});

test('api/health : scénario fixe, mise en cache, jamais la clé dans la réponse', async () => {
  const { default: health } = await import('../api/health.js');
  process.env.ANTHROPIC_API_KEY = 'secret-key';
  let calls = installFetch();
  let res = mockRes(); await health({ method: 'GET', query: { s: '2' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.scenario.current.artist, 'Khaled');
  assert.ok(!JSON.stringify(res.body).includes('secret-key'));
  assert.equal(calls.filter(c => c.url.includes('anthropic')).length, 1);

  calls = installFetch();
  res = mockRes(); await health({ method: 'GET', query: { s: '2' } }, res);
  assert.equal(res.body.cached, true);
  assert.equal(calls.length, 0, 'second appel servi depuis le cache');

  res = mockRes(); await health({ method: 'GET', query: { s: '99' } }, res);
  assert.equal(res.statusCode, 400);
  res = mockRes(); await health({ method: 'POST', query: {} }, res);
  assert.equal(res.statusCode, 405);

  installFetch({ anthropicStatus: 401 });
  res = mockRes(); await health({ method: 'GET', query: { s: '3' } }, res);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.upstream, 401);
});
