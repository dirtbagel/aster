// The moon's picture, shared by the night sky, the World page, My page and the phone page (1.7).

// The darker plains, roughly where they are seen from the north: [x, y, size, strength] on a disc of radius 1.
const SEAS = [[-0.34, -0.36, 0.42, 0.15], [0.24, -0.4, 0.3, 0.14], [0.46, -0.1, 0.3, 0.15], [-0.6, 0.06, 0.44, 0.13], [-0.24, 0.36, 0.3, 0.1], [0.62, 0.2, 0.2, 0.08]];
let made = 0;

// The moon as it looks: a dim disc (the side in shadow, faintly lit by the Earth) with the lit part
// over it, its shadow line softened the way the real one is, and the seas just showing.
// phase 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. Lit on the
// right while waxing, on the left while waning (as seen from the north).
export function moonSvg(x, y, r, phase, fraction) {
  const id = `mn${++made}`; // each picture's own gradients and mask
  const waxing = phase < 0.5;
  const n = (v) => (v * r).toFixed(2);
  const rx = n(Math.abs(1 - 2 * fraction));
  const limb = waxing ? 1 : 0; // the bright edge, top to bottom
  const term = (fraction < 0.5) === waxing ? 0 : 1; // the shadow line, back to the top
  // The bright edge is drawn a little past the disc, so that only the shadow line is soft.
  const R = n(1.12), soft = n(0.055);
  const lit = fraction > 0.99 ? `<circle r="${R}" fill="#fff"/>`
    : fraction < 0.01 ? ''
    : `<path d="M0 ${-R} A${R} ${R} 0 0 ${limb} 0 ${R} A${rx} ${R} 0 0 ${term} 0 ${-R} Z" fill="#fff" filter="url(#${id}b)"/>`;
  const seas = SEAS.map(([a, b, s, o]) => `<circle cx="${n(a)}" cy="${n(b)}" r="${n(s)}" fill="url(#${id}s)" opacity="${(o * 2.4).toFixed(2)}"/>`).join('');
  return `<g transform="translate(${x} ${y})"><defs>`
    + `<radialGradient id="${id}l" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fffdf4"/><stop offset=".72" stop-color="#f6f1e2"/><stop offset="1" stop-color="#dcd5c1"/></radialGradient>`
    + `<radialGradient id="${id}s"><stop offset="0" stop-color="#8d8a86"/><stop offset=".55" stop-color="#8d8a86" stop-opacity=".6"/><stop offset="1" stop-color="#8d8a86" stop-opacity="0"/></radialGradient>`
    + `<filter id="${id}b" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${soft}"/></filter>`
    + `<mask id="${id}m" maskUnits="userSpaceOnUse" x="${n(-1.2)}" y="${n(-1.2)}" width="${n(2.4)}" height="${n(2.4)}">${lit}</mask></defs>`
    + `<circle r="${r}" fill="#232842" stroke="rgba(244,241,230,0.16)" stroke-width="${n(0.03)}"/>`
    + `<g mask="url(#${id}m)"><circle r="${r}" fill="url(#${id}l)"/>${seas}</g></g>`;
}
