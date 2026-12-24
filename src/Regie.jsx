// src/Regie.jsx — l'écran de régie de Disquaire (v0.4).
//
// Une seule régie tient la soirée : elle suit ce que joue Spotify, tient la liste d'attente,
// demande la suite au cerveau, et ne confie à Spotify qu'un morceau à la fois, juste avant
// la fin du précédent. Voir lib/queueCore.js pour les règles de la liste.

import { diagnoseRefusal } from '../lib/spotifyAccess.js';
import { useState, useEffect, useRef, useCallback } from 'react';
import {
  redirectToSpotify, exchangeCode, clearTokens, getToken, hasSession,
  getPlayback, addToQueue, skipNext, searchTracks, lookupTrack,
} from './spotify.js';
import { recordPlayed, getPlayed, fetchSuggestions, resetMemory, EVENING_MS } from './brain.js';
import { findTrack, getSuggestions as catalogueSuggestions } from './engine.js';
import { SLOTS, INTENTIONS, trackKey } from '../lib/suggestCore.js';
import {
  emptyQueue, reviveQueue, addHuman, setAuto, removeItem, moveItem, takeHead, restoreHead,
  onTrackStarted, humanTail, autoItem, hasValidPending, needsAutoFill,
} from '../lib/queueCore.js';
import { buildNote, phaseAt } from '../lib/arc.js';
import { pickAuto } from '../lib/autopilot.js';
import { isTernary } from '../lib/tempo.js';
import { logEvent, journalLines, clearJournal } from './journal.js';
import { C, SKINS, savedSkin, applySkin } from './theme.js';
import { Btn, Cover, TrackLine, Section } from './ui.jsx';
import Carnet from './Carnet.jsx';

const VERSION = '0.13';
// On transmet le suivant à Spotify dans les 30 dernières secondes du morceau en cours.
// (Réglable par le stockage local, pour les essais simulés avec des morceaux très courts.)
const SEND_WINDOW_MS = Number(localStorage.getItem('dq_send_window_ms')) || 30000;
const STORAGE_KEY = 'dq_queue_v1';
const EXCLUDED_KEY = 'dq_excluded_v1';

// Les artistes « pas ce soir » valent pour la soirée : ils survivent à un rechargement, pas au lendemain.
function loadExcluded() {
  try {
    const r = JSON.parse(localStorage.getItem(EXCLUDED_KEY));
    if (r && Date.now() - r.at < EVENING_MS && Array.isArray(r.names)) return new Set(r.names.filter(n => typeof n === 'string'));
  } catch { /* illisible : on repart de zéro */ }
  return new Set();
}
function saveExcluded(set) {
  try { localStorage.setItem(EXCLUDED_KEY, JSON.stringify({ at: Date.now(), names: [...set] })); } catch { /* stockage indisponible */ }
}

const SLOT_META = {
  confort:    { label: 'Confort',    color: '#c87a30' },
  decouverte: { label: 'Découverte', color: '#7aa6c8' },
  surprise:   { label: 'Surprise',   color: '#b07ac8' },
};
const INTENTION_LABELS = { STABLE: 'Stable', MONTER: 'Monter', DESCENDRE: 'Descendre', SURPRENDRE: 'Surprendre' };

const hhmm = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const mmss = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function loadQueue() {
  try { return reviveQueue(JSON.parse(localStorage.getItem(STORAGE_KEY))); } catch { return emptyQueue(); }
}
function saveQueue(q) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ items: q.items, streak: q.streak })); } catch { /* stockage plein ou indisponible */ }
}

// ── Régie ───────────────────────────────────────────────────────────────────

