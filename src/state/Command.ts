import { BoxShape, LayerCell } from '../core/types';
import { Document } from '../document/Document';
import { LayerManager, LayerManagerState } from '../document/LayerManager';
import { eventBus, Events } from '../core/EventBus';

export interface Command {
  execute(): void;
  undo(): void;
  description: string;
}

export interface CellChange {
  x: number;
  y: number;
  oldCell: LayerCell;
  newCell: LayerCell;
}

export class CellChangeCommand implements Command {
  description: string;

  constructor(
    private doc: Document,
    private layerId: string,
    private changes: CellChange[],
    description?: string,
  ) {
    this.description = description ?? `Draw ${changes.length} cell(s)`;
  }

  execute(): void {
    const layer = this.doc.layerManager.getLayerById(this.layerId);
    if (!layer) return;
    for (const change of this.changes) {
      layer.forceSetCell(change.x, change.y, change.newCell);
    }
    eventBus.emit(Events.DOCUMENT_CHANGED, null);
    eventBus.emit(Events.RENDER_REQUEST, null);
  }

  undo(): void {
    const layer = this.doc.layerManager.getLayerById(this.layerId);
    if (!layer) return;
    // Restore in reverse: a stroke that crosses the same cell twice records it
    // twice, and only the first record holds the cell's true original state.
    for (let i = this.changes.length - 1; i >= 0; i--) {
      const change = this.changes[i];
      layer.forceSetCell(change.x, change.y, change.oldCell);
    }
    eventBus.emit(Events.DOCUMENT_CHANGED, null);
    eventBus.emit(Events.RENDER_REQUEST, null);
  }
}

export class LayerStructureCommand implements Command {
  constructor(
    private layerManager: LayerManager,
    private before: LayerManagerState,
    private after: LayerManagerState,
    public description: string,
  ) {}

  execute(): void {
    this.layerManager.restoreState(this.after);
    eventBus.emit(Events.DOCUMENT_CHANGED, null);
    eventBus.emit(Events.RENDER_REQUEST, null);
  }

  undo(): void {
    this.layerManager.restoreState(this.before);
    eventBus.emit(Events.DOCUMENT_CHANGED, null);
    eventBus.emit(Events.RENDER_REQUEST, null);
  }
}

/** Undoable change to a layer's box objects: stores the whole box list before and after. */
export class ShapesCommand implements Command {
  constructor(
    private doc: Document,
    private layerId: string,
    private before: BoxShape[],
    private after: BoxShape[],
    public description: string,
  ) {}

  private apply(shapes: BoxShape[]): void {
    const layer = this.doc.layerManager.getLayerById(this.layerId);
    if (!layer) return;
    layer.shapes = shapes.map(s => ({ ...s }));
    eventBus.emit(Events.SHAPES_CHANGED, this.layerId);
    eventBus.emit(Events.DOCUMENT_CHANGED, null);
    eventBus.emit(Events.RENDER_REQUEST, null);
  }

  execute(): void { this.apply(this.after); }
  undo(): void { this.apply(this.before); }
}

/** Several commands as one undo step, e.g. moving a selection's characters and boxes together. */
export class CompositeCommand implements Command {
  constructor(private commands: Command[], public description: string) {}

  execute(): void {
    for (const c of this.commands) c.execute();
  }

  undo(): void {
    for (let i = this.commands.length - 1; i >= 0; i--) this.commands[i].undo();
  }
}
