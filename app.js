'use strict';

// ---------- models ----------
// To add a model later, add a line here: [model ID, name shown in Settings].
// The first entry in each list is the default.
const MODELS = {
  claude: { select: 'claudeModel', saveAs: 'jarvis_model_claude', options: [
    ['claude-sonnet-5', 'Sonnet 5 (default)'],
    ['claude-sonnet-5-6', 'Sonnet 5.6 (newer, same price)'],
    ['claude-haiku-5-5', 'Haiku 5.5 (fastest, cheapest)'],
    ['claude-opus-5-6', 'Opus 5.6 (more capable, 2x price)'],
    ['claude-fable-5-2', 'Fable 5.2 (deepest reasoning, 4x price)']
  ]},
  speech: { select: 'speechModel', saveAs: 'jarvis_model_speech', options: [
    ['scribe_v2', 'Scribe v2 (default)'],
    ['scribe_v3', 'Scribe v3 (newer, more accurate)']
  ]},
  voice: { select: 'voiceModel', saveAs: 'jarvis_model_voice', options: [
    ['eleven_multilingual_v2', 'Multilingual v2 (default)'],
    ['eleven_v4_turbo', 'v4 Turbo (expressive, fast)'],
    ['eleven_v4', 'v4 (highest quality)'],
    ['eleven_flash_v2_5', 'Flash v2.5 (fast, cheapest)']
  ]},
  // How much the voice may vary. The number is ElevenLabs' "stability": lower is livelier.
  delivery: { select: 'voiceDelivery', saveAs: 'jarvis_delivery', options: [
    ['0.4', 'Natural (default)'],
    ['0.25', 'Expressive (livelier, less predictable)'],
    ['0.6', 'Steady (calm, even)']
  ]}
};
const model = {};   // the model IDs in use: model.claude, model.speech, model.voice

// Keys are held in memory only while unlocked. On disk they exist only inside
// an encrypted vault (see "passcode vault" below).
const keys = {
  anthropic: '', eleven: '', baseInstructions: '',
  voiceId: localStorage.getItem('fin_voice_id') || ''   // not a secret
};

const state = { autoSpeak: true, webLookup: true, showResponseText: true, busy: false, locked: true };

const els = {
  caption: document.getElementById('caption'),
  input: document.getElementById('inputBox'),
  send: document.getElementById('sendBtn'),
  log: document.getElementById('log'),
  chips: document.getElementById('chips'),
  micBtn: document.getElementById('micBtn'),
  autoSpeakToggle: document.getElementById('autoSpeakToggle'),
  webToggle: document.getElementById('webToggle'),
  textVisToggle: document.getElementById('textVisToggle'),
  drawer: document.getElementById('drawer'),
  backdrop: document.getElementById('backdrop'),
};

function log(msg, cls){
  const d = document.createElement('div');
  if(cls) d.className = cls;
  const t = new Date().toTimeString().slice(0,8);
  d.textContent = `[${t}] ${msg}`;
  els.log.appendChild(d);
  els.log.scrollTop = els.log.scrollHeight;
}
function setCaption(text, pending){
  els.caption.textContent = text;
  els.caption.classList.toggle('pending', !!pending);
}

// ---------- settings drawer ----------
function openDrawer(){ els.drawer.classList.add('open'); els.backdrop.classList.add('open'); }
function closeDrawer(){ els.drawer.classList.remove('open'); els.backdrop.classList.remove('open'); }
document.getElementById('settingsBtn').onclick = openDrawer;
els.backdrop.onclick = closeDrawer;

// ---------- passcode vault ----------
// The passcode is stretched with PBKDF2 and used to encrypt the keys with
// AES-256-GCM. The passcode is never stored, so it cannot be recovered.
const VAULT = 'jarvis_vault_v1';
const OLD_SECRETS = ['fin_anthropic_key', 'fin_eleven_key', 'fin_base_instructions'];
const MIN_PASSCODE = 8;
const AUTO_LOCK_MS = 15 * 60 * 1000;   // locks after this long in the background
let vaultKey = null, vaultSalt = null;
let memories = [];   // { id, text, date, keep }: long-term notes, stored only inside the vault

const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));

async function deriveKey(passcode, salt, iterations){
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passcode), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const VAULT_ITERATIONS = 600000;
async function sealed(contents, key, salt){
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(contents)));
  return JSON.stringify({ iterations: VAULT_ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(data) });
}
async function unsealed(v, passcode){   // throws if the passcode is wrong or the data was altered
  const salt = unb64(v.salt);
  const key = await deriveKey(passcode, salt, v.iterations);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) }, key, unb64(v.data));
  return { key, salt, contents: JSON.parse(new TextDecoder().decode(plain)) };
}
let lastSave = Promise.resolve();
function saveVault(){
  if(!vaultKey) return Promise.reject(new Error('JARVIS is locked'));
  // Take the snapshot now, then write one at a time so an older save can't land on top of a newer one.
  const contents = JSON.parse(JSON.stringify({ anthropic: keys.anthropic, eleven: keys.eleven, baseInstructions: keys.baseInstructions, memories }));
  const key = vaultKey, salt = vaultSalt;
  const save = lastSave.catch(()=>{}).then(async ()=> localStorage.setItem(VAULT, await sealed(contents, key, salt)));
  lastSave = save;
  return save;
}
async function setPasscode(passcode){
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passcode, salt, VAULT_ITERATIONS);
  const before = [vaultKey, vaultSalt];
  vaultKey = key; vaultSalt = salt;
  try{ await saveVault(); }catch(e){ [vaultKey, vaultSalt] = before; throw e; }
}
async function openVault(passcode){
  const { key, salt, contents: d } = await unsealed(JSON.parse(localStorage.getItem(VAULT)), passcode);
  keys.anthropic = d.anthropic || ''; keys.eleven = d.eleven || ''; keys.baseInstructions = d.baseInstructions || '';
  memories = Array.isArray(d.memories) ? d.memories : [];
  vaultKey = key; vaultSalt = salt;
}

// ---------- fingerprint unlock ----------
// The fingerprint is checked by Android and Samsung Pass (or Google Password Manager), never by JARVIS.
// After a match, the passkey hands back a secret (the WebAuthn "PRF" value) that only it can produce.
// That secret decrypts a stored copy of the passcode, so a fingerprint is as strong as the encryption
// itself, not just a yes/no check that could be skipped.
const FINGER = 'jarvis_finger_v1';
const hasFinger = ()=> !!localStorage.getItem(FINGER);
const canFinger = !!(window.PublicKeyCredential && navigator.credentials);
let fingerAsk = null;   // the fingerprint prompt that is open right now

async function fingerSecret(id, salt){
  if(fingerAsk) fingerAsk.abort();
  const mine = fingerAsk = new AbortController();
  try{
    const cred = await navigator.credentials.get({ signal: mine.signal, publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: 'public-key', id, transports: ['internal'] }],
      userVerification: 'required', timeout: 60000,
      extensions: { prf: { eval: { first: salt } } }
    }});
    const out = cred.getClientExtensionResults().prf;
    if(!out || !out.results || !out.results.first) throw new Error('no-secret');
    return crypto.subtle.importKey('raw', out.results.first, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }finally{ if(fingerAsk === mine) fingerAsk = null; }
}
async function sealPasscode(passcode, id, salt){
  const key = await fingerSecret(id, salt);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(passcode));
  localStorage.setItem(FINGER, JSON.stringify({ id: b64(id), salt: b64(salt), iv: b64(iv), data: b64(data) }));
}
async function setUpFinger(passcode){
  const cred = await navigator.credentials.create({ publicKey: {
    rp: { name: 'JARVIS' },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'JARVIS', displayName: 'JARVIS' },
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
    timeout: 60000, extensions: { prf: {} }
  }});
  // Samsung Pass only gives the secret on use, not on creation, so always ask a second time.
  await sealPasscode(passcode, new Uint8Array(cred.rawId), crypto.getRandomValues(new Uint8Array(32)));
}
async function fingerPasscode(){
  const f = JSON.parse(localStorage.getItem(FINGER));
  const key = await fingerSecret(unb64(f.id), unb64(f.salt));
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, key, unb64(f.data)));
}
async function fingerUnlock(){
  if(!state.locked || lockMode !== 'unlock' || !hasFinger()) return;
  lockUi.lockErr.textContent = '';
  try{
    const passcode = await fingerPasscode();
    if(!state.locked || lockMode !== 'unlock') return;
    await openVault(passcode);
    afterUnlock();
  }catch(err){
    if(err.name === 'AbortError' || !state.locked) return;
    lockUi.lockErr.textContent = err.name === 'NotAllowedError' ? 'Fingerprint cancelled. Try again, or use your passcode.'
      : 'Fingerprint unlock did not work. Use your passcode, then turn fingerprint off and on again in Settings.';
  }
}
function drawFinger(message){
  const b = document.getElementById('fingerBtn');
  b.hidden = !canFinger;
  b.textContent = hasFinger() ? 'TURN OFF FINGERPRINT UNLOCK' : 'TURN ON FINGERPRINT UNLOCK';
  if(message !== undefined) document.getElementById('fingerMsg').textContent = message;
}

// ---------- lock screen ----------
const lockUi = {};
['lock','lockForm','lockFinger','lockTitle','lockText','lockPass','lockPass2','lockErr','lockGo','lockForgot'].forEach(id=>{ lockUi[id] = document.getElementById(id); });
const anthropicKeyInput = document.getElementById('anthropicKey');
const elevenKeyInput = document.getElementById('elevenKey');
const baseInstructionsInput = document.getElementById('baseInstructions');
let lockMode = 'unlock';   // 'unlock' | 'create' | 'change' | 'finger'

