import { Document } from '../document/Document';
import { newShapeId } from '../document/Layer';
import { setLineEnds, textSize } from '../document/ShapeGeometry';
import type { BoxShape, BorderStyle, BoxFill, DocumentData } from '../core/types';
import { TRANSPARENT_COLOR } from '../core/DosColors';

/**
 * "Draw with AI": a prompt you paste into any chat AI, and a reader for the
 * JSON it replies with. The reply becomes editable objects (boxes, lines,
 * circles) plus a text layer on top, in a new tab.
 */

const COLOR_NAMES: Record<string, number> = {
  black: 0, blue: 1, green: 2, cyan: 3, red: 4, magenta: 5, brown: 6,
  lightgray: 7, lightgrey: 7, gray: 7, grey: 7, silver: 7,
  darkgray: 8, darkgrey: 8,
  lightblue: 9, brightblue: 9, lightgreen: 10, brightgreen: 10,
  lightcyan: 11, brightcyan: 11, lightred: 12, brightred: 12,
  lightmagenta: 13, brightmagenta: 13, pink: 13, yellow: 14, white: 15, brightwhite: 15,
  transparent: TRANSPARENT_COLOR, none: TRANSPARENT_COLOR,
};

const PROMPT_COLORS = 'black, blue, green, cyan, red, magenta, brown, light gray, dark gray, light blue, light green, light cyan, light red, light magenta, yellow, white, transparent';

/** The prompt to paste into a chat AI. */
export function buildAiPrompt(request: string, width: number, height: number): string {
  return `You are drawing a text-mode (ASCII / DOS-style) screen for an editor called Asciimator.
Reply with ONLY a JSON object in one \`\`\`json code block, no other text.

What to draw: ${request.trim() || 'a classic DOS-era text-mode application screen'}

Canvas: ${width} columns × ${height} rows. Coordinates are 0-based: x is the column (0 = left), y is the row (0 = top). Keep everything inside the canvas.

Format:
{
  "width": ${width}, "height": ${height},
  "objects": [ ...drawn in order, later objects on top... ]
}

Object types (all numbers are whole cells):
- {"type":"box","x":0,"y":0,"w":20,"h":6,"border":"single","fill":"blank","fg":"white","bg":"blue","label":"optional centered text","name":"optional"}
    border: "single" (┌─┐), "double" (╔═╗), "none" (a solid colored panel, no outline), or "char" with "char":"#"
    fill: "none" (see-through), "blank" (covers what's behind with bg), or "char" (filled with "char")
    w and h include the border, so the inside is (w-2) × (h-2). The label is centered inside and may use \\n for several lines.
- {"type":"line","x1":0,"y1":5,"x2":79,"y2":5,"border":"single","fg":"cyan"}
    "single" and "double" lines must be horizontal or vertical. Where they touch or cross box borders or other lines, the editor draws the junctions (├ ┼ ┬ ╟ ╤ …) for you.
    A divider inside a box should run from the box's left border column to its right border column (x1 = box x, x2 = box x + w - 1) so both ends join the border.
    Use "border":"char" with "char":"*" for slanted lines.
- {"type":"circle","x":10,"y":2,"w":16,"h":8,"char":"o","fill":"none","fg":"yellow"}
- {"type":"text","x":2,"y":1,"text":" File  Edit  View ","fg":"black","bg":"cyan"}
    Use \\n for more lines. Spaces are drawn in bg (so a highlighted bar is just text with spaces and a bg); with bg "transparent", spaces let what's behind show.

Colors (fg = text/line color, bg = background): ${PROMPT_COLORS}. Default fg "light gray", bg "transparent".

Stacking: objects are drawn in list order, and each one covers the ones before it. Text is an object too, so:
- Draw back to front: the full-screen background first, then anything behind the windows (such as a command prompt listing), then each window followed immediately by its own contents (title, menu items, dividers), then the next window.
- A window's shadow is a "none"-border panel in dark gray offset by +2 columns and +1 row, listed just BEFORE the window.
- A title in a border is a text object on the border row, listed after its box.

Fitting text: count characters exactly. Text inside a box must fit its inside width (w-2) and start at x+1 or later. A highlighted menu bar is padded with spaces to exactly the inside width. Status and hint bars must not run past the right edge of the canvas.

Tips:
- For a full-screen app, start with a box covering the whole canvas with fill "blank" and a bg color, then add menu bars, panels, dialogs and a status line on top.
- Use the look and layout conventions of DOS-era software, but invent original names and content; don't copy a specific real product's screen.`;
}

export interface AiDrawingResult {
  data: DocumentData;
  objectCount: number;
  skipped: number;
}

/** Pull the JSON object out of an AI reply (it may be wrapped in a ```json block or surrounded by prose). */
function extractJson(text: string): unknown | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** True if text looks like an AI drawing reply (a JSON object with an "objects" list). */
export function looksLikeAiDrawing(text: string): boolean {
  if (!/"objects"\s*:/.test(text)) return false;
  const json = extractJson(text) as { objects?: unknown } | null;
  if (json && Array.isArray(json.objects)) return true;
  // Broken JSON that's clearly meant to be a drawing: say so instead of pasting it as text
  return /"type"\s*:\s*"(box|line|circle|text)"/.test(text);
}

