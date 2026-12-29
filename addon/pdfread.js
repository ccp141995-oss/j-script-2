// Reads the text of a PDF you have open. Firefox keeps add-ons out of its PDF viewer, so the add-on fetches the same file from the
// same trusted site and reads it here, on your device, with Mozilla's own PDF library (pdfjs/, unchanged, version 6.5.438).
// Only the pages that suit your question are passed on. Nothing is saved.
'use strict';
const PDF_MB = 60, PDF_PAGES = 1500, PDF_WAIT = 25000;
let pdfNow = null;   // the one he has open: { url, title, pages: [text], labels, total, done, failed, job }

async function fetchPdf(url){
  const res = await fetch(url, { credentials: 'include', cache: 'force-cache', signal: AbortSignal.timeout(60000) });
  if(!res.ok) throw new Error('gone');
  if(!await approved(new URL(res.url).origin)) throw new Error('elsewhere');   // it was sent on to a site you haven't trusted
  if(Number(res.headers.get('content-length')) > PDF_MB * 1e6){ res.body.cancel(); throw new Error('big'); }
  const parts = [], from = res.body.getReader();
  for(let size = 0;;){
    const { done, value } = await from.read();
    if(done) break;
    parts.push(value); size += value.length;
    if(size > PDF_MB * 1e6){ from.cancel(); throw new Error('big'); }
    if(size >= 1024 && size - value.length < 1024 && !await startsPdf(parts)){ from.cancel(); throw new Error('not'); }
  }
  if(!await startsPdf(parts)) throw new Error('not');
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
const startsPdf = async parts => (await new Blob(parts).slice(0, 1024).text()).includes('%PDF-');

async function openPdf(url){
  if(pdfNow && pdfNow.url === url && !pdfNow.failed) return pdfNow;
  if(pdfNow && pdfNow.stop) pdfNow.stop();
  const it = pdfNow = { url, title: '', pages: [], labels: null, total: 0, done: false, failed: '', want: 0 };
  it.job = (async () => {
    const data = await fetchPdf(url), lib = await import(browser.runtime.getURL('pdfjs/pdf.min.mjs'));
    lib.GlobalWorkerOptions.workerSrc = browser.runtime.getURL('pdfjs/pdf.worker.min.mjs');
    const task = lib.getDocument({ data, isEvalSupported: false, enableXfa: false, disableFontFace: true, useSystemFonts: false, useWasm: false, stopAtErrors: false, verbosity: 0 });
    it.stop = () => { it.failed = 'stopped'; task.destroy().catch(() => {}); };
    try{
      const doc = await task.promise;
      it.total = doc.numPages;
      it.labels = await doc.getPageLabels().catch(() => null);
      it.title = String(((await doc.getMetadata().catch(() => null)) || { info: {} }).info.Title || '').slice(0, 120);
      const one = async n => {
        if(it.pages[n - 1] !== undefined) return;
        const page = await doc.getPage(n), items = (await page.getTextContent()).items;
        it.pages[n - 1] = items.map(x => (x.str || '') + (x.hasEOL ? '\n' : '')).join('').replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*/g, '\n').trim();
        page.cleanup();
      };
      for(let n = 1; n <= Math.min(it.total, PDF_PAGES); n++){
        while(it.want){ const w = it.want; it.want = 0; await one(w).catch(() => { it.pages[w - 1] = ''; }); }   // a page you asked for goes first
        await one(n).catch(() => { it.pages[n - 1] = ''; });
      }
      it.done = true;
    }finally{ task.destroy().catch(() => {}); }
  })().catch(e => { it.failed = it.failed || (e.name === 'PasswordException' ? 'locked' : ['gone', 'elsewhere', 'big', 'not'].includes(e.message) ? e.message : 'broken'); });
  return it;
}