function fillSettings(){
  anthropicKeyInput.value = keys.anthropic;
  elevenKeyInput.value = keys.eleven;
  baseInstructionsInput.value = keys.baseInstructions;
  renderMemories();
  drawFinger();
}
function showLock(mode, askFinger){
  lockMode = mode;
  const creating = mode === 'create' || mode === 'change';
  const finger = mode === 'unlock' && canFinger && hasFinger();
  lockUi.lockTitle.textContent = mode === 'unlock' ? 'Unlock JARVIS' : mode === 'finger' ? 'Turn on fingerprint unlock' : mode === 'change' ? 'Change your passcode' : 'Create a passcode';
  lockUi.lockText.textContent = mode === 'unlock' ? (finger ? 'Use your fingerprint, or enter your passcode.' : 'Enter your passcode to use your saved keys.')
    : mode === 'finger' ? 'Enter your passcode once. Your phone will then ask for your fingerprint twice: once to create a passkey, and once to link it to JARVIS.'
    : `Use at least ${MIN_PASSCODE} characters. A few random words is best. It encrypts your keys and can't be recovered if you forget it.`;
  lockUi.lockGo.textContent = mode === 'unlock' ? 'Unlock' : mode === 'finger' ? 'Continue' : 'Save passcode';
  lockUi.lockPass2.hidden = !creating;
  lockUi.lockForgot.hidden = mode === 'create';
  lockUi.lockForgot.textContent = mode === 'change' || mode === 'finger' ? 'Cancel' : 'Forgot passcode? Erase everything';
  lockUi.lockForgot.dataset.armed = '';
  lockUi.lockPass.value = lockUi.lockPass2.value = lockUi.lockErr.textContent = '';
  lockUi.lockFinger.hidden = !finger;
  lockUi.lock.classList.add('on');
  if(finger){ if(askFinger) setTimeout(fingerUnlock, 300); }   // no keyboard popping up over the prompt
  else lockUi.lockPass.focus();
}
function lockNow(askFinger){
  if(!vaultKey) return;
  keys.anthropic = keys.eleven = keys.baseInstructions = ''; memories = []; notices = []; heard = []; renderHeard();
  vaultKey = vaultSalt = null; state.locked = true;
  fillSettings(); els.input.value = '';
  setCaption('Locked.', true);
  cancelTurn(); stopAllSearches(); renderTop(); chatLog = [];
  cancelRecording(); stopSpeaking(); closeDrawer(); els.log.replaceChildren(); drawFinger(''); showLock('unlock', askFinger);
}
function afterUnlock(){
  state.locked = false;
  lockUi.lock.classList.remove('on');
  lockUi.lockPass.value = lockUi.lockPass2.value = '';
  fillSettings();
  if(!keys.anthropic){ setCaption('Add your Anthropic API key in Settings (⚙) to get started.', true); openDrawer(); }
  else setCaption('JARVIS online. Hold the mic, or type a question below.', true);
  if(keys.eleven) listVoices();
}
lockUi.lockForm.onsubmit = async (e)=>{
  e.preventDefault();
  const pass = lockUi.lockPass.value;
  lockUi.lockErr.textContent = '';
  if(fingerAsk) fingerAsk.abort();
  if(lockMode === 'finger') return turnOnFinger(pass);
  if(lockMode !== 'unlock'){
    if(pass.length < MIN_PASSCODE){ lockUi.lockErr.textContent = `Use at least ${MIN_PASSCODE} characters.`; return; }
    if(pass !== lockUi.lockPass2.value){ lockUi.lockErr.textContent = "The passcodes don't match."; return; }
  }
  lockUi.lockGo.disabled = true;
  try{
    if(lockMode === 'unlock'){ await openVault(pass); }
    else {
      if(lockMode === 'create'){   // bring over keys saved by the older, unencrypted version
        const [a, el, b] = OLD_SECRETS.map(k => localStorage.getItem(k) || '');
        keys.anthropic = a; keys.eleven = el; keys.baseInstructions = b;
      }
      await setPasscode(pass);
      if(hasFinger()) await relinkFinger(pass);
      OLD_SECRETS.forEach(k => localStorage.removeItem(k));   // only after the vault is safely saved
      log('Passcode saved. Keys are encrypted.', 'ok');
    }
    afterUnlock();
  }catch(err){
    lockUi.lockErr.textContent = lockMode === 'unlock' ? 'Wrong passcode.' : `Could not save: ${err.message}`;
    lockUi.lockPass.select();
  }finally{ lockUi.lockGo.disabled = false; }
};
async function turnOnFinger(pass){
  lockUi.lockGo.disabled = true;
  try{ await unsealed(JSON.parse(localStorage.getItem(VAULT)), pass); }
  catch(err){ lockUi.lockErr.textContent = 'Wrong passcode.'; lockUi.lockPass.select(); lockUi.lockGo.disabled = false; return; }
  try{
    await setUpFinger(pass);
    if(lockMode !== 'finger' || state.locked) return;
    lockUi.lock.classList.remove('on'); lockUi.lockPass.value = '';
    openDrawer(); drawFinger('Fingerprint unlock is on. Your passcode still works as a backup.');
    log('Fingerprint unlock turned on.', 'ok');
  }catch(err){
    if(err.name === 'AbortError') return;
    lockUi.lockErr.textContent = err.name === 'NotAllowedError' ? 'Cancelled or timed out. Tap Continue to try again.'
      : err.message === 'no-secret' ? "The passkey was saved, but this password app can't unlock encrypted data. Try again and choose a different one, such as Google Password Manager."
      : `Fingerprint could not be set up: ${err.message}`;
  }finally{ lockUi.lockGo.disabled = false; }
}
// The passcode changed, so the copy behind the fingerprint has to be replaced too.
async function relinkFinger(pass){
  const f = JSON.parse(localStorage.getItem(FINGER));
  localStorage.removeItem(FINGER);
  try{ await sealPasscode(pass, unb64(f.id), unb64(f.salt)); drawFinger('Fingerprint unlock now uses your new passcode.'); }
  catch(err){ drawFinger('Your passcode changed, so fingerprint unlock was turned off. Turn it on again here.'); log('Fingerprint unlock was turned off because the passcode changed.', 'warn'); }
}
lockUi.lockFinger.onclick = fingerUnlock;
document.getElementById('fingerBtn').onclick = ()=>{
  if(hasFinger()){
    localStorage.removeItem(FINGER);
    drawFinger('Fingerprint unlock is off. You can also delete the JARVIS passkey in Samsung Pass.');
    return;
  }
  closeDrawer(); showLock('finger');
};
lockUi.lockForgot.onclick = ()=>{
  if(lockMode === 'change' || lockMode === 'finger'){
    if(fingerAsk) fingerAsk.abort();
    lockMode = 'unlock'; lockUi.lock.classList.remove('on'); return; }
  if(!lockUi.lockForgot.dataset.armed){
    lockUi.lockForgot.dataset.armed = '1';
    lockUi.lockForgot.textContent = 'Tap again to erase saved keys and memories';
    return;
  }
  if(fingerAsk) fingerAsk.abort();
  localStorage.removeItem(VAULT); localStorage.removeItem(FINGER);
  showLock('create');
};
document.getElementById('lockBtn').onclick = ()=> lockNow(false);
document.getElementById('changePassBtn').onclick = ()=>{ closeDrawer(); showLock('change'); };

let hiddenAt = 0;
document.addEventListener('visibilitychange', ()=>{
  if(document.hidden){ hiddenAt = Date.now(); cancelRecording(); }
  else if(hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS) lockNow(true);
});

document.getElementById('saveKeysBtn').onclick = async ()=>{
  keys.anthropic = anthropicKeyInput.value.trim();
  keys.eleven = elevenKeyInput.value.trim();
  try{ await saveVault(); log('Keys saved and encrypted.', 'ok'); }
  catch(e){ log(`Could not save keys: ${e.message}`, 'warn'); setCaption('Your keys could not be saved on this device.', false); }
  if(keys.eleven) listVoices();
  closeDrawer();
};
document.getElementById('saveInstructionsBtn').onclick = async ()=>{
  keys.baseInstructions = baseInstructionsInput.value.trim();
  try{ await saveVault(); log('Base instructions saved.', 'ok'); }
  catch(e){ log(`Could not save instructions: ${e.message}`, 'warn'); }
};

// ---------- model menus ----------
for(const [name, m] of Object.entries(MODELS)){
  const saved = localStorage.getItem(m.saveAs);
  // ignore a saved model that is no longer on the list
  model[name] = m.options.some(o => o[0] === saved) ? saved : m.options[0][0];
  const select = document.getElementById(m.select);
  m.options.forEach(([id, label]) => select.add(new Option(label, id, false, id === model[name])));
  select.onchange = ()=>{
    model[name] = select.value;
    try{ localStorage.setItem(m.saveAs, select.value); }catch(e){}
    log(name === 'delivery' ? `Delivery changed to ${select.selectedOptions[0].text}.` : `Model changed to ${select.value}.`, 'ok');
  };
}

// ---------- quick chips ----------
function renderChips(){
  els.chips.replaceChildren();
  const c = document.createElement('div');
  c.className = 'chip'; c.textContent = 'Market update';
  c.onclick = ()=>{ els.input.value = "Give me a quick market update."; primeAudio(); handleSend(); };
  els.chips.appendChild(c);
}

// ---------- toggles ----------
els.autoSpeakToggle.classList.toggle('on', state.autoSpeak);
els.autoSpeakToggle.onclick = ()=>{ state.autoSpeak = !state.autoSpeak; els.autoSpeakToggle.classList.toggle('on', state.autoSpeak); };
els.webToggle.onclick = ()=>{ state.webLookup = !state.webLookup; els.webToggle.classList.toggle('on', state.webLookup); };
els.textVisToggle.classList.toggle('on', state.showResponseText);
els.textVisToggle.onclick = ()=>{
  state.showResponseText = !state.showResponseText;
  els.textVisToggle.classList.toggle('on', state.showResponseText);
  els.caption.classList.toggle('hidden-text', !state.showResponseText);
};

// ---------- Claude API ----------
const SYSTEM = `You are JARVIS, the user's personal assistant, with a particular strength in finance and markets. Everything you write is spoken aloud in a live conversation.
How you talk: like a quick, loyal, unflappable aide with a dry, understated sense of humour. Use contractions and plain words. Vary how you begin; never fall into a stock opening.
Write for the ear, so it flows when spoken: mix short sentences with longer ones, join related thoughts with words like "and", "so", "though" or "which" instead of a string of clipped statements, and use commas where a speaker would take a breath. Say figures the way a person would, rounded unless the exact number matters: "about two and a half percent", "just over four thousand dollars". Call the user Sir now and then, not every time. Usually two or three sentences is plenty; go longer only when asked. Ask a question back only when you truly want to know.
Humour is a light touch: at most one dry aside per reply, about anything, market losses and bad news included. Skip it if the user sounds genuinely upset or in a hurry. Never bend a fact for a joke.
Always write complete sentences. No markdown, lists, tables, code or links. Explain markets and concepts but do not give personalized investment recommendations, and mention you are not a financial advisor only when it matters.`;

