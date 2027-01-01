// command-palette.js — Ctrl+K global search (+ opt-in local AI semantic search)

const CommandPalette = (() => {
  let isOpen_ = false;
  let focusedIndex = -1;
  let semanticTimer = null;
  let activeSearchSeq = 0;
  let lastFocusedEl = null;

  function init() {
    const backdrop = document.getElementById('command-palette-backdrop');
    const input = document.getElementById('palette-input');
    const aiToggle = document.getElementById('palette-ai-toggle');

    backdrop.addEventListener('click', e => { if (e.target === backdrop) close(); });
    input.addEventListener('input', () => handleInput(input.value));
    input.addEventListener('keydown', handleKeydown);

    if (aiToggle && typeof SemanticSearch !== 'undefined') {
      syncAiToggle();
      aiToggle.addEventListener('click', () => {
        const next = SemanticSearch.setEnabled(!SemanticSearch.isEnabled());
        syncAiToggle();
        updateAiStatus(SemanticSearch.getState());
        if (next) {
          SemanticSearch.warmup().then(ok => {
            if (ok && isOpen_ && input.value.trim()) {
              scheduleSemanticSearch(input.value);
            }
          });
        }
        renderResults(input.value);
        input.focus();
      });

      SemanticSearch.onStatus(state => {
        if (!isOpen_) return;
        updateAiStatus(state);
      });
    }
  }

  function syncAiToggle() {
    const aiToggle = document.getElementById('palette-ai-toggle');
    if (!aiToggle || typeof SemanticSearch === 'undefined') return;
    const on = SemanticSearch.isEnabled();
    aiToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    aiToggle.classList.toggle('active', on);
  }

  function updateAiStatus(state) {
    const bar = document.getElementById('palette-ai-status');
    const text = document.getElementById('palette-ai-status-text');
    const progressWrap = document.getElementById('palette-ai-progress');
    const progressBar = document.getElementById('palette-ai-progress-bar');
    if (!bar || !text) return;

    if (!state || !state.enabled) {
      bar.hidden = true;
      return;
    }

    bar.hidden = false;
    bar.classList.toggle('is-error', state.status === 'error');
    bar.classList.toggle('is-ready', state.status === 'ready');

    if (state.status === 'ready') {
      text.textContent = state.message || 'Local AI ready · searches by meaning';
    } else if (state.status === 'loading-model' || state.status === 'indexing') {
      text.textContent = state.message || 'Preparing local AI…';
    } else if (state.status === 'error') {
      text.textContent = state.message || 'Local AI unavailable';
    } else {
      text.textContent = 'Local AI enabled · starting…';
    }

    if (progressWrap && progressBar) {
      const showPct = typeof state.progress === 'number' && (state.status === 'loading-model' || state.status === 'indexing');
      progressWrap.hidden = !showPct;
      if (showPct) progressBar.style.width = `${state.progress}%`;
    }
  }

  function open() {
    const backdrop = document.getElementById('command-palette-backdrop');
    const input = document.getElementById('palette-input');
    lastFocusedEl = document.activeElement;
    backdrop.classList.add('open');
    isOpen_ = true;
    input.value = '';
    input.setAttribute('aria-expanded', 'true');
    input.removeAttribute('aria-activedescendant');
    focusedIndex = -1;
    if (typeof SemanticSearch !== 'undefined') {
      syncAiToggle();
      updateAiStatus(SemanticSearch.getState());
      if (SemanticSearch.isEnabled()) {
        SemanticSearch.warmup();
      }
    }
    renderResults('');
    setTimeout(() => input.focus(), 50);
  }

  function close() {
    const backdrop = document.getElementById('command-palette-backdrop');
    const input = document.getElementById('palette-input');
    backdrop.classList.remove('open');
    input?.setAttribute('aria-expanded', 'false');
    input?.removeAttribute('aria-activedescendant');
    isOpen_ = false;
    clearTimeout(semanticTimer);
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      lastFocusedEl.focus();
    }
    lastFocusedEl = null;
  }

  function isOpen() { return isOpen_; }

  function handleInput(value) {
    focusedIndex = -1;
    activeSearchSeq += 1;
    renderResults(value);
    if (typeof SemanticSearch !== 'undefined' && SemanticSearch.isEnabled() && value.trim()) {
      scheduleSemanticSearch(value);
    } else {
      clearTimeout(semanticTimer);
    }
  }

  function scheduleSemanticSearch(rawQuery) {
    clearTimeout(semanticTimer);
    const seq = ++activeSearchSeq;
    const q = rawQuery.trim();
    if (!q) return;

    semanticTimer = setTimeout(async () => {
      try {
        const semanticResults = await SemanticSearch.search(q);
        if (!isOpen_ || seq !== activeSearchSeq) return;
        const keywordResults = Store.searchAll(q);
        renderMergedResults(q, keywordResults, semanticResults);
      } catch {
        // Error state already surfaced via status bar
      }
    }, 180);
  }

  function renderResults(query) {
    const container = document.getElementById('palette-results');
    const q = query.trim();
    if (!q) {
      const hint = (typeof SemanticSearch !== 'undefined' && SemanticSearch.isEnabled())
        ? 'Search by meaning or keywords…'
        : 'Search bookmarks, notes, prompts, slides…';
      container.innerHTML = `<div class="palette-empty">${Icons.svg('search', 24)}<p>${hint}</p></div>`;
      return;
    }

    const results = Store.searchAll(q);
    if (!results.length) {
      renderEmptyState(container, q, false);
      return;
    }

    renderItems(container, results.slice(0, 20));
  }

  function renderMergedResults(q, keywordResults, semanticResults) {
    const container = document.getElementById('palette-results');
    const seen = new Set(keywordResults.map(r => `${r.type}:${r.item.id}`));
    const merged = [...keywordResults];

    for (const s of semanticResults) {
      const key = `${s.type}:${s.item.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push({ ...s, _semantic: true });
      }
    }

    if (!merged.length) {
      renderEmptyState(container, q, true);
      return;
    }

    renderItems(container, merged.slice(0, 20));
  }

  function renderEmptyState(container, q, aiTried) {
    const sugg = Store.suggestSpelling(q);
    let did = '';
    if (sugg.length) did += `<div class="did-mean">Did you mean ${sugg.map(s => `<button type="button" class="did-mean-btn" data-suggest="${App.escapeAttr(s)}">${App.escapeHtml(s)}</button>`).join('')}?</div>`;
    let relatedHtml = '', exploreHtml = '';
    const related = Store.suggestRelated(q);
    if (related.length) relatedHtml = `<div class="did-mean">You might like ${related.map(s => `<button type="button" class="did-mean-btn did-mean-related" data-suggest="${App.escapeAttr(s)}">${App.escapeHtml(s)}</button>`).join('')}</div>`;
    const explore = Store.suggestExplore(q);
    if (explore.length) exploreHtml = `<div class="did-mean">Would you like ${explore.map(s => `<button type="button" class="did-mean-btn did-mean-explore" data-suggest="${App.escapeAttr(s)}">${App.escapeHtml(s)}</button>`).join('')}</div>`;
    if (relatedHtml && exploreHtml) did += relatedHtml + '<div class="did-mean-sep">or</div>' + exploreHtml;
    else did += relatedHtml + exploreHtml;

    const showTryAi = !aiTried && typeof SemanticSearch !== 'undefined' && !SemanticSearch.isEnabled();
    const tryAiBtn = showTryAi
      ? `<button type="button" class="palette-add palette-try-ai" data-try-ai="1">${Icons.svg('sparkles', 14)} Try local AI semantic search</button>`
      : '';

    const type = SmartAdd.classify(q);
    const smart = type ? `<button type="button" class="palette-add" data-smart-add="${type}">${Icons.svg(type === 'bookmark' ? 'bookmark' : type === 'prompt' ? 'sparkles' : 'notebook', 14)} ${SmartAdd.label(type)}: "${App.escapeHtml(q)}"</button>` : '';
    container.innerHTML = `<div class="palette-empty">${did}${tryAiBtn}${smart}</div>`;

    container.querySelectorAll('.did-mean-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = document.getElementById('palette-input');
        input.value = btn.dataset.suggest;
        handleInput(input.value);
      });
    });
    container.querySelector('[data-try-ai]')?.addEventListener('click', () => {
      const input = document.getElementById('palette-input');
      SemanticSearch.setEnabled(true);
      syncAiToggle();
      updateAiStatus(SemanticSearch.getState());
      SemanticSearch.warmup().then(ok => {
        if (ok && isOpen_ && input.value.trim()) scheduleSemanticSearch(input.value);
      });
      input.focus();
    });
    container.querySelector('[data-smart-add]')?.addEventListener('click', () => {
      close();
      SmartAdd.routeTo(type, q);
    });
  }

  function renderItems(container, list) {
    const routes = { link: 'links', note: 'notes', slides: 'slides', prompt: 'prompts' };

    container.innerHTML = list.map((r, i) => {
      const item = r.item;
      const isLink = r.type === 'link';
      const url = isLink ? App.safeUrl(item.url, '') : '';
      const favicon = isLink && item.favicon ? App.safeImageUrl(item.favicon, '') : '';
      const iconHtml = favicon
        ? `<img src="${App.escapeAttr(favicon)}" width="16" height="16" style="border-radius:2px" onerror="this.style.display='none'">`
        : Icons.type(r.type, 16);
      const aiBadge = r._semantic
        ? `<span class="palette-item-score" title="Local AI semantic match">${Math.round(r.score * 100)}% AI</span>`
        : '';
      return `
        <button class="palette-item${i === focusedIndex ? ' focused' : ''}" id="palette-opt-${i}" role="option" aria-selected="${i === focusedIndex ? 'true' : 'false'}" data-route="${routes[r.type]}" data-type="${r.type}" data-url="${App.escapeAttr(url)}" data-id="${App.escapeAttr(item.id)}" data-i="${i}">
          <div class="palette-item-icon">${iconHtml}</div>
          <div class="palette-item-body">
            <div class="palette-item-title">${App.escapeHtml(item.title || 'Untitled')}</div>
            <div class="palette-item-sub">${App.escapeHtml(item.category || item.language || r.type)}</div>
          </div>
          ${aiBadge}
          <span class="palette-item-type">${r.type}</span>
        </button>`;
    }).join('');

    container.querySelectorAll('.palette-item').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.dataset.type === 'link' && btn.dataset.id) {
          App.navigate('links');
          setTimeout(() => Links.reveal?.(btn.dataset.id), 120);
        } else {
          App.navigate(btn.dataset.route);
        }
        close();
      });
    });
  }

  function updateFocusedOption(items) {
    const input = document.getElementById('palette-input');
    items.forEach((el, i) => {
      const isActive = i === focusedIndex;
      el.classList.toggle('focused', isActive);
      el.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    const active = items[focusedIndex];
    if (active && active.id) {
      input?.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({ block: 'nearest' });
    } else {
      input?.removeAttribute('aria-activedescendant');
    }
  }

  function handleKeydown(e) {
    const items = document.querySelectorAll('.palette-item');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!items.length) return;
      focusedIndex = Math.min(focusedIndex + 1, items.length - 1);
      updateFocusedOption(items);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      focusedIndex = Math.max(focusedIndex - 1, 0);
      updateFocusedOption(items);
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (!items.length) return;
      focusedIndex = 0;
      updateFocusedOption(items);
    } else if (e.key === 'End') {
      e.preventDefault();
      if (!items.length) return;
      focusedIndex = items.length - 1;
      updateFocusedOption(items);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (focusedIndex >= 0 && items[focusedIndex]) items[focusedIndex].click();
    }
  }

  return { init, open, close, isOpen };
})();
