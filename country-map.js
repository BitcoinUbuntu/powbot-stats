/**
 * Africa in blocks, with a tower for each active country: one block for every
 * project with an approved post (homepage, Active countries). Plain canvas,
 * no library.
 *
 *   const map = PBCountryMap(box, { points, flag, onHover, onOpen });
 *   box      the element holding the <canvas>; the labels are added to it
 *   points   { lat, lon, flag, count }, or { lat, lon, flag, name, quiet: true }
 *            for a member country with no posts yet: a hollow square, no tower,
 *            named when it is pointed at or tapped
 *   flag     draws a flag's markup (flagHtml, flags.js)
 *   onHover  gets the flag being pointed at, or null
 *   onOpen   gets the flag that was clicked, and the event
 *   map.point(flag) highlights a tower from outside (the list), null clears it
 *
 * Dragging sideways turns it, and it stays where it is left; up and down still
 * scrolls the page. The towers go up once, when the map is first seen, then it
 * keeps still, so it needs no pause button. With reduced motion or screen
 * effects off (html.fx-off, the footer switch) they simply stand there. The
 * list beside it holds the same links, for keyboards and screen readers.
 */
(function () {
    'use strict';

    // Coastline, [lat, lon], clockwise from Tangier. Low detail on purpose.
    const AFRICA = [
        [35.8, -5.9], [35.2, -2.9], [35.7, -0.6], [36.8, 3.0], [36.9, 7.8], [37.3, 9.9], [37.1, 11.0],
        [34.7, 10.8], [33.9, 10.1], [32.9, 13.2], [32.4, 15.1], [31.2, 16.6], [30.3, 19.0], [32.1, 20.1],
        [32.8, 22.6], [32.1, 24.0], [31.4, 27.2], [31.2, 29.9], [31.5, 30.4], [31.3, 32.3], [29.9, 32.6],
        [28.3, 33.1], [27.2, 33.8], [23.9, 35.5], [22.2, 36.6], [19.6, 37.2], [15.6, 39.5], [13.0, 42.7],
        [11.6, 43.1], [10.4, 45.0], [11.3, 49.2], [11.8, 51.3], [10.4, 51.3], [8.0, 49.8], [5.4, 48.5],
        [2.0, 45.3], [-0.4, 42.5], [-2.3, 40.9], [-4.0, 39.7], [-6.8, 39.3], [-8.9, 39.5], [-10.3, 40.2],
        [-13.0, 40.5], [-14.5, 40.7], [-16.2, 39.9], [-17.9, 36.9], [-19.8, 34.8], [-22.0, 35.3],
        [-23.9, 35.4], [-25.1, 33.6], [-25.9, 32.6], [-28.8, 32.1], [-29.9, 31.0], [-33.0, 27.9],
        [-34.0, 25.6], [-34.2, 22.1], [-34.8, 20.0], [-34.4, 18.5], [-33.9, 18.4], [-33.0, 17.9],
        [-29.2, 16.9], [-26.6, 15.2], [-22.9, 14.5], [-21.8, 13.9], [-17.3, 11.8], [-15.2, 12.1],
        [-12.6, 13.4], [-8.8, 13.2], [-6.1, 12.3], [-4.8, 11.8], [-3.4, 10.6], [-0.7, 8.8], [0.4, 9.4],
        [1.9, 9.8], [4.0, 9.6], [4.6, 8.3], [4.3, 6.1], [6.4, 3.4], [6.4, 2.4], [6.1, 1.2], [5.6, -0.2],
        [4.7, -2.1], [5.3, -4.0], [4.9, -6.1], [4.4, -7.7], [6.3, -10.8], [8.5, -13.2], [9.5, -13.7],
        [11.9, -15.6], [13.5, -16.6], [14.7, -17.5], [16.0, -16.5], [18.1, -16.0], [20.8, -17.1],
        [23.7, -15.9], [26.1, -14.5], [27.9, -12.9], [30.4, -9.6], [31.5, -9.8], [32.3, -9.2],
        [33.6, -7.6], [34.0, -6.8], [35.2, -6.2], [35.8, -5.9]
    ];
    const MADAGASCAR = [
        [-12.0, 49.3], [-15.3, 50.5], [-18.1, 49.4], [-21.0, 48.4], [-23.5, 47.6], [-25.0, 47.0],
        [-25.6, 45.1], [-23.4, 43.6], [-20.3, 44.3], [-15.7, 46.3], [-13.7, 48.0], [-12.0, 49.3]
    ];

    // Rough centre of each African country, by ISO code, for the towers
    window.PB_COUNTRY_LL = {
        DZ: [28.0, 1.7], AO: [-11.2, 17.9], BJ: [9.3, 2.3], BW: [-22.3, 24.7], BF: [12.2, -1.6], BI: [-3.4, 29.9],
        CV: [16.0, -24.0], CM: [5.7, 12.4], CF: [6.6, 20.9], TD: [15.5, 18.7], KM: [-11.9, 43.9], CD: [-4.0, 21.8],
        CG: [-0.2, 15.8], CI: [7.5, -5.5], DJ: [11.8, 42.6], EG: [26.8, 30.8], GQ: [1.6, 10.3], ER: [15.2, 39.8],
        SZ: [-26.5, 31.5], ET: [9.1, 40.5], GA: [-0.8, 11.6], GM: [13.4, -15.3], GH: [7.9, -1.0], GN: [9.9, -9.7],
        GW: [11.8, -15.2], KE: [0.2, 37.9], LS: [-29.6, 28.2], LR: [6.4, -9.4], LY: [26.3, 17.2], MG: [-18.8, 46.9],
        MW: [-13.3, 34.3], ML: [17.6, -4.0], MR: [21.0, -10.9], MU: [-20.3, 57.6], MA: [31.8, -7.1], MZ: [-18.7, 35.5],
        NA: [-22.9, 18.5], NE: [17.6, 8.1], NG: [9.1, 8.7], RW: [-1.9, 29.9], ST: [0.2, 6.6], SN: [14.5, -14.5],
        SC: [-4.7, 55.5], SL: [8.5, -11.8], SO: [5.2, 46.2], ZA: [-29.0, 25.0], SS: [6.9, 31.3], SD: [12.9, 30.2],
        TZ: [-6.4, 34.9], TG: [8.6, 0.8], TN: [33.9, 9.5], UG: [1.4, 32.3], ZM: [-13.1, 27.8], ZW: [-19.0, 29.2]
    };

    const RAD = Math.PI / 180;
    const CELL = 1.5;               // size of a land block, in degrees
    const CENTRE = [2, 18];         // the point the map turns around, [lat, lon]
    const START = -12, TILT = 58;   // the view it opens with, in degrees
    const LAND = 2.6;               // thickness of the land
    const HALF = 1.75;              // half the width of a tower
    const BLOCK = 2.7, TALLEST = 17; // height of a project's block, and the most a tower may reach
    const GAP = 10;                 // clear space above the map, in pixels
    const FALL = 380, NEXT_BLOCK = 120, NEXT_TOWER = 110;   // the build, in milliseconds

    const within = (pts, a, b) => {
        let hit = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [a1, b1] = pts[i], [a2, b2] = pts[j];
            if ((a1 > a) !== (a2 > a) && b < (b2 - b1) * (a - a1) / (a2 - a1) + b1) hit = !hit;
        }
        return hit;
    };

    // The land as blocks, [x, y] from the centre, and the sides that face the sea
    const land = [], coast = [];
    (function () {
        const key = (r, c) => r + ',' + c, taken = new Set();
        for (let r = 0; r < 50; r++) for (let c = 0; c < 49; c++) {
            const lat = 38 - r * CELL, lon = -19 + c * CELL;
            if ([AFRICA, MADAGASCAR].some(shape => within(shape, lat, lon))) taken.add(key(r, c));
        }
        taken.forEach(k => {
            const [r, c] = k.split(',').map(Number), h = CELL / 2;
            const x = -19 + c * CELL - CENTRE[1], y = 38 - r * CELL - CENTRE[0];
            land.push([[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]]);
            const side = (dr, dc, a, b, nx, ny) => { if (!taken.has(key(r + dr, c + dc))) coast.push({ a, b, nx, ny }); };
            side(1, 0, [x - h, y - h], [x + h, y - h], 0, -1);
            side(-1, 0, [x + h, y + h], [x - h, y + h], 0, 1);
            side(0, -1, [x - h, y + h], [x - h, y - h], -1, 0);
            side(0, 1, [x + h, y - h], [x + h, y + h], 1, 0);
        });
    })();
    const tilt = { up: Math.sin(TILT * RAD), z: Math.cos(TILT * RAD) };
    // The room it needs whichever way it is turned
    const reach = Math.max(...land.map(([p]) => Math.hypot(p[0], p[1]))) + 1;

    window.PBCountryMap = function (box, { points, flag, onHover, onOpen }) {
        const canvas = box.querySelector('canvas'), ctx = canvas.getContext('2d');
        const reduce = matchMedia('(prefers-reduced-motion: reduce)');
        const still = () => reduce.matches || document.documentElement.classList.contains('fx-off');
        const towers = points.filter(p => !p.quiet).map((p, i) => {
            const el = document.createElement('span');
            el.className = 'map-label';
            el.setAttribute('aria-hidden', 'true');
            el.innerHTML = `${flag(p.flag)}<b>${Number(p.count)}</b>`;
            box.append(el);
            return { p, i, el, x: p.lon - CENTRE[1], y: p.lat - CENTRE[0], count: p.count, faces: [] };
        });
        const quiet = points.filter(p => p.quiet).map(p => {
            const el = document.createElement('span');
            el.className = 'map-label is-hot';
            el.setAttribute('aria-hidden', 'true');
            el.innerHTML = flag(p.flag);
            el.append(p.name);
            el.style.visibility = 'hidden';
            box.append(el);
            return { p, el, x: p.lon - CENTRE[1], y: p.lat - CENTRE[0], pts: [] };
        });
        const block = Math.min(BLOCK, TALLEST / Math.max(1, ...towers.map(t => t.count)));
        const buildTime = FALL + towers.length * NEXT_TOWER + Math.max(0, ...towers.map(t => t.count)) * NEXT_BLOCK;

        let w = 0, h = 0, scale = 1, yaw = START, hot = null, started = null, raf = 0, press = null;
        let paper = [207, 229, 190], ink = [55, 68, 47];

        // A theme colour as [r, g, b]
        function colour(token) {
            const probe = document.createElement('span');
            probe.style.color = `var(${token})`;
            box.append(probe);
            const m = getComputedStyle(probe).color.match(/\d+/g);
            probe.remove();
            return m ? m.slice(0, 3).map(Number) : null;
        }
        function readColours() { paper = colour('--night') || paper; ink = colour('--link') || ink; }
        // Between the page (0) and the ink (1)
        const tone = v => `rgb(${paper.map((c, i) => Math.round(c + (ink[i] - c) * v)).join(', ')})`;

        // How far the map goes above and below its turning point, in pixels, turned
        // to `angle` and drawn at `k` pixels a degree
        function extent(angle, k) {
            const c = Math.cos(angle * RAD), s = Math.sin(angle * RAD);
            const up = (x, y) => (x * s + y * c) * tilt.up * k;
            const edge = coast.map(e => up(...e.a));
            const tops = towers.map(t => up(t.x, t.y) + (t.count * block * tilt.z + HALF * 1.3) * k + t.h);
            return { top: GAP + Math.max(...edge, ...tops), bottom: LAND * tilt.z * k + 3 - Math.min(...edge) };
        }
        // The turning point's distance from the top. The map sits close under the
        // text, and moves down only at the angles where it would be cut off.
        const drop = (angle, k) => Math.max(extent(START, k).top, extent(angle, k).top);

        function size() {
            const dpr = Math.min(2, window.devicePixelRatio || 1), r = canvas.getBoundingClientRect();
            w = r.width; h = r.height;
            canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            towers.forEach(t => { t.w = t.el.offsetWidth; t.h = t.el.offsetHeight; });
            // As large as fits at every angle
            const angles = Array.from({ length: 72 }, (_, i) => i * 5);
            scale = w / (2 * reach);
            for (let i = 0; i < 4; i++) {
                const need = Math.max(...angles.map(a => drop(a, scale) + extent(a, scale).bottom));
                if (need > h) scale *= h / need;
            }
        }

        function draw(now) {
            if (!w || !h) return;
            const c = Math.cos(yaw * RAD), s = Math.sin(yaw * RAD);
            const middle = drop(yaw, scale);
            const at = (x, y, z) => [w / 2 + (x * c - y * s) * scale, middle - ((x * s + y * c) * tilt.up + z * tilt.z) * scale];
            const far = (x, y) => x * s + y * c;
            const add = pts => { pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); };
            const paint = (pts, fill, line, width) => {
                ctx.beginPath(); add(pts);
                if (fill) { ctx.fillStyle = fill; ctx.fill(); }
                if (line) { ctx.strokeStyle = line; ctx.lineWidth = width; ctx.stroke(); }
            };
            ctx.clearRect(0, 0, w, h);
            ctx.lineJoin = 'round';

            // The land: a thick outline first, then the sides that face us, then the top
            const sides = coast.filter(e => far(e.nx, e.ny) < -1e-3).map(e => ({
                pts: [at(...e.a, -LAND), at(...e.b, -LAND), at(...e.b, 0), at(...e.a, 0)], left: e.nx * c - e.ny * s < 0
            }));
            const top = new Path2D();
            land.forEach(q => { q.forEach((p, i) => { const v = at(p[0], p[1], 0); if (i) top.lineTo(v[0], v[1]); else top.moveTo(v[0], v[1]); }); top.closePath(); });
            ctx.strokeStyle = tone(1); ctx.lineWidth = 4.5;
            ctx.stroke(top);
            sides.forEach(f => paint(f.pts, null, tone(1), 4.5));
            sides.forEach(f => { const v = tone(f.left ? 0.62 : 0.8); paint(f.pts, v, v, 0.7); });
            ctx.fillStyle = tone(0.2); ctx.fill(top);
            ctx.strokeStyle = tone(0.3); ctx.lineWidth = 0.8; ctx.stroke(top);

            // How many of a tower's blocks have landed, and where the falling one is
            towers.forEach(t => {
                t.parts = []; t.shown = 0;
                for (let n = 0; n < t.count; n++) {
                    const a = started === null ? 0 : still() ? 1 : Math.min(1, Math.max(0, (now - started - t.i * NEXT_TOWER - n * NEXT_BLOCK) / FALL));
                    if (!a) break;
                    t.shown = n + a;
                    t.parts.push(n * block + (1 - a) * (1 - a) * 16);
                }
            });

            // Shadows, on the land only, always away from the light at the upper left
            ctx.save(); ctx.clip(top);
            const square = [[-HALF, -HALF], [HALF, -HALF], [HALF, HALF], [-HALF, HALF]];
            towers.forEach(t => {
                const len = t.shown * block * 0.5, dx = len * (c + 0.35 * s), dy = len * (0.35 * c - s);
                if (!len) return;
                ctx.fillStyle = tone(0.38);
                const near = square.map(([a, b]) => [t.x + a, t.y + b]), away = near.map(([a, b]) => [a + dx, b + dy]);
                ctx.beginPath(); add(away.map(q => at(...q, 0))); ctx.fill();
                near.forEach((q, i) => { const j = (i + 1) % 4; ctx.beginPath(); add([q, near[j], away[j], away[i]].map(v => at(...v, 0))); ctx.fill(); });
            });
            ctx.restore();

            // Member countries with no approved post yet: a hollow square, drawn over
            // the shadows so that none hides it
            const hollow = t => paint(t.pts, tone(hot === t.p.flag ? 1 : 0.02), tone(1), 1.5);
            quiet.forEach(t => {
                t.pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => at(t.x + a * 1.1, t.y + b * 1.1, 0));
                hollow(t);
            });

            // The towers, back to front; the one pointed at goes last, so nothing hides it
            const order = towers.slice().sort((a, b) => (a.p.flag === hot) - (b.p.flag === hot) || far(b.x, b.y) - far(a.x, a.y));
            order.forEach(t => {
                const dim = hot && hot !== t.p.flag;
                const shade = v => tone(dim ? 0.2 + (v - 0.2) * 0.3 : v);
                const lit = hot === t.p.flag;
                const q = square.map(([a, b]) => [t.x + a, t.y + b]);
                t.faces = [];
                const parts = t.parts.map(z => {
                    const walls = [];
                    q.forEach((a, i) => {
                        const b = q[(i + 1) % 4], nx = (a[0] + b[0]) / 2 - t.x, ny = (a[1] + b[1]) / 2 - t.y;
                        if (far(nx, ny) < -1e-3) walls.push({ pts: [at(...a, z), at(...b, z), at(...b, z + block), at(...a, z + block)], left: nx * c - ny * s < 0 });
                    });
                    return { walls, roof: q.map(p => at(...p, z + block)) };
                });
                parts.forEach(b => { b.walls.concat({ pts: b.roof }).forEach(f => { t.faces.push(f.pts); paint(f.pts, null, shade(1), lit ? 6 : 4); }); });
                const seam = dim ? shade(0.4) : tone(0);
                parts.forEach(b => {
                    b.walls.forEach(f => paint(f.pts, shade(lit ? 1 : f.left ? 0.66 : 0.9), seam, 1));
                    paint(b.roof, shade(lit ? 0.75 : 0.42), seam, 1);
                });
                const v = at(t.x, t.y, t.shown * block);
                t.lx = v[0]; t.ly = v[1] - HALF * scale * 1.3;
            });

            quiet.forEach(t => {
                const on = hot === t.p.flag, v = at(t.x, t.y, 0), wide = t.el.offsetWidth, high = t.el.offsetHeight;
                if (on) hollow(t);
                t.el.style.visibility = on ? 'visible' : 'hidden';
                t.el.style.transform = `translate(${Math.min(w - wide, Math.max(0, v[0] - wide / 2))}px, ${v[1] - high - 1.8 * scale}px)`;
            });

            // Labels stand on their towers; two that would touch step aside
            for (let n = 0; n < 30; n++) towers.forEach((a, i) => towers.slice(i + 1).forEach(b => {
                const ox = (a.w + b.w) / 2 + 4 - Math.abs(a.lx - b.lx), oy = (a.h + b.h) / 2 + 4 - Math.abs(a.ly - b.ly);
                if (ox > 0 && oy > 0) { const d = (a.lx < b.lx ? -1 : 1) * ox / 2; a.lx += d; b.lx -= d; }
            }));
            towers.forEach(t => {
                t.lx = Math.min(w - t.w / 2, Math.max(t.w / 2, t.lx));
                t.ly = Math.max(t.h, t.ly);
                t.el.style.transform = `translate(${t.lx - t.w / 2}px, ${t.ly - t.h}px)`;
                t.el.style.visibility = t.shown ? 'visible' : 'hidden';
                t.el.classList.toggle('is-hot', hot === t.p.flag);
                t.el.classList.toggle('is-dim', !!hot && hot !== t.p.flag);
            });
        }

        function run() {
            if (!raf) raf = requestAnimationFrame(now => {
                raf = 0;
                draw(now);
                if (started !== null && now - started < buildTime && !still()) run();
            });
        }

        // The country under the pointer: its label or its tower, nearest first
        function countryAt(e) {
            const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
            const c = Math.cos(yaw * RAD), s = Math.sin(yaw * RAD);
            const label = towers.find(t => t.shown && Math.abs(x - t.lx) <= t.w / 2 && y <= t.ly && y >= t.ly - t.h);
            if (label) return label.p.flag;
            const front = towers.slice().sort((a, b) => (a.x * s + a.y * c) - (b.x * s + b.y * c));
            const tower = front.find(t => t.faces.some(f => within(f, x, y)));
            if (tower) return tower.p.flag;
            // A little room round the small squares
            const square = quiet.find(t => t.pts.length && Math.hypot(x - (t.pts[0][0] + t.pts[2][0]) / 2, y - (t.pts[0][1] + t.pts[2][1]) / 2) < 12);
            return square ? square.p.flag : null;
        }
        function point(flagNow) {
            canvas.style.cursor = flagNow ? 'pointer' : '';
            if (flagNow === hot) return;
            hot = flagNow;
            onHover(hot);
            run();
        }

        canvas.addEventListener('pointerdown', e => {
            if (e.button) return;
            press = { x: e.clientX, y: e.clientY, yaw, moved: false, flag: countryAt(e) };
            canvas.setPointerCapture(e.pointerId);
        });
        canvas.addEventListener('pointermove', e => {
            if (!press) { if (e.pointerType === 'mouse') point(countryAt(e)); return; }
            const dx = e.clientX - press.x;
            if (!press.moved && Math.hypot(dx, e.clientY - press.y) < 6) return;
            if (!press.moved) { press.moved = true; point(null); box.classList.add('is-turning'); }
            yaw = press.yaw + dx * 0.4;     // it stays where it is left
            run();
        });
        const release = e => {
            const was = press;
            press = null;
            box.classList.remove('is-turning');
            if (e.type !== 'pointerup' || !was || was.moved) return;
            if (towers.some(t => t.p.flag === was.flag)) onOpen(was.flag, e);
            else point(was.flag);       // a tap on a hollow square names it, one elsewhere clears it
        };
        canvas.addEventListener('pointerup', release);
        canvas.addEventListener('pointercancel', release);
        canvas.addEventListener('pointerleave', e => { if (!press && e.pointerType === 'mouse') point(null); });

        const refresh = () => { size(); draw(performance.now()); };
        readColours(); refresh();
        if (document.fonts) document.fonts.ready.then(refresh);
        new ResizeObserver(refresh).observe(canvas);
        // The towers go up the first time the map is seen
        new IntersectionObserver((entries, watcher) => {
            if (!entries.some(e => e.isIntersecting)) return;
            watcher.disconnect();
            started = performance.now();
            run();
        }, { threshold: 0.3 }).observe(canvas);
        document.addEventListener('pb:theme', () => { readColours(); run(); });
        document.addEventListener('pb:fx', run);

        return { point(flagNow) { if (hot !== flagNow) { hot = flagNow; run(); } } };
    };
})();
