import { Position, InputModifiers, BoxShape, BorderStyle, BoxFill, ShapeKind } from '../core/types';
import { shapeKind, partAt, setLineEnds, lineEnds, canHaveLabel, KIND_NAMES, ShapePart, textSize } from '../document/ShapeGeometry';
import { isLineStyle } from './BoxDrawing';
import { Document } from '../document/Document';
import { Layer, newShapeId } from '../document/Layer';
import { CanvasRenderer } from '../rendering/CanvasRenderer';
import { eventBus, Events } from '../core/EventBus';
import type { UndoRedoManager } from '../state/UndoRedoManager';
import { ShapesCommand } from '../state/Command';

type DragMode = 'create' | 'move' | 'resize';

interface Drag {
  mode: DragMode;
  layerId: string;
  shapeId: string;
  /** The layer's boxes before the drag, for undo */
  before: BoxShape[];
  start: Position;
  /** The box as it was when the drag started */
  origin: BoxShape;
  /** The corner that stays put while resizing or creating */
  anchor: Position;
  changed: boolean;
}

export interface BoxHit {
  layer: Layer;
  shape: BoxShape;
  part: ShapePart;
  /** For corners: the opposite corner */
  anchor: Position;
}

export const copyShapes = (shapes: BoxShape[]) => shapes.map(s => ({ ...s }));

/**
 * Everything about box objects that isn't a tool: the one selected box, moving,
 * resizing, recoloring, deleting, stacking and labels. The Rectangle tool uses it
 * to draw new boxes; the Selection tool uses it to pick and change existing ones.
 */
export class BoxEditor {
  private foreground = 15;
  private background = 0;
  private boxStyle: BorderStyle = 'single';
  private currentChar = '█';
  /** Fill and merge settings for the next new shape of each kind (set in the panel with nothing selected) */
  private defaults: Record<ShapeKind, { fill: BoxFill; merge: boolean }> = {
    box: { fill: 'none', merge: true },
    ellipse: { fill: 'none', merge: false },
    line: { fill: 'none', merge: true },
    text: { fill: 'none', merge: false },
  };
  /** The kind the active drawing tool makes (Box, Circle or Line) */
  private toolKind: ShapeKind = 'box';
  private undoManager?: UndoRedoManager;
  private selected: { layerId: string; shapeId: string } | null = null;
  private drag: Drag | null = null;
  private labelInput: HTMLTextAreaElement | null = null;
  /** While the label editor is open, keys pressed before it has focus go into it, not to shortcuts */
  private readonly catchKeys = (e: KeyboardEvent) => {
    const input = this.labelInput;
    if (!input || document.activeElement === input) return;
    e.stopPropagation();
    input.focus(); // the browser then types the key into the field
  };

  constructor(private doc: Document, private renderer: CanvasRenderer) {
    eventBus.on(Events.COLOR_CHANGED, (data: unknown) => {
      const d = data as { foreground?: number; background?: number };
      if (d.foreground !== undefined) this.foreground = d.foreground;
      if (d.background !== undefined) this.background = d.background;
      // Picking a color while a box is selected recolors it
      const patch: Partial<BoxShape> = {};
      if (d.foreground !== undefined) patch.foreground = d.foreground;
      if (d.background !== undefined) patch.background = d.background;
      if (this.selected) this.updateSelected(patch, 'Recolor');
    });
    eventBus.on<BorderStyle>(Events.BOX_STYLE_CHANGED, (style) => {
      this.boxStyle = style;
      // Circles are always drawn with a character
      const shape = this.selectedShape();
      if (shape && (shapeKind(shape) === 'box' || shapeKind(shape) === 'line')) this.updateSelected({ style }, 'Change border');
    });
    eventBus.on<string>(Events.CHAR_CHANGED, (ch) => {
      this.currentChar = ch;
      // Picking a character changes a selected box that uses one
      const shape = this.selectedShape();
      if (shape && (shape.style === 'char' || shape.fill === 'char')) {
        this.updateSelected({ char: ch }, 'Change character');
      }
    });
    eventBus.on<Partial<BoxShape>>(Events.SHAPE_UPDATE, (patch) => {
      if (this.selected) {
        const moved = ['x', 'y', 'w', 'h'].some(k => k in patch);
        this.updateSelected(patch, moved ? 'Change size' : 'Change shape');
      } else {
        const d = this.defaults[this.toolKind];
        if (patch.fill !== undefined) d.fill = patch.fill;
        if (patch.merge !== undefined) d.merge = patch.merge;
      }
    });
    eventBus.on<string>(Events.SHAPE_ACTION, (action) => {
      if (action === 'label') this.editLabel();
      else this.runAction(action);
    });
    // Undo/redo or layer changes can remove the selected box
    eventBus.on(Events.SHAPES_CHANGED, () => this.refreshSelection());
    eventBus.on(Events.LAYER_CHANGED, () => this.refreshSelection());
    // Only the Selection tool keeps a box selected
    eventBus.on<string>(Events.TOOL_CHANGED, (tool) => {
      if (tool !== 'selection') this.select(null);
      const kinds: Record<string, ShapeKind> = { rectangle: 'box', circle: 'ellipse', line: 'line' };
      if (kinds[tool]) this.toolKind = kinds[tool];
    });
    // Keep the label editor over its box when the canvas is zoomed or refitted
    eventBus.on(Events.ZOOM_APPLIED, () => requestAnimationFrame(() => this.positionLabelInput()));
  }

