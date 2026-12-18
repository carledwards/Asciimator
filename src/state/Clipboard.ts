import { BoxShape, LayerCell, Position } from '../core/types';
import { Document } from '../document/Document';
import { CellChangeCommand, CellChange } from './Command';
import { UndoRedoManager } from './UndoRedoManager';

export interface ClipboardRegion {
  cells: LayerCell[][];
  width: number;
  height: number;
}

export interface PastedArea {
  start: Position;
  end: Position;
}

/**
 * Holds the in-app copy buffer (cells with colors) and applies pastes as
 * undoable commands. Talking to the system clipboard is the job of
 * ClipboardController, which uses the browser's copy/cut/paste events.
 */
export class Clipboard {
  private internalBuffer: ClipboardRegion | null = null;
  /** The plain text we last put on the system clipboard, to recognise our own pastes. */
  private lastCopiedText: string | null = null;
  /** Set when a single box was copied: pasting makes a new box rather than characters. */
  private box: BoxShape | null = null;

  constructor(private doc: Document, private undoManager: UndoRedoManager) {}

  setDocument(doc: Document): void {
    this.doc = doc;
  }

  setUndoManager(undoManager: UndoRedoManager): void {
    this.undoManager = undoManager;
  }

  /** Remember copied cells (with colors) plus the text we put on the system clipboard. */
  copy(cells: LayerCell[][], systemText: string, box?: BoxShape): void {
    const height = cells.length;
    const width = cells[0]?.length ?? 0;
    this.internalBuffer = { cells, width, height };
    this.lastCopiedText = systemText;
    this.box = box ? { ...box } : null;
  }

  /** The copied box, if the last copy was a single box. */
  getBox(): BoxShape | null {
    return this.box ? { ...this.box } : null;
  }

  /** True if this text is what we last copied, so the richer in-app cells can be pasted instead. */
  isOwnText(text: string): boolean {
    return this.internalBuffer !== null && this.lastCopiedText !== null
      && normalizeText(text) === normalizeText(this.lastCopiedText);
  }

  /** Paste the in-app buffer (keeps colors). */
  paste(targetX: number, targetY: number): PastedArea | null {
    if (!this.internalBuffer) return null;
    const { cells, width, height } = this.internalBuffer;
    return this.apply(targetX, targetY, width, height, (x, y) => cells[y][x], 'Paste');
  }

  /** Paste plain text using the given colors. Spaces are left transparent. */
  pasteText(text: string, targetX: number, targetY: number, foreground: number, background: number): PastedArea | null {
    const lines = normalizeText(text).split('\n');
    while (lines.length > 1 && lines[lines.length - 1].trim() === '') lines.pop();
    const width = Math.max(1, ...lines.map(l => [...l].length));
    const rows = lines.map(l => [...l]);
    return this.apply(targetX, targetY, width, rows.length, (x, y) => {
      const ch = rows[y][x];
      if (!ch || ch === ' ') return null;
      return { char: ch, attributes: { foreground, background } };
    }, 'Paste text');
  }

  hasContent(): boolean {
    return this.internalBuffer !== null;
  }

  private apply(
    targetX: number,
    targetY: number,
    width: number,
    height: number,
    cellAt: (x: number, y: number) => LayerCell,
    description: string,
  ): PastedArea | null {
    const layer = this.doc.layerManager.getActiveLayer();
    if (!layer || this.doc.layerManager.isLayerEffectivelyLocked(layer)) return null;

    const changes: CellChange[] = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const cell = cellAt(x, y);
        if (!cell) continue;
        const tx = targetX + x;
        const ty = targetY + y;
        if (tx < 0 || ty < 0 || tx >= this.doc.width || ty >= this.doc.height) continue;
        const oldCell = layer.getCell(tx, ty);
        changes.push({
          x: tx, y: ty,
          oldCell: oldCell ? { ...oldCell, attributes: { ...oldCell.attributes } } : null,
          newCell: { ...cell, attributes: { ...cell.attributes } },
        });
      }
    }

    if (changes.length === 0) return null;
    const cmd = new CellChangeCommand(this.doc, layer.id, changes, description);
    cmd.execute();
    this.undoManager.execute(cmd);

    return {
      start: { x: targetX, y: targetY },
      end: {
        x: Math.min(this.doc.width - 1, targetX + width - 1),
        y: Math.min(this.doc.height - 1, targetY + height - 1),
      },
    };
  }
}

/** Windows line endings → \n, tabs → 4 spaces, drop other control characters. */
function normalizeText(text: string): string {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '') // ANSI color codes
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
}
