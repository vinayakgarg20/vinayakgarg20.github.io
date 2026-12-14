// Magic Annotator page: keep a tally of the reader's own clicks on the live slide, so they can see how
// often the stand-in method agrees with 10x's outline. It reads the readout line that js/modes.js
// writes after each click; a click that drew nothing adds no dot.
const fig = document.querySelector(".viewer[data-mode='outline']");
const readout = fig?.querySelector(".v-readout");
const tally = fig?.querySelector(".ma-tally");

if (readout && tally) {
  const strip = tally.querySelector(".ma-strip"), text = tally.querySelector(".ma-tally-text");
  const runs = [];
  const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  new MutationObserver(() => {
    const t = readout.textContent;
    const ms = /Outlined in (\d+) ms/.exec(t), iou = /outline (\d+)%/.exec(t);
    if (!ms || !iou) return;
    runs.push({ ms: Number(ms[1]), iou: Number(iou[1]) });
    const dot = document.createElement("span");
    dot.className = "ma-dot";
    dot.style.setProperty("--x", String(Math.min(100, runs.at(-1).iou) / 100));
    strip.append(dot);
    const n = runs.length, iouMid = Math.round(median(runs.map((r) => r.iou))), msMid = Math.round(median(runs.map((r) => r.ms)));
    text.textContent = (n === 1 ? `Your click: ${iouMid}% overlap in ${msMid} ms.` : `Your ${n} clicks: median overlap ${iouMid}%, median time ${msMid} ms.`)
      + " The dashed tick is the 57% median from the cells I tried.";
    tally.hidden = false;
  }).observe(readout, { childList: true, characterData: true, subtree: true });
}
