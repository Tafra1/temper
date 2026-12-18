// src/theme.js — habillages de l'interface.
//
// Un habillage, c'est une palette (lue par les composants) et, pour certains, des règles
// dans skins.css qui s'appliquent quand la page porte la classe « skin-<nom> ».

export const SKINS = {
  bac: {
    label: 'Bac à disques',
    bg: '#b8935a', surface: '#f4eedf', surface2: '#fffdf6', border: '#1c1712',
    text: '#1c1712', dim: '#4a4034', accent: '#e8380d', accentDim: '#ffe94a',
    red: '#b81d08', green: '#1c6b34',
  },
  affiche: {
    label: 'Affiche de bal',
    bg: '#f2b705', surface: '#f2b705', surface2: '#dba400', border: '#111111',
    text: '#111111', dim: '#3d3005', accent: '#c81d0c', accentDim: '#111111',
    red: '#a3140a', green: '#0b5d2a',
  },
  tableau: {
    label: 'Tableau des départs',
    bg: '#041a4a', surface: '#0b2f80', surface2: '#0a2668', border: '#041a4a',
    text: '#ffffff', dim: '#b5c7ee', accent: '#ffd400', accentDim: '#0a2668',
    red: '#ff8a7a', green: '#8ff0a4',
  },
  sobre: {
    label: 'Sobre',
    bg: '#0e0c0b', surface: '#141210', surface2: '#1a1612', border: '#2a2420',
    text: '#f5ede0', dim: '#8a7a6a', accent: '#c87a30', accentDim: '#6b3d10',
    red: '#e05050', green: '#6fae6f',
  },
};

const STORAGE_KEY = 'dq_skin';
export const DEFAULT_SKIN = 'bac';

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
