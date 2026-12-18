import { looksLikeAiDrawing } from '../io/AiDrawing';
import { LayerCell, Position } from '../core/types';
import { TRANSPARENT_COLOR } from '../core/DosColors';
import { eventBus, Events } from '../core/EventBus';
import { Clipboard, PastedArea } from './Clipboard';
import { SelectionTool } from '../tools/SelectionTool';
import { ToolManager } from '../tools/ToolManager';
import { CompositeBuffer } from '../rendering/CompositeBuffer';
import { exportVisibleText, contentBounds, ExportRegion } from '../io/ExportPlainText';
import { showToast } from '../ui/Toast';
import type { BoxEditor } from '../tools/BoxEditor';

export type ClipboardCommand = 'copy' | 'cut' | 'paste' | 'selectAll';

/**
 * Makes ⌘/Ctrl + C, X, V and A work no matter which tool is active,
 * using the browser's native copy/cut/paste events (no permission prompts).
 *
 * - Copy with a selection copies that region; with none, the whole drawing
 *   (cropped to what's drawn). The system clipboard gets the visible text of
 *   all layers, trimmed. The in-app buffer keeps colors for pasting back here.
 * - Paste puts text at the selection, else under the mouse, else at 0,0, then
 *   selects it (with the Selection tool) so it can be dragged into place.
 */
export class ClipboardController {
  private hover: Position | null = null;
  private foreground = 15;
  private background = 0;

  constructor(
    private clipboard: Clipboard,
    private selection: SelectionTool,
    private toolManager: ToolManager,
    private compositeBuffer: CompositeBuffer,
    private boxes: BoxEditor,
  ) {
    eventBus.on<Position>(Events.CURSOR_MOVED, (p) => { this.hover = p; });
    eventBus.on(Events.CURSOR_HIDDEN, () => { this.hover = null; });
    eventBus.on(Events.COLOR_CHANGED, (data: unknown) => {
      const d = data as { foreground?: number; background?: number };
      if (d.foreground !== undefined) this.foreground = d.foreground;
      if (d.background !== undefined) this.background = d.background;
    });

    document.addEventListener('copy', (e) => this.onCopyEvent(e, false));
    document.addEventListener('cut', (e) => this.onCopyEvent(e, true));
    document.addEventListener('paste', (e) => this.onPasteEvent(e));
    eventBus.on<{ key: string; modifiers: { meta: boolean; ctrl: boolean; shift: boolean; alt: boolean }; preventDefault: () => void }>(
      Events.KEY_DOWN,
      (data) => {
        const mod = data.modifiers.meta || data.modifiers.ctrl;
        if (mod && !data.modifiers.shift && !data.modifiers.alt && data.key.toLowerCase() === 'a' && !this.isTextFocused()) {
          data.preventDefault();
          this.selectAll();
        }
      },
    );
    eventBus.on<ClipboardCommand>(Events.CLIPBOARD_COMMAND, (cmd) => { void this.runMenuCommand(cmd); });
  }

  // === Native events ===

  private onCopyEvent(e: ClipboardEvent, cut: boolean): void {
    if (this.isTextFocused() || this.pageTextSelected()) return;
    const text = this.copyToBuffer(cut);
    if (text === null) return;
    e.clipboardData?.setData('text/plain', text);
    e.preventDefault();
  }

  private onPasteEvent(e: ClipboardEvent): void {
    if (this.isTextFocused()) return;
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (!text) return;
    e.preventDefault();
    this.pasteText(text);
  }

  // === Menu commands (use the async Clipboard API, allowed from a click) ===

