// The licences of RawBoy Viewer for Windows and of everything in it, as the text its Licences window shows:
//
//   node windows/tools/notices.mjs <cargo target> windows/app/page/notices.txt
//
// The installer's build runs it, so the list is that build's own. Ends with 1 when something has no licence text.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [target, out] = process.argv.slice(2);
if (!target || !out) throw new Error('Usage: node notices.mjs <cargo target> <file to write>');
const root = join(import.meta.dirname, '../..');

/** The licence texts in [folder]. Where one of several may be chosen and MIT is among them, that one. */
function textsIn(folder, licence) {
  const names = readdirSync(folder).filter((name) => /^(licen[cs]e|copying|unlicense|notice)/i.test(name) && !name.endsWith('.spdx')).sort();
  const mit = /\bMIT\b/.test(licence) && !/\bAND\b/.test(licence) ? names.filter((name) => /mit/i.test(name)) : [];
  return (mit.length ? mit : names).map((name) => readFileSync(join(folder, name), 'utf8').replaceAll('\r\n', '\n').trim());
}

/** The crates in the program: what it needs to run, not to be built or tested. */
function crates() {
  const { packages, resolve } = JSON.parse(execFileSync('cargo', ['metadata', '--locked', '--format-version', '1', '--filter-platform', target], {
    cwd: join(root, 'windows/app'), encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'],
  }));
  const nodes = new Map(resolve.nodes.map((node) => [node.id, node]));
  const found = new Set([packages.find((p) => p.name === 'rawboy-viewer').id]);
  // Grows while it is gone through.
  for (const id of found) for (const { pkg, dep_kinds } of nodes.get(id).deps) if (dep_kinds.some(({ kind }) => kind === null)) found.add(pkg);
  return packages.filter((p) => found.has(p.id) && !p.name.startsWith('rawboy-')).map(({ name, version, license, repository, authors, manifest_path }) => ({
    name, version, licence: license, repository, authors, texts: textsIn(dirname(manifest_path), license ?? ''),
  }));
}

/** The npm packages in the page, with what they need. */
function npmPackages() {
  const found = new Map();
  const add = (name) => {
    if (found.has(name)) return;
    const folder = join(root, 'web/node_modules', name);
    const { version, license, dependencies = {}, repository } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    found.set(name, { name, version, licence: license, repository: repository?.url, authors: [], texts: textsIn(folder, license) });
    Object.keys(dependencies).forEach(add);
  };
  ['react', 'react-dom', '@tauri-apps/api', '@tauri-apps/plugin-updater'].forEach(add);
  return [...found.values()];
}

const viewer = readFileSync(join(root, 'LICENSE'), 'utf8').trim();
const mitTerms = viewer.slice(viewer.indexOf('Permission is hereby granted'));

/** Some packages leave the text out: one of the same repository has it, or it is the MIT licence, whose terms are always the same. */
function complete(part, all) {
  if (part.texts.length > 0) return part;
  const same = all.filter((other) => other.texts.length > 0 && other.licence === part.licence);
  const sibling = same.find((other) => other.repository && other.repository === part.repository) ?? (part.licence === 'MPL-2.0' ? same[0] : undefined);
  if (sibling) return { ...part, texts: sibling.texts };
  if (!/\bMIT\b/.test(part.licence ?? '') || /\bAND\b/.test(part.licence)) throw new Error(`No licence text for ${part.name} ${part.version} (${part.licence})`);
  const authors = part.authors.map((author) => author.replace(/ <.*>/, '')).join(', ') || `the authors of ${part.name}`;
  return { ...part, texts: [`MIT License\n\nCopyright (c) ${authors}\n\n${mitTerms}`] };
}

const LINE = '='.repeat(80);
const heading = (text) => `${LINE}\n${text}\n${LINE}\n`;
const byName = (a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en');
const found = crates();
const parts = [...found.map((part) => complete(part, found)).sort(byName), ...npmPackages().map((part, _, all) => complete(part, all)).sort(byName)];

// Each text once, with everything it is for.
const byText = new Map();
for (const { name, version, texts } of parts) {
  for (const text of texts) {
    const key = text.replace(/\s+/g, ' ');
    if (!byText.has(key)) byText.set(key, { text, names: [] });
    byText.get(key).names.push(`${name} ${version}`);
  }
}
writeFileSync(out, [
  heading('RawBoy Viewer'), viewer, '',
  heading('What it is made with, unmodified'), ...parts.map(({ name, version, licence }) => `${name} ${version}: ${licence}`), '',
  ...[...byText.values()].flatMap(({ text, names }) => [heading(names.join(', ')), text, '']),
].join('\n'));
console.log(`${parts.length} packages, ${byText.size} texts`);
