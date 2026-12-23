// Names the database rule behind a refused save.
// Usage: node scripts/find-refusal.mjs 1a2b3c4d   (the part after # in aitask_client_events.detail)
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Keep in step with src/lib/refusalCode.ts.
export const refusalCode = text => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
};

export const findRefusal = code => {
  const folder = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
  const found = new Map();
  for (const file of readdirSync(folder).filter(name => name.endsWith('.sql')).sort()) {
    // Function bodies patched as text double their quotes, so read both forms.
    const sql = readFileSync(folder + file, 'utf8');
    for (const source of [sql, sql.replaceAll("''", "'")]) {
      for (const [, quoted] of source.matchAll(/'((?:[^'\n]|'')+)'/g)) {
        const message = quoted.replaceAll("''", "'").trim();
        if (refusalCode(message) === code) found.set(message, file);
      }
    }
  }
  return [...found].map(([message, file]) => ({ message, file }));
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const code = (process.argv[2] || '').replace(/^.*#/, '').toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(code)) {
    console.error('Usage: node scripts/find-refusal.mjs <8-character code>');
    process.exit(2);
  }
  const matches = findRefusal(code);
  matches.forEach(({ message, file }) => console.log(`${message}\n  last defined in ${file}`));
  if (matches.length === 0) {
    console.error('No rule has this code. The message may include a value, or come from the database itself.');
    process.exit(1);
  }
}
