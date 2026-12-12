// The video of a visit, as a screen any page can drop in (styles: .visit-video
// in css/powbot.css). Used by videos.html; written to serve the homepage too.
//
//   <div class="my-frame"></div>
//   renderVisitVideo(frame, visit)     // visit from groupVisits() in visits.js
//
// A visit with a Nostr video gets a Play button. Pressing it swaps in a
// <video> (preload none) that streams from the host the project uploaded
// to: nothing is fetched from that host before then, which matters to
// visitors on mobile data. Nothing is hosted by us. An X-only visit gets a
// plain "X" screen (pages link out with their own "Open on X"); a Nostr post
// not looked up yet gets "Video not on this page yet".
//
// Shape: every screen starts landscape (16:9, the shape most visit videos
// have), so a grid of them lines up. Once played, the screen takes the
// video's own shape, from the size in visit-videos.json where it is known,
// else from the video itself once it loads: a portrait video grows tall
// (capped in CSS to fit the window) instead of playing as a thin strip.
//
// The video files come from visit-videos.json (post URL -> video URL, type,
// size, length), built by scripts/resolve_visit_videos.py from each note's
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

    // 72.2 -> "1:12"
    function formatDuration(seconds) {
        if (!(seconds > 0)) return '';
        const s = Math.round(seconds);
        return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }

    // The visit's Nostr video, if it has one. Only https files reach the page.
    window.visitVideoOf = function (visit) {
        const entry = videos && visit && visit.links && videos[visit.links.Nostr];
        return entry && /^https:\/\//i.test(entry.video || '') ? entry : null;
    };

    const PLAY_ICON = '<svg class="visit-video-icon" viewBox="0 0 5 9" shape-rendering="crispEdges" aria-hidden="true" focusable="false"><path fill="currentColor" d="M0 0h1v9h-1zM1 1h1v7h-1zM2 2h1v5h-1zM3 3h1v3h-1zM4 4h1v1h-1z"/></svg>';

    const note = (label, sub) =>
        `<div class="visit-video-note"><span class="visit-video-label">${escapeHtml(label)}</span><span class="visit-video-sub">${escapeHtml(sub)}</span></div>`;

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
        });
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
            container.innerHTML = `<button type="button" class="visit-video-play">
                ${PLAY_ICON}
                <span class="visit-video-label">Play</span>
                <span class="visually-hidden">the video of ${escapeHtml(describe(visit))}</span>
                <span class="visit-video-sub">Nostr video${length ? ` · <span class="num">${length}</span>` : ''}</span>
            </button>`;
            container.querySelector('button').addEventListener('click', () => play(container, visit, video));
        } else if (visit.links && visit.links.Nostr) {
            container.innerHTML = note('Nostr', 'Video not on this page yet');
        } else {
            container.innerHTML = note('X', 'Plays on X');
        }
    };

    // One video at a time, across the whole page: starting one pauses the rest
    document.addEventListener('play', e => {
        if (!e.target.closest || !e.target.closest('.visit-video')) return;
        document.querySelectorAll('.visit-video video').forEach(el => { if (el !== e.target) el.pause(); });
    }, true);
})();