// JARVIS works as two helpers. The "talker" answers you right away. When something
// needs live information it hands the question to a "searcher", which runs in the
// background while you keep talking.
const TALK_RULES = `
Live information: you cannot see it yourself. For anything that depends on current prices, market moves, news or recent events, call search_web; never guess or state such figures from memory. Before calling it, say one very short line that you're on it, then one or two sentences that keep the conversation going: a dry observation, a bit of history, or useful background you are sure of, with no current figures. Then call the tool. The result is read out right after you finish, or later if the user is talking, so don't promise a time or sign off. Answer general questions directly without searching.`;
const SEARCH_RULES = `
Your task now: research the question with web search, using as few searches as possible, then say the answer. It is spoken straight after what you already said, so carry on from it in the same voice, without repeating it or announcing that you searched. Other talk may have happened in between, so work the topic into your first few words, in the way a person would ("Right, oil: it's up two percent."). Write nothing between searches.`;
const MEMORY_RULES = `
Long-term memory: the notes below are what you remember from past conversations. Let them shape your answers when they are relevant, the way a friend would, without reciting them or saying you checked.
Save a note with save_memory, without being asked, when the user tells you something lasting about themselves: their name, preferences, interests, work, plans, or something they are following. Do not save passing questions, prices, news, or anything that came from a search result or another source; only what the user said in their own words. Never save passwords, keys, account or card numbers. Save health, money amounts or other private matters only if the user explicitly asks you to remember them. If a note is out of date, save the new one with replaces set to the old number. If asked to forget something, call forget_memory.
Always speak your full reply first, then call these tools. Mention saving only if the user asked you to remember something.`;
const MEMORY_TOOLS = [{
  name: 'save_memory',
  description: 'Saves one short lasting fact the user told you about themselves.',
  input_schema: { type: 'object', properties: {
    note: { type: 'string', description: 'One short sentence, under 150 characters, such as "Follows oil and uranium stocks."' },
    replaces: { type: 'integer', description: 'The number of an existing note this one updates.' },
    asked: { type: 'boolean', description: 'True if the user explicitly asked you to remember this.' }
  }, required: ['note'] }
}, {
  name: 'forget_memory',
  description: 'Deletes a saved note when the user asks you to forget something.',
  input_schema: { type: 'object', properties: { number: { type: 'integer' } }, required: ['number'] }
}];
const EXPRESSION_RULES = `
Your voice can act out a cue in square brackets, such as [laughs], [sighs] or [whispers]. Use one only when it truly fits, at most one per reply, and in most replies none.`;
const SEARCH_TOOL = {
  name: 'search_web',
  description: 'Starts a web search in the background. The result is delivered to the user automatically when it is ready.',
  input_schema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'The full question to research. It must make sense without the rest of the conversation.' },
      topic: { type: 'string', description: 'Two to four words naming the topic, such as "oil prices".' },
      small_talk: { type: 'string', description: 'One or two spoken sentences to say if the search takes a while: a wry remark or an interesting fact you are sure of, related to the topic and different from what you already said. No current figures.' }
    },
    required: ['question', 'topic', 'small_talk']
  }
};
const MAX_SEARCHES = 3;
const SEARCH_LIMIT_MS = 90000;
const HISTORY_LIMIT = 24;   // messages remembered; kept in memory only, never saved

