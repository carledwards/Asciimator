import { Document } from './document/Document';
import { CompositeBuffer } from './rendering/CompositeBuffer';
import { CanvasRenderer } from './rendering/CanvasRenderer';
import { CursorRenderer } from './rendering/CursorRenderer';
import { MouseService } from './input/MouseService';
import { KeyboardService } from './input/KeyboardService';
import { InputManager } from './input/InputManager';
import { ToolManager } from './tools/ToolManager';
import { PencilTool } from './tools/PencilTool';
import { ShapeTool } from './tools/ShapeTool';
import { BoxEditor } from './tools/BoxEditor';
import { FillTool } from './tools/FillTool';
import { TextTool } from './tools/TextTool';
import { EraserTool } from './tools/EraserTool';
import { SelectionTool } from './tools/SelectionTool';
import { DropperTool } from './tools/DropperTool';
import { UndoRedoManager } from './state/UndoRedoManager';
import { Clipboard } from './state/Clipboard';
import { TabManager, TabSession } from './state/TabManager';
import { UIManager } from './ui/UIManager';
import { eventBus, Events } from './core/EventBus';
import { loadWorkspace, saveWorkspace } from './state/Persistence';
import { showToast } from './ui/Toast';
import { TRANSPARENT_COLOR } from './core/DosColors';
import { showAiDialog } from './ui/AiDialog';
import { buildAiDrawing } from './io/AiDrawing';
import { ClipboardController } from './state/ClipboardController';
import { CellChange, CellChangeCommand, CompositeCommand, ShapesCommand } from './state/Command';

export class App {
  private doc!: Document;
  private compositeBuffer!: CompositeBuffer;
  private canvasRenderer!: CanvasRenderer;
  private cursorRenderer!: CursorRenderer;
  private mouseService!: MouseService;
  private keyboardService!: KeyboardService;
  private inputManager!: InputManager;
  private toolManager!: ToolManager;
  private undoManager!: UndoRedoManager;
  private clipboard!: Clipboard;
  private boxEditor!: BoxEditor;
  private uiManager!: UIManager;
  private tabManager!: TabManager;
  private currentSessionId: string = '';

  constructor(private appElement: HTMLElement) {}

