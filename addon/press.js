// Searching a site, and pressing harmless buttons. Both functions below run inside the page.
'use strict';

// Finds the address of the site's own search results, from its search box or what it tells search engines. Nothing is typed or sent.
function siteSearch(query){
  const named = e => [e.name, e.id, e.placeholder, e.getAttribute('aria-label')].join(' ');
  for(const e of document.querySelectorAll('input[type=search], input[type=text], input:not([type])')){
    const f = e.form;
    if(!f || !e.name || (f.getAttribute('method') || 'get').toLowerCase() !== 'get' || f.querySelector('input[type=password]')) continue;
    if(!(e.type === 'search' || f.closest('[role=search]') || f.getAttribute('role') === 'search' || /^(q|query|s|k|kw|keywords?|search\w*)$/i.test(e.name) || /\bsearch\b/i.test(named(e)))) continue;
    try{
      const url = new URL(f.getAttribute('action') || location.pathname, location.href);
      for(const h of [...f.querySelectorAll('input[type=hidden]')].slice(0, 10)) if(h.name && h.value.length < 60 && !/token|csrf|auth|session|nonce/i.test(h.name)) url.searchParams.set(h.name, h.value);
      url.searchParams.set(e.name, query); url.hash = '';
      return url.href;
    }catch(err){}
  }
  for(const s of document.querySelectorAll('script[type="application/ld+json"]')){
    const m = s.textContent.slice(0, 200000).match(/"(https:(?:\\?\/){2}[^"]{1,300}\{search_term_string\}[^"]{0,60})"/);
    if(m) return m[1].replace(/\\\//g, '/').replace('{search_term_string}', encodeURIComponent(query));
  }
  return '';
}

// Presses one button, by the name the user said. The list of what may be pressed is short and fixed; anything else is theirs to tap.
function pressOne(wanted){
  const tidy = s => String(s || '').replace(/[\u2039\u203a\u00ab\u00bb\u2190-\u21ff\u25b6\u25c0<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const seen = e => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !e.closest('[aria-hidden=true]') && (e.checkVisibility ? e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : getComputedStyle(e).visibility !== 'hidden'); };
  const label = e => { const t = tidy(e.innerText || e.value || ''), a = tidy(e.getAttribute('aria-label') || e.title); return /[a-z0-9]/i.test(t) ? t : a || (t === '\u00d7' || t === '\u2715' ? 'Close' : t); };
  const text = (document.body ? document.body.innerText : '').replace(/\s+/g, ' ');
  // A check that a person is there is for the person.
  const human = /not a robot|captcha|are you (a )?human|verify (that )?you('re| are)|press (and|&) hold|unusual traffic|checking your browser/i;
  if((text.length < 1500 && (human.test(text) || /continue shopping/i.test(text))) || [...document.querySelectorAll('iframe')].some(f => /captcha|turnstile|challenges\.|arkose/i.test(f.src) && seen(f) && f.getBoundingClientRect().height > 40)) return { human: true };
  if(/\/(checkout|payment|pay|billing|buy|gp\/buy|signin|sign-in|login|log-in|ap|auth|oauth2?|account\/delete)(\/|$|\?)/i.test(location.pathname + '/')
    || [...document.querySelectorAll('input[type=password], input[autocomplete^="cc-"], input[autocomplete="one-time-code"]')].some(seen)) return { private: true };
  const LEAVE = /^(close|close (this|dialog|window|banner|menu|pop-?up)|dismiss|no,? thanks?|not now|maybe later|skip|skip for now|skip intro)$/i;
  const MOVE = /^(next|next page|continue|continue reading|more|(show|see|view|load|read) (more|all|less|more results|all results|full article)|back|previous|previous page|expand( all)?|collapse( all)?|got it|ok|okay|page \d{1,3}|\d{1,3}|go to page \d{1,3}|menu|filters?)$/i;
  const COOKIE = /^((accept|allow|agree to|reject|decline|refuse)( all| only necessary| necessary| non-essential| optional| additional)?( cookies)?|i accept|i agree|only necessary( cookies)?|necessary( cookies)? only)$/i;
  const RISK = /\b(buy|purchase|pay(ment)?|place (your |the )?order|check ?out|subscri\w+|unsubscribe|delete|remove|cancel (your |my |the )?\w+|donat\w+|transfer|send|submit|terms|sign ?(in|up)|log ?(in|out)|sign ?out|permission|trial|bid)\b/i;
  const ORDER = /order total|review your order|place (your )?order|billing address/i;   // a checkout, whatever its address says
  const around = e => { const b = e.closest('dialog, [role=dialog], [role=alertdialog], form'); return b ? b.innerText.slice(0, 1500) : ''; };
  const banner = e => { for(let p = e.parentElement, i = 0; p && p !== document.body && i < 8; p = p.parentElement, i++) if(p.innerText.length < 3000 && /cookie|consent/i.test(p.innerText)) return true; return false; };
  const allowed = e => {
    const l = label(e).replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');   // without arrows and the like
    if(e.tagName === 'A' && e.getAttribute('href') && !e.getAttribute('href').startsWith('#')) if(e.origin !== location.origin || RISK.test(decodeURI(e.pathname + e.search).replace(/[_/=&?+-]+/g, ' ')) || e.target === '_blank') return false;
    if(LEAVE.test(l)) return !(e.type === 'submit' && e.form && e.form.method === 'post');
    if(COOKIE.test(l)) return /cookie/i.test(l) || banner(e);
    if(!MOVE.test(l) || RISK.test(around(e)) || ORDER.test(text) || (/^\d+$/.test(l) && e.tagName !== 'A')) return false;
    // One that would send what is in a form is not a harmless one.
    const f = e.form;
    return !(f && ['submit', 'image'].includes(e.type) && (f.method === 'post' || [...f.elements].some(x => ['text', 'email', 'tel', 'textarea', 'checkbox', 'radio', 'number', 'date'].includes(x.type) && seen(x))));
  };
  const all = [...document.querySelectorAll('button, [role=button], input[type=button], input[type=submit], a[href]')].filter(e => !e.disabled && e.getAttribute('aria-disabled') !== 'true' && seen(e) && label(e) && label(e).length <= 60);
  const key = s => tidy(s).toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\b(the|button|please)\b/g, ' ').replace(/\s+/g, ' ').trim(), want = key(wanted);
  if(!want) return { missing: true, choices: [] };
  // Into the cart is as far as he goes towards buying, and only for one clear item.
  if(/\b(cart|basket|bag|trolley)\b/.test(want) && /\b(add|put)\b/.test(want)){
    const carts = all.filter(e => /^add( item| this)? to (your |my )?(shopping )?(cart|basket|bag|trolley)$/i.test(label(e).replace(/[^a-z ]+/gi, ' ').replace(/\s+/g, ' ').trim()) && !(e.tagName === 'A' && e.origin !== location.origin && !(e.getAttribute('href') || '').startsWith('#')));
    const main = carts.filter(e => /^add-?_?to-?_?(cart|basket|bag)/i.test(e.id)), one = main[0] || (carts.length === 1 ? carts[0] : null);
    if(!one) return carts.length ? { many: true } : { missing: true, choices: [] };
    if(one.form && [...one.form.querySelectorAll('input[type=radio]:checked')].some(x => /subscri/i.test(x.value + ' ' + x.id + ' ' + [...(x.labels || [])].map(l => l.innerText).join(' ')))) return { private: true };
    one.click();
    return { pressed: label(one), cart: true };
  }
  const fits = [e => key(label(e)) === want, e => key(label(e)).startsWith(want + ' '), e => (want + ' ').startsWith(key(label(e)) + ' '), e => /cookie/.test(want) && COOKIE.test(label(e)) && /reject|decline|refuse|necessary/i.test(label(e)) === /reject|decline|refuse|necessary/.test(want)];
  if(/^page \d+$/.test(want)) fits.unshift(e => key(label(e)) === want.slice(5));
  let some = [];
  for(const fit of fits){ some = all.filter(fit); if(some.length) break; }
  const ok = some.filter(allowed);
  if(!ok.length) return some.length ? { private: true } : { missing: true, choices: [...new Set(all.filter(allowed).map(label))].slice(0, 4) };
  const here = e => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }, e = ok.find(x => x.closest('dialog, [role=dialog]')) || ok.find(here) || ok[0], name = label(e);
  e.click();
  return { pressed: name };
}

// Scrolls whatever part of the page scrolls.
function scrollPage(way){
  const root = document.scrollingElement || document.documentElement, big = e => e.scrollHeight > e.clientHeight + 40;
  const box = big(root) ? root : [...document.querySelectorAll('main, div, section')].filter(e => big(e) && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0] || root;
  const step = innerHeight * 0.8, from = box.scrollTop;
  box.scrollTo({ top: way === 'top' ? 0 : way === 'bottom' ? box.scrollHeight : from + (way === 'up' ? -step : step), behavior: 'instant' });
  return { moved: Math.abs(box.scrollTop - from) > 2 };
}
