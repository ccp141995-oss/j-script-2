// Filling in forms. Both functions below run inside the page. They never press a button, tick a box or submit,
// and never touch passwords, one-time codes or payment cards.
'use strict';

// Lists the boxes a person could fill in. Says whether a box already has something in it, never what.
function listForm(limit){
  const tidy = (s, n = 100) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const seen = e => {
    const r = e.getBoundingClientRect();
    if(r.width < 2 || r.height < 2 || r.right + scrollX <= 0 || r.bottom + scrollY <= 0 || e.closest('[aria-hidden=true]')) return false;
    return e.checkVisibility ? e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : getComputedStyle(e).visibility !== 'hidden';
  };
  const words = e => { if(!e) return ''; const c = e.cloneNode(true); c.querySelectorAll('select, input, textarea, button, script, style').forEach(x => x.remove()); return tidy(c.textContent); };
  // Text right beside an unlabelled box, but only if it is short and visible enough to be its name.
  const nearby = e => { const p = e.parentElement, w = p && !['BODY', 'MAIN', 'FORM'].includes(p.tagName) && p.querySelectorAll('input, select, textarea').length === 1 ? tidy(p.innerText) : ''; return w.length <= 60 ? w : ''; };
  const named = e => words([...(e.labels || [])][0]) || tidy((e.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => id && document.getElementById(id) ? document.getElementById(id).textContent : '').join(' '))
    || tidy(e.getAttribute('aria-label')) || tidy(e.placeholder) || nearby(e) || tidy(e.name || e.id);
  const secret = e => e.type === 'password' || /password|one-time-code|^cc-| cc-/.test(e.autocomplete || '') || /card.?(number|no\b)|cvv|cvc|security code/i.test(`${named(e)} ${e.name}`);
  const search = e => e.closest('[role=search]') || /^(q|query|search|s)$/i.test(e.name || '') || /^search\b/i.test(named(e));
  const KINDS = ['text', 'email', 'tel', 'url', 'number', 'date', 'month', 'radio', 'select-one', 'textarea'];
  const all = [...document.querySelectorAll('input, select, textarea')], items = [], fields = [], groups = new Set();
  for(const e of all){
    if(!KINDS.includes(e.type) || e.disabled || e.readOnly || secret(e) || search(e)) continue;
    const box = e.closest('fieldset'), section = words(box && box.querySelector('legend'));
    if(e.type === 'radio'){
      const key = `${e.name}|${e.form ? [...document.forms].indexOf(e.form) : ''}`;
      if(!e.name || groups.has(key)) continue;
      groups.add(key);
      const els = all.filter(x => x.type === 'radio' && x.name === e.name && x.form === e.form && !x.disabled), choices = els.map(x => named(x));
      if(!els.some(x => seen(x) || (x.labels && [...x.labels].some(seen)))) continue;
      items.push({ kind: 'radio', els, choices });
      fields.push({ label: section || tidy(e.name), kind: 'choice', filled: els.some(x => x.checked), required: els.some(x => x.required), options: choices.slice(0, 15) });
    } else {
      if(!seen(e)) continue;
      items.push({ kind: e.type, els: [e] });
      const pick = e.type === 'select-one', at = pick && e.options[e.selectedIndex];
      fields.push({ label: named(e), section, kind: pick ? 'choice' : e.type, required: e.required || e.getAttribute('aria-required') === 'true',
        filled: pick ? !!(at && at.value && e.selectedIndex > 0) : !!e.value, ...(pick && { options: [...e.options].map(o => tidy(o.text, 40)).filter(Boolean).slice(0, 15) }) });
    }
    if(items.length >= limit) break;
  }
  // A sign-in page: a password box with next to nothing else. That stays yours.
  if(all.some(e => e.type === 'password' && seen(e)) && items.length <= 2) return { login: true };
  const id = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
  globalThis.jarvisForm = { id, items };   // kept in the add-on's own space, where the page can't see it
  return { id, title: document.title.slice(0, 120), fields: fields.map((f, i) => ({ n: i + 1, ...f })) };
}

