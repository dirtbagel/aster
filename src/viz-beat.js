// Hearing the bass (1.8.2), for the visualizer's Constellation style. It gives two things from the
// levels as they arrive (0 to 1, deepest first):
// - `bass`: how strong the low end is right now against this song's own quiet and loud, 0 to 1,
//   so a softly mastered song moves the picture as much as a loud one.
// - `hit`: a drum or bass note has just struck, with how hard (0 to 1), or 0.
// A strike is a sudden rise across the low bands that stands clear of how much they usually rise,
// so steady bass, a swelling synth or a guitar that lifts everything at once doesn't count.
const LOW = 5; // bands of about 23 to 115 Hz: kick drums and the bottom of a bass guitar
const GAP = 170; // ms between strikes at the least

export function beatSensor() {
  let last = new Float32Array(LOW), lastMid = 0;
  let lo = 0.2, hi = 0.5; // this song's quiet and loud low end, slowly followed
  let usual = 0.02, spread = 0.02; // how much the low end usually rises from one reading to the next
  let at = -1e9, bass = 0;
  return {
    hear(levels, now, dt) {
      if (levels.length < 20) return { bass: 0, hit: 0 };
      let sum = 0, rise = 0;
      for (let i = 0; i < LOW; i++) {
        const w = i < 3 ? 1 : 0.6; // the deepest count most
        sum += levels[i] * w;
        rise += Math.max(0, levels[i] - last[i]) * w;
        last[i] = levels[i];
      }
      sum /= 4.2; rise /= 4.2;
      let mid = 0;
      for (let i = 8; i < 20; i++) mid += levels[i];
      mid /= 12;
      const midRise = Math.max(0, mid - lastMid);
      lastMid = mid;
      // Follow the song's range: out to a new extreme quickly, back in over several seconds.
      const k = (ms) => 1 - Math.exp(-dt / ms);
      hi += (sum - hi) * (sum > hi ? k(120) : k(7000));
      lo += (sum - lo) * (sum < lo ? k(250) : k(9000));
      const range = Math.max(0.16, hi - lo);
      const want = sum < 0.05 ? 0 : Math.min(1, Math.max(0, (sum - lo) / range));
      bass += (want - bass) * (want > bass ? k(45) : k(220));
      let hit = 0;
      if (rise > usual + 2.2 * spread && rise > 0.05 && rise > midRise * 1.4 && sum > lo + range * 0.35 && now - at > GAP) {
        at = now;
        hit = Math.min(1, 0.35 + rise / range);
      }
      usual += (rise - usual) * k(1500);
      spread += (Math.abs(rise - usual) - spread) * k(1500);
      return { bass, hit };
    },
    reset() { last = new Float32Array(LOW); lastMid = 0; lo = 0.2; hi = 0.5; usual = spread = 0.02; at = -1e9; bass = 0; },
  };
}
