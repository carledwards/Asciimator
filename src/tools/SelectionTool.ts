import { Tool } from './Tool';
import { Position, InputModifiers, Cell, LayerCell } from '../core/types';
import { CanvasRenderer } from '../rendering/CanvasRenderer';
import { eventBus, Events } from '../core/EventBus';
import { Clipboard } from '../state/Clipboard';
import { Document } from '../document/Document';
import { UndoRedoManager } from '../state/UndoRedoManager';
import { CellChangeCommand, CellChange, Command, CompositeCommand, ShapesCommand } from '../state/Command';
import { BoxEditor, copyShapes } from './BoxEditor';
import type { BoxShape } from '../core/types';

type SelectionState = 'idle' | 'selecting' | 'ready_to_move' | 'moving' | 'box';

/** Two clicks on the same box within this many ms open its label */
const DOUBLE_CLICK_MS = 400;

/**
 * Selection tool (S): the one tool for changing what's already on the canvas.
 * - Click a box to select it; drag it to move, drag a corner to resize,
 *   double-click (or Enter) to type a label. Arrows nudge, Delete removes.
 * - Drag on empty space (or Alt-drag anywhere) to select a region of characters.
 *   Dragging inside the region moves it, along with boxes that sit wholly inside.
 *   Delete / Cut clear the region, boxes included.
 */
export class SelectionTool implements Tool {
  private startPos: Position | null = null;
  private endPos: Position | null = null;
  private state: SelectionState = 'idle';

  // Move state
  private capturedCells: LayerCell[][] | null = null;
  private moveOrigin: Position | null = null;
  private moveOffset: Position = { x: 0, y: 0 };
  private dragStart: Position | null = null;
  /** Boxes moving with the region: their start positions, and the layer's boxes before the move */
  private movingBoxes: { id: string; x: number; y: number }[] = [];
  private shapesBefore: BoxShape[] | null = null;
  private lastBoxClick: { shapeId: string; time: number } | null = null;

  constructor(
    private renderer: CanvasRenderer,
    private clipboard: Clipboard,
    private doc: Document,
    private undoManager: UndoRedoManager,
    private boxes: BoxEditor,
  ) {}

  getName() { return 'selection'; }
  getIcon() { return ''; }
  getShortcut() { return 'S'; }

  setDocument(doc: Document): void {
    this.doc = doc;
  }

  onMouseDown(pos: Position, modifiers: InputModifiers): void {
    this.renderer.setBoxHover(null);
    if (this.startPos && this.endPos && this.isInsideSelection(pos)) {
      // Click inside existing selection → prepare to move
      this.state = 'ready_to_move';
      this.dragStart = pos;
      this.captureSelectionCells();
      this.moveOrigin = {
        x: Math.min(this.startPos.x, this.endPos.x),
        y: Math.min(this.startPos.y, this.endPos.y),
      };
      this.moveOffset = { x: 0, y: 0 };
      return;
    }

    // A box under the mouse (Alt skips boxes, to select characters inside one)
    const hit = modifiers.alt ? null : this.boxes.hitTest(pos);
    if (hit) {
      this.clearRegion();
      const now = Date.now();
      const isDouble = this.lastBoxClick?.shapeId === hit.shape.id && now - this.lastBoxClick.time < DOUBLE_CLICK_MS;
      this.lastBoxClick = { shapeId: hit.shape.id, time: now };
      if (isDouble) {
        this.lastBoxClick = null;
        this.boxes.selectShape(hit.layer.id, hit.shape.id);
        this.boxes.editLabel();
        return;
      }
      this.state = 'box';
      this.boxes.beginEdit(hit, pos);
      return;
    }

    {
      // New selection
      this.boxes.deselect();
      this.state = 'selecting';
      this.startPos = pos;
      this.endPos = pos;
      this.capturedCells = null;
      this.renderer.clearPreview();
      this.renderer.setSelection(pos, pos);
    }
  }

  onMouseDrag(pos: Position): void {
    if (this.state === 'box') {
      this.boxes.dragTo(pos);
    } else if (this.state === 'selecting') {
      this.endPos = pos;
      this.renderer.setSelection(this.startPos, pos);
    } else if (this.state === 'ready_to_move') {
      // Start moving
      this.state = 'moving';
      this.renderer.setMoveGuides(true);
      this.updateMovePreview(pos);
    } else if (this.state === 'moving') {
      this.updateMovePreview(pos);
    }
  }

