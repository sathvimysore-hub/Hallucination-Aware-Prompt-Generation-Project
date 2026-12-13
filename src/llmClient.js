/**
 * Zero-dependency LLM API adapter supporting Google Gemini and OpenAI-compatible endpoints.
 * Used only when the user explicitly supplies an API key for Live LLM mode.
 */

/**
 * Call Google Gemini generateContent API.
 * @param {{ apiKey: string, model?: string, systemPrompt: string, userPrompt: string }} params
 * @returns {Promise<string>}
 */
async function callGemini({ apiKey, model = 'gemini-2.5-flash', systemPrompt, userPrompt }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    systemInstruction: {
      parts: [{ text: systemPrompt }]
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userPrompt }]
      }
    ],
    generationConfig: {
      temperature: 0.2
    }
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text.trim()) {
    throw new Error('Gemini API returned an empty response.');
  }
  return text.trim();
}

/**
 * Call OpenAI-compatible chat completions API.
 * @param {{ apiKey: string, model?: string, baseUrl?: string, systemPrompt: string, userPrompt: string }} params
 * @returns {Promise<string>}
 */
async function callOpenAICompatible({
  apiKey,
  model = 'gpt-4o-mini',
  baseUrl = 'https://api.openai.com/v1',
  systemPrompt,
  userPrompt
}) {
  const endpoint = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI-compatible API error (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text.trim()) {
    throw new Error('OpenAI-compatible API returned an empty response.');
  }
  return text.trim();
}

/**
 * Dispatch a prompt to the configured live LLM provider.
 * @param {{ provider: 'gemini'|'openai', apiKey: string, model?: string, baseUrl?: string, systemPrompt: string, userPrompt: string }} params
 * @returns {Promise<string>}
 */
export async function generateLiveResponse(params) {
  if (!params.apiKey) {
    throw new Error('API key is required for Live LLM mode.');
  }
  if (params.provider === 'openai') {
    return callOpenAICompatible(params);
  }
  return callGemini(params);
}
