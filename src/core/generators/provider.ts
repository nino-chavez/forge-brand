/**
 * AI Provider
 *
 * Text generators (palette, fonts, voice, identity) call Claude. The direct
 * Anthropic API comes first: the operator's Anthropic plan includes monthly
 * API credit, and OpenRouter adds its fee on a separately billed balance.
 * OpenRouter stays as a fallback, and is still what image generation uses.
 * AI Gateway/OIDC is available as a third option for Vercel-deployed apps.
 *
 * Priority: ANTHROPIC_API_KEY → OPENROUTER_API_KEY → VERCEL_OIDC_TOKEN
 */

const ANTHROPIC_MODEL = 'claude-sonnet-5-5';
const OPENROUTER_MODEL = 'anthropic/claude-sonnet-4';

/**
 * Call an LLM. Uses the direct Anthropic API when a key is set.
 * `model` overrides the default for the provider that handles the call.
 */
export async function callModel(prompt: string, model?: string): Promise<string> {
  // 1. Direct Anthropic (preferred — draws on the plan's API credit)
  if (process.env.ANTHROPIC_API_KEY) {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2026-10-21',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: model || ANTHROPIC_MODEL,
        // Sonnet 5.5 thinks adaptively by default and thinking counts toward
        // max_tokens, so leave room beyond the ~4K-token proposals.
        max_tokens: 16000,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`Anthropic error (${response.status}): ${err}`);
    }

    const data = await response.json() as {
      stop_reason: string;
      content: Array<{ type: string; text?: string }>;
    };
    if (data.stop_reason === 'refusal') {
      throw new Error('Anthropic declined this request (stop_reason: refusal). Rephrase the brief and retry.');
    }
    const text = data.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
    if (!text) throw new Error(`No text in Anthropic response (stop_reason: ${data.stop_reason})`);
    return text;
  }

  // 2. OpenRouter (fallback)
  if (process.env.OPENROUTER_API_KEY) {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://github.com/nino-chavez/brand-forge',
        'X-Title': 'brand-forge',
      },
      body: JSON.stringify({
        model: model || OPENROUTER_MODEL,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 4096,
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`OpenRouter error (${response.status}): ${err}`);
    }

    const data = await response.json() as {
      choices: Array<{ message: { content: string } }>;
    };
    return data.choices[0].message.content;
  }

  // 3. AI Gateway (for Vercel-deployed apps — requires `ai` package installed separately)
  if (process.env.VERCEL_OIDC_TOKEN) {
    try {
      // Dynamic import — ai package is optional, not in dependencies
      const aiModule = await (Function('return import("ai")')() as Promise<any>);
      const result = await aiModule.generateText({
        model: model || OPENROUTER_MODEL,
        prompt,
      });
      return result.text;
    } catch {
      throw new Error(
        'VERCEL_OIDC_TOKEN is set but the `ai` package is not installed.\n' +
        'Run: npm install ai   — or use ANTHROPIC_API_KEY instead.',
      );
    }
  }

  throw new Error(
    'No AI provider configured. Set one of:\n' +
    '  ANTHROPIC_API_KEY   (recommended — direct Anthropic access)\n' +
    '  OPENROUTER_API_KEY  (fallback; also used for image generation)\n' +
    '  VERCEL_OIDC_TOKEN   (run vercel link + vercel env pull)',
  );
}
