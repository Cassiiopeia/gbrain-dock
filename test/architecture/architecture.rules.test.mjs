// Architecture rule test: docs/architecture/rules/<id>.rule violations <-> <id>.allow
// Edit rules in the rules folder (this file is a pro-code-consult template — verdict logic only). Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Excluded folders (same list as the other stack templates)
const SKIPPED_DIRECTORY_NAMES = new Set([
  '.git', 'build', 'dist', 'node_modules', '.dart_tool', 'Pods', '.gradle',
  'venv', '.venv', '__pycache__', '.next', 'out', 'target', '.idea',
]);
const LIST_KEYS = new Set(['paths', 'extensions', 'exclude']);
// Rule files themselves are always excluded
const ALWAYS_EXCLUDED_PREFIX = 'docs/architecture/';

/** Search upward from the current folder for docs/architecture/rules (works from monorepo subfolders) */
function findRulesDirectory(start) {
  for (let directory = start; ; directory = path.dirname(directory)) {
    const candidate = path.join(directory, 'docs', 'architecture', 'rules');
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) return candidate;
    if (path.dirname(directory) === directory) return null;
  }
}

/** key=value (split on the first = only, # comments) > rule */
function parseRule(file) {
  const rule = { id: path.basename(file, '.rule'), pattern: '', paths: [], extensions: [], exclude: [] };
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const index = line.indexOf('=');
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    if (LIST_KEYS.has(key)) rule[key] = value.split(',').map((item) => item.trim()).filter(Boolean);
    else if (key === 'pattern') rule.pattern = value;
  }
  return rule;
}

function readAllowEntries(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

function* walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORY_NAMES.has(entry.name)) yield* walk(path.join(directory, entry.name));
    } else if (entry.isFile()) {
      yield path.join(directory, entry.name);
    }
  }
}

function findViolatingFiles(repositoryRoot, rule) {
  const pattern = new RegExp(rule.pattern, 'm');
  const violating = new Set();
  for (const prefix of rule.paths.length ? rule.paths : ['']) {
    const base = path.join(repositoryRoot, prefix);
    if (!fs.existsSync(base)) continue;
    const candidates = fs.statSync(base).isFile() ? [base] : [...walk(base)];
    for (const absolute of candidates) {
      const relative = path.relative(repositoryRoot, absolute).split(path.sep).join('/');
      if (relative.startsWith(ALWAYS_EXCLUDED_PREFIX) || rule.exclude.some((excluded) => relative.startsWith(excluded))) continue;
      if (rule.extensions.length && !rule.extensions.some((ext) => relative.endsWith(ext))) continue;
      if (pattern.test(fs.readFileSync(absolute).toString('utf8'))) violating.add(relative);
    }
  }
  return [...violating].sort();
}

const rulesDirectory = findRulesDirectory(path.dirname(fileURLToPath(import.meta.url)));
const ruleFiles = rulesDirectory
  ? fs.readdirSync(rulesDirectory).filter((name) => name.endsWith('.rule')).sort()
  : [];

/** {id} placeholders of one text, sorted and unique */
const placeholdersOf = (text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort();

// One test for every rule file and the translation check; each problem names its rule or language
test('architecture rules and translations', async () => {
  const problems = [];
  const repositoryRoot = path.resolve(rulesDirectory, '..', '..', '..');
  for (const ruleFileName of ruleFiles) {
    const rule = parseRule(path.join(rulesDirectory, ruleFileName));
    if (!rule.pattern) { problems.push(`${ruleFileName}: missing pattern key`); continue; }
    const violating = new Set(findViolatingFiles(repositoryRoot, rule));
    const allowed = new Set(readAllowEntries(path.join(rulesDirectory, `${rule.id}.allow`)));

    // New violations (files not in the freeze list) > fix the code
    for (const file of [...violating].filter((candidate) => !allowed.has(candidate)).sort()) problems.push(`[${rule.id}] new violation: ${file}`);
    // Fixed entries > remove them from the freeze list (keeps the list from loosening)
    for (const file of [...allowed].filter((candidate) => !violating.has(candidate)).sort()) problems.push(`[${rule.id}] fixed, so remove from ${rule.id}.allow: ${file}`);
  }

  // Translations: same keys and placeholders as en, no empty text (server messages and page texts)
  const { LANGUAGES, MESSAGES } = await import('../../src/core/i18n.ts');
  const { UI_LOCALES, UI_ASSETS } = await import('../../src/ui/assets.ts');
  // A page script missing from the embedded list is a 404 in the built app and the whole page stops loading
  const uiRoot = path.join(repositoryRoot, 'assets', 'ui');
  for (const file of walk(uiRoot)) {
    const urlPath = `/${path.relative(uiRoot, file).split(path.sep).join('/')}`;
    if (/\.(js|css)$/.test(urlPath) && !(urlPath in UI_ASSETS)) problems.push(`[ui-assets] not embedded: ${urlPath}`);
  }
  for (const [name, sets] of [['server', MESSAGES], ['ui', UI_LOCALES]]) {
    const english = sets.en;
    for (const { id } of LANGUAGES) {
      const table = sets[id];
      for (const key of Object.keys(english)) {
        if (!(key in table)) problems.push(`[locales] ${name}/${id}: missing key ${key}`);
        else if (placeholdersOf(english[key]).join() !== placeholdersOf(table[key]).join()) problems.push(`[locales] ${name}/${id}: placeholders differ at ${key}`);
        else if (!table[key].trim()) problems.push(`[locales] ${name}/${id}: empty text at ${key}`);
      }
      for (const key of Object.keys(table)) if (!(key in english)) problems.push(`[locales] ${name}/${id}: extra key ${key}`);
    }
  }
  // A highlight card needs its text (other languages follow English above), its picture and the place it leads to
  const { HIGHLIGHT_IDS } = await import('../../src/core/highlights.ts');
  const { featureArtHtml, HIGHLIGHT_TARGETS } = await import('../../assets/ui/views/feature-art.js');
  for (const id of HIGHLIGHT_IDS) {
    for (const part of ['title', 'line', 'later']) if (!(`features.highlight.${id}.${part}` in UI_LOCALES.en)) problems.push(`[highlight] ${id}: no ${part} text`);
    if (!featureArtHtml(id)) problems.push(`[highlight] ${id}: no picture`);
    if (!HIGHLIGHT_TARGETS[id]) problems.push(`[highlight] ${id}: no place for "Try it"`);
  }
  // A release may have no "what is new" entry; an entry that exists is written in every language.
  // A release after 0.34.2 with a new feature also says which card introduces it, or why there is none.
  const isAfterCards = (version) => version.localeCompare('0.34.2', 'en', { numeric: true }) > 0;
  for (const release of JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'assets', 'ui', 'whats-new.json'), 'utf8'))) {
    const cards = release.cards ?? [];
    if (isAfterCards(release.version) && release.entries.some((entry) => entry.kind === 'new') && !cards.length && !release.noCardReason?.trim())
      problems.push(`[whats-new] ${release.version}: a new feature needs "cards" or "noCardReason"`);
    for (const id of cards) if (!HIGHLIGHT_IDS.includes(id)) problems.push(`[whats-new] ${release.version}: unknown card ${id}`);
    for (const [index, entry] of release.entries.entries()) {
      for (const { id } of LANGUAGES) if (!entry.text[id]?.trim()) problems.push(`[whats-new] ${release.version} entry ${index + 1}: no ${id} text`);
    }
  }

  assert.deepEqual(problems, []);
});