  private async runMenuCommand(cmd: ClipboardCommand): Promise<void> {
    if (cmd === 'selectAll') {
      this.selectAll();
      return;
    }
    if (cmd === 'paste') {
      try {
        const text = await navigator.clipboard.readText();
        if (text) this.pasteText(text);
      } catch {
        showToast('The browser blocked clipboard access. Press ⌘V / Ctrl+V to paste instead.');
      }
      return;
    }
    const text = this.copyToBuffer(cmd === 'cut');
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // In-app buffer still has it; system clipboard just isn't updated.
    }
  }

  // === Actions ===

  /** Copy the selection (or whole drawing) into the in-app buffer. Returns the text for the system clipboard. */
  private copyToBuffer(cut: boolean): string | null {
    const region = this.selectionRegion() ?? contentBounds(this.compositeBuffer);
    if (!region) {
      showToast('Nothing to copy yet');
      return null;
    }
    const text = exportVisibleText(this.compositeBuffer, region);
    // A selected box (no region) copies as a box, so it pastes as one you can still move and resize
    const box = this.selection.getSelection() ? null : this.boxes.getSelectedShape();
    this.clipboard.copy(this.visibleCells(region), text, box ?? undefined);

    if (box) {
      const name = box.name ?? 'box';
      if (cut) this.boxes.deleteSelected();
      showToast(`${cut ? 'Cut' : 'Copied'} ${name}`);
      return text;
    }

    const w = region.x2 - region.x1 + 1;
    const h = region.y2 - region.y1 + 1;
    const what = this.selectionRegion() ? `${w}×${h}` : `the whole drawing (${w}×${h})`;
    if (cut && this.selectionRegion()) {
      this.selection.deleteSelection('Cut');
      showToast(`Cut ${what}`);
    } else {
      showToast(`Copied ${what}`);
    }
    return text;
  }

  private pasteText(text: string): void {
    // A reply from Draw with AI: build it as objects in a new tab
    if (looksLikeAiDrawing(text)) {
      eventBus.emit(Events.AI_DRAWING, { text });
      return;
    }
    const target = this.pasteTarget();
    let area: PastedArea | null;
    const box = this.clipboard.isOwnText(text) ? this.clipboard.getBox() : null;
    if (box) {
      // Our own copied box: paste a new box, offset a little if it would land right on top of the original
      let { x, y } = target;
      if (x === box.x && y === box.y) { x += 2; y += 1; }
      this.toolManager.setActiveTool('selection');
      if (!this.boxes.addCopy(box, { x, y })) showToast('Nothing pasted (is the layer locked?)');
      return;
    }
    if (this.clipboard.isOwnText(text)) {
      // Our own copy: paste the cells with their original colors.
      area = this.clipboard.paste(target.x, target.y);
    } else {
      area = this.clipboard.pasteText(text, target.x, target.y, this.foreground, this.background);
    }
    if (!area) {
      showToast('Nothing pasted (is the layer locked?)');
      return;
    }
    // Select the pasted block so it can be dragged into place.
    this.toolManager.setActiveTool('selection');
    this.selection.setSelection(area.start, area.end);
    showToast('Pasted. Drag it to move, Esc when done');
  }

  private selectAll(): void {
    const w = this.compositeBuffer.getWidth();
    const h = this.compositeBuffer.getHeight();
    this.toolManager.setActiveTool('selection');
    this.selection.setSelection({ x: 0, y: 0 }, { x: w - 1, y: h - 1 });
  }

  // === Helpers ===

  /** The cells you see in a region (all layers and boxes), with empty spots as null. */
  private visibleCells(region: ExportRegion): LayerCell[][] {
    const cells = this.compositeBuffer.flatten();
    const owners = this.compositeBuffer.getOwnerMap();
    const transparent = this.compositeBuffer.getTransparencyMap();
    const out: LayerCell[][] = [];
    for (let y = region.y1; y <= region.y2; y++) {
      const row: LayerCell[] = [];
      for (let x = region.x1; x <= region.x2; x++) {
        const cell = cells[y]?.[x];
        if (!cell || !owners[y][x]) {
          row.push(null);
          continue;
        }
        row.push({
          char: cell.char,
          attributes: {
            foreground: cell.attributes.foreground,
            background: transparent[y][x] ? TRANSPARENT_COLOR : cell.attributes.background,
          },
        });
      }
      out.push(row);
    }
    return out;
  }

  private selectionRegion(): ExportRegion | null {
    const sel = this.selection.getCopyRegion();
    if (!sel || this.toolManager.getActiveToolName() !== 'selection') return null;
    return {
      x1: Math.min(sel.start.x, sel.end.x),
      y1: Math.min(sel.start.y, sel.end.y),
      x2: Math.max(sel.start.x, sel.end.x),
      y2: Math.max(sel.start.y, sel.end.y),
    };
  }

  private pasteTarget(): Position {
    const region = this.selectionRegion();
    if (region) return { x: region.x1, y: region.y1 };
    return this.hover ?? { x: 0, y: 0 };
  }

  private isTextFocused(): boolean {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return false;
    if (el.isContentEditable) return true;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
  }

  /** The user highlighted page text (e.g. in the console) and wants that copied instead. */
  private pageTextSelected(): boolean {
    const sel = window.getSelection();
    return !!sel && !sel.isCollapsed && sel.toString().length > 0;
  }
}
