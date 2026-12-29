// A study page on another monitor. It holds no keys and can't reach the internet: it shows what JARVIS hands it over a private
// channel in this browser, and goes blank when he locks, closes or stops answering.
'use strict';
const token = location.hash.slice(1), $ = id => document.getElementById(id), room = document.querySelector('main'), head = document.querySelector('header');
let line = null, missed = 0, picture = '', used = false;   // used: you touched the page, so JARVIS doesn't lock while you read
const TAGS = ['article', 'p', 'h4', 'ul', 'li', 'div', 'table', 'tbody', 'tr', 'th', 'td'];
function grow(n){   // words and plain tags only, never HTML
  if(typeof n === 'string') return document.createTextNode(n);
  const e = document.createElement(TAGS.includes(n[0]) ? n[0] : 'p'); if(['path', 'formula', 'table-wrap'].includes(n[1])) e.className = n[1];
  for(const c of n[2]) e.append(grow(c)); return e;
}
function clear(said){
  head.hidden = true; document.title = 'JARVIS page'; const p = document.createElement('p'); p.id = 'state'; p.textContent = said; room.replaceChildren(p);
  if(picture) URL.revokeObjectURL(picture); picture = ''; if(line){ line.close(); line = null; } clearInterval(beat);
}
const beat = setInterval(()=>{ if(!line) return; if(++missed > 3){ clear('JARVIS is closed or locked. Ask him to open this page again.'); return; } line.postMessage({ still: true, used }); used = false; }, 10000);
if(!/^[\w-]{20,40}$/.test(token)) clear('Ask JARVIS to open a page from your files, and it shows up here.');
else {
  line = new BroadcastChannel(`jarvis-page-${token}`);
  line.onmessage = ({ data: m })=>{
    if(!m) return; if(m.yes){ missed = 0; return; }
    if(m.bye){ clear('JARVIS is locked. Ask him to open this page again.'); window.close(); return; }
    if(!m.page) return; missed = 0; const p = m.page;
    if(picture) URL.revokeObjectURL(picture); picture = '';
    let what; if(p.image){ picture = URL.createObjectURL(new Blob([p.image], { type: 'image/jpeg' })); what = document.createElement('img'); what.src = picture; what.alt = p.alt; } else what = grow(p.tree);
    room.replaceChildren(what); room.scrollTop = 0; head.hidden = false; document.body.classList.toggle('big', !!p.big);
    $('name').textContent = p.name; document.title = p.short; $('prev').disabled = p.first; $('next').disabled = p.last;
  };
  line.postMessage({ hi: true });
  setTimeout(()=>{ if(head.hidden && line) clear('JARVIS did not answer. Ask him to open this page again.'); }, 15000);
}
const tell = m => { if(line) line.postMessage(m); };
$('prev').onclick = ()=> tell({ step: -1 }); $('next').onclick = ()=> tell({ step: 1 }); $('back').onclick = ()=> tell({ home: true });
$('zoom').onclick = ()=> tell({ zoom: document.body.classList.toggle('big') });
addEventListener('keydown', e =>{ if(e.ctrlKey || e.altKey || e.metaKey) return; if(e.key === 'ArrowLeft' && !$('prev').disabled) tell({ step: -1 }); if(e.key === 'ArrowRight' && !$('next').disabled) tell({ step: 1 }); });
addEventListener('pagehide', ()=> tell({ gone: true }));
for(const k of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(k, ()=>{ used = true; }, { passive: true });