  onMouseUp(pos: Position): void {
    if (this.state === 'box') {
      this.boxes.endDrag();
      this.state = 'idle';
    } else if (this.state === 'selecting') {
      this.endPos = pos;
      this.state = 'idle';
      if (pos.x === this.startPos?.x && pos.y === this.startPos.y) {
        // A plain click on empty space: select nothing
        this.clearSelection();
        return;
      }
      this.renderer.setSelection(this.startPos, pos);
      eventBus.emit(Events.SELECTION_CHANGED, {
        start: this.startPos,
        end: this.endPos,
      });
    } else if (this.state === 'ready_to_move') {
      // No drag happened, keep selection as-is
      this.state = 'idle';
    } else if (this.state === 'moving') {
      this.renderer.setMoveGuides(false);
      this.completeMoveOperation();
      this.state = 'idle';
    }
  }

  onMouseMove(pos: Position): void {
    // Outline the box you'd grab, so it's clear a click picks it up
    if (this.state !== 'idle') return;
    const hit = this.boxes.hitTest(pos);
    this.renderer.setBoxHover(hit && !this.isInsideSelection(pos) ? hit.shape : null);
  }

  onKeyDown(key: string, modifiers: InputModifiers): void {
    // Copy / cut / paste are handled globally by ClipboardController.
    if (this.boxes.onKeyDown(key, modifiers)) return;
    if ((key === 'Delete' || key === 'Backspace') && this.startPos && this.endPos) {
      this.eraseSelection('Delete');
    }
    if (key === 'Escape') {
      this.clearSelection();
    }
  }

  onActivate(): void {}
  onDeactivate(): void {
    if (this.state === 'box') this.boxes.cancelDrag();
    this.renderer.setBoxHover(null);
    this.clearSelection();
  }

  /** Drop the region selection without touching the selected box. */
  private clearRegion(): void {
    if (!this.startPos && !this.endPos) return;
    this.clearSelection();
  }

  clearSelection(): void {
    this.movingBoxes = [];
    this.shapesBefore = null;
    this.startPos = null;
    this.endPos = null;
    this.state = 'idle';
    this.capturedCells = null;
    this.moveOrigin = null;
    this.dragStart = null;
    this.renderer.setMoveGuides(false);
    this.renderer.clearPreview();
    this.renderer.setSelection(null, null);
    eventBus.emit(Events.SELECTION_CHANGED, null);
  }

  /** Select a region programmatically (e.g. after paste or Select All). */
  setSelection(start: Position, end: Position): void {
    this.boxes.deselect();
    this.startPos = { ...start };
    this.endPos = { ...end };
    this.state = 'idle';
    this.capturedCells = null;
    this.renderer.clearPreview();
    this.renderer.setSelection(this.startPos, this.endPos);
    eventBus.emit(Events.SELECTION_CHANGED, { start: this.startPos, end: this.endPos });
  }

  /** Erase the selected cells on the active layer (undoable). */
  deleteSelection(description = 'Delete'): void {
    if (!this.startPos && this.boxes.hasSelection()) {
      this.boxes.deleteSelected();
      return;
    }
    this.eraseSelection(description);
  }

  getSelection(): { start: Position; end: Position } | null {
    if (!this.startPos || !this.endPos) return null;
    return { start: this.startPos, end: this.endPos };
  }

  /** What Copy should take: the region, or else the selected box's area. */
  getCopyRegion(): { start: Position; end: Position } | null {
    return this.getSelection() ?? this.boxes.getSelectedBounds();
  }

  /** What Convert to characters acts on: the selected shape, or the shapes inside the selected area. */
  getSelectedShapes(): { layerId: string; shapeIds: string[] } | null {
    const shape = this.boxes.getSelectedShape();
    const layer = this.doc.layerManager.getActiveLayer();
    if (shape && layer) return { layerId: layer.id, shapeIds: [shape.id] };
    if (!this.startPos || !this.endPos || !layer) return null;
    const x1 = Math.min(this.startPos.x, this.endPos.x);
    const y1 = Math.min(this.startPos.y, this.endPos.y);
    const x2 = Math.max(this.startPos.x, this.endPos.x);
    const y2 = Math.max(this.startPos.y, this.endPos.y);
    return { layerId: layer.id, shapeIds: this.boxesInRegion(x1, y1, x2, y2).map(s => s.id) };
  }

