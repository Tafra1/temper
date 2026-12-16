// lib/claudeClient.js — appel à l'API Anthropic, partagé par api/suggest.js et api/health.js.

import {
  buildSystemPrompt, buildUserPrompt, parseModelJson, sanitizeSuggestions, countSuggestions,
} from './suggestCore.js';

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
const TIMEOUT_MS = 25000;

/**
 * Demande à Claude la suite pour un contexte déjà nettoyé (clampContext).
 * @returns {{ok:true, suggestions, model, ms} | {ok:false, status, error, upstream?, detail?}}
 */
export async function askClaude(ctx, { apiKey, model = DEFAULT_MODEL } = {}) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 900,
        system: buildSystemPrompt(),
        messages: [{ role: 'user', content: buildUserPrompt(ctx) }],
      }),
    });

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300);
      return { ok: false, status: 502, error: 'anthropic_error', upstream: response.status, detail };
    }

    const data = await response.json();
    const text = (data?.content ?? [])
      .filter(part => part?.type === 'text')
      .map(part => part.text)
      .join('');

    const parsed = parseModelJson(text);
    if (!parsed) return { ok: false, status: 502, error: 'model_output_unreadable' };

    const suggestions = sanitizeSuggestions(parsed, ctx);
    if (countSuggestions(suggestions) === 0) {
      return { ok: false, status: 502, error: 'no_usable_suggestion' };
    }

    return { ok: true, suggestions, model, ms: Date.now() - started };
  } catch (e) {
    const aborted = e?.name === 'AbortError';
    return { ok: false, status: aborted ? 504 : 500, error: aborted ? 'anthropic_timeout' : 'server_error' };
  } finally {
    clearTimeout(timer);
  }
}
