// JARVIS relay, for Cloudflare Workers.
//
// It holds the Anthropic and ElevenLabs keys so they never have to be on your phone. JARVIS sends a
// signed request here; the relay checks it really came from your phone, adds the key and passes it on.
// It stores no conversations and writes no logs. It only keeps a running total of today's spending.
//
// There are no secrets in this file. They go in Cloudflare, under Settings > Variables and Secrets:
//   ANTHROPIC_KEY  (Secret)  your Anthropic API key
//   ELEVEN_KEY     (Secret)  your ElevenLabs API key
//   DEVICES        (Secret)  the code JARVIS shows you, one per phone; delete one to block that phone
//   DAILY_LIMIT    (Text)    most you want to spend per day in US dollars; 5 if left out
// and a D1 database, bound under the name DB, for the running total.

const VERSION = 2;                                  // shown on the relay's own page, to see that an update arrived
const ORIGIN = 'https://ccp141995-oss.github.io';   // the only web address allowed to use this relay
const TIME_ZONE = 'America/Regina';                 // when "today" starts over
const CLOCK_SLACK = 120;                            // seconds a request stays valid

// List prices in US dollars, checked 22 December 2026. Anything not listed here is refused.
const CLAUDE = {   // per million tokens: new input, cache write, cache read, output
  'claude-sonnet-5': [2, 2.5, 0.2, 10], 'claude-sonnet-5-6': [2, 2.5, 0.1, 10], 'claude-haiku-5-5': [0.1, 0.125, 0.01, 0.5],
  'claude-opus-5-6': [4, 5, 0.2, 20], 'claude-fable-5-2': [8, 10, 0.2, 40]
};
const VOICE = { eleven_multilingual_v2: 0.08, eleven_v4: 0.08, eleven_v4_turbo: 0.04, eleven_flash_v2_5: 0.04 };   // per 1,000 characters
const HEAR = ['scribe_v2', 'scribe_v3'];
const HEAR_PRICE = 0.22 / 3600;                     // per second of audio
const SEARCH_PRICE = 0.01, SEARCHES = 3, MAX_TOKENS = 8000;
const CLAUDE_FIELDS = ['model', 'max_tokens', 'output_config', 'cache_control', 'stream', 'system', 'messages', 'tools'];

class Refused extends Error { constructor(status, message){ super(message); this.status = status; } }
const refuse = (status, message) => { throw new Refused(status, message); };
const text = s => new TextEncoder().encode(s);
const b64url = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const sha256 = async data => b64url(await crypto.subtle.digest('SHA-256', data));
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date());
const limitOf = env => { const n = Number(env.DAILY_LIMIT); return env.DAILY_LIMIT !== undefined && String(env.DAILY_LIMIT).trim() !== '' && n >= 0 ? n : 5; };
const devicesOf = env => String(env.DEVICES || '').split(/[\s,]+/).map(d => d.split('.')).filter(d => d.length === 3 && d[0] === 'j1');

// Two proofs that this is your phone: a secret kept in JARVIS's encrypted vault, and a signature
// made with a key that can be used on the phone but not copied off it.
async function checkPhone(request, path, body, env){
  const h = name => request.headers.get(`x-jarvis-${name}`) || '';
  const time = h('time'), nonce = h('nonce');
  if(!h('secret') || !h('sign') || !/^\d{10}$/.test(time) || !/^[\w-]{20,40}$/.test(nonce)) refuse(401, 'This request was not signed by JARVIS.');
  const print = await sha256(text(h('secret')));
  const device = devicesOf(env).find(d => d[2] === print);
  if(!device) refuse(403, 'This phone is not on the relay\'s list. Add its code to DEVICES in Cloudflare.');
  let good = false;
  try{
    const key = await crypto.subtle.importKey('raw', unb64url(device[1]), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    good = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64url(h('sign')), text([request.method, path, time, nonce, await sha256(body)].join('\n')));
  }catch(e){}
  if(!good) refuse(403, 'The signature does not match this phone.');
  if(Math.abs(Date.now() / 1000 - Number(time)) > CLOCK_SLACK) refuse(401, 'Your phone\'s clock is off. Set it to automatic time.');
  return nonce;
}