// The pages that suit the question: the page you named, or those that use its words most, or the start.
const PLAIN = new Set('the a an of to in on is it its are was were be this that these those what which who how why when where does do did say says said about from for with and or as at by my me tell explain summarize summary give page pdf document file chapter section'.split(' '));
const stem = w => w.replace(/(ies)$/, 'y').replace(/(ing|ed|es|s)$/, '');
const wordsOf = t => (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).map(stem);
function namedPage(it, question){
  const m = question.match(/\bpages? (\d{1,4})\b/i);
  if(!m) return [];
  const printed = it.labels ? it.labels.indexOf(m[1]) + 1 : 0;
  return [...new Set([printed, Number(m[1])])].filter(n => n >= 1 && n <= it.total);
}
function choosePages(it, question, limit){
  const all = it.pages, have = all.reduce((n, p) => n + (p || '').length, 0), named = namedPage(it, question);
  let order;
  if(named.length) order = [...named, named[0] + 1];
  else if(have <= limit) order = all.map((_, i) => i + 1);
  else{
    const ask = [...new Set(wordsOf(question).filter(w => w.length > 1 && !PLAIN.has(w)))], bags = all.map(p => { const c = new Map(); for(const w of wordsOf(p || '')) c.set(w, (c.get(w) || 0) + 1); return c; });
    const rare = ask.map(w => { const n = bags.filter(b => b.has(w)).length; return n ? Math.log(1 + all.length / n) : 0; });
    const best = bags.map((b, i) => ({ n: i + 1, score: ask.reduce((s, w, k) => { const f = b.get(w) || 0; return s + rare[k] * f / (f + 1.5); }, 0) })).filter(x => x.score > 0).sort((a, b) => b.score - a.score || a.n - b.n);
    order = best.length ? [best[0].n, best[0].n + 1, ...best.slice(1, 12).map(x => x.n)] : all.map((_, i) => i + 1);
  }
  const picked = new Map(); let room = limit;
  for(const n of order){
    const text = all[n - 1];
    if(!text || picked.has(n) || room < 300) continue;
    const part = text.slice(0, Math.min(room, 6000)); picked.set(n, part); room -= part.length + 30;
  }
  return [...picked].sort((a, b) => a[0] - b[0]);
}
async function readPdf(url, question, limit){   // null if it isn't a PDF after all
  const it = await openPdf(url), end = Date.now() + PDF_WAIT;
  const named = () => it.total ? namedPage(it, question)[0] : 0;
  while(!it.done && !it.failed && Date.now() < end){
    if(named() && it.pages[named() - 1] === undefined) it.want = named();
    else if(named()) break;   // the page you asked about is read: no need to wait for the rest
    await Promise.race([it.job, wait(150)]);
  }
  if(it.failed === 'not') return null;
  const why = { gone: "I couldn't fetch that PDF from the site, Sir. It may need you to sign in again.", elsewhere: "That PDF is kept on another site you haven't trusted, Sir.", big: `That PDF is too big for me, Sir. I stop at ${PDF_MB} megabytes.`, locked: "That PDF is locked with a password, Sir, so I can't read it.", broken: "I couldn't read that PDF, Sir. The file may be damaged." }[it.failed];
  if(why) return { error: why, final: true };
  const read = it.pages.filter(p => p !== undefined).length, text = it.pages.some(p => p && p.length > 20);
  if(!text) return { error: it.done ? "That PDF is only pictures of pages, Sir, with no text I can read." : 'That PDF is taking a while, Sir. Ask me again in a moment.', final: true };
  const pages = choosePages(it, question, limit), label = n => it.labels && it.labels[n - 1] && it.labels[n - 1] !== String(n) ? `${it.labels[n - 1]} (number ${n} in the file)` : String(n);
  return { title: it.title || decodeURIComponent(new URL(url).pathname.split('/').pop() || 'PDF').slice(0, 120), text: pages.map(([n, p]) => `[page ${label(n)}]\n${p}`).join('\n\n'), pdf: { total: it.total, read, shown: pages.map(([n]) => n) } };
}