  /** Active-layer boxes that sit wholly inside the region (they move and delete with it). */
  private boxesInRegion(x1: number, y1: number, x2: number, y2: number): BoxShape[] {
    const layer = this.doc.layerManager.getActiveLayer();
    if (!layer) return [];
    return layer.shapes.filter(s => !s.hidden && !s.locked
      && s.x >= x1 && s.y >= y1 && s.x + s.w - 1 <= x2 && s.y + s.h - 1 <= y2);
  }

  private isInsideSelection(pos: Position): boolean {
    if (!this.startPos || !this.endPos) return false;
    const x1 = Math.min(this.startPos.x, this.endPos.x);
    const y1 = Math.min(this.startPos.y, this.endPos.y);
    const x2 = Math.max(this.startPos.x, this.endPos.x);
    const y2 = Math.max(this.startPos.y, this.endPos.y);
    return pos.x >= x1 && pos.x <= x2 && pos.y >= y1 && pos.y <= y2;
  }

  private captureSelectionCells(): void {
    if (!this.startPos || !this.endPos) return;
    const layer = this.doc.layerManager.getActiveLayer();
    if (!layer) return;

    const x1 = Math.min(this.startPos.x, this.endPos.x);
    const y1 = Math.min(this.startPos.y, this.endPos.y);
    const x2 = Math.max(this.startPos.x, this.endPos.x);
    const y2 = Math.max(this.startPos.y, this.endPos.y);

    const cells: LayerCell[][] = [];
    for (let y = y1; y <= y2; y++) {
      const row: LayerCell[] = [];
      for (let x = x1; x <= x2; x++) {
        const cell = layer.getCell(x, y);
        row.push(cell ? { char: cell.char, attributes: { ...cell.attributes } } : null);
      }
      cells.push(row);
    }
    this.capturedCells = cells;
    this.shapesBefore = copyShapes(layer.shapes);
    this.movingBoxes = this.boxesInRegion(x1, y1, x2, y2).map(b => ({ id: b.id, x: b.x, y: b.y }));
  }

