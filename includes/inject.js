/**
 * Shared Header/Footer Injection
 * Loads common nav and footer from includes/ directory
 */

(function() {
    'use strict';

    const SUPPORT_URL = 'https://t.me/bitcoinubuntu';

    /**
     * Screen effects (the footer switch): the screen's texture, the shadow
     * under pixel type, and the country map's build. Off puts .fx-off on <html>,
     * and the choice is remembered in this browser. Storage can be blocked
     * (private windows, strict settings), so every read and write is guarded
     * and the default is on. Applied straight away, before the includes load.
     */
    const FX_KEY = 'pb-screen-effects';
    let fxSaved = null;
    try { fxSaved = localStorage.getItem(FX_KEY); } catch (e) { /* default: on */ }
    if (fxSaved === 'off') document.documentElement.classList.add('fx-off');

    function showFx(on) {
        document.querySelectorAll('.fx-toggle').forEach(button => {
            button.setAttribute('aria-checked', String(on));
            const state = button.querySelector('.fx-state');
            if (state) state.textContent = on ? 'on' : 'off';
        });
    }

    function setFx(on) {
        document.documentElement.classList.toggle('fx-off', !on);
        try {
            if (on) localStorage.removeItem(FX_KEY);
            else localStorage.setItem(FX_KEY, 'off');
        } catch (e) { /* works for this visit, just not remembered */ }
        showFx(on);
        // The country map (country-map.js) listens, to stand its towers up at once
        document.dispatchEvent(new CustomEvent('pb:fx', { detail: { on } }));
    }

    /**
     * Light or dark (the header switch). Light is the default; dark, once
     * chosen, is kept in this browser and applied before the first paint by
     * a snippet in each page's <head>. Choosing light again clears it. The
     * browser's own bar colour (theme-color) follows too.
     */
    const THEME_KEY = 'pb-theme';
    const themeNow = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

    function showTheme() {
        const root = document.documentElement;
        const dark = themeNow() === 'dark';
        document.querySelectorAll('.theme-toggle').forEach(button => {
            button.setAttribute('aria-pressed', String(dark));
            button.title = dark ? 'Switch to light' : 'Switch to dark';
        });
        // The browser's bar takes the page's colour, the glass or the olive
        const night = getComputedStyle(root).getPropertyValue('--night').trim();
        if (night) document.querySelectorAll('meta[name="theme-color"]').forEach(meta => meta.setAttribute('content', night));
    }

    function setTheme(mode) {
        const root = document.documentElement;
        try {
            if (mode === 'dark') localStorage.setItem(THEME_KEY, 'dark');
            else localStorage.removeItem(THEME_KEY);
        } catch (e) { /* works for this visit, just not remembered */ }
        if (mode === 'dark') root.dataset.theme = 'dark';
        else delete root.dataset.theme;
        showTheme();
        // The country map (country-map.js) listens, to redraw in the new colours
        document.dispatchEvent(new CustomEvent('pb:theme', { detail: { mode } }));
    }

    function setupTheme(nav) {
        const button = nav && nav.querySelector('.theme-toggle');
        if (!button) return;
        showTheme();
        button.addEventListener('click', () => setTheme(themeNow() === 'dark' ? 'light' : 'dark'));
    }

    function setupFx(footer) {
        const button = footer && footer.querySelector('.fx-toggle');
        if (!button) return;
        showFx(!document.documentElement.classList.contains('fx-off'));
        button.addEventListener('click', () => setFx(document.documentElement.classList.contains('fx-off')));
    }

    /**
     * Load and inject navigation
     */
    async function loadNav() {
        const navContainer = document.getElementById('site-nav');
        if (!navContainer) return;

        try {
            const response = await fetch('includes/nav.html');
            const html = await response.text();
            navContainer.innerHTML = html;

            // Highlight current page
            highlightCurrentPage();

            // On a page with a parent, the wordmark goes back there
            setupBack(navContainer.querySelector('.site-nav .brand-wrap'));
            setupJumpBack(navContainer.querySelector('.site-nav .brand-wrap'));

            // Phone menu button
            setupMenu(navContainer.querySelector('.site-nav'));

            // Wordmark or bot head only, whichever fits beside Menu
            setupBrandFit(navContainer.querySelector('.site-nav'));

            // Light or dark switch
            setupTheme(navContainer.querySelector('.site-nav'));
        } catch (error) {
            console.error('Failed to load navigation:', error);
        }
    }

    /**
     * Load and inject footer
     */
    async function loadFooter() {
        const footerContainer = document.getElementById('site-footer');
        if (!footerContainer) return;

        try {
            const response = await fetch('includes/footer.html');
            const html = await response.text();
            footerContainer.innerHTML = html;
            setupFx(footerContainer);

            // Update timestamp for all pages. Not awaited: includesLoaded
            // would otherwise wait on a whole stats.json download, and pages
            // that wait for includesLoaded could not start their own data
            updateTimestamp();
        } catch (error) {
            console.error('Failed to load footer:', error);
        }
    }

    /**
     * Update the timestamp in footer with latest stats data
     */
    async function updateTimestamp() {
        const updatedElement = document.getElementById('updated');
        if (!updatedElement) return;

        try {
            // Fetch the latest stats to get generated_at timestamp.
            // Cache-bust: without it the browser serves a stale stats.json and the
            // footer reports an old "Data updated" time on every page.
            //
            // The export regenerates this file every 5 minutes on the VPS. The
            // copy in this repo is only refreshed twice daily, because it is the
            // fallback rather than the live source - so the timestamp shown
            // depends on which one fetchLiveData reached.
            // Use fetchLiveData when the page has loaded data-source.js - it
            // prefers the VPS (regenerated every 5 min) and falls back to this
            // repo's twice-daily copy, so the footer shows the freshest
            // timestamp available. Otherwise fetch same-origin as before.
            //
            // inject.js is loaded by ELEVEN pages, most of which have no reason to
            // pull in data-source.js. Shared code must not assume an optional
            // dependency is present, or adding one here silently breaks the footer
            // everywhere else.
            const stats = (typeof fetchLiveData === 'function')
                ? await fetchLiveData('stats.json')
                : await (await fetch('stats.json?t=' + Date.now())).json();

            if (stats && stats.generated_at) {
                updatedElement.textContent = new Date(stats.generated_at).toLocaleString('en-GB', { timeZone: 'UTC' }) + ' UTC';
            }
        } catch (error) {
            console.error('Failed to update timestamp:', error);
            // Leave as "--" if we can't fetch stats
        }
    }

    /**
     * Highlight the current page in navigation
     */
    function highlightCurrentPage() {
        const currentPage = getCurrentPage();
        const links = document.querySelectorAll('nav a[data-page]');

        links.forEach(link => {
            const page = link.getAttribute('data-page');
            if (page === currentPage) {
                link.classList.add('current');
                link.setAttribute('aria-current', 'page');
            }
        });
    }

    /**
     * The wordmark's link goes home, except on the pages people reach from
     * elsewhere on the site (a profile, a merchant, a finished epoch, the
     * directory or tracker opened filtered, About and the other footer pages;
     * see DRILLDOWNS and ASIDES). There
     * it shows the back arrow in place of the bot head and goes back where
     * the visitor came from, or, arriving from outside the site, to the
     * page's parent below. It says where it goes (aria-label, and a tooltip).
     * Pages are matched by name, with or without ".html".
     */
    const PARENTS = {
        'profile': () => ({ href: 'members.html', label: 'Back to the directory' }),
        'profile-edit': () => {
            const id = new URLSearchParams(location.search).get('id');
            return id
                ? { href: 'profile.html?id=' + encodeURIComponent(id), label: 'Back to the profile' }
                : { href: 'members.html', label: 'Back to the directory' };
        },
        'merchant-profile': () => ({ href: 'merchants.html', label: 'Back to the merchants' }),
        'epoch4': () => ({ href: 'archive.html', label: 'Back to the archive' }),
        'epoch5': () => ({ href: 'archive.html', label: 'Back to the archive' }),
        'epoch6': () => ({ href: 'archive.html', label: 'Back to the archive' })
    };

    // Top-level pages that another page can open at one part of them: the
    // directory for one country, its merchants for one epoch, the tracker for
    // one project (a query string), the archive at one epoch or its rules, the
    // guidelines at "New to PoWBoT?" (a #section). Opened that way from a page
    // of this site, they're a
    // drill-down and get the back arrow too. Plain, or arriving from outside,
    // they keep the bot head.
    const DRILLDOWNS = ['members', 'merchants', 'tracker', 'videos', 'archive', 'guidelines'];
    // Two tabs of one place (.page-tabs): moving between them is not a step
    // deeper, so it brings no back arrow
    const TAB_SETS = [['members', 'merchants'], ['tracker', 'videos']];
    // Pages opened from the footer or a link on another page: from a page of
    // this site they get the back arrow; arriving from outside, the bot head
    const ASIDES = ['about', 'disclaimer', 'contact', 'privacy-policy'];

    // What to call each page in "Back to ..."
    const PAGE_NAMES = {
        index: 'the stats', members: 'the directory', merchants: 'the merchants', tracker: 'the tracker', videos: 'the videos', archive: 'the archive',
        epoch4: 'Epoch 4', epoch5: 'Epoch 5', epoch6: 'Epoch 6', profile: 'the profile', 'merchant-profile': 'the merchant',
        about: 'About', guidelines: 'the guidelines', disclaimer: 'the disclaimer',
        contact: 'the contact form', 'privacy-policy': 'the privacy page'
    };
    const pageOf = path => path.split('/').pop().replace(/\.html$/, '') || 'index';

    // The page of this site the visitor came from, if any (not this page itself)
    function sitePageBefore() {
        let from;
        try { from = new URL(document.referrer); } catch (e) { return null; }
        if (from.origin !== location.origin) return null;
        if (from.pathname === location.pathname && from.search === location.search) return null;
        return PAGE_NAMES[pageOf(from.pathname)] ? from : null;
    }

    function setupBack(wrap) {
        const page = pageOf(location.pathname);
        const back = wrap && wrap.querySelector('.brand-back');
        if (!back) return;
        const from = sitePageBefore();
        if (from && TAB_SETS.some(set => set.includes(page) && set.includes(pageOf(from.pathname)) && page !== pageOf(from.pathname))) return;
        const opened = location.search.length > 1 || location.hash.length > 1;
        const drilldown = from && ((DRILLDOWNS.includes(page) && opened) || ASIDES.includes(page));
        if (!PARENTS[page] && !drilldown) return;
        let { href, label } = PARENTS[page] ? PARENTS[page]() : {};
        // Never back into a page's own editor (profile -> edit -> profile)
        const origin = from && !(page === 'profile' && pageOf(from.pathname) === 'profile-edit') ? from : null;
        if (origin) {
            href = origin.href;
            label = `Back to ${PAGE_NAMES[pageOf(origin.pathname)]}`;
            // A plain click steps back in history, which also restores the
            // place on that page; opening in a new tab still follows the link
            back.addEventListener('click', event => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                if (history.length > 1) { event.preventDefault(); history.back(); }
            });
        }
        back.href = href;
        back.setAttribute('aria-label', label);
        back.title = label;
        back.hidden = false;
        wrap.classList.add('is-back');
    }

    /**
     * A jump within a page: the archive's epoch rows (.hb-row) scroll the same
     * page down to that epoch's section. Nothing reloads, so setupBack has not
     * run again; without this the visitor lands far down the page with no way
     * back. The arrow appears, says where it goes, and a plain click steps
     * back in history, which puts the list back where it was. Whatever the
     * arrow showed before (bot head, or "Back to ...") returns after.
     */
    function setupJumpBack(wrap) {
        const back = wrap && wrap.querySelector('.brand-back');
        if (!back) return;
        const before = {
            hidden: back.hidden,
            href: back.getAttribute('href'),
            label: back.getAttribute('aria-label'),
            title: back.title,
            isBack: wrap.classList.contains('is-back')
        };
        const jumped = new Set();   // the #sections this visitor has jumped to

        function show() {
            back.setAttribute('href', location.pathname + location.search);
            back.setAttribute('aria-label', 'Back to the epoch list');
            back.title = 'Back to the epoch list';
            back.hidden = false;
            wrap.classList.add('is-back');
        }

        function restore() {
            jumped.clear();
            back.hidden = before.hidden;
            if (before.href === null) back.removeAttribute('href'); else back.setAttribute('href', before.href);
            if (before.label === null) back.removeAttribute('aria-label'); else back.setAttribute('aria-label', before.label);
            back.title = before.title;
            wrap.classList.toggle('is-back', before.isBack);
        }

        document.addEventListener('click', event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const row = event.target.closest && event.target.closest('a.hb-row');
            if (!row) return;
            const url = new URL(row.href, location.href);
            // Only a jump within this page; other pages set up their own arrow
            if (url.pathname !== location.pathname || !url.hash) return;
            // The live epoch's row only scrolls to the top (#main): not a jump to a section
            const target = document.getElementById(decodeURIComponent(url.hash.slice(1)));
            if (!target || target.id === 'main') return;
            // Already there: no new history entry, so nothing to step back to
            if (url.hash === location.hash) return;
            jumped.add(url.hash);
            show();
        });

        // Capture phase, so it runs before the "Back to <page>" handler setupBack
        // may have added: one step back, not two
        back.addEventListener('click', event => {
            if (!jumped.size || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            if (history.length > 1) {
                event.preventDefault();
                event.stopImmediatePropagation();
                history.back();
            }
        }, true);

        // Stepping back onto the list (or anywhere that is not a jumped-to section)
        // puts the arrow as it was; between two jumped-to sections it stays
        window.addEventListener('hashchange', () => {
            if (jumped.size && !jumped.has(location.hash)) restore();
        });
    }

    /**
     * Phone menu: the nav links fold behind a button below 820px
     * (51.25em, so sooner when the reader has enlarged their text).
     * A disclosure (button + aria-expanded), not an ARIA menu: the links stay
     * ordinary links in the tab order once the panel is open.
     */
    function setupMenu(nav) {
        if (!nav) return;
        const button = nav.querySelector('.nav-toggle');
        const panel = nav.querySelector('.nav-links');
        if (!button || !panel) return;

        function setOpen(open, { returnFocus = false } = {}) {
            nav.classList.toggle('is-open', open);
            button.setAttribute('aria-expanded', String(open));
            if (!open && returnFocus) button.focus();
        }

        button.addEventListener('click', (event) => {
            // detail is 0 when Enter or Space fired the click. Keyboard opens
            // skip the animation; it would only delay the next key press.
            nav.classList.toggle('no-anim', event.detail === 0);
            setOpen(!nav.classList.contains('is-open'));
        });

        // Choosing a link closes the panel (matters for same-page links)
        panel.addEventListener('click', (event) => {
            if (event.target.closest('a')) setOpen(false);
        });

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && nav.classList.contains('is-open')) {
                setOpen(false, { returnFocus: true });
            }
        });

        // A tap anywhere outside the nav closes it
        document.addEventListener('click', (event) => {
            if (nav.classList.contains('is-open') && !nav.contains(event.target)) setOpen(false);
        });

        // Widening past phone size shows the links inline; reset the state
        // Keep in step with the nav's breakpoint in css/powbot.css
        const wide = window.matchMedia('(min-width: 51.25em)');   // 820px at the default text size
        const reset = () => { if (wide.matches) setOpen(false); };
        if (wide.addEventListener) wide.addEventListener('change', reset);
    }

    /**
     * With large text on a narrow phone, the wordmark pushed the Menu key off
     * the screen. Measure instead of guessing a width: when the bar's contents
     * overflow it, hide the wordmark text (.brand-tight in css/powbot.css) and
     * keep the bot head. Measured afresh on every resize and once the fonts
     * load, with the text shown, so it comes back when there is room again.
     */
    function setupBrandFit(nav) {
        if (!nav) return;
        const bar = nav.querySelector('.wrap');
        if (!bar) return;
        const fit = () => {
            nav.classList.remove('brand-tight');
            if (bar.scrollWidth > bar.clientWidth + 1) nav.classList.add('brand-tight');
        };
        fit();
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
        if (window.ResizeObserver) new ResizeObserver(fit).observe(nav);
        else window.addEventListener('resize', fit);
    }

    /**
     * Get current page identifier from URL
     */
    function getCurrentPage() {
        const path = window.location.pathname;
        const filename = path.substring(path.lastIndexOf('/') + 1);

        // Map filenames to page identifiers (only for pages in nav)
        if (filename === '' || filename === 'index.html') return 'index';
        if (filename.startsWith('members')) return 'members';
        // The Directory's other tab, profiles and merchant pages highlight Directory
        if (filename.startsWith('merchant')) return 'members';
        if (filename.startsWith('profile')) return 'members';
        if (filename.startsWith('archive')) return 'archive';
        if (filename.startsWith('tracker')) return 'tracker';
        // The Tracker's Videos tab highlights Tracker
        if (filename.startsWith('videos')) return 'tracker';
        if (filename.startsWith('guidelines')) return 'guidelines';

        return null;
    }


    /**
     * Back (or forward) to a page whose content draws after its data loads,
     * like the homepage or the directory: the browser restores the scroll
     * position before that content exists, and lands at the top. So remember
     * the position on leaving, and on a back or forward visit return to it
     * once the page is tall enough. Stops if the visitor scrolls first, and
     * after 8 seconds.
     */
    (function keepPlaceOnReturn() {
        const key = 'pb-scroll:' + location.pathname + location.search;
        window.addEventListener('pagehide', () => {
            try { sessionStorage.setItem(key, String(Math.round(window.scrollY))); } catch (e) { /* not remembered */ }
        });
        const visit = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
        if (!visit || visit.type !== 'back_forward' || !window.ResizeObserver) return;
        let y = 0;
        try { y = Number(sessionStorage.getItem(key)) || 0; } catch (e) { return; }
        if (y <= 0) return;

        const inputs = ['wheel', 'touchstart', 'keydown', 'mousedown'];
        const watcher = new ResizeObserver(tryScroll);
        const timer = setTimeout(stop, 8000);
        function stop() {
            watcher.disconnect();
            clearTimeout(timer);
            inputs.forEach(type => window.removeEventListener(type, stop));
        }
        function tryScroll() {
            if (document.documentElement.scrollHeight - window.innerHeight < y) return;
            window.scrollTo(0, y);
            stop();
        }
        inputs.forEach(type => window.addEventListener(type, stop, { passive: true }));
        watcher.observe(document.body);
        tryScroll();
    })();

    /**
     * Collapsing a long list ("Show fewer", "Show top 10") removes rows above
     * the button, which would leave the reader floating far down the page.
     * Keep the button at the same place on screen instead: note where it is
     * before the page's own handler runs (capture phase, first) and scroll by
     * however far it moved once every handler has run (window bubble, last).
     * Expanding needs nothing: new rows appear below where you are reading.
     */
    const COLLAPSE_BUTTONS = '.list-more, .posts-more';
    let keepPlace = null;

    window.addEventListener('click', (event) => {
        const button = event.target.closest && event.target.closest(COLLAPSE_BUTTONS);
        keepPlace = (button && button.getAttribute('aria-expanded') === 'true')
            ? { button, top: button.getBoundingClientRect().top }
            : null;
    }, true);

    window.addEventListener('click', () => {
        if (!keepPlace) return;
        const { button, top } = keepPlace;
        keepPlace = null;
        if (!document.contains(button)) return;
        const moved = button.getBoundingClientRect().top - top;
        if (Math.abs(moved) > 1) window.scrollBy({ top: moved, left: 0, behavior: 'instant' });
    });

    /**
     * Bar charts (.bars) read out one day at a time in the line above them
     * (.bars-readout): hover or drag, tap, or focus the chart and use the arrow
     * keys, Home and End. Each bar carries its text in data-label. The day is
     * picked by horizontal position, so thin bars on a phone are easy to hit.
     * Delegated from the document: charts are drawn after the data loads.
     */
    function barsParts(chart) {
        const bars = Array.from(chart.querySelectorAll('i[data-label]'));
        const readout = chart.previousElementSibling && chart.previousElementSibling.classList.contains('bars-readout')
            ? chart.previousElementSibling : null;
        if (readout && readout.dataset.initial === undefined) readout.dataset.initial = readout.textContent;
        return { bars, readout };
    }

    function selectBar(chart, index) {
        const { bars, readout } = barsParts(chart);
        if (!bars.length) return;
        const i = Math.max(0, Math.min(bars.length - 1, index));
        bars.forEach((bar, n) => bar.classList.toggle('sel', n === i));
        chart.dataset.sel = String(i);
        if (readout) readout.textContent = bars[i].dataset.label;
    }

    function clearBar(chart) {
        const { bars, readout } = barsParts(chart);
        bars.forEach(bar => bar.classList.remove('sel'));
        delete chart.dataset.sel;
        if (readout) readout.textContent = readout.dataset.initial;
    }

    function barAt(chart, clientX) {
        const { bars } = barsParts(chart);
        const box = chart.getBoundingClientRect();
        return Math.floor((clientX - box.left) / box.width * bars.length);
    }

    document.addEventListener('pointermove', (event) => {
        const chart = event.target.closest && event.target.closest('.bars');
        if (chart) selectBar(chart, barAt(chart, event.clientX));
    });
    document.addEventListener('pointerdown', (event) => {
        const chart = event.target.closest && event.target.closest('.bars');
        if (chart) selectBar(chart, barAt(chart, event.clientX));
        // Tapping anywhere else puts other charts back to their first line
        document.querySelectorAll('.bars[data-sel]').forEach(other => { if (other !== chart) clearBar(other); });
    });
    document.addEventListener('pointerout', (event) => {
        // A finger lifting also counts as "leaving": keep a tapped day on screen
        if (event.pointerType === 'touch') return;
        const chart = event.target.closest && event.target.closest('.bars');
        // Only when the pointer really leaves the chart, and not while it has keyboard focus
        if (chart && !chart.contains(event.relatedTarget) && document.activeElement !== chart) clearBar(chart);
    });
    document.addEventListener('keydown', (event) => {
        const chart = event.target.closest && event.target.closest('.bars');
        if (!chart) return;
        const { bars } = barsParts(chart);
        const current = chart.dataset.sel !== undefined ? Number(chart.dataset.sel) : bars.length - 1;
        const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: bars.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        selectBar(chart, next);
    });
    document.addEventListener('focusout', (event) => {
        const chart = event.target.closest && event.target.closest('.bars');
        if (chart) clearBar(chart);
    });

    /**
     * Section tabs (.subtabs, "On this page"): the tab for the section being
     * read gets aria-current, and CSS draws it [in brackets]. Sections can
     * render after the data loads, so the targets are looked up on every
     * check rather than once. A section counts as being read once its heading
     * has passed just under the sticky bars.
     */
    function setupSubtabs() {
        const bar = document.querySelector('.subtabs');
        if (!bar) return;
        const links = Array.from(bar.querySelectorAll('a[href^="#"]'));
        let queued = false;

        function update() {
            queued = false;
            const nav = document.getElementById('site-nav');
            const line = Math.max(nav ? nav.getBoundingClientRect().bottom : 0, bar.getBoundingClientRect().bottom) + 24;
            const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
            let current = links[0], currentTop = -Infinity;
            for (const link of links) {
                const target = document.getElementById(link.hash.slice(1));
                if (!target) continue;
                const top = target.getBoundingClientRect().top;
                // At the very bottom, the last section on screen counts even if
                // short. Headings side by side sit level: the first keeps the tab.
                if ((top <= line || (atEnd && top < window.innerHeight)) && top > currentTop + 1) {
                    current = link;
                    currentTop = top;
                }
            }
            links.forEach(link => {
                if (link === current) link.setAttribute('aria-current', 'true');
                else link.removeAttribute('aria-current');
            });
        }
        function queue() {
            if (queued) return;
            queued = true;
            requestAnimationFrame(update);
        }
        window.addEventListener('scroll', queue, { passive: true });
        window.addEventListener('resize', queue);
        // Sections fill in once the data loads: look again when the page grows
        // (a short page still loading counts as "at the end" otherwise)
        if (window.ResizeObserver) new ResizeObserver(queue).observe(document.body);
        update();
    }
    setupSubtabs();

    /**
     * Tabs that keep the view (.page-tabs a[data-carry]): Posts and Videos
     * show the same visits, so the filters both understand go along. Read
     * from the address bar at the moment of the click, which each page keeps
     * up to date. What only one page has stays behind (the tracker's status;
     * the Videos page's platform), except the tracker's one merchant, which
     * Videos finds through its search.
     */
    const SHARED_FILTERS = ['epoch', 'project', 'country', 'date', 'from', 'to', 'search'];
    function carryFilters(link) {
        const here = new URLSearchParams(location.search);
        const there = new URLSearchParams();
        SHARED_FILTERS.forEach(key => { if (here.get(key)) there.set(key, here.get(key)); });
        if (here.get('merchant') && !there.get('search') && pageOf(link.pathname) === 'videos') there.set('search', here.get('merchant'));
        const base = link.getAttribute('href').split('?')[0];
        link.setAttribute('href', there.toString() ? `${base}?${there}` : base);
    }
    document.addEventListener('pointerdown', event => {
        const link = event.target.closest && event.target.closest('.page-tabs a[data-carry]');
        if (link) carryFilters(link);
    });
    // Keyboard, a middle click or a screen reader: set it again just before
    // the browser follows it
    document.addEventListener('click', event => {
        const link = event.target.closest && event.target.closest('.page-tabs a[data-carry]');
        if (link) carryFilters(link);
    }, true);
    document.addEventListener('focusin', event => {
        const link = event.target.closest && event.target.closest('.page-tabs a[data-carry]');
        if (link) carryFilters(link);
    });

    /**
     * Back to top: one key, the same on every page (styles: .to-top in
     * css/powbot.css). It shows once the reader is a screen down a page
     * that is more than two screens long. A click goes to the top: a jump,
     * then a glide over the last screen (no glide with reduced motion). From the keyboard,
     * focus goes to the first key in the nav bar too, so the next Tab
     * starts from the top rather than from the end of the page.
     */
    function setupToTop() {
        const main = document.getElementById('main');
        if (!main || main.querySelector('.to-top-rail')) return;
        const rail = document.createElement('div');
        rail.className = 'to-top-rail';
        // A pixel arrow, drawn on a 2px grid like the bot head in the nav
        rail.innerHTML = `<button type="button" class="to-top" aria-label="Back to top">
            <svg width="14" height="16" viewBox="0 0 7 8" aria-hidden="true" focusable="false" shape-rendering="crispEdges" fill="currentColor">
                <rect x="3" y="0" width="1" height="1"/><rect x="2" y="1" width="3" height="1"/>
                <rect x="1" y="2" width="5" height="1"/><rect x="0" y="3" width="7" height="1"/>
                <rect x="2" y="4" width="3" height="4"/>
            </svg><span>Top</span></button>`;
        main.appendChild(rail);
        const button = rail.querySelector('button');
        let queued = false;

        function update() {
            queued = false;
            const screen = window.innerHeight;
            // Leave the rail's own room out, so showing it cannot tip the balance
            const extra = rail.classList.contains('is-needed') ? rail.offsetHeight : 0;
            const needed = document.documentElement.scrollHeight - extra > screen * 2;
            rail.classList.toggle('is-needed', needed);
            const shown = needed && window.scrollY > screen;
            if (!shown && rail.classList.contains('is-shown') && document.activeElement === button) button.blur();
            rail.classList.toggle('is-shown', shown);
        }
        function queue() {
            if (queued) return;
            queued = true;
            requestAnimationFrame(update);
        }

        button.addEventListener('click', event => {
            const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            // From far down, a smooth scroll the whole way takes seconds: jump
            // to a screen from the top, and glide only that last screen
            if (!still && window.scrollY > window.innerHeight) window.scrollTo({ top: window.innerHeight, behavior: 'instant' });
            window.scrollTo({ top: 0, behavior: still ? 'instant' : 'smooth' });
            // detail is 0 for a key press (Enter, Space) or a screen reader
            if (event.detail === 0) {
                const first = Array.from(document.querySelectorAll('#site-nav a[href], #site-nav button'))
                    .find(el => el.getClientRects().length);
                if (first) first.focus({ preventScroll: true });
            } else {
                button.blur();
            }
        });

        window.addEventListener('scroll', queue, { passive: true });
        window.addEventListener('resize', queue);
        // Pages fill in once their data loads: look again when the page grows
        if (window.ResizeObserver) new ResizeObserver(queue).observe(document.body);
        update();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupToTop);
    else setupToTop();

    /**
     * Read-only tools for AI agents working in the browser (WebMCP), the same
     * data the pages show, described for agents in
     * /.well-known/agent-skills/powbot-data/SKILL.md. Browsers without WebMCP
     * skip this. The current draft registers through window.toolManager,
     * earlier drafts (and the checkers built on them) through modelContext:
     * the first one present is used. A tool fetches only when an agent calls
     * it, and returns counts and public profile details only.
     */
    function setupAgentTools() {
        const target = [window.toolManager, document.modelContext, navigator.modelContext]
            .find(t => t && typeof t.registerTool === 'function');
        if (!target) return;

        const SITE = 'https://powbot.africa/';
        // Live data through data-source.js where the page has it (VPS first,
        // this repo as fallback; a finished epoch's frozen copy), else this repo
        const json = (name, live) => (live && typeof fetchEpochData === 'function')
            ? fetchEpochData(name)
            : fetch(name + '.json').then(r => {
                if (!r.ok) throw new Error(`${name}.json: HTTP ${r.status}`);
                return r.json();
            });
        // "Bitcoin Chama (Kenya) 🇰🇪" -> "Bitcoin Chama"; profile ids are the name as a slug
        const plain = name => String(name || '').replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '').replace(/\s*\([^)]*\)\s*$/, '').trim();
        const slug = name => plain(name).replace(/[^\w\s-]/g, '').trim().toLowerCase().replace(/\s+/g, '-');
        // Merchant pages slug the whole name, brackets and all (merchant-profile.html)
        const merchantId = name => String(name || '').replace(/[^\w\s-]/g, '').trim().toLowerCase().replace(/\s+/g, '-');
        const has = (text, query) => !query || String(text || '').toLowerCase().includes(String(query).toLowerCase().trim());

        const register = (name, description, inputSchema, execute) => {
            const props = { description, inputSchema, outputSchema: { type: 'object' }, annotations: { readOnlyHint: true } };
            try {
                // The draft's shape (naturalLanguageProperties) and the earlier
                // flat one side by side: each reads the members it knows
                const done = target.registerTool({ name, execute, naturalLanguageProperties: props, ...props });
                if (done && typeof done.catch === 'function') done.catch(() => {});
            } catch (e) { /* an implementation that refuses it: the page works as before */ }
        };
        const searchInput = {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Part of the name to look for (optional)' },
                country: { type: 'string', description: 'Country name, such as Kenya (optional)' }
            }
        };

        register('get_epoch_stats',
            'The current PoWBoT epoch: dates, how many posts are approved, how many projects, merchants and countries take part, and the ten projects with the most approved posts.',
            { type: 'object', properties: {} },
            async () => {
                const stats = await json('stats', true);
                const epoch = window.POWBOT_EPOCH || {};
                const projects = stats.top_projects || [];
                return {
                    epoch: epoch.name, start: epoch.start, end: epoch.end, updated: stats.generated_at,
                    posts_approved: projects.reduce((sum, p) => sum + (p.count || 0), 0),
                    projects: projects.length,
                    merchants: (stats.top_merchants || []).length,
                    countries: (stats.countries || []).map(c => ({ country: c.country, projects: c.count })),
                    top_projects: projects.slice(0, 10).map(p => ({
                        name: plain(p.name), posts_approved: p.count, profile: `${SITE}profile.html?id=${slug(p.name)}`
                    })),
                    page: SITE
                };
            });

        register('find_projects',
            'Find PoWBoT member projects (Bitcoin circular economies in Africa) by name or country, with their tagline, place and profile page.',
            searchInput,
            async ({ query, country } = {}) => {
                const members = (await json('members')).members || [];
                const found = members.filter(m => (has(m.name, query) || has(m.tagline, query)) && has(m.country, country));
                return {
                    total: found.length,
                    projects: found.slice(0, 20).map(m => ({
                        name: m.name, country: m.country, city: m.city || undefined, tagline: m.tagline || undefined,
                        website: m.website || undefined, profile: `${SITE}profile.html?id=${m.id}`
                    }))
                };
            });

        register('find_merchants',
            'Find merchants that PoWBoT projects have paid in bitcoin, by name or country: the projects that visited, approved posts per epoch, and the merchant page. Covers finished epochs plus the current one.',
            searchInput,
            async ({ query, country } = {}) => {
                const [index, stats] = await Promise.all([json('merchants-index'), json('stats', true).catch(() => null)]);
                const current = String((window.POWBOT_EPOCH || {}).number || 'current');
                const bySlug = new Map();
                (index.merchants || []).forEach(m => bySlug.set(merchantId(m.name), {
                    name: m.name, country: m.country, projects: [...(m.projects || [])], posts_by_epoch: { ...m.epochs }, first_post: m.first
                }));
                ((stats && stats.top_merchants) || []).forEach(m => {
                    const row = bySlug.get(merchantId(m.name)) || { name: m.name, projects: [], posts_by_epoch: {} };
                    row.posts_by_epoch[current] = m.count;
                    (m.posts || []).forEach(p => { const name = plain(p.project); if (name && !row.projects.includes(name)) row.projects.push(name); });
                    bySlug.set(merchantId(m.name), row);
                });
                const found = [...bySlug.entries()].filter(([, m]) => has(m.name, query) && has(m.country, country));
                return {
                    total: found.length,
                    merchants: found.slice(0, 20).map(([id, m]) => ({ ...m, page: `${SITE}merchant-profile.html?id=${id}` }))
                };
            });
    }
    setupAgentTools();

    // Export support URL for use in other scripts
    window.SUPPORT_URL = SUPPORT_URL;

    // Export promise that resolves when includes are loaded
    window.includesLoaded = Promise.all([
        loadNav(),
        loadFooter()
    ]);

    // Load nav and footer when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', async () => {
            await window.includesLoaded;
        });
    }
})();
