// JARVIS page reader. What it can do is the whole list in DO, below: open a site you trust, search it, read the page's
// visible text, list your open tabs and use any of them, follow a link you tapped, fill in a form's boxes when you ask (forms.js), and press one of a
// short list of buttons when you say so (press.js), up to adding to a cart. It can't check out, sign in or submit a form.
'use strict';
const JARVIS = ['https://ccp141995-oss.github.io/j-script-2/', 'https://ccp141995-oss.github.io/j-script-2/index.html'];
const TEXT_LIMIT = 14000, LINK_LIMIT = 80, LOAD_MS = 20000;
const RISKY_LINK = /\b(log ?out|sign ?out|delete|remove|cancel|unsubscribe|buy|purchase|check ?out|pay|cart|donate|deactivate|close (my )?account)\b/i;
// For a link you named yourself: a product called "golf cart cover" is fine, a link that would do something is not.
const DOES = /^((delete|remove|cancel|close|deactivate|end)-?(my-?)?(account|order|subscription|membership|item)s?|place-?order|confirm-?order|log-?out|sign-?out|delete|remove|cancel|unsubscribe|subscribe|check-?out|buy|buy-?now|purchase|pay|payment|donate|deactivate|add-?to-?cart)$/i;
const spokenRisk = (name, url) => /^\W*(log ?out|sign ?out|delete|remove|cancel|unsubscribe|buy now|check ?out|pay|donate|deactivate|place|close (my |your )?account)\b/i.test(name) || (name.length < 30 && RISKY_LINK.test(name) && !/^(?!.*\b(add|remove|check|buy)\b).*\b(cart|basket)\b/i.test(name)) || url.pathname.split('/').some(p => DOES.test(p.replace(/_/g, '-'))) || [...url.searchParams].some(([k, v]) => /^(action|do|cmd|op|task)$/i.test(k) && RISKY_LINK.test(v.replace(/[_-]+/g, ' ')));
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
function look(textLimit, linkLimit, family, words = []){   // words: what was searched for, so the results' links come before the menus'
  const seen = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && Number(s.opacity) > 0.05; };
  const secret = 'input[type=password], input[autocomplete="current-password"], input[autocomplete="new-password"], input[autocomplete="one-time-code"], input[autocomplete^="cc-"]';
  if([...document.querySelectorAll(secret)].some(seen)) return { login: true, title: document.title.slice(0, 120) };
  const main = document.querySelector('main, [role=main]'), all = document.body ? document.body.innerText : '';
  let text = main && main.innerText.trim().length > 400 ? main.innerText : all;
  text = text.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*\n\s*/g, '\n\n').trim();
  const links = [], away = [], had = new Set();
  const about = a => words.some(w => (a.innerText || '').toLowerCase().includes(w)), every = [...document.links];
  for(const a of words.length ? [...every.filter(about), ...every.filter(a => !about(a))] : every){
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
    if(PDF(t) && t.url !== 'about:blank' && Date.now() > end - LOAD_MS + 5000) return 'ready';   // big, or waiting for its password: the file can be read without the viewer
    if(t.status === 'complete' && t.url !== 'about:blank'){ await wait(700); return 'ready'; }
  }
  return 'slow';
}
// The page he is on, if it has loaded and you trust its site. Otherwise the reason he can't use it.
async function place(known = false, quiet = false){   // quiet: only checking whether you are through a sign-in, so don't put a question in your way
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
    if(!quiet && url && url.protocol === 'https:' && !url.port && !(work.no || []).includes(scopeOf(url.hostname))) return askHere(work, url);
    return { elsewhere: true, wanted: work.site };
  }
  if(state === 'slow') return { slow: true, site: site.name };
  return { ok: true, work, origin, site };
}
// Looks inside the page. The browser keeps some pages shut even on a site you trust: PDFs, pages that failed to load, and
// for a moment, one that is just moving to another address.
const SHUT = /host permission|cannot access|cannot be scripted|error page/i;
async function inside(tab, func, args){
  try{ return (await browser.scripting.executeScript({ target: { tabId: tab }, func, args }))[0].result; }
  catch(e){ throw SHUT.test(String(e && e.message || e)) ? Object.assign(new Error('shut'), { shut: true }) : e; }
}
const PDF = t => (t.favIconUrl || '').endsWith('/pdf.svg') || /\.pdf($|[?#])/i.test(t.url || ''), FAILED = t => /\/icons\/(info|warning)\.svg$/.test(t.favIconUrl || '');
async function whyShut(){
  const { tab } = await getWork(), t = tab && await browser.tabs.get(tab).catch(() => null) || {};
  if(PDF(t)) return typeof readPdf === 'function' ? "That one's a PDF, Sir. I can read it to you, but I can't scroll or press anything in it." : "That one's a PDF, Sir, and Firefox doesn't let me read those. It's open in its own tab for you.";
  if(FAILED(t)) return "That page didn't load, Sir. Check the connection or the VPN, then ask me again.";
  return "Firefox won't let me look inside that page, Sir. It may not have loaded, or it opened in its own app instead. Have a look at its tab.";
}
// The PDF he is on, read on this device (pdfread.js). guess: not sure it is one, so have a look at the file.
async function pdfHere(m, guess = false){
  if(typeof readPdf !== 'function' || !['read', 'open', 'follow', 'search'].includes(m.command)) return null;
  const here = await place(true, m.quiet);
  if(!here.ok) return null;
  const t = await browser.tabs.get(here.work.tab).catch(() => null);
  if(!t || !(PDF(t) || guess) || FAILED(t) || (t.status !== 'complete' && !PDF(t))) return null;
  const page = await readPdf(t.url.split('#')[0], m.question, TEXT_LIMIT);
  if(!page) return null;
  // You may have moved on while it was being read.
  const now = await browser.tabs.get(here.work.tab).catch(() => null);
  if(!now || now.url.split('#')[0] !== t.url.split('#')[0]) return { error: 'The page changed while I was reading it. Try again.' };
  await setWork({ links: [], names: [], from: here.origin });
  return { ...page, ...(page.text && { title: hideCards(page.title), text: hideCards(page.text), cut: false, links: [], form: { fields: [] } }), site: here.site.name, host: new URL(here.origin).host, shown: !!m.front };
}
async function boxes(tab){   // the form's boxes, with any card number in their names hidden
  const result = await inside(tab, listForm, [60]);
  if(result && result.fields) result.fields.forEach(f => { f.label = hideCards(f.label); if(f.section) f.section = hideCards(f.section); if(f.options) f.options = f.options.map(hideCards); });
  if(result && result.title) result.title = hideCards(result.title);
  return result;
}
async function read({ quiet = false, words = [] } = {}){
  const here = await place(false, quiet);
  if(!here.ok) return here;
  const { work, origin, site } = here;
  const once = () => inside(work.tab, look, [TEXT_LIMIT, LINK_LIMIT, scopeOf(new URL(origin).hostname), words]);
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
  const work = await getWork(), kept = work.own && await browser.tabs.get(work.own).catch(() => null), page = browser.runtime.getURL('sites.html?ask');
  const tab = kept ? (await browser.tabs.update(kept.id, { url: page }), await bring(kept.id)) : await openFront(page);
  await setWork({ tab: tab.id, own: tab.id, site: name, jarvis: sender.tab.id, links: [] });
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
    if(work.own) await browser.tabs.remove(work.own).catch(() => {});
    await browser.storage.session.remove('work');
  }
  await browser.tabs.sendMessage(work.jarvis, { event: m.answer, site: m.site }).catch(() => {});
}

// The trusted site he means. If it isn't trusted yet, asked says that you have been asked.
async function find(m, sender){
  const url = cleanSite(m.address), list = await getSites(), scope = s => scopeOf(new URL(s.origin).hostname);
  const wanted = (url && list.find(s => scope(s) === scopeOf(url.hostname))) || list.find(s => s.name.toLowerCase() === m.site.toLowerCase());
  // The address he was given counts if it is part of that site, such as learn.cfainstitute.org.
  const to = url && wanted && scope(wanted) === scopeOf(url.hostname) ? url : wanted && new URL(wanted.url), site = to && await approved(to.origin);
  return site ? { site, to, scope } : { asked: await ask(wanted ? { ...m, site: wanted.name } : m, to || url, sender) };
}
async function go(target, site, m, sender){   // in his own tab, or a new one: never over a page you opened yourself
  const work = await getWork(), kept = work.own && await browser.tabs.get(work.own).catch(() => null);
  const tab = kept ? (await browser.tabs.update(kept.id, { url: target }), m.front ? await bring(kept.id) : kept) : m.front ? await openFront(target) : await browser.tabs.create({ url: target, active: false });
  await setWork({ tab: tab.id, own: tab.id, site: site.name, jarvis: sender.tab.id, links: [] });
  await browser.storage.session.set({ last: tab.id });
  await wait(400);
}
// A few big sites whose search address is well known, which saves loading their front page first.
function knownSearch(scope, to, query, { sort = '', min = 0, max = 0 } = {}){   // sort: price_low, price_high, rating or newest. min, max: dollars
  const amazon = /^amazon\.(ca|com|co\.uk)$/.test(scope), ebay = /^ebay\.(ca|com)$/.test(scope), youtube = scope === 'youtube.com';
  if(!amazon && !ebay && !youtube) return null;
  const url = new URL(amazon ? '/s' : ebay ? '/sch/i.html' : '/results', to.hostname.startsWith('www.') || to.hostname !== scope ? to.origin : `https://www.${scope}`), set = (k, v) => { if(v) url.searchParams.set(k, v); };
  set(amazon ? 'k' : ebay ? '_nkw' : 'search_query', query);
  if(amazon){
    set('s', { price_low: 'price-asc-rank', price_high: 'price-desc-rank', rating: 'review-rank', newest: 'date-desc-rank' }[sort]);
    if(min > 0 || max > 0) set('rh', `p_36:${min > 0 ? Math.round(min * 100) : ''}-${max > 0 ? Math.round(max * 100) : ''}`);
  }
  if(ebay){ set('_sop', { price_low: '15', price_high: '16', newest: '10' }[sort]); set('_udlo', min > 0 && String(min)); set('_udhi', max > 0 && String(max)); }
  return url;
}

// ---------- your other tabs ----------
// He can see what is open, and use the tab you were last looking at. Reading one still needs its site to be trusted.
const theirs = t => t && !t.incognito && /^https?:/.test(t.url || '') && !JARVIS.includes(t.url.split(/[?#]/)[0]) && !t.url.startsWith(PAGE);
browser.tabs.onActivated.addListener(async ({ tabId }) => {
  const t = await browser.tabs.get(tabId).catch(() => null);
  if(theirs(t) || (t && t.url === 'about:blank')) await browser.storage.session.set({ last: tabId });
});
async function openTabs(){ return (await browser.tabs.query({})).filter(theirs); }
async function useTab(id, sender){ const work = await getWork(); if(work.tab !== id) await setWork({ tab: id, site: '', jarvis: sender.tab.id, links: [], names: [], from: '' }); }
async function lookedAt(sender){   // turns to the tab you were last on, if it isn't the one he is using
  const { last } = await browser.storage.session.get('last'), all = await openTabs();
  const t = all.find(x => x.id === last) || (!(await getWork()).tab && all.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0]);
  if(t) await useTab(t.id, sender);
}

const DO = {
  async tabs(m, sender){   // names and sites only
    const { last } = await browser.storage.session.get('last');
    return { tabs: (await openTabs()).slice(0, 40).map(t => ({ id: t.id, title: hideCards(String(t.title || '').replace(/\s+/g, ' ').trim()).slice(0, 80), host: new URL(t.url).hostname.replace(/^www\./, ''), last: t.id === last })) };
  },
  async use(m, sender){   // brings one of them up and turns to it
    const t = (await openTabs()).find(x => x.id === m.tab);
    if(!t) return { error: 'That tab is no longer open.' };
    await useTab(t.id, sender);
    await browser.storage.session.set({ last: t.id });
    await browser.tabs.update(t.id, { active: true });
    return { ok: true };
  },
  async hello(){ return { version: browser.runtime.getManifest().version, place: canPlace, sites: (await Promise.all((await getSites()).map(s => approved(s.origin)))).filter(Boolean).map(s => ({ name: s.name, host: scopeOf(new URL(s.origin).hostname) })) }; },
  async open(m, sender){
    const { site, to, scope, asked } = await find(m, sender);
    if(!site) return asked;
    const next = (await browser.storage.session.get('next')).next, target = next && scopeOf(new URL(next).hostname) === scope(site) ? next : to.href;
    await browser.storage.session.remove(['ask', 'next']);
    await go(target, site, m, sender);
    return { ...(await read()), shown: m.front };
  },
  read,
  async search(m, sender){   // opens the site's own search results. Only an address on a site you trust, and nothing is typed or pressed
    const query = m.query.replace(/\s+/g, ' ').trim(), words = query.toLowerCase().split(' ').filter(w => w.length > 2);
    if(!query) return { error: 'I need something to search for, Sir.' };
    const { site, to, scope, asked } = await find(m, sender);
    if(!site) return asked;
    await browser.storage.session.remove(['ask', 'next']);
    const work = await getWork(), kept = work.tab && await browser.tabs.get(work.tab).catch(() => null), at = kept && kept.url && /^https?:/.test(kept.url) ? new URL(kept.url) : null;
    const there = at && scopeOf(at.hostname) === scope(site);
    // Already on those results, such as after a screen you cleared: just read them.
    let url = knownSearch(scope(site), to, query, m);
    if(there && (url ? url.pathname === at.pathname && [...url.searchParams].every(([k, v]) => at.searchParams.get(k) === v) && !(m.sort === '' && at.searchParams.get('s')) : [...at.searchParams.values()].some(v => v.toLowerCase() === query.toLowerCase()))) return { ...(await read({ words })), results: true, sorted: !!url, shown: false };
    const known = !!url;
    if(!url){   // ask the site's own page where its search leads
      let front = !there;   // look on the page you are on first, then on the front page
      for(;;){
        if(front) await go(to.href, site, m, sender);
        const here = await place();
        if(!here.ok) return { ...here, shown: m.front };
        const found = await inside(here.work.tab, siteSearch, [query]);
        if(found){ url = new URL(found); break; }
        if(front) return { ...(await read()), noSearch: true, shown: m.front };   // if something is in the way, JARVIS sees it and waits for you
        front = true;
      }
    }
    if(!(url.protocol === 'https:' && !url.port) || url.username || scopeOf(url.hostname) !== scope(site) || url.pathname.split('/').some(p => DOES.test(p.replace(/_/g, '-'))) || !await approved(url.origin)) return { error: "I can't search that site, Sir." };
    await go(url.href, site, m, sender);
    return { ...(await read({ words })), results: true, sorted: known, shown: m.front };
  },
  async move(m){   // scrolling, and back or forward. Nothing on the page is touched
    const work = await getWork();
    if(!work.tab) return { error: 'No page is open yet.' };
    if(m.front) await bring(work.tab);
    if(m.way === 'back' || m.way === 'forward'){
      try{ await (m.way === 'back' ? browser.tabs.goBack(work.tab) : browser.tabs.goForward(work.tab)); return { moved: true }; }catch(e){ return { moved: false }; }
    }
    if(!['up', 'down', 'top', 'bottom'].includes(m.way)) return { moved: false };
    const here = await place(true);
    return here.ok ? await inside(here.work.tab, scrollPage, [m.way]) : here;
  },
  async press(m){   // one harmless button, by name. What counts as harmless is decided in press.js, not by JARVIS or the page
    const here = await place(true);
    if(!here.ok) return here;
    if(m.front) await bring(here.work.tab);
    const done = await inside(here.work.tab, pressOne, [m.button, here.origin]) || { missing: true, choices: [] };
    if(done.moved) return { error: 'The page changed just then, Sir, so I pressed nothing.' };
    if(done.pressed) await wait(900);   // give the page a moment to react
    if(done.cart) for(let i = 0; i < 6 && !done.added; i++){   // did it say so?
      done.added = await inside(here.work.tab, () => /\badded to (your |my )?(shopping )?(cart|basket|bag|trolley)\b|\bitem added\b/i.test(document.body ? document.body.innerText : '')).catch(() => false);
      if(!done.added) await wait(800);
    }
    return { ...done, site: here.site.name, shown: m.front };
  },
  async follow(m, sender){   // only a link that was on the page he last read, by its number
    const work = await getWork(), address = (work.links || [])[m.link - 1];
    if(!address) return { error: 'That link is no longer there.' };
    const url = new URL(address);
    // When he is finding his own way to a form, a link that might do something is left for you.
    if(m.voice ? spokenRisk((work.names || [])[m.link - 1] || '', url) : m.auto && RISKY_LINK.test(`${(work.names || [])[m.link - 1]} ${url.pathname} ${url.search}`.replace(/[_/=&?-]+/g, ' '))) return { tap: true };
    if(!await approved(url.origin)) return ask({ ...m, site: scopeOf(url.hostname) }, new URL(url.origin + '/'), sender, address);
    await browser.storage.session.set({ last: work.tab });
    await browser.tabs.update(work.tab, { url: address }); if(m.front) await bring(work.tab);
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
    const result = await inside(here.work.tab, fillForm, [m.form, m.values, m.replace]);
    if(result && !result.error) await bring(here.work.tab);   // so you can check it
    return result || { error: "I couldn't fill in that form." };
  },
  async offer(m){   // asks on the page itself, so you don't have to switch back to JARVIS
    const here = await place(true);
    if(here.ok) await inside(here.work.tab, offerBar, [m.names]);
    return { ok: !!here.ok };
  },
  async maps(m, sender){   // Google Maps directions. The address is always built here, from the two places.
    const url = new URL('https://www.google.com/maps/dir/?api=1');
    if(!m.destination) return { error: 'No destination.' };
    url.searchParams.set('destination', m.destination);
    if(m.origin) url.searchParams.set('origin', m.origin);   // left out: Maps starts from where you are, if you let it
    if(['driving', 'walking', 'bicycling', 'transit'].includes(m.mode)) url.searchParams.set('travelmode', m.mode);
    // If you trust Google he can read this page like any other. If not, it is only opened, in a tab he can't see into.
    const readable = !!(await approved(url.origin)), work = await getWork(), id = readable ? work.own : work.map;
    const kept = id && await browser.tabs.get(id).catch(() => null);
    // Don't hold up the answer if the connection is slow: the tab is noted down whenever it is ready.
    const opening = (kept ? browser.tabs.update(id, { url: url.href }).then(() => bring(id)) : openFront(url.href))
      .then(tab => setWork(readable ? { tab: tab.id, own: tab.id, site: 'Google', jarvis: sender.tab.id, links: [] } : { map: tab.id, jarvis: sender.tab.id }));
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
    await bring(work.tab);
    return { ok: true };
  },
  async close(){
    const work = await getWork();
    const tab = work.own && await browser.tabs.get(work.own).catch(() => null);
    if(tab && !tab.active) await browser.tabs.remove(work.own);   // never the page you are looking at, nor a tab you opened yourself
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

async function run(m, sender){
  if(!m.quiet && ['read', 'press', 'move', 'form'].includes(m.command) && !m.keep) await lookedAt(sender);
  try{ return await DO[m.command](m, sender); }
  catch(e){ if(!e.shut) throw e; }
  const pdf = await pdfHere(m);
  if(pdf) return pdf;
  if(m.quiet) return { error: 'Not ready yet.' };
  if(m.command === 'press') return { error: await whyShut() };   // never pressed twice
  // A page can be shut only for a moment: while it moves to another address, or on a slow phone before the site has answered at all.
  // Keep looking for a while, each time checking again that you trust where it is now.
  const first = ['open', 'follow'].includes(m.command), end = Date.now() + 12000;
  let again = false, looked = false;
  for(;;){
    await wait(1000);
    try{ return first ? { ...(await read()), shown: m.front } : await DO[m.command](m, sender); }
    catch(e){ if(!e.shut) throw e; }
    if(!looked){ looked = true; const pdf = await pdfHere(m, true); if(pdf) return pdf; }   // a PDF whose address doesn't say so
    const { tab } = await getWork(), t = tab && await browser.tabs.get(tab).catch(() => null);
    if(t && PDF(t) || t && FAILED(t) || Date.now() > end) return { error: await whyShut(), shown: !!m.front };
    // The phone may have emptied a page he had open to save memory. Loading it again loses nothing, as it is already blank.
    if(t && !again && (t.discarded || (first && Date.now() > end - 7000))){ again = true; await browser.tabs.reload(tab).catch(() => {}); }
  }
}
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
  if(m && sender.tab.windowId !== undefined) now = { win: sender.tab.windowId, home: m.home && m.home.width > 0 ? m.home : null, spread: m.spread === true };
  if(m && Object.hasOwn(BOARD, m.command)){ const done = BOARD[m.command](m).catch(e => ({ none: true, error: String(e.message || e).slice(0, 150) })); return done; }   // doesn't wait for a web page to load
  if(!m || !Object.hasOwn(DO, m.command)) return;
  const job = line.then(() => run(m, sender)).catch(e => ({ error: `The add-on had a problem: ${String(e.message || e).slice(0, 150)}` }));
  line = job;
  return job;
});