  private updateMovePreview(currentPos: Position): void {
    if (!this.dragStart || !this.moveOrigin || !this.capturedCells || !this.startPos || !this.endPos) return;

    this.moveOffset = {
      x: currentPos.x - this.dragStart.x,
      y: currentPos.y - this.dragStart.y,
    };

    const x1 = Math.min(this.startPos.x, this.endPos.x);
    const y1 = Math.min(this.startPos.y, this.endPos.y);
    const x2 = Math.max(this.startPos.x, this.endPos.x);
    const y2 = Math.max(this.startPos.y, this.endPos.y);
    const w = x2 - x1 + 1;
    const h = y2 - y1 + 1;

    const preview = new Map<string, Cell>();

    // Blank out the characters being moved (only those: lower layers and boxes stay visible)
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        if (!this.capturedCells[dy][dx]) continue;
        preview.set(`${x1 + dx},${y1 + dy}`, { char: ' ', attributes: { foreground: 7, background: 0 } });
      }
    }

    // Boxes inside the region follow along
    const layer = this.doc.layerManager.getActiveLayer();
    for (const mb of this.movingBoxes) {
      const shape = layer?.shapes.find(s => s.id === mb.id);
      if (!shape) continue;
      shape.x = mb.x + this.moveOffset.x;
      shape.y = mb.y + this.moveOffset.y;
    }

    // Captured cells at new position
    const newX = this.moveOrigin.x + this.moveOffset.x;
    const newY = this.moveOrigin.y + this.moveOffset.y;
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const nx = newX + dx;
        const ny = newY + dy;
        if (nx >= 0 && nx < this.doc.width && ny >= 0 && ny < this.doc.height) {
          const cell = this.capturedCells[dy][dx];
          if (cell) {
            preview.set(`${nx},${ny}`, { char: cell.char, attributes: { ...cell.attributes } });
          }
        }
      }
    }

    this.renderer.setPreviewCells(preview);

    // Update selection rect to new position
    this.renderer.setSelection(
      { x: newX, y: newY },
      { x: newX + w - 1, y: newY + h - 1 },
    );
  }

  private completeMoveOperation(): void {
    if (!this.startPos || !this.endPos || !this.capturedCells || !this.moveOrigin) return;
    const layer = this.doc.layerManager.getActiveLayer();
    if (!layer || this.doc.layerManager.isLayerEffectivelyLocked(layer)) {
      if (layer && this.shapesBefore) layer.shapes = this.shapesBefore;
      this.shapesBefore = null;
      this.movingBoxes = [];
      this.renderer.clearPreview();
      return;
    }

    const x1 = Math.min(this.startPos.x, this.endPos.x);
    const y1 = Math.min(this.startPos.y, this.endPos.y);
    const x2 = Math.max(this.startPos.x, this.endPos.x);
    const y2 = Math.max(this.startPos.y, this.endPos.y);
    const w = x2 - x1 + 1;
    const h = y2 - y1 + 1;

    const newX = this.moveOrigin.x + this.moveOffset.x;
    const newY = this.moveOrigin.y + this.moveOffset.y;

    // Build changes: track all affected positions
    const changeMap = new Map<string, CellChange>();

    // Erase old positions
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const ox = x1 + dx;
        const oy = y1 + dy;
        const key = `${ox},${oy}`;
        const oldCell = layer.getCell(ox, oy);
        changeMap.set(key, {
          x: ox, y: oy,
          oldCell: oldCell ? { char: oldCell.char, attributes: { ...oldCell.attributes } } : null,
          newCell: null,
        });
      }
    }

    // Place at new positions
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const nx = newX + dx;
        const ny = newY + dy;
        if (nx < 0 || nx >= this.doc.width || ny < 0 || ny >= this.doc.height) continue;
        const cell = this.capturedCells[dy][dx];
        if (!cell) continue;
        const key = `${nx},${ny}`;
        const existing = changeMap.get(key);
        if (existing) {
          // Position was already in the erase set; keep the original oldCell, update newCell
          existing.newCell = { char: cell.char, attributes: { ...cell.attributes } };
        } else {
          const oldCell = layer.getCell(nx, ny);
          changeMap.set(key, {
            x: nx, y: ny,
            oldCell: oldCell ? { char: oldCell.char, attributes: { ...oldCell.attributes } } : null,
            newCell: { char: cell.char, attributes: { ...cell.attributes } },
          });
        }
      }
    }

    const moved = this.moveOffset.x !== 0 || this.moveOffset.y !== 0;
    const changes = moved ? Array.from(changeMap.values()) : [];
    const commands: Command[] = [];
    if (changes.length > 0) commands.push(new CellChangeCommand(this.doc, layer.id, changes, 'Move selection'));
    if (moved && this.movingBoxes.length > 0 && this.shapesBefore) {
      commands.push(new ShapesCommand(this.doc, layer.id, this.shapesBefore, copyShapes(layer.shapes), 'Move boxes'));
    }
    this.shapesBefore = null;
    this.movingBoxes = [];
    if (commands.length > 0) {
      const cmd = commands.length === 1 ? commands[0] : new CompositeCommand(commands, 'Move selection');
      cmd.execute();
      this.undoManager.execute(cmd);
    }

    this.renderer.clearPreview();

    // Update selection to new position
    this.startPos = { x: newX, y: newY };
    this.endPos = { x: newX + w - 1, y: newY + h - 1 };
    this.renderer.setSelection(this.startPos, this.endPos);
    this.capturedCells = null;
    this.moveOrigin = null;
    this.dragStart = null;
  }

  private eraseSelection(description: string): void {
    if (!this.startPos || !this.endPos) return;
    const layer = this.doc.layerManager.getActiveLayer();
    if (!layer || this.doc.layerManager.isLayerEffectivelyLocked(layer)) return;

    const x1 = Math.min(this.startPos.x, this.endPos.x);
    const y1 = Math.min(this.startPos.y, this.endPos.y);
    const x2 = Math.max(this.startPos.x, this.endPos.x);
    const y2 = Math.max(this.startPos.y, this.endPos.y);

    const changes: CellChange[] = [];
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const oldCell = layer.getCell(x, y);
        if (oldCell) {
          changes.push({
            x, y,
            oldCell: { char: oldCell.char, attributes: { ...oldCell.attributes } },
            newCell: null,
          });
        }
      }
    }

    const commands: Command[] = [];
    if (changes.length > 0) commands.push(new CellChangeCommand(this.doc, layer.id, changes, description));
    const doomed = new Set(this.boxesInRegion(x1, y1, x2, y2).map(b => b.id));
    if (doomed.size > 0) {
      const before = copyShapes(layer.shapes);
      commands.push(new ShapesCommand(this.doc, layer.id, before, before.filter(s => !doomed.has(s.id)), description));
    }
    if (commands.length > 0) {
      const cmd = commands.length === 1 ? commands[0] : new CompositeCommand(commands, description);
      cmd.execute();
      this.undoManager.execute(cmd);
    }
  }
}
