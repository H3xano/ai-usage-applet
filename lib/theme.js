const STOPS = [
  { at: 0, color: [67, 160, 71] },   // green
  { at: 50, color: [249, 199, 79] }, // yellow
  { at: 75, color: [243, 114, 44] }, // orange
  { at: 90, color: [230, 57, 70] },  // red
];

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function rgbToHex([r, g, b]) {
  const h = (n) => n.toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function colorForPercent(percent) {
  const p = Math.max(0, Math.min(100, percent));
  if (p <= STOPS[0].at) return rgbToHex(STOPS[0].color);
  for (let i = 0; i < STOPS.length - 1; i++) {
    const cur = STOPS[i];
    const next = STOPS[i + 1];
    if (p >= cur.at && p <= next.at) {
      const t = (p - cur.at) / (next.at - cur.at);
      const rgb = cur.color.map((c, idx) => lerp(c, next.color[idx], t));
      return rgbToHex(rgb);
    }
  }
  return rgbToHex(STOPS[STOPS.length - 1].color);
}

module.exports = { colorForPercent };
