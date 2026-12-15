// When the reader stops scrolling among the works, the page glides to a work, so its demo starts instead
// of waiting on a frame caught between two. It lands on the next work the way the reader was going, so a
// scroll never ends up carried backwards. Only the works snap: the top of the page and everything after
// the last work scroll freely.
const OVERSHOOT = 0.12;                              // share of the gap past a work's landing spot that still counts as that work

// at: how far into a work's pinned stretch to land. start(i, from, to) is called as a glide sets off for
// work i, and end(arrived) once it lands or the reader stops it.
export function settle(works, { at, start, end }) {
  let timer = 0, touching = false, glide = 0, set = 0;   // glide: the next frame of a glide; set: where it last put the page
  let home = -1, was = scrollY;                      // the work last landed on (or heading for), and where the page stood then
  let held = false;                                  // a glide was stopped and the page hasn't moved since

  const top = (el) => el.getBoundingClientRect().top + scrollY;
  const spots = () => works.map((el) => Math.round(top(el) + (el.offsetHeight - innerHeight) * at));

  // which work to land on from y, going dir; -1 lets the page go
  function target(y, dir, m) {
    const last = m.length - 1, end = works[last];
    if (y < m[0]) return dir > 0 && y > top(works[0]) - innerHeight / 2 ? 0 : -1;                         // coming down from the top
    if (y > m[last]) return dir < 0 && y < top(end) + end.offsetHeight - innerHeight / 2 ? last : -1;     // coming back up from below
    let k = 0;
    while (k < last - 1 && y >= m[k + 1]) k++;
    const f = (y - m[k]) / (m[k + 1] - m[k]);
    // leaving the work it stood on always moves on; arriving from further away forgives a small overshoot
    if (dir > 0) return home === k || f >= OVERSHOOT ? k + 1 : k;
    return home === k + 1 || f <= 1 - OVERSHOOT ? k : k + 1;
  }

  function land() {
    timer = 0;
    if (touching || glide) return;
    const y = scrollY, m = spots(), on = m.findIndex((v) => Math.abs(v - y) < 2), dir = Math.abs(y - was) < 1 ? 0 : Math.sign(y - was), resume = held;
    held = false;
    if (on >= 0) { home = on; was = y; return; }     // already on a work
    // nothing moved since the last landing; a glide stopped by an event that didn't scroll (a pinch, a
    // tap, a trackpad touched and let go) carries on to where it was going
    if (!dir) { if (resume && home >= 0) go(m[home], home); return; }
    const i = target(y, dir, m);
    was = y; home = i;
    if (i >= 0) go(m[i], i);
  }

  // The glide is drawn here rather than left to the browser's smooth scroll, whose curve on a two-screen
  // move peaks near 130 px a frame. This one eases in and out at about a third of that, and moves the
  // page inside the frame, before the dots draw, so the picture and the words stay together.
  function go(y, i) {
    const from = scrollY, d = y - from, ms = Math.min(1200, Math.max(450, 400 + Math.abs(d) * 0.35));
    let t0 = 0;
    set = from;
    const step = (now) => {
      if (Math.abs(scrollY - set) > 2) { stop(); return; }   // something else moved the page: the reader has it
      t0 ||= now;
      const f = Math.min(1, (now - t0) / ms);
      set = from + d * (1 - Math.cos(Math.PI * f)) / 2;
      scrollTo({ top: set, behavior: "instant" });
      if (f < 1) { glide = requestAnimationFrame(step); return; }
      glide = 0; was = scrollY;
      requestAnimationFrame(() => end(true));        // after the last frame's scroll event, which would push the demo back
    };
    glide = requestAnimationFrame(step);
    start(i, from, y);
  }

  // the reader takes over: a glide stops where it is, and their own scroll counts from there. That is
  // where the glide last put the page: the wheel listener is passive, so its scroll may already be done.
  function stop() {
    if (!glide) return;
    cancelAnimationFrame(glide);
    glide = 0; was = set; held = true;
    end(false);
    if (!touching) wait(260);                        // in case the reader's event never scrolls
  }

  const wait = (ms) => { clearTimeout(timer); timer = setTimeout(land, ms); };
  // scrollend says when the wheel, the fling or a link's own smooth scroll has stopped. Without it, a
  // quiet spell stands in; with it, that would cut a smooth scroll short on any frame slower than the
  // spell. The waits outlast the pause between two wheel notches, and nothing moves while a finger is down.
  const ends = "onscrollend" in window;
  const quiet = () => { if (!ends || held) wait(260); };   // held: a finger that stopped a glide may lift without scrolling
  addEventListener("scroll", () => (ends ? clearTimeout(timer) : wait(260)), { passive: true });
  addEventListener("scrollend", () => wait(160));
  addEventListener("wheel", stop, { passive: true });
  addEventListener("keydown", stop);
  addEventListener("pointerdown", stop);              // a click on a link starts its own scroll
  addEventListener("touchstart", () => { touching = true; clearTimeout(timer); stop(); }, { passive: true });
  addEventListener("touchend", () => { touching = false; quiet(); }, { passive: true });
  addEventListener("touchcancel", () => { touching = false; quiet(); }, { passive: true });
}