  setUndoManager(um: UndoRedoManager): void { this.undoManager = um; }

  setDocument(doc: Document): void {
    this.finishLabel(true);
    this.doc = doc;
    this.drag = null;
    this.select(null);
  }

  hasSelection(): boolean { return !!this.selectedShape(); }

  deleteSelected(): void {
    this.runAction('delete');
  }

  /** A copy of the selected box, if any. */
  getSelectedShape(): BoxShape | null {
    const s = this.selectedShape();
    return s ? { ...s } : null;
  }

  /** Add a copy of a box (pasted) at pos on the active layer and select it. */
  addCopy(source: BoxShape, pos: Position): boolean {
    const layer = this.doc.layerManager.getActiveLayer();
    if (!layer || this.doc.layerManager.isLayerEffectivelyLocked(layer)) return false;
    const before = copyShapes(layer.shapes);
    const shape: BoxShape = { ...source, id: newShapeId(), name: this.nextName(shapeKind(source)), x: pos.x, y: pos.y, hidden: false, locked: false };
    const cmd = new ShapesCommand(this.doc, layer.id, before, [...before, shape], 'Paste box');
    cmd.execute();
    this.undoManager?.execute(cmd);
    this.selectShape(layer.id, shape.id);
    return true;
  }

  /** The selected box's corners, for copying it. */
  getSelectedBounds(): { start: Position; end: Position } | null {
    const s = this.selectedShape();
    if (!s) return null;
    return { start: { x: s.x, y: s.y }, end: { x: s.x + s.w - 1, y: s.y + s.h - 1 } };
  }
  isDragging(): boolean { return !!this.drag; }

  // === Drawing a new box (Rectangle tool) ===

  /** Start a new shape at pos on the active layer. Returns false if the layer can't be drawn on. */
  beginCreate(pos: Position, kind: ShapeKind = 'box'): boolean {
    const layer = this.doc.layerManager.getActiveLayer();
    if (!layer || this.doc.layerManager.isLayerEffectivelyLocked(layer)) return false;
    const shape: BoxShape = {
      id: newShapeId(),
      kind,
      name: this.nextName(kind),
      x: pos.x, y: pos.y, w: 1, h: 1,
      // Circles are drawn with the character; boxes and lines use the Border setting
      style: kind === 'ellipse' ? 'char' : this.boxStyle,
      char: this.currentChar,
      foreground: this.foreground,
      background: this.background,
      merge: this.defaults[kind].merge,
      fill: kind === 'line' ? 'none' : this.defaults[kind].fill,
    };
    const before = copyShapes(layer.shapes);
    layer.shapes.push(shape);
    this.drag = {
      mode: 'create', layerId: layer.id, shapeId: shape.id,
      before, start: pos, origin: { ...shape }, anchor: pos, changed: false,
    };
    this.showHandles(shape);
    this.showDragInfo(shape);
    eventBus.emit(Events.RENDER_REQUEST, null);
    return true;
  }

  // === Moving / resizing an existing box (Selection tool) ===

  beginEdit(hit: BoxHit, pos: Position): void {
    this.doc.layerManager.setActiveLayer(hit.layer.id);
    this.select({ layerId: hit.layer.id, shapeId: hit.shape.id });
    this.drag = {
      mode: hit.part === 'corner' ? 'resize' : 'move',
      layerId: hit.layer.id,
      shapeId: hit.shape.id,
      before: copyShapes(hit.layer.shapes),
      start: pos,
      origin: { ...hit.shape },
      anchor: hit.anchor,
      changed: false,
    };
  }

