// src/theme.js — habillages de l'interface.
//
// Un habillage, c'est une palette (lue par les composants) et, pour certains, des règles
// dans skins.css qui s'appliquent quand la page porte la classe « skin-<nom> ».

export const SKINS = {
  affiche: {
    label: 'Affiche',
    bg: '#f2b705', surface: '#f2b705', surface2: '#dba400', border: '#111111',
    text: '#111111', dim: '#3d3005', accent: '#c81d0c', accentDim: '#111111',
    red: '#a3140a', green: '#0b5d2a',
  },
  sobre: {
    label: 'Sobre',
    bg: '#0e0c0b', surface: '#141210', surface2: '#1a1612', border: '#2a2420',
    text: '#f5ede0', dim: '#8a7a6a', accent: '#c87a30', accentDim: '#6b3d10',
    red: '#e05050', green: '#6fae6f',
  },
};

const STORAGE_KEY = 'dq_skin';
export const DEFAULT_SKIN = 'affiche';

// Un lien « ?habillage=affiche » choisit l'habillage et le retient sur l'appareil.
export function savedSkin() {
  try {
    const asked = new URLSearchParams(window.location.search).get('habillage');
    if (SKINS[asked]) { localStorage.setItem(STORAGE_KEY, asked); return asked; }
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
