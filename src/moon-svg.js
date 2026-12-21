// The moon's picture, shared by the World page, My page and the phone page (1.7).

// The moon as it looks: a dark disc with the lit part drawn over it.
// phase 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. Lit on the
// right while waxing, on the left while waning (as seen from the north).
export function moonSvg(x, y, r, phase, fraction) {
  const waxing = phase < 0.5;
  const rx = (r * Math.abs(1 - 2 * fraction)).toFixed(2);
  const limb = waxing ? 1 : 0; // the bright edge, top to bottom
  const term = (fraction < 0.5) === waxing ? 0 : 1; // the shadow line, back to the top
  const lit = fraction > 0.99 ? `<circle r="${r}" fill="#f4f1e6"/>`
    : fraction < 0.01 ? ''
    : `<path d="M0 ${-r} A${r} ${r} 0 0 ${limb} 0 ${r} A${rx} ${r} 0 0 ${term} 0 ${-r} Z" fill="#f4f1e6"/>`;
  return `<g transform="translate(${x} ${y})"><circle r="${r}" fill="#2b3050" stroke="rgba(244,241,230,0.35)" stroke-width="1"/>${lit}</g>`;
}
