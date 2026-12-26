import { GoogleGenerativeAI } from '@google/generative-ai';

// Os defaults dos fallbacks ficaram apontando para modelos que a conta não
// consegue mais usar, e como o log não mostrava o motivo isso passou meses
// despercebido (verificado em 2026-09-02):
//   - llama-3.3-70b-versatile: ainda existe na Groq, mas só no tier
//     Enterprise -> 404 "does not exist or you do not have access to it"
//   - openai/gpt-oss-120b:free: a variante gratuita foi extinta na
//     OpenRouter -> 404 indicando o slug pago como substituto
// Modelo gratuito é frágil por natureza (some sem aviso, foi o que houve
// aqui). Se voltar a dar 404, conferir os :free em /api/v1/models da
// OpenRouter e a lista da Groq, ou definir GROQ_MODEL/OPENROUTER_MODEL nas
// env vars do app no Coolify — que vencem estes defaults sem mudar código.
// OPENROUTER_MODEL aceita uma lista separada por vírgula: a OpenRouter tenta
// cada modelo em ordem (parâmetro `models`), o que contorna o 429 frequente
// dos :free. Em 2026-12-26 o z-ai/glm-5.2:free foi extinto (404).
const GEMINI_MODEL     = process.env.GEMINI_MODEL     ?? 'gemini-2.5-flash-lite';
const GROQ_MODEL       = process.env.GROQ_MODEL       ?? 'openai/gpt-oss-20b';
const OPENROUTER_MODELS = (process.env.OPENROUTER_MODEL ??
  'z-ai/glm-5.3:free,nvidia/nemotron-3.5-super-vl:free,google/gemma-4-31b-it:free')
  .split(',').map((m) => m.trim()).filter(Boolean);

function mensagemDoErro(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function deveUsarFallback(err: unknown): boolean {
  const msg = mensagemDoErro(err);
  return (
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('Too Many') ||
    msg.includes('Service Unavailable') ||
    msg.includes('RESOURCE_EXHAUSTED') || // Gemini SDK quota
    msg.includes('API_KEY_INVALID') ||   // chave inválida → tenta próximo
    msg.includes('400') ||
    msg.includes('not found') ||
    msg.includes('404') ||
    msg.includes('timeout') ||            // Gemini travado → próximo
    msg.includes('não configurada') ||
    msg.includes('not configured')
  );
}

async function callGemini(prompt: string): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY não configurada');

  const genAI = new GoogleGenerativeAI(key);
  const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

  const timeoutMs = 25000;
  const result = await Promise.race([
    model.generateContent(prompt),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Gemini timeout')), timeoutMs)
    ),
  ]);
  return result.response.text().trim();
}

async function callOpenAICompat(
  url: string,
  key: string,
  model: string | string[],
  prompt: string,
  nome: string
): Promise<string> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${key}`,
    },
    body: JSON.stringify({
      // lista -> `models` (fallback nativo da OpenRouter); string -> `model`
      ...(Array.isArray(model) ? { models: model } : { model }),
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 2048,
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${nome} ${res.status}: ${body}`);
  }

  const data = await res.json() as {
    choices: { message: { content: string } }[];
  };

  return data.choices[0]?.message?.content?.trim() ?? '';
}

async function callGroq(prompt: string): Promise<string> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('GROQ_API_KEY não configurada');
  return callOpenAICompat('https://api.groq.com/openai/v1/chat/completions', key, GROQ_MODEL, prompt, 'Groq');
}

async function callOpenRouter(prompt: string): Promise<string> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('OPENROUTER_API_KEY não configurada');
  return callOpenAICompat('https://openrouter.ai/api/v1/chat/completions', key, OPENROUTER_MODELS, prompt, 'OpenRouter');
}

export async function generateText(prompt: string): Promise<string> {
  // 1. Gemini (primário)
  try {
    return await callGemini(prompt);
  } catch (err) {
    if (!deveUsarFallback(err)) throw err;
    console.warn(`[ai-provider] Gemini falhou (${mensagemDoErro(err).slice(0, 300)}), tentando Groq...`);
  }

  // 2. Groq (primeiro fallback)
  try {
    return await callGroq(prompt);
  } catch (err) {
    if (!deveUsarFallback(err)) throw err;
    console.warn(`[ai-provider] Groq falhou (${mensagemDoErro(err).slice(0, 300)}), tentando OpenRouter...`);
  }

  // 3. OpenRouter (segundo fallback) — último da cascata: o erro sobe pro
  // chamador, mas é registrado aqui porque lá em cima ele vira só `erros++`.
  try {
    return await callOpenRouter(prompt);
  } catch (err) {
    console.warn(`[ai-provider] OpenRouter falhou (${mensagemDoErro(err).slice(0, 300)}) — cascata esgotada`);
    throw err;
  }
}
