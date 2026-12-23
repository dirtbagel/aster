// Text that doesn't fit scrolls slowly across and back, the way car stereos,
// Apple Music and Spotify show long song titles: a pause, a gentle slide to
// the end, a pause, and back. Only when the text is actually cut off; with
// animations off in Windows it stays cut off with "…" as before.

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const SPEED = 36; // pixels a second

// Only text kept to one line slides. A title that may wrap onto a second line is cut short there
// instead: as a sliding block it would escape its two lines and push the buttons out of the window.
const oneLine = (el) => getComputedStyle(el).whiteSpace.startsWith('nowrap');

function fit(el) {
  const inner = el.querySelector(':scope > .mq-in');
  const text = el.textContent;
  // Measure the plain text first
  if (inner) { el.classList.remove('mq-on'); }
  const over = el.scrollWidth - el.clientWidth;
  if (over <= 2 || !oneLine(el) || calm.matches || !el.offsetParent || el.classList.contains('mq-never')) {
    if (inner) el.textContent = text; // unwrap
    el.classList.remove('mq-on');
    return;
  }
  const span = inner ?? document.createElement('span');
  if (!inner) { span.className = 'mq-in'; span.textContent = text; el.replaceChildren(span); }
  el.classList.add('mq-on'); // makes the span a block of its own, so it can be measured
  const dist = Math.max(0, span.offsetWidth - (el.clientWidth - (parseFloat(getComputedStyle(el).paddingLeft) || 0)));
  el.style.setProperty('--mq-dist', `${-dist}px`);
  el.style.setProperty('--mq-time', `${(2 * dist / SPEED + 6).toFixed(1)}s`);
}

export function marquee(el) {
  if (!el) return;
  let busy = false;
  const run = () => {
    if (busy) return;
    busy = true;
    requestAnimationFrame(() => { fit(el); busy = false; });
  };
  // New text (a new song) or a new size (window resized, player moved to another page)
  new MutationObserver((list) => {
    if (list.some((m) => m.target === el && [...m.addedNodes].some((n) => n.nodeType === 3))) run();
  }).observe(el, { childList: true });
  new ResizeObserver(run).observe(el);
  calm.addEventListener('change', run);
  run();
}
