/**
 * api/classify.js — Vercel serverless proxy pour Anthropic
 * Classifie un artiste/morceau inconnu dans un territoire Disquaire.
 * Modèle : claude-haiku-4-5-20251001 (rapide, peu coûteux)
 */

const TERRITORIES = {
  T1A: 'Électronique planant (Khruangbin, Tycho, Bonobo)',
  T1B: 'Cubain chaleureux (Buena Vista Social Club, Ibrahim Ferrer)',
  T1C: 'Méditerranéen / Arabe contemplatif (Fairuz, Om Kalthoum)',
  T2A: 'Latin dansant / Salsa (Fania All Stars, Rubén Blades)',
  T2B: 'Oriental endiablé / Raï (Khaled, Rachid Taha, Acid Arab)',
  T2D: 'Électronique qui pulse (Bonobo, Four Tet, Nicolas Jaar)',
  T3:  'Chanson française / Pop 80s (Téléphone, Bashung, Goldman)',
  T4:  'House / Dance floor (Daft Punk, Disclosure)',
  T5:  'Danse / Festival (Fisher, Chemical Brothers, LCD Soundsystem)',
  T6:  'Late Night / Trip-hop (Massive Attack, Portishead)',
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { artist, track } = req.body || {};
  if (!artist) return res.status(400).json({ error: 'artist required' });

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'ANTHROPIC_API_KEY not set' });

  const territoriesDesc = Object.entries(TERRITORIES)
    .map(([id, desc]) => `${id}: ${desc}`)
    .join('\n');

  const prompt = `Tu es un expert en musique. Classifie cet artiste dans le territoire le plus proche.

Artiste : ${artist}${track ? `\nMorceau : ${track}` : ''}

Territoires disponibles :
${territoriesDesc}

Réponds uniquement avec un JSON : {"territoire":"T??","confidence":0.0}
confidence entre 0 et 1. Si tu n'es pas sûr, mets confidence < 0.6.`;

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 64,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      return res.status(502).json({ error: 'Anthropic error', detail: err });
    }

    const data = await response.json();
    const text = data?.content?.[0]?.text ?? '';

    // Parse JSON from model response
    const jsonMatch = text.match(/\{[\s\S]*?\}/);
    if (!jsonMatch) return res.status(200).json({ territoire: null, confidence: 0 });

    const parsed = JSON.parse(jsonMatch[0]);
    const territoire = Object.keys(TERRITORIES).includes(parsed.territoire)
      ? parsed.territoire
      : null;

    return res.status(200).json({
      territoire,
      confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0,
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
