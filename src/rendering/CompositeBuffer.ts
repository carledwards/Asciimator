import { Cell, CellAttributes } from '../core/types';
import { LayerManager } from '../document/LayerManager';
import { isTransparent, TRANSPARENT_COLOR } from '../core/DosColors';
import { BoxShape } from '../core/types';
import { resolveChar, isLineStyle } from '../tools/BoxDrawing';
import { shapeKind, linePath, ellipseCells, boxPath, canHaveLabel } from '../document/ShapeGeometry';

/** What put the top visible cell at a spot, for the status bar's hover readout. */
export interface CellOwner {
  layerName: string;
  box: boolean;
  boxName?: string;
}

const DEFAULT_CELL: Cell = {
  char: ' ',
  attributes: { foreground: 7, background: 0 },
};

export class CompositeBuffer {
  private buffer: Cell[][] = [];
  private transparencyMap: boolean[][] = [];
  /** True where any visible layer has a cell (even a blank space); false = truly empty. */
  private occupancyMap: boolean[][] = [];
  private ownerMap: (CellOwner | null)[][] = [];
  /** Set while capturing shapes for Convert to characters */
  private recording: { ids: Set<string>; cells: Map<string, Cell> } | null = null;
  private width: number;
  private height: number;

  constructor(private layerManager: LayerManager, width: number, height: number) {
    this.width = width;
    this.height = height;
    this.buffer = this.createEmptyBuffer();
    this.transparencyMap = this.createTransparencyMap();
  }

  private createEmptyBuffer(): Cell[][] {
    return Array.from({ length: this.height }, () =>
      Array.from({ length: this.width }, () => ({ ...DEFAULT_CELL, attributes: { ...DEFAULT_CELL.attributes } }))
    );
  }

  private createTransparencyMap(): boolean[][] {
    return Array.from({ length: this.height }, () =>
      Array.from({ length: this.width }, () => true)
    );
  }

  flatten(): Cell[][] {
    this.buffer = this.createEmptyBuffer();
    this.transparencyMap = this.createTransparencyMap();
    this.occupancyMap = Array.from({ length: this.height }, () => new Array(this.width).fill(false));
    this.ownerMap = Array.from({ length: this.height }, () => new Array(this.width).fill(null));
    const layers = this.layerManager.getLayers();

    // Bottom-to-top compositing with per-attribute merge
    for (const layer of layers) {
      if (!this.layerManager.isLayerEffectivelyVisible(layer)) continue;
      for (let y = 0; y < this.height; y++) {
        for (let x = 0; x < this.width; x++) {
          const cell = layer.getCell(x, y);
          if (!cell) continue;
          this.occupancyMap[y][x] = true;
          this.ownerMap[y][x] = { layerName: layer.name, box: false };

          const current = this.buffer[y][x];
          const newFg = isTransparent(cell.attributes.foreground)
            ? current.attributes.foreground
            : cell.attributes.foreground;
          const newBg = isTransparent(cell.attributes.background)
            ? current.attributes.background
            : cell.attributes.background;

          // Track whether any layer provided a non-transparent background
          if (!isTransparent(cell.attributes.background)) {
            this.transparencyMap[y][x] = false;
          }

          this.buffer[y][x] = {
            char: cell.char,
            attributes: { foreground: newFg, background: newBg },
          };
        }
      }
      for (const shape of layer.shapes) {
        if (!shape.hidden) this.drawShape(shape, layer.name);
      }
    }

    return this.buffer;
  }

