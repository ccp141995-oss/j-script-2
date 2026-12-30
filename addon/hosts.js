// What counts as a site, shared by the background and the trusted sites page.
'use strict';
const NEVER = [
  [/(^|\.)accounts\.google\.com$/, "That's Google's sign-in page. JARVIS doesn't need it: you sign in there yourself."],
  [/(^|\.)ccp141995-oss\.github\.io$/, "That's JARVIS himself."]
];
const neverReason = host => (NEVER.find(([test]) => test.test(host)) || [])[1] || '';
// Turns "cbc.ca" into a proper address, or null. Only ever the front page: anything after the name is dropped.
function cleanSite(typed){
  let url; const t = String(typed).trim();
  try{ url = new URL(/^[a-z]+:\/\//i.test(t) ? t : 'https://' + t); }catch(e){ return null; }
  if(url.protocol !== 'https:' || url.username || url.port || !url.hostname.includes('.') || /^[\d.]+$/.test(url.hostname)) return null;
  return new URL(url.origin + '/');
}
// Trust covers a whole domain: apply.cbc.ca, www.cbc.ca and cbc.ca are all "cbc.ca".
// Two endings that aren't a site of their own, like co.uk or sk.ca, need one more part: bbc.co.uk, gov.sk.ca.
const SECOND = /^(co|com|org|net|gov|govt|gc|ac|edu|or|ne|go|nhs|sch|gob|gouv)$/, PROVINCES = /^(ab|bc|mb|nb|nf|nl|ns|nt|nu|on|pe|qc|sk|yk)$/;
// On these, each name belongs to somebody different, so only that one address is trusted.
const SHARED = /(^|\.)(github\.io|gitlab\.io|pages\.dev|workers\.dev|web\.app|firebaseapp\.com|netlify\.app|vercel\.app|herokuapp\.com|onrender\.com|fly\.dev|replit\.app|glitch\.me|blogspot\.com|wordpress\.com|weebly\.com|wixsite\.com|squarespace\.com|myshopify\.com|zendesk\.com|sharepoint\.com|azurewebsites\.net|cloudfront\.net|amazonaws\.com|googleusercontent\.com|sites\.google\.com|r2\.dev|surge\.sh|amplifyapp\.com|azurestaticapps\.net|windows\.net|cloudapp\.net|notion\.site|webflow\.io|carrd\.co|framer\.(app|website|ai)|ngrok\.(io|app|dev)|ngrok-free\.(app|dev)|trycloudflare\.com|supabase\.co|substack\.com|tumblr\.com|itch\.io|neocities\.org|repl\.co|replit\.dev|codesandbox\.io|csb\.app|stackblitz\.io|webcontainer\.io|github\.dev|gitbook\.io|readthedocs\.io|hf\.space|streamlit\.app|lovable\.app|bolt\.host|deno\.dev|railway\.app|render\.com|fleek\.co|ipfs\.io|bigcartel\.com|square\.site|godaddysites\.com|jimdosite\.com|strikingly\.com|livejournal\.com|typepad\.com|medium\.com|atlassian\.net|freshdesk\.com|my\.site\.com|force\.com|hubspotpagebuilder\.com)$/;
function scopeOf(host){
  if(SHARED.test(host)) return host;
  const p = host.split('.'), last = p[p.length - 1], second = p[p.length - 2] || '';
  return p.slice(p.length > 2 && last.length === 2 && (SECOND.test(second) || (last === 'ca' && PROVINCES.test(second))) ? -3 : -2).join('.');
}
const accessFor = url => { const scope = scopeOf(url.hostname); return [SHARED.test(url.hostname) ? `https://${scope}/*` : `https://*.${scope}/*`]; };