async function fillForm(id, values, replace){
  const form = globalThis.jarvisForm;
  if(!form || form.id !== id) return { error: 'The form changed before I could fill it in. Try again.' };
  const plain = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const SAME = [['ab', 'alberta'], ['bc', 'british columbia'], ['mb', 'manitoba'], ['nb', 'new brunswick'], ['nl', 'newfoundland and labrador'], ['ns', 'nova scotia'], ['nt', 'northwest territories'], ['nu', 'nunavut'],
    ['on', 'ontario'], ['pe', 'prince edward island'], ['qc', 'quebec'], ['sk', 'saskatchewan'], ['yt', 'yukon'], ['ca', 'can', 'canada'], ['us', 'usa', 'united states', 'united states of america']];
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  // Which choice matches: exactly, by a usual abbreviation, or as a number or month. If it isn't clear, none.
  const match = (value, choices) => {
    const v = plain(value), alike = new Set([v, ...(SAME.find(s => s.includes(v)) || [])]);
    if(!v) return -1;
    let at = choices.findIndex(c => c.some(x => alike.has(plain(x))));
    if(at < 0 && /^\d+$/.test(v)) at = choices.findIndex(c => c.some(x => /^\d+$/.test(plain(x)) && Number(plain(x)) === Number(v)));
    if(at < 0 && /^\d+$/.test(v) && MONTHS[v - 1]) at = choices.findIndex(c => c.some(x => plain(x).length > 2 && MONTHS[v - 1].startsWith(plain(x))));
    if(at < 0 && v.length > 2){ const near = choices.map((c, i) => c.some(x => plain(x).startsWith(v)) ? i : -1).filter(i => i >= 0); if(near.length === 1) at = near[0]; }
    return at;
  };
  const tell = (e, ...names) => names.forEach(n => e.dispatchEvent(n === 'input' ? new InputEvent('input', { bubbles: true, composed: true }) : new Event(n, { bubbles: true })));
  // While he fills, anything on the page that tries to submit by itself is stopped.
  const hold = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  window.addEventListener('submit', hold, true);
  const done = [], had = [], missed = [];
  try{
    for(const { n, value } of values){
      const item = form.items[n - 1], e = item && item.els[0];
      if(!e || !e.isConnected || e.disabled || e.readOnly || e.type === 'password'){ missed.push(n); continue; }
      if(item.kind === 'radio'){
        if(!replace && item.els.some(x => x.checked)){ had.push(n); continue; }
        const at = match(value, item.els.map((x, i) => [item.choices[i], x.value]));
        if(at < 0){ missed.push(n); continue; }
        item.els[at].click(); (item.els[at].checked ? done : missed).push(n); continue;   // choosing an option, not pressing a button
      }
      if(item.kind === 'select-one'){
        if(!replace && e.selectedIndex > 0 && e.value){ had.push(n); continue; }
        const at = match(value, [...e.options].map(o => o.disabled || !o.value ? [] : [o.text, o.value]));
        if(at < 0){ missed.push(n); continue; }
        e.selectedIndex = at; tell(e, 'input', 'change', 'blur'); done.push(n); continue;
      }
      if(e.value && !replace){ had.push(n); continue; }
      let v = value;
      if(e.type === 'number') v = v.replace(/[^\d.-]/g, '');
      if(e.type === 'tel' && e.maxLength > 0 && v.length > e.maxLength) v = v.replace(/\D/g, '').slice(-e.maxLength);
      if(e.maxLength > 0 && v.length > e.maxLength){ missed.push(n); continue; }   // never cut a detail short
      const kind = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(kind.prototype, 'value').set.call(e, v);
      tell(e, 'input', 'change', 'blur');
      await new Promise(r => setTimeout(r, 20));   // lets the page react, as it would to typing
      (e.value ? done : missed).push(n);
    }
    await new Promise(r => setTimeout(r, 300));
  } finally { window.removeEventListener('submit', hold, true); }
  return { done, had, missed };
}

// A small bar on the page: "Fill in this form?" with your profiles. It only counts a real tap, and the page can't read it.
function offerBar(names){
  document.getElementById('jarvis-offer')?.remove();
  if(!names.length) return;
  const host = document.createElement('div'); host.id = 'jarvis-offer';
  host.style.cssText = 'all:initial;position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' }), bar = document.createElement('div'), text = document.createElement('span');
  bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;max-width:560px;margin:0 auto;padding:12px;box-sizing:border-box;border:1px solid #6a4dff;border-radius:10px;background:#100c22;color:#e6e1ff;font:15px/1.4 system-ui,sans-serif';
  text.textContent = 'JARVIS: fill in this form?'; text.style.flex = '1 1 180px'; bar.append(text);
  const button = (label, pick, main) => {
    const b = document.createElement('button'); b.textContent = label;
    b.style.cssText = `min-height:44px;padding:8px 14px;border-radius:8px;border:1px solid #6a4dff;background:${main ? '#3a2592' : 'transparent'};color:#fff;font:inherit;cursor:pointer`;
    b.addEventListener('click', e => { if(!e.isTrusted) return; host.remove(); if(pick) (globalThis.browser || chrome).runtime.sendMessage({ pick }); });
    bar.append(b);
  };
  names.forEach(n => button(n, n, true)); button('No', '', false);
  root.append(bar); document.documentElement.append(host);
}
