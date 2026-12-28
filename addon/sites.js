// The list of trusted sites. Adding one also makes Firefox itself ask you, and nothing else can add to it.
'use strict';
const $ = id => document.getElementById(id), say = t => { $('msg').textContent = t; };
const access = s => accessFor(new URL(s.origin));
const load = async () => (await browser.storage.local.get('sites')).sites || [];
async function draw(){
  const sites = await load();
  $('list').replaceChildren(...await Promise.all(sites.map(async s => {
    const li = document.createElement('li'), div = document.createElement('div'), small = document.createElement('small'), b = document.createElement('button');
    const on = await browser.permissions.contains({ origins: [s.origin + '/*'] });
    small.textContent = scopeOf(new URL(s.origin).hostname) + (on ? '' : ' (Firefox access is off: remove it and add it again)');
    div.append(s.name, small);
    b.textContent = 'Remove'; b.setAttribute('aria-label', `Remove ${s.name}`);
    b.onclick = async () => {
      await browser.storage.local.set({ sites: (await load()).filter(x => x.origin !== s.origin) });
      for(const o of [...access(s), s.origin + '/*', `https://www.${new URL(s.origin).hostname.replace(/^www\./, '')}/*`, `https://${new URL(s.origin).hostname.replace(/^www\./, '')}/*`]) await browser.permissions.remove({ origins: [o] }).catch(() => {});
      say(`${s.name} removed.`); draw();
    };
    li.append(div, b); return li;
  })));
}
// Trusting a site always starts from your tap, because Firefox insists on it and asks you itself.
async function trust(url, name){
  const ok = await browser.permissions.request({ origins: accessFor(url) });   // has to come first, straight from the tap
  if(!ok) return '';
  const all = await load(), same = s => scopeOf(new URL(s.origin).hostname) === scopeOf(url.hostname), had = all.find(same), others = all.filter(s => !same(s));
  if(had) name = had.name;   // already on the list under this name; it just covers more now
  else if(others.some(s => s.name.toLowerCase() === name.toLowerCase())) name = scopeOf(url.hostname);   // that name is taken
  await browser.storage.local.set({ sites: [...others, had || { name, origin: url.origin, url: url.href }] });
  return name;
}
$('add').onsubmit = async e => {
  e.preventDefault();
  const url = cleanSite($('url').value), no = url && neverReason(url.hostname);
  if(!url || no){ say(no || 'Only normal, secure (https) web addresses can be trusted.'); return; }
  const name = await trust(url, $('name').value.replace(/\s+/g, ' ').trim());
  if(!name){ say('Not added.'); return; }
  $('add').reset(); say(`${name} added.`); draw();
};

// Opened by JARVIS to ask about one new site.
(async () => {
  const { ask } = location.search === '?ask' ? await browser.storage.session.get('ask') : {};
  if(!ask){ draw(); return; }
  const url = new URL(ask.url);
  $('manage').hidden = true; $('ask').hidden = false; $('host').textContent = scopeOf(url.hostname);
  $('scope').textContent = accessFor(url)[0].includes('*.') ? `This covers every address ending in ${scopeOf(url.hostname)}${url.hostname === scopeOf(url.hostname) ? '' : `, including ${url.hostname}`}.` : 'This covers only this address.';
  $('yes').onclick = async () => {
    const name = await trust(url, ask.name);
    if(!name){ $('askMsg').textContent = 'Firefox did not give access, so it was not added.'; return; }
    $('yes').disabled = $('no').disabled = true; $('askMsg').textContent = 'Added. Opening it now.';
    browser.runtime.sendMessage({ answer: 'trusted', site: name }).catch(() => {});
  };
  $('no').onclick = () => browser.runtime.sendMessage({ answer: 'declined', site: ask.name }).catch(() => {});
})();
// Lets the add-on know whether this page is on your screen.
browser.runtime.onMessage.addListener(m => { if(m && m.looking) return Promise.resolve(!document.hidden); });