// Marks the request as used and sets its cost aside, in one step, before anything is spent.
async function setAside(env, nonce, amount){
  const day = today(), limit = limitOf(env);
  const go = () => env.DB.batch([
    env.DB.prepare('INSERT INTO used(nonce, at) VALUES(?1, ?2)').bind(nonce, Math.floor(Date.now() / 1000)),
    env.DB.prepare('INSERT INTO spend(day, usd) VALUES(?1, 0) ON CONFLICT(day) DO NOTHING').bind(day),
    env.DB.prepare('UPDATE spend SET usd = usd + ?2 WHERE day = ?1 AND (?2 = 0 OR usd + ?2 <= ?3)').bind(day, amount, limit),
    env.DB.prepare('SELECT usd FROM spend WHERE day = ?1').bind(day)
  ]);
  let done;
  try{ done = await go(); }
  catch(e){
    if(/no such table/i.test(e.message)){
      await env.DB.batch([
        env.DB.prepare('CREATE TABLE IF NOT EXISTS used(nonce TEXT PRIMARY KEY, at INTEGER) WITHOUT ROWID'),
        env.DB.prepare('CREATE TABLE IF NOT EXISTS spend(day TEXT PRIMARY KEY, usd REAL) WITHOUT ROWID')
      ]);
      done = await go();
    }
    else if(/unique|constraint/i.test(e.message)) refuse(401, 'This request was already used once.');
    else refuse(503, 'The relay\'s database did not answer, so nothing was sent.');
  }
  if(!done[2].meta.changes) refuse(429, `Today's spending limit of $${limit.toFixed(2)} is reached. Raise DAILY_LIMIT in Cloudflare, or wait until tomorrow.`);
  return { day, usd: done[3].results[0].usd, limit };
}
const correct = (env, day, by) => by ? env.DB.prepare('UPDATE spend SET usd = MAX(0, usd + ?2) WHERE day = ?1').bind(day, by).run().catch(() => {}) : Promise.resolve();
const tidy = env => env.DB.prepare('DELETE FROM used WHERE at < ?1').bind(Math.floor(Date.now() / 1000) - 3 * CLOCK_SLACK).run().catch(() => {});

function claudeCost(price, u){
  const input = (u.input_tokens || 0), write = (u.cache_creation_input_tokens || 0), read = (u.cache_read_input_tokens || 0);
  const times = price === CLAUDE['claude-haiku-5-5'] && input + write + read > 100000 ? 5 : 1;
  return (input * price[0] + write * price[1] + read * price[2] + (u.output_tokens || 0) * price[3]) * times / 1e6
    + ((u.server_tool_use && u.server_tool_use.web_search_requests) || 0) * SEARCH_PRICE;
}
// Finds the "usage" figures Claude reports. Only the first and last few thousand characters of a reply are looked at.
function usageIn(s, last){
  const at = last ? s.lastIndexOf('"usage":{') : s.indexOf('"usage":{');
  if(at < 0) return null;
  let depth = 0;
  for(let i = at + 8; i < s.length; i++){
    if(s[i] === '{') depth++;
    else if(s[i] === '}' && !--depth){ try{ return JSON.parse(s.slice(at + 8, i + 1)); }catch(e){ return null; } }
  }
  return null;
}