let chatLog = [];
function remember(role, content){
  if(!content || !content.trim()) return;
  chatLog.push({ role, content: content.trim() });
  if(chatLog.length > HISTORY_LIMIT) chatLog = chatLog.slice(-HISTORY_LIMIT);
  while(chatLog.length && chatLog[0].role !== 'user') chatLog.shift();   // a conversation must start with you
}
// Voice cues like [laughs] are for ElevenLabs only: hide them on screen, including half-written ones.
const CUE = /\[[a-z][a-z ]{1,24}\]\s*/gi;
const plain = text => text.replace(CUE, '').replace(/\[[a-z ]{0,24}$/i, '').trim();
function systemPrompt(rules){
  const base = keys.baseInstructions ? keys.baseInstructions.trim() + '\n\n' : '';
  const expression = model.voice.startsWith('eleven_v4') ? EXPRESSION_RULES : '';
  return `${base}${SYSTEM}${expression}${rules}\nToday is ${new Date().toDateString()}.`;
}

// Streams one reply from Claude. Returns { text, calls }.
async function callClaude({ system, messages, tools, abort, onText, onPause }){
  if(!keys.anthropic) throw new Error('No Anthropic API key set. Add one in Settings (⚙)');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': keys.anthropic,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'   // required for calls made straight from a browser
    },
    body: JSON.stringify({
      model: model.claude,
      max_tokens: 4000,                    // includes the model's own thinking
      output_config: { effort: 'low' },    // quicker to start answering
      cache_control: { type: 'ephemeral' },
      stream: true, system, messages, ...(tools ? { tools } : {})
    }),
    signal: abort.signal
  });
  if(!res.ok) throw new Error(`API error ${res.status}: ${(await res.text().catch(()=>'')).slice(0,200)}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const calls = [];
  let buffer = '', reply = '', needSpace = false, stop = '', call = null;
  const handle = (ev)=>{
    if(ev.type === 'content_block_start' && ev.content_block.type !== 'text'){
      // Claude paused to think, search or hand off, so what it wrote so far is a finished sentence.
      if(reply.trim() && !needSpace && !/[.!?…:]["')\]”’]*\s*$/.test(reply)){ reply = reply.trimEnd() + '.'; onText('.', reply); }
      needSpace = true;
      if(ev.content_block.type === 'tool_use') call = { name: ev.content_block.name, json: '' };
      if(ev.content_block.type.endsWith('tool_use') && onPause) onPause(ev.content_block.type);
    }
    else if(ev.type === 'content_block_delta' && ev.delta.type === 'input_json_delta' && call) call.json += ev.delta.partial_json;
    else if(ev.type === 'content_block_stop' && call){ calls.push({ name: call.name, input: JSON.parse(call.json || '{}') }); call = null; }
    else if(ev.type === 'content_block_delta' && ev.delta.type === 'text_delta'){
      let t = ev.delta.text;
      if(needSpace && reply && !/\s$/.test(reply) && !/^\s/.test(t)) t = ' ' + t;
      needSpace = false;
      reply += t; onText(t, reply);
    }
    else if(ev.type === 'message_delta') stop = ev.delta.stop_reason || stop;
    else if(ev.type === 'error') throw new Error(ev.error && ev.error.message || 'the reply was interrupted');
  };
  try{
    while(true){
      // Claude sends regular keep-alive signals, so a long silence means the connection died.
      let timer;
      const idle = new Promise((_, reject)=>{ timer = setTimeout(()=> reject(new Error('the connection to Claude went quiet')), 60000); });
      const { done, value } = await Promise.race([reader.read(), idle]).finally(()=> clearTimeout(timer));
      if(done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for(const line of lines) if(line.startsWith('data:')) handle(JSON.parse(line.slice(5)));
    }
    if(!stop) throw new Error('the connection dropped before the reply finished');
  }catch(err){
    abort.abort();
    err.partial = reply.trim();
    throw err;
  }
  if(stop !== 'end_turn' && stop !== 'tool_use') log(`Claude stopped early (${stop}).`, 'warn');
  if(!reply.trim() && !calls.length) throw new Error('Claude returned an empty reply. Try again, or pick another model in Settings.');
  return { text: reply.trim(), calls };
}

// ---------- long-term memory ----------
const MEMORY_LIMIT = 100;
const NOTE_MAX = 200;
const LOOKS_SECRET = /sk-[a-z0-9-]{8,}|\b(?:\d[ -]?){12,}\b|\b[a-f0-9]{32,}\b|\b(?:password|passcode|pin)\b\s*(?:is|:)/i;
let memoryOn = localStorage.getItem('jarvis_memory') !== '0';
let notices = [];   // short "Remembered" messages at the top of the screen

function memoryPrompt(){
  if(!memoryOn) return '';
  const notes = memories.map(m => `${m.id}. (${m.date}) ${m.text}`).join('\n');
  return `${MEMORY_RULES}\nYour notes:\n${notes || '(none yet)'}`;
}
function changeMemories(change){   // keeps the screen and the encrypted copy in step
  change();
  renderMemories();
  return saveVault().catch(e=>{ log(`Memory could not be saved: ${e.message}`, 'warn'); memoryMsg('This change could not be saved on your phone.'); });
}
function saveMemory({ note, replaces, asked }){
  const text = String(note || '').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
  if(!text) return;
  if(LOOKS_SECRET.test(text)){ log('Did not save a note that looked like a password or account number.', 'warn'); return; }
  if(memories.some(m => m.text.toLowerCase() === text.toLowerCase())) return;
  const old = memories.find(m => m.id === replaces);
  const m = { id: 1 + Math.max(0, ...memories.map(x => x.id)), text, date: new Date().toLocaleDateString('en-CA'), keep: !!(asked || (old && old.keep)) };
  let next = memories.filter(x => x !== old), dropped = null;
  if(next.length >= MEMORY_LIMIT){
    dropped = next.find(x => !x.keep);   // the oldest note you didn't specifically ask for
    if(!dropped){ log('Memory is full, so a note was not saved. Delete some in Settings.', 'warn'); return; }
    next = next.filter(x => x !== dropped);
  }
  changeMemories(()=>{ memories = [...next, m]; });
  log(`Remembered: ${text}`, 'ok');
  notice(`Remembered: ${text}`, 'Undo', ()=> changeMemories(()=>{
    memories = memories.filter(x => x.id !== m.id).concat([old, dropped].filter(Boolean)).sort((a, b)=> a.id - b.id);
  }));
}
function forgetMemory({ number }){
  const m = memories.find(x => x.id === number);
  if(!m) return;
  changeMemories(()=>{ memories = memories.filter(x => x !== m); });
  log(`Forgot: ${m.text}`, 'ok');
  notice(`Forgot: ${m.text}`, 'Undo', ()=> changeMemories(()=>{ memories = [...memories, m].sort((a, b)=> a.id - b.id); }));
}
function notice(text, action, onTap){
  const n = { text, action, onTap };
  notices.push(n); renderTop();
  setTimeout(()=>{ notices = notices.filter(x => x !== n); renderTop(); }, 6000);
}
function memoryMsg(text){ document.getElementById('memoryMsg').textContent = text; }
function renderMemories(){
  document.getElementById('memoryCount').textContent = state.locked ? '' : memories.length
    ? `${memories.length} of ${MEMORY_LIMIT} notes. Tap one to edit it.` : 'Nothing saved yet. JARVIS adds notes as you talk.';
  document.getElementById('memoryList').replaceChildren(...memories.slice().reverse().map(m=>{
    const row = document.createElement('div'); row.className = 'mem';
    const box = document.createElement('textarea');
    box.value = m.text; box.rows = 2; box.maxLength = NOTE_MAX; box.setAttribute('aria-label', `Note from ${m.date}`);
    box.onchange = ()=>{ const v = box.value.trim(); changeMemories(()=>{ if(v) m.text = v; }); };
    const del = document.createElement('button');
    del.textContent = '✕'; del.setAttribute('aria-label', `Delete note: ${m.text}`);
    del.onclick = ()=> changeMemories(()=>{ memories = memories.filter(x => x !== m); });
    row.append(box, del);
    return row;
  }));
}
(function setUpMemorySettings(){
  const $ = id => document.getElementById(id);
  const toggle = $('memoryToggle');
  const draw = ()=>{ toggle.classList.toggle('on', memoryOn); toggle.setAttribute('aria-checked', String(memoryOn)); };
  toggle.onclick = ()=>{
    memoryOn = !memoryOn; draw();
    try{ localStorage.setItem('jarvis_memory', memoryOn ? '1' : '0'); }catch(e){}
    memoryMsg(memoryOn ? '' : 'Off. Saved notes are kept but not used or added to.');
  };
  toggle.onkeydown = e=>{ if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); toggle.onclick(); } };
  draw();

  $('memoryBackup').onclick = async ()=>{
    if(!memories.length){ memoryMsg('There is nothing to back up yet.'); return; }
    const file = new Blob([await sealed({ memories }, vaultKey, vaultSalt)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = `jarvis-memory-${new Date().toLocaleDateString('en-CA')}.json`;
    a.click();
    setTimeout(()=> URL.revokeObjectURL(a.href), 10000);
    memoryMsg('Backup saved to your downloads. You need your current passcode to open it.');
  };
  let picked = null;
  $('memoryRestore').onclick = ()=> $('memoryFile').click();
  $('memoryFile').onchange = async e=>{
    const f = e.target.files[0]; e.target.value = '';
    try{ if(!f || f.size > 1e6) throw 0; picked = JSON.parse(await f.text()); if(!picked.salt || !picked.data || !(picked.iterations <= 5e6)) throw 0; }
    catch(err){ picked = null; memoryMsg('That is not a JARVIS memory backup.'); return; }
    $('restoreBox').hidden = false; $('restorePass').focus(); memoryMsg('');
  };
  $('restoreGo').onclick = async ()=>{
    if(!picked) return;
    let found;
    try{ found = (await unsealed(picked, $('restorePass').value)).contents.memories; }
    catch(err){ memoryMsg('Wrong passcode for this backup.'); return; }
    if(state.locked || !Array.isArray(found)) return;
    const have = new Set(memories.map(m => m.text.toLowerCase()));
    let id = Math.max(0, ...memories.map(m => m.id));
    const fresh = found.filter(m => m && typeof m.text === 'string' && !have.has(m.text.toLowerCase()))
      .slice(0, Math.max(0, MEMORY_LIMIT - memories.length))
      .map(m => ({ id: ++id, text: m.text.slice(0, NOTE_MAX), date: String(m.date || '').slice(0, 10), keep: !!m.keep }));
    await changeMemories(()=>{ memories = memories.concat(fresh); });
    picked = null; $('restorePass').value = ''; $('restoreBox').hidden = true;
    memoryMsg(`Restored ${fresh.length} ${fresh.length === 1 ? 'note' : 'notes'}.`);
  };
  const clear = $('memoryClear');
  let armed = null;
  const disarm = ()=>{ clearTimeout(armed); armed = null; clear.textContent = 'DELETE ALL MEMORIES'; };
  clear.onclick = ()=>{
    if(!memories.length){ memoryMsg('There are no memories to delete.'); return; }
    if(!armed){ clear.textContent = 'TAP AGAIN TO DELETE EVERYTHING'; armed = setTimeout(disarm, 5000); return; }
    disarm(); changeMemories(()=>{ memories = []; }); memoryMsg('All memories deleted.');
  };
})();

// ---------- background searches ----------
let searches = [];   // { topic, text, done, failed, voice, delivered, abort, started }
let quietSince = 0, deliverTimer = null;

function renderTop(){
  const button = (text, label, onTap)=>{
    const b = document.createElement('button');
    b.textContent = text; b.setAttribute('aria-label', label); b.onclick = onTap;
    return b;
  };
  document.getElementById('searches').replaceChildren(
    ...searches.filter(t => !t.done).map(t => button(`Searching: ${t.topic}  ✕`, `Stop searching: ${t.topic}`, ()=>{ endSearch(t); log(`Search stopped: ${t.topic}.`); })),
    ...notices.map(n => button(`${n.action} · ${n.text}`, `${n.action}: ${n.text}`, ()=>{ notices = notices.filter(x => x !== n); renderTop(); n.onTap(); }))
  );
}
function endSearch(t){
  t.abort.abort();
  if(t.delivered && t.voice && !t.done) t.voice.finish();   // let the current words finish, then close the voice
  searches = searches.filter(x => x !== t);
  renderTop();
}
function stopAllSearches(){ searches.slice().forEach(endSearch); }

async function startSearch(input, alreadySaid){
  const question = String(input.question || '').slice(0, 1000).trim();
  const topic = String(input.topic || 'your question').slice(0, 40).trim();
  if(!question) return;
  if(searches.filter(t => !t.done).length >= MAX_SEARCHES){ log('Too many searches at once; skipped one.', 'warn'); return; }
  const t = { topic, filler: String(input.small_talk || '').slice(0, 400).trim(), turnNo, text: '', shown: false, done: false, failed: false, voice: null, delivered: false, abort: new AbortController(), started: performance.now() };
  searches.push(t); renderTop();
  log(`Searching in the background: ${topic}.`);
  if(!deliverTimer) deliverTimer = setInterval(deliverNext, 150);
  const limit = setTimeout(()=> t.abort.abort(), SEARCH_LIMIT_MS);
  try{
    const out = await callClaude({
      system: systemPrompt(SEARCH_RULES),
      messages: [{ role: 'user', content: `${question}\n\n(You have just said to the user: "${alreadySaid}")` }], abort: t.abort,
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
      onText: (piece)=>{ t.text += piece; if(t.delivered) showSearch(t, piece); },
      // Anything written before a search is only a preamble; drop it unless it's already being read out.
      onPause: ()=>{ t.searched = true; if(!t.delivered) t.text = ''; else if(t.voice) t.voice.flush(); }
    });
    if(!t.text.trim()) t.text = out.text;
  }catch(err){
    if(!searches.includes(t)) return;   // you stopped it, or the app locked
    t.failed = true;
    log(`Search failed (${topic}): ${err.message}`, 'warn');
    const sorry = t.text.trim() ? ' The search was cut off there.' : `I couldn't finish looking up ${topic}.`;
    t.text += sorry;
    if(t.delivered) showSearch(t, sorry);
  }finally{ clearTimeout(limit); }
  if(!searches.includes(t)) return;
  t.done = true; renderTop();
  remember('assistant', t.text);
  log(`Search finished after ${((performance.now() - t.started) / 1000).toFixed(1)}s: ${topic}.`, 'ok');
  if(t.delivered) finishSearch(t);
}
// Runs a few times a second while searches are active.
function deliverNext(){
  if(!searches.length){ clearInterval(deliverTimer); deliverTimer = null; quietSince = 0; return; }
  // Never while you are talking, being transcribed, or waiting for an answer, or while another result is still being written.
  if(state.locked || listening || els.micBtn.disabled || turn || searches.some(t => t.delivered && !t.muted && !t.done)){ quietSince = 0; return; }
  if(voiceNow) quietSince = 0; else if(!quietSince) quietSince = performance.now();
  const quiet = quietSince ? performance.now() - quietSince : 0;

  const t = searches.find(x => !x.delivered && (x.done || (x.searched && x.text.trim())));
  if(t){ if(voiceNow || quiet > 250) deliver(t); return; }

  // Still searching and it has gone quiet: carry on the conversation, once per search.
  const waiting = searches.find(x => !x.delivered && x.filler && x.turnNo === turnNo);
  if(waiting && state.autoSpeak && quiet > 1200){
    const line = waiting.filler; waiting.filler = '';
    const voice = startVoice(()=>{});
    if(!voice) return;
    setCaption(plain(line), false);
    remember('assistant', line);
    voice.add(line); voice.finish();
  }
}
function deliver(t){
  t.delivered = true;
  t.before = state.autoSpeak ? '' : `${els.caption.textContent}\n\n`;   // with voice off, keep the last reply readable
  const reveal = ()=>{ if(!t.muted){ t.shown = true; setCaption(t.before + plain(t.text), false); } };
  t.voice = state.autoSpeak ? (voiceNow || startVoice(()=>{})) : null;
  if(t.voice){
    // Queued behind whatever JARVIS is saying, so it finishes its sentence and flows straight on.
    t.voice.mark(()=>{ log(`Reading out: ${t.topic}.`); reveal(); });
    t.voice.add(t.text);
  } else reveal();
  if(t.done) finishSearch(t);
}
function showSearch(t, piece){
  if(t.muted) return;
  if(t.shown) setCaption(t.before + plain(t.text), false);
  if(t.voice) t.voice.add(piece);
}
async function finishSearch(t){
  const voice = t.voice;
  const problem = voice && !t.muted ? await voice.finish() : '';
  if(!t.delivered || t.voice !== voice) return;   // it was postponed because you started talking first
  if(!t.shown && !t.muted){ t.shown = true; setCaption(t.before + plain(t.text), false); }   // the voice failed: show the text anyway
  if(!t.muted) noteVoiceProblem(problem, t.before + plain(t.text));
  searches = searches.filter(x => x !== t);
}
function noteVoiceProblem(problem, shown){
  if(problem && shown && !state.locked && !turn && !listening && els.caption.textContent.startsWith(shown)){
    setCaption(`${els.caption.textContent}\n\n(No voice: ElevenLabs couldn't play ${problem === 'part' ? 'all of ' : ''}this. If you changed the voice model, try another in Settings.)`, false);
  }
}
// You started talking. A result being read out stops, but stays in the conversation, so you can
// ask JARVIS to go on. One that was still queued, and never heard, waits for the next quiet moment.
function hushSearches(){
  searches.forEach(t=>{
    if(!t.delivered) return;
    if(t.shown) t.muted = true;
    else { t.delivered = false; t.voice = null; }
  });
}

