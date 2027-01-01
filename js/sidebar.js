// sidebar.js — Sidebar (desktop) + bottom nav (mobile)

const Sidebar = (() => {
  const GITHUB_REPO = 'https://github.com/Keith11-1313/BookMark';

  const NAV_ITEMS = [
    { route: 'dashboard', label: 'Home',       icon: 'layout-dashboard', shortcut: '1' },
    { route: 'links',     label: 'Bookmarks',  icon: 'bookmark',         shortcut: '2' },
    { route: 'notes',     label: 'Notes',      icon: 'notebook-pen',     shortcut: '3' },
    { route: 'slides',  label: 'Slides',   icon: 'asset',          shortcut: '4' },
    { route: 'prompts',   label: 'Prompts',    icon: 'sparkles',         shortcut: '5' },
  ];

  // Settings is in the footer, not the main nav, but still a route
  const BOTTOM_NAV_ITEMS = [
    ...NAV_ITEMS,
    { route: 'settings', label: 'Settings', icon: 'settings', shortcut: '6' },
  ];

  function init() {
    renderSidebar();
    renderBottomNav();
    setupCollapseToggle();
  }

  function renderSidebar() {
    const sidebar = document.getElementById('sidebar');
    sidebar.innerHTML = `
      <div class="sidebar-header">
        <div class="sidebar-logo">
          <img src="assets/icons/logo.png" alt="BookMark" width="28" height="28">
        </div>
        <span class="sidebar-brand">BookMark</span>
        <button class="sidebar-collapse-btn" id="sidebar-collapse-btn" aria-label="Collapse sidebar" data-tooltip="Collapse">
          ${Icons.svg('collapse', 16)}
        </button>
      </div>

      <button class="sidebar-search-btn" id="sidebar-search-btn" aria-label="Search everything">
        ${Icons.svg('search', 15)}
        <span>Search</span>
        <span class="sidebar-search-shortcut">Ctrl K</span>
      </button>

      <nav class="sidebar-nav" role="navigation" aria-label="Main navigation">
        <span class="nav-section-label">Browse</span>
        ${NAV_ITEMS.map(item => `
          <button class="nav-item" data-route="${item.route}" id="nav-${item.route}" aria-label="${item.label}">
            <span class="nav-item-icon">${Icons.route(item.route, 18)}</span>
            <span class="nav-item-label">${item.label}</span>
            <span class="nav-shortcut">${item.shortcut}</span>
          </button>
        `).join('')}
      </nav>

      <div class="sidebar-footer">
        <span class="nav-section-label" style="padding-top:var(--space-2)">System</span>
        <button class="sidebar-link" id="nav-settings" data-route="settings" aria-label="Settings">
          ${Icons.route('settings', 15)}
          <span>Settings</span>
        </button>
        <button class="sidebar-link" id="nav-privacy" aria-label="Privacy Notice">
          ${Icons.svg('shield', 15)}
          <span>Privacy</span>
        </button>
        <button class="sidebar-link" id="nav-terms" aria-label="Terms of Use">
          ${Icons.svg('docs', 15)}
          <span>Terms</span>
        </button>
        <a class="sidebar-link" href="${GITHUB_REPO}/issues/new?title=Site+Request:+&body=URL:%0ACategory:%0AWhy+this+should+be+added:%0A&labels=site-request" target="_blank" rel="noopener">
          ${Icons.svg('plus', 15)}
          <span>Request a Site</span>
        </a>
        <a class="sidebar-link" href="${GITHUB_REPO}" target="_blank" rel="noopener">
          ${Icons.svg('github', 15)}
          <span>GitHub</span>
        </a>
      </div>
    `;

    sidebar.querySelectorAll('.nav-item[data-route], .sidebar-link[data-route]').forEach(btn => {
      btn.addEventListener('click', () => App.navigate(btn.dataset.route));
    });

    sidebar.querySelector('#sidebar-search-btn').addEventListener('click', () => CommandPalette.open());
    sidebar.querySelector('#nav-privacy')?.addEventListener('click', () => Legal.open('privacy'));
    sidebar.querySelector('#nav-terms')?.addEventListener('click', () => Legal.open('terms'));
  }

  function renderBottomNav() {
    const nav = document.getElementById('bottom-nav');
    nav.innerHTML = `
      <div class="bottom-nav-items">
        ${BOTTOM_NAV_ITEMS.map(item => `
          <button class="bottom-nav-item" data-route="${item.route}" aria-label="${item.label}">
            ${Icons.route(item.route, 22)}
            <span class="bottom-nav-label">${item.label}</span>
          </button>
        `).join('')}
      </div>
    `;

    nav.querySelectorAll('.bottom-nav-item[data-route]').forEach(btn => {
      btn.addEventListener('click', () => App.navigate(btn.dataset.route));
    });
  }

  function setupCollapseToggle() {
    const btn     = document.getElementById('sidebar-collapse-btn');
    const sidebar = document.getElementById('sidebar');
    if (!btn) return;

    let saved = false;
    try { saved = localStorage.getItem('bookmark_sidebar_collapsed') === 'true'; } catch {}
    if (saved) sidebar.classList.add('collapsed');

    btn.addEventListener('click', () => {
      sidebar.classList.toggle('collapsed');
      try { localStorage.setItem('bookmark_sidebar_collapsed', sidebar.classList.contains('collapsed')); } catch {}
    });

    const logo = document.querySelector('.sidebar-logo');
    if (logo) {
      logo.addEventListener('click', () => {
        if (sidebar.classList.contains('collapsed')) {
          sidebar.classList.remove('collapsed');
          try { localStorage.setItem('bookmark_sidebar_collapsed', 'false'); } catch {}
        }
      });
      logo.style.cursor = 'pointer';
    }
  }

  function setActive(route) {
    document.querySelectorAll('.nav-item[data-route], .bottom-nav-item[data-route], .sidebar-link[data-route]').forEach(el => {
      el.classList.toggle('active', el.dataset.route === route);
      el.setAttribute('aria-current', el.dataset.route === route ? 'page' : 'false');
    });
  }

  return { init, setActive };
})();
