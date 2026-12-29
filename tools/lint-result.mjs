// Reads the add-on check's result. Fails on any error, and on any warning outside addon/pdfjs.
import fs from 'node:fs';
const r = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if(!Array.isArray(r.errors) || !Array.isArray(r.warnings)) throw new Error('The check gave no result.');
const bad = [...r.errors, ...r.warnings.filter(w => !/^pdfjs\//.test(w.file || ''))];
for(const b of bad) console.log(`${b._type || 'problem'}: ${b.code} in ${b.file || '?'}: ${b.message}`);
console.log(`${r.errors.length} errors, ${r.warnings.length} warnings, ${bad.length} that count.`);
process.exit(bad.length ? 1 : 0);