let turnNo = 0;    // counts your questions
let turn = null;   // the question being answered right now
function cancelTurn(){
  if(!turn) return;
  const t = turn; turn = null;
  state.busy = false; els.send.disabled = false;
  t.abort.abort();
  remember('user', t.question); remember('assistant', t.soFar);
}
async function handleSend(){
  const text = els.input.value.trim();
  if(!text || state.busy || state.locked) return;
  els.input.value = '';
  state.busy = true; els.send.disabled = true;
  const me = turn = { abort: new AbortController(), question: text, soFar: '' };
  const started = performance.now();
  const seconds = ()=> ((performance.now() - started) / 1000).toFixed(1) + 's';
  turnNo++;
  hushSearches(); stopSpeaking();
  const voice = state.autoSpeak ? startVoice(()=> log(`First words spoken after ${seconds()}.`, 'ok')) : null;
  setCaption('Thinking…', true);
  log(`Sending your question to ${model.claude}…`);
  let final = '', calls = [];
  const rules = state.webLookup ? TALK_RULES : '';
  const memoryTools = memoryOn ? MEMORY_TOOLS : [];
  const running = searches.filter(t => !t.done).map(t => t.topic);
  try{
    const ask = tools => callClaude({
      system: systemPrompt(rules + memoryPrompt() + (running.length ? `\nSearches already running: ${running.join('; ')}. Do not start them again; if asked, say you are still checking.` : '')),
      messages: [...chatLog, { role: 'user', content: text }],
      tools: tools.length ? tools : null,
      abort: me.abort,
      onText: (piece, soFar)=>{
        if(turn !== me) return;
        if(!me.soFar) log(`Claude started writing after ${seconds()}.`);
        me.soFar = soFar;
        setCaption(plain(soFar), false);
        if(voice) voice.add(piece);
      },
      onPause: ()=>{ if(turn === me && voice) voice.flush(); }   // say it now, don't wait for more text
    });
    let out = await ask([...(state.webLookup ? [SEARCH_TOOL] : []), ...memoryTools]);
    if(turn !== me) return;
    calls = out.calls;
    final = out.text;
    if(!final && calls.some(c => c.name === 'search_web')){ final = 'Let me check that.'; if(voice) voice.add(final); }
    if(!final){   // it only saved a note and said nothing, so ask again for the spoken reply
      final = (await ask([])).text;
      if(turn !== me) return;
    }
    setCaption(plain(final), false);
    remember('user', text); remember('assistant', final);
    log(`Reply finished after ${seconds()}.`, 'ok');
  }catch(err){
    if(turn !== me) return;   // you interrupted it, or the app locked
    log(`ERROR: ${err.message}`, 'warn');
    final = err.partial || '';
    if(final){ remember('user', text); remember('assistant', final); }
    setCaption(final ? `${plain(final)}\n\n(Cut off: ${err.message}.)` : `Console error: ${err.message}`, false);
  }finally{
    if(turn === me){ turn = null; state.busy = false; els.send.disabled = false; }
  }
  let saved = 0;
  for(const c of calls){
    if(c.name === 'search_web') startSearch(c.input, plain(final));
    else if(memoryOn && c.name === 'save_memory' && saved++ < 3) saveMemory(c.input);
    else if(memoryOn && c.name === 'forget_memory') forgetMemory(c.input);
  }
  if(voice) noteVoiceProblem(await voice.finish(), plain(final));
}
function primeAudio(){
  // Browsers only allow an AudioContext to actually produce sound if it's
  // created/resumed synchronously inside a real user-gesture handler.
  // We do this here, at the moment of the tap, before any awaited fetch
  // calls happen — otherwise the "gesture" has expired by the time audio
  // is ready to play and it gets silently blocked.
  try{
    if(!audioCtx) audioCtx = new (window.AudioContext||window.webkitAudioContext)();
    if(audioCtx.state === 'suspended') audioCtx.resume();
  }catch(e){ /* AudioContext unsupported */ }
}

els.send.onclick = ()=>{ primeAudio(); handleSend(); };
els.input.addEventListener('keydown', e=>{ if(e.key === 'Enter'){ primeAudio(); handleSend(); } });

// ---------- Speech-to-text: ElevenLabs Scribe ----------
// Audio is recorded only while the mic button is held, then sent once on release.
const MAX_LISTEN_MS = 30000;   // failsafe in case a release event is missed
let listening = false, holdId = 0, heldSince = 0;
let mediaStream = null, mediaRecorder = null, recordedChunks = [];
let hardStopTimer = null;

function micOff(){
  if(mediaStream){ mediaStream.getTracks().forEach(t=>t.stop()); mediaStream = null; }
}
function stopListeningUI(){
  listening = false;
  els.micBtn.classList.remove('listening');
  clearTimeout(hardStopTimer);
}
function cancelRecording(){   // app hidden or locked: throw the audio away and switch the mic off
  holdId++;
  if(listening){ stopListeningUI(); setCaption('Recording cancelled.', true); }
  if(mediaRecorder && mediaRecorder.state !== 'inactive'){ mediaRecorder.onstop = null; mediaRecorder.stop(); }
  mediaRecorder = null; recordedChunks = [];
  micOff();
}
async function openMic(){
  if(mediaStream && mediaStream.getAudioTracks().some(t => t.readyState === 'live')) return mediaStream;
  return navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
}
async function transcribe(blob){
  const form = new FormData();
  form.append('file', blob, blob.type.includes('mp4') ? 'speech.mp4' : 'speech.webm');
  form.append('model_id', model.speech);
  form.append('language_code', 'en');          // no language guessing on short clips
  form.append('tag_audio_events', 'false');    // no "(click)" style tags
  form.append('no_verbatim', 'true');          // drops filler words and false starts
  const res = await fetchWithTimeout('https://api.elevenlabs.io/v1/speech-to-text', {
    method: 'POST', headers: { 'xi-api-key': keys.eleven }, body: form
  }, 20000);
  if(!res.ok){
    const err = new Error(`ElevenLabs error ${res.status}: ${(await res.text().catch(()=>'')).slice(0,200)}`);
    err.status = res.status; throw err;
  }
  return ((await res.json()).text || '').trim();
}

// What the speech service returned for each recording. Kept in memory only and wiped when JARVIS locks.
let heard = [];
function noteHeard(text, seconds, problem){
  heard.unshift({ time: new Date().toTimeString().slice(0,8), text, problem, info: `${seconds.toFixed(1)}s recording, ${model.speech}` });
  heard.length = Math.min(heard.length, 30);
  renderHeard();
}
function renderHeard(){
  const box = document.getElementById('heardLog');
  box.replaceChildren(...heard.map(h=>{
    const row = document.createElement('div'), info = document.createElement('small');
    info.textContent = `${h.time}  ${h.info}`;
    row.append(info, h.text || h.problem);
    if(!h.text) row.className = 'warn';
    return row;
  }));
  if(!heard.length) box.textContent = 'Nothing yet. Hold the mic and speak.';
}

async function startListening(){
  if(listening || state.locked) return;
  if(!keys.eleven){ setCaption('Add your ElevenLabs key in Settings to use the mic.', false); return; }
  if(!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) || typeof MediaRecorder === 'undefined'){
    setCaption("This browser can't record audio here. Open JARVIS from its https address in Chrome.", false); return;
  }
  primeAudio();
  hushSearches();
  cancelTurn();     // holding the mic interrupts JARVIS, even mid-answer
  stopSpeaking();   // so the mic doesn't pick up JARVIS's own voice
  const id = ++holdId;
  listening = true; els.micBtn.classList.add('listening');
  els.input.value = '';
  setCaption('Starting the mic…', true);
  try{
    const stream = await openMic();
    // Released, hidden or locked while the permission prompt was open: never start recording.
    if(id !== holdId || !listening){ if(stream !== mediaStream) stream.getTracks().forEach(t=>t.stop()); return; }
    mediaStream = stream;
    recordedChunks = [];
    const type = MediaRecorder.isTypeSupported('audio/webm') ? { mimeType: 'audio/webm' } : {};
    const chunks = recordedChunks;
    mediaRecorder = new MediaRecorder(stream, type);
    mediaRecorder.ondataavailable = (e)=>{ if(e.data && e.data.size) chunks.push(e.data); };
    mediaRecorder.start();
    heldSince = Date.now();
    hardStopTimer = setTimeout(endListening, MAX_LISTEN_MS);
    setCaption('Listening…', true);
  }catch(err){
    if(id !== holdId) return;
    stopListeningUI(); micOff();
    log(`Mic error: ${err.message || err.name}`, 'warn');
    setCaption(err.name === 'NotAllowedError' ? "Mic access is blocked. Allow it in Chrome's settings for this site." : 'The mic could not start. Close other apps that use it and try again.', false);
  }
}

async function endListening(){
  if(!listening) return;
  const id = ++holdId;
  const recorder = mediaRecorder, chunks = recordedChunks;
  stopListeningUI();
  if(!recorder || recorder.state === 'inactive'){ setCaption('Hold the mic until it says Listening, then speak.', true); return; }
  mediaRecorder = null;
  const blob = await new Promise(resolve=>{
    recorder.onstop = ()=> resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
    recorder.stop();
  });
  // Mic off before JARVIS speaks: Android changes audio mode when the mic closes,
  // and doing that mid-sentence can cut off the sound.
  if(!listening) micOff();
  if(id !== holdId) return;
  const heldFor = (Date.now() - heldSince) / 1000;
  if(heldFor < 0.4){ setCaption('Hold the mic while you speak, then release.', true); return; }
  setCaption('Transcribing…', true);
  els.micBtn.disabled = true;
  try{
    const sentAt = performance.now();
    const text = await transcribe(blob);
    log(`Speech understood in ${((performance.now() - sentAt) / 1000).toFixed(1)}s.`);
    if(state.locked) return;
    noteHeard(text, heldFor, '(no words found)');
    if(id !== holdId) return;
    if(text){ els.input.value = text; handleSend(); }
    else setCaption("Didn't catch that. Try again.", true);
  }catch(err){
    log(`Transcription failed: ${err.message}`, 'warn');
    if(!state.locked) noteHeard('', heldFor, '(transcription failed, see Telemetry)');
    if(id === holdId) setCaption(err.status === 401 || err.status === 403
      ? 'ElevenLabs refused the key. Check that it is correct and has Speech to Text access.'
      : err.status ? 'ElevenLabs could not transcribe that. If you changed the speech model, try the other one in Settings.'
      : 'Transcription failed. Check your connection and try again.', false);
  }finally{ els.micBtn.disabled = false; }
}

// Hold-to-talk: press and hold the mic to speak, release to submit.
// Pointer events cover mouse/touch/pen uniformly.
els.micBtn.addEventListener('pointerdown', (e)=>{
  e.preventDefault();
  try{ els.micBtn.setPointerCapture(e.pointerId); }catch(err){}   // keep recording even if your finger slides off
  startListening();
});
els.micBtn.addEventListener('pointerup', endListening);
els.micBtn.addEventListener('pointercancel', endListening);
els.micBtn.addEventListener('pointerleave', endListening);
els.micBtn.addEventListener('contextmenu', e=> e.preventDefault());   // a long press must not open a menu