  dragTo(pos: Position): void {
    const drag = this.drag;
    if (!drag) return;
    const shape = this.findShape(drag.layerId, drag.shapeId);
    if (!shape) return;

    if (drag.mode === 'move') {
      shape.x = drag.origin.x + (pos.x - drag.start.x);
      shape.y = drag.origin.y + (pos.y - drag.start.y);
    } else if (shapeKind(shape) === 'line') {
      // Creating a line, or dragging one of its ends: the other end stays put
      setLineEnds(shape, drag.anchor, pos);
    } else {
      shape.x = Math.min(drag.anchor.x, pos.x);
      shape.y = Math.min(drag.anchor.y, pos.y);
      shape.w = Math.abs(pos.x - drag.anchor.x) + 1;
      shape.h = Math.abs(pos.y - drag.anchor.y) + 1;
    }
    drag.changed = shape.x !== drag.origin.x || shape.y !== drag.origin.y
      || shape.w !== drag.origin.w || shape.h !== drag.origin.h || !!shape.flip !== !!drag.origin.flip;

    this.showDragInfo(shape);
    this.showHandles(shape);
    eventBus.emit(Events.RENDER_REQUEST, null);
  }

  /**
   * Finish a drag. Returns the new box after a create, so the caller can select it;
   * a click without dragging creates nothing.
   */
  endDrag(): { layerId: string; shapeId: string } | null {
    const drag = this.drag;
    this.drag = null;
    eventBus.emit(Events.TOOL_DRAG_INFO, null);
    if (!drag) return null;
    const layer = this.doc.layerManager.getLayerById(drag.layerId);
    if (!layer) return null;

    if (drag.mode === 'create' && !drag.changed) {
      layer.shapes = drag.before;
      this.showHandles(this.selectedShape() ?? null);
      eventBus.emit(Events.RENDER_REQUEST, null);
      return null;
    }
    if (!drag.changed) return null;

    const noun = KIND_NAMES[shapeKind(drag.origin)].toLowerCase();
    const description = drag.mode === 'create' ? `Add ${noun}` : drag.mode === 'move' ? `Move ${noun}` : `Resize ${noun}`;
    this.undoManager?.execute(new ShapesCommand(this.doc, layer.id, drag.before, copyShapes(layer.shapes), description));
    eventBus.emit(Events.SHAPES_CHANGED, layer.id);
    eventBus.emit(Events.DOCUMENT_CHANGED, null);
    return drag.mode === 'create' ? { layerId: layer.id, shapeId: drag.shapeId } : null;
  }

  /** Stop a drag without keeping it (tool switched mid-drag). */
  cancelDrag(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    const layer = this.doc.layerManager.getLayerById(drag.layerId);
    if (layer) layer.shapes = drag.before;
    eventBus.emit(Events.TOOL_DRAG_INFO, null);
    eventBus.emit(Events.RENDER_REQUEST, null);
  }

  // === Keyboard (Selection tool, with a box selected) ===

  /** Returns true if the key was used. */
  onKeyDown(key: string, modifiers: InputModifiers): boolean {
    const shape = this.selectedShape();
    if (!shape) return false;
    if (key === 'Escape') {
      this.select(null);
      return true;
    }
    if (key === 'Delete' || key === 'Backspace') {
      this.runAction('delete');
      return true;
    }
    if (key === 'Enter') {
      this.editLabel();
      return true;
    }
    const step = modifiers.shift ? 5 : 1;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    const move = moves[key];
    if (move && modifiers.alt && shapeKind(shape) !== 'text') {
      // Alt+arrows resize: a box or circle from its bottom-right corner, a line from its second end
      const resized = { ...shape };
      if (shapeKind(shape) === 'line') {
        const [a, b] = lineEnds(shape);
        setLineEnds(resized, a, { x: b.x + move[0], y: b.y + move[1] });
      } else {
        resized.w = Math.max(1, shape.w + move[0]);
        resized.h = Math.max(1, shape.h + move[1]);
      }
      this.updateSelected({ x: resized.x, y: resized.y, w: resized.w, h: resized.h, flip: resized.flip }, 'Resize');
      return true;
    }
    if (move) {
      this.updateSelected({ x: shape.x + move[0], y: shape.y + move[1] }, 'Nudge');
      return true;
    }
    return false;
  }

  // === Selection ===

  /** Select a box (from the Layers panel, after drawing it, or by clicking it). */
  selectShape(layerId: string, shapeId: string): void {
    if (!this.findShape(layerId, shapeId)) return;
    this.doc.layerManager.setActiveLayer(layerId);
    this.select({ layerId, shapeId });
  }

  deselect(): void {
    this.finishLabel(true);
    this.select(null);
  }

