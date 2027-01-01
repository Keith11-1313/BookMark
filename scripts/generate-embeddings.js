#!/usr/bin/env node
/**
 * Precomputes semantic search embeddings for data/*.json into data/embeddings.json.
 * Uses @huggingface/transformers (installed ephemerally in CI or via npx/npm --no-save).
 * Keeps the static site repo free of package.json and node_modules.
 *
 * Usage (local):
 *   npm install --no-save @huggingface/transformers
 *   node scripts/generate-embeddings.js
 */

const fs = require('fs');
const path = require('path');

const MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const OUT_FILE = path.join(DATA_DIR, 'embeddings.json');

function readJson(filename) {
  const data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, filename), 'utf8'));
  if (!Array.isArray(data)) {
    throw new Error(`Expected data/${filename} to contain a JSON array`);
  }
  return data;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function itemToText(type, item) {
  if (!item) return '';
  if (type === 'link') {
    return [
      item.title,
      item.category,
      (item.tags || []).join(', '),
      item.notes,
      item.url
    ].filter(Boolean).join('. ');
  }
  if (type === 'prompt') {
    return [
      item.title,
      item.category,
      (item.tags || []).join(', '),
      String(item.body || '').slice(0, 600)
    ].filter(Boolean).join('. ');
  }
  if (type === 'note') {
    return [
      item.title,
      stripHtml(item.body).slice(0, 600)
    ].filter(Boolean).join('. ');
  }
  if (type === 'slides') {
    return [
      item.title,
      item.category,
      (item.tags || []).join(', '),
      item.description
    ].filter(Boolean).join('. ');
  }
  return String(item.title || '');
}

function roundVec(data) {
  const out = new Array(data.length);
  for (let i = 0; i < data.length; i++) {
    out[i] = Math.round(data[i] * 10000) / 10000;
  }
  return out;
}

async function main() {
  const { pipeline } = await import('@huggingface/transformers');
  console.log(`Loading model ${MODEL_ID} (q8)...`);
  const extractor = await pipeline('feature-extraction', MODEL_ID, { dtype: 'q8' });

  const sources = [
    { type: 'link', file: 'bookmarks.json' },
    { type: 'note', file: 'notes.json' },
    { type: 'slides', file: 'slides.json' },
    { type: 'prompt', file: 'prompts.json' }
  ];

  const items = [];
  for (const { type, file } of sources) {
    const rows = readJson(file);
    console.log(`Embedding ${rows.length} ${type} items from ${file}...`);
    for (const row of rows) {
      if (!row || !row.id) continue;
      const text = itemToText(type, row);
      if (!text) continue;
      const output = await extractor(text, { pooling: 'mean', normalize: true });
      items.push({ type, id: row.id, v: roundVec(output.data) });
    }
  }

  const dim = items.length ? items[0].v.length : 0;
  const payload = {
    model: MODEL_ID,
    dim,
    generatedAt: new Date().toISOString(),
    items
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(payload), 'utf8');
  const sizeKb = Math.round(fs.statSync(OUT_FILE).size / 1024);
  console.log(`Wrote ${OUT_FILE} (${items.length} items, ${dim}d, ${sizeKb} KB).`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