// What each address does. check() returns { url, headers, body, cost } for the real service.
const ROUTES = {
  'POST /claude': async (env, body) => {
    let q; try{ q = JSON.parse(new TextDecoder().decode(body)); }catch(e){ refuse(400, 'That was not a valid request.'); }
    const price = Object.hasOwn(CLAUDE, q.model) && CLAUDE[q.model];
    if(!price) refuse(400, 'The relay does not allow that Claude model.');
    if(Object.keys(q).some(k => !CLAUDE_FIELDS.includes(k)) || q.stream !== true || !(q.max_tokens > 0 && q.max_tokens <= MAX_TOKENS)) refuse(400, 'The relay does not allow that request.');
    let searches = 0;
    for(const t of q.tools || []){
      if(!t || !t.type) continue;   // JARVIS's own tools, which run on the phone
      if(t.type !== 'web_search_20250305' || !(t.max_uses > 0 && t.max_uses <= SEARCHES)) refuse(400, 'The relay does not allow that tool.');
      searches += t.max_uses;
    }
    return { url: 'https://api.anthropic.com/v1/messages', headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_KEY, 'anthropic-version': '2023-06-01' }, body,
      cost: body.byteLength / 3.5 * price[1] / 1e6 + 1000 * price[3] / 1e6 + searches * SEARCH_PRICE, price };
  },
  'POST /speak': async (env, body, voice) => {
    let q; try{ q = JSON.parse(new TextDecoder().decode(body)); }catch(e){ refuse(400, 'That was not a valid request.'); }
    if(!/^[A-Za-z0-9]{2,40}$/.test(voice)) refuse(400, 'That is not a voice.');
    if(!Object.hasOwn(VOICE, q.model_id) || typeof q.text !== 'string' || !q.text || q.text.length > 2000) refuse(400, 'The relay does not allow that voice request.');
    return { url: `https://api.elevenlabs.io/v1/text-to-speech/${voice}`, headers: { 'content-type': 'application/json', accept: 'audio/mpeg', 'xi-api-key': env.ELEVEN_KEY }, body, cost: q.text.length * VOICE[q.model_id] / 1000 };
  },
  'POST /hear': async (env, body, _, request) => {
    const type = request.headers.get('content-type') || '';
    let form; try{ form = await new Response(body, { headers: { 'content-type': type } }).formData(); }catch(e){ refuse(400, 'That was not a recording.'); }
    const file = form.get('file');
    if(!file || typeof file === 'string' || !HEAR.includes(form.get('model_id'))) refuse(400, 'The relay does not allow that recording.');
    const secs = Math.min(600, Math.max(Number(request.headers.get('x-jarvis-seconds')) || 0, file.size / 32000));
    return { url: 'https://api.elevenlabs.io/v1/speech-to-text', headers: { 'content-type': type, 'xi-api-key': env.ELEVEN_KEY }, body, cost: secs * HEAR_PRICE };
  },
  // A one-time pass for live listening, so the phone can stream sound to ElevenLabs without the key.
  'POST /pass': async env => ({ url: 'https://api.elevenlabs.io/v1/single-use-token/realtime_scribe', headers: { 'xi-api-key': env.ELEVEN_KEY }, cost: 30 * HEAR_PRICE }),
  'GET /voices': async env => ({ url: 'https://api.elevenlabs.io/v1/voices', headers: { 'xi-api-key': env.ELEVEN_KEY }, cost: 0 })
};

