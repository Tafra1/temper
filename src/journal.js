// src/journal.js — le journal de la soirée : chaque morceau qui démarre, et d'où il vient.
// Sert à comprendre après coup un enchaînement surprenant. Gardé sur l'appareil, 120 lignes au plus.

const KEY = 'dq_journal_v1';
const MAX = 120;

export function readJournal() {
  try { const j = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(j) ? j : []; } catch { return []; }
}
export function logEvent(entry) {
  try { localStorage.setItem(KEY, JSON.stringify([...readJournal(), { at: Date.now(), ...entry }].slice(-MAX))); } catch { /* stockage indisponible */ }
}
export function clearJournal() {
  try { localStorage.removeItem(KEY); } catch { /* rien à effacer */ }
}

const hm = at => new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** Une ligne lisible par entrée, la plus récente en premier. */
export function journalLines(journal = readJournal()) {
  return [...journal].reverse().map((e) => {
    const parts = [`${hm(e.at)} · ${e.title} — ${e.artist}`, e.origin];
    if (e.intention) parts.push(`intention ${e.intention}`);
    if (e.after) parts.push(`après ${e.after}`);
    if (e.bpm) parts.push(`${e.bpm} BPM`);
    if (e.proposed) parts.push(`demandé au moteur comme « ${e.proposed} »`);
    if (e.why) parts.push(`raison : ${e.why}`);
    return parts.join(' · ');
  });
}
