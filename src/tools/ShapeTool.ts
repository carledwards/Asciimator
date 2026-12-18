import { Tool } from './Tool';
import { Position, InputModifiers, ShapeKind } from '../core/types';
import { Document } from '../document/Document';
import { BoxEditor } from './BoxEditor';

/**
 * The Line (L), Box (B/R) and Circle (C) tools: drag to draw a shape that
 * stays an object, so it can be moved, resized and recolored later. When you
 * let go, the app switches to the Select tool with the new shape selected.
 * The settings panel (Border, Fill) applies to the next shape.
 */
export class ShapeTool implements Tool {
  constructor(
    private boxes: BoxEditor,
    private kind: ShapeKind,
    private name: string,
    private shortcut: string,
    private icon: string,
    /** Called with the new shape once it's drawn */
    private onCreated: (shape: { layerId: string; shapeId: string }) => void,
  ) {}

  setDocument(_doc: Document): void {}

  getName() { return this.name; }
  getIcon() { return this.icon; }
  getShortcut() { return this.shortcut; }

  onMouseDown(pos: Position, _modifiers: InputModifiers): void {
    this.boxes.beginCreate(pos, this.kind);
  }

  onMouseDrag(pos: Position): void {
    this.boxes.dragTo(pos);
  }

  onMouseUp(_pos: Position): void {
    const created = this.boxes.endDrag();
    if (created) this.onCreated(created);
  }

  onMouseMove(_pos: Position): void {}
  onKeyDown(_key: string, _modifiers: InputModifiers): void {}
  onActivate(): void {}

  onDeactivate(): void {
    this.boxes.cancelDrag();
  }
}
