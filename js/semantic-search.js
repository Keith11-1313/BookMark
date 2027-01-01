// semantic-search.js — Opt-in local browser semantic search via Transformers.js
// Loads lazily only when enabled in the Command Palette (zero cost on initial page load).
// Uses precomputed data/embeddings.json when present and embeds missing/local items on the fly.

const SemanticSearch = (() => {
  const TRANSFORMERS_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1';
  const MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
  const EMBEDDINGS_URL = 'data/embeddings.json';
  const PREF_KEY = 'bookmark_smart_search';
  const MIN_SCORE = 0.25;
  const MAX_RESULTS = 15;

  let enabled = false;
  try { enabled = localStorage.getItem(PREF_KEY) === '1'; } catch {}

  let extractor = null;
  let loadPromise = null;
  let indexPromise = null;
  let status = 'idle'; // idle | loading-model | indexing | ready | error
  let statusMessage = '';
  let progress = null; // 0..100 or null
  const listeners = new Set();

  // Map key: `${type}:${id}` -> Float32Array (unit-normalized)
  const vectors = new Map();
  let precomputedLoaded = false;

  function emit() {
    const snap = getState();
    listeners.forEach(fn => {
      try { fn(snap); } catch {}
    });
  }

  function setStatus(nextStatus, message = '', nextProgress = null) {
    status = nextStatus;
    statusMessage = message;
    progress = nextProgress;
    emit();
  }

  function getState() {
    return { enabled, status, message: statusMessage, progress, count: vectors.size };
  }

  function onStatus(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function isEnabled() { return enabled; }

  function setEnabled(next) {
    enabled = Boolean(next);
    try { localStorage.setItem(PREF_KEY, enabled ? '1' : '0'); } catch {}
    emit();
    return enabled;
  }

  function itemKey(type, id) {
    return `${type}:${id}`;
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

  function getAllItems() {
    const out = [];
    (Store.get('bookmarks') || []).forEach(item => out.push({ type: 'link', item }));
    (Store.get('notes') || []).forEach(item => out.push({ type: 'note', item }));
    (Store.get('slides') || []).forEach(item => out.push({ type: 'slides', item }));
    (Store.get('prompts') || []).forEach(item => out.push({ type: 'prompt', item }));
    return out;
  }

  function dotProduct(a, b) {
    const len = Math.min(a.length, b.length);
    let sum = 0;
    for (let i = 0; i < len; i++) sum += a[i] * b[i];
    return sum;
  }

  async function loadPrecomputed() {
    if (precomputedLoaded) return;
    precomputedLoaded = true;
    try {
      const res = await fetch(EMBEDDINGS_URL);
      if (!res.ok) return;
      const data = await res.json();
      if (!data || data.model !== MODEL_ID || !Array.isArray(data.items)) return;
      for (const entry of data.items) {
        if (entry && entry.type && entry.id && Array.isArray(entry.v)) {
          vectors.set(itemKey(entry.type, entry.id), new Float32Array(entry.v));
        }
      }
    } catch {
      // No precomputed embeddings available — fall back to browser indexing
    }
  }

  async function ensureModel() {
    if (extractor) return extractor;
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
      setStatus('loading-model', 'Loading local AI model… (~23 MB first time, cached)', 5);
      const { pipeline, env } = await import(TRANSFORMERS_CDN);
      if (env) env.allowLocalModels = false;

      const fileProgress = new Map();
      extractor = await pipeline('feature-extraction', MODEL_ID, {
        dtype: 'q8',
        progress_callback: info => {
          if (!info || info.status !== 'progress') return;
          if (typeof info.loaded === 'number' && typeof info.total === 'number' && info.total > 0) {
            fileProgress.set(info.file || 'model', { loaded: info.loaded, total: info.total });
            let loaded = 0;
            let total = 0;
            fileProgress.forEach(p => { loaded += p.loaded; total += p.total; });
            const pct = total > 0 ? Math.min(99, Math.max(5, Math.round((loaded / total) * 100))) : null;
            setStatus('loading-model', 'Downloading local AI model… (cached after first load)', pct);
          }
        }
      });
      return extractor;
    })();

    try {
      return await loadPromise;
    } catch (err) {
      loadPromise = null;
      extractor = null;
      setStatus('error', 'Could not load local AI model. Check connection or try again.', null);
      throw err;
    }
  }

  async function embedOne(text) {
    const fn = await ensureModel();
    const output = await fn(text, { pooling: 'mean', normalize: true });
    return new Float32Array(output.data);
  }

  async function ensureIndex() {
    if (indexPromise) return indexPromise;

    indexPromise = (async () => {
      await loadPrecomputed();
      await ensureModel();

      const all = getAllItems();
      const missing = all.filter(({ type, item }) => item && item.id && !vectors.has(itemKey(type, item.id)));

      if (missing.length > 0) {
        for (let i = 0; i < missing.length; i++) {
          const { type, item } = missing[i];
          const text = itemToText(type, item);
          if (!text) continue;
          const vec = await embedOne(text);
          vectors.set(itemKey(type, item.id), vec);

          // Update progress smoothly without flooding listeners
          if (i === 0 || i === missing.length - 1 || (i + 1) % 8 === 0) {
            const pct = Math.round(((i + 1) / missing.length) * 100);
            const label = missing.length > 20
              ? `Indexing library locally… ${i + 1}/${missing.length}`
              : `Indexing local items… ${i + 1}/${missing.length}`;
            setStatus('indexing', label, pct);
          }
        }
      }

      setStatus('ready', `Local AI ready · ${vectors.size} items indexed`, null);
    })();

    try {
      return await indexPromise;
    } catch (err) {
      indexPromise = null;
      throw err;
    }
  }

  async function warmup() {
    try {
      await ensureIndex();
      return true;
    } catch {
      return false;
    }
  }

  // Ensures any newly-created local items get indexed before searching
  async function syncMissingItems() {
    const all = getAllItems();
    const missing = all.filter(({ type, item }) => item && item.id && !vectors.has(itemKey(type, item.id)));
    if (!missing.length) return;
    for (const { type, item } of missing) {
      const text = itemToText(type, item);
      if (!text) continue;
      vectors.set(itemKey(type, item.id), await embedOne(text));
    }
    setStatus('ready', `Local AI ready · ${vectors.size} items indexed`, null);
  }

  async function search(query) {
    const q = String(query || '').trim();
    if (!q) return [];

    await ensureIndex();
    await syncMissingItems();

    const qVec = await embedOne(q);
    const all = getAllItems();
    const scored = [];

    for (const { type, item } of all) {
      if (!item || !item.id) continue;
      const vec = vectors.get(itemKey(type, item.id));
      if (!vec) continue;
      const score = dotProduct(qVec, vec);
      if (score >= MIN_SCORE) {
        scored.push({ type, item, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, MAX_RESULTS);
  }

  return {
    MODEL_ID,
    isEnabled,
    setEnabled,
    getState,
    onStatus,
    warmup,
    search,
    itemToText
  };
})();
