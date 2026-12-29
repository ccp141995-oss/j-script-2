// Runs only on JARVIS's own page. Passes his requests to the add-on and the answers back.
'use strict';
const COMMANDS = ['hello', 'open', 'read', 'follow', 'show', 'close', 'sites', 'form', 'fill', 'offer', 'front', 'maps', 'launch', 'search', 'press', 'move', 'tabs', 'use', 'board', 'boardshow', 'boardclose', 'screens'];
window.addEventListener('message', async e => {
  if(e.source !== window || e.origin !== location.origin) return;
  const m = e.data;
  if(!m || m.to !== 'jarvis-addon' || typeof m.id !== 'string' || !COMMANDS.includes(m.command)) return;
  let answer;
  try{ answer = await browser.runtime.sendMessage({ command: m.command, spread: m.spread === true, token: String(m.token || '').slice(0, 40), home: { left: screen.availLeft || 0, top: screen.availTop || 0, width: screen.availWidth, height: screen.availHeight }, site: String(m.site || ''), link: Number(m.link) || 0, front: m.front === true, address: String(m.address || '').slice(0, 200),
      form: String(m.form || '').slice(0, 60), replace: m.replace === true, auto: m.auto === true, quiet: m.quiet === true, query: String(m.query || '').slice(0, 150), question: String(m.question || '').slice(0, 400), sort: String(m.sort || '').slice(0, 20), min: Number(m.min) || 0, max: Number(m.max) || 0, way: String(m.way || '').slice(0, 10), voice: m.voice === true, tab: Number(m.tab) || 0, keep: m.keep === true, button: String(m.button || '').slice(0, 60), destination: String(m.destination || '').slice(0, 200), origin: String(m.origin || '').slice(0, 200), mode: String(m.mode || ''), url: String(m.url || '').slice(0, 9000), label: String(m.label || '').slice(0, 60), names: (Array.isArray(m.names) ? m.names : []).slice(0, 5).map(n => String(n).slice(0, 30)), values: (Array.isArray(m.values) ? m.values : []).slice(0, 80).map(v => ({ n: Number(v && v.n) || 0, value: String((v && v.value) || '').slice(0, 2000) })) }); }
  catch(err){ answer = { error: 'The add-on did not answer. Reload JARVIS and try again.' }; }
  window.postMessage({ from: 'jarvis-addon', id: m.id, answer }, location.origin);
});
// Tells JARVIS when you have confirmed or turned down a site, chosen a profile on a page, or moved to another page.
browser.runtime.onMessage.addListener(m => {
  if(m && (['trusted', 'declined', 'pick', 'moved', 'launched'].includes(m.event))) window.postMessage({ from: 'jarvis-addon', event: m.event, site: String(m.site || ''), here: m.here === true }, location.origin);
});
