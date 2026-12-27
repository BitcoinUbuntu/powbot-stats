/* Brings the robot to life only after the page itself has finished loading, and only when he is near the screen.
   Put data-robot on a box holding his still picture. Visitors who ask for less data or less motion, and old browsers,
   keep the still picture and download nothing more. A click on him takes a photo (only drawn), a drag turns him.
     data-robot-after="selector"   wait for that to appear first, so on a slow line he never holds up the page's own figures
     data-robot-pause              adds a pause button right after the box; paused, he goes back to the pose of the still picture.
                                   The choice is kept in this browser, for every page he is on, until play is pressed
     data-robot-follow             on a box round him that stays in view (position: sticky) inside a lane: he moves down the lane as the page is read */
(() => {
  const box = document.querySelector("[data-robot]"), net = navigator.connection || {}, here = new URL(".", document.currentScript.src);
  if (!box || net.saveData || /2g/.test(net.effectiveType || "") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (typeof DecompressionStream === "undefined" || !window.WebGL2RenderingContext) return;
  const page = document.documentElement, effectsOff = () => page.classList.contains("fx-off");  // the dashboard's "Screen effects" switch
  const TRAIL = 70, FOOT = 84;   // pixels: the furthest he falls behind, and the space kept under him for the "Top" button
  const KEY = "pb-robot";        // where "paused" is kept; storage can be blocked, and then the choice lasts for this page only
  let robot = null, button = null, begun = false, paused = false;
  const recall = () => { if ("robotPause" in box.dataset) try { paused = localStorage.getItem(KEY) === "paused"; } catch { /* as he is */ } };
  const keep = () => { try { if (paused) localStorage.setItem(KEY, "paused"); else localStorage.removeItem(KEY); } catch { /* not remembered */ } };

  const script = name => new Promise((done, failed) => {
    const s = document.createElement("script"); s.src = new URL(name, here); s.onload = done; s.onerror = failed; document.head.append(s);
  });
  async function wake() {
    try {
      await Promise.all([script("robot-model.js"), script("robot.js")]);
      const canvas = document.createElement("canvas"); canvas.setAttribute("aria-hidden", "true"); box.append(canvas);
      const live = await startRobot(canvas);
      if (!live) { canvas.remove(); return; }
      canvas.addEventListener("webglcontextlost", () => { live.stop(); robot = null; box.classList.remove("is-live"); button?.remove(); });
      if ("robotPause" in box.dataset) addButton();
      const check = () => { if (live.stats.frames > 1) { robot = live; box.classList.add("is-live"); show(); } else requestAnimationFrame(check); };
      check();
    } catch { /* the still picture stays */ }
  }
  function addButton() {
    button = document.createElement("button"); button.type = "button"; button.className = "robot-pause"; button.hidden = true;
    button.innerHTML = '<svg viewBox="0 0 11 11" width="22" height="22" shape-rendering="crispEdges" aria-hidden="true" focusable="false"><path fill="currentColor"/></svg>';
    button.addEventListener("click", () => { paused = !paused; keep(); show(); });
    box.after(button);
  }
  function show() {
    if (!robot) { begin(); return; }
    const still = paused || effectsOff();
    if (still) robot.pause(); else robot.resume();
    if (!button) return;
    button.hidden = effectsOff();
    button.title = paused ? "Play the robot" : "Pause the robot"; button.setAttribute("aria-label", button.title);
    button.querySelector("path").setAttribute("d", paused ? "M3 2h2v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-2z" : "M3 2h2v7h-2zM6 2h2v7h-2z");
  }
  function travel() {   // down his lane in step with the reading; scrolling also carries him along for a moment, then he rolls back
    const place = box.closest("[data-robot-follow]"), rider = place?.firstElementChild, lane = place?.parentElement;
    if (!rider) return;
    let scrolled = scrollY, was = null, away = 0, speed = 0, last = 0, moving = false;
    const spot = () => {                      // where he belongs, in pixels from the top of the screen
      const { top, height } = lane.getBoundingClientRect(), start = top + scrollY, room = height - place.offsetHeight;
      const end = start + height - innerHeight + FOOT;   // scrolled this far, the end of his lane is on screen
      return top + room * Math.max(0, Math.min(1, scrollY / Math.max(1, end)));
    };
    const roll = time => {
      const dt = Math.min(0.05, last ? (time - last) / 1000 : 0.016), follows = getComputedStyle(place).position === "sticky", now = follows ? spot() : 0; last = time;
      const slipped = follows && was !== null ? scrollY - scrolled + now - was : 0; scrolled = scrollY; was = follows ? now : null;   // how far the page moved past him
      if (!robot || robot.paused || Math.abs(slipped) > innerHeight) away = speed = 0;
      else {
        away = Math.max(-TRAIL, Math.min(TRAIL, away - slipped * 0.35));
        for (let k = 0; k < 4; k++) { speed += (-60 * away - 13 * speed) * dt / 4; away += speed * dt / 4; }
      }
      moving = Math.abs(away) > 0.2 || Math.abs(speed) > 2 || Math.abs(slipped) > 0;
      if (!moving) away = speed = last = 0;
      rider.style.transform = follows ? `translateY(${(now - place.getBoundingClientRect().top + away).toFixed(1)}px)` : "";
      if (moving) requestAnimationFrame(roll);
    };
    const start = () => { if (!moving) { moving = true; requestAnimationFrame(roll); } };
    addEventListener("scroll", start, { passive: true }); addEventListener("resize", start); start();
  }
  function begin() {
    if (begun || effectsOff()) return;
    begun = true;
    const watch = () => new IntersectionObserver(([e], me) => { if (e.isIntersecting) { me.disconnect(); wake(); } }, { rootMargin: "300px" }).observe(box);
    const ready = () => { const first = box.dataset.robotAfter; if (!first || document.querySelector(first)) watch(); else setTimeout(ready, 250); };
    if (document.readyState === "complete") ready(); else addEventListener("load", () => setTimeout(ready, 200));
  }
  new MutationObserver(show).observe(page, { attributes: true, attributeFilter: ["class"] });
  addEventListener("pageshow", e => { if (e.persisted) { recall(); show(); } });   // the Back button can bring a page back as it was left, before the choice changed
  recall();
  travel();
  begin();
})();
