import { CompositeBuffer } from '../rendering/CompositeBuffer';

export interface ExportRegion {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

// DOS color index to ANSI escape code mappings
// Indices 0-7 → foreground 30-37, background 40-47
// Indices 8-15 → foreground 90-97, background 100-107
function dosToAnsiFg(index: number): number {
  return index < 8 ? 30 + index : 90 + (index - 8);
}

function dosToAnsiBg(index: number): number {
  return index < 8 ? 40 + index : 100 + (index - 8);
}

export function exportPlainText(
  buffer: CompositeBuffer,
  region?: ExportRegion,
  includeAnsi?: boolean,
): string {
  const cells = buffer.flatten();
  const transparencyMap = buffer.getTransparencyMap();
  const y1 = region ? region.y1 : 0;
  const y2 = region ? region.y2 : cells.length - 1;
  const x1 = region ? region.x1 : 0;
  const x2 = region ? region.x2 : (cells[0]?.length ?? 1) - 1;

  const lines: string[] = [];
  for (let y = y1; y <= y2; y++) {
    if (y < 0 || y >= cells.length) continue;
    const row = cells[y];
    const tRow = transparencyMap[y];
    let line = '';
    for (let x = x1; x <= x2; x++) {
      if (x < 0 || x >= row.length) continue;
      const cell = row[x];
      const rawCh = cell.char || ' ';
      const isTransparent = !!(tRow && tRow[x]);
      const ch = rawCh === ' ' && !isTransparent ? '█' : rawCh;
      if (includeAnsi) {
        const fg = dosToAnsiFg(cell.attributes.foreground);
        const bg = dosToAnsiBg(cell.attributes.background);
        line += `\x1b[${fg};${bg}m${ch}`;
      } else {
        line += ch;
      }
    }
    if (includeAnsi) {
      line += '\x1b[0m';
    }
    lines.push(line);
  }
  // Trim trailing empty lines
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }
  return lines.join('\n');
}

/**
 * The characters you see, for copying: no color codes, no █ substitution,
 * trailing spaces and trailing blank lines removed. With no region, the
 * result is cropped to the drawn content.
 */
export function exportVisibleText(buffer: CompositeBuffer, region?: ExportRegion): string {
  const cells = buffer.flatten();
  const h = cells.length;
  const w = cells[0]?.length ?? 0;
  const blank = (x: number, y: number) => {
    const ch = cells[y]?.[x]?.char;
    return !ch || ch === ' ';
  };

  const r = region ?? contentBounds(buffer);
  if (!r) return '';

  const lines: string[] = [];
  for (let y = Math.max(0, r.y1); y <= Math.min(h - 1, r.y2); y++) {
    let line = '';
    for (let x = Math.max(0, r.x1); x <= Math.min(w - 1, r.x2); x++) {
      line += blank(x, y) ? ' ' : cells[y][x].char;
    }
    lines.push(line.replace(/ +$/, ''));
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

/** Bounding box of drawn (non-blank) characters, or null if the canvas is empty. */
export function contentBounds(buffer: CompositeBuffer): ExportRegion | null {
  const cells = buffer.flatten();
  let x1 = Infinity, y1 = Infinity, x2 = -1, y2 = -1;
  cells.forEach((row, y) => row.forEach((cell, x) => {
    if (!cell.char || cell.char === ' ') return;
    x1 = Math.min(x1, x); x2 = Math.max(x2, x);
    y1 = Math.min(y1, y); y2 = Math.max(y2, y);
  }));
  return x2 < 0 ? null : { x1, y1, x2, y2 };
}

/**
 * Text with ANSI color codes, for terminals. Codes are only written when the
 * color changes; empty and transparent cells use the terminal's own colors,
 * and trailing blank cells are dropped.
 */
export function exportAnsiText(buffer: CompositeBuffer, region: ExportRegion): string {
  const cells = buffer.flatten();
  const transparent = buffer.getTransparencyMap();
  const lines: string[] = [];
  for (let y = region.y1; y <= region.y2; y++) {
    const row = cells[y];
    if (!row) continue;
    // Last cell on this line that shows anything (a character or a background color)
    let last = region.x1 - 1;
    for (let x = region.x1; x <= region.x2; x++) {
      const c = row[x];
      if (c && ((c.char && c.char !== ' ') || !transparent[y]?.[x])) last = x;
    }
    let line = '';
    let current = '';
    for (let x = region.x1; x <= last; x++) {
      const c = row[x];
      const hasBg = !transparent[y]?.[x];
      // A blank cell with no background looks the same in any color: don't switch codes for it
      if (!hasBg && (!c.char || c.char === ' ') && current.endsWith(';49m')) {
        line += ' ';
        continue;
      }
      const fg = dosToAnsiFg(c.attributes.foreground);
      const bg = hasBg ? dosToAnsiBg(c.attributes.background) : 49;
      const code = `\x1b[${fg};${bg}m`;
      if (code !== current) {
        line += code;
        current = code;
      }
      line += c.char || ' ';
    }
    if (current) line += '\x1b[0m';
    lines.push(line);
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}