export default function Regie() {
  const [authed, setAuthed] = useState(hasSession);
  const [authError, setAuthError] = useState(null);
  const [playback, setPlayback] = useState(null);
  const [refusal, setRefusal] = useState(null);       // pourquoi Spotify refuse ce compte : 'allowlist' | 'premium' | 'forbidden'
  const [idle, setIdle] = useState(false);            // connecté, mais rien ne joue sur Spotify
  const [queue, setQueue] = useState(loadQueue);
  const [intention, setIntention] = useState('STABLE');
  const [autopilot, setAutopilot] = useState(true);
  const [stay, setStay] = useState(false);
  const [reroll, setReroll] = useState(0);
  const [excluded, setExcluded] = useState(loadExcluded);
  const [sugg, setSugg] = useState({ status: 'idle', slots: [], error: null, baseKey: null, secours: false, tempo: null });
  const [notice, setNotice] = useState(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState({ status: 'idle', tracks: [] });
  const [clock, setClock] = useState(Date.now());
  const [skin, setSkin] = useState(savedSkin);         // habillage ; changer d'habillage redessine tout l'écran

  const queueRef = useRef(queue);
  const playbackRef = useRef(null);
  const busyRef = useRef(false);
  const codeUsed = useRef(false);
  const intentionRef = useRef('STABLE');
  const [journal, setJournal] = useState(null);       // null : fermé ; sinon les lignes affichées
  const anchorRef = useRef(null);                    // repère de tempo du passage « Stable » en cours (BPM), ou null
  const bpmMap = useRef(new Map());                  // clé du morceau → { bpm, source } (tempos connus ce soir)

  const commit = useCallback((q) => { queueRef.current = q; setQueue(q); saveQueue(q); }, []);
  const say = useCallback((kind, text) => setNotice({ kind, text, at: Date.now() }), []);

  // ── Connexion : retour de Spotify avec ?code=… ───────────────────────────
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const error = params.get('error');
    if (error) { setAuthError(`Spotify a refusé la connexion (${error}).`); window.history.replaceState({}, '', '/'); return; }
    if (!code || codeUsed.current) return;
    codeUsed.current = true;
    exchangeCode(code).then((r) => {
      window.history.replaceState({}, '', '/');
      if (r.ok) setAuthed(true); else setAuthError(`Connexion à Spotify impossible : ${r.error}`);
    });
  }, []);

  // ── Transmettre la tête de liste à Spotify, si rien de valable n'y est déjà ──
  const ensureSent = useCallback(async (token) => {
    const q = queueRef.current;
    if (hasValidPending(q) || !q.items.length) return false;
    const { queue: next, item } = takeHead(q);
    commit(next);
    const r = await addToQueue(token, item.uri);
    if (!r.ok) {
      commit(restoreHead(queueRef.current, item));
      if (diagnoseRefusal(r.status, r.error) === 'premium') setRefusal('premium');
      say('error', `Spotify a refusé l'ajout à sa file : ${r.error}`);
      return false;
    }
    say('info', `Transmis à Spotify : ${item.title}`);
    return true;
  }, [commit, say]);

  // ── Un tour de boucle : où en est Spotify, et que faut-il faire ? ────────
  const tick = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const token = await getToken();
      if (!token) { setAuthed(false); return; }
      const r = await getPlayback(token);
      if (!r.ok) {
        if (r.status === 401) { clearTokens(); setAuthed(false); return; }
        const why = diagnoseRefusal(r.status, r.error);
        if (why) setRefusal(why);
        else if (r.status !== 0) say('error', `Spotify ne répond pas correctement : ${r.error}`);
        return;
      }
      setRefusal(w => (w === 'premium' ? w : null));
      const prev = playbackRef.current;
      playbackRef.current = r.track;
      setPlayback(r.track);
      setIdle(!r.track);
      if (!r.track) return;

      if (!prev || prev.id !== r.track.id) {
        recordPlayed(r.track.title, r.track.artist);
        const { queue: next, event } = onTrackStarted(queueRef.current, r.track.key);
        commit(next);
        const item = event.item;
        logEvent({
          title: r.track.title, artist: r.track.artist, after: prev ? `${prev.title} — ${prev.artist}` : null,
          origin: event.type === 'external' ? 'arrivé sans passer par Disquaire (Spotify ou un invité)'
            : event.type === 'skip' ? 'proposition périmée, sautée aussitôt'
              : item?.source === 'human' ? `choisi par ${item.addedBy ?? 'la régie'}` : `pilote automatique${item?.slot ? ` (${item.slot})` : ''}`,
          intention: item?.source === 'auto' ? intentionRef.current : null,
          bpm: item?.bpm ?? null, why: item?.why ?? null,
          proposed: item?.proposed && item.proposed !== `${r.track.title} — ${r.track.artist}` ? item.proposed : null,
        });
        if (event.type === 'skip') {
          // Proposition automatique devenue périmée (quelqu'un a changé de direction) : on la saute.
          await ensureSent(token);
          await skipNext(token);
          return;
        }
      }
      const remaining = r.track.durationMs - r.track.progressMs;
      if (r.track.isPlaying && remaining <= SEND_WINDOW_MS) await ensureSent(token);
    } finally {
      busyRef.current = false;
    }
  }, [commit, ensureSent, say]);

  useEffect(() => {
    if (!authed) return undefined;
    let stop = false;
    let timer;
    const loop = async () => {
      await tick();
      if (stop) return;
      const pb = playbackRef.current;
      // On regarde plus souvent autour des changements de morceau.
      const near = pb?.isPlaying && (pb.durationMs - pb.progressMs < 45000 || pb.progressMs < 10000);
      timer = setTimeout(loop, near ? 2000 : 5000);
    };
    loop();
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    const second = setInterval(() => setClock(Date.now()), 1000);
    return () => { stop = true; clearTimeout(timer); clearInterval(second); document.removeEventListener('visibilitychange', onVisible); };
  }, [authed, tick]);

  // ── Suggestions : la suite du dernier choix humain, ou du morceau en cours ──
  // Le point de départ est le dernier morceau prévu : dernier choix humain de la liste, sinon le
  // morceau déjà transmis à Spotify, sinon le morceau en cours.
  const tail = humanTail(queue);
  const pendingLast = queue.pending.filter(i => !i.stale).at(-1) ?? null;
  const base = tail ?? pendingLast ?? playback;
  const baseKey = base?.key ?? null;
  const baseHuman = tail ? true : pendingLast ? pendingLast.source === 'human' : queue.streak === 0;
  const baseStreak = baseHuman ? 0 : pendingLast ? queue.streak + 1 : queue.streak;
  const excludedKey = [...excluded].sort().join('|');
  // Signature de la demande en cours : le pilote ne pioche que dans des propositions calculées pour elle.
  const sig = [baseKey, intention, reroll, stay, excludedKey].join('#');
  intentionRef.current = intention;

  useEffect(() => {
    if (!authed || !base) { setSugg({ status: 'idle', slots: [], error: null, baseKey: null, secours: false, tempo: null }); return undefined; }
    const controller = new AbortController();
    let cancelled = false;
    setSugg(s => ({ ...s, status: 'loading' }));

    const resolve = async (token, candidatesBySlot) => {
      const taken = new Set([
        ...getPlayed().map(t => trackKey(t.title, t.artist)),
        ...queueRef.current.items.map(i => i.key),
        ...queueRef.current.pending.map(i => i.key),
      ]);
      const slots = [];
      for (const slot of SLOTS) {
        for (const cand of candidatesBySlot[slot] ?? []) {
          if (cancelled) return slots;
          const found = await lookupTrack(token, cand.title, cand.artist);
          if (found.failed) break;                              // recherche en panne : inutile d'insister
          if (found.track && !taken.has(found.track.key)) {
            taken.add(found.track.key);
            const track = { ...found.track, why: cand.why ?? null, bpm: cand.bpm ?? null, bpmSource: cand.bpmSource ?? null, onTarget: cand.onTarget ?? null, slot, proposed: `${cand.title} — ${cand.artist}` };
            if (track.bpm) bpmMap.current.set(track.key, { bpm: track.bpm, source: track.bpmSource });
            slots.push({ slot, track });
            break;
          }
        }
      }
      return slots;
    };

    const timer = setTimeout(async () => {
      let token = null;
      try {
        token = await getToken();
        if (!token) throw new Error('spotify_token_required');
        const q = queueRef.current;
        const result = await fetchSuggestions({
          token,
          current: { title: base.title, artist: base.artist },
          intention,
          excludedArtists: [...excluded],
          upcoming: [...q.pending.filter(i => !i.stale), ...q.items.filter(i => i.source === 'human')],
          note: buildNote({ now: hhmm(), streak: baseStreak, humanLed: true, stay, intention }),
          // En Stable, on vise le tempo du moment où l'on s'y est mis, pas celui du dernier morceau :
          // sinon la fourchette se déplace à chaque titre et le tempo dérive. Un choix humain refait le repère.
          anchorBpm: intention === 'STABLE' && !baseHuman ? anchorRef.current : null,
          signal: controller.signal,
        });
        if (intention !== 'STABLE') anchorRef.current = null;
        else if (baseHuman) anchorRef.current = result.tempo?.current ?? null;
        else if (anchorRef.current == null) anchorRef.current = result.tempo?.current ?? null;
        if (result.tempo?.current) bpmMap.current.set(baseKey, { bpm: result.tempo.current, source: 'mesure' });
        const slots = await resolve(token, result);
        if (cancelled) return;
        setSugg({ status: slots.length ? 'ok' : 'empty', slots, error: null, baseKey, sig, secours: false, tempo: result.tempo ?? null });
      } catch (e) {
        if (cancelled || e?.name === 'AbortError') return;
        // Mode secours : le catalogue local d'avril, si le cerveau ne répond pas.
        let slots = [];
        try {
          if (token) {
            const known = findTrack(base.title, base.artist);
            const fromCatalogue = catalogueSuggestions(known, intention, reroll + 1, known?.territoire ?? 'T3');
            const bySlot = {};
            for (const s of fromCatalogue) bySlot[s.slot] = [{ title: s.track.title, artist: s.track.artist }];
            slots = await resolve(token, bySlot);
          }
        } catch { /* le secours a échoué lui aussi */ }
        if (cancelled) return;
        setSugg({ status: slots.length ? 'ok' : 'error', slots, error: e?.message ?? 'erreur', baseKey, sig, secours: true, tempo: null });
      }
    }, 500);
    return () => { cancelled = true; clearTimeout(timer); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed, baseKey, baseHuman, intention, reroll, stay, excludedKey]);

  // ── Pilote automatique : toujours quelque chose de prévu ─────────────────
  useEffect(() => {
    const q = queueRef.current;
    if (!autopilot) {
      if (autoItem(q)) commit(setAuto(q, null));
      return;
    }
    // Après un changement d'intention, un « rebattre les dés » ou un artiste écarté, les anciennes
    // propositions restent affichées le temps du calcul : le pilote attend les nouvelles.
    if (!playback || sugg.status !== 'ok' || sugg.baseKey !== playback.key || sugg.sig !== sig) return;
    if (!needsAutoFill(q)) return;
    // Dans la fourchette de tempo d'abord ; à défaut, la plus proche. Voir lib/autopilot.js.
    const pick = pickAuto(sugg.slots, intention, sugg.tempo?.window ?? null);
    if (pick) commit(setAuto(q, pick.track));
  }, [autopilot, playback, sugg, queue, intention, sig, commit]);

  // ── Recherche libre ──────────────────────────────────────────────────────
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setResults({ status: 'idle', tracks: [] }); return undefined; }
    let cancelled = false;
    setResults(r => ({ ...r, status: 'loading' }));
    const timer = setTimeout(async () => {
      const token = await getToken();
      if (!token || cancelled) return;
      const r = await searchTracks(token, q);
      if (cancelled) return;
      setResults({ status: r.ok ? 'ok' : 'error', tracks: r.tracks });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query]);

  // ── Actions de la régie ──────────────────────────────────────────────────
  const add = (track, position) => {
    const before = queueRef.current;
    const next = addHuman(before, track, { position });
    if (next === before) { say('info', `Déjà prévu : ${track.title}`); return; }
    commit(next);
    say('info', position === 'next' ? `Jouera juste après : ${track.title}` : `Ajouté à la suite : ${track.title}`);
  };
  const skip = async () => {
    const token = await getToken();
    if (!token) return;
    await ensureSent(token);
    const r = await skipNext(token);
    if (!r.ok) {
      if (diagnoseRefusal(r.status, r.error) === 'premium') setRefusal('premium');
      say('error', `Spotify a refusé de passer au suivant : ${r.error}`);
    }
    setTimeout(tick, 900);
  };
  const rollDice = () => {
    const q = queueRef.current;
    if (autoItem(q)) commit(setAuto(q, null));
    setReroll(n => n + 1);
  };
  const exclude = (artist) => {
    const name = artist.split(',')[0].trim();
    setExcluded(prev => { const next = new Set([...prev, name]); saveExcluded(next); return next; });
    const q = queueRef.current;
    if (autoItem(q)) commit(setAuto(q, null));        // la suite prévue est recalculée sans cet artiste
    say('info', `${name} : pas ce soir`);
  };
  // Changer d'intention refait le repère de tempo et écarte la suite automatique déjà prévue :
  // elle avait été choisie pour l'intention précédente.
  const chooseIntention = (i) => {
    anchorRef.current = null;
    const q = queueRef.current;
    if (i !== intention && autoItem(q)) commit(setAuto(q, null));
    setIntention(i);
  };
  const newEvening = () => {
    if (!window.confirm('Commencer une nouvelle soirée ? Disquaire oubliera ce qui a été joué et les artistes écartés.')) return;
    resetMemory();
    anchorRef.current = null;
    const none = new Set();
    saveExcluded(none);
    setExcluded(none);
    setReroll(n => n + 1);
    say('info', 'Nouvelle soirée : la mémoire est vide.');
  };
  const disconnect = () => { clearTokens(); setAuthed(false); setRefusal(null); setPlayback(null); playbackRef.current = null; };

  // ── Affichage ────────────────────────────────────────────────────────────
  const page = { minHeight: '100vh', background: C.bg, color: C.text, fontFamily: "'Inter', system-ui, sans-serif", textAlign: 'left' };
  const column = { maxWidth: 560, margin: '0 auto', padding: '18px 16px 60px' };
  const card = { background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, padding: 12 };
  const row = { display: 'flex', alignItems: 'center', gap: 10 };

  if (!authed) {
    return (
      <div className={`dq-page skin-${skin}`} style={page}><div className="dq-column dq-login" style={{ ...column, paddingTop: 90, textAlign: 'center' }}>
        <div className="dq-brand" style={{ fontSize: 26, letterSpacing: '0.2em' }}>Disquaire</div>
        <p style={{ color: C.dim, fontSize: 14, margin: '14px 0 28px' }}>Régie de la soirée. Connecte le compte Spotify qui diffuse la musique.</p>
        <Btn tone="accent" onClick={redirectToSpotify} style={{ padding: '13px 22px', fontSize: 15 }}>Se connecter à Spotify</Btn>
        {authError && <p style={{ color: C.red, fontSize: 13, marginTop: 18 }}>{authError}</p>}
        <p style={{ color: C.dim, fontSize: 11, marginTop: 40 }}>v{VERSION}</p>
      </div></div>
    );
  }

  const bpmOf = key => bpmMap.current.get(key) ?? null;
  const bpmText = (t) => {
    const known = t.bpm ? { bpm: t.bpm, source: t.bpmSource } : bpmOf(t.key);
    return known ? `${known.source === 'estimation' ? '≈ ' : ''}${known.bpm} BPM` : null;
  };
  const trail = getPlayed().map(t => bpmOf(trackKey(t.title, t.artist))?.bpm ?? null).slice(-6);
  const tempo = sugg.status === 'ok' ? sugg.tempo : null;
  const baseBpm = tempo?.current ?? null;

  const progress = playback ? Math.min(playback.durationMs, playback.progressMs + (playback.isPlaying ? clock - playback.fetchedAt : 0)) : 0;
  const pendingValid = queue.pending.filter(i => !i.stale);
  const phase = phaseAt(hhmm());
  const nothingPlanned = queue.items.length === 0 && pendingValid.length === 0;

  return (
    <div className={`dq-page skin-${skin}`} style={page}><div className="dq-column" style={column}>
      <header className="dq-header" style={{ ...row, justifyContent: 'space-between' }}>
        <div className="dq-brand" style={{ fontSize: 15, letterSpacing: '0.2em' }}>Disquaire <span className="dq-role" style={{ color: C.dim, letterSpacing: '0.08em', fontSize: 11 }}>régie</span></div>
        <div className="dq-phase" style={{ fontSize: 11, color: C.dim }}><span className="dq-phase-name">{phase ? phase.label : 'hors soirée'}</span> <span className="dq-clock">{hhmm()}</span></div>
      </header>

      {refusal && (
        <div className="dq-alert" data-refusal={refusal} role="alert" style={{ marginTop: 16, padding: 14, border: `2px solid ${C.red}`, color: C.text, fontSize: 14, lineHeight: 1.45 }}>
          {refusal === 'allowlist' && <>
            <strong>Ce compte Spotify n’est pas encore invité.</strong>
            <div style={{ marginTop: 6 }}>Disquaire est une application privée : Spotify n’y laisse entrer que les comptes que son propriétaire a inscrits. Envoie-lui le nom et l’adresse e-mail de ton compte Spotify. Une fois inscrit, cette page se débloque toute seule, sans rien réinstaller.</div>
          </>}
          {refusal === 'premium' && <>
            <strong>Spotify refuse les commandes de ce compte.</strong>
            <div style={{ marginTop: 6 }}>Pour envoyer un morceau ou passer au suivant, Spotify exige un abonnement Premium sur le compte connecté ici.</div>
          </>}
          {refusal === 'forbidden' && <>
            <strong>Spotify refuse l’accès à ce compte.</strong>
            <div style={{ marginTop: 6 }}>Déconnecte puis reconnecte Spotify. Si le refus persiste, préviens le propriétaire de l’application.</div>
          </>}
          <div style={{ marginTop: 10 }}><Btn tone="ghost" onClick={disconnect}>Changer de compte Spotify</Btn></div>
        </div>
      )}

      {/* En cours */}
      <Section name="now" title="En cours">
        <span data-now={playback?.title ?? ''} data-base={base?.title ?? ''} data-sugg={sugg.status} hidden />
        {playback ? (
          <div className={`dq-card dq-display dq-now${playback.isPlaying ? ' is-playing' : ''}`} style={card}>
            <div style={row}>
              <Cover src={playback.image} size={56} />
              <TrackLine track={playback} sub={[bpmText(playback), playback.isPlaying ? null : 'en pause'].filter(Boolean).join(' · ') || null} />
              <Btn onClick={skip} title="Passer au morceau suivant">Passer</Btn>
            </div>
            <div className="dq-track" style={{ marginTop: 10, height: 3, background: C.surface2, borderRadius: 2 }}>
              <div style={{ width: `${(progress / playback.durationMs) * 100}%`, height: 3, background: C.accent, borderRadius: 2 }} />
            </div>
            <div className="dq-meter" style={{ ...row, justifyContent: 'space-between', fontSize: 11, color: C.dim, marginTop: 4 }}>
              <span>{mmss(progress)}</span><span>reste {mmss(playback.durationMs - progress)}</span>
            </div>
          </div>
        ) : (
          <div className="dq-card" style={{ ...card, color: C.dim, fontSize: 14 }}>
            {idle ? 'Rien ne joue sur Spotify. Lance un morceau sur l’appareil relié aux enceintes.' : 'Lecture de Spotify…'}
          </div>
        )}
      </Section>

      {/* À suivre */}
      <Section name="queue" title="À suivre">
        <div className="dq-card dq-queue" style={{ ...card, padding: 0 }}>
          {pendingValid.map(item => (
            <div key={item.id} className="dq-qrow" data-q="transmis" data-title={item.title} style={{ ...row, padding: 12, borderBottom: `1px solid ${C.border}` }}>
              <Cover src={item.image} />
              <TrackLine track={item} sub={[`${item.addedBy} · déjà transmis à Spotify, joue juste après`, bpmText(item)].filter(Boolean).join(' · ')} />
            </div>
          ))}
          {queue.items.map((item, index) => (
            <div key={item.id} className="dq-qrow" data-q={item.source} data-title={item.title} style={{ ...row, padding: 12, borderBottom: `1px solid ${C.border}` }}>
              <Cover src={item.image} />
              <TrackLine track={item} sub={[item.source === 'auto' ? 'proposé par Disquaire' : `choisi par ${item.addedBy}`, bpmText(item)].filter(Boolean).join(' · ')} />
              {item.source === 'human' && <>
                <Btn tone="ghost" onClick={() => commit(moveItem(queueRef.current, item.id, -1))} disabled={index === 0} title="Monter dans la liste" style={{ padding: '6px 9px' }}>↑</Btn>
                <Btn tone="ghost" onClick={() => commit(moveItem(queueRef.current, item.id, 1))} disabled={queue.items[index + 1]?.source !== 'human'} title="Descendre dans la liste" style={{ padding: '6px 9px' }}>↓</Btn>
              </>}
              <Btn tone="ghost" onClick={() => (item.source === 'auto' ? rollDice() : commit(removeItem(queueRef.current, item.id)))} title={item.source === 'auto' ? 'Proposer autre chose' : 'Retirer'} style={{ padding: '6px 9px' }}>{item.source === 'auto' ? '↻' : '✕'}</Btn>
            </div>
          ))}
          {nothingPlanned && (
            <div style={{ padding: 14, fontSize: 13, color: C.dim }}>
              {autopilot ? (playback ? 'Disquaire cherche la suite…' : 'En attente d’un morceau en cours.') : 'Rien de prévu. Choisis un morceau ci-dessous, ou active le pilote automatique.'}
            </div>
          )}
        </div>
        <div className="dq-toggles" style={{ ...row, marginTop: 10, flexWrap: 'wrap' }}>
          <Btn tone={autopilot ? 'on' : 'plain'} onClick={() => setAutopilot(v => !v)}>Pilote automatique : {autopilot ? 'oui' : 'non'}</Btn>
          <Btn tone={stay ? 'on' : 'plain'} onClick={() => setStay(v => !v)} title="Rester dans l'univers actuel au lieu de revenir vers le plan de la soirée">On reste là-dessus : {stay ? 'oui' : 'non'}</Btn>
        </div>
      </Section>

      {/* Suggestions */}
      <Section
        name="next"
        title={base ? `La suite après « ${base.title} »` : 'La suite'}
        right={<Btn tone="ghost" onClick={rollDice} disabled={sugg.status === 'loading'} style={{ padding: '5px 10px', fontSize: 12 }}>Rebattre les dés</Btn>}
      >
        <div className="dq-intentions" style={{ ...row, marginBottom: 10 }}>
          {INTENTIONS.map(i => (
            <Btn key={i} tone={intention === i ? 'on' : 'plain'} onClick={() => chooseIntention(i)} style={{ flex: 1, padding: '8px 4px', fontSize: 12 }}>{INTENTION_LABELS[i]}</Btn>
          ))}
        </div>
        <div className="dq-tempo" data-tempo={baseBpm ?? ''} data-anchor={tempo?.anchor ?? ''} data-window={tempo?.window ? `${tempo.window.min}-${tempo.window.max}` : ''} style={{ fontSize: 12, color: C.dim, marginBottom: 10, lineHeight: 1.6 }}>
          {trail.some(Boolean) && <div>Tempo de la soirée : {trail.map(b => b ?? '?').join(' → ')} BPM</div>}
          {sugg.status === 'ok' && !sugg.secours && (baseBpm
            ? <div>Point de départ : {baseBpm} BPM{isTernary(tempo.meter) ? `, rythme ternaire (${tempo.meter}, compté ${tempo.raw} par la base)` : ''}{tempo.key ? ` (${tempo.key})` : ''}{tempo.anchor && tempo.anchor !== baseBpm ? ` · repère : ${tempo.anchor} BPM` : ''}{tempo.window
                ? <> · cible « {INTENTION_LABELS[intention]} » : <span style={{ color: C.accent }}>{tempo.window.min} à {tempo.window.max} BPM</span></>
                : ' · pas de contrainte de tempo'}</div>
            : <div>Tempo du point de départ inconnu : l’intention reste qualitative pour ce morceau.</div>)}
        </div>
        {sugg.status === 'loading' && <div className="dq-card" style={{ ...card, color: C.dim, fontSize: 13 }}>Disquaire cherche la suite…</div>}
        {sugg.status === 'empty' && <div className="dq-card" style={{ ...card, color: C.dim, fontSize: 13 }}>Aucune proposition trouvée sur Spotify. Rebats les dés.</div>}
        {sugg.status === 'error' && <div className="dq-card" style={{ ...card, color: C.red, fontSize: 13 }}>Pas de proposition pour l’instant ({sugg.error}). La recherche ci-dessous reste disponible.</div>}
        {sugg.status === 'ok' && sugg.secours && <div style={{ fontSize: 11, color: C.red, marginBottom: 8 }}>Mode secours : catalogue local ({sugg.error})</div>}
        {sugg.status === 'ok' && sugg.slots.map(({ slot, track }) => (
          <div key={slot} data-slot={slot} data-title={track.title} className="dq-card dq-sugg" style={{ ...card, marginBottom: 8, borderLeft: `3px solid ${SLOT_META[slot].color}` }}>
            <div style={row}>
              <Cover src={track.image} />
              <TrackLine track={track} />
              <div className="dq-tag" style={{ textAlign: 'right', flexShrink: 0 }}>
                <div className="dq-slot" style={{ fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', color: SLOT_META[slot].color }}>{SLOT_META[slot].label}</div>
                {track.bpm && (
                  <div className={`dq-bpm${track.onTarget === false ? ' is-off' : ''}`} data-bpm={track.bpm} style={{ fontSize: 12, marginTop: 3, color: track.onTarget === false ? C.red : C.text }}>
                    <span className="dq-bpm-n">{track.bpmSource === 'estimation' ? '≈ ' : ''}{track.bpm}</span>{' '}
                    <span className="dq-bpm-u">BPM</span>
                    {baseBpm ? <span className="dq-bpm-d">{` (${track.bpm - baseBpm >= 0 ? '+' : ''}${track.bpm - baseBpm})`}</span> : null}
                    {isTernary(track.meter) ? <span className="dq-meter-tag"> · ternaire</span> : null}
                    {track.onTarget === false ? <span className="dq-off">{track.meterClash ? ' · autre rythme' : ' · hors cible'}</span> : null}
                  </div>
                )}
              </div>
            </div>
            {track.why && <div className="dq-why" style={{ fontSize: 12, color: C.dim, fontStyle: 'italic', margin: '8px 0 0' }}>{track.why}</div>}
            <div className="dq-actions" style={{ ...row, marginTop: 10 }}>
              <Btn tone="accent" onClick={() => add(track, 'end')} style={{ flex: 1 }}>À la suite</Btn>
              <Btn onClick={() => add(track, 'next')} style={{ flex: 1 }}>Juste après</Btn>
              <Btn tone="ghost" onClick={() => exclude(track.artist)} title="Ne plus proposer cet artiste ce soir">Pas ce soir</Btn>
            </div>
          </div>
        ))}
      </Section>

      {/* Carnet */}
      <Carnet onAdd={add} playedKeys={new Set(getPlayed().map(t => trackKey(t.title, t.artist)))} say={say} />

      {/* Recherche */}
      <Section name="search" title="Chercher un morceau">
        <input
          className="dq-input" value={query} onChange={e => setQuery(e.target.value)} placeholder="Titre, artiste…"
          style={{ width: '100%', boxSizing: 'border-box', background: C.surface, color: C.text, border: `1px solid ${C.border}`, borderRadius: 10, padding: '12px 14px', fontSize: 15, fontFamily: 'inherit', outline: 'none' }}
        />
        {results.status === 'loading' && <div style={{ fontSize: 12, color: C.dim, marginTop: 8 }}>Recherche…</div>}
        {results.status === 'error' && <div style={{ fontSize: 12, color: C.red, marginTop: 8 }}>La recherche Spotify a échoué.</div>}
        {results.status === 'ok' && results.tracks.length === 0 && <div style={{ fontSize: 12, color: C.dim, marginTop: 8 }}>Aucun résultat.</div>}
        {results.tracks.map(track => (
          <div key={track.id} className="dq-card dq-result" style={{ ...row, ...card, marginTop: 8 }}>
            <Cover src={track.image} />
            <TrackLine track={track} />
            <Btn tone="accent" onClick={() => add(track, 'end')} title="Ajouter à la suite" style={{ padding: '8px 10px' }}>À la suite</Btn>
            <Btn onClick={() => add(track, 'next')} title="Jouera juste après le morceau en cours" style={{ padding: '8px 10px' }}>Juste après</Btn>
          </div>
        ))}
      </Section>

      <footer className="dq-footer" style={{ marginTop: 30, fontSize: 11, color: C.dim }}>
        {notice && <div style={{ color: notice.kind === 'error' ? C.red : C.green, marginBottom: 10, fontSize: 12 }}>{notice.text}</div>}
        {excluded.size > 0 && <div style={{ marginBottom: 8 }}>Pas ce soir : {[...excluded].join(', ')} · <a onClick={() => setExcluded(new Set())} style={{ color: C.accent, cursor: 'pointer' }}>tout réautoriser</a></div>}
        <label data-skin={skin} className="dq-skinpick" style={{ display: 'block', marginBottom: 12, fontSize: 13 }}>
          Habillage{' '}
          <select value={skin} onChange={e => setSkin(applySkin(e.target.value))} style={{ font: 'inherit', padding: '6px 8px', marginLeft: 6 }}>
            {Object.entries(SKINS).map(([name, def]) => <option key={name} value={name}>{def.label}</option>)}
          </select>
        </label>
        <div style={{ ...row, justifyContent: 'space-between' }}>
          <span>Disquaire · v{VERSION} · tempos : <a href="https://getsongbpm.com" target="_blank" rel="noreferrer" style={{ color: C.dim }}>GetSongBPM</a></span>
          <span>
            <a onClick={() => setJournal(j => (j ? null : journalLines()))} data-journal="toggle" style={{ color: C.dim, cursor: 'pointer', textDecoration: 'underline' }}>journal</a>{' · '}
            <a onClick={newEvening} style={{ color: C.dim, cursor: 'pointer', textDecoration: 'underline' }}>nouvelle soirée</a>{' · '}
            <a href="/?classique" style={{ color: C.dim }}>ancienne interface</a>{' · '}
            <a onClick={disconnect} style={{ color: C.dim, cursor: 'pointer', textDecoration: 'underline' }}>déconnecter Spotify</a>
          </span>
        </div>
              {journal && (
          <div className="dq-journal" data-journal="panel" style={{ marginTop: 14, fontSize: 12, lineHeight: 1.5 }}>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              <Btn tone="ghost" onClick={() => { navigator.clipboard?.writeText(journal.join('\n')).then(() => say('info', 'Journal copié.'), () => say('error', 'Copie impossible : sélectionne le texte à la main.')); }} style={{ padding: '6px 10px', fontSize: 12 }}>Copier le journal</Btn>
              <Btn tone="ghost" onClick={() => { clearJournal(); setJournal([]); }} style={{ padding: '6px 10px', fontSize: 12 }}>Vider</Btn>
            </div>
            {journal.length === 0 && <div>Rien pour l’instant : le journal note chaque morceau qui démarre, et d’où il vient.</div>}
            {journal.slice(0, 40).map((line, n) => <div key={n} style={{ padding: '4px 0', borderTop: `1px solid ${C.border}` }}>{line}</div>)}
          </div>
        )}
      </footer>
    </div></div>
  );
}
