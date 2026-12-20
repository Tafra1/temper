// lib/spotifyAuth.js — reconnaître un utilisateur connecté à Spotify, côté serveur.
// Sert de garde aux fonctions qui dépensent une clé ou sollicitent des services tiers.

const tokenCache = new Map(); // jeton → { id, exp }
const TOKEN_TTL_MS = 10 * 60 * 1000;

/** Identifiant Spotify du porteur du jeton, ou null si le jeton est invalide. Lève en cas de panne réseau. */
export async function spotifyUserId(token) {
  const hit = tokenCache.get(token);
  if (hit && hit.exp > Date.now()) return hit.id;
  const r = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const me = await r.json();
  if (!me?.id) return null;
  if (tokenCache.size > 200) tokenCache.clear();
  tokenCache.set(token, { id: me.id, exp: Date.now() + TOKEN_TTL_MS });
  return me.id;
}

/** Vérifie la requête. Renvoie { userId } ou { status, error } à renvoyer tel quel. */
export async function requireSpotifyUser(req) {
  const auth = req.headers?.authorization ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return { status: 401, error: 'spotify_token_required' };
  let userId = null;
  try { userId = await spotifyUserId(token); } catch { return { status: 502, error: 'spotify_unreachable' }; }
  if (!userId) return { status: 401, error: 'spotify_token_invalid' };
  const allowed = (process.env.ALLOWED_SPOTIFY_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(userId)) return { status: 403, error: 'user_not_allowed' };
  return { userId };
}
