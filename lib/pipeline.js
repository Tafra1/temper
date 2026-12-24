// lib/pipeline.js — la chaîne complète d'une suggestion, partagée par api/suggest.js et api/health.js :
//   1. mesurer le tempo du point de départ ;
//   2. en déduire la fourchette visée par l'intention ;
//   3. demander des candidats au cerveau ;
//   4. mesurer le tempo de chaque candidat et classer par respect de la fourchette.

import { askClaude, DEFAULT_MODEL } from './claudeClient.js';
import { lookupBpm, lookupMany } from './bpmLookup.js';
import { targetWindow, rankByTempo, feltTempo } from './tempo.js';
import { SLOTS } from './suggestCore.js';

export async function suggest(ctx, env = process.env) {
  const started = Date.now();
  const bpmKey = env.GETSONGBPM_KEY;

  const measured = ctx.current ? await lookupBpm(ctx.current.title, ctx.current.artist, bpmKey) : null;
  const anchor = ctx.intention === 'STABLE' ? ctx.anchorBpm ?? null : null;
  const window = targetWindow(ctx.intention, measured?.bpm, { anchor });
  const tempo = { current: measured?.bpm ?? null, key: measured?.key ?? null, source: measured?.source ?? null, window, anchor, meter: measured?.meter ?? null, raw: measured?.raw ?? null };

  const result = await askClaude({ ...ctx, tempo }, {
    apiKey: env.ANTHROPIC_API_KEY,
    model: env.SUGGEST_MODEL || DEFAULT_MODEL,
  });
  if (!result.ok) return { ...result, tempo };

  const flat = SLOTS.flatMap(slot => result.suggestions[slot].map(c => ({ slot, c })));
  const tempos = await lookupMany(flat.map(x => x.c), bpmKey);
  flat.forEach((x, i) => {
    x.c.estimate = feltTempo(x.c.bpm) ?? null;           // ce que le cerveau annonçait, gardé pour contrôle
    x.c.bpm = x.c.estimate;
    x.c.measuredBpm = tempos[i]?.bpm ?? null;
    x.c.measuredMeter = tempos[i]?.meter ?? null;
  });

  const suggestions = {};
  for (const slot of SLOTS) {
    // En mode SURPRENDRE, ou pour l'emplacement « surprise », le tempo informe mais ne trie pas.
    const constrained = window && slot !== 'surprise';
    suggestions[slot] = rankByTempo(result.suggestions[slot], constrained ? window : null, { baseMeter: tempo.meter })
      .map(c => (constrained ? c : { ...c, onTarget: null }));
  }
  return { ...result, suggestions, tempo, ms: Date.now() - started };
}
