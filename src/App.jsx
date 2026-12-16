import { useState, useEffect, useRef, useCallback } from "react";
import { collection, addDoc } from "firebase/firestore";
import { db } from "./firebase.js";
import { getOrCreateUser, startSession, saveInteraction } from "./db.js";
import {
  findTrack, getSuggestions, classifyArtist,
  excludedArtists, sessionPlayCount, recordPlay,
  chooseAutopilotSuggestion,
} from "./engine.js";
import { TERRITORY_NAMES } from "./data/tracks.js";
import { recordPlayed, fetchSuggestions, visibleSuggestions } from "./brain.js";

// ── Config ──────────────────────────────────────────────────────────────────
const CLIENT_ID    = import.meta.env.VITE_SPOTIFY_CLIENT_ID;
const REDIRECT_URI = `${window.location.protocol}//${window.location.host}/callback`;
const SCOPES       = [
  "user-read-currently-playing",
  "user-read-playback-state",
  "user-modify-playback-state",
  "playlist-read-private",
  "playlist-read-collaborative",
].join(" ");

// ── PKCE helpers ─────────────────────────────────────────────────────────────
async function generateCodeVerifier() {
  const arr = new Uint32Array(56);
  crypto.getRandomValues(arr);
  return Array.from(arr, d => d.toString(36)).join("").slice(0, 128);
}
async function generateCodeChallenge(v) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
  return btoa(String.fromCharCode(...new Uint8Array(d)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}
async function redirectToSpotify() {
  const v = await generateCodeVerifier();
  const c = await generateCodeChallenge(v);
  localStorage.setItem("pkce_verifier", v);
  window.location = `https://accounts.spotify.com/authorize?${new URLSearchParams({
    client_id: CLIENT_ID, response_type: "code",
    redirect_uri: REDIRECT_URI, scope: SCOPES,
    code_challenge_method: "S256", code_challenge: c,
  })}`;
}
async function exchangeToken(code) {
  const v = localStorage.getItem("pkce_verifier");
  const r = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID, grant_type: "authorization_code",
      code, redirect_uri: REDIRECT_URI, code_verifier: v,
    }),
  });
  const d = await r.json();
  if (d.access_token) {
    localStorage.setItem("spotify_token",   d.access_token);
    localStorage.setItem("spotify_refresh", d.refresh_token);
    localStorage.setItem("spotify_expires", Date.now() + d.expires_in * 1000);
  }
  return d.access_token;
}
async function refreshAccessToken() {
  const rf = localStorage.getItem("spotify_refresh");
  if (!rf) return null;
  const r = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID, grant_type: "refresh_token", refresh_token: rf,
    }),
  });
  const d = await r.json();
  if (d.access_token) {
    localStorage.setItem("spotify_token",   d.access_token);
    localStorage.setItem("spotify_expires", Date.now() + d.expires_in * 1000);
    if (d.refresh_token) localStorage.setItem("spotify_refresh", d.refresh_token);
    return d.access_token;
  }
  if (d.error === "invalid_grant") {
    // Autorisation Spotify expirée ou révoquée : on efface tout, l'écran de connexion réapparaît.
    localStorage.removeItem("spotify_token");
    localStorage.removeItem("spotify_refresh");
    localStorage.removeItem("spotify_expires");
  }
  return null;
}
async function getToken() {
  const exp = parseInt(localStorage.getItem("spotify_expires") || "0");
  if (Date.now() > exp - 60000) return await refreshAccessToken();
  return localStorage.getItem("spotify_token");
}

function disconnectSpotify() {
  localStorage.removeItem("spotify_token");
  localStorage.removeItem("spotify_refresh");
  localStorage.removeItem("spotify_expires");
  localStorage.removeItem("pkce_verifier");
  window.location.reload();
}

