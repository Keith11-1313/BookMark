#!/usr/bin/env node
/**
 * Regenerates llms-full.txt from data/*.json.
 * Zero dependencies — runs identically locally and in GitHub Actions.
 *
 * Usage:
 *   node scripts/generate-llms-full.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const OUT_FILE = path.join(ROOT, 'llms-full.txt');
const SUMMARY_FILE = path.join(ROOT, 'llms.txt');
const BASE_URL = 'https://keith11-1313.github.io/BookMark';

function readJson(filename) {
  const filePath = path.join(DATA_DIR, filename);
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(data)) {
    throw new Error(`Expected data/${filename} to contain a JSON array`);
  }
  return data;
}

function decodeEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function htmlToPlainText(html) {
  if (!html || typeof html !== 'string') return '';

  let text = html;

  // Preserve <pre><code> blocks cleanly
  text = text.replace(/<pre[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_, code) => {
    return `\n\n\`\`\`\n${decodeEntities(code.trim())}\n\`\`\`\n\n`;
  });
  text = text.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, code) => {
    return `\n\n\`\`\`\n${decodeEntities(code.trim())}\n\`\`\`\n\n`;
  });

  // Inline code
  text = text.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_, code) => {
    return `\`${decodeEntities(code)}\``;
  });

  // List items
  text = text.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, item) => {
    return `- ${item.trim()}\n`;
  });

  // Line breaks and block boundaries
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(p|div|h[1-6]|ul|ol|blockquote)>/gi, '\n\n');

  // Strip remaining HTML tags
  text = text.replace(/<[^>]+>/g, '');

  // Decode entities and normalize excessive blank lines
  text = decodeEntities(text)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}

const bookmarks = readJson('bookmarks.json');
const prompts = readJson('prompts.json');
const notes = readJson('notes.json');
const slides = readJson('slides.json');

const lines = [];

// Header
lines.push('# BookMark — Complete Curated Directory');
lines.push('');
lines.push('> Full machine-readable dump of every curated item in BookMark,');
lines.push('> a static directory of developer bookmarks, notes, AI prompts, and slide decks.');
lines.push('> Source files: data/bookmarks.json, data/notes.json, data/prompts.json, data/slides.json.');
lines.push(`> App: ${BASE_URL}/ — Summary: ${BASE_URL}/llms.txt`);
lines.push('');

// Bookmarks grouped by category (alphabetical)
lines.push(`## Bookmarks (${bookmarks.length})`);
lines.push('');

const byCategory = new Map();
for (const b of bookmarks) {
  const cat = b.category || 'Uncategorized';
  if (!byCategory.has(cat)) byCategory.set(cat, []);
  byCategory.get(cat).push(b);
}

const sortedCategories = [...byCategory.keys()].sort((a, b) => a.localeCompare(b));
for (const cat of sortedCategories) {
  const items = byCategory.get(cat);
  lines.push(`### ${cat} (${items.length})`);
  lines.push('');
  for (const b of items) {
    lines.push(`- [${b.title}](${b.url})`);
    if (b.notes) lines.push(`  ${b.notes.trim()}`);
    if (Array.isArray(b.tags) && b.tags.length > 0) {
      lines.push(`  Tags: ${b.tags.join(', ')}`);
    }
    lines.push('');
  }
}

// Prompts
lines.push(`## Prompts (${prompts.length})`);
lines.push('');
for (const p of prompts) {
  lines.push(`### ${p.title}`);
  if (p.category) lines.push(`Category: ${p.category}`);
  if (Array.isArray(p.tags) && p.tags.length > 0) {
    lines.push(`Tags: ${p.tags.join(', ')}`);
  }
  lines.push('');
  lines.push((p.body || '').trim());
  lines.push('');
}

// Notes
lines.push(`## Notes (${notes.length})`);
lines.push('');
for (const n of notes) {
  lines.push(`### ${n.title}`);
  lines.push('');
  lines.push(htmlToPlainText(n.body));
  lines.push('');
}

// Slide decks
lines.push(`## Slide decks (${slides.length})`);
lines.push('');
for (const s of slides) {
  lines.push(`### ${s.title}`);
  if (s.description) lines.push(s.description.trim());
  if (s.category) lines.push(`Category: ${s.category}`);
  if (Array.isArray(s.tags) && s.tags.length > 0) {
    lines.push(`Tags: ${s.tags.join(', ')}`);
  }
  if (Array.isArray(s.images)) {
    for (const img of s.images) {
      const cleanPath = String(img).replace(/^\/+/, '');
      lines.push(`- Slide: ${BASE_URL}/${cleanPath}`);
    }
  }
  lines.push('');
}

fs.writeFileSync(OUT_FILE, lines.join('\n').trimEnd() + '\n', 'utf8');

if (fs.existsSync(SUMMARY_FILE)) {
  const summary = fs.readFileSync(SUMMARY_FILE, 'utf8');
  const updatedSummary = summary.replace(
    /^- Full content dump \([^)]*\):/m,
    `- Full content dump (${bookmarks.length} bookmarks, ${prompts.length} prompts, ${notes.length} notes, ${slides.length} slide decks):`
  );
  if (updatedSummary !== summary) {
    fs.writeFileSync(SUMMARY_FILE, updatedSummary, 'utf8');
  }
}

console.log(
  `Generated llms-full.txt and updated llms.txt (${bookmarks.length} bookmarks, ${prompts.length} prompts, ${notes.length} notes, ${slides.length} slide decks).`
);
