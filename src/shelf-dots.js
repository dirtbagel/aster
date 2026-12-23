// The dot pictures on Retromorphism's save cards (shelf.js): 42 × 25 dots in four strengths, as a
// mask the card's screen is lit through (styles/retro/shelf.css).

const W = 42, H = 25;
export const DOTS = {
  file: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACoAAAAZCAYAAABHLbxYAAAAlUlEQVR4nO2WQQ6AMAgEF+O7PfjxelGjvbSwSIPpJN4kTBa0lVIKMrCMFugljehqrNPuixj73FhFNc3L+VCyUaMX6KfwInJHKdko0Wv8gFGW2dFe6t0cJtpqTH/xgI+oi0gLD9G9872NaSLGs575L5pqZ6LetTNR79ovE6USrEmT6O8vzgB5bdNiFQ05Np+kGf0U9eYA2zUmM/SD2HYAAAAASUVORK5CYII=',
  folder: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACoAAAAZCAYAAABHLbxYAAAAiElEQVR4nO2WwQoAIQhEddnv7rA/7l5lWdCJiTB8t0LiJYOlZiYVuHYLZGlRNjdYHwVaZ0UiEFFLiGRqpkA7GqESd93XpmGLIgJQ99kZXQYqyswfdOljx5Pn+awHsD8EpExHy4gq8HtiD/Ol48nTGf2jjOiRGUU+HNnz0ux8QiHKZLRF2ZQRfQE3FRs+w+zfjQAAAABJRU5ErkJggg==',
};

// Neighbouring dots round up or down by turns, which reads as the shades in between.
const TURNS = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** A picture as dots: [lit on a dark screen, dark on a lit one]. `pic` is a canvas. */
export function dotted(pic) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d', { willReadFrequently: true });
  const k = Math.max(W / pic.width, H / pic.height); // fills the screen, cut evenly at the edges
  c.imageSmoothingQuality = 'high';
  c.fillRect(0, 0, W, H);
  c.drawImage(pic, (W - pic.width * k) / 2, (H - pic.height * k) / 2, pic.width * k, pic.height * k);
  const grey = Array.from({ length: W * H }, (_, i) => i * 4).map(((px) => (i) => (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255)(c.getImageData(0, 0, W, H).data));
  // Stretched from its own darkest to its lightest, so a dim photo still shows.
  const low = Math.min(...grey), wide = Math.max(...grey) - low || 1;
  const mask = (dark) => {
    const out = c.createImageData(W, H);
    grey.forEach((g, i) => {
      const v = (g - low) / wide, turn = (TURNS[(i % W % 4) + (Math.floor(i / W) % 4) * 4] + 0.5) / 16;
      out.data[i * 4 + 3] = Math.min(3, Math.floor((dark ? 1 - v : v) * 3 + turn)) * 85;
    });
    c.putImageData(out, 0, 0);
    return cv.toDataURL();
  };
  return [mask(false), mask(true)];
}
