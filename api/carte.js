/**
 * api/carte.js — POST /api/carte : un lot de fiches pour la carte musicale.
 * Corps : { artists: [noms], tracks: [{ title, artist }], mbArtists: [noms] } (voir lib/carteBatch.js pour les plafonds).
 * Réservé à un utilisateur connecté à Spotify : cette fonction sollicite des services tiers.
 */
import { requireSpotifyUser } from '../lib/spotifyAuth.js';
import { clampBatch, runBatch } from '../lib/carteBatch.js';

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  const who = await requireSpotifyUser(req);
  if (who.error) return res.status(who.status).json({ error: who.error });
  const batch = clampBatch(req.body);
  if (!batch.artists.length && !batch.tracks.length && !batch.mbArtists.length) return res.status(400).json({ error: 'empty_batch' });
  return res.status(200).json(await runBatch(batch));
}
