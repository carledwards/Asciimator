import type { BoxShape, Position, ShapeKind } from '../core/types';
import { boxOutline, isLineStyle, OutlinePoint, N, S, E, W } from '../tools/BoxDrawing';

/** What a part of a shape under the mouse does when dragged */
export type ShapePart = 'corner' | 'edge' | 'inside';

export const shapeKind = (s: BoxShape): ShapeKind => s.kind ?? 'box';

export const KIND_NAMES: Record<ShapeKind, string> = { box: 'Box', ellipse: 'Circle', line: 'Line', text: 'Text' };

/** Labels go inside boxes and circles that have room for one */
export function canHaveLabel(s: BoxShape): boolean {
  const kind = shapeKind(s);
  return kind === 'box' || kind === 'ellipse';
}

/** A text object's size: its longest line by its number of lines. */
export function textSize(text: string): { w: number; h: number } {
  const lines = text.split('\n');
  return { w: Math.max(1, ...lines.map(l => [...l].length)), h: Math.max(1, lines.length) };
}

/** A line's two ends, in drawing order. */
export function lineEnds(s: BoxShape): [Position, Position] {
  const x2 = s.x + s.w - 1;
  const y2 = s.y + s.h - 1;
  return s.flip
    ? [{ x: x2, y: s.y }, { x: s.x, y: y2 }]
    : [{ x: s.x, y: s.y }, { x: x2, y: y2 }];
}

/**
 * Set a line's ends (anchor stays put, the other end goes to pos). Box-line
 * styles only run straight across or down, so the free end snaps to that.
 */
export function setLineEnds(s: BoxShape, anchor: Position, pos: Position): void {
  let end = pos;
  if (isLineStyle(s.style)) {
    end = Math.abs(pos.x - anchor.x) >= Math.abs(pos.y - anchor.y)
      ? { x: pos.x, y: anchor.y }
      : { x: anchor.x, y: pos.y };
  }
  s.x = Math.min(anchor.x, end.x);
  s.y = Math.min(anchor.y, end.y);
  s.w = Math.abs(end.x - anchor.x) + 1;
  s.h = Math.abs(end.y - anchor.y) + 1;
  s.flip = (end.x - anchor.x) * (end.y - anchor.y) < 0;
}

/** The cells a line covers, with which neighbours each one connects to (for box-line styles). */
export function linePath(s: BoxShape): OutlinePoint[] {
  const [a, b] = lineEnds(s);
  const points: Position[] = [];
  let x0 = a.x, y0 = a.y;
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1, sy = a.y < b.y ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    points.push({ x: x0, y: y0 });
    if (x0 === b.x && y0 === b.y) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
  }
  return points.map((p, i) => {
    let connections = 0;
    for (const q of [points[i - 1], points[i + 1]]) {
      if (!q) continue;
      if (q.x === p.x - 1 && q.y === p.y) connections |= W;
      if (q.x === p.x + 1 && q.y === p.y) connections |= E;
      if (q.x === p.x && q.y === p.y - 1) connections |= N;
      if (q.x === p.x && q.y === p.y + 1) connections |= S;
    }
    // A single cell reads as a short horizontal line
    if (points.length === 1) connections = E | W;
    return { x: p.x, y: p.y, connections };
  });
}

function insideEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): boolean {
  if (rx <= 0 || ry <= 0) return false;
  const nx = (x + 0.5 - cx) / rx;
  const ny = (y + 0.5 - cy) / ry;
  return nx * nx + ny * ny <= 1;
}

/** The cells of an ellipse filling the shape's rectangle: its ring, and the cells inside the ring. */
export function ellipseCells(s: BoxShape): { outline: Position[]; inside: Position[] } {
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  const rx = s.w / 2;
  const ry = s.h / 2;
  const outline: Position[] = [];
  const inside: Position[] = [];
  for (let y = s.y; y < s.y + s.h; y++) {
    for (let x = s.x; x < s.x + s.w; x++) {
      if (!insideEllipse(x, y, cx, cy, rx, ry)) continue;
      const ring = rx <= 1 || ry <= 1 || !insideEllipse(x, y, cx, cy, rx - 1, ry - 1);
      (ring ? outline : inside).push({ x, y });
    }
  }
  return { outline, inside };
}

/** A box's border cells with their connections. */
export function boxPath(s: BoxShape): OutlinePoint[] {
  return boxOutline(s.x, s.y, s.x + Math.max(1, s.w) - 1, s.y + Math.max(1, s.h) - 1);
}

/**
 * What's under pos: a corner (resize; for a line, one of its ends), an edge
 * (move) or the inside (move). Null if pos isn't on the shape.
 */
export function partAt(s: BoxShape, pos: Position): { part: ShapePart; anchor: Position } | null {
  const x2 = s.x + s.w - 1;
  const y2 = s.y + s.h - 1;
  if (pos.x < s.x || pos.x > x2 || pos.y < s.y || pos.y > y2) return null;
  const kind = shapeKind(s);

  // Text moves as a whole; its size comes from the text
  if (kind === 'text') return { part: 'inside', anchor: { x: s.x, y: s.y } };

  if (kind === 'line') {
    const [a, b] = lineEnds(s);
    if (pos.x === a.x && pos.y === a.y && (s.w > 1 || s.h > 1)) return { part: 'corner', anchor: b };
    if (pos.x === b.x && pos.y === b.y && (s.w > 1 || s.h > 1)) return { part: 'corner', anchor: a };
    // Anywhere along the line (one cell either side, so thin diagonals are easy to grab)
    const near = linePath(s).some(p => Math.abs(p.x - pos.x) <= 1 && Math.abs(p.y - pos.y) <= 1 && (p.x === pos.x || p.y === pos.y));
    return near ? { part: 'edge', anchor: a } : null;
  }

  const onX = pos.x === s.x || pos.x === x2;
  const onY = pos.y === s.y || pos.y === y2;
  // Corners of the rectangle resize (for a circle too), unless it's too thin to have separate corners
  if (onX && onY && s.w > 1 && s.h > 1) {
    return { part: 'corner', anchor: { x: pos.x === s.x ? x2 : s.x, y: pos.y === s.y ? y2 : s.y } };
  }
  return { part: onX || onY ? 'edge' : 'inside', anchor: { x: s.x, y: s.y } };
}
