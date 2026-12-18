type EventHandler<T = unknown> = (data: T) => void;

export class EventBus {
  private handlers = new Map<string, Set<EventHandler>>();

  on<T = unknown>(event: string, handler: EventHandler<T>): () => void {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, new Set());
    }
    this.handlers.get(event)!.add(handler as EventHandler);
    return () => this.off(event, handler);
  }

  off<T = unknown>(event: string, handler: EventHandler<T>): void {
    this.handlers.get(event)?.delete(handler as EventHandler);
  }

  emit<T = unknown>(event: string, data: T): void {
    this.handlers.get(event)?.forEach(handler => handler(data));
  }
}

export const eventBus = new EventBus();

// Event name constants
export const Events = {
  DOCUMENT_CHANGED: 'document:changed',
  DOCUMENT_RESIZED: 'document:resized',
  LAYER_CHANGED: 'layer:changed',
  ACTIVE_LAYER_CHANGED: 'activeLayer:changed',
  TOOL_CHANGED: 'tool:changed',
  COLOR_CHANGED: 'color:changed',
  CHAR_CHANGED: 'char:changed',
  CURSOR_MOVED: 'cursor:moved',
  CURSOR_HIDDEN: 'cursor:hidden',
  MOUSE_DOWN: 'mouse:down',
  MOUSE_UP: 'mouse:up',
  MOUSE_MOVE: 'mouse:move',
  MOUSE_DRAG: 'mouse:drag',
  MOUSE_LEAVE: 'mouse:leave',
  KEY_DOWN: 'key:down',
  KEY_UP: 'key:up',
  UNDO: 'command:undo',
  REDO: 'command:redo',
  SELECTION_CHANGED: 'selection:changed',
  RENDER_REQUEST: 'render:request',
  ZOOM_CHANGED: 'zoom:changed',

  TAB_CHANGED: 'tab:changed',
  TAB_LIST_CHANGED: 'tab:list:changed',
  BOX_STYLE_CHANGED: 'boxStyle:changed',
  TOOL_DRAG_INFO: 'tool:dragInfo',
  CONSOLE_TOGGLED: 'console:toggled',
  CANVAS_BACKDROP_CHANGED: 'canvasBackdrop:changed',
  /** Menu request: 'copy' | 'cut' | 'paste' | 'selectAll' */
  CLIPBOARD_COMMAND: 'clipboard:command',
  /** Request a zoom step: +1 in, -1 out */
  ZOOM_STEP: 'zoom:step',
  /** Request fit-to-window zoom */
  ZOOM_FIT: 'zoom:fit',
  /** Emitted by the renderer after zoom changes, with the actual zoom factor */
  ZOOM_APPLIED: 'zoom:applied',
  /** A layer's box objects changed (payload: layer id) */
  SHAPES_CHANGED: 'shapes:changed',
  /** Box tool selection changed (payload: BoxShape | null) */
  SHAPE_SELECTED: 'shape:selected',
  /** Box panel edits the selected box (payload: Partial<BoxShape>) */
  SHAPE_UPDATE: 'shape:update',
  /** Box panel action on the selected box: 'front' | 'back' | 'delete' */
  SHAPE_ACTION: 'shape:action',
  /** Layers panel asks to select a box: { layerId, shapeId } */
  SHAPE_SELECT_REQUEST: 'shape:selectRequest',
  /** A short tip to show the user about boxes (string) */
  SHAPE_HINT: 'shape:hint',
  /** Open the Draw with AI dialog */
  AI_DIALOG_OPEN: 'ai:dialog-open',
  /** Build an AI reply into a new tab: { text, name?, done?(ok) } */
  AI_DRAWING: 'ai:drawing',
  /** Convert shapes to characters: { layerId, shapeIds }, or null for whatever is selected */
  SHAPES_FLATTEN: 'shapes:flatten',
} as const;
