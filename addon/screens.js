// Your other monitors. The browser doesn't say what is plugged in, so he finds out by placing a window: beside the monitor
// JARVIS is on, it either stays there (there is one) or is put back (there isn't). Phones have no windows, so everything is a tab there.
'use strict';
const canPlace = !!(browser.windows && browser.windows.create && browser.windows.update);
const W = 800, H = 600;
let now = { win: 0, home: null, spread: false };   // the window JARVIS is in, his monitor, and whether you want this
const getSpots = async () => (await browser.storage.session.get('spots')).spots || { home: '', all: [], done: false };   // all: [{ left, top, box, win, used }], one for each other monitor
const setSpots = s => browser.storage.session.set({ spots: s });
const middle = b => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 });
const within = (b, box) => { const m = middle(b); return m.x >= box.left && m.x < box.left + box.width && m.y >= box.top && m.y < box.top + box.height; };
const beside = b => [[b.left + b.width + 40, b.top + 40], [b.left - W - 40, b.top + 40], [b.left + 40, b.top - H - 40], [b.left + 40, b.top + b.height + 40]].map(([left, top]) => ({ left: Math.round(left), top: Math.round(top) }));
const boxOf = async id => { const w = await browser.windows.get(id); return { left: w.left, top: w.top, width: w.width, height: w.height }; };
async function lands(id, taken){   // where the window ended up, if that is a monitor nobody is using
  let b = null;
  for(let i = 0; i < 6; i++){ await wait(120); b = await boxOf(id); if(!taken.some(t => within(b, t))) return b; }
  return null;
}
let placing = Promise.resolve();
const openAway = what => placing = placing.catch(() => {}).then(() => openAwayNow(what));   // one at a time, so two pages don't pick the same monitor
// what: { url } or { tabId }. Returns the tab once it is on another monitor, or null if there is none.
async function openAwayNow(what){
  const { win, home, spread } = now;
  if(!canPlace || !spread || !home) return null;
  let s = await getSpots(); const sign = JSON.stringify(home);
  if(s.home !== sign) s = { home: sign, all: s.all.filter(x => !within(x.box, home)), done: false };   // JARVIS moved, or the screens changed
  for(const x of s.all) if(x.win && !await browser.windows.get(x.win).catch(() => null)) x.win = 0;
  const taken = () => [home, ...s.all.map(x => x.box)], finish = async (tab, x) => { x.used = Date.now(); await setSpots(s); await browser.windows.update(win, { focused: true }).catch(() => {}); return tab; };
  const join = async (x, tab) => {   // a tab in the window that is already there
    const t = tab ? [].concat(await browser.tabs.move(tab.id, { windowId: x.win, index: -1 }))[0] : what.tabId ? [].concat(await browser.tabs.move(what.tabId, { windowId: x.win, index: -1 }))[0] : await browser.tabs.create({ windowId: x.win, url: what.url, active: true });
    await browser.tabs.update(t.id, { active: true }); return finish(t, x);
  };
  const oldest = () => s.all.filter(x => x.win).sort((a, b) => a.used - b.used)[0], free = s.all.find(x => !x.win);
  if(!free && s.done) return oldest() ? join(oldest()) : null;
  const tries = [...(free ? [{ left: free.left, top: free.top, was: free }] : []), ...(s.done ? [] : taken().flatMap(beside))].filter(t => t.was || !taken().some(b => within({ ...t, width: W, height: H }, b)));
  if(!tries.length){ s.done = true; await setSpots(s); return oldest() ? join(oldest()) : null; }
  const make = at => browser.windows.create({ ...(what.tabId ? { tabId: what.tabId } : { url: what.url }), type: 'normal', width: W, height: H, ...at });
  const at = ({ left, top }) => ({ left, top });
  const w = await make(at(tries[0])).catch(() => make({})), tab = (w.tabs && w.tabs[0]) || (await browser.tabs.query({ windowId: w.id }))[0];
  for(const [i, t] of tries.entries()){
    if(i) try{ await browser.windows.update(w.id, at(t)); }catch(e){ continue; }   // Brave refuses a place that isn't on a monitor
    const others = t.was ? taken().filter(b => b !== t.was.box) : taken();
    if(!await lands(w.id, others)) continue;
    await browser.windows.update(w.id, { state: 'maximized' }).catch(() => {}); await wait(350);
    let box = await boxOf(w.id); if(others.some(b => within(b, box) || within(box, b))) box = { ...at(t), width: W, height: H };
    const x = t.was || {}; Object.assign(x, { ...at(t), box, win: w.id }); if(!t.was) s.all.push(x);
    return finish(tab, x);
  }
  // No free monitor. The page still opens: in a window he already has out there, or back beside JARVIS.
  if(free) s.all = s.all.filter(x => x !== free);   // unplugged
  s.done = true; await setSpots(s);
  if(oldest()) return join(oldest(), tab);
  if(what.page){ await browser.windows.remove(w.id).catch(() => {}); return null; }
  const home1 = [].concat(await browser.tabs.move(tab.id, { windowId: win, index: -1 }))[0]; await browser.tabs.update(home1.id, { active: true }); return home1;
}
// A page he opens for you, or one of his that should come up. Beside JARVIS it is a tab, as always.
async function openFront(url){ return await openAway({ url }) || browser.tabs.create({ url, active: true }); }
async function bring(id){   // only his own tab changes window, never one you opened
  const t = await browser.tabs.get(id).catch(() => null), work = await getWork();
  if(t && canPlace && now.spread && t.windowId === now.win && [work.own, work.map].includes(id)){ const moved = await openAway({ tabId: id }).catch(() => null); if(moved) return moved; }
  return browser.tabs.update(id, { active: true });
}
// Your study pages: page.html, which only shows what JARVIS hands it.
const PAGE = JARVIS[0] + 'page.html';
const BOARD = {
  async board(m){
    if(!/^[\w-]{20,40}$/.test(m.token)) return { none: true };
    const t = await openAway({ url: `${PAGE}#${m.token}`, page: true }); return t ? { tab: t.id } : { none: true };
  },
  async boardshow(m){ const t = await browser.tabs.get(m.tab).catch(() => null); if(!t || !(t.url || '').startsWith(PAGE)) return { none: true }; await browser.tabs.update(t.id, { active: true }); return { ok: true }; },
  async boardclose(m){ const t = await browser.tabs.get(m.tab).catch(() => null); if(t && (t.url || '').startsWith(PAGE)) await browser.tabs.remove(t.id); return { ok: true }; },
  async screens(){ await placing.catch(() => {}); const s = await getSpots(); await setSpots({ ...s, done: false }); return { ok: true, place: canPlace }; }
};