  init(): void {
    // Tab manager
    this.tabManager = new TabManager();

    // Restore the last workspace if there is one, otherwise start with a blank tab.
    // (createTab emits TAB_CHANGED, but nothing is listening yet.)
    const saved = loadWorkspace();
    const firstSession = saved
      ? this.tabManager.restore(saved.tabs, saved.activeIndex)
      : this.tabManager.createTab();
    this.doc = firstSession.doc;
    this.currentSessionId = firstSession.id;

    // Rendering
    this.compositeBuffer = new CompositeBuffer(this.doc.layerManager, this.doc.width, this.doc.height);

    // Create a temporary container for the canvas (UIManager will move it)
    const tempContainer = document.createElement('div');
    tempContainer.style.display = 'none';
    document.body.appendChild(tempContainer);
    this.canvasRenderer = new CanvasRenderer(tempContainer, this.compositeBuffer);

    // Cursor
    this.cursorRenderer = new CursorRenderer(this.compositeBuffer, this.canvasRenderer);

    // Input
    this.mouseService = new MouseService(this.canvasRenderer);
    this.keyboardService = new KeyboardService();
    this.inputManager = new InputManager();

    // State
    this.undoManager = new UndoRedoManager();
    this.clipboard = new Clipboard(this.doc, this.undoManager);

    // Tools
    this.toolManager = new ToolManager();

    const pencil = new PencilTool(this.doc);
    pencil.setUndoManager(this.undoManager);
    this.toolManager.registerTool(pencil);

    // Lines, boxes and circles are objects: drawn with their tool, changed with the Select tool
    this.boxEditor = new BoxEditor(this.doc, this.canvasRenderer);
    this.boxEditor.setUndoManager(this.undoManager);
    const afterDrawing = (shape: { layerId: string; shapeId: string }) => {
      this.toolManager.setActiveTool('selection');
      this.boxEditor.selectShape(shape.layerId, shape.shapeId);
      this.showLabelTipOnce();
    };
    this.toolManager.registerTool(new ShapeTool(this.boxEditor, 'line', 'line', 'L', '─', afterDrawing));
    this.toolManager.registerTool(new ShapeTool(this.boxEditor, 'box', 'rectangle', 'B', '□', afterDrawing));
    this.toolManager.registerTool(new ShapeTool(this.boxEditor, 'ellipse', 'circle', 'C', '○', afterDrawing));

    const fill = new FillTool(this.doc);
    fill.setUndoManager(this.undoManager);
    this.toolManager.registerTool(fill);

    const dropper = new DropperTool(this.doc, this.compositeBuffer);
    this.toolManager.registerTool(dropper);

    const text = new TextTool(this.doc);
    text.setUndoManager(this.undoManager);
    this.toolManager.registerTool(text);

    const eraser = new EraserTool(this.doc);
    eraser.setUndoManager(this.undoManager);
    this.toolManager.registerTool(eraser);

    const selection = new SelectionTool(this.canvasRenderer, this.clipboard, this.doc, this.undoManager, this.boxEditor);
    this.toolManager.registerTool(selection);

    // Layers panel: clicking a box row selects it with the Selection tool
    eventBus.on<{ layerId: string; shapeId: string }>(Events.SHAPE_SELECT_REQUEST, ({ layerId, shapeId }) => {
      this.toolManager.setActiveTool('selection');
      this.boxEditor.selectShape(layerId, shapeId);
    });
    eventBus.on<string>(Events.SHAPE_HINT, (msg) => showToast(msg));
    eventBus.on(Events.AI_DIALOG_OPEN, () => showAiDialog(this.doc.width, this.doc.height));
    eventBus.on<{ text: string; name?: string; done?: (ok: boolean) => void }>(Events.AI_DRAWING, ({ text, name, done }) => {
      const result = buildAiDrawing(text, this.doc.width, this.doc.height);
      if ('error' in result) {
        showToast(result.error, undefined, 6000);
        done?.(false);
        return;
      }
      this.tabManager.openTab(name || 'AI drawing', result.data);
      this.toolManager.setActiveTool('selection');
      const extra = result.skipped === 1 ? ' (1 item I couldn’t read was left out)' : result.skipped ? ` (${result.skipped} items I couldn’t read were left out)` : '';
      showToast(`Built ${result.objectCount} objects in a new tab${extra}. Click any box or line to change it.`, undefined, 7000);
      done?.(true);
    });
    eventBus.on<{ layerId: string; shapeIds: string[] } | null>(Events.SHAPES_FLATTEN, (target) => {
      this.flattenShapes(target ?? selection.getSelectedShapes());
    });

    // Wire input to tools
    this.inputManager.setToolManager(this.toolManager);

    // Set default tool
    this.toolManager.setActiveTool('pencil');

    // UI
    this.uiManager = new UIManager(
      this.appElement, this.doc, this.compositeBuffer,
      this.canvasRenderer, this.toolManager, this.undoManager, this.clipboard,
      selection,
      this.tabManager,
    );
    this.uiManager.init();

    // Clean up temp container
    tempContainer.remove();

    // Wire tab switching
    eventBus.on<TabSession>(Events.TAB_CHANGED, (session) => {
      this.onTabChanged(session);
    });
    eventBus.on<{ width: number; height: number }>(Events.DOCUMENT_RESIZED, () => {
      this.compositeBuffer.setLayerManager(this.doc.layerManager, this.doc.width, this.doc.height);
      this.canvasRenderer.refreshDimensions();
    });

    // Start rendering
    this.canvasRenderer.startRenderLoop();

    this.setupAutosave();

    // Copy / cut / paste / select-all work from any tool.
    new ClipboardController(this.clipboard, selection, this.toolManager, this.compositeBuffer, this.boxEditor);

    // Start with a transparent background so drawing doesn't stamp
    // black boxes behind every character. Pick a color to paint one.
    eventBus.emit(Events.COLOR_CHANGED, { background: TRANSPARENT_COLOR });

    // Only mention restoring when there was something to restore
    const hasContent = (t: { doc: { layers: { cells: unknown[][]; shapes?: unknown[] }[] } }) =>
      t.doc.layers.some(l => (l.shapes?.length ?? 0) > 0 || l.cells.some(row => row.some(c => c)));
    if (saved && saved.tabs.some(hasContent)) {
      const n = saved.tabs.length;
      showToast(
        n === 1 ? 'Restored your drawing from last time' : `Restored ${n} tabs from last time`,
        { label: 'New tab', run: () => this.tabManager.createTab() },
      );
    }
  }

