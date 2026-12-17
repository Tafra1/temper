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
 *   GETSONGBPM_KEY        facultatif : mesure du tempo ; sans elle, les intentions redeviennent qualitatives
 *   ALLOWED_SPOTIFY_IDS   facultatif : identifiants Spotify autorisés, séparés par des virgules.
 *                         Sans cette variable, tout compte Spotify valide est accepté.
 */

import { clampContext } from '../lib/suggestCore.js';
import { suggest } from '../lib/pipeline.js';

export const config = { maxDuration: 30 };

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

  const result = await suggest(clampContext(req.body));

  if (!result.ok) {
    const { status, ok: _ok, ...body } = result;
    return res.status(status).json(body);
  }
  return res.status(200).json({
    suggestions: result.suggestions, tempo: result.tempo, model: result.model, ms: result.ms,
  });
}