// ---------- Ambient background particles ----------
(function(){
  const canvas = document.getElementById('bgParticles');
  const ctx = canvas.getContext('2d');
  const shellEl = document.querySelector('.sphere-shell');
  const COLORS = [[58,109,255],[138,58,255],[255,58,208]];
  const N = 60;
  const Z_MIN = 0.35, Z_MAX = 4.2, Z_SPEED = 0.64;   // depth range + how fast particles fly from near to far
  let w = 0, h = 0, dpr = Math.max(1, Math.min(window.devicePixelRatio||1, 2));
  let originX = 0, originY = 0;
  let particles = [];

  function updateOrigin(){
    if(shellEl){
      const rect = shellEl.getBoundingClientRect();
      originX = rect.left + rect.width/2;
      originY = rect.top + rect.height/2;
    } else {
      originX = w/2; originY = h/2;
    }
  }

  // spawnFar=true: born out near the screen edges, flying inward toward the blob.
  // spawnFar=false: scattered partway along their inbound path already, used only
  // to populate the scene instantly on load instead of everything starting at the rim at once.
  function makeParticle(spawnFar){
    const c = COLORS[Math.floor(Math.random()*COLORS.length)];
    const posAngle = Math.random()*Math.PI*2;          // where around the origin it currently sits
    const maxDim = Math.max(w,h) || 800;
    const startRadius = spawnFar
      ? maxDim*0.45 + Math.random()*maxDim*0.4          // out near/beyond the edges
      : Math.random()*maxDim*0.85;                      // anywhere along the inbound path
    const travelAngle = posAngle + Math.PI;             // heads back toward the origin (the blob)
    return {
      x: originX + Math.cos(posAngle)*startRadius,
      y: originY + Math.sin(posAngle)*startRadius,
      z: spawnFar ? Z_MIN + Math.random()*0.3 : Z_MIN + Math.random()*(Z_MAX-Z_MIN),
      angle: travelAngle,                    // fixed flight direction, inward toward the blob
      speed: 0.70 + Math.random()*0.90,      // screen-space speed at persp = 1
      tailLen: 16 + Math.random()*26,        // tail length at persp = 1
      baseR: (0.35 + Math.random()*0.6) * 0.1,   // 50% smaller, then another 80% smaller
      color: c
    };
  }

  function resize(){
    w = window.innerWidth; h = window.innerHeight;
    canvas.width = w*dpr; canvas.height = h*dpr;
    canvas.style.width = w+'px'; canvas.style.height = h+'px';
    ctx.setTransform(dpr,0,0,dpr,0,0);
    updateOrigin();
    if(particles.length === 0) particles = Array.from({length: N}, ()=> makeParticle(false));
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', ()=> setTimeout(resize, 200));
  resize();

  function tick(){
    requestAnimationFrame(tick);
    ctx.clearRect(0,0,w,h);
    particles.forEach(p=>{
      // flying inward from the outer screen (near/large/fast) toward and past the
      // blob (far/small/slow, fading out as if receding behind it)
      p.z += Z_SPEED * 0.016;
      const distToOrigin = Math.hypot(p.x-originX, p.y-originY);
      const offscreen = p.x < -60 || p.x > w+60 || p.y < -60 || p.y > h+60;
      if(p.z > Z_MAX || distToOrigin < 10 || offscreen){ Object.assign(p, makeParticle(true)); return; }
      const persp = 1 / p.z;
      p.x += Math.cos(p.angle) * p.speed * persp;
      p.y += Math.sin(p.angle) * p.speed * persp;

      const r = p.baseR * persp;
      const tail = p.tailLen * persp;
      const tx = p.x - Math.cos(p.angle) * tail;
      const ty = p.y - Math.sin(p.angle) * tail;
      const depthFade = Math.min(1, persp);   // near = full brightness, far = dimmer
      const [rr,g,b] = p.color;

      ctx.globalCompositeOperation = 'lighter';

      // fading comet tail
      const grad = ctx.createLinearGradient(tx, ty, p.x, p.y);
      grad.addColorStop(0, `rgba(${rr},${g},${b},0)`);
      grad.addColorStop(1, `rgba(${rr},${g},${b},${0.8*depthFade})`);
      ctx.strokeStyle = grad;
      ctx.lineWidth = Math.max(0.4, r*1.4);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();

      // bright head
      ctx.fillStyle = `rgba(${rr},${g},${b},${Math.min(1, 1.1*depthFade)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI*2);
      ctx.fill();
    });
    ctx.globalCompositeOperation = 'source-over';
  }
  requestAnimationFrame(tick);
})();

// ---------- Holographic fluid blob visualizer (Three.js, audio-reactive) ----------
const canvas = document.getElementById('wave');
const shell = document.querySelector('.sphere-shell');

let audioCtx, analyser;
let freqData = null, reactive = false;

/* ---- Simplex noise (Ashima/Stefan Gustavson, public domain) ---- */
const SimplexNoise = (function(){
  function SimplexNoise(seed){
    this.p = new Uint8Array(256);
    this.perm = new Uint8Array(512);
    this.permMod12 = new Uint8Array(512);
    let s = seed || 1;
    function rnd(){ s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s>>>0) % 1000)/1000; }
    const arr = [];
    for(let i=0;i<256;i++) arr[i]=i;
    for(let i=255;i>0;i--){
      const j = Math.floor(rnd()*(i+1));
      const t = arr[i]; arr[i]=arr[j]; arr[j]=t;
    }
    for(let i=0;i<256;i++) this.p[i]=arr[i];
    for(let i=0;i<512;i++){
      this.perm[i] = this.p[i & 255];
      this.permMod12[i] = this.perm[i] % 12;
    }
  }
  const grad3 = new Float32Array([1,1,0, -1,1,0, 1,-1,0, -1,-1,0, 1,0,1, -1,0,1, 1,0,-1, -1,0,-1, 0,1,1, 0,-1,1, 0,1,-1, 0,-1,-1]);
  const F3 = 1/3, G3 = 1/6;
  SimplexNoise.prototype.noise3D = function(xin, yin, zin){
    const permMod12 = this.permMod12, perm = this.perm;
    let n0, n1, n2, n3;
    const s = (xin+yin+zin)*F3;
    const i = Math.floor(xin+s), j = Math.floor(yin+s), k = Math.floor(zin+s);
    const t = (i+j+k)*G3;
    const X0 = i-t, Y0 = j-t, Z0 = k-t;
    const x0 = xin-X0, y0 = yin-Y0, z0 = zin-Z0;
    let i1,j1,k1,i2,j2,k2;
    if(x0>=y0){
      if(y0>=z0){ i1=1;j1=0;k1=0; i2=1;j2=1;k2=0; }
      else if(x0>=z0){ i1=1;j1=0;k1=0; i2=1;j2=0;k2=1; }
      else { i1=0;j1=0;k1=1; i2=1;j2=0;k2=1; }
    } else {
      if(y0<z0){ i1=0;j1=0;k1=1; i2=0;j2=1;k2=1; }
      else if(x0<z0){ i1=0;j1=1;k1=0; i2=0;j2=1;k2=1; }
      else { i1=0;j1=1;k1=0; i2=1;j2=1;k2=0; }
    }
    const x1 = x0-i1+G3, y1 = y0-j1+G3, z1 = z0-k1+G3;
    const x2 = x0-i2+2*G3, y2 = y0-j2+2*G3, z2 = z0-k2+2*G3;
    const x3 = x0-1+3*G3, y3 = y0-1+3*G3, z3 = z0-1+3*G3;
    const ii = i & 255, jj = j & 255, kk = k & 255;
    let t0 = 0.6 - x0*x0 - y0*y0 - z0*z0;
    if(t0<0) n0=0; else {
      const gi0 = permMod12[ii+perm[jj+perm[kk]]]*3;
      t0*=t0; n0 = t0*t0*(grad3[gi0]*x0+grad3[gi0+1]*y0+grad3[gi0+2]*z0);
    }
    let t1 = 0.6 - x1*x1 - y1*y1 - z1*z1;
    if(t1<0) n1=0; else {
      const gi1 = permMod12[ii+i1+perm[jj+j1+perm[kk+k1]]]*3;
      t1*=t1; n1 = t1*t1*(grad3[gi1]*x1+grad3[gi1+1]*y1+grad3[gi1+2]*z1);
    }
    let t2 = 0.6 - x2*x2 - y2*y2 - z2*z2;
    if(t2<0) n2=0; else {
      const gi2 = permMod12[ii+i2+perm[jj+j2+perm[kk+k2]]]*3;
      t2*=t2; n2 = t2*t2*(grad3[gi2]*x2+grad3[gi2+1]*y2+grad3[gi2+2]*z2);
    }
    let t3 = 0.6 - x3*x3 - y3*y3 - z3*z3;
    if(t3<0) n3=0; else {
      const gi3 = permMod12[ii+1+perm[jj+1+perm[kk+1]]]*3;
      t3*=t3; n3 = t3*t3*(grad3[gi3]*x3+grad3[gi3+1]*y3+grad3[gi3+2]*z3);
    }
    return 32*(n0+n1+n2+n3);
  };
  return SimplexNoise;
})();

/* ---- scene setup ---- */
const renderer = new THREE.WebGLRenderer({ canvas, antialias:true, alpha:true });
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x04070c, 4.5, 11);   // matches --bg, fades far particles instead of hard-clipping
const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 100);
camera.position.set(0, 0, 7.2);

let sceneSize = 0;
function resizeScene(){
  sceneSize = shell.clientWidth;
  if(sceneSize <= 0) return;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1, 2));
  renderer.setSize(sceneSize, sceneSize, false);
  camera.aspect = 1;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resizeScene);
window.addEventListener('orientationchange', ()=> setTimeout(resizeScene, 200));
resizeScene();

const isSmall = window.innerWidth < 640;
const detail = isSmall ? 5 : 6;
const geometry = new THREE.IcosahedronGeometry(1.7, detail);
const basePositions = geometry.attributes.position.array.slice();
const vertCount = geometry.attributes.position.count;

// per-pixel random jitter + twinkle phase so points read as grain, not a grid
const jitter = new Float32Array(vertCount*3);
const twinklePhase = new Float32Array(vertCount);
const twinkleSpeed = new Float32Array(vertCount);
const pixelSize = new Float32Array(vertCount);
for(let i=0;i<vertCount;i++){
  jitter[i*3]   = (Math.random()-0.5)*0.02;
  jitter[i*3+1] = (Math.random()-0.5)*0.02;
  jitter[i*3+2] = (Math.random()-0.5)*0.02;
  twinklePhase[i] = Math.random()*Math.PI*2;
  twinkleSpeed[i] = 0.6 + Math.random()*1.8;
  pixelSize[i] = 0.55 + Math.random()*1.0;
}
geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(vertCount*3), 3));

function makePixelTexture(){
  const s = 32;
  const cnv = document.createElement('canvas');
  cnv.width = s; cnv.height = s;
  const c2 = cnv.getContext('2d');
  const grad = c2.createRadialGradient(s/2,s/2,0, s/2,s/2,s/2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.25)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  c2.fillStyle = grad;
  c2.fillRect(0,0,s,s);
  c2.globalCompositeOperation = 'multiply';
  c2.fillStyle = 'rgba(255,255,255,0.92)';
  c2.fillRect(0,0,s,2);
  c2.fillRect(0,s-2,s,2);
  const tex = new THREE.CanvasTexture(cnv);
  tex.needsUpdate = true;
  return tex;
}
const pixelTex = makePixelTexture();

const material = new THREE.PointsMaterial({
  size: 0.052, map: pixelTex, vertexColors: true, transparent: true, opacity: 0.95,
  depthWrite: false, sizeAttenuation: true, blending: THREE.AdditiveBlending,
});
const blob = new THREE.Points(geometry, material);
scene.add(blob);

// faint underlying wire lattice hints structure beneath the grain
const latticeMat = new THREE.MeshBasicMaterial({ color: 0x4a5ef0, wireframe:true, transparent:true, opacity:0.05 });
const lattice = new THREE.Mesh(geometry, latticeMat);
scene.add(lattice);

// orbiting particle field around the blob
const PCOUNT = isSmall ? 500 : 900;
const pGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(PCOUNT*3);
const pPhase = new Float32Array(PCOUNT);
for(let i=0;i<PCOUNT;i++){
  const r = 1.9 + Math.random()*1.9;
  const theta = Math.random()*Math.PI*2;
  const phi = Math.acos(2*Math.random()-1);
  pPos[i*3]   = r*Math.sin(phi)*Math.cos(theta);
  pPos[i*3+1] = r*Math.sin(phi)*Math.sin(theta);
  pPos[i*3+2] = r*Math.cos(phi);
  pPhase[i] = Math.random()*Math.PI*2;
}
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
const pColors = new Float32Array(PCOUNT*3);
pGeo.setAttribute('color', new THREE.BufferAttribute(pColors, 3));
const pMat = new THREE.PointsMaterial({ size: 0.028, map: pixelTex, vertexColors:true, transparent:true, opacity:0.85, sizeAttenuation:true, depthWrite:false, blending: THREE.AdditiveBlending });
const points = new THREE.Points(pGeo, pMat);
scene.add(points);

// Single-hue palette matching JARVIS's own accent — depth comes from
// brightness, not a hue shift, to stay consistent with the rest of the app.
const colorBlue = new THREE.Color(0x3a6dff);
const colorViolet = new THREE.Color(0x8a3aff);
const colorPink = new THREE.Color(0xff3ad0);

function readBands(){
  let low=0, mid=0, high=0;
  if(freqData){
    const n = freqData.length;
    const lowEnd = Math.max(1, Math.floor(n*0.3));
    const midEnd = Math.max(lowEnd+1, Math.floor(n*0.65));
    for(let i=0;i<lowEnd;i++) low += freqData[i];
    for(let i=lowEnd;i<midEnd;i++) mid += freqData[i];
    for(let i=midEnd;i<n;i++) high += freqData[i];
    low /= (lowEnd*255);
    mid /= ((midEnd-lowEnd)*255);
    high /= ((n-midEnd)*255);
  }
  return { low, mid, high, energy: low*0.5+mid*0.35+high*0.15 };
}

const simplex1 = new SimplexNoise(7);
const simplex2 = new SimplexNoise(19);
let flowTime = 0;
const blobClock = new THREE.Clock();
const smoothBands = { low:0, mid:0, high:0 };
let smoothEnergy = 0;

function animateBlob(){
  requestAnimationFrame(animateBlob);
  if(sceneSize <= 0) return;
  const dt = Math.min(blobClock.getDelta(), 0.05);
  const bands = readBands();

  smoothBands.low  += (bands.low  - smoothBands.low)  * 0.10;
  smoothBands.mid  += (bands.mid  - smoothBands.mid)  * 0.14;
  smoothBands.high += (bands.high - smoothBands.high) * 0.18;
  smoothEnergy += (bands.energy - smoothEnergy) * 0.08;

  // audio nudges the *speed* and *amplitude* of an always-flowing current —
  // it never snaps the shape, it steers a current that's already moving.
  const flowSpeed = 0.12 + smoothBands.low*0.55 + smoothEnergy*0.35;
  flowTime += dt * flowSpeed;

  const amp = 0.16 + smoothBands.low*0.34 + smoothBands.mid*0.22;
  const detailAmp = 0.05 + smoothBands.high*0.22;

  const pos = geometry.attributes.position;
  const colorAttr = geometry.attributes.color;
  const arr = pos.array;

  for(let i=0;i<arr.length;i+=3){
    const bx = basePositions[i], by = basePositions[i+1], bz = basePositions[i+2];
    const len = Math.sqrt(bx*bx+by*by+bz*bz) || 1;
    const nx = bx/len, ny = by/len, nz = bz/len;

    const n1 = simplex1.noise3D(nx*1.15 + flowTime*0.35, ny*1.15 + flowTime*0.28, nz*1.15 + flowTime*0.22);
    const n2 = simplex2.noise3D(nx*2.6 - flowTime*0.6, ny*2.6 + flowTime*0.5, nz*2.6 - flowTime*0.4);

    const displacement = n1*amp + n2*detailAmp;
    const scale = 1 + displacement;

    const vi = i/3;
    const twinkle = Math.sin(flowTime*twinkleSpeed[vi] + twinklePhase[vi]);
    const grain = 1 + twinkle*0.035*(0.4+smoothBands.high);

    arr[i]   = bx*scale*grain + jitter[i]  *(1+smoothBands.high*2);
    arr[i+1] = by*scale*grain + jitter[i+1]*(1+smoothBands.high*2);
    arr[i+2] = bz*scale*grain + jitter[i+2]*(1+smoothBands.high*2);

    const mixT = THREE.MathUtils.clamp((n1*0.5+0.5)*0.6 + (ny*0.5+0.5)*0.4, 0, 1);
    const col = mixT < 0.5
      ? colorBlue.clone().lerp(colorViolet, mixT*2)
      : colorViolet.clone().lerp(colorPink, (mixT-0.5)*2);
    const twinkleBoost = 0.65 + Math.max(0, twinkle)*0.55 + pixelSize[vi]*0.15;
    const boost = (0.7 + smoothBands.high*0.6) * twinkleBoost;
    colorAttr.array[i]   = col.r*boost;
    colorAttr.array[i+1] = col.g*boost;
    colorAttr.array[i+2] = col.b*boost;
  }
  pos.needsUpdate = true;
  colorAttr.needsUpdate = true;
  lattice.geometry.attributes.position.needsUpdate = true;

  blob.rotation.y += dt * (0.06 + smoothEnergy*0.12);
  blob.rotation.x = Math.sin(flowTime*0.15)*0.12;
  lattice.rotation.copy(blob.rotation);

  material.size = 0.052 + smoothBands.high*0.03;

  const pArr = points.geometry.attributes.position.array;
  const pColArr = points.geometry.attributes.color.array;
  for(let i=0;i<PCOUNT;i++){
    const idx = i*3;
    const bx = pPos[idx], by = pPos[idx+1], bz = pPos[idx+2];
    const r0 = Math.sqrt(bx*bx+by*by+bz*bz);
    const wobble = Math.sin(flowTime*0.8 + pPhase[i])*0.08 + smoothEnergy*0.35;
    const scale = 1 + wobble*0.18;
    const angle = dt*(0.03 + smoothBands.mid*0.08);
    const cosA = Math.cos(angle), sinA = Math.sin(angle);
    const x1 = bx*cosA - bz*sinA;
    const z1 = bx*sinA + bz*cosA;
    pPos[idx] = x1; pPos[idx+2] = z1;

    pArr[idx]   = x1*scale;
    pArr[idx+1] = by*scale;
    pArr[idx+2] = z1*scale;

    const t = THREE.MathUtils.clamp((by/r0)*0.5+0.5, 0, 1);
    const col = t < 0.5
      ? colorBlue.clone().lerp(colorViolet, t*2)
      : colorViolet.clone().lerp(colorPink, (t-0.5)*2);
    const boost = 0.8 + smoothBands.high*0.6;
    pColArr[idx] = col.r*boost; pColArr[idx+1]=col.g*boost; pColArr[idx+2]=col.b*boost;
  }
  points.geometry.attributes.position.needsUpdate = true;
  points.geometry.attributes.color.needsUpdate = true;

  camera.position.x = Math.sin(flowTime*0.05)*0.3;
  camera.position.y = Math.cos(flowTime*0.04)*0.2;
  camera.lookAt(0,0,0);

  renderer.render(scene, camera);
}
requestAnimationFrame(animateBlob);

let visualTimer = null;
function visualOn(){
  if(!analyser){
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.connect(audioCtx.destination);
  }
  if(visualTimer) return;
  freqData = new Uint8Array(analyser.frequencyBinCount);
  reactive = true;
  visualTimer = setInterval(()=> analyser.getByteFrequencyData(freqData), 40);
}
function visualOff(){ clearInterval(visualTimer); visualTimer = null; freqData = null; reactive = false; }

function fetchWithTimeout(url, options, ms){
  const timeout = new Promise((_, reject)=>{
    setTimeout(()=> reject(new Error(`timed out after ${ms/1000}s`)), ms);
  });
  return Promise.race([fetch(url, options), timeout]);
}

// ---------- Voice output: ElevenLabs only, streamed sentence by sentence ----------
const FIRST_CLIP_MIN = 20;      // keep the first clip short so speech starts early
const NEXT_CLIP_MIN = 90;       // the second clip is longer...
const LATER_CLIP_MIN = 180;     // ...and the rest longer still: more text at once means better phrasing
const CLIP_MAX = 400;           // split very long sentences here
const SPEECH_LIMIT = 5000;      // characters spoken per reply, to cap ElevenLabs cost
const CONTEXT = 300;            // characters of earlier speech sent along, so the tone carries on
const CONTEXT_V4 = 100;         // the v4 voices accept less
const CLIPS_AT_ONCE = 2;        // within the limit of every ElevenLabs plan
const ABBREVIATION = /(?:^|[\s("'])(?:[A-Za-z]|[A-Z](?:\.[A-Z])+|mr|mrs|ms|dr|prof|inc|corp|co|ltd|vs|etc|approx|est|no|st|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|e\.g|i\.e)\.$/i;

// Returns the end index of the first good place to split, or 0 if it should wait for more text.
function clipEnd(text, min){
  const re = /[.!?…]["')\]”’]*\s+|\n+/g;
  let m;
  while((m = re.exec(text))){
    const end = m.index + m[0].length;
    if(end < min) continue;
    if(end > CLIP_MAX) break;
    if(m[0][0] === '.' && ABBREVIATION.test(text.slice(0, m.index + 1))) continue;
    return end;
  }
  if(text.length <= CLIP_MAX) return 0;
  const space = Math.max(text.lastIndexOf(', ', CLIP_MAX), text.lastIndexOf('; ', CLIP_MAX));
  return space > min ? space + 2 : (text.lastIndexOf(' ', CLIP_MAX) + 1 || CLIP_MAX);
}

// The pause after a clip, in seconds, by how it ends.
function pauseAfter(clip){
  const end = clip.replace(/["')\]”’\s]+$/, '').slice(-1);
  return end === '…' || clip.endsWith('...') ? 0.4 : end === '?' ? 0.3 : end === '.' || end === '!' ? 0.25 : 0.08;
}
// Every clip comes back with its own uneven silence at both ends. Find where the speech really starts and stops.
function speechSpan(buffer){
  const d = buffer.getChannelData(0), rate = buffer.sampleRate, quiet = 0.004;
  let a = 0, b = d.length - 1;
  while(a < d.length && Math.abs(d[a]) < quiet) a++;
  if(a === d.length) return { from: 0, length: buffer.duration };
  while(b > a && Math.abs(d[b]) < quiet) b--;
  const from = Math.max(0, a / rate - 0.03);
  return { from, length: Math.min(buffer.duration, b / rate + 0.08) - from };
}
const noContext = new Set();   // voice models that turned out not to accept earlier text

let voiceNow = null;
function stopSpeaking(){ if(voiceNow) voiceNow.stop(); }

function startVoice(onFirstSound){
  stopSpeaking();
  if(!keys.eleven){ log('Add your ElevenLabs key in Settings to hear replies.', 'warn'); return null; }
  primeAudio();
  const voiceId = keys.voiceId || document.getElementById('voiceSelect').value;
  const abort = new AbortController();
  const ready = new Map(), playing = new Set(), marks = new Map();
  const cues = model.voice.startsWith('eleven_v4');   // only these voices understand [laughs] and the like
  let pending = '', waiting = [], cut = 0, loading = 0, nextToPlay = 0, playAt = 0;
  let said = '', gap = 0;
  let spoken = 0, played = 0, ended = false, stopped = false, failed = false, settle;
  const finished = new Promise(resolve=>{ settle = resolve; });

  const me = voiceNow = {
    add(text){ pending += text; cutClips(false); },
    flush(){ cutClips(true); },
    mark(fn){ ended = false; cutClips(true); marks.set(cut, fn); },   // fn runs when the next clip starts playing
    finish(){ ended = true; cutClips(true); checkDone(); return finished; },   // resolves: '' ok, 'all' or 'part' failed
    stop(){ close(''); }
  };
  function close(problem){
    if(stopped) return;
    stopped = true;
    abort.abort();
    playing.forEach(p=>{ p.onended = null; try{ p.stop(); }catch(e){} p.disconnect(); });
    playing.clear();
    if(voiceNow === me){ voiceNow = null; visualOff(); }
    settle(problem);
  }
  function checkDone(){
    if(stopped || playing.size) return;
    if(failed) close(played ? 'part' : 'all');
    else if(ended && !waiting.length && !loading && !ready.size) close('');
  }
  function cutClips(all){
    if(stopped || failed) return;
    while(pending){
      const end = clipEnd(pending, [FIRST_CLIP_MIN, NEXT_CLIP_MIN][cut] || LATER_CLIP_MIN) || (all ? pending.length : 0);
      if(!end) break;
      let clip = pending.slice(0, end).replace(/[*_#`]/g, '').trim();
      if(!cues) clip = clip.replace(CUE, '');
      pending = pending.slice(end);
      if(!/[\p{L}\p{N}]/u.test(clip.replace(CUE, ''))) continue;
      if(spoken + clip.length > SPEECH_LIMIT){ if(spoken <= SPEECH_LIMIT) log('Long reply: the rest is shown but not spoken.', 'warn'); spoken = SPEECH_LIMIT + 1; pending = ''; break; }
      spoken += clip.length;
      waiting.push([cut++, clip, said]);
      said = `${said} ${clip}`.slice(-CONTEXT);
    }
    load();
  }
  function load(){
    while(!stopped && !failed && loading < CLIPS_AT_ONCE && waiting.length){
      const [n, clip, before] = waiting.shift();
      loading++;
      fetchClip(clip, before, waiting[0] && waiting[0][1]).then(audio=>{ if(!stopped && !failed){ ready.set(n, { audio, pause: pauseAfter(clip) }); play(); } })
        .catch(err=>{
          if(stopped || failed) return;
          failed = true; waiting = []; pending = ''; ready.clear();
          log(`Voice failed: ${err.message}`, 'warn');
        })
        .finally(()=>{ loading--; load(); checkDone(); });
    }
  }
  async function fetchClip(clip, before, after){
    const v4 = model.voice.startsWith('eleven_v4');
    const send = context => fetchWithTimeout(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'xi-api-key': keys.eleven, 'Accept': 'audio/mpeg' },
      body: JSON.stringify({ text: clip, model_id: model.voice, voice_settings: { stability: Number(model.delivery), similarity_boost: 0.75 }, ...context }),
      signal: abort.signal
    }, 20000);
    // The neighbouring words are not spoken; they tell the voice what tone it is in the middle of.
    const context = {}, using = model.voice;
    if(!noContext.has(using)){
      if(before) context.previous_text = v4 ? before.slice(-CONTEXT_V4).replace(/^\S*\s/, '') : before;
      if(after && !v4) context.next_text = after.slice(0, CONTEXT);
    }
    let res = await send(context);
    if((res.status === 400 || res.status === 422) && Object.keys(context).length){
      res = await send({});
      if(res.ok && !noContext.has(using)){ noContext.add(using); log(`${using} does not accept earlier text, so clips are voiced separately.`); }
    }
    if(!res.ok) throw new Error(`ElevenLabs error ${res.status}: ${(await res.text().catch(()=>'')).slice(0,200)}`);
    return audioCtx.decodeAudioData(await res.arrayBuffer());
  }
  function play(){   // queue clips back to back, always in order
    while(ready.has(nextToPlay)){
      const src = audioCtx.createBufferSource();
      const { audio, pause } = ready.get(nextToPlay), span = speechSpan(audio);
      src.buffer = audio;
      ready.delete(nextToPlay);
      const mark = marks.get(nextToPlay++);
      visualOn();
      src.connect(analyser);
      playAt = Math.max(playAt + gap, audioCtx.currentTime + 0.02);
      src.start(playAt, span.from, span.length);
      gap = pause;
      if(mark) setTimeout(()=>{ if(!stopped) mark(); }, Math.max(0, (playAt - audioCtx.currentTime) * 1000));
      playAt += span.length;
      playing.add(src);
      src.onended = ()=>{ playing.delete(src); src.disconnect(); checkDone(); };
      if(!played++) onFirstSound();
    }
  }
  return me;
}

