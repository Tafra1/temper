// lib/spotifyAccess.js — reconnaître pourquoi Spotify refuse un compte.
// Deux refus reviennent quand on prête l'application à un ami :
//  · son compte n'est pas sur la liste des utilisateurs autorisés de l'application Spotify
//    (toute requête renvoie 403 « the user may not be registered ») ;
//  · son compte n'est pas Premium (les commandes de lecture renvoient 403 « Premium required »).

/** @returns {'allowlist' | 'premium' | 'forbidden' | null} */
export function diagnoseRefusal(status, message) {
  if (status !== 403) return null;
  const m = String(message ?? '').toLowerCase();
  if (m.includes('premium')) return 'premium';
  if (m.includes('not be registered') || m.includes('not registered') || m.includes('developer.spotify.com/dashboard')) return 'allowlist';
  return 'forbidden';
}
