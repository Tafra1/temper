/**
 * api/suggest.js — fonction serveur Vercel : le « cerveau » de Disquaire.
 *
 * Reçoit le morceau de départ, l'historique de la soirée, l'heure et l'intention ;
 * demande à Claude trois emplacements (confort / découverte / surprise) avec des
 * remplaçants ; renvoie un JSON nettoyé. Le client vérifie ensuite chaque titre
 * par une recherche Spotify avant de l'afficher.
 *
 * Variables d'environnement :
 *   ANTHROPIC_API_KEY     obligatoire
 *   SUGGEST_MODEL         facultatif (défaut : claude-sonnet-5-5)
 *   ALLOWED_SPOTIFY_IDS   facultatif : identifiants Spotify autorisés, séparés par des virgules.
 *                         Sans cette variable, tout compte Spotify valide est accepté.
 */

import {
  clampContext, buildSystemPrompt, buildUserPrompt,
  parseModelJson, sanitizeSuggestions, countSuggestions,
} from '../lib/suggestCore.js';

export const config = { maxDuration: 30 };

const DEFAULT_MODEL = 'claude-sonnet-5-5';
const ANTHROPIC_TIMEOUT_MS = 25000;

// Mémoire de l'instance : évite de revérifier le même jeton Spotify à chaque appel.
const tokenCache = new Map(); // jeton → { id, exp }
const TOKEN_TTL_MS = 10 * 60 * 1000;

async function spotifyUserId(token) {
  const hit = tokenCache.get(token);
  if (hit && hit.exp > Date.now()) return hit.id;
  const r = await fetch('https://api.spotify.com/v1/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok) return null;
  const me = await r.json();
  if (!me?.id) return null;
  if (tokenCache.size > 200) tokenCache.clear();
  tokenCache.set(token, { id: me.id, exp: Date.now() + TOKEN_TTL_MS });
  return me.id;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'anthropic_key_missing' });

  // Seul un utilisateur connecté à Spotify peut dépenser la clé Anthropic.
  const auth = req.headers?.authorization ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return res.status(401).json({ error: 'spotify_token_required' });

  let userId = null;
  try {
    userId = await spotifyUserId(token);
  } catch {
    return res.status(502).json({ error: 'spotify_unreachable' });
  }
  if (!userId) return res.status(401).json({ error: 'spotify_token_invalid' });

  const allowed = (process.env.ALLOWED_SPOTIFY_IDS ?? '')
    .split(',').map(s => s.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(userId)) {
    return res.status(403).json({ error: 'user_not_allowed' });
  }

  const ctx = clampContext(req.body);
  const model = process.env.SUGGEST_MODEL || DEFAULT_MODEL;
  const started = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANTHROPIC_TIMEOUT_MS);

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 900,
        system: buildSystemPrompt(),
        messages: [{ role: 'user', content: buildUserPrompt(ctx) }],
      }),
    });

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300);
      return res.status(502).json({ error: 'anthropic_error', status: response.status, detail });
    }

    const data = await response.json();
    const text = (data?.content ?? [])
      .filter(part => part?.type === 'text')
      .map(part => part.text)
      .join('');

    const parsed = parseModelJson(text);
    if (!parsed) return res.status(502).json({ error: 'model_output_unreadable' });

    const suggestions = sanitizeSuggestions(parsed, ctx);
    if (countSuggestions(suggestions) === 0) {
      return res.status(502).json({ error: 'no_usable_suggestion' });
    }

    return res.status(200).json({ suggestions, model, ms: Date.now() - started });
  } catch (e) {
    const aborted = e?.name === 'AbortError';
    return res.status(aborted ? 504 : 500).json({ error: aborted ? 'anthropic_timeout' : 'server_error' });
  } finally {
    clearTimeout(timer);
  }
}
