// Shown for a moment while an app opens. If the browser won't open it by itself, a tap anywhere here will.
'use strict';
const $ = id => document.getElementById(id);
let left = false, tapped = false;
const tell = m => browser.runtime.sendMessage(m).catch(() => {});
(async () => {
  const { go } = await browser.storage.session.get('go');
  if(!go){ tell({ gone: 'done' }); return; }
  $('label').textContent = go.label;
  $('open').onclick = () => { tapped = true; location.href = go.url; };
})();
$('cancel').onclick = () => tell({ gone: 'done' });
// Going out of sight means the app came up. When you come back, this page has done its job.
// It can also load before it is on screen, so that only counts once it has been seen, or when it was put back (?back).
let shown = !document.hidden;
const away = () => { if(!left){ left = true; tell({ gone: 'opened', tapped }); } };
if(document.hidden && location.search === '?back') away();
document.addEventListener('visibilitychange', () => {
  if(!document.hidden){ if(left) tell({ gone: 'done' }); shown = true; }
  else if(shown) away();
});
browser.runtime.onMessage.addListener(m => { if(m && m.looking) return Promise.resolve(!document.hidden); });
