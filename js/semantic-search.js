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
  // Text snapshot for locally embedded items (prevents re-embedding untouched curated items)
  const vectorTexts = new Map();
  let precomputedLoaded = false;

  const VALID_TYPES = new Set(['link', 'note', 'slides', 'prompt']);
  const STORE_TYPE_MAP = {
    bookmarks: 'link',
    notes: 'note',
    slides: 'slides',
    prompts: 'prompt',
    link: 'link',
    note: 'note',
    prompt: 'prompt'
  };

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

  function normalizeType(type) {
    return STORE_TYPE_MAP[type] || type;
  }

  function getBookmarkNoteOverride(id) {
    try { return localStorage.getItem('bm_note_' + id); }
    catch { return null; }
  }

  function refreshReadyStatus() {
    if (status === 'ready') {
      setStatus('ready', `Local AI ready · ${vectors.size} items indexed`, null);
    }
  }

  // Removes cached vector for a single item so the next search re-embeds if it still exists
  function invalidateItem(type, id) {
    if (!type || id == null || id === '') return false;
    const key = itemKey(normalizeType(type), id);
    vectorTexts.delete(key);
    const removed = vectors.delete(key);
    if (removed) refreshReadyStatus();
    return removed;
  }

  // Removes vectors whose items no longer exist in Store
  function pruneMissing() {
    const validKeys = new Set();
    for (const { type, item } of getAllItems()) {
      if (item && item.id) validKeys.add(itemKey(type, item.id));
    }
    let removed = 0;
    for (const key of [...vectors.keys()]) {
      if (!validKeys.has(key)) {
        vectors.delete(key);
        vectorTexts.delete(key);
        removed += 1;
      }
    }
    if (removed > 0) refreshReadyStatus();
    return removed;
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
      const override = item.id ? getBookmarkNoteOverride(item.id) : null;
      const notes = override !== null ? override : item.notes;
      return [
        item.title,
        item.category,
        (item.tags || []).join(', '),
        notes,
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

  function isValidVector(vec, expectedDim) {
    if (!Array.isArray(vec) || vec.length !== expectedDim) return false;
    for (let i = 0; i < vec.length; i++) {
      if (typeof vec[i] !== 'number' || !Number.isFinite(vec[i])) return false;
    }
    return true;
  }

  function dotProduct(a, b) {
    if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
    return Number.isFinite(sum) ? sum : 0;
  }

  async function loadPrecomputed() {
    if (precomputedLoaded) return true;
    try {
      const res = await fetch(EMBEDDINGS_URL);
      if (!res.ok) return false;
      const data = await res.json();
      if (
        !data ||
        typeof data !== 'object' ||
        data.model !== MODEL_ID ||
        !Number.isInteger(data.dim) ||
        data.dim <= 0 ||
        !Array.isArray(data.items)
      ) {
        return false;
      }
      for (const entry of data.items) {
        if (
          entry &&
          typeof entry === 'object' &&
          VALID_TYPES.has(entry.type) &&
          typeof entry.id === 'string' &&
          entry.id.trim() !== '' &&
          isValidVector(entry.v, data.dim)
        ) {
          vectors.set(itemKey(entry.type, entry.id), new Float32Array(entry.v));
        }
      }
      precomputedLoaded = true;
      return true;
    } catch {
      // No precomputed embeddings available — allow retry and fall back to browser indexing
      return false;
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
          const key = itemKey(type, item.id);
          vectors.set(key, vec);
          vectorTexts.set(key, text);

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

  // Ensures newly-created or edited local items are embedded and deleted items are pruned
  async function syncMissingItems() {
    const pruned = pruneMissing();
    const all = getAllItems();
    const stale = all.filter(({ type, item }) => {
      if (!item || !item.id) return false;
      const key = itemKey(type, item.id);
      if (!vectors.has(key)) return true;
      // Only check text drift for locally embedded items so curated precomputed vectors stay intact
      if (vectorTexts.has(key)) {
        return vectorTexts.get(key) !== itemToText(type, item);
      }
      return false;
    });
    if (!stale.length) {
      if (pruned > 0) refreshReadyStatus();
      return;
    }
    for (const { type, item } of stale) {
      const key = itemKey(type, item.id);
      const text = itemToText(type, item);
      if (!text) {
        vectors.delete(key);
        vectorTexts.delete(key);
        continue;
      }
      vectors.set(key, await embedOne(text));
      vectorTexts.set(key, text);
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
    invalidateItem,
    pruneMissing,
    itemToText
  };
})();
