// src/theme.js — habillages de l'interface.
//
// Un habillage, c'est une palette (lue par les composants) et, pour certains, des règles
// dans skins.css qui s'appliquent quand la page porte la classe « skin-<nom> ».

export const SKINS = {
  hifi: {
    label: 'Chaîne hi-fi',
    bg: '#17181a', surface: '#26282b', surface2: '#34373b', border: '#0b0c0d',
    text: '#ece8df', dim: '#9d988c', accent: '#ffb000', accentDim: '#5c4000',
    red: '#ff6a55', green: '#9bd66f',
  },
  sobre: {
    label: 'Sobre',
    bg: '#0e0c0b', surface: '#141210', surface2: '#1a1612', border: '#2a2420',
    text: '#f5ede0', dim: '#8a7a6a', accent: '#c87a30', accentDim: '#6b3d10',
    red: '#e05050', green: '#6fae6f',
  },
};

const STORAGE_KEY = 'dq_skin';
export const DEFAULT_SKIN = 'hifi';

export function savedSkin() {
  try {
    const s = localStorage.getItem(STORAGE_KEY);
    return SKINS[s] ? s : DEFAULT_SKIN;
  } catch {
    return DEFAULT_SKIN;
  }
}

// Palette courante. Les composants la lisent à chaque rendu ; applySkin la remplace sur place.
export const C = { ...SKINS[savedSkin()] };

export function applySkin(name) {
  const skin = SKINS[name] ? name : DEFAULT_SKIN;
  Object.assign(C, SKINS[skin]);
  try { localStorage.setItem(STORAGE_KEY, skin); } catch { /* stockage indisponible */ }
  return skin;
}
