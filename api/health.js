/**
 * api/health.js — auto-diagnostic de Disquaire.
 *
 * GET /api/health        → vérifie que la clé Anthropic et le modèle répondent, sur un scénario fixe.
 * GET /api/health?s=2    → autre scénario fixe (1 à 4).
 *
 * Sans authentification, donc volontairement bridé : les scénarios sont figés (aucun texte libre)
 * et chaque réponse est gardée dix minutes en mémoire, pour qu'on ne puisse pas s'en servir
 * pour dépenser la clé.
 */

import { clampContext } from '../lib/suggestCore.js';
import { askClaude, DEFAULT_MODEL } from '../lib/claudeClient.js';

export const config = { maxDuration: 30 };

const SCENARIOS = {
  1: { now: '23:30', intention: 'STABLE',
       current: { title: 'Billie Jean', artist: 'Michael Jackson' },
       recent: [{ title: 'Le Freak', artist: 'Chic' }, { title: 'Kiss', artist: 'Prince' }] },
  2: { now: '22:15', intention: 'MONTER',
       current: { title: 'Aïcha', artist: 'Khaled' },
       recent: [{ title: 'Chan Chan', artist: 'Buena Vista Social Club' }, { title: 'Ya Rayah', artist: 'Rachid Taha' }] },
  3: { now: '01:10', intention: 'STABLE',
       current: { title: 'Cola', artist: 'CamelPhat, Elderbrook' },
       recent: [{ title: 'Losing It', artist: 'FISHER' }, { title: 'Opus', artist: 'Eric Prydz' }] },
  4: { now: '20:30', intention: 'STABLE',
       current: { title: 'Chan Chan', artist: 'Buena Vista Social Club' },
       recent: [{ title: 'Sodade', artist: 'Cesária Évora' }] },
};

const TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // scénario → { at, body }

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });

  const id = Number(req.query?.s ?? 1);
  const scenario = SCENARIOS[id];
  if (!scenario) return res.status(400).json({ error: 'unknown_scenario' });

  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) {
    return res.status(200).json({ ...hit.body, cached: true });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(200).json({ ok: false, error: 'anthropic_key_missing' });

  const model = process.env.SUGGEST_MODEL || DEFAULT_MODEL;
  const result = await askClaude(clampContext(scenario), { apiKey, model });

  const body = result.ok
    ? { ok: true, version: '0.3', model: result.model, ms: result.ms, scenario, suggestions: result.suggestions }
    : { ok: false, version: '0.3', model, error: result.error, upstream: result.upstream ?? null, detail: result.detail ?? null };

  if (result.ok) cache.set(id, { at: Date.now(), body });
  return res.status(200).json(body);
}
