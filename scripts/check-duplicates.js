#!/usr/bin/env node
/**
 * Report-only duplicate checker for BookMark data/*.json files.
 * Never modifies files — only reports duplicates so you decide what to keep or drop.
 *
 * Usage:
 *   node scripts/check-duplicates.js
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
// Explicit allowlist of curated array files; generated files like data/embeddings.json are intentionally ignored.
const FILES = [
  { name: 'bookmarks.json', urlCheck: true },
  { name: 'notes.json', urlCheck: false },
  { name: 'prompts.json', urlCheck: false },
  { name: 'slides.json', urlCheck: false },
];

function normalizeUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    const search = u.search || '';
    return `${host}${pathname}${search}`;
  } catch {
    return raw.trim().toLowerCase().replace(/\/+$/, '');
  }
}

function normalizeTitle(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function findGroups(entries, keyFn) {
  const map = new Map();
  entries.forEach((entry, index) => {
    const key = keyFn(entry);
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push({ index, entry });
  });
  return [...map.entries()].filter(([, items]) => items.length > 1);
}

function formatItem({ index, entry }) {
  const parts = [`#${index + 1}`, `id="${entry.id ?? ''}"`];
  if (entry.title) parts.push(`title="${entry.title}"`);
  if (entry.url) parts.push(`url="${entry.url}"`);
  return `    - ${parts.join(' | ')}`;
}

let hardDuplicates = 0;
let softWarnings = 0;
let parseErrors = 0;

for (const file of FILES) {
  const filePath = path.join(DATA_DIR, file.name);
  if (!fs.existsSync(filePath)) {
    console.log(`[skip] data/${file.name} (not found)`);
    continue;
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.error(`[error] data/${file.name}: invalid JSON — ${err.message}`);
    parseErrors++;
    continue;
  }

  if (!Array.isArray(data)) {
    console.error(`[error] data/${file.name}: expected a JSON array`);
    parseErrors++;
    continue;
  }

  let fileHasIssues = false;

  // 1. Duplicate IDs (exact)
  const dupIds = findGroups(data, (e) => (e && e.id != null ? String(e.id).trim() : ''));
  if (dupIds.length > 0) {
    fileHasIssues = true;
    hardDuplicates += dupIds.length;
    console.log(`\n[DUPLICATE ID] data/${file.name}`);
    for (const [key, items] of dupIds) {
      console.log(`  id: "${key}" (${items.length} entries)`);
      items.forEach((it) => console.log(formatItem(it)));
    }
  }

  // 2. Duplicate URLs (normalized, bookmarks only)
  if (file.urlCheck) {
    const dupUrls = findGroups(data, (e) => normalizeUrl(e && e.url));
    // Avoid double-printing when the exact same pair was already flagged as a duplicate ID
    const reportedIdKeys = new Set(dupIds.map(([, items]) => items.map((i) => i.index).join(',')));
    const uniqueDupUrls = dupUrls.filter(
      ([, items]) => !reportedIdKeys.has(items.map((i) => i.index).join(','))
    );
    if (uniqueDupUrls.length > 0) {
      fileHasIssues = true;
      hardDuplicates += uniqueDupUrls.length;
      console.log(`\n[DUPLICATE URL] data/${file.name}`);
      for (const [key, items] of uniqueDupUrls) {
        console.log(`  url: "${key}" (${items.length} entries)`);
        items.forEach((it) => console.log(formatItem(it)));
      }
    }
  }

  // 3. Duplicate titles (warning only — you decide if intentional)
  const dupTitles = findGroups(data, (e) => normalizeTitle(e && e.title));
  if (dupTitles.length > 0) {
    fileHasIssues = true;
    softWarnings += dupTitles.length;
    console.log(`\n[POSSIBLE DUPLICATE TITLE] data/${file.name}`);
    for (const [key, items] of dupTitles) {
      console.log(`  title: "${key}" (${items.length} entries)`);
      items.forEach((it) => console.log(formatItem(it)));
    }
  }

  if (!fileHasIssues) {
    console.log(`[ok] data/${file.name} (${data.length} entries — no duplicates)`);
  }
}

console.log('');
if (parseErrors > 0 || hardDuplicates > 0) {
  console.log(
    `Result: found ${hardDuplicates} duplicate group(s)` +
      (softWarnings ? `, ${softWarnings} title warning(s)` : '') +
      (parseErrors ? `, ${parseErrors} JSON error(s)` : '') +
      '. Review above and decide which entry to keep or drop.'
  );
  process.exit(1);
}

if (softWarnings > 0) {
  console.log(
    `Result: no duplicate IDs/URLs, ${softWarnings} possible duplicate title(s) to review.`
  );
  process.exit(0);
}

console.log('Result: none — no duplicates found.');
process.exit(0);