  private select(sel: { layerId: string; shapeId: string } | null): void {
    if (!sel) this.finishLabel(true);
    const previous = this.selected?.shapeId;
    this.selected = sel;
    const shape = this.selectedShape();
    if (!shape) this.selected = null;
    // Also counts as a change when the selected shape no longer exists (converted, or undone)
    const changed = (shape?.id) !== previous || (!!sel && !shape);
    this.showHandles(shape ?? null);
    if (changed || shape) eventBus.emit(Events.SHAPE_SELECTED, shape ? { ...shape } : null);
  }

  private refreshSelection(): void {
    if (this.selected && !this.drag) this.select(this.selected);
  }

  private selectedShape(): BoxShape | undefined {
    return this.selected ? this.findShape(this.selected.layerId, this.selected.shapeId) : undefined;
  }

  private findShape(layerId: string, shapeId: string): BoxShape | undefined {
    return this.doc.layerManager.getLayerById(layerId)?.shapes.find(s => s.id === shapeId);
  }

  /** "Box N" / "Circle N" / "Line N": one more than the highest number of that kind in this document. */
  private nextName(kind: ShapeKind): string {
    const word = KIND_NAMES[kind];
    const pattern = new RegExp(`^${word} (\\d+)$`);
    let max = 0;
    for (const layer of this.doc.layerManager.getLayers()) {
      for (const s of layer.shapes) {
        const n = Number(pattern.exec(s.name ?? '')?.[1]);
        if (n > max) max = n;
      }
    }
    return `${word} ${max + 1}`;
  }

  /** Outline and handles for the selected shape: corners for boxes and circles, ends for lines. */
  private showHandles(shape: BoxShape | null): void {
    if (shape && shapeKind(shape) === 'text') {
      // Text can't be resized: outline only, no handles
      this.renderer.setBoxHandles(shape, []);
    } else if (shape && shapeKind(shape) === 'line') {
      this.renderer.setBoxHandles(shape, lineEnds(shape));
    } else {
      this.renderer.setBoxHandles(shape);
    }
  }

  // === Edits ===

  /** Apply a change to the selected box as one undoable step. */
  private updateSelected(patch: Partial<BoxShape>, description: string): void {
    if (!this.selected) return;
    const layer = this.doc.layerManager.getLayerById(this.selected.layerId);
    if (!layer || this.doc.layerManager.isLayerEffectivelyLocked(layer)) return;
    const before = copyShapes(layer.shapes);
    const after = before.map(s => {
      if (s.id !== this.selected!.shapeId) return s;
      const next = { ...s, ...patch, id: s.id };
      // Switching a slanted line to box lines straightens it
      if (shapeKind(next) === 'line' && isLineStyle(next.style) && next.w > 1 && next.h > 1) {
        const [a, b] = lineEnds(next);
        setLineEnds(next, a, b);
      }
      return next;
    });
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const cmd = new ShapesCommand(this.doc, layer.id, before, after, description);
    cmd.execute();
    this.undoManager?.execute(cmd);
  }

  private runAction(action: string): void {
    if (!this.selected) return;
    if (action === 'flatten') {
      eventBus.emit(Events.SHAPES_FLATTEN, { layerId: this.selected.layerId, shapeIds: [this.selected.shapeId] });
      return;
    }
    const layer = this.doc.layerManager.getLayerById(this.selected.layerId);
    if (!layer || this.doc.layerManager.isLayerEffectivelyLocked(layer)) return;
    const before = copyShapes(layer.shapes);
    const idx = before.findIndex(s => s.id === this.selected!.shapeId);
    if (idx < 0) return;
    const after = copyShapes(before);
    const [shape] = after.splice(idx, 1);
    const noun = KIND_NAMES[shapeKind(before[idx])].toLowerCase();
    let description = `Delete ${noun}`;
    if (action === 'front') {
      after.push(shape);
      description = `Bring ${noun} to front`;
    } else if (action === 'back') {
      after.unshift(shape);
      description = `Send ${noun} to back`;
    } else if (action !== 'delete') {
      return;
    }
    const cmd = new ShapesCommand(this.doc, layer.id, before, after, description);
    cmd.execute();
    this.undoManager?.execute(cmd);
    if (action === 'delete') this.select(null);
  }

  // === Labels ===

