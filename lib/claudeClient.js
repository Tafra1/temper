// lib/claudeClient.js — appel à l'API Anthropic, partagé par api/suggest.js et api/health.js.

import {
  buildSystemPrompt, buildUserPrompt, parseModelJson, sanitizeSuggestions, countSuggestions,
} from './suggestCore.js';

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
const TIMEOUT_MS = 25000;

const ITEM = {
  type: 'object',
  properties: { title: { type: 'string' }, artist: { type: 'string' }, bpm: { type: 'integer' }, why: { type: 'string' } },
  required: ['title', 'artist', 'bpm', 'why'],
  additionalProperties: false,
};
const SCHEMA = {
  type: 'object',
  properties: {
    confort: { type: 'array', items: ITEM },
    decouverte: { type: 'array', items: ITEM },
    surprise: { type: 'array', items: ITEM },
  },
  required: ['confort', 'decouverte', 'surprise'],
  additionalProperties: false,
};

// Les modèles récents réfléchissent par défaut, et cette réflexion est décomptée de max_tokens.
// Pour une réponse rapide, on la coupe : la syntaxe dépend du modèle (documentation « Thinking »).
function thinkingOff(model) {
  if (model.startsWith('claude-haiku')) return { type: 'disabled' };
  return { type: 'between_tools' };
}

/**
 * Variantes de requête, de la plus précise à la plus tolérante. Si l'API refuse la première
 * (erreur 400 : paramètre non reconnu par ce modèle), on essaie la suivante.
 */
export function requestVariants(model) {
  return [
    { name: 'schema', max_tokens: 2500, thinking: thinkingOff(model),
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } } },
    { name: 'effort-bas', max_tokens: 3000, output_config: { effort: 'low' } },
    { name: 'minimal', max_tokens: 6000 },
  ];
}

async function callOnce({ apiKey, model, ctx, variant, signal }) {
  const { name: _name, ...params } = variant;
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      system: buildSystemPrompt(),
      messages: [{ role: 'user', content: buildUserPrompt(ctx) }],
      ...params,
    }),
  });
  return response;
}

/**
 * Demande à Claude la suite pour un contexte déjà nettoyé (clampContext).
 * @returns {{ok:true, suggestions, model, ms, variant, usage} | {ok:false, status, error, ...}}
 */
export async function askClaude(ctx, { apiKey, model = DEFAULT_MODEL } = {}) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let last = { ok: false, status: 502, error: 'anthropic_error' };
  try {
    for (const variant of requestVariants(model)) {
      const response = await callOnce({ apiKey, model, ctx, variant, signal: controller.signal });

      if (!response.ok) {
        const detail = (await response.text()).slice(0, 300);
        last = { ok: false, status: 502, error: 'anthropic_error', upstream: response.status, detail, variant: variant.name };
        if (response.status === 400) continue;   // paramètre refusé : variante suivante
        return last;                             // clé, crédit, surcharge : inutile d'insister
      }

      const data = await response.json();
      const blocks = Array.isArray(data?.content) ? data.content : [];
      const text = blocks.filter(b => b?.type === 'text').map(b => b.text).join('');
      const debug = {
        variant: variant.name,
        stop_reason: data?.stop_reason ?? null,
        usage: data?.usage ? { input: data.usage.input_tokens, output: data.usage.output_tokens } : null,
      };

      const parsed = parseModelJson(text);
      if (!parsed) {
        last = { ok: false, status: 502, error: 'model_output_unreadable', ...debug,
                 blocks: blocks.map(b => b?.type), head: text.slice(0, 160) };
        continue;                                // souvent une réponse tronquée : variante plus large
      }

      const suggestions = sanitizeSuggestions(parsed, ctx);
      if (countSuggestions(suggestions) === 0) {
        last = { ok: false, status: 502, error: 'no_usable_suggestion', ...debug };
        continue;
      }
      return { ok: true, suggestions, model, ms: Date.now() - started, ...debug };
    }
    return last;
  } catch (e) {
    const aborted = e?.name === 'AbortError';
    return { ok: false, status: aborted ? 504 : 500, error: aborted ? 'anthropic_timeout' : 'server_error', variant: last.variant ?? null };
  } finally {
    clearTimeout(timer);
  }
}
