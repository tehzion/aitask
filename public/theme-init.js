// Apply the persisted/system theme and locale before first paint.
// Loaded as a same-origin file because the production Content-Security-Policy
// (script-src 'self') blocks inline scripts.
(function () {
  try {
    var stored = window.localStorage.getItem('aitask-color-theme');
    var preference = stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
    var dark = preference === 'dark'
      || (preference === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    root.classList.toggle('dark', dark);
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.themePreference = preference;
    root.style.colorScheme = dark ? 'dark' : 'light';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#101618' : '#E5231B');
    // Apply the persisted/system locale before first paint so the document
    // language and title are correct for screen readers from the start.
    var savedLocale = window.localStorage.getItem('aitask:locale');
    var wantsZh = savedLocale === 'zh'
      || (savedLocale !== 'en' && (navigator.language || '').toLowerCase().indexOf('zh') === 0);
    if (wantsZh) {
      root.lang = 'zh-CN';
      root.dataset.locale = 'zh';
      document.title = 'AiTask - 营销代理任务管理';
    }
  } catch (error) {
    // Theme bootstrap is best-effort; the app re-applies it on mount.
  }
  // The first-load screen's Reload link keeps the whole address: following it
  // as a link would drop the part after "#", which a client's private link needs.
  document.addEventListener('click', function (event) {
    if (!event.target.closest || !event.target.closest('#boot a')) return;
    event.preventDefault();
    window.location.reload();
  });
})();
