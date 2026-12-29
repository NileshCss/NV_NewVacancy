'use strict';

/**
 * groq.js — Groq API config + callGroq() helper
 * Drop-in replacement for anthropic.js callClaude() signature.
 *
 * Used by: aiExtractorService.js, extractJob.service.js, fakeJobDetector.service.js
 * SmartMatch continues to use anthropic.js — untouched.
 *
 * Groq model fallback chain (override primary with GROQ_MODEL env var):
 *   openai/gpt-oss-120b  ← primary (best quality)
 *   openai/gpt-oss-20b   ← fast fallback
 *   qwen/qwen3.8-27b     ← secondary fallback
 */

const Groq = require('groq-sdk');

if (!process.env.GROQ_API_KEY) {
  console.warn('[Config] GROQ_API_KEY is not set — job URL auto-fill will not work');
}

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY || '',
  timeout: 30000,
  maxRetries: 2,
});

// Ordered model fallback chain (env-configurable primary)
const MODEL_CHAIN = (process.env.GROQ_MODEL ? [process.env.GROQ_MODEL.trim()] : [])
  .concat(['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'])
  .filter((m, i, a) => m && a.indexOf(m) === i);

const DEFAULT_MODEL = MODEL_CHAIN[0];

/**
 * Call Groq with a system prompt + user content.
 * Returns parsed JSON — same interface as callClaude() in anthropic.js.
 * Automatically falls back across MODEL_CHAIN on 404/model_not_found or 429 errors.
 *
 * @param {string} systemPrompt
 * @param {string} userContent
 * @param {number} maxTokens    Default 2000
 * @returns {Promise<object>}   Parsed JSON from the model
 */
async function callGroq(systemPrompt, userContent, maxTokens = 2000) {
  const start = Date.now();
  let lastErr = null;

  for (const model of MODEL_CHAIN) {
    const reqBase = {
      model,
      max_tokens:  Math.max(maxTokens, 2000),
      temperature: 0.1,   // low temp for consistent structured output
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userContent  },
      ],
    };

    const isGptOss = model.startsWith('openai/gpt-oss');
    let response;

    try {
      const payload = isGptOss ? { ...reqBase, reasoning_effort: 'low' } : reqBase;
      response = await groq.chat.completions.create(payload);
    } catch (err) {
      const msg = String(err?.message || '');
      const status = err?.status || err?.response?.status;

      // If reasoning_effort is unsupported for this model, retry once without it
      if (isGptOss && status === 400 && /reasoning_effort/i.test(msg)) {
        try {
          response = await groq.chat.completions.create(reqBase);
        } catch (retryErr) {
          lastErr = retryErr;
          console.warn(`[Groq] Model ${model} retry without reasoning_effort failed: ${retryErr.message}`);
          continue;
        }
      } else if (
        status === 404 ||
        status === 429 ||
        /model_not_found|does not exist|rate limit/i.test(msg)
      ) {
        lastErr = err;
        console.warn(`[Groq] Model ${model} unavailable (${status || 'error'}): ${msg} — trying next fallback`);
        continue;
      } else {
        console.error('[Groq][callGroq]', msg);
        throw new Error(`Groq service error: ${msg}`);
      }
    }

    const raw = response?.choices?.[0]?.message?.content || '';
    if (!raw.trim()) {
      lastErr = new Error(`Empty response from Groq model ${model}`);
      console.warn(`[Groq] Empty response from ${model} — trying next fallback`);
      continue;
    }

    // Strip markdown fences before parsing (same as anthropic.js)
    const clean = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();

    // Find JSON boundaries in case model adds prose
    const jsonStart = clean.indexOf('{');
    const jsonEnd   = clean.lastIndexOf('}');
    if (jsonStart === -1 || jsonEnd === -1) {
      lastErr = new SyntaxError(`No JSON object found in Groq response (${model})`);
      console.warn(`[Groq] No JSON object in response from ${model} — trying next fallback`);
      continue;
    }
    const jsonStr = clean.substring(jsonStart, jsonEnd + 1);

    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      try {
        // Fix common trailing-comma issues and retry
        const fixed = jsonStr
          .replace(/,\s*}/g, '}')
          .replace(/,\s*]/g, ']');
        parsed = JSON.parse(fixed);
      } catch (parseErr) {
        console.error('[Groq][callGroq]', parseErr.message);
        throw new Error('Groq returned invalid JSON. Please try again.');
      }
    }

    console.log(`[Groq] Response in ${Date.now() - start}ms | model: ${model}`);
    return parsed;
  }

  const finalMsg = lastErr?.message || 'All Groq models failed';
  console.error('[Groq][callGroq]', finalMsg);
  if (lastErr instanceof SyntaxError) {
    throw new Error('Groq returned invalid JSON. Please try again.');
  }
  throw new Error(`Groq service error: ${finalMsg}`);
}

module.exports = { groq, callGroq, DEFAULT_MODEL, MODEL_CHAIN };
