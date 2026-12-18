// Connection bit flags
export const N = 1;  // up
export const S = 2;  // down
export const E = 4;  // right
export const W = 8;  // left

/** Box-drawing line styles. A border can also be a plain character ('char', see BorderStyle). */
export type BoxStyle = 'single' | 'double';

export function isLineStyle(style: string): style is BoxStyle {
  return style === 'single' || style === 'double';
}

const singleMap: Record<number, string> = {
  [E | W]:         '─',
  [N | S]:         '│',
  [S | E]:         '┌',
  [S | W]:         '┐',
  [N | E]:         '└',
  [N | W]:         '┘',
  [N | S | E]:     '├',
  [N | S | W]:     '┤',
  [E | W | S]:     '┬',
  [E | W | N]:     '┴',
  [N | S | E | W]: '┼',
};

const doubleMap: Record<number, string> = {
  [E | W]:         '═',
  [N | S]:         '║',
  [S | E]:         '╔',
  [S | W]:         '╗',
  [N | E]:         '╚',
  [N | W]:         '╝',
  [N | S | E]:     '╠',
  [N | S | W]:     '╣',
  [E | W | S]:     '╦',
  [E | W | N]:     '╩',
  [N | S | E | W]: '╬',
};

// Build reverse maps: char -> { connections, style }
const charToInfoMap: Record<string, { connections: number; style: BoxStyle }> = {};
for (const [k, v] of Object.entries(singleMap)) {
  charToInfoMap[v] = { connections: Number(k), style: 'single' };
}
for (const [k, v] of Object.entries(doubleMap)) {
  charToInfoMap[v] = { connections: Number(k), style: 'double' };
}

/**
 * Junctions where the up/down arms and the left/right arms use different
 * styles (a single line meeting a double border): ╟ ╢ ╤ ╧ ╪ ╫ and corners.
 * Key: connections, then the vertical style's initial, then the horizontal's.
 */
const mixedMap: Record<string, string> = {
  [`${S | E}:sd`]: '╒', [`${S | E}:ds`]: '╓',
  [`${S | W}:sd`]: '╕', [`${S | W}:ds`]: '╖',
  [`${N | E}:sd`]: '╘', [`${N | E}:ds`]: '╙',
  [`${N | W}:sd`]: '╛', [`${N | W}:ds`]: '╜',
  [`${N | S | E}:sd`]: '╞', [`${N | S | E}:ds`]: '╟',
  [`${N | S | W}:sd`]: '╡', [`${N | S | W}:ds`]: '╢',
  [`${E | W | S}:sd`]: '╤', [`${E | W | S}:ds`]: '╥',
  [`${E | W | N}:sd`]: '╧', [`${E | W | N}:ds`]: '╨',
  [`${N | S | E | W}:sd`]: '╪', [`${N | S | E | W}:ds`]: '╫',
};
const mixedInfo: Record<string, { connections: number; v: BoxStyle; h: BoxStyle }> = {};
for (const [k, ch] of Object.entries(mixedMap)) {
  const [conn, styles] = k.split(':');
  const style = (c: string): BoxStyle => (c === 'd' ? 'double' : 'single');
  mixedInfo[ch] = { connections: Number(conn), v: style(styles[0]), h: style(styles[1]) };
}

export function isBoxChar(ch: string): boolean {
  return ch in charToInfoMap || ch in mixedInfo;
}

/** A box character's arms, with the style of its up/down arms (v) and of its left/right arms (h). */
export function charAxes(ch: string): { connections: number; v: BoxStyle; h: BoxStyle } {
  const mixed = mixedInfo[ch];
  if (mixed) return mixed;
  const info = charToConnections(ch);
  return { connections: info.connections, v: info.style, h: info.style };
}

export function charToConnections(ch: string): { connections: number; style: BoxStyle } {
  return charToInfoMap[ch] ?? { connections: 0, style: 'single' };
}

export function connectionsToChar(connections: number, style: BoxStyle = 'single'): string {
  const map = style === 'double' ? doubleMap : singleMap;
  if (map[connections]) return map[connections];
  // Single-direction fallbacks
  if (connections === N || connections === S) return style === 'double' ? '║' : '│';
  if (connections === E || connections === W) return style === 'double' ? '═' : '─';
  return style === 'double' ? '═' : '─';
}

/**
 * The character for a line passing through a cell that may already hold a
 * box character: their arms are combined (─ over │ gives ┼). The new line's
 * style wins on the axis it runs along; where the two axes end up in
 * different styles, a mixed junction (╟ ╤ ╪ …) is used.
 */
export function resolveChar(existingChar: string | undefined, neededConnections: number, style: BoxStyle = 'single'): string {
  if (!existingChar || !isBoxChar(existingChar)) {
    return connectionsToChar(neededConnections, style);
  }
  const old = charAxes(existingChar);
  const connections = old.connections | neededConnections;
  const VERT = N | S, HORZ = E | W;
  const v = neededConnections & VERT ? style : old.v;
  const h = neededConnections & HORZ ? style : old.h;
  const hasV = (connections & VERT) !== 0;
  const hasH = (connections & HORZ) !== 0;
  if (!hasV || !hasH || v === h) return connectionsToChar(connections, hasV ? v : h);
  return mixedMap[`${connections}:${v[0]}${h[0]}`] ?? connectionsToChar(neededConnections, style);
}

export interface OutlinePoint {
  x: number;
  y: number;
  connections: number;
}

/**
 * Cells and line connections for a box outline from (x1,y1) to (x2,y2), inclusive.
 * A box 1 cell wide or tall becomes a straight line.
 */
export function boxOutline(x1: number, y1: number, x2: number, y2: number): OutlinePoint[] {
  const points: OutlinePoint[] = [];
  if (x1 === x2 && y1 === y2) return [{ x: x1, y: y1, connections: E | W }];
  if (x1 === x2) {
    for (let y = y1; y <= y2; y++) points.push({ x: x1, y, connections: N | S });
    return points;
  }
  if (y1 === y2) {
    for (let x = x1; x <= x2; x++) points.push({ x, y: y1, connections: E | W });
    return points;
  }
  points.push({ x: x1, y: y1, connections: S | E });
  points.push({ x: x2, y: y1, connections: S | W });
  points.push({ x: x1, y: y2, connections: N | E });
  points.push({ x: x2, y: y2, connections: N | W });
  for (let x = x1 + 1; x < x2; x++) {
    points.push({ x, y: y1, connections: E | W });
    points.push({ x, y: y2, connections: E | W });
  }
  for (let y = y1 + 1; y < y2; y++) {
    points.push({ x: x1, y, connections: N | S });
    points.push({ x: x2, y, connections: N | S });
  }
  return points;
}
