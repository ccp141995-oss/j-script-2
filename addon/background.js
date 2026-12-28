// JARVIS page reader. What it can do is the whole list in DO, below: open a site you trust, read the page's
// visible text, follow a link you tapped, switch tabs, and fill in a form's boxes when you ask (forms.js).
// There is no code here that presses a button or submits.
'use strict';
const JARVIS = ['https://ccp141995-oss.github.io/j-script-2/', 'https://ccp141995-oss.github.io/j-script-2/index.html'];
const TEXT_LIMIT = 14000, LINK_LIMIT = 80, LOAD_MS = 20000;
const RISKY_LINK = /\b(log ?out|sign ?out|delete|remove|cancel|unsubscribe|buy|purchase|check ?out|pay|cart|donate|deactivate|close (my )?account)\b/i;
const LAUNCHABLE = /^(tel:\+?\d{3,15}|sms:\+?\d{0,15}(\?body=[^#]*)?|mailto:[^#]*|intent:\/\/www\.google\.com\/maps\/dir\/\?[^#;]*#Intent;scheme=https;package=com\.google\.android\.apps\.maps;end|https:\/\/calendar\.google\.com\/calendar\/render\?[^#]*)$/;
const wait = ms => new Promise(r => setTimeout(r, ms));

const getSites = async () => (await browser.storage.local.get('sites')).sites || [];   // [{ name, url, origin }]
const getWork = async () => (await browser.storage.session.get('work')).work || {};     // { tab, site, jarvis, links }
const setWork = async change => browser.storage.session.set({ work: { ...(await getWork()), ...change } });

// A site counts as approved only if it is on your list AND Firefox still grants access to it.
async function approved(origin){
  const host = new URL(origin).hostname, site = !neverReason(host) && (await getSites()).find(s => scopeOf(new URL(s.origin).hostname) === scopeOf(host));
  return site && await browser.permissions.contains({ origins: [origin + '/*'] }) ? site : null;
}

// Runs inside the page being read. Returns what a person would see; never what is typed in a box.
function look(textLimit, linkLimit, family){
  const seen = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && Number(s.opacity) > 0.05; };
  const secret = 'input[type=password], input[autocomplete="current-password"], input[autocomplete="new-password"], input[autocomplete="one-time-code"], input[autocomplete^="cc-"]';
  if([...document.querySelectorAll(secret)].some(seen)) return { login: true, title: document.title.slice(0, 120) };
  const main = document.querySelector('main, [role=main]'), all = document.body ? document.body.innerText : '';
  let text = main && main.innerText.trim().length > 400 ? main.innerText : all;
  text = text.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*\n\s*/g, '\n\n').trim();
  const links = [], away = [], had = new Set();
  for(const a of document.links){
    const name = (a.innerText || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const address = a.href.split('#')[0], own = address.startsWith(location.origin + '/');
    if(!name || !(own || (a.protocol === 'https:' && !a.port && !a.username)) || address === location.href.split('#')[0] || had.has(address) || !seen(a)) continue;
    had.add(address);
    const home = own || a.hostname === family || a.hostname.endsWith('.' + family);
    if(home) links.push({ name, address }); else away.push({ name: `${name} [goes to ${a.hostname}]`, address });
    if(links.length >= linkLimit) break;
  }
  links.push(...away.slice(0, Math.min(20, linkLimit - links.length)));   // links to other sites come last, and say so
  return { title: document.title.slice(0, 120), text: text.slice(0, textLimit), cut: text.length > textLimit, links };
}
// Hides payment card numbers, all but the last four digits.
function hideCards(text){
  return text.replace(/\b\d(?:[ -]?\d){12,18}\b/g, found => {
    const d = found.replace(/\D/g, ''); let sum = 0;
    for(let i = 0; i < d.length; i++){ let n = Number(d[d.length - 1 - i]); if(i % 2){ n *= 2; if(n > 9) n -= 9; } sum += n; }
    return sum % 10 ? found : `(card ending ${d.slice(-4)})`;
  });
}

async function settle(tab, known){   // waits for the page to finish loading; known: he has already been on it, so no extra pause
  if(known){ const t = await browser.tabs.get(tab).catch(() => null); if(t && t.status === 'complete' && t.url !== 'about:blank') return 'ready'; }
  const end = Date.now() + LOAD_MS;
  while(Date.now() < end){
    await wait(300);
    const t = await browser.tabs.get(tab).catch(() => null);
    if(!t) return 'closed';
    if(t.status === 'complete' && t.url !== 'about:blank'){ await wait(700); return 'ready'; }
  }
  return 'slow';
}
// The page he is on, if it has loaded and you trust its site. Otherwise the reason he can't use it.
async function place(known = false){
  const work = await getWork();
  if(!work.tab) return { error: 'No page is open yet.' };
  const waiting = (await browser.storage.session.get('ask')).ask;
  const front = waiting && await browser.tabs.get(waiting.tab || work.tab).catch(() => null);
  if(front && (waiting.tab || (front.url || '').startsWith(browser.runtime.getURL('sites.html')))) return { ask: true, host: new URL(waiting.url).host };
  const state = await settle(work.tab, known);
  if(state === 'closed') return { error: 'That page was closed.' };
  const tab = await browser.tabs.get(work.tab);
  const url = tab.url ? new URL(tab.url) : null, origin = url ? url.origin : '', site = url && /^https?:$/.test(url.protocol) ? await approved(origin) : null;
  if(!site){
    if(url && neverReason(url.hostname)) return { login: true };
    // A site you haven't trusted: ask, in a tab of its own so the page underneath isn't disturbed. Nothing on it is read.
    if(url && url.protocol === 'https:' && !url.port && !(work.no || []).includes(scopeOf(url.hostname))) return askHere(work, url);
    return { elsewhere: true, wanted: work.site };
  }
  if(state === 'slow') return { slow: true, site: site.name };
  return { ok: true, work, origin, site };
}
async function boxes(tab){   // the form's boxes, with any card number in their names hidden
  const [{ result }] = await browser.scripting.executeScript({ target: { tabId: tab }, func: listForm, args: [60] });
  if(result && result.fields) result.fields.forEach(f => { f.label = hideCards(f.label); if(f.section) f.section = hideCards(f.section); if(f.options) f.options = f.options.map(hideCards); });
  if(result && result.title) result.title = hideCards(result.title);
  return result;
}
async function read(){
  const here = await place();
  if(!here.ok) return here;
  const { work, origin, site } = here;
  const once = async () => (await browser.scripting.executeScript({ target: { tabId: work.tab }, func: look, args: [TEXT_LIMIT, LINK_LIMIT, scopeOf(new URL(origin).hostname)] }))[0].result;
  let page = await once();
  if(page && !page.login && page.text.length < 200){ await wait(2000); page = await once(); }   // still filling in
  // The page may have moved while it was being read; only pass it on if it is still an approved one.
  const now = await browser.tabs.get(work.tab).catch(() => null);
  if(!page || !now || !now.url || new URL(now.url).origin !== origin) return { error: 'The page changed while I was reading it. Try again.' };
  const form = await boxes(work.tab) || { fields: [] }, host = new URL(origin).host;
  if(page.login && form.login) return { login: true, site: site.name, host, title: page.title };
  // A form that also has a password or card box, such as a sign-up: the names of its boxes, but none of the page's text.
  if(page.login){ await setWork({ links: [], from: origin }); return form.fields.length > 2 ? { guarded: true, form, site: site.name, host, title: hideCards(page.title), text: '', links: [] } : { login: true, site: site.name, host, title: page.title }; }
  await setWork({ links: page.links.map(l => l.address), names: page.links.map(l => l.name), from: origin });
  return { form, site: site.name, host, title: hideCards(page.title), text: hideCards(page.text), cut: page.cut, links: page.links.map(l => hideCards(l.name)) };
}

// A site you haven't trusted yet. Nothing is loaded from it: you get the add-on's own page, showing the address.
async function ask(m, url, sender, then = ''){   // then: the page he was heading for, from a link on a page you trust
  if(!url) return { error: "I don't have a proper web address for that site." };
  const no = neverReason(url.hostname);
  if(no) return { error: no };
  const name = m.site.replace(/\s+/g, ' ').trim().slice(0, 30) || scopeOf(url.hostname);
  await browser.storage.session.set({ ask: { url: url.href, name, then } });
  const work = await getWork(), kept = work.tab && await browser.tabs.get(work.tab).catch(() => null), page = browser.runtime.getURL('sites.html?ask');
  const tab = kept ? await browser.tabs.update(work.tab, { url: page, active: true }) : await browser.tabs.create({ url: page, active: true });
  await setWork({ tab: tab.id, site: name, jarvis: sender.tab.id, links: [] });
  return { ask: true, host: url.host, shown: true };
}
async function askHere(work, url){
  const { id } = await browser.tabs.create({ url: 'about:blank', active: false });
  await browser.storage.session.set({ ask: { url: url.origin + '/', name: scopeOf(url.hostname), tab: id } });
  await browser.tabs.update(id, { url: browser.runtime.getURL('sites.html?ask'), active: true });
  return { ask: true, host: url.host, shown: true };
}
// Your answer on that page. JARVIS is told; if it was no, the page closes and you are back with him.
async function answered(m){
  const was = (await browser.storage.session.get('ask')).ask;
  await browser.storage.session.remove('ask');
  if(m.answer === 'trusted' && was && was.then) await browser.storage.session.set({ next: was.then });
  const work = await getWork();
  if(!work.jarvis) return;
  if(was && was.tab){   // he was already on the page: close the question and go back to it
    if(m.answer === 'declined') await setWork({ no: [...(work.no || []), scopeOf(new URL(was.url).hostname)].slice(-30) });   // not asked again until JARVIS locks
    await browser.tabs.update(work.tab, { active: true }).catch(() => {});
    await browser.tabs.remove(was.tab).catch(() => {});
    await browser.tabs.sendMessage(work.jarvis, { event: m.answer, site: m.site, here: true }).catch(() => {});
    return;
  }
  if(m.answer === 'declined'){
    await browser.tabs.update(work.jarvis, { active: true }).catch(() => {});
    if(work.tab) await browser.tabs.remove(work.tab).catch(() => {});
    await browser.storage.session.remove('work');
  }
  await browser.tabs.sendMessage(work.jarvis, { event: m.answer, site: m.site }).catch(() => {});
}

const DO = {
  async hello(){ return { version: browser.runtime.getManifest().version, sites: (await Promise.all((await getSites()).map(s => approved(s.origin)))).filter(Boolean).map(s => ({ name: s.name, host: scopeOf(new URL(s.origin).hostname) })) }; },
  async open(m, sender){
    const url = cleanSite(m.address), list = await getSites();
    const scope = s => scopeOf(new URL(s.origin).hostname);
    const wanted = (url && list.find(s => scope(s) === scopeOf(url.hostname))) || list.find(s => s.name.toLowerCase() === m.site.toLowerCase());
    // The address he was given counts if it is part of that site, such as learn.cfainstitute.org.
    const to = url && wanted && scope(wanted) === scopeOf(url.hostname) ? url : wanted && new URL(wanted.url);
    const site = to && await approved(to.origin);
    if(!site) return ask(wanted ? { ...m, site: wanted.name } : m, to || url, sender);
    const next = (await browser.storage.session.get('next')).next, target = next && scopeOf(new URL(next).hostname) === scope(site) ? next : to.href;
    await browser.storage.session.remove(['ask', 'next']);
    const work = await getWork(), kept = work.tab && await browser.tabs.get(work.tab).catch(() => null);
    const tab = kept ? await browser.tabs.update(work.tab, { url: target, ...(m.front && { active: true }) }) : await browser.tabs.create({ url: target, active: m.front });
    await setWork({ tab: tab.id, site: site.name, jarvis: sender.tab.id, links: [] });
    await wait(400);
    return { ...(await read()), shown: m.front };
  },
  read,
  async follow(m, sender){   // only a link that was on the page he last read, by its number
    const work = await getWork(), address = (work.links || [])[m.link - 1];
    if(!address) return { error: 'That link is no longer there.' };
    const url = new URL(address);
    // When he is finding his own way to a form, a link that might do something is left for you.
    if(m.auto && RISKY_LINK.test(`${(work.names || [])[m.link - 1]} ${url.pathname} ${url.search}`.replace(/[_/=&?-]+/g, ' '))) return { tap: true };
    if(!await approved(url.origin)) return ask({ ...m, site: scopeOf(url.hostname) }, new URL(url.origin + '/'), sender, address);
    await browser.tabs.update(work.tab, { url: address, ...(m.front && { active: true }) });
    await wait(400);
    return { ...(await read()), shown: m.front };
  },
  async form(){   // the form's boxes, by name
    const here = await place(true);
    if(!here.ok) return here;
    const result = await boxes(here.work.tab);
    if(!result) return { error: "I couldn't look at that form." };
    await setWork({ from: here.origin });
    return { ...result, site: here.site.name, host: new URL(here.origin).host };
  },
  async fill(m){   // puts text in those boxes; the page must still be on the same site
    const here = await place(true);
    if(!here.ok) return here;
    if(here.origin !== here.work.from) return { error: 'The page changed before I could fill it in. Try again.' };
    const [{ result }] = await browser.scripting.executeScript({ target: { tabId: here.work.tab }, func: fillForm, args: [m.form, m.values, m.replace] });
    if(result && !result.error) await browser.tabs.update(here.work.tab, { active: true });   // so you can check it
    return result || { error: "I couldn't fill in that form." };
  },
  async offer(m){   // asks on the page itself, so you don't have to switch back to JARVIS
    const here = await place(true);
    if(here.ok) await browser.scripting.executeScript({ target: { tabId: here.work.tab }, func: offerBar, args: [m.names] });
    return { ok: !!here.ok };
  },
  async maps(m, sender){   // Google Maps directions. The address is always built here, from the two places.
    const url = new URL('https://www.google.com/maps/dir/?api=1');
    if(!m.destination) return { error: 'No destination.' };
    url.searchParams.set('destination', m.destination);
    if(m.origin) url.searchParams.set('origin', m.origin);   // left out: Maps starts from where you are, if you let it
    if(['driving', 'walking', 'bicycling', 'transit'].includes(m.mode)) url.searchParams.set('travelmode', m.mode);
    // If you trust Google he can read this page like any other. If not, it is only opened, in a tab he can't see into.
    const readable = !!(await approved(url.origin)), work = await getWork(), id = readable ? work.tab : work.map;
    const kept = id && await browser.tabs.get(id).catch(() => null);
    // Don't hold up the answer if the connection is slow: the tab is noted down whenever it is ready.
    const opening = (kept ? browser.tabs.update(id, { url: url.href, active: true }) : browser.tabs.create({ url: url.href, active: true }))
      .then(tab => setWork(readable ? { tab: tab.id, site: 'Google', jarvis: sender.tab.id, links: [] } : { map: tab.id, jarvis: sender.tab.id }));
    await Promise.race([opening, wait(2500)]);
    return { ok: true, readable, shown: true };
  },
  // Opens the phone, messages, email, Maps or calendar app with something ready in it. Only those, and nothing is sent.
  async launch(m, sender){
    if(!LAUNCHABLE.test(m.url)) return { error: 'That is not something I can open in an app.' };
    const { go: old } = await browser.storage.session.get('go'), page = browser.runtime.getURL('go.html');
    const kept = old && await browser.tabs.get(old.tab).catch(() => null);
    if(kept) await browser.tabs.remove(old.tab).catch(() => {});
    const tab = await browser.tabs.create({ url: 'about:blank', active: false });
    await browser.storage.session.set({ go: { url: m.url, label: m.label, tab: tab.id, jarvis: sender.tab.id } });
    await browser.tabs.update(tab.id, { url: page, active: true });
    await Promise.race([settle(tab.id), wait(2500)]);
    // Firefox itself is asked to open it. If it won't, the page is still there: a tap anywhere on it does the same.
    browser.tabs.update(tab.id, { url: m.url }).catch(() => {});
    if(!m.url.startsWith('https:')) wait(2500).then(async () => {   // an error page came up instead: put ours back
      const now = await browser.tabs.get(tab.id).catch(() => null);
      if(now && now.url && !now.url.startsWith(page) && (await browser.storage.session.get('go')).go) await browser.tabs.update(tab.id, { url: page + '?back' });
    }).catch(() => {});
    return { ok: true };
  },
  async show(){
    const work = await getWork();
    if(!work.tab) return { error: 'No page is open yet.' };
    await browser.tabs.update(work.tab, { active: true });
    return { ok: true };
  },
  async close(){
    const work = await getWork();
    const tab = work.tab && await browser.tabs.get(work.tab).catch(() => null);
    if(tab && !tab.active) await browser.tabs.remove(work.tab);   // never the page you are looking at
    const { go } = await browser.storage.session.get('go');
    if(go) await browser.tabs.remove(go.tab).catch(() => {});
    await browser.storage.session.remove(['work', 'ask', 'go']);
    return { ok: true };
  },
  async sites(){ await browser.tabs.create({ url: browser.runtime.getURL('sites.html') }); return { ok: true }; }
};

// Whether the page JARVIS opened is what you are looking at. He uses it to decide if his mic may stay on.
async function inFront(){
  const work = await getWork(), asking = (await browser.storage.session.get('ask')).ask;
  const { go } = await browser.storage.session.get('go'), going = go && await browser.tabs.get(go.tab).catch(() => null);
  if(going && going.active) return { visible: !!(await browser.runtime.sendMessage({ looking: true }).catch(() => false)) };
  const map = work.map && await browser.tabs.get(work.map).catch(() => null);
  if(map && map.active) return { visible: null };   // your route: he can't tell more than that
  const tab = work.tab && await browser.tabs.get((asking && asking.tab) || work.tab).catch(() => null);
  if(!tab || !tab.active) return { visible: false };
  if((tab.url || '').startsWith(browser.runtime.getURL(''))) return { visible: !!(await browser.runtime.sendMessage({ looking: true }).catch(() => false)) };
  try{ return { visible: (await browser.scripting.executeScript({ target: { tabId: work.tab }, func: () => document.visibilityState === 'visible' }))[0].result }; }
  catch(e){ return { visible: null }; }   // still loading, or a site you haven't trusted
}
// You moved to another page in that tab: JARVIS checks it for a form.
browser.tabs.onUpdated.addListener(async (id, change) => {
  if(change.status !== 'complete') return;
  const work = await getWork();
  if(work.tab === id && work.jarvis) browser.tabs.sendMessage(work.jarvis, { event: 'moved' }).catch(() => {});
});

let line = Promise.resolve();   // one thing at a time
browser.runtime.onMessage.addListener((m, sender) => {
  if(sender.id === browser.runtime.id && (sender.url || '').startsWith(browser.runtime.getURL('sites.html')) && m && ['trusted', 'declined'].includes(m.answer)){ answered(m); return; }
  if(sender.id === browser.runtime.id && m && typeof m.pick === 'string' && sender.tab){   // a tap on the bar
    getWork().then(work => { if(work.tab === sender.tab.id && work.jarvis) browser.tabs.sendMessage(work.jarvis, { event: 'pick', site: m.pick.slice(0, 30) }).catch(() => {}); });
    return;
  }
  if(sender.id === browser.runtime.id && (sender.url || '').startsWith(browser.runtime.getURL('go.html')) && m && typeof m.gone === 'string'){   // that page is finished with
    browser.storage.session.get('go').then(async ({ go }) => {
      if(!go) return;
      if(m.gone === 'opened') { await browser.tabs.sendMessage(go.jarvis, { event: 'launched', site: m.tapped ? 'tap' : 'itself' }).catch(() => {}); return; }
      await browser.storage.session.remove('go');
      await browser.tabs.update(go.jarvis, { active: true }).catch(() => {});
      await browser.tabs.remove(go.tab).catch(() => {});
    });
    return;
  }
  // Only JARVIS's own page, in its main frame, may ask for anything.
  if(sender.id !== browser.runtime.id || !sender.tab || sender.frameId !== 0 || !JARVIS.includes((sender.url || '').split(/[?#]/)[0])) return;
  if(m && m.command === 'front') return inFront();   // doesn't wait for a page to load
  if(!m || !Object.hasOwn(DO, m.command)) return;
  const job = line.then(() => DO[m.command](m, sender)).catch(e => ({ error: `The add-on had a problem: ${String(e.message || e).slice(0, 150)}` }));
  line = job;
  return job;
});
