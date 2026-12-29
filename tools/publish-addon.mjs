// Used by the sign-addon workflow.
//   node tools/publish-addon.mjs check          says whether addon/ holds a version newer than the published one
//   node tools/publish-addon.mjs publish DIR    checks the signed file in DIR, then puts it in signed/ with updates.json
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync, copyFileSync, existsSync, appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const BASE = 'https://raw.githubusercontent.com/ccp141995-oss/j-script-2/main/signed/', LIST = 'signed/updates.json';
const manifest = JSON.parse(readFileSync('addon/manifest.json', 'utf8')), { version } = manifest, { id } = manifest.browser_specific_settings.gecko;
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for(let i = 0; i < 4; i++){ const d = (x[i] || 0) - (y[i] || 0); if(d) return d > 0; } return false; };
const published = existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8')).addons[id].updates[0].version : '0';
const stop = why => { console.error(why); process.exit(1); };

if(!/^\d+(\.\d+){1,3}$/.test(version)) stop(`Odd version: ${version}`);
const [what, dir] = process.argv.slice(2);
if(what === 'check'){
  const go = newer(version, published);
  console.log(`addon/ is ${version}, published is ${published}: ${go ? 'signing' : 'nothing to do'}.`);
  if(process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `go=${go}\nversion=${version}\n`);
} else if(what === 'publish'){
  const files = readdirSync(dir).filter(f => f.endsWith('.xpi'));
  if(files.length !== 1) stop(`Expected one signed file, found ${files.length}.`);
  const from = `${dir}/${files[0]}`, inside = name => execFileSync('unzip', ['-p', from, name], { maxBuffer: 64 * 1024 * 1024 });
  if(!execFileSync('unzip', ['-Z1', from], { encoding: 'utf8' }).split('\n').includes('META-INF/mozilla.rsa')) stop('That file is not signed by Mozilla.');
  const m = JSON.parse(inside('manifest.json'));
  if(m.version !== version || m.browser_specific_settings.gecko.id !== id) stop('The signed file is not this add-on or this version.');
  // Only the files kept in git: web-ext leaves a note of its own in addon/ while signing.
  const ours = execFileSync('git', ['ls-files', 'addon'], { encoding: 'utf8' }).trim().split('\n').map(f => f.slice('addon/'.length));
  for(const f of ours) if(!inside(f).equals(readFileSync(`addon/${f}`)) && f !== 'manifest.json') stop(`${f} in the signed file differs from addon/.`);
  mkdirSync('signed', { recursive: true });
  for(const f of readdirSync('signed')) if(f.endsWith('.xpi')) rmSync(`signed/${f}`);
  const name = `jarvis-site-reader-${version}.xpi`;
  copyFileSync(from, `signed/${name}`);
  const hash = createHash('sha256').update(readFileSync(from)).digest('hex');
  writeFileSync(LIST, JSON.stringify({ addons: { [id]: { updates: [{ version, update_link: BASE + name, update_hash: `sha256:${hash}` }] } } }, null, 2) + '\n');
  console.log(`Published ${name}.`);
} else stop('Say check or publish.');
