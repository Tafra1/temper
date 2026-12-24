// src/Carnet.jsx — le carnet de la soirée : tes playlists Spotify, à feuilleter pour choisir.
// L'application les lit directement sur Spotify et les garde dans ce navigateur.

import { useState, useMemo, useEffect, useRef } from 'react';
import { getToken } from './spotify.js';
import {
  loadCarnet, saveCarnet, clearCarnet, fetchCarnet, listMyPlaylists, isWanted, carnetSize,
} from './carnet.js';
import { loadCarte, saveCarte, completeCarte, regionName } from './carte.js';
import { carnetTracks, progress, ficheOf, ficheLine, popularity } from '../lib/carteCore.js';
import { isTernary } from '../lib/tempo.js';
import { C } from './theme.js';
import { Btn, Cover, TrackLine, Section } from './ui.jsx';

const PAGE = 30;
const simple = s => (s || '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();

export default function Carnet({ onAdd, playedKeys, say }) {
  const [carnet, setCarnet] = useState(loadCarnet);
  const [picker, setPicker] = useState(null);          // null, ou { status, playlists, checked, progress, error }
  const [active, setActive] = useState(null);          // id de la playlist affichée
  const [filter, setFilter] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [carte, setCarte] = useState(loadCarte);       // ce qu'on sait de chaque artiste et de chaque titre
  const [carteState, setCarteState] = useState({ running: false, mb: 'direct', erreurs: 0 });
  const [open, setOpen] = useState(null);              // clé du morceau dont la fiche est dépliée
  const [round, setRound] = useState(0);               // « relancer » : un nouveau tour de complétion
  const carteRef = useRef(carte);

  // ── Compléter la carte en tâche de fond, dès qu'un carnet est là ──────────
  const allTracks = useMemo(() => carnetTracks(carnet), [carnet]);
  useEffect(() => {
    if (!allTracks.length || progress(carteRef.current, allTracks).done) return undefined;
    const controller = new AbortController();
    let dirty = false;
    const flush = () => { if (dirty) { dirty = false; saveCarte(carteRef.current); setCarte(carteRef.current); } };
    const timer = setInterval(flush, 1500);
    setCarteState(s => ({ ...s, running: true }));
    completeCarte({
      tracks: allTracks,
      getCarte: () => carteRef.current,
      apply: (fn) => { carteRef.current = fn(carteRef.current); dirty = true; },
      getToken,
      signal: controller.signal,
      onState: st => setCarteState(s => ({ ...s, ...st })),
    }).catch(() => {}).finally(() => { flush(); if (!controller.signal.aborted) setCarteState(s => ({ ...s, running: false })); });
    return () => { controller.abort(); clearInterval(timer); flush(); };
  }, [allTracks, round]);
  const prog = useMemo(() => progress(carte, allTracks), [carte, allTracks]);

  const card = { background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, padding: 12 };
  const row = { display: 'flex', alignItems: 'center', gap: 10 };

  const openPicker = async () => {
    setPicker({ status: 'loading', playlists: [], checked: new Set(), progress: null, error: null });
    try {
      const token = await getToken();
      if (!token) throw new Error('reconnexion à Spotify nécessaire');
      const playlists = await listMyPlaylists(token);
      const already = new Set((carnet?.playlists ?? []).map(p => p.id));
      const checked = new Set(playlists.filter(p => (already.size ? already.has(p.id) : isWanted(p.name))).map(p => p.id));
      setPicker({ status: 'ready', playlists, checked, progress: null, error: null });
    } catch (e) {
      setPicker({ status: 'error', playlists: [], checked: new Set(), progress: null, error: e.message });
    }
  };

  const toggle = (id) => setPicker(p => {
    const checked = new Set(p.checked);
    if (checked.has(id)) checked.delete(id); else checked.add(id);
    return { ...p, checked };
  });

  const load = async () => {
    const chosen = picker.playlists.filter(p => picker.checked.has(p.id));
    if (!chosen.length) return;
    setPicker(p => ({ ...p, status: 'fetching', progress: `0 / ${chosen.length}` }));
    try {
      const token = await getToken();
      if (!token) throw new Error('reconnexion à Spotify nécessaire');
      const next = await fetchCarnet(token, chosen, (name, done, total) =>
        setPicker(p => (p ? { ...p, progress: name ? `${done + 1} / ${total} · ${name}` : `${done} / ${total}` } : p)));
      const kept = saveCarnet(next);
      setCarnet(next);
      setActive(next.playlists[0]?.id ?? null);
      setShown(PAGE);
      setPicker(null);
      say('info', `Carnet chargé : ${carnetSize(next)} morceaux dans ${next.playlists.length} playlists${kept ? '' : ' (trop gros pour être gardé après rechargement de la page)'}`);
    } catch (e) {
      setPicker(p => ({ ...p, status: 'error', error: e.message }));
    }
  };

  const forget = () => { clearCarnet(); setCarnet(null); setActive(null); };

  const current = carnet?.playlists.find(p => p.id === active) ?? carnet?.playlists[0] ?? null;
  const needle = simple(filter.trim());
  const rows = useMemo(() => {
    if (!carnet) return [];
    // Avec un filtre, on cherche dans tout le carnet ; sinon on feuillette la playlist affichée.
    const pool = needle
      ? carnet.playlists.flatMap(p => p.tracks.map(t => ({ ...t, from: p.name })))
      : (current?.tracks ?? []).map(t => ({ ...t, from: null }));
    const seen = new Set();
    return pool.filter((t) => {
      if (needle && !simple(`${t.title} ${t.artist}`).includes(needle)) return false;
      if (seen.has(t.key)) return false;
      seen.add(t.key);
      return true;
    });
  }, [carnet, current, needle]);

  const title = carnet ? `Carnet de la soirée · ${carnetSize(carnet)} morceaux` : 'Carnet de la soirée';

  return (
    <Section
      name="carnet"
      title={title}
      right={<Btn tone="ghost" onClick={openPicker} style={{ padding: '5px 10px', fontSize: 12 }}>{carnet ? 'Changer les playlists' : 'Choisir mes playlists'}</Btn>}
    >
      {!carnet && !picker && (
        <div className="dq-card" style={{ ...card, color: C.dim, fontSize: 13 }}>
          Le carnet réunit tes playlists Spotify pour y piocher pendant la soirée. L’application les lit directement sur ton compte.
        </div>
      )}

      {picker && (
        <div data-carnet="picker" className="dq-card dq-picker" style={{ ...card, marginBottom: 10 }}>
          {picker.status === 'loading' && <div style={{ color: C.dim, fontSize: 13 }}>Lecture de tes playlists sur Spotify…</div>}
          {picker.status === 'error' && <div style={{ color: C.red, fontSize: 13 }}>Spotify n’a pas donné accès aux playlists : {picker.error}. Si le message parle d’autorisation, déconnecte puis reconnecte Spotify (bas de page).</div>}
          {(picker.status === 'ready' || picker.status === 'fetching') && <>
            <div style={{ fontSize: 12, color: C.dim, marginBottom: 8 }}>{picker.playlists.length} playlists trouvées. Coche celles de la soirée.</div>
            <div style={{ maxHeight: 300, overflowY: 'auto' }}>
              {picker.playlists.map(p => (
                <label key={p.id} style={{ ...row, padding: '7px 2px', fontSize: 14, cursor: 'pointer' }}>
                  <input type="checkbox" checked={picker.checked.has(p.id)} onChange={() => toggle(p.id)} disabled={picker.status === 'fetching'} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                  <span style={{ color: C.dim, fontSize: 12 }}>{p.total ?? '?'} titres</span>
                </label>
              ))}
            </div>
            <div style={{ ...row, marginTop: 10 }}>
              <Btn tone="accent" onClick={load} disabled={picker.status === 'fetching' || picker.checked.size === 0} style={{ flex: 1 }}>
                {picker.status === 'fetching' ? `Chargement ${picker.progress ?? ''}` : `Charger ${picker.checked.size} playlist${picker.checked.size > 1 ? 's' : ''}`}
              </Btn>
              <Btn tone="ghost" onClick={() => setPicker(null)} disabled={picker.status === 'fetching'}>Annuler</Btn>
            </div>
          </>}
          {picker.status === 'error' && <div style={{ marginTop: 10 }}><Btn tone="ghost" onClick={() => setPicker(null)}>Fermer</Btn></div>}
        </div>
      )}

      {carnet && <>
        <div className="dq-chips" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          {carnet.playlists.map(p => (
            <Btn key={p.id} tone={!needle && current?.id === p.id ? 'on' : 'plain'} onClick={() => { setActive(p.id); setShown(PAGE); setFilter(''); }} style={{ padding: '6px 10px', fontSize: 12 }}>
              {p.name} · {p.tracks.length}
            </Btn>
          ))}
        </div>
        <input
          className="dq-input" data-carnet="filter" value={filter} onChange={e => { setFilter(e.target.value); setShown(PAGE); }} placeholder="Filtrer dans tout le carnet…"
          style={{ width: '100%', boxSizing: 'border-box', background: C.surface, color: C.text, border: `1px solid ${C.border}`, borderRadius: 10, padding: '10px 12px', fontSize: 14, fontFamily: 'inherit', outline: 'none', marginBottom: 8 }}
        />
        <div className="dq-carte-etat" data-carte={prog.done ? 'complete' : carteState.running ? 'en-cours' : 'incomplete'} style={{ fontSize: 12, color: C.dim, marginBottom: 8, lineHeight: 1.5 }}>
          {prog.done
            ? <>Fiches complètes pour {prog.tracks.total} morceaux. Touche un titre pour voir la sienne.</>
            : <>Fiches {carteState.running ? 'en cours' : 'incomplètes'} : voisins {prog.artists.voisins}/{prog.artists.total} artistes, styles {prog.artists.styles}/{prog.artists.total}, tempos {prog.tracks.facts}/{prog.tracks.total} titres, années {prog.tracks.years}/{prog.tracks.total}.
              {carteState.mb === 'serveur' && ' Styles demandés par le serveur, plus lentement.'}
              {carteState.mb === 'arrêt' && ' La base des styles ne répond pas pour l’instant.'}
              {!carteState.running && <> <a onClick={() => setRound(n => n + 1)} style={{ cursor: 'pointer', textDecoration: 'underline' }}>relancer</a></>}</>}
        </div>
        <div className="dq-card" style={{ ...card, padding: 0 }}>
          {rows.slice(0, shown).map((t) => {
            const played = playedKeys.has(t.key);
            const fiche = ficheOf(carte, t);
            const line = ficheLine(fiche, regionName);
            const isOpen = open === t.key;
            const pop = popularity(fiche.rank);
            return (
              <div key={t.key} className="dq-crow-wrap" style={{ borderBottom: `1px solid ${C.border}`, opacity: played ? 0.45 : 1 }}>
                <div className="dq-crow" data-carnet-row={t.title} data-fiche-line={line} style={{ ...row, padding: '9px 12px' }}>
                  <Cover src={t.image} size={36} />
                  <div role="button" tabIndex={0} aria-expanded={isOpen} title="Voir la fiche du morceau"
                    onClick={() => setOpen(isOpen ? null : t.key)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(isOpen ? null : t.key); } }}
                    style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}>
                    <TrackLine track={t} sub={[played ? 'déjà joué ce soir' : t.from, line].filter(Boolean).join(' · ') || null} />
                  </div>
                  <Btn tone="accent" onClick={() => onAdd(t, 'end')} style={{ padding: '7px 9px', fontSize: 12 }}>À la suite</Btn>
                  <Btn onClick={() => onAdd(t, 'next')} style={{ padding: '7px 9px', fontSize: 12 }}>Juste après</Btn>
                </div>
                {isOpen && (
                  <dl className="dq-fiche" data-fiche={t.title} style={{ margin: 0, padding: '2px 12px 12px 58px', fontSize: 12, color: C.dim, lineHeight: 1.6 }}>
                    {!fiche.known && <div>{carteState.running ? 'Fiche en cours de constitution.' : 'Aucune source ne connaît encore ce morceau.'}</div>}
                    {fiche.tags.length > 0 && <div><dt>Style</dt><dd>{fiche.tags.join(', ')}</dd></div>}
                    {(fiche.country || fiche.area) && <div><dt>Origine</dt><dd>{fiche.country ? regionName(fiche.country) : fiche.area}{fiche.begin ? ` · ${fiche.type === 'Person' ? 'né en' : 'depuis'} ${fiche.begin}` : ''}</dd></div>}
                    {fiche.year && <div><dt>Parution</dt><dd>{fiche.yearIsEdition ? `vers ${fiche.year} (année de l’édition, pas forcément de la chanson)` : fiche.year}</dd></div>}
                    {fiche.bpm && <div><dt>Tempo</dt><dd>{fiche.bpm} BPM{isTernary(fiche.meter) ? ` · rythme ternaire (${fiche.meter})` : ''}{fiche.key ? ` · tonalité ${fiche.key}` : ''}</dd></div>}
                    {pop && <div><dt>Popularité</dt><dd>{pop} sur 10</dd></div>}
                    {fiche.voisins.length > 0 && <div><dt>Voisins</dt><dd>{fiche.voisins.slice(0, 6).join(', ')}</dd></div>}
                  </dl>
                )}
              </div>
            );
          })}
          {rows.length === 0 && <div style={{ padding: 12, fontSize: 13, color: C.dim }}>Aucun morceau.</div>}
        </div>
        <div className="dq-count" style={{ ...row, justifyContent: 'space-between', marginTop: 8, fontSize: 12, color: C.dim }}>
          {rows.length > shown
            ? <Btn tone="ghost" onClick={() => setShown(n => n + PAGE)} style={{ padding: '6px 10px', fontSize: 12 }}>Afficher la suite ({rows.length - shown})</Btn>
            : <span>{rows.length} morceau{rows.length > 1 ? 'x' : ''}</span>}
          <a onClick={forget} style={{ cursor: 'pointer', textDecoration: 'underline' }}>vider le carnet</a>
        </div>
      </>}
    </Section>
  );
}