// ── Spotify API helpers ───────────────────────────────────────────────────────
function normalize(s) {
  return (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Renvoie { item, failed }.
//   item   : le morceau trouvé, ou null
//   failed : true si la recherche elle-même a échoué (jeton expiré, quota, réseau).
// Un échec de recherche ne signifie PAS que le morceau est absent de Spotify.
async function spotifyLookup(token, title, artist) {
  const normArtist = normalize(artist);
  let failed = false;

  const trySearch = async (q, limit = 5) => {
    try {
      const r = await fetch(
        `https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track&limit=${limit}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!r.ok) { failed = true; return []; }
      const d = await r.json();
      return d?.tracks?.items ?? [];
    } catch { failed = true; return []; }
  };

  const sameArtist = (item) => item.artists.some(a => {
    const na = normalize(a.name);
    return na && (na === normArtist || na.includes(normArtist) || normArtist.includes(na));
  });

  let match = (await trySearch(`track:${title} artist:${artist}`)).find(sameArtist);
  if (!match) match = (await trySearch(`${title} ${artist}`, 8)).find(sameArtist);
  return { item: match ?? null, failed: !match && failed };
}

async function spotifySearch(token, title, artist) {
  return (await spotifyLookup(token, title, artist)).item;
}

// Retourne { ok, status, error } pour que l'UI puisse afficher le résultat
async function addToSpotifyQueue(token, uri) {
  try {
    const r = await fetch(
      `https://api.spotify.com/v1/me/player/queue?uri=${encodeURIComponent(uri)}`,
      { method: "POST", headers: { Authorization: `Bearer ${token}` } }
    );
    if (r.ok || r.status === 204) return { ok: true, status: r.status };
    let errMsg = `HTTP ${r.status}`;
    try {
      const body = await r.json();
      errMsg = body?.error?.message ?? errMsg;
    } catch (_) {}
    return { ok: false, status: r.status, error: errMsg };
  } catch (e) {
    return { ok: false, status: 0, error: e.message };
  }
}

// ── Design tokens ─────────────────────────────────────────────────────────────
const C = {
  bg:        "#0e0c0b",
  surface:   "#141210",
  surface2:  "#1a1612",
  border:    "#2a2420",
  text:      "#f5ede0",
  textDim:   "#8a7a6a",
  accent:    "#c87a30",
  accentDim: "#6b3d10",
  red:       "#e63030",
  green:     "#4caf74",
  blue:      "#5b9bd5",
};

const slotMeta = {
  confort:    { label: "Confort",    color: C.green,  bg: "#0a1a10", num: "1" },
  decouverte: { label: "Découverte", color: C.accent, bg: "#1a1000", num: "2" },
  surprise:   { label: "Surprise",   color: "#e0673a", bg: "#1a0d0a", num: "3", star: true },
};

// ── TrackCard ─────────────────────────────────────────────────────────────────
function TrackCard({ slot, track, token, onAdd, addedSlot, onUnavailable, onExclude }) {
  const [searchState, setSearchState] = useState("loading");
  const [spotifyItem, setSpotifyItem] = useState(null);
  const done = addedSlot === slot;
  const meta = slotMeta[slot];

  useEffect(() => {
    if (!track || !token) return;
    let cancelled = false;
    setSearchState("loading");
    setSpotifyItem(null);
    (async () => {
      // Le jeton reçu en prop date de la connexion et expire au bout d'une heure :
      // on redemande toujours un jeton valide avant de chercher.
      const fresh = (await getToken()) ?? token;
      const { item, failed } = await spotifyLookup(fresh, track.title, track.artist);
      if (cancelled) return;
      if (item) {
        setSpotifyItem(item);
        setSearchState("found");
      } else if (failed) {
        setSearchState("error");          // recherche en échec : on ne met rien en liste noire
      } else {
        setSearchState("notfound");
        onUnavailable?.(track.id);
      }
    })();
    return () => { cancelled = true; };
  }, [track?.id, token]);

  if (!track) return null;

  const art        = spotifyItem?.album?.images?.[1]?.url ?? null;
  const unavailable = searchState === "notfound" || searchState === "error";

  return (
    <div style={{
      background: meta.bg,
      border: `1px solid ${meta.color}33`,
      borderRadius: 8,
      overflow: "hidden",
      position: "relative",
    }}>
      {/* Position number + star */}
      <div style={{
        position: "absolute", top: 8, right: 10,
        fontSize: 10, color: meta.color, opacity: 0.5, letterSpacing: "0.05em",
        fontFamily: "'Inter', sans-serif",
      }}>
        {meta.star ? `✦ ${meta.num}` : meta.num}
      </div>

      {/* Slot label */}
      <div style={{
        padding: "7px 12px",
        borderBottom: `1px solid ${meta.color}22`,
        fontSize: 9,
        letterSpacing: "0.15em",
        textTransform: "uppercase",
        color: meta.color,
        fontFamily: "'Inter', sans-serif",
        fontWeight: 500,
      }}>
        {meta.label}
      </div>

      {/* Content */}
      <div style={{ display: "flex", gap: 10, padding: "10px 12px", alignItems: "center" }}>
        {art
          ? <img src={art} alt="" style={{ width: 52, height: 52, borderRadius: 4, flexShrink: 0, objectFit: "cover" }} />
          : <div style={{
              width: 52, height: 52, borderRadius: 4, background: "#1a1a1a",
              flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
            }}>
              {searchState === "loading" && (
                <span style={{ fontSize: 16, color: "#333", display: "inline-block", animation: "spin 1s linear infinite" }}>◌</span>
              )}
            </div>
        }
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontSize: 13, color: unavailable ? "#555" : C.text,
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            marginBottom: 2, fontFamily: "'Inter', sans-serif", fontWeight: 400,
          }}>
            {track.title}
          </div>
          <div style={{
            fontSize: 10, color: unavailable ? "#444" : C.textDim,
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            fontFamily: "'Inter', sans-serif",
          }}>
            {track.artist}
          </div>
          {track.why && (
            <div style={{ fontSize: 10, color: meta.color, opacity: 0.75, marginTop: 4, lineHeight: 1.35, fontFamily: "'Inter', sans-serif", fontStyle: "italic" }}>
              {track.why}
            </div>
          )}
          {!track.why && track.bpm && (
            <div style={{ fontSize: 9, color: "#555", marginTop: 3, fontFamily: "'Inter', sans-serif" }}>
              {track.bpm} bpm{track.key ? ` · ${track.key}` : ""}
            </div>
          )}
        </div>
      </div>

      {/* Actions */}
      <div style={{ display: "flex", gap: 6, padding: "0 12px 10px" }}>
        <button
          onClick={() => !done && !unavailable && onAdd(slot, track, spotifyItem)}
          disabled={unavailable || done}
          style={{
            flex: 1,
            minHeight: 44,
            background: done ? "#0a2a10" : "transparent",
            border: `1px solid ${done ? C.green : unavailable ? "#333" : meta.color + "55"}`,
            borderRadius: 6,
            color: done ? C.green : unavailable ? "#444" : meta.color,
            fontFamily: "'Inter', sans-serif",
            fontSize: 10,
            letterSpacing: "0.1em",
            cursor: done || unavailable ? "default" : "pointer",
            transition: "all .2s",
            opacity: searchState === "loading" ? 0.4 : 1,
          }}
        >
          {done ? "✓ AJOUTÉ" : searchState === "error" ? "⚠ RECHERCHE SPOTIFY EN ÉCHEC" : unavailable ? "✕ INDISPONIBLE" : "+ AJOUTER À LA FILE"}
        </button>

        {/* Pas ce soir */}
        {!done && !unavailable && (
          <button
            onClick={() => onExclude?.(track.artist)}
            title="Pas ce soir"
            style={{
              minHeight: 44,
              padding: "0 10px",
              background: "transparent",
              border: `1px solid ${C.border}`,
              borderRadius: 6,
              color: C.textDim,
              fontFamily: "'Inter', sans-serif",
              fontSize: 11,
              cursor: "pointer",
              transition: "all .2s",
              whiteSpace: "nowrap",
            }}
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export default function Disquaire() {
  const [token,     setToken]     = useState(null);
  const [userId,    setUserId]    = useState(null);
  const [sessionId, setSessionId] = useState(null);

  const [spotifyItem,        setSpotifyItem]        = useState(null);
  const [currentTrack,       setCurrentTrack]       = useState(null);
  const [fallbackTerritoire, setFallbackTerritoire] = useState("T1A");
  const [classifying,        setClassifying]        = useState(false);

  const [intention,   setIntention]   = useState("STABLE");
  const [diceRoll,    setDiceRoll]    = useState(1);
  const [suggestions, setSuggestions] = useState([]);
  const [addedSlot,   setAddedSlot]   = useState(null);

  // Exclusion trigger (incrémenté pour forcer re-render après exclude)
  const [excludeVersion, setExcludeVersion] = useState(0);

  // Statut de la dernière tentative de mise en file par l'autopilot
  // { trackTitle, artist, ok, error } | null
  const [queueStatus, setQueueStatus] = useState(null);
  // Énergie interpolée en MONTER/DESCENDRE — synchronise l'affichage avec ce que le poll calcule
  const [rampEnergy, setRampEnergy] = useState(null);

  // Feedback local (fallback si Firebase indisponible)
  const [localFeedback, setLocalFeedback] = useState([]);

  const lastSpotifyId  = useRef(null);
  const positionInSess = useRef(0);
  const codeConsumed   = useRef(false);

  // ── Autopilot ─────────────────────────────────────────────────────────────
  const [autopilot,          setAutopilot]          = useState(false);
  const [autopilotSongCount, setAutopilotSongCount] = useState(0);
  const [rampSongs,          setRampSongs]          = useState(5);

  // ── Spotify unavailability cache (persisted) ──────────────────────────────
  const [unavailableIds, setUnavailableIds] = useState(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("dq_unavailable_v2") ?? "[]"));
    } catch { return new Set(); }
  });

  // Refs for stale-closure-safe poll
  const autopilotActiveRef  = useRef(false);
  const autopilotRef        = useRef({ startEnergy: 5, songCount: 0 });
  const intentionRef        = useRef("STABLE");
  const fallbackRef         = useRef("T1A");
  const rampSongsRef        = useRef(5);
  const diceRollRef         = useRef(diceRoll); // même seed que le useEffect → même pool affiché
  const suggestionsRef      = useRef([]);  // always mirrors suggestions state
  const unavailableIdsRef   = useRef(unavailableIds); // mirrors unavailableIds for poll closure
  // Historique autopilot : dernières pistes queueées {id, artist, title}
  const autopilotHistoryRef = useRef([]);

  // ── Auth init ────────────────────────────────────────────────────────────
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code   = params.get("code");
    if (code && !codeConsumed.current) {
      codeConsumed.current = true;
      exchangeToken(code).then(async t => {
        setToken(t);
        window.history.replaceState({}, "", "/");
        try {
          const me = await fetch("https://api.spotify.com/v1/me", {
            headers: { Authorization: `Bearer ${t}` },
          });
          const meData = await me.json();
          const uid = await getOrCreateUser(meData.id, meData.display_name);
          const sid = await startSession(uid);
          setUserId(uid); setSessionId(sid);
        } catch (_) {}
      });
    } else {
      const t = localStorage.getItem("spotify_token");
      if (t) {
        setToken(t);
        (async () => {
          try {
            const me = await fetch("https://api.spotify.com/v1/me", {
              headers: { Authorization: `Bearer ${t}` },
            });
            if (me.ok) {
              const meData = await me.json();
              const uid = await getOrCreateUser(meData.id, meData.display_name);
              const sid = await startSession(uid);
              setUserId(uid); setSessionId(sid);
            }
          } catch (_) {}
        })();
      }
    }
  }, []);

  // ── Spotify polling ──────────────────────────────────────────────────────
  const poll = useCallback(async () => {
    const t = await getToken();
    if (!t) {
      // Token refresh failed — force re-auth
      setToken(null);
      return;
    }
    try {
      const r = await fetch(
        "https://api.spotify.com/v1/me/player/currently-playing",
        { headers: { Authorization: `Bearer ${t}` } }
      );
      if (r.status !== 200) return;
      const d = await r.json();
      if (!d?.item) return;

      if (d.item.id === lastSpotifyId.current) return;
      lastSpotifyId.current = d.item.id;

      const spotArtist = d.item.artists?.map(a => a.name).join(", ") ?? "";
      setSpotifyItem({ ...d.item, spotArtist });
      recordPlayed(d.item.name, spotArtist);

      const match = findTrack(d.item.name, spotArtist);
      let resolvedFallback = fallbackRef.current;
      if (match) {
        setCurrentTrack(match);
        setFallbackTerritoire(match.territoire);
        resolvedFallback = match.territoire;
      } else {
        setCurrentTrack(null);
        setClassifying(true);
        const territoire = await classifyArtist(spotArtist, d.item.name);
        setClassifying(false);
        if (territoire) { setFallbackTerritoire(territoire); resolvedFallback = territoire; }
      }

      // ── Autopilot: queue le prochain morceau parmi les suggestions affichées ──
      if (autopilotActiveRef.current) {
        const inten     = intentionRef.current;
        const songCount = (autopilotRef.current.songCount ?? 0) + 1;
        autopilotRef.current.songCount = songCount;
        setAutopilotSongCount(songCount);

        // Ramp energy si MONTER / DESCENDRE
        let trackForEngine = match;
        if (inten === 'MONTER' || inten === 'DESCENDRE') {
          const ramp     = rampSongsRef.current;
          const progress = Math.min(songCount / ramp, 1.0);
          const startE   = autopilotRef.current.startEnergy;
          const endE     = inten === 'MONTER' ? 9 : 1;
          const targetE  = Math.round(startE + (endE - startE) * progress);
          setRampEnergy(targetE);   // ← expose au useEffect → même énergie dans l'affichage
          if (trackForEngine) trackForEngine = { ...trackForEngine, energie: targetE };
        } else {
          setRampEnergy(null);
        }

        // ── Seed : diceRoll + 1 pour ce nouveau morceau ─────────────────────
        // On incrémente diceRoll → le useEffect s'en servira pour afficher
        // les suggestions. On calcule freshSuggs avec le MÊME nextSeed
        // → pick ET affichage sont issus du même pool → toujours alignés.
        // Chaque nouveau morceau en autopilot donne des suggestions fraîches.
        const nextSeed  = diceRollRef.current + 1;
        setDiceRoll(nextSeed);                        // déclenche le useEffect
        const slotOrder = { confort: 0, decouverte: 1, surprise: 2 };

        const freshSuggs = getSuggestions(trackForEngine, inten, nextSeed, resolvedFallback)
          .filter(s => !unavailableIdsRef.current.has(s.track.id))
          .sort((a, b) => slotOrder[a.slot] - slotOrder[b.slot]);

        // ── Règles anti-répétition ───────────────────────────────────────────
        const history       = autopilotHistoryRef.current;
        // Titres récents (10 derniers) → jamais le même morceau deux fois
        const recentIds     = new Set([
          ...(match ? [match.id] : []),
          ...history.map(h => h.id),
        ]);
        // Artistes récents (3 derniers) → cooldown sur slots confort/découverte
        const recentArtists = new Set(history.slice(-3).map(h => h.artist));

        const noRepeatSuggs = freshSuggs.filter(s => !recentIds.has(s.track.id));
        const strictSuggs   = noRepeatSuggs.filter(s =>
          s.slot === 'surprise' || !recentArtists.has(s.track.artist)
        );

        // ── Construire liste ordonnée de candidats (4 tiers) ───────────────
        const seenPickIds = new Set();
        const allPicks    = [];
        const addCandidate = (p) => {
          if (p && !seenPickIds.has(p.track.id)) { seenPickIds.add(p.track.id); allPicks.push(p); }
        };

        // Tier 1 : anti-titre + anti-artiste
        addCandidate(chooseAutopilotSuggestion(strictSuggs));
        // Tier 2 : relâcher le cooldown artiste
        addCandidate(chooseAutopilotSuggestion(noRepeatSuggs));
        // Tier 3 : élargir vers d'autres territoires
        const expandedSuggs = getSuggestions(trackForEngine, 'SURPRENDRE', nextSeed, resolvedFallback)
          .filter(s => !recentIds.has(s.track.id))
          .sort((a, b) => slotOrder[a.slot] - slotOrder[b.slot]);
        addCandidate(chooseAutopilotSuggestion(expandedSuggs));
        // Tier 4 : pool brut sans filtre
        const rawSuggs = getSuggestions(trackForEngine, inten, nextSeed, resolvedFallback)
          .sort((a, b) => slotOrder[a.slot] - slotOrder[b.slot]);
        addCandidate(chooseAutopilotSuggestion(rawSuggs));
        // Backups supplémentaires depuis les pools déjà calculés
        for (const s of [...noRepeatSuggs, ...freshSuggs].filter(s => s.slot !== 'surprise')) {
          if (allPicks.length >= 6) break;
          addCandidate(s);
        }

        // ── Essayer les candidats en ordre jusqu'à succès Spotify ───────────
        if (allPicks.length > 0) {
          (async () => {
            let queued = false;
            for (const candidate of allPicks) {
              const item = await spotifySearch(t, candidate.track.title, candidate.track.artist);
              if (item?.uri) {
                const result = await addToSpotifyQueue(t, item.uri);
                setQueueStatus({ trackTitle: candidate.track.title, artist: candidate.track.artist, ...result });
                if (result.ok) {
                  recordPlay(candidate.track.artist);
                  autopilotHistoryRef.current = [
                    ...autopilotHistoryRef.current,
                    { id: candidate.track.id, artist: candidate.track.artist, title: candidate.track.title },
                  ].slice(-10);
                }
                queued = true;
                break;
              }
            }
            if (!queued) {
              setQueueStatus({ trackTitle: allPicks[0].track.title, artist: allPicks[0].track.artist, ok: false, error: "Introuvable sur Spotify" });
            }
          })();
        } else {
          setQueueStatus({ trackTitle: '—', artist: '—', ok: false, error: 'Aucune piste éligible' });
        }
      }
    } catch (_) {}
  }, []);

  useEffect(() => {
    if (!token) return;
    poll();
    const iv = setInterval(poll, 5000);
    return () => clearInterval(iv);
  }, [token, poll]);

  // ── Page Visibility API ───────────────────────────────────────────────────
  useEffect(() => {
    const onVisible = () => { if (!document.hidden) poll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [poll]);

  // ── Suggestions ───────────────────────────────────────────────────────────
  // Toujours actif — y compris en autopilot (pour que les boutons manuels
  // rebattre / ✕ / intention fonctionnent). Le poll gère le pick en parallèle
  // sur des suggestions fraîches calculées inline ; ici on met à jour l'affichage.
  useEffect(() => {
    // En MONTER/DESCENDRE, utiliser l'énergie interpolée du poll → même pool que la file autopilot
    const effectiveTrack = (intention === 'MONTER' || intention === 'DESCENDRE') && rampEnergy != null && currentTrack
      ? { ...currentTrack, energie: rampEnergy }
      : currentTrack;

    const getFiltered = (seed) =>
      getSuggestions(effectiveTrack, intention, seed, fallbackTerritoire)
        .filter(s => !unavailableIds.has(s.track.id));

    let result = getFiltered(diceRoll);
    const filledSlots = new Set(result.map(s => s.slot));

    for (let i = 1; i <= 12 && filledSlots.size < 3; i++) {
      for (const s of getFiltered(diceRoll + i * 997)) {
        if (!filledSlots.has(s.slot)) {
          result.push(s);
          filledSlots.add(s.slot);
        }
      }
    }

    // Last resort : si un slot est toujours vide après 12 alternates,
    // on ignore le filtre unavailable pour ce slot (le TrackCard montrera
    // "INDISPONIBLE" mais au moins une carte apparaît).
    if (filledSlots.size < 3) {
      const unfiltered = getSuggestions(currentTrack, intention, diceRoll + 99999, fallbackTerritoire);
      for (const s of unfiltered) {
        if (!filledSlots.has(s.slot)) {
          result.push(s);
          filledSlots.add(s.slot);
        }
      }
    }

    const order = { confort: 0, decouverte: 1, surprise: 2 };
    result.sort((a, b) => order[a.slot] - order[b.slot]);
    setSuggestions(result);
    suggestionsRef.current = result;
    setAddedSlot(null);
  }, [currentTrack, intention, diceRoll, fallbackTerritoire, unavailableIds, excludeVersion, rampEnergy]);

  // ── Cerveau (Claude) : suggestions à partir du morceau réellement en lecture ──
  // Actif hors pilote automatique. En cas d'échec, les cartes du catalogue
  // (calculées ci-dessus) restent affichées : c'est le mode secours.
  const [brainResult,      setBrainResult]      = useState(null);
  const [brainStatus,      setBrainStatus]      = useState("idle"); // idle | loading | ok | error
  const [brainError,       setBrainError]       = useState(null);
  const [brainUnavailable, setBrainUnavailable] = useState(() => new Set());

  useEffect(() => {
    if (!token || !spotifyItem || autopilot) {
      setBrainStatus("idle");
      setBrainResult(null);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    setBrainStatus("loading");
    // Petit délai : absorbe les changements d'intention en rafale.
    const timer = setTimeout(async () => {
      try {
        const t = await getToken();
        if (!t) throw new Error("spotify_token_required");
        const result = await fetchSuggestions({
          token: t,
          current: { title: spotifyItem.name, artist: spotifyItem.spotArtist },
          intention,
          excludedArtists: [...excludedArtists],
          signal: controller.signal,
        });
        if (cancelled) return;
        setBrainResult(result);
        setBrainStatus("ok");
        setBrainError(null);
        setAddedSlot(null);
      } catch (e) {
        if (cancelled || e?.name === "AbortError") return;
        setBrainResult(null);
        setBrainStatus("error");
        setBrainError(e?.message ?? "erreur");
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); controller.abort(); };
  }, [token, spotifyItem?.id, intention, diceRoll, excludeVersion, autopilot]);

  const brainVisible = brainStatus === "ok" ? visibleSuggestions(brainResult, brainUnavailable) : [];
  const brainActive  = brainVisible.length > 0;
  const shown        = brainActive ? brainVisible : suggestions;

  // ── Sync refs ────────────────────────────────────────────────────────────
  useEffect(() => { autopilotActiveRef.current  = autopilot; },          [autopilot]);
  useEffect(() => { intentionRef.current        = intention; },          [intention]);
  useEffect(() => { fallbackRef.current         = fallbackTerritoire; }, [fallbackTerritoire]);
  useEffect(() => { rampSongsRef.current        = rampSongs; },         [rampSongs]);
  useEffect(() => { diceRollRef.current         = diceRoll; },          [diceRoll]);
  useEffect(() => { unavailableIdsRef.current   = unavailableIds; },    [unavailableIds]);

  // ── Mark track unavailable ───────────────────────────────────────────────
  const handleUnavailable = (trackId) => {
    if (typeof trackId === "string" && trackId.startsWith("b:")) {
      // Candidat du cerveau introuvable sur Spotify : le remplaçant du même emplacement prend sa place.
      setBrainUnavailable(prev => prev.has(trackId) ? prev : new Set([...prev, trackId]));
      return;
    }
    setUnavailableIds(prev => {
      if (prev.has(trackId)) return prev;
      const next = new Set([...prev, trackId]);
      try { localStorage.setItem("dq_unavailable_v2", JSON.stringify([...next])); } catch (_) {}
      return next;
    });
  };

  // ── Exclude artist for session ───────────────────────────────────────────
  const handleExclude = (artistName) => {
    excludedArtists.add(artistName);
    setExcludeVersion(v => v + 1);
    setDiceRoll(d => d + 1);
  };

  // ── Feedback (👍 / 👎) ────────────────────────────────────────────────────
  const sendFeedback = async (value) => {
    if (!spotifyItem) return; // rien en lecture
    const entry = {
      catalogueTrackId: currentTrack?.id ?? null,
      spotifyTrackId:   spotifyItem.id,
      trackTitle:       spotifyItem.name,
      trackArtist:      spotifyItem.spotArtist,
      value,
      timestamp:        Date.now(),
    };
    try {
      await addDoc(collection(db, "feedback"), entry);
    } catch (_) {
      setLocalFeedback(prev => [...prev, entry]);
    }
  };

  // ── Add to queue ──────────────────────────────────────────────────────────
  const handleAdd = async (slot, track, spotifyItem) => {
    if (!spotifyItem?.uri) return;
    const t = await getToken();
    if (!t) return;
    try {
      const result = await addToSpotifyQueue(t, spotifyItem.uri);
      if (!result.ok) return; // échec silencieux — le bouton reste cliquable
      setAddedSlot(slot);
      recordPlay(track.artist);
      positionInSess.current += 1;
      if (userId && sessionId) {
        saveInteraction(userId, sessionId, track, "added", positionInSess.current);
      }
    } catch (_) {}
  };

  // ── Toggle autopilot ──────────────────────────────────────────────────────
  const toggleAutopilot = async () => {
    if (autopilot) { setAutopilot(false); setRampEnergy(null); return; }
    autopilotRef.current = { startEnergy: currentTrack?.energie ?? 5, songCount: 0 };
    setAutopilotSongCount(0);
    setAutopilot(true);
    // Seed queue immediately from visible suggestions
    const t = await getToken();
    if (!t) return;
    const pick = chooseAutopilotSuggestion(suggestionsRef.current);
    if (pick) {
      const item = await spotifySearch(t, pick.track.title, pick.track.artist);
      if (item?.uri) {
        const result = await addToSpotifyQueue(t, item.uri);
        setQueueStatus({ trackTitle: pick.track.title, artist: pick.track.artist, ...result });
        if (result.ok) recordPlay(pick.track.artist);
      } else {
        setQueueStatus({ trackTitle: pick.track.title, artist: pick.track.artist, ok: false, error: "Introuvable sur Spotify" });
      }
    }
  };

  // ── Territory display ─────────────────────────────────────────────────────
  const territoire     = currentTrack?.territoire ?? fallbackTerritoire;
  const territoireName = TERRITORY_NAMES[territoire] ?? territoire;

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div style={{
      minHeight: "100dvh",
      background: C.bg,
      color: C.text,
      fontFamily: "'Inter', sans-serif",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
    }}>
      <style>{`
        *{box-sizing:border-box;margin:0;padding:0;}
        @keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}.pulse{animation:pulse 1.5s ease infinite;}
        @keyframes spin{to{transform:rotate(360deg)}}
        @keyframes fadeUp{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}.fadeUp{animation:fadeUp .25s ease both;}
        button:focus-visible{outline:2px solid ${C.accent};outline-offset:2px;}
        .ramp-slider{-webkit-appearance:none;width:100%;height:4px;background:#2a2420;border-radius:2px;outline:none;margin:14px 0 6px;cursor:pointer;}
        .ramp-slider::-webkit-slider-thumb{-webkit-appearance:none;width:28px;height:28px;border-radius:50%;background:${C.accent};cursor:pointer;margin-top:-12px;box-shadow:0 0 0 3px #1a0c00;}
        .ramp-slider::-moz-range-thumb{width:28px;height:28px;border-radius:50%;background:${C.accent};cursor:pointer;border:none;}
        .btn-intention{min-height:56px;background:${C.surface};border:1px solid ${C.border};border-radius:8px;color:${C.textDim};font-family:'Inter',sans-serif;font-size:10px;letter-spacing:0.06em;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:8px 4px;transition:all .15s;}
        .btn-intention.active{background:#1a1000;border-color:${C.accent};color:${C.accent};}
        .btn-feedback{min-height:44px;padding:0 14px;background:transparent;border:1px solid ${C.border};border-radius:6px;color:${C.textDim};font-family:'Inter',sans-serif;font-size:16px;cursor:pointer;transition:all .15s;}
        .btn-feedback:hover{border-color:${C.accent};color:${C.text};}
      `}</style>

      <div style={{ width: "100%", maxWidth: 440, padding: "28px 16px 48px" }}>

        {/* ── Header ── */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
            <span style={{
              fontFamily: "'Righteous', sans-serif",
              fontSize: 28,
              color: C.red,
              textShadow: `0 0 20px ${C.red}66, 0 0 40px ${C.red}33`,
              letterSpacing: "0.02em",
            }}>
              Disquaire
            </span>
            <span style={{ fontSize: 10, color: C.textDim, letterSpacing: "0.15em", textTransform: "uppercase" }}>
              Navigation musicale
            </span>
          </div>
          {token && (
            <button
              onClick={disconnectSpotify}
              title="Déconnecter Spotify"
              style={{
                background: "transparent",
                border: `1px solid ${C.border}`,
                borderRadius: 6,
                color: C.textDim,
                fontFamily: "'Inter', sans-serif",
                fontSize: 9,
                letterSpacing: "0.1em",
                padding: "5px 8px",
                cursor: "pointer",
              }}
            >
              ⏏
            </button>
          )}
        </div>
        <div style={{ height: 1, background: `linear-gradient(to right,${C.accentDim},transparent)`, marginBottom: 28 }} />

        {/* ── Not authenticated ── */}
        {!token && (
          <div style={{ textAlign: "center", padding: "60px 20px" }}>
            <div style={{
              fontFamily: "'Righteous', sans-serif",
              fontSize: 20, color: C.text, marginBottom: 10,
            }}>
              Connecte-toi à Spotify
            </div>
            <div style={{ fontSize: 12, color: C.textDim, marginBottom: 32, lineHeight: 1.7, fontWeight: 300 }}>
              Disquaire détecte le morceau en cours<br />et propose 3 pistes adaptées à ton humeur.
            </div>
            <button
              onClick={redirectToSpotify}
              style={{
                minHeight: 48,
                padding: "0 32px",
                background: "none",
                border: `1px solid ${C.accentDim}`,
                color: C.accent,
                borderRadius: 8,
                fontFamily: "'Inter', sans-serif",
                fontSize: 12,
                letterSpacing: "0.12em",
                cursor: "pointer",
              }}
            >
              CONNEXION SPOTIFY
            </button>
          </div>
        )}

        {/* ── Authenticated ── */}
        {token && (<>

          {/* ── Currently playing ── */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 9, letterSpacing: "0.18em", color: C.textDim, textTransform: "uppercase", marginBottom: 8, fontWeight: 500 }}>
              En lecture
            </div>

            {spotifyItem ? (
              <div style={{
                background: C.surface, border: `1px solid ${C.border}`,
                borderRadius: 8, padding: "12px 14px",
                display: "flex", gap: 12, alignItems: "center",
              }}>
                {spotifyItem.album?.images?.[2]?.url && (
                  <img src={spotifyItem.album.images[2].url} alt=""
                    style={{ width: 48, height: 48, borderRadius: 4, flexShrink: 0 }} />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 9, color: C.green, letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: 4 }}>
                    <span className="pulse">●</span>
                    {classifying && <span style={{ color: C.accent, marginLeft: 8 }}><span style={{ display:"inline-block", animation:"spin 1s linear infinite" }}>◌</span> Classification…</span>}
                    {!classifying && <span style={{ marginLeft: 6 }}>Spotify</span>}
                  </div>
                  <div style={{ fontSize: 14, color: C.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontWeight: 400 }}>
                    {spotifyItem.name}
                  </div>
                  <div style={{ fontSize: 10, color: C.textDim, marginTop: 1 }}>
                    {spotifyItem.spotArtist}
                  </div>
                </div>

                {/* Feedback 👍 / 👎 */}
                <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                  <button className="btn-feedback" onClick={() => sendFeedback("up")} title="J'aime">👍</button>
                  <button className="btn-feedback" onClick={() => sendFeedback("down")} title="Pas pour moi">👎</button>
                </div>
              </div>
            ) : (
              <div style={{
                background: C.surface, border: `1px solid ${C.border}`,
                borderRadius: 8, padding: "16px",
                color: C.textDim, fontSize: 12, fontWeight: 300,
              }}>
                Lance un morceau sur Spotify — Disquaire le capte automatiquement.
              </div>
            )}
          </div>

          {/* ── Territory ── */}
          {spotifyItem && (
            <div style={{
              marginBottom: 16, padding: "7px 12px",
              background: C.surface, border: `1px solid ${C.border}`,
              borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "space-between",
            }}>
              <span style={{ fontSize: 9, color: C.textDim, letterSpacing: "0.12em", textTransform: "uppercase" }}>
                Territoire
              </span>
              <span style={{ fontSize: 11, color: C.accent, fontWeight: 500 }}>
                {territoire} · {territoireName}
              </span>
            </div>
          )}

          {/* ── Intention grid 2×2 ── */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 9, letterSpacing: "0.18em", color: C.textDim, textTransform: "uppercase", marginBottom: 8, fontWeight: 500 }}>
              Intention
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {[
                { k: "STABLE",     label: "Stable",     icon: "▬" },
                { k: "MONTER",     label: "Monter",     icon: "▲" },
                { k: "DESCENDRE",  label: "Descendre",  icon: "▼" },
                { k: "SURPRENDRE", label: "Surprendre", icon: "◈" },
              ].map(({ k, label, icon }) => (
                <button
                  key={k}
                  className={`btn-intention${intention === k ? " active" : ""}`}
                  onClick={() => setIntention(k)}
                >
                  <div style={{ fontSize: 16 }}>{icon}</div>
                  <div>{label}</div>
                </button>
              ))}
            </div>
          </div>

          {/* ── Ramp control ── */}
          {(intention === "MONTER" || intention === "DESCENDRE") && (
            <div style={{
              marginBottom: 14, padding: "12px 14px 14px",
              background: C.surface, border: `1px solid ${C.border}`,
              borderRadius: 8,
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <span style={{ fontSize: 9, color: C.textDim, letterSpacing: "0.12em", textTransform: "uppercase" }}>
                  {intention === "MONTER" ? "Montée" : "Descente"} en
                </span>
                <span style={{ fontSize: 14, color: C.accent }}>
                  {rampSongs} <span style={{ fontSize: 10 }}>chanson{rampSongs > 1 ? "s" : ""}</span>
                  <span style={{ fontSize: 9, color: C.textDim, marginLeft: 8 }}>~{Math.round(rampSongs * 3.5)} min</span>
                </span>
              </div>
              <input
                type="range" className="ramp-slider"
                min="1" max="10" step="1"
                value={rampSongs}
                onChange={e => setRampSongs(+e.target.value)}
              />
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 8, color: "#333", marginTop: -2 }}>
                {[1,2,3,4,5,6,7,8,9,10].map(n => (
                  <span key={n} style={{ color: n === rampSongs ? C.accentDim : "#333" }}>|</span>
                ))}
              </div>

              {autopilot && (
                <div style={{ marginTop: 12 }}>
                  {autopilotSongCount >= rampSongs ? (
                    <div style={{ fontSize: 9, color: C.green, textAlign: "center", letterSpacing: "0.08em" }}>
                      ✓ {intention === "MONTER" ? "Montée" : "Descente"} terminée · maintien
                    </div>
                  ) : (
                    <>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: C.textDim, marginBottom: 6 }}>
                        <span>Progression</span>
                        <span>{autopilotSongCount} / {rampSongs} morceaux</span>
                      </div>
                      <div style={{ height: 2, background: C.border, borderRadius: 1, overflow: "hidden" }}>
                        <div style={{
                          height: "100%",
                          width: `${(autopilotSongCount / rampSongs) * 100}%`,
                          background: intention === "MONTER"
                            ? `linear-gradient(to right,${C.blue},#e0673a)`
                            : `linear-gradient(to right,#e0673a,${C.blue})`,
                          transition: "width .5s ease",
                        }} />
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Autopilot toggle ── */}
          <div style={{ marginBottom: 14 }}>
            <button
              onClick={toggleAutopilot}
              style={{
                width: "100%",
                minHeight: 48,
                padding: "0 16px",
                background: autopilot ? "#0d1520" : C.surface,
                border: `1px solid ${autopilot ? C.blue : C.border}`,
                borderRadius: 8,
                color: autopilot ? C.blue : C.textDim,
                fontFamily: "'Inter', sans-serif",
                fontSize: 11,
                letterSpacing: "0.12em",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                transition: "all .2s",
              }}
            >
              <span>◉ PILOTE AUTOMATIQUE</span>
              <span style={{ fontSize: 10, opacity: 0.8 }}>{autopilot ? "ACTIF" : "INACTIF"}</span>
            </button>
            {autopilot && (
              <div style={{ marginTop: 6 }}>
                {queueStatus ? (
                  <div style={{
                    fontSize: 9, textAlign: "center", letterSpacing: "0.06em",
                    color: queueStatus.ok ? C.green : "#e05050",
                    lineHeight: 1.5,
                  }}>
                    {queueStatus.ok
                      ? `→ En file : ${queueStatus.trackTitle} — ${queueStatus.artist}`
                      : `⚠ File échouée : ${queueStatus.error}`
                    }
                  </div>
                ) : (
                  <div style={{ fontSize: 9, color: "#444", textAlign: "center", letterSpacing: "0.08em" }}>
                    {intention === "STABLE" ? "File auto · même ambiance" : intention === "SURPRENDRE" ? "File auto · découvertes" : "File auto · rampe en cours"}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── Divider ── */}
          <div style={{ height: 1, background: `linear-gradient(to right,transparent,${C.border},transparent)`, marginBottom: 16 }} />

          {/* ── Suggestion cards ── */}
          {!spotifyItem ? (
            <div style={{ textAlign: "center", padding: "32px 0", color: C.textDim, fontSize: 12, lineHeight: 1.8, fontWeight: 300 }}>
              Lance un morceau sur Spotify pour commencer.
            </div>
          ) : (
            <div className="fadeUp" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {/* État du cerveau */}
              {!autopilot && (
                <div style={{ fontSize: 9, letterSpacing: "0.1em", textAlign: "center", color: brainStatus === "error" ? "#e05050" : C.textDim, minHeight: 12 }}>
                  {brainStatus === "loading" && <span><span style={{ display: "inline-block", animation: "spin 1s linear infinite" }}>◌</span> Disquaire cherche la suite…</span>}
                  {brainStatus === "ok" && brainActive && "Suite proposée à partir du morceau en cours"}
                  {brainStatus === "error" && `Mode secours : catalogue local (${brainError})`}
                </div>
              )}
              {brainStatus === "loading" && !autopilot
                ? null
                : shown.length > 0
                ? shown.map(({ slot, track }) => (
                    <TrackCard
                      key={slot}
                      slot={slot}
                      track={track}
                      token={token}
                      onAdd={handleAdd}
                      addedSlot={addedSlot}
                      onUnavailable={handleUnavailable}
                      onExclude={handleExclude}
                    />
                  ))
                : (
                  <div style={{ textAlign: "center", padding: "32px 0" }}>
                    <div style={{ color: C.textDim, fontSize: 12, lineHeight: 1.8, fontWeight: 300, marginBottom: 16 }}>
                      Aucune suggestion disponible.
                    </div>
                    <button
                      onClick={() => {
                        localStorage.removeItem("dq_unavailable_v2");
                        setUnavailableIds(new Set());
                      }}
                      style={{
                        background: "transparent",
                        border: `1px solid ${C.border}`,
                        borderRadius: 6,
                        color: C.textDim,
                        fontFamily: "'Inter', sans-serif",
                        fontSize: 10,
                        letterSpacing: "0.1em",
                        padding: "8px 16px",
                        cursor: "pointer",
                      }}
                    >
                      ↺ Réinitialiser la liste noire
                    </button>
                  </div>
                )
              }

              {shown.length > 0 && !(brainStatus === "loading" && !autopilot) && (
                <button
                  onClick={() => setDiceRoll(d => d + 1)}
                  style={{
                    marginTop: 4, minHeight: 44,
                    background: "none",
                    border: `1px solid ${C.border}`,
                    borderRadius: 8,
                    color: C.textDim,
                    fontFamily: "'Inter', sans-serif",
                    fontSize: 10,
                    letterSpacing: "0.12em",
                    cursor: "pointer",
                    width: "100%",
                    transition: "all .15s",
                  }}
                >
                  ⟳ REBATTRE LES DÉS
                </button>
              )}
            </div>
          )}

          {/* ── Footer ── */}
          <div style={{ marginTop: 36, textAlign: "center", fontSize: 9, color: "#2a2420", letterSpacing: "0.15em" }}>
            DISQUAIRE · v0.3
          </div>
        </>)}
      </div>
    </div>
  );
}
