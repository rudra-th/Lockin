/* Lockin — hash router. Views register themselves; the shell swaps them in. */

const routes = new Map();
let navEnterTimer = 0;

/* Detail screens have no tab of their own, so they name their own title. */
const DETAIL_TITLES = {
  '/progress': 'Progress',
  '/screen-time': 'Screen time',
  '/start': 'Welcome',
};

/* The five tab roots. Moving between them is a change of angle, not a new
   place, so it does not animate; anything else is a push. */
const TAB_ROOTS = new Set(['/home', '/schedule', '/focus', '/control', '/settings']);

export const Router = {
  current: null,

  /* How many in-app pushes sit above the entry the app started on. Every
     `go()` adds one, every back removes one, so hardware back knows when it
     may pop and when the app itself is the last thing left. */
  depth: 0,

  register(path, view) {
    routes.set(path, view); // view: { mount(el, params), unmount?(el) }
  },

  go(path) {
    /* location.hash carries the '#', so comparing it to a bare path was never
       true: tapping the tab you are already on pushed a history entry, and the
       back gesture then landed on the same screen once more. Compare the whole
       target, query included, so a section link still re-renders. */
    if (location.hash === `#${path}`) return;
    this.depth += 1;
    location.hash = path;
  },

  /* A redirect replaces the current entry instead of stacking on it, so the
     back gesture never lands on a screen that immediately redirects again. */
  replace(path) {
    if (location.hash === `#${path}`) return;
    location.replace(`#${path}`);
  },

  /* Back inside the app. Pops real history when there is any; a deep-linked
     screen falls back to its parent without growing the stack. */
  back(fallback = '/home') {
    if (this.depth > 0) {
      this.depth -= 1;
      history.back();
      return;
    }
    this.replace(fallback);
  },

  parse() {
    const raw = (location.hash || '#/home').replace(/^#\/?/, '');
    const [path, query] = raw.split('?');
    const params = {};
    for (const [k, v] of new URLSearchParams(query || '')) params[k] = v;
    return { path: '/' + (path || 'home'), params };
  },

  render() {
    const { path, params } = this.parse();
    const view = routes.get(path) || routes.get('/home');
    const host = document.getElementById('view');
    /* A tab-to-tab tap must arrive instantly; a push keeps the 200ms rise.
       `nav` is the persistent hint; `navEnter` is set only while a real
       route mount is animating, so in-place repaints never replay entrances. */
    const nav = this.path && TAB_ROOTS.has(this.path) && TAB_ROOTS.has(path)
      ? 'tab'
      : 'push';
    document.body.dataset.nav = nav;
    document.body.dataset.navEnter = nav;
    clearTimeout(navEnterTimer);
    navEnterTimer = setTimeout(() => { delete document.body.dataset.navEnter; }, 420);
    this.path = path;
    if (this.current?.unmount) this.current.unmount(host);
    host.textContent = '';
    this.current = view;
    view.mount(host, params);
    document.body.dataset.view = path.slice(1);
    host.scrollTop = 0;
    window.scrollTo(0, 0);
    this.announce(host, path);
  },

  /* A dedicated live region, plus focus on the new screen's heading. The
     heading is the better announcement when it exists; the live region covers
     screens that open with something other than an h1. */
  announce(host, path) {
    const status = document.getElementById('a11y-status');
    const tab = document.querySelector(`.tabbar button[data-nav="#${path}"]`);
    const name = tab?.getAttribute('aria-label')
      || tab?.querySelector('span')?.textContent
      || DETAIL_TITLES[path]
      || '';
    if (name) document.title = `${name} — Lockin`;

    const heading = host.querySelector('h1');
    if (heading) {
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
      if (status) status.textContent = '';
      return;
    }
    /* A view that renders outside #view (a resumed live session) may already
       have moved focus to its own heading. Do not talk over it. */
    const active = document.activeElement;
    if (active && /^H[1-6]$/.test(active.tagName)) {
      if (status) status.textContent = '';
      return;
    }
    if (status && name) status.textContent = `${name} screen`;
  },

  start() {
    addEventListener('hashchange', () => this.render());
    this.render();
  },
};
