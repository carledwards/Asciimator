import { charAxes, isBoxChar, N, S, E, W } from '../tools/BoxDrawing';

/** A filled rectangle, in pixels relative to the cell's top-left corner. */
export interface GlyphRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Opacity for shade characters (░ ▒ ▓); 1 otherwise */
  alpha: number;
}

/**
 * Box-drawing and block characters as rectangles, so images show solid lines
 * that meet at cell edges. Fonts draw these glyphs smaller than a cell, which
 * leaves gaps and makes boxes look dashed. Returns null for any other character
 * (draw it with the font as usual).
 */
export function glyphRects(ch: string, cw: number, chh: number): GlyphRect[] | null {
  const block = blockRects(ch, cw, chh);
  if (block) return block;
  if (!isBoxChar(ch)) return null;

  const { connections, v, h } = charAxes(ch);
  const style = v === h ? v : 'mixed';
  const t = Math.max(1, Math.round(cw / 8));           // line thickness
  const cx = Math.round(cw / 2 - t / 2);                // left of a centered vertical line
  const cy = Math.round(chh / 2 - t / 2);               // top of a centered horizontal line
  const rects: GlyphRect[] = [];
  const add = (x: number, y: number, w: number, h: number) => {
    if (w > 0 && h > 0) rects.push({ x, y, w, h, alpha: 1 });
  };
  const has = (dir: number) => (connections & dir) !== 0;

  if (style === 'single') {
    if (has(E)) add(cx, cy, cw - cx, t);
    if (has(W)) add(0, cy, cx + t, t);
    if (has(S)) add(cx, cy, t, chh - cy);
    if (has(N)) add(cx, 0, t, cy + t);
    return rects;
  }

  // Double lines: two parallel strokes per arm, ending where they meet the
  // strokes of the other arms so corners and junctions close cleanly.
  const d = Math.max(t + 1, Math.round(cw / 5));        // offset of each stroke from the center
  const left = cx - d, right = cx + d;                  // x of the two vertical strokes
  const top = cy - d, bottom = cy + d;                  // y of the two horizontal strokes

  if (style === 'mixed') {
    const through = (a: number, b: number) => has(a) && has(b);
    if (v === 'double') {
      // Two vertical strokes; single horizontal arms reach the nearer stroke
      const y0 = has(N) ? 0 : cy, y1 = has(S) ? chh : cy + t;
      add(left, y0, t, y1 - y0);
      add(right, y0, t, y1 - y0);
      if (has(E)) { const x = through(N, S) ? right : left; add(x, cy, cw - x, t); }
      if (has(W)) { const x = through(N, S) ? left : right; add(0, cy, x + t, t); }
    } else {
      // Two horizontal strokes; single vertical arms reach the nearer stroke
      const x0 = has(W) ? 0 : cx, x1 = has(E) ? cw : cx + t;
      add(x0, top, x1 - x0, t);
      add(x0, bottom, x1 - x0, t);
      if (has(S)) { const y = through(E, W) ? bottom : top; add(cx, y, t, chh - y); }
      if (has(N)) { const y = through(E, W) ? top : bottom; add(cx, 0, t, y + t); }
    }
    return rects;
  }

  if (has(E)) {
    const topStart = has(N) ? right : has(S) ? left : cx;
    const bottomStart = has(S) ? right : has(N) ? left : cx;
    add(topStart, top, cw - topStart, t);
    add(bottomStart, bottom, cw - bottomStart, t);
  }
  if (has(W)) {
    const topEnd = has(N) ? left : has(S) ? right : cx;
    const bottomEnd = has(S) ? left : has(N) ? right : cx;
    add(0, top, topEnd + t, t);
    add(0, bottom, bottomEnd + t, t);
  }
  if (has(S)) {
    const leftStart = has(W) ? bottom : has(E) ? top : cy;
    const rightStart = has(E) ? bottom : has(W) ? top : cy;
    add(left, leftStart, t, chh - leftStart);
    add(right, rightStart, t, chh - rightStart);
  }
  if (has(N)) {
    const leftEnd = has(W) ? top : has(E) ? bottom : cy;
    const rightEnd = has(E) ? top : has(W) ? bottom : cy;
    add(left, 0, t, leftEnd + t);
    add(right, 0, t, rightEnd + t);
  }
  return rects;
}

function blockRects(ch: string, cw: number, chh: number): GlyphRect[] | null {
  const halfW = Math.round(cw / 2);
  const halfH = Math.round(chh / 2);
  const full = (alpha: number) => [{ x: 0, y: 0, w: cw, h: chh, alpha }];
  switch (ch) {
    case '█': return full(1);
    case '▓': return full(0.75);
    case '▒': return full(0.5);
    case '░': return full(0.25);
    case '▀': return [{ x: 0, y: 0, w: cw, h: halfH, alpha: 1 }];
    case '▄': return [{ x: 0, y: halfH, w: cw, h: chh - halfH, alpha: 1 }];
    case '▌': return [{ x: 0, y: 0, w: halfW, h: chh, alpha: 1 }];
    case '▐': return [{ x: halfW, y: 0, w: cw - halfW, h: chh, alpha: 1 }];
    default: return null;
  }
}
