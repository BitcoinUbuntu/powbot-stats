// The video of a visit, as a screen any page can drop in (styles: .visit-video
// in css/powbot.css). Used by videos.html; written to serve the homepage too.
//
//   <div class="my-frame"></div>
//   renderVisitVideo(frame, visit)     // visit from groupVisits() in visits.js
//
// Every screen shows the project's cover first (images/members/<id>/
// cover.webp, made by scripts/make_project_covers.py): a title card with the
// project's logo, never a frame of the visit, from our own site, so it costs
// the video's host nothing. A project without a cover gets the plain screen.
//
// A visit with a Nostr video gets a Play button. Pressing it swaps in a
// <video> (preload none) that streams from the host the project uploaded
// to: nothing is fetched from that host before then, which matters to
// visitors on mobile data. Nothing is hosted by us. An X-only visit gets a
// plain "X" screen (pages link out with their own "Open on X"); a Nostr post
// looked up without finding a video gets "Video not found", one not looked
// up yet "Not on this page yet".
//
// Shape: every screen starts landscape (16:9, the shape most visit videos
// have), so a grid of them lines up. Once played, the screen takes the
// video's own shape, from the size in visit-videos.json where it is known,
// else from the video itself once it loads: a portrait video grows tall
// (capped in CSS to fit the window) instead of playing as a thin strip.
//
// The video files come from visit-videos.json (post URL -> video URL, type,
// size, length), built by resolve_visit_videos.py (in the bot's repo) from each note's
// imeta tag. The server runs it every 5 minutes against the fresh export and
// serves the result next to tracker-data.json, so pages read it like the
// tracker: the VPS first, the copy committed in this repo if that fails
// (fetchLiveData, data-source.js). Every page reads it through
// loadVisitVideos(), so the source changes in one place: loadSource() below.
(function () {
    const VIDEO_FILE = 'visit-videos.json';

    function loadSource() {
        if (window.fetchLiveData) return window.fetchLiveData(VIDEO_FILE);
        // A page without data-source.js: the repo copy alone
        return fetch(VIDEO_FILE + '?t=' + Date.now()).then(r => {
            if (!r.ok) throw new Error(VIDEO_FILE + ': HTTP ' + r.status);
            return r.json();
        });
    }

    let videos = null;     // post URL -> entry, once loaded
    let loading = null;

    // Loads visit-videos.json once per page. Never rejects: without the
    // file, every visit simply shows its no-video screen.
    window.loadVisitVideos = function () {
        if (!loading) {
            loading = loadSource()
                .then(data => { videos = data.posts || {}; return videos; })
                .catch(err => { console.warn('[videos] ' + err.message); videos = {}; return videos; });
        }
        return loading;
    };

    const escapeHtml = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // Tracker names read "Bitcoin Chama (Kenya) 🇰🇪"; the flag already says where
    const displayName = name => String(name || '').replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, '').trim().replace(/\s*\([^)]*\)\s*$/, '');
    const describe = visit => `${displayName(visit.project)} at ${visit.merchant || 'a merchant'}`;
    // Profile ids are the project's name as a slug ("Bitcoin Chama" -> bitcoin-chama)
    const slug = name => String(name || '').replace(/[^\w\s-]/g, '').trim().toLowerCase().replace(/\s+/g, '-');
    window.visitCoverOf = visit => {
        const id = slug(displayName(visit && visit.project));
        return id ? `images/members/${id}/cover.webp` : '';
    };

    // 72.2 -> "1:12"
    function formatDuration(seconds) {
        if (!(seconds > 0)) return '';
        const s = Math.round(seconds);
        return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }

    // A finished epoch's videos, from visit-videos-epochN.json: looked up once
    // by hand when the epoch froze and committed next to its frozen tracker
    // (resolve_visit_videos.py in the bot's repo says how), so it comes from this site.
    // Added to the same map, once per page. Never rejects: without the file
    // that epoch's visits show their no-video screen, and asking again retries.
    const archives = {};
    window.loadArchivedVisitVideos = function (epoch) {
        if (!archives[epoch]) {
            const file = `visit-videos-epoch${epoch}.json`;
            archives[epoch] = Promise.all([
                window.loadVisitVideos(),
                fetch(file).then(r => { if (!r.ok) throw new Error(file + ': HTTP ' + r.status); return r.json(); })
            ])
                .then(([, data]) => { Object.assign(videos, data.posts || {}); })
                .catch(err => { console.warn('[videos] ' + err.message); delete archives[epoch]; });
        }
        return archives[epoch];
    };

    // The visit's Nostr video, if it has one. Only https files reach the page.
    window.visitVideoOf = function (visit) {
        const entry = videos && visit && visit.links && videos[visit.links.Nostr];
        return entry && /^https:\/\//i.test(entry.video || '') ? entry : null;
    };

    const PLAY_ICON = '<svg class="visit-video-icon" viewBox="0 0 5 9" shape-rendering="crispEdges" aria-hidden="true" focusable="false"><path fill="currentColor" d="M0 0h1v9h-1zM1 1h1v7h-1zM2 2h1v5h-1zM3 3h1v3h-1zM4 4h1v1h-1z"/></svg>';

    const note = (label, sub) =>
        `<div class="visit-video-note"><span class="visit-video-chip"><span class="visit-video-label">${escapeHtml(label)}</span><span class="visit-video-sub">${escapeHtml(sub)}</span></span></div>`;

    // The cover sits behind the button or note. Decorative (alt ""): the
    // button already names the visit. A project with no cover file falls
    // back to the plain screen.
    function addCover(container, visit) {
        const src = visitCoverOf(visit);
        container.classList.remove('has-cover');
        if (!src) return;
        const img = document.createElement('img');
        img.className = 'visit-video-cover';
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.width = 640;
        img.height = 360;
        img.addEventListener('error', () => { img.remove(); container.classList.remove('has-cover'); });
        img.src = src;
        container.prepend(img);
        container.classList.add('has-cover');
    }

    // Swap the Play button for the video and start it. The browser only
    // contacts the video's host from here on.
    // The screen takes the video's own shape while it plays
    function fitTo(container, width, height) {
        if (width > 0 && height > 0) container.style.setProperty('--visit-video-shape', `${width} / ${height}`);
    }

    function play(container, visit, video) {
        fitTo(container, video.width, video.height);
        const el = document.createElement('video');
        el.addEventListener('loadedmetadata', () => fitTo(container, el.videoWidth, el.videoHeight));
        el.controls = true;
        el.playsInline = true;
        el.preload = 'none';
        el.src = video.video;
        el.setAttribute('aria-label', `Video: ${describe(visit)}`);
        el.addEventListener('error', () => {
            container.style.removeProperty('--visit-video-shape');
            container.innerHTML = note('No video', 'It could not play here. Open it on Nostr.');
            addCover(container, visit);
        });
        // Played to the end: back to the screen it started from (cover, Play,
        // length), in its first shape. Focus follows to the new Play button
        // when it was on the video, so a keyboard user keeps their place.
        el.addEventListener('ended', () => {
            const hadFocus = container.contains(document.activeElement);
            container.style.removeProperty('--visit-video-shape');
            window.renderVisitVideo(container, visit);
            const button = container.querySelector('.visit-video-play');
            if (hadFocus && button) button.focus({ preventScroll: true });
        });
        container.classList.remove('has-cover');
        container.replaceChildren(el);
        el.focus();
        el.play().catch(() => { /* blocked or failed: the controls are there to try again */ });
    }

    // Fill `container` with the visit's screen. Safe to call before the
    // videos have loaded: it fills in once they have.
    window.renderVisitVideo = function (container, visit) {
        if (!container || !visit) return;
        container.classList.add('visit-video');
        if (!videos) {
            loadVisitVideos().then(() => window.renderVisitVideo(container, visit));
            return;
        }
        const video = visitVideoOf(visit);
        if (video) {
            const length = formatDuration(video.duration);
            container.innerHTML = `<button type="button" class="visit-video-play"><span class="visit-video-chip">
                <span class="visit-video-cta">${PLAY_ICON}<span class="visit-video-label">Play</span></span>
                <span class="visually-hidden">the video of ${escapeHtml(describe(visit))}</span>
                <span class="visit-video-sub">Nostr${length ? ` · <span class="num">${length}</span>` : ''}</span>
            </span></button>`;
            container.querySelector('button').addEventListener('click', () => play(container, visit, video));
        } else if (visit.links && visit.links.Nostr) {
            // Looked up and not found (the relays no longer have the note, or
            // it names no video), or not looked up yet
            container.innerHTML = note('Nostr', videos[visit.links.Nostr] ? 'Video not found' : 'Not on this page yet');
        } else {
            container.innerHTML = note('X', 'Plays on X');
        }
        addCover(container, visit);
    };

    // One video at a time, across the whole page: starting one pauses the rest
    document.addEventListener('play', e => {
        if (!e.target.closest || !e.target.closest('.visit-video')) return;
        document.querySelectorAll('.visit-video video').forEach(el => { if (el !== e.target) el.pause(); });
    }, true);
})();
