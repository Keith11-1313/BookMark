// store.js — Data layer: read-only JSON + user CRUD via localStorage
//
// ID scheme per data type:
//   bookmarks  — curated: id = full URL string; user: id = "u_" + uuid
//   notes      — curated: sequential string; user: id = "u_" + uuid
//   slides     — curated: id = folder name under assets/slides/; user: id = "u_" + uuid
//   prompts    — curated: sequential string; user: id = "u_" + uuid
//
// localStorage keys:
//   user_bookmarks / user_notes / user_slides / user_prompts
//     — JSON arrays of user-created items (each has _isUser: true flag)
//   likes_bookmarks / likes_notes / likes_slides / likes_prompts
//     — arrays of liked item IDs
//   bm_note_<id>
//     — per-bookmark inline note overrides (managed by links.js)
//
// githubMeta: only present on bookmark entries that have real GitHub data.
// updatedAt on notes: used for sort + display; fallback to createdAt if absent.

const Store = (() => {
  const cache = {};       // merged (JSON + user) arrays per type
  const jsonCache = {};   // JSON-only, never mutated
  const PATHS = {
    bookmarks: 'data/bookmarks.json',
    notes:     'data/notes.json',
    slides:    'data/slides.json',
    prompts:   'data/prompts.json'
  };
  const USER_KEYS = {
    bookmarks: 'user_bookmarks',
    notes:     'user_notes',
    slides:    'user_slides',
    prompts:   'user_prompts'
  };

  // ── UUID helper ────────────────────────────────────────────
  function uuid() {
    // crypto.randomUUID available in all modern browsers
    if (crypto.randomUUID) return 'u_' + crypto.randomUUID();
    return 'u_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  // ── Schema validation / normalization ─────────────────────
  function isPlainObject(v) {
    return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  }

  function normalizeStringArray(v) {
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  }

  function normalizeItem(type, raw) {
    if (!isPlainObject(raw)) return null;
    if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
    const base = { ...raw };
    base.title = typeof raw.title === 'string' ? raw.title : '';
    if (type === 'bookmarks') {
      base.url = typeof raw.url === 'string' ? raw.url : '';
      base.notes = typeof raw.notes === 'string' ? raw.notes : '';
      base.tags = normalizeStringArray(raw.tags);
    } else if (type === 'notes') {
      base.body = typeof raw.body === 'string' ? raw.body : '';
      base.linkedBookmarks = normalizeStringArray(raw.linkedBookmarks);
    } else if (type === 'slides') {
      base.description = typeof raw.description === 'string' ? raw.description : '';
      base.images = normalizeStringArray(raw.images);
      base.tags = normalizeStringArray(raw.tags);
    } else if (type === 'prompts') {
      base.body = typeof raw.body === 'string' ? raw.body : '';
      base.tags = normalizeStringArray(raw.tags);
    }
    return base;
  }

  function normalizeCollection(type, raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const entry of raw) {
      const normalized = normalizeItem(type, entry);
      if (normalized) out.push(normalized);
    }
    return out;
  }

  // ── localStorage helpers ───────────────────────────────────
  // Distinguishes missing key (safe to write) from malformed/non-array/unreadable data (never overwrite).
  function readUserState(type) {
    let raw;
    try {
      raw = localStorage.getItem(USER_KEYS[type]);
    } catch {
      return { ok: false, items: [], reason: 'read-error' };
    }
    if (raw === null) {
      return { ok: true, items: [], reason: 'missing' };
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, items: [], reason: 'malformed-json' };
    }
    if (!Array.isArray(parsed)) {
      return { ok: false, items: [], reason: 'non-array' };
    }
    return { ok: true, items: normalizeCollection(type, parsed), reason: 'ok' };
  }

  function readUserItems(type) {
    return readUserState(type).items;
  }

  function writeUserItems(type, items) {
    try {
      localStorage.setItem(USER_KEYS[type], JSON.stringify(items));
      return true;
    } catch {
      return false;
    }
  }

  function mergeIntoCache(type) {
    cache[type] = [...(jsonCache[type] || []), ...readUserItems(type)];
  }

  // ── Load ───────────────────────────────────────────────────
  async function load(key) {
    if (!PATHS[key]) return [];
    if (jsonCache[key]) { mergeIntoCache(key); return cache[key]; }
    try {
      const res = await fetch(PATHS[key]);
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error('Invalid JSON schema: expected array');
      jsonCache[key] = normalizeCollection(key, data);
    } catch {
      // Do not cache empty array on failure so subsequent load() calls can retry
      delete jsonCache[key];
    }
    mergeIntoCache(key);
    return cache[key];
  }

  async function loadAll() {
    await Promise.all(Object.keys(PATHS).map(load));
    return cache;
  }

  // get() returns merged JSON + user items
  function get(key) { return cache[key] || []; }

  // getUserItems() returns only user-created items
  function getUserItems(type) { return readUserItems(type); }

  // ── User CRUD ──────────────────────────────────────────────

  // addUser — creates a new item, stamps it with _isUser:true, returns the new item (or null on storage error/corruption)
  function addUser(type, data) {
    const state = readUserState(type);
    if (!state.ok) return null;
    const now = new Date().toISOString();
    const raw = {
      ...(isPlainObject(data) ? data : {}),
      id: uuid(),
      _isUser: true,
      createdAt: now,
      updatedAt: now
    };
    const item = normalizeItem(type, raw);
    if (!item) return null;
    const items = state.items;
    items.unshift(item); // newest first
    if (!writeUserItems(type, items)) return null;
    mergeIntoCache(type);
    return item;
  }

  // updateUser — merges changes into an existing user item by id (returns null if missing or storage fails/corrupted)
  function updateUser(type, id, changes) {
    const state = readUserState(type);
    if (!state.ok) return null;
    const items = state.items;
    const idx = items.findIndex(i => i.id === id);
    if (idx < 0) return null;
    const safeChanges = isPlainObject(changes) ? changes : {};
    const merged = normalizeItem(type, { ...items[idx], ...safeChanges, id, _isUser: true, updatedAt: new Date().toISOString() });
    if (!merged) return null;
    items[idx] = merged;
    if (!writeUserItems(type, items)) return null;
    mergeIntoCache(type);
    if (typeof SemanticSearch !== 'undefined') SemanticSearch.invalidateItem?.(type, id);
    return items[idx];
  }

  // removeUser — removes a user item by id, returns true if removed
  function removeUser(type, id) {
    const state = readUserState(type);
    if (!state.ok) return false;
    const items = state.items;
    const filtered = items.filter(i => i.id !== id);
    if (filtered.length === items.length) return false;
    if (!writeUserItems(type, filtered)) return false;
    // Remove orphaned likes and inline bookmark note overrides (never overwrite corrupted likes)
    const likesState = readLikesState(type);
    if (likesState.ok && likesState.items.includes(id)) {
      try { localStorage.setItem('likes_' + type, JSON.stringify(likesState.items.filter(x => x !== id))); } catch {}
    }
    if (type === 'bookmarks') {
      try { localStorage.removeItem('bm_note_' + id); } catch {}
    }
    mergeIntoCache(type);
    if (typeof SemanticSearch !== 'undefined') SemanticSearch.invalidateItem?.(type, id);
    return true;
  }

  function getBookmarkEffectiveNotes(b) {
    if (!b || !b.id) return b?.notes || '';
    try {
      const override = localStorage.getItem('bm_note_' + b.id);
      return override !== null ? override : (b.notes || '');
    } catch {
      return b.notes || '';
    }
  }

  // ── Search ─────────────────────────────────────────────────
  function searchAll(query) {
    const q = query.toLowerCase();
    const results = [];

    (cache.bookmarks || []).filter(b =>
      (b.title || '').toLowerCase().includes(q) ||
      (b.url   || '').toLowerCase().includes(q) ||
      getBookmarkEffectiveNotes(b).toLowerCase().includes(q) ||
      (b.tags  || []).some(t => t.toLowerCase().includes(q))
    ).forEach(b => results.push({ type: 'link', item: b }));

    (cache.notes || []).filter(n =>
      (n.title || '').toLowerCase().includes(q) ||
      (n.body  || '').toLowerCase().includes(q)
    ).forEach(n => results.push({ type: 'note', item: n }));

    (cache.slides || []).filter(d =>
      (d.title    || '').toLowerCase().includes(q) ||
      (d.description || '').toLowerCase().includes(q) ||
      (d.category || '').toLowerCase().includes(q) ||
      (d.tags     || []).some(t => t.toLowerCase().includes(q))
    ).forEach(d => results.push({ type: 'slides', item: d }));

    (cache.prompts || []).filter(p =>
      (p.title    || '').toLowerCase().includes(q) ||
      (p.body     || '').toLowerCase().includes(q) ||
      (p.category || '').toLowerCase().includes(q) ||
      (p.tags     || []).some(t => t.toLowerCase().includes(q))
    ).forEach(p => results.push({ type: 'prompt', item: p }));

    return results;
  }

  // ── Spelling suggestions ("Did you mean") ─────────────────
  // opts.scope: array of types to pull candidate terms from, e.g. ['bookmarks','notes','prompts']
  function levDist(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = new Array(n + 1), curr = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      }
      [prev, curr] = [curr, prev];
    }
    return prev[n];
  }

  function suggestSpelling(query, opts = {}) {
    const q = (query || '').toLowerCase().trim();
    if (q.length < 3) return [];
    const types = opts.scope && opts.scope.length ? opts.scope : ['bookmarks', 'notes', 'slides', 'prompts'];
    const pool = new Set();
    types.forEach(t => {
      (cache[t] || []).forEach(item => {
        if (item.title) pool.add(item.title.toLowerCase());
        (item.tags || []).forEach(tag => pool.add(tag.toLowerCase()));
        if (item.category) pool.add(item.category.toLowerCase());
      });
    });
    const maxDist = Math.min(2, Math.max(1, Math.floor(q.length / 4)));
    const scored = [];
    pool.forEach(c => {
      if (c === q) return;
      if (c[0] !== q[0]) return;
      const d = levDist(q, c);
      if (d <= maxDist && Math.abs(c.length - q.length) <= maxDist) scored.push({ c, d });
    });
    scored.sort((x, y) => x.d - y.d || x.c.length - y.c.length);
    return scored.slice(0, 2).map(s => s.c);
  }

  // ── Related suggestions ("You might like") ────────────────
  // Returns existing item titles sharing meaningful words with the query.
  // Matching is token-based with 1-char typo tolerance; empty when unrelated.
  // opts.scope: array of store types.
  const STOPWORDS = new Set(['the','and','for','with','from','that','this','you','are','how','what','your','into','about','more','have','will','can','using','use','but','not','all']);

  function tokenMatches(token, word) {
    if (word === token) return true;
    if (word.includes(token) || token.includes(word)) return true;
    return levDist(token, word) <= 1;
  }

  function suggestRelated(query, opts = {}) {
    const q = (query || '').toLowerCase().trim();
    if (q.length < 2) return [];
    const types = opts.scope && opts.scope.length ? opts.scope : ['bookmarks', 'notes', 'slides', 'prompts'];
    const tokens = q.split(/[^a-z0-9]+/i).filter(t => t.length >= 3 && !STOPWORDS.has(t));
    if (!tokens.length) return [];
    const scored = [];
    types.forEach(t => {
      (cache[t] || []).forEach(item => {
        const title = (item.title || '').toLowerCase();
        if (!title) return;
        const hay = (title + ' ' + (item.tags || []).join(' ') + ' ' + (item.category || '')).toLowerCase();
        const words = hay.split(/[^a-z0-9]+/i).filter(Boolean);
        let score = 0;
        tokens.forEach(tok => {
          if (words.some(w => tokenMatches(tok, w))) score += 1;
        });
        if (score > 0) scored.push({ title: item.title, score });
      });
    });
    scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    return scored.slice(0, 4).map(s => s.title);
  }

  // ── Explore suggestions ("Would you like") ────────────────
  // Randomized sample of words already in the app (tags, categories, titles)
  // so every no-result search still offers fresh discovery options.
  function suggestExplore(query, opts = {}) {
    const q = (query || '').toLowerCase().trim();
    const types = opts.scope && opts.scope.length ? opts.scope : ['bookmarks', 'notes', 'slides', 'prompts'];
    const exclude = new Set(q.split(/[^a-z0-9]+/i).filter(Boolean));
    const pool = new Set();
    types.forEach(t => {
      (cache[t] || []).forEach(item => {
        (item.tags || []).forEach(tag => {
          const k = tag.toLowerCase();
          if (k.length >= 2 && !exclude.has(k)) pool.add(k);
        });
        if (item.category) {
          const k = item.category.toLowerCase();
          if (k.length >= 2 && !exclude.has(k)) pool.add(k);
        }
        String(item.title || '').split(/[^a-z0-9]+/i).forEach(w => {
          const k = w.toLowerCase();
          if (k.length >= 3 && !STOPWORDS.has(k) && !exclude.has(k)) pool.add(k);
        });
      });
    });
    const arr = [...pool];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr.slice(0, 4);
  }

  // ── Clear user data ────────────────────────────────────────
  // scope: 'likes' | 'bm_notes' | 'user' | 'cats' | 'all'
  // After clearing, re-merges cache from JSON so Store.get() returns clean data.
  function clearUserData(scope) {
    const doLikes  = scope === 'likes'    || scope === 'all';
    const doNotes  = scope === 'bm_notes' || scope === 'all';
    const doUser   = scope === 'user'     || scope === 'all';
    const doCats   = scope === 'cats'     || scope === 'all';

    if (doLikes) {
      ['bookmarks','notes','slides','prompts']
        .forEach(t => { try { localStorage.removeItem('likes_' + t); } catch {} });
    }
    if (doNotes) {
      try {
        Object.keys(localStorage)
          .filter(k => k.startsWith('bm_note_'))
          .forEach(k => {
            try { localStorage.removeItem(k); } catch {}
            if (typeof SemanticSearch !== 'undefined') {
              SemanticSearch.invalidateItem?.('bookmarks', k.slice('bm_note_'.length));
            }
          });
      } catch {}
    }
    if (doUser) {
      ['bookmarks','notes','slides','prompts'].forEach(t => {
        try { localStorage.removeItem('user_' + t); } catch {}
        mergeIntoCache(t);
      });
      if (typeof SemanticSearch !== 'undefined') SemanticSearch.pruneMissing?.();
    }
    if (doCats) {
      try { localStorage.removeItem('user_custom_cats'); } catch {}
    }
  }

  // ── Likes (localStorage, per-type) ─────────────────────────
  function readLikesState(type) {
    let raw;
    try {
      raw = localStorage.getItem('likes_' + type);
    } catch {
      return { ok: false, items: [] };
    }
    if (raw === null) return { ok: true, items: [] };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, items: [] };
    }
    if (!Array.isArray(parsed)) return { ok: false, items: [] };
    return { ok: true, items: normalizeStringArray(parsed) };
  }

  function getLikes(type) {
    return readLikesState(type).items;
  }

  function isLiked(type, id) { return getLikes(type).includes(id); }

  function toggleLike(type, id) {
    const state = readLikesState(type);
    if (!state.ok) return false;
    const likes = state.items;
    const idx = likes.indexOf(id);
    if (idx >= 0) likes.splice(idx, 1); else likes.push(id);
    try {
      localStorage.setItem('likes_' + type, JSON.stringify(likes));
      return idx < 0;
    } catch {
      return idx >= 0;
    }
  }

  function getLiked(type) {
    const likes = getLikes(type);
    return (cache[type] || []).filter(item => likes.includes(item.id));
  }

  return {
    load, loadAll, get, getUserItems,
    addUser, updateUser, removeUser,
    searchAll, suggestSpelling, suggestRelated, suggestExplore,
    isLiked, toggleLike, getLiked,
    clearUserData
  };
})();
