import { LayerCell, LayerData, Cell, BoxShape } from '../core/types';

let nextId = 1;

/** Fill in fields that boxes saved by earlier versions don't have. */
function normalizeShape(raw: BoxShape): BoxShape {
  const fill = raw.fill as BoxShape['fill'] | boolean | undefined;
  return {
    ...raw,
    char: raw.char ?? '█',
    fill: fill === true ? 'blank' : fill === false || fill === undefined ? 'none' : fill,
  };
}

export function newShapeId(): string {
  return `box_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export class Layer {
  readonly id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  groupId: string | null;
  cells: LayerCell[][];
  /** Box objects, bottom to top, drawn above this layer's cells */
  shapes: BoxShape[] = [];
  private width: number;
  private height: number;

  constructor(width: number, height: number, name?: string) {
    this.id = `layer_${nextId++}`;
    this.name = name ?? 'Layer';
    this.visible = true;
    this.locked = false;
    this.groupId = null;
    this.width = width;
    this.height = height;
    this.cells = this.createEmptyGrid(width, height);
  }

  private createEmptyGrid(w: number, h: number): LayerCell[][] {
    return Array.from({ length: h }, () => Array.from({ length: w }, () => null));
  }

  getCell(x: number, y: number): LayerCell {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return null;
    return this.cells[y][x];
  }

  setCell(x: number, y: number, cell: LayerCell): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
    if (this.locked) return;
    this.cells[y][x] = cell;
  }

  /** Bypasses lock check - used for undo/redo operations */
  forceSetCell(x: number, y: number, cell: LayerCell): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
    this.cells[y][x] = cell;
  }

  clear(): void {
    if (this.locked) return;
    this.cells = this.createEmptyGrid(this.width, this.height);
    this.shapes = [];
  }

  resize(newWidth: number, newHeight: number): void {
    const newCells = this.createEmptyGrid(newWidth, newHeight);
    const copyW = Math.min(this.width, newWidth);
    const copyH = Math.min(this.height, newHeight);
    for (let y = 0; y < copyH; y++) {
      for (let x = 0; x < copyW; x++) {
        newCells[y][x] = this.cells[y][x];
      }
    }
    this.cells = newCells;
    this.width = newWidth;
    this.height = newHeight;
  }

  getWidth(): number { return this.width; }
  getHeight(): number { return this.height; }

  toData(): LayerData {
    const data: LayerData = {
      id: this.id,
      name: this.name,
      visible: this.visible,
      locked: this.locked,
      cells: this.cells.map(row => row.map(cell => cell ? { ...cell, attributes: { ...cell.attributes } } : null)),
    };
    if (this.groupId) data.groupId = this.groupId;
    if (this.shapes.length > 0) data.shapes = this.shapes.map(sh => ({ ...sh }));
    return data;
  }

  static fromData(data: LayerData): Layer {
    const layer = new Layer(data.cells[0]?.length ?? 80, data.cells.length);
    (layer as { id: string }).id = data.id;
    // Keep future ids unique when loading saved layers (ids look like "layer_12")
    const n = Number(/^layer_(\d+)$/.exec(data.id)?.[1]);
    if (n >= nextId) nextId = n + 1;
    layer.name = data.name;
    layer.visible = data.visible;
    layer.locked = data.locked;
    layer.groupId = data.groupId ?? null;
    layer.cells = data.cells.map(row => row.map(cell => cell ? { ...cell, attributes: { ...cell.attributes } } : null));
    layer.shapes = (data.shapes ?? []).map(normalizeShape);
    return layer;
  }

  clone(): Layer {
    const layer = new Layer(this.width, this.height, this.name);
    layer.visible = this.visible;
    layer.locked = this.locked;
    layer.groupId = this.groupId;
    layer.shapes = this.shapes.map(sh => ({ ...sh, id: newShapeId() }));
    layer.cells = this.cells.map(row => row.map(cell => cell ? { ...cell, attributes: { ...cell.attributes } } : null));
    return layer;
  }
}