  /**
   * Type a label for the selected box in a text field laid over its inside.
   * Enter saves, Shift+Enter starts a new line, Esc cancels. The label stays
   * centered when the box moves or is resized.
   */
  editLabel(): void {
    const shape = this.selectedShape();
    const isText = shapeKind(shape ?? { kind: 'box' } as BoxShape) === 'text';
    if (!shape || this.labelInput || (!canHaveLabel(shape) && !isText)) return;
    // Labels go inside the border, so a box needs room for one
    if (!isText && (shape.w < 3 || shape.h < 3)) {
      eventBus.emit(Events.SHAPE_HINT, `Make the ${KIND_NAMES[shapeKind(shape)].toLowerCase()} at least 3×3 to give it a label.`);
      return;
    }
    const input = document.createElement('textarea');
    input.className = 'box-label-input';
    input.value = shape.label ?? '';
    input.placeholder = isText ? 'Text' : 'Label';
    input.spellcheck = false;
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // keep tool shortcuts out of the text
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.finishLabel(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.finishLabel(false);
      }
    });
    input.addEventListener('mousedown', (e) => e.stopPropagation());
    document.body.appendChild(input);
    this.labelInput = input;
    this.positionLabelInput();
    document.addEventListener('keydown', this.catchKeys, true);
    // Focus after the click that opened it has finished, or the browser takes focus back
    setTimeout(() => {
      if (this.labelInput !== input) return;
      input.focus();
      input.select();
      input.addEventListener('blur', () => this.finishLabel(true));
    }, 0);
  }

  /** Lay the label editor over the inside of the selected box, never narrower than a few words. */
  private positionLabelInput(): void {
    const input = this.labelInput;
    const shape = this.selectedShape();
    if (!input || !shape) return;
    const rect = this.renderer.getCanvas().getBoundingClientRect();
    const { width: cw, height: ch } = this.renderer.getCharDimensions();
    if (shapeKind(shape) === 'text') {
      // Editing a text object: the field sits right over the text
      Object.assign(input.style, {
        left: `${rect.left + window.scrollX + shape.x * cw}px`,
        top: `${rect.top + window.scrollY + shape.y * ch}px`,
        width: `${Math.max(shape.w * cw + 24, 160)}px`,
        height: `${(shape.h + 1) * ch}px`,
        fontSize: `${Math.floor(ch * 0.75)}px`,
        lineHeight: `${ch}px`,
      });
      return;
    }
    const width = Math.max((shape.w - 2) * cw, 140);
    const centerX = rect.left + window.scrollX + (shape.x + shape.w / 2) * cw;
    Object.assign(input.style, {
      left: `${centerX - width / 2}px`,
      top: `${rect.top + window.scrollY + (shape.y + 1) * ch}px`,
      width: `${width}px`,
      height: `${Math.max(1, shape.h - 2) * ch}px`,
      fontSize: `${Math.floor(ch * 0.75)}px`,
      lineHeight: `${ch}px`,
    });
  }

  private finishLabel(save: boolean): void {
    const input = this.labelInput;
    if (!input) return;
    this.labelInput = null;
    document.removeEventListener('keydown', this.catchKeys, true);
    input.remove();
    if (!save) return;
    const shape = this.selectedShape();
    if (shape && shapeKind(shape) === 'text') {
      // Text objects keep their spaces; an emptied text object is deleted
      const text = input.value.replace(/\n+$/, '');
      if (!text.trim()) { this.runAction('delete'); return; }
      if (text !== shape.label) this.updateSelected({ label: text, ...textSize(text) }, 'Edit text');
      return;
    }
    const label = input.value.replace(/\s+$/, '');
    if (shape && (shape.label ?? '') !== label) {
      this.updateSelected({ label: label || undefined }, label ? 'Label box' : 'Remove box label');
    }
  }

  // === Hit testing ===

  /**
   * The topmost box under pos on a visible, unlocked layer: its corner, side or inside.
   * Higher layers and boxes later in a layer's list are on top.
   */
  hitTest(pos: Position): BoxHit | null {
    const lm = this.doc.layerManager;
    const layers = lm.getLayers();
    for (let li = layers.length - 1; li >= 0; li--) {
      const layer = layers[li];
      if (!lm.isLayerEffectivelyVisible(layer) || lm.isLayerEffectivelyLocked(layer)) continue;
      for (let si = layer.shapes.length - 1; si >= 0; si--) {
        const s = layer.shapes[si];
        if (s.hidden || s.locked) continue;
        const hit = partAt(s, pos);
        if (hit) return { layer, shape: s, part: hit.part, anchor: hit.anchor };
      }
    }
    return null;
  }

  private showDragInfo(shape: BoxShape): void {
    eventBus.emit(Events.TOOL_DRAG_INFO, {
      position: { x: shape.x + shape.w - 1, y: shape.y + shape.h - 1 },
      lines: [`${shape.w} x ${shape.h}`],
    });
  }
}