function color(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= -1 && value <= 15) return value;
  if (typeof value !== 'string') return fallback;
  const key = value.toLowerCase().replace(/[\s_-]/g, '');
  return COLOR_NAMES[key] ?? fallback;
}

function int(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function oneChar(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? [...value][0] : fallback;
}

/** Build a document from an AI reply. Returns null (with a reason) if it isn't usable. */
export function buildAiDrawing(text: string, fallbackWidth: number, fallbackHeight: number): AiDrawingResult | { error: string } {
  const json = extractJson(text) as { width?: unknown; height?: unknown; objects?: unknown } | null;
  if (!json || !Array.isArray(json.objects)) {
    return { error: 'Couldn’t read the AI’s answer: the JSON is incomplete or broken. Copy its whole reply (the JSON block) and try again, or ask the AI to fix its JSON.' };
  }
  const width = Math.max(10, Math.min(300, int(json.width, fallbackWidth)));
  const height = Math.max(5, Math.min(200, int(json.height, fallbackHeight)));

  const doc = new Document(width, height);
  const lm = doc.layerManager;
  const shapesLayer = lm.getLayers()[0];
  shapesLayer.name = 'Drawing';

  const counts: Record<string, number> = {};
  const nameFor = (word: string, given: unknown) => {
    counts[word] = (counts[word] ?? 0) + 1;
    return typeof given === 'string' && given.trim() ? given.trim().slice(0, 40) : `${word} ${counts[word]}`;
  };

  let made = 0;
  let skipped = 0;
  for (const raw of json.objects as Array<Record<string, unknown>>) {
    if (!raw || typeof raw !== 'object') { skipped++; continue; }
    const type = String(raw.type ?? '').toLowerCase();
    const fg = color(raw.fg ?? raw.color, 7);
    const bg = color(raw.bg ?? raw.background, TRANSPARENT_COLOR);
    const char = oneChar(raw.char, '█');

    const base = { id: newShapeId(), foreground: fg, background: bg, char, hidden: false, locked: false };

    if (type === 'text') {
      // A text object, stacked in order with the shapes (so later windows cover earlier text)
      const text = String(raw.text ?? '').replace(/\t/g, '    ').replace(/\n+$/, '');
      if (!text) { skipped++; continue; }
      const firstWords = text.split('\n')[0].trim().slice(0, 24);
      shapesLayer.shapes.push({
        ...base, kind: 'text', name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 40) : (firstWords || nameFor('Text', undefined)),
        x: int(raw.x, 0), y: int(raw.y, 0), ...textSize(text),
        label: text, style: 'char', fill: 'none', merge: false,
      });
      made++;
      continue;
    }

    if (type === 'box' || type === 'rect' || type === 'rectangle' || type === 'panel') {
      const border = String(raw.border ?? raw.style ?? 'single').toLowerCase();
      let style: BorderStyle = border === 'double' ? 'double' : border === 'char' ? 'char' : 'single';
      let fill: BoxFill = ['none', 'blank', 'char'].includes(String(raw.fill)) ? raw.fill as BoxFill : 'none';
      let boxChar = char;
      if (border === 'none') {
        // A solid colored panel: the "border" and inside are spaces in the bg color
        style = 'char';
        boxChar = ' ';
        fill = 'char';
      }
      const shape: BoxShape = {
        ...base, kind: 'box', char: boxChar, name: nameFor('Box', raw.name),
        x: int(raw.x, 0), y: int(raw.y, 0),
        w: Math.max(1, int(raw.w ?? raw.width, 10)), h: Math.max(1, int(raw.h ?? raw.height, 5)),
        style, fill, merge: raw.merge !== false,
        label: typeof raw.label === 'string' && raw.label ? raw.label : undefined,
      };
      shapesLayer.shapes.push(shape);
      made++;
    } else if (type === 'circle' || type === 'ellipse' || type === 'oval') {
      const fill: BoxFill = ['none', 'blank', 'char'].includes(String(raw.fill)) ? raw.fill as BoxFill : 'none';
      shapesLayer.shapes.push({
        ...base, kind: 'ellipse', name: nameFor('Circle', raw.name),
        x: int(raw.x, 0), y: int(raw.y, 0),
        w: Math.max(1, int(raw.w ?? raw.width, 10)), h: Math.max(1, int(raw.h ?? raw.height, 6)),
        style: 'char', fill, merge: false,
        label: typeof raw.label === 'string' && raw.label ? raw.label : undefined,
      });
      made++;
    } else if (type === 'line') {
      const border = String(raw.border ?? raw.style ?? 'single').toLowerCase();
      const style: BorderStyle = border === 'double' ? 'double' : border === 'char' ? 'char' : 'single';
      const shape: BoxShape = {
        ...base, kind: 'line', name: nameFor('Line', raw.name),
        x: 0, y: 0, w: 1, h: 1, style, fill: 'none', merge: raw.merge !== false,
      };
      setLineEnds(shape, { x: int(raw.x1, 0), y: int(raw.y1, 0) }, { x: int(raw.x2, 0), y: int(raw.y2, 0) });
      shapesLayer.shapes.push(shape);
      made++;
    } else {
      skipped++;
    }
  }

  if (made === 0) return { error: 'The AI’s reply had no shapes or text I could use.' };
  lm.setActiveLayer(shapesLayer.id);
  return { data: doc.toData(), objectCount: made, skipped };
}