  /**
   * Draw a shape into the buffer: its fill, then its outline (box-drawing lines
   * join lines already there when merge is on), then its label.
   */
  private drawShape(shape: BoxShape, layerName: string): void {
    const owner: CellOwner = { layerName, box: true, boxName: shape.name };
    const kind = shapeKind(shape);
    const lineStyle = isLineStyle(shape.style) ? shape.style : null;

    const outline = (points: Array<{ x: number; y: number; connections?: number }>) => {
      for (const p of points) {
        if (!this.inside(p.x, p.y)) continue;
        let char = shape.char;
        if (lineStyle && p.connections !== undefined) {
          const below = shape.merge && this.occupancyMap[p.y][p.x] ? this.buffer[p.y][p.x].char : undefined;
          char = resolveChar(below, p.connections, lineStyle);
        }
        this.put(shape, p.x, p.y, char, shape.background, true, owner);
      }
    };
    const fill = (points: Array<{ x: number; y: number }>) => {
      if (shape.fill === 'none') return;
      const char = shape.fill === 'char' ? shape.char : ' ';
      // A blank fill shows as blank: no ␣ marker, and later boxes don't join to hidden lines
      for (const p of points) {
        if (this.inside(p.x, p.y)) this.put(shape, p.x, p.y, char, shape.background, shape.fill === 'char', owner);
      }
    };

    if (kind === 'line') {
      outline(linePath(shape));
      return;
    }
    if (kind === 'text') {
      // Characters in the text's colors; a space with no background lets what's behind show
      (shape.label ?? '').split('\n').forEach((line, i) => {
        [...line].forEach((ch, j) => {
          const x = shape.x + j, y = shape.y + i;
          if (!this.inside(x, y) || (ch === ' ' && isTransparent(shape.background))) return;
          this.put(shape, x, y, ch, shape.background, true, owner);
        });
      });
      return;
    }
    if (kind === 'ellipse') {
      const { outline: ring, inside } = ellipseCells(shape);
      fill(inside);
      outline(ring);
    } else {
      const inside: Array<{ x: number; y: number }> = [];
      for (let y = shape.y + 1; y < shape.y + shape.h - 1; y++) {
        for (let x = shape.x + 1; x < shape.x + shape.w - 1; x++) inside.push({ x, y });
      }
      fill(inside);
      outline(boxPath(shape));
    }
    this.drawLabel(shape, owner);
  }

  private inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  /** Write one cell of a shape. Transparent colors keep what's underneath. */
  private put(shape: BoxShape, x: number, y: number, char: string, background: number, occupied: boolean, owner: CellOwner): void {
    const current = this.buffer[y][x];
    const fg = isTransparent(shape.foreground) ? current.attributes.foreground : shape.foreground;
    const bg = isTransparent(background) ? current.attributes.background : background;
    if (!isTransparent(background)) this.transparencyMap[y][x] = false;
    this.buffer[y][x] = { char, attributes: { foreground: fg, background: bg } };
    this.occupancyMap[y][x] = occupied;
    this.ownerMap[y][x] = owner;
    // Converting to characters: keep the shape's own colors, so transparent stays transparent
    if (this.recording?.ids.has(shape.id)) {
      this.recording.cells.set(`${x},${y}`, { char, attributes: { foreground: shape.foreground, background } });
    }
  }

  /** The label, centered inside the shape; lines too long for it are cut off. */
  private drawLabel(shape: BoxShape, owner: CellOwner): void {
    if (!shape.label || !canHaveLabel(shape)) return;
    const innerW = shape.w - 2;
    const innerH = shape.h - 2;
    if (innerW < 1 || innerH < 1) return;
    const lines = shape.label.split('\n').slice(0, innerH).map(l => [...l].slice(0, innerW));
    const top = shape.y + 1 + Math.floor((innerH - lines.length) / 2);
    lines.forEach((chars, i) => {
      const y = top + i;
      const left = shape.x + 1 + Math.floor((innerW - chars.length) / 2);
      chars.forEach((char, j) => {
        const x = left + j;
        if (char === ' ' || !this.inside(x, y)) return;
        this.put(shape, x, y, char, TRANSPARENT_COLOR, true, owner);
      });
    });
  }

  /**
   * The characters some shapes put on screen, as layer cells keyed "x,y":
   * what Convert to characters writes into their layer (junctions included).
   */
  captureShapes(shapeIds: string[]): Map<string, Cell> {
    this.recording = { ids: new Set(shapeIds), cells: new Map() };
    try {
      this.flatten();
      return this.recording.cells;
    } finally {
      this.recording = null;
    }
  }

  getOwnerMap(): (CellOwner | null)[][] {
    return this.ownerMap;
  }

  getTransparencyMap(): boolean[][] {
    return this.transparencyMap;
  }

  getOccupancyMap(): boolean[][] {
    return this.occupancyMap;
  }

  getCell(x: number, y: number): Cell {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) {
      return { ...DEFAULT_CELL, attributes: { ...DEFAULT_CELL.attributes } };
    }
    return this.buffer[y][x];
  }

  setLayerManager(layerManager: LayerManager, width: number, height: number): void {
    this.layerManager = layerManager;
    this.width = width;
    this.height = height;
    this.buffer = this.createEmptyBuffer();
    this.transparencyMap = this.createTransparencyMap();
  }

  getLayerManager(): LayerManager { return this.layerManager; }
  getWidth(): number { return this.width; }
  getHeight(): number { return this.height; }
}