async function relay(request, env, ctx, path){
  if(!env.DB) refuse(503, 'The relay has no database yet. Add a D1 database named DB in Cloudflare.');
  if(Number(request.headers.get('content-length')) > 8e6) refuse(413, 'That is too large.');
  const body = await request.arrayBuffer();
  if(body.byteLength > 8e6) refuse(413, 'That is too large.');
  const nonce = await checkPhone(request, path, body, env);
  if(Math.random() < 0.02) ctx.waitUntil(tidy(env));

  if(request.method === 'GET' && path === '/status'){
    const s = await setAside(env, nonce, 0);
    return Response.json({ ok: true, spent: s.usd, limit: s.limit, claude: !!env.ANTHROPIC_KEY, eleven: !!env.ELEVEN_KEY });
  }
  const [, name, arg] = path.split('/'), route = ROUTES[`${request.method} /${name}`];
  if(!route || path.split('/').length > (name === 'speak' ? 3 : 2)) refuse(404, 'The relay does not do that.');
  if(!(name === 'claude' ? env.ANTHROPIC_KEY : env.ELEVEN_KEY)) refuse(503, `The relay is missing ${name === 'claude' ? 'ANTHROPIC_KEY' : 'ELEVEN_KEY'}. Add it in Cloudflare.`);
  const call = await route(env, body, arg || '', request);
  const { day } = await setAside(env, nonce, call.cost);

  let res;
  try{ res = await fetch(call.url, { method: request.method, headers: call.headers, body: call.body, redirect: 'manual', signal: request.signal }); }
  catch(e){ ctx.waitUntil(correct(env, day, -call.cost)); refuse(502, 'The relay could not reach the service.'); }
  if(!res.ok) ctx.waitUntil(correct(env, day, -call.cost));   // refused calls cost nothing
  const headers = { 'content-type': res.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'no-store' };
  if(!res.ok || !call.price || !res.body) return new Response(res.body, { status: res.status, headers });

  // Pass Claude's reply along as it arrives, keeping just its start and end to work out the real cost.
  const reader = res.body.getReader(), head = [], tail = [];
  let headSize = 0, tailSize = 0, settled = false, finish;
  ctx.waitUntil(new Promise(resolve => { finish = resolve; }));
  const settle = complete => {
    if(settled) return; settled = true;
    const read = parts => { const d = new TextDecoder(); return parts.map(p => d.decode(p, { stream: true })).join(''); };
    const start = usageIn(read(head), false), end = complete ? usageIn(read(tail), true) : null;
    const real = end ? claudeCost(call.price, { ...start, ...Object.fromEntries(Object.entries(end).filter(([, v]) => v != null)) }) : null;
    (real === null ? Promise.resolve() : correct(env, day, real - call.cost)).then(finish);   // cut off early: keep the estimate
  };
  return new Response(new ReadableStream({
    async pull(out){
      try{
        const { done, value } = await reader.read();
        if(done){ settle(true); out.close(); return; }
        if(headSize < 4000){ head.push(value); headSize += value.length; }
        tail.push(value); tailSize += value.length;
        while(tail.length > 1 && tailSize - tail[0].length >= 4000) tailSize -= tail.shift().length;
        out.enqueue(value);
      }catch(e){ settle(false); out.error(e); }
    },
    cancel(why){ settle(false); return reader.cancel(why); }
  }), { status: res.status, headers });
}

export default {
  async fetch(request, env, ctx){
    const { pathname, search } = new URL(request.url), origin = request.headers.get('origin');
    const allowed = env.TEST_ORIGIN || ORIGIN;
    if(request.method === 'GET' && pathname === '/'){   // open the relay's address in a browser to see what is left to set up
      const line = (ok, what) => `${ok ? '[done]   ' : '[to do]  '}${what}`;
      return new Response([`JARVIS relay is running. Version ${VERSION}.`, '', line(env.ANTHROPIC_KEY, 'ANTHROPIC_KEY'), line(env.ELEVEN_KEY, 'ELEVEN_KEY'), line(env.DB, 'Database named DB'),
        line(devicesOf(env).length, 'DEVICES (your phone\'s code)')].join('\n'), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if(origin !== allowed) return new Response('Not for you.', { status: 403 });
    const cors = { 'access-control-allow-origin': allowed, vary: 'Origin' };
    if(request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST', 'access-control-max-age': '7200',
      'access-control-allow-headers': 'content-type, x-jarvis-secret, x-jarvis-time, x-jarvis-nonce, x-jarvis-sign, x-jarvis-seconds' } });
    let res;
    try{ if(search) refuse(400, 'The relay does not do that.'); res = await relay(request, env, ctx, pathname); }
    catch(e){ res = new Response(e instanceof Refused ? e.message : 'The relay had a problem.', { status: e.status || 500, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-jarvis-relay': 'refused' } }); }
    res = new Response(res.body, res);
    for(const k in cors) res.headers.set(k, cors[k]);
    res.headers.set('access-control-expose-headers', 'x-jarvis-relay');
    return res;
  }
};