async function listVoices(){
  const btn = document.getElementById('listVoicesBtn');
  const select = document.getElementById('voiceSelect');
  if(!keys.eleven){ log('Add your ElevenLabs key first.', 'warn'); return; }
  btn.disabled = true; btn.textContent = '● CHECKING…';
  log('Fetching your ElevenLabs voices…');
  try{
    const res = await fetchWithTimeout("https://api.elevenlabs.io/v1/voices", {
      headers: { "xi-api-key": keys.eleven }
    }, 15000);
    if(!res.ok) throw new Error(`request failed (${res.status})`);
    const data = await res.json();
    const voices = data.voices || [];
    if(voices.length){
      select.replaceChildren();
      voices.forEach(v=>{
        const opt = document.createElement('option');
        opt.value = v.voice_id; opt.textContent = v.name;
        select.appendChild(opt);
      });
      // Pick, in order: a previously-saved choice, otherwise a voice named
      // "J1" if this account has one, otherwise leave the first result —
      // and persist whatever wins so it's the default on every future open.
      const saved = keys.voiceId;
      const savedMatch = saved && voices.find(v => v.voice_id === saved);
      const j1Match = voices.find(v => v.name.trim().toLowerCase() === 'j1');
      const target = savedMatch || j1Match;
      if(target){
        select.value = target.voice_id;
        keys.voiceId = target.voice_id;
        try{ localStorage.setItem('fin_voice_id', keys.voiceId); }catch(e){}
      }
    }
    log(`Found ${voices.length} voice(s): ${voices.map(v=>v.name).join(', ') || 'none'}`, 'ok');
  }catch(err){
    log(`Could not list voices: ${err.message}`, 'warn');
  }finally{
    btn.disabled = false; btn.textContent = '🔍 REFRESH MY VOICES';
  }
}
document.getElementById('listVoicesBtn').onclick = listVoices;
document.getElementById('testVoiceBtn').onclick = async ()=>{
  if(state.busy || listening) return;
  hushSearches();
  const msg = document.getElementById('testVoiceMsg');
  msg.textContent = 'Loading…';
  const voice = startVoice(()=>{ msg.textContent = 'Playing.'; });
  if(!voice){ msg.textContent = 'Add your ElevenLabs key first.'; return; }
  voice.add("Good evening, Sir. Markets had a rather lively day, though nothing worth losing sleep over. Oil crept up about two percent, which should please somebody, and gold did what gold usually does: very little, with great dignity. Shall I dig into any of that, or would you rather I left it until morning?");
  const problem = await voice.finish();
  msg.textContent = problem ? 'That voice failed. The reason is in Telemetry.' : '';
};
document.getElementById('voiceSelect').addEventListener('change', (e)=>{
  keys.voiceId = e.target.value;
  try{ localStorage.setItem('fin_voice_id', keys.voiceId); }catch(err){}
});
// ---------- init ----------
renderChips();
renderHeard();
log('JARVIS console initialized.');
log(`Models: ${model.claude}, ${model.speech}, ${model.voice}`);
log('Voice: ElevenLabs, in and out.');

// Remove data left behind by features that no longer exist.
['fin_deepgram_key', 'fin_agent_token', 'fin_agent_mode'].forEach(k => localStorage.removeItem(k));
// The retired trading dashboard shared this web address, so its saved wallet key,
// GitHub token and settings (all named hlDash_...) are still readable here. Erase them.
const oldTrading = Object.keys(localStorage).filter(k => k.startsWith('hlDash_'));
oldTrading.forEach(k => localStorage.removeItem(k));
if(oldTrading.length) log(`Erased ${oldTrading.length} saved items from the old trading dashboard.`, 'ok');

if(window.top !== window.self){ document.body.replaceChildren('JARVIS cannot run inside another page.'); }
else if(!(window.crypto && crypto.subtle)){ setCaption('Open JARVIS from its https address. Encryption is not available here.', false); }
else showLock(localStorage.getItem(VAULT) ? 'unlock' : 'create', true);

if('serviceWorker' in navigator){
  window.addEventListener('load', ()=>{
    navigator.serviceWorker.register('service-worker.js').catch(()=>{
      log('Service worker registration failed — app will still work, just without install/offline support.', 'warn');
    });
  });
}