  /** Save every tab shortly after any change, and right away when the page is hidden. */
  private setupAutosave(): void {
    let timer: number | null = null;
    const saveNow = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      saveWorkspace(this.tabManager);
    };
    const scheduleSave = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(saveNow, 400);
    };
    for (const ev of [
      Events.DOCUMENT_CHANGED,
      Events.DOCUMENT_RESIZED,
      Events.LAYER_CHANGED,
      Events.ACTIVE_LAYER_CHANGED,
      Events.TAB_CHANGED,
      Events.TAB_LIST_CHANGED,
      Events.UNDO,
      Events.REDO,
    ]) {
      eventBus.on(ev, scheduleSave);
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') saveNow();
    });
    window.addEventListener('pagehide', saveNow);
  }

  /**
   * Convert to characters: write exactly what the shapes show (junctions
   * included) into their layer as ordinary characters, and remove the objects.
   * One undo step.
   */
  private flattenShapes(target: { layerId: string; shapeIds: string[] } | null): void {
    if (!target || target.shapeIds.length === 0) {
      showToast('Select a line, box or circle first (or select an area with shapes in it).');
      return;
    }
    const lm = this.doc.layerManager;
    const layer = lm.getLayerById(target.layerId);
    if (!layer || lm.isLayerEffectivelyLocked(layer) || !lm.isLayerEffectivelyVisible(layer)) {
      showToast('Can’t convert: the layer is hidden or locked.');
      return;
    }
    const ids = new Set(target.shapeIds);
    const captured = this.compositeBuffer.captureShapes([...ids]);
    const changes: CellChange[] = [];
    for (const [key, cell] of captured) {
      const [x, y] = key.split(',').map(Number);
      const old = layer.getCell(x, y);
      changes.push({
        x, y,
        oldCell: old ? { char: old.char, attributes: { ...old.attributes } } : null,
        newCell: { char: cell.char, attributes: { ...cell.attributes } },
      });
    }
    const before = layer.shapes.map(s => ({ ...s }));
    const after = before.filter(s => !ids.has(s.id));
    const cmd = new CompositeCommand([
      new CellChangeCommand(this.doc, layer.id, changes, 'Convert to characters'),
      new ShapesCommand(this.doc, layer.id, before, after, 'Convert to characters'),
    ], 'Convert to characters');
    cmd.execute();
    this.undoManager.execute(cmd);
    this.boxEditor.deselect();
    const n = ids.size;
    showToast(`Converted ${n === 1 ? 'it' : `${n} shapes`} to characters`, { label: 'Undo', run: () => eventBus.emit(Events.UNDO, null) });
  }

  /** The first time someone draws a box, tell them how to label it. */
  private showLabelTipOnce(): void {
    const key = 'asciimator-tip-box-label';
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
    showToast('Drawn and selected. Drag to move it, drag a corner (or a line’s end) to resize. Double-click a box or circle to label it.', undefined, 7000);
  }

  private onTabChanged(session: TabSession): void {
    // Save current undo stacks to the OLD session before switching
    if (this.currentSessionId && this.currentSessionId !== session.id) {
      const oldSession = this.tabManager.getSessions().find(s => s.id === this.currentSessionId);
      if (oldSession) {
        const stacks = this.undoManager.getStacks();
        oldSession.undoStack = stacks.undoStack;
        oldSession.redoStack = stacks.redoStack;
      }
    }

    // Track new current session
    this.currentSessionId = session.id;

    // Update document reference
    this.doc = session.doc;

    // Restore undo stacks for new session
    this.undoManager.setStacks({
      undoStack: session.undoStack,
      redoStack: session.redoStack,
    });

    // Re-point composite buffer (tabs can have different canvas sizes)
    this.compositeBuffer.setLayerManager(this.doc.layerManager, this.doc.width, this.doc.height);
    this.canvasRenderer.refreshDimensions();

    // Re-point tools
    for (const tool of this.toolManager.getTools()) {
      tool.setDocument?.(this.doc);
    }

    // Re-point clipboard
    this.clipboard.setDocument(this.doc);
    this.boxEditor.setDocument(this.doc);

    // Re-point UI
    this.uiManager.getLayerPanel().setLayerManager(this.doc.layerManager);
    this.uiManager.getMenuBar().setDocument(this.doc);

    // Trigger re-render
    eventBus.emit(Events.DOCUMENT_CHANGED, null);
    eventBus.emit(Events.RENDER_REQUEST, null);
  }
}
