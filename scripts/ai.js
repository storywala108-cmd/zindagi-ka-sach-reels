// Free Gemini calls for the story engine: JSON replies, a model fallback chain, short waits when a model is busy.
// Only free-tier models are listed; when every one of them is out of quota the run stops (never a paid service).
'use strict';

const WRITERS = ['gemini-4-hydrogen', 'gemini-4-helium', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const EYES = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-helium', 'gemini-3.6-flash', 'gemma-4-31b-it'];
const WEAK = /lite|gemma/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const resting = {}; // model -> time until which it is skipped (busy / out of quota in this run)

function parseJson(text) {
  const t = String(text).replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(t); } catch { /* try the outermost {...} */ }
  if (t.startsWith('[')) return JSON.parse(t.slice(0, t.lastIndexOf(']') + 1));
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('reply is not JSON');
}

// parts: string or Gemini parts array. check(json) must return the normalised object or throw (the next model is then tried).
async function askJson(env, log, { parts, check = (x) => x, models, role = 'writer', temperature = 0.8, timeoutMs = role === 'eyes' ? 40000 : 120000, rounds = 3, name = 'ai', strongOnly = false }) {
  if (!env.GEMINI_API_KEY) throw new Error('Missing in .env: GEMINI_API_KEY');
  const list = models || (role === 'eyes' ? EYES : (env.GEMINI_WRITER_MODELS || '').split(',').map((m) => m.trim()).filter(Boolean));
  const chain = (list.length ? list : WRITERS).filter((m) => !strongOnly || !WEAK.test(m)); // strongOnly: better no answer than a weak model's
  let last = '', hint = '';
  for (let round = 0; round < rounds; round++) {
    for (const model of chain) {
      if ((resting[model] || 0) > Date.now()) continue;
      const p = typeof parts === 'string' ? [{ text: parts + hint }] : [...parts, ...(hint ? [{ text: hint }] : [])];
      const t0 = Date.now();
      let r, body;
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', signal: AbortSignal.timeout(timeoutMs),
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
          body: JSON.stringify({ contents: [{ role: 'user', parts: p }], generationConfig: { responseMimeType: 'application/json', temperature } }),
        });
        body = await r.json();
      } catch (e) { last = `${model}: ${e.message}`; resting[model] = Date.now() + 60000; log(`${name}: ${last}`); continue; }
      if (!r.ok) {
        last = `${model} HTTP ${r.status}`;
        const msg = JSON.stringify(body);
        // a daily quota is gone for this run; a busy model or a per-minute limit is tried again a little later
        resting[model] = Date.now() + (/PerDay/i.test(msg) || r.status === 404 ? 6 * 3600e3 : r.status === 429 ? 45000 : 20000);
        log(`${name}: ${last}${/PerDay/i.test(msg) ? ' (daily free quota used)' : ''}`);
        continue;
      }
      try {
        const out = check(parseJson((body.candidates?.[0]?.content?.parts || []).filter((x) => !x.thought).map((x) => x.text || '').join('')));
        log(`${name}: ok with ${model} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
        return Object.assign(out, { _model: model });
      } catch (e) {
        last = `${model}: ${e.message}`; log(`${name}: ${last}`);
        hint = `\n\nYour previous reply was rejected: ${e.message}. Fix exactly that and return the full JSON again.`;
      }
    }
    if (round < rounds - 1) await sleep(25000);
  }
  throw new Error(`Gemini script failed (${name}): ${last || 'every free model is out of quota'}`);
}

module.exports = { askJson, sleep, WEAK };
