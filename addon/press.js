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
function pressOne(wanted, origin){
  if(location.origin !== origin) return { moved: true };   // the page went elsewhere since its site was checked
  const tidy = s => String(s || '').replace(/[\u2039\u203a\u00ab\u00bb\u2190-\u21ff\u25b6\u25c0<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const seen = e => {
    const r = e.getBoundingClientRect();
    if(!(r.width > 1 && r.height > 1 && r.right + scrollX > 0 && r.bottom + scrollY > 0) || e.closest('[aria-hidden=true]')) return false;
    if(e.checkVisibility ? !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : getComputedStyle(e).visibility === 'hidden') return false;
    // Some shops lay a see-through button over a visible one, so only what is around it counts.
    for(let p = e.parentElement, o = 1; p; p = p.parentElement) if((o *= Number(getComputedStyle(p).opacity)) < 0.1) return false;
    return true;
  };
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
  const RISK = /\b(buy|purchase|pay(ment)?|place (your |the )?order|check ?out|subscri\w+|unsubscribe|delete|remove|cancel (your |my |the )?\w+|donat\w+|transfer|send|submit|terms|sign ?(in|up)|log ?(in|out)|sign ?out|permission|notifications|trial|bid|deactivate|(close|end) (my |your |this )?(account|membership))\b/i;
  const COSTS = /\b(charged?|billed|permanent(ly)?|allow .{1,40} to|are you sure)\b|[$\u20ac\u00a3]\s?\d/i;
  const KEEP = /\b(keep|stay|still want|are you sure|lose|close)\b.{0,50}\b(booking|order|subscription|account|plan|membership|reservation|appointment|benefits)\b/i;
  const split = x => String(x || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-./=&?+:]+/g, ' ');
  // Every name the button goes by, not only the one you can see.
  const names = e => split([e.innerText, e.value, e.getAttribute('aria-label'), e.title, `${e.getAttribute('name') || ''} ${e.id}`.replace(/submit/gi, ''), e.getAttribute('formaction')].join(' '));   // a plain "submit" in its code name says nothing
  const path = u => { try{ const x = new URL(u, location.href); return x.origin === origin ? split(decodeURI(x.pathname + x.search)) : 'buy'; }catch(err){ return 'buy'; } };   // another site counts as a risk
  const ORDER = /order total|review your order|place (your )?order|billing address/i;   // a checkout, whatever its address says
  const around = e => { let all = ''; for(let b = e.closest('dialog, [role=dialog], [role=alertdialog], form'); b; b = b.parentElement && b.parentElement.closest('dialog, [role=dialog], [role=alertdialog], form')) all += ' ' + b.innerText.slice(0, 1500); return all; };
  // The words right beside it, for boxes that are only drawn to look like one.
  const near = e => { let t = ''; for(let p = e.parentElement; p && p !== document.body; p = p.parentElement){ if(p.innerText.length > 600) break; t = p.innerText; } return t; };
  const banner = e => {   // the nearest real sentence around it has to be about cookies
    for(let p = e.parentElement; p; p = p.parentElement){
      const t = p.innerText, own = [...p.querySelectorAll('button, [role=button], a')].reduce((n, x) => n + (x.innerText || '').length, 0);
      if(t.length - own < 12) continue;
      return t.length < 1500 && /cookie|consent/i.test(t);
    }
    return false;
  };
  const allowed = e => {
    const l = label(e).replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');   // without arrows and the like
    const link = e.closest('a[href]'), sends = ['submit', 'image'].includes(e.type) && e.form;
    if(RISK.test(names(e))) return false;
    if(link && !link.getAttribute('href').startsWith('#') && (link.origin !== origin || link.target === '_blank' || RISK.test(path(link.href)))) return false;
    if(sends && RISK.test(path(e.getAttribute('formaction') || e.form.getAttribute('action') || location.href))) return false;
    if(LEAVE.test(l)) return !KEEP.test(near(e) + around(e)) && !(e.type === 'submit' && e.form && e.form.method === 'post');
    if(COOKIE.test(l)) return /cookie/i.test(l) || banner(e);
    if(!MOVE.test(l) || RISK.test(around(e)) || ORDER.test(text) || (/^\d+$/.test(l) && e.tagName !== 'A')) return false;
    const beside = /^(next|continue|ok|okay|got it)$/i.test(l) ? near(e) : '';
    if(RISK.test(beside) || (/^(continue|ok|okay)$/i.test(l) && COSTS.test(beside + around(e)))) return false;
    // One that would send what is in a form is not a harmless one.
    const f = e.form;
    return !(f && ['submit', 'image'].includes(e.type) && (f.method === 'post' || [...f.elements].some(x => ['text', 'email', 'tel', 'textarea', 'checkbox', 'radio', 'number', 'date'].includes(x.type) && seen(x))));
  };
  const here = e => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
  const all = [...document.querySelectorAll('button, [role=button], input[type=button], input[type=submit], a[href]')].filter(e => !e.disabled && e.getAttribute('aria-disabled') !== 'true' && seen(e) && label(e) && label(e).length <= 60);
  const key = s => tidy(s).toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\b(the|button|please)\b/g, ' ').replace(/\s+/g, ' ').trim(), want = key(wanted);
  if(!want) return { missing: true, choices: [] };
  // Into the cart is as far as he goes towards buying, and only for one clear item.
  if(/\b(cart|basket|bag|trolley)\b/.test(want) && /\b(add|put)\b/.test(want)){
    const carts = all.filter(e => /^add( item| this)? to (your |my )?(shopping )?(cart|basket|bag|trolley)$/i.test(label(e).replace(/[^a-z ]+/gi, ' ').replace(/\s+/g, ' ').trim()) && !(e.tagName === 'A' && e.origin !== location.origin && !(e.getAttribute('href') || '').startsWith('#')));
    const main = carts.filter(e => /^add-?_?to-?_?(cart|basket|bag)/i.test(e.id)), ids = new Set(main.map(e => e.id)), one = ids.size === 1 ? main.find(here) || main[0] : carts.length === 1 ? carts[0] : null;
    if(!one) return carts.length ? { many: true } : { missing: true, choices: [] };
    if(RISK.test(names(one)) || (one.closest('a[href]') && RISK.test(path(one.closest('a[href]').href)))) return { private: true };
    // Anything extra already chosen with it, such as a subscription or a protection plan, is for you to decide.
    const EXTRA = /subscri|protection|warranty|insurance|\bplan\b|trial|membership/i, called = x => [x.value, x.id, x.name, ...[...(x.labels || [])].map(q => q.innerText)].join(' ');
    if(one.form && ([...one.form.querySelectorAll('input[type=radio]:checked, input[type=checkbox]:checked')].some(x => EXTRA.test(called(x))) || [...one.form.querySelectorAll('select')].some(x => x.selectedOptions[0] && EXTRA.test(x.selectedOptions[0].text)))) return { private: true };
    one.click();
    return { pressed: label(one), cart: true };
  }
  if(RISK.test(want)) return { private: true };   // "continue to checkout" is not "continue"
  const fits = [e => key(label(e)) === want, e => key(label(e)).startsWith(want + ' '), e => (want + ' ').startsWith(key(label(e)) + ' '), e => /cookie/.test(want) && COOKIE.test(label(e)) && /reject|decline|refuse|necessary/i.test(label(e)) === /reject|decline|refuse|necessary/.test(want)];
  if(/^page \d+$/.test(want)) fits.unshift(e => key(label(e)) === want.slice(5));
  let some = [];
  for(const fit of fits){ some = all.filter(fit); if(some.length) break; }
  const ok = some.filter(allowed);
  if(!ok.length) return some.length ? { private: true } : { missing: true, choices: [...new Set(all.filter(allowed).map(label))].slice(0, 4) };
  const e = ok.find(x => x.closest('dialog, [role=dialog]')) || ok.find(here) || ok[0], name = label(e);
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
