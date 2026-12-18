import { Document } from '../document/Document';
import { CompositeBuffer } from '../rendering/CompositeBuffer';
import { CanvasRenderer } from '../rendering/CanvasRenderer';
import { UndoRedoManager } from '../state/UndoRedoManager';
import { Clipboard } from '../state/Clipboard';
import { exportJSON } from '../io/ExportJSON';
import { importPlainText } from '../io/ImportPlainText';
import { importTypeScript } from '../io/ImportTypeScript';
import { eventBus, Events } from '../core/EventBus';
import { SelectionTool } from '../tools/SelectionTool';
import { ExportDialog } from './ExportDialog';
import { ReplaceColorsDialog, ReplaceColorsResult } from './ReplaceColorsDialog';
import { CanvasSizeDialog } from './CanvasSizeDialog';
import { justifyHorizontal, justifyVertical } from '../tools/JustifyAction';
import { CellChangeCommand, CellChange } from '../state/Command';
import { TabManager } from '../state/TabManager';
import { showToast } from './Toast';
import { showInfoDialog, shortcutTable } from './InfoDialog';

interface MenuItem {
  label: string;
  /** A divider line between groups of items */
  separator?: boolean;
  action?: () => void;
  shortcut?: string;
  submenu?: MenuItem[];
}

interface MenuConfig {
  label: string;
  items: MenuItem[];
}

type BackdropMode = 'solid' | 'checker';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = IS_MAC ? '⌘' : 'Ctrl+';
const SHIFT = IS_MAC ? '⇧' : 'Shift+';

export class MenuBar {
  private element: HTMLElement;
  private openMenu: string | null = null;
  private exportDialog: ExportDialog;
  private replaceColorsDialog: ReplaceColorsDialog;
  private canvasSizeDialog: CanvasSizeDialog;

  constructor(
    private container: HTMLElement,
    private doc: Document,
    private compositeBuffer: CompositeBuffer,
    private canvasRenderer: CanvasRenderer,
    private undoManager: UndoRedoManager,
    private clipboard: Clipboard,
    private selectionTool: SelectionTool,
    private tabManager?: TabManager,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'menu-bar';
    container.appendChild(this.element);
    this.exportDialog = new ExportDialog(doc, compositeBuffer, () => this.tabName());
    this.replaceColorsDialog = new ReplaceColorsDialog();
    this.canvasSizeDialog = new CanvasSizeDialog();
    this.render();

    this.setupClickOutside();
  }

  setDocument(doc: Document): void {
    this.doc = doc;
    this.exportDialog = new ExportDialog(doc, this.compositeBuffer, () => this.tabName());
  }

  private tabName(): string {
    return this.tabManager?.getActiveSession().name ?? 'drawing';
  }

  private setupClickOutside(): void {
    // Esc closes an open menu
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.openMenu) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.openMenu = null;
      this.render();
    }, true);

    // Close menus on click outside
    document.addEventListener('click', (e) => {
      if (!this.element.contains(e.target as Node)) {
        this.openMenu = null;
        this.render();
      }
    });
  }

  private getMenus(): MenuConfig[] {
    const backdropMode = this.getBackdropMode();
    return [
      {
        label: 'File',
        items: [
          { label: 'New Tab', action: () => this.tabManager?.createTab() },
          { label: 'Open File...', action: () => this.openFile() },
          { label: 'Save File...', action: () => this.saveFile() },
          { label: '', separator: true },
          { label: 'Import Text...', action: () => this.importText() },
          { label: 'Import TypeScript...', action: () => this.importTS() },
          { label: 'Export...', action: () => this.openExportDialog() },
          { label: '', separator: true },
          { label: 'Canvas Size...', action: () => this.openCanvasSizeDialog() },
          { label: 'Close Tab', action: () => this.closeCurrentTab() },
        ],
      },
      {
        label: 'Edit',
        items: [
          { label: 'Undo', action: () => eventBus.emit(Events.UNDO, null), shortcut: `${MOD}Z` },
          { label: 'Redo', action: () => eventBus.emit(Events.REDO, null), shortcut: `${MOD}${SHIFT}Z` },
          { label: '', separator: true },
          { label: 'Cut', action: () => eventBus.emit(Events.CLIPBOARD_COMMAND, 'cut'), shortcut: `${MOD}X` },
          { label: 'Copy', action: () => eventBus.emit(Events.CLIPBOARD_COMMAND, 'copy'), shortcut: `${MOD}C` },
          { label: 'Paste', action: () => eventBus.emit(Events.CLIPBOARD_COMMAND, 'paste'), shortcut: `${MOD}V` },
          { label: 'Select All', action: () => eventBus.emit(Events.CLIPBOARD_COMMAND, 'selectAll'), shortcut: `${MOD}A` },
          { label: '', separator: true },
          { label: 'Convert to Characters', action: () => eventBus.emit(Events.SHAPES_FLATTEN, null) },
          { label: 'Replace Colors...', action: () => this.openReplaceColorsDialog() },
          {
            label: 'Justify',
            submenu: [
              { label: 'Left', action: () => this.justify('left') },
              { label: 'Center', action: () => this.justify('center') },
              { label: 'Right', action: () => this.justify('right') },
              { label: 'Top', action: () => this.justify('top') },
              { label: 'Bottom', action: () => this.justify('bottom') },
            ],
          },
        ],
      },
      {
        label: 'View',
        items: [
{ label: 'Console', action: () => this.toggleConsole() },
          {
            label: 'Backdrop',
            submenu: [
              {
                label: `${backdropMode === 'solid' ? '✓ ' : ''}Solid`,
                action: () => this.setBackdropMode('solid'),
              },
              {
                label: `${backdropMode === 'checker' ? '✓ ' : ''}Checker`,
                action: () => this.setBackdropMode('checker'),
              },
            ],
          },
          { label: 'Zoom In', action: () => eventBus.emit(Events.ZOOM_STEP, 1), shortcut: `${MOD}+` },
          { label: 'Zoom Out', action: () => eventBus.emit(Events.ZOOM_STEP, -1), shortcut: `${MOD}−` },
          { label: 'Fit to Window', action: () => eventBus.emit(Events.ZOOM_FIT, null), shortcut: `${MOD}0` },
          { label: 'Actual Size', action: () => eventBus.emit(Events.ZOOM_CHANGED, 1), shortcut: `${MOD}1` },
        ],
      },
      {
        label: 'Help',
        items: [
          { label: 'Keyboard Shortcuts', action: () => this.showShortcuts() },
          { label: 'About', action: () => showInfoDialog('About Asciimator', 'An editor for ASCII art and box diagrams, with the 16-color DOS palette.\n\nYour work is saved in this browser automatically. Use File ▸ Save File to keep a copy elsewhere.', 400) },
        ],
      },
    ];
  }

  private render(): void {
    this.element.innerHTML = '';

    const title = document.createElement('span');
    title.className = 'menu-title';
    title.textContent = 'Asciimator';
    this.element.appendChild(title);

    for (const menu of this.getMenus()) {
      const menuEl = document.createElement('div');
      menuEl.className = 'menu-item';

      const label = document.createElement('button');
      label.className = `menu-label ${this.openMenu === menu.label ? 'open' : ''}`;
      label.textContent = menu.label;
      label.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openMenu = this.openMenu === menu.label ? null : menu.label;
        this.render();
      });
      menuEl.appendChild(label);

      if (this.openMenu === menu.label) {
        const dropdown = document.createElement('div');
        dropdown.className = 'menu-dropdown';
        this.renderMenuItems(dropdown, menu.items);
        menuEl.appendChild(dropdown);
      }

      this.element.appendChild(menuEl);
    }

    const spacer = document.createElement('div');
    spacer.className = 'menu-spacer';
    this.element.appendChild(spacer);

    const sourceLink = document.createElement('a');
    sourceLink.className = 'menu-source-link';
    sourceLink.href = 'https://github.com/carledwards/Asciimator';
    sourceLink.target = '_blank';
    sourceLink.rel = 'noopener noreferrer';
    sourceLink.textContent = 'GitHub';
    this.element.appendChild(sourceLink);
  }

  private renderMenuItems(container: HTMLElement, items: MenuItem[]): void {
    for (const item of items) {
      if (item.separator) {
        const line = document.createElement('div');
        line.className = 'menu-separator';
        container.appendChild(line);
        continue;
      }
      const entry = document.createElement('button');
      entry.className = 'menu-entry';

      const labelSpan = document.createElement('span');
      labelSpan.textContent = item.label;
      entry.appendChild(labelSpan);

      if (item.submenu) {
        const arrow = document.createElement('span');
        arrow.className = 'menu-submenu-arrow';
        arrow.textContent = '\u25B6';
        entry.appendChild(arrow);

        const submenu = document.createElement('div');
        submenu.className = 'menu-dropdown menu-submenu';
        this.renderMenuItems(submenu, item.submenu);
        entry.style.position = 'relative';
        entry.appendChild(submenu);

        entry.addEventListener('mouseenter', () => {
          submenu.style.display = 'block';
        });
        entry.addEventListener('mouseleave', () => {
          submenu.style.display = 'none';
        });
      } else {
        if (item.shortcut) {
          const shortcut = document.createElement('span');
          shortcut.className = 'menu-shortcut';
          shortcut.textContent = item.shortcut;
          entry.appendChild(shortcut);
        }
        entry.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openMenu = null;
          this.render();
          item.action?.();
        });
      }

      container.appendChild(entry);
    }
  }

  private justify(alignment: 'left' | 'center' | 'right' | 'top' | 'bottom'): void {
    const sel = this.selectionTool.getSelection();
    if (!sel) {
      showToast('Select an area first: use the Select tool and drag over the text to line up.');
      return;
    }
    const layerId = this.doc.layerManager.getActiveLayerId();
    const bounds = {
      x1: Math.min(sel.start.x, sel.end.x),
      y1: Math.min(sel.start.y, sel.end.y),
      x2: Math.max(sel.start.x, sel.end.x),
      y2: Math.max(sel.start.y, sel.end.y),
    };
    if (alignment === 'top' || alignment === 'bottom') {
      justifyVertical(this.doc, layerId, bounds, alignment, this.undoManager);
    } else {
      justifyHorizontal(this.doc, layerId, bounds, alignment, this.undoManager);
    }
  }

  private openReplaceColorsDialog(): void {
    this.replaceColorsDialog.show((result: ReplaceColorsResult) => {
      const layer = this.doc.layerManager.getActiveLayer();
      if (!layer) return;

      const sel = this.selectionTool.getSelection();
      const x1 = sel ? Math.min(sel.start.x, sel.end.x) : 0;
      const y1 = sel ? Math.min(sel.start.y, sel.end.y) : 0;
      const x2 = sel ? Math.max(sel.start.x, sel.end.x) : this.doc.width - 1;
      const y2 = sel ? Math.max(sel.start.y, sel.end.y) : this.doc.height - 1;

      const changes: CellChange[] = [];
      for (let y = y1; y <= y2; y++) {
        for (let x = x1; x <= x2; x++) {
          const cell = layer.getCell(x, y);
          if (!cell) continue;
          const currentColor = result.attribute === 'fg'
            ? cell.attributes.foreground
            : cell.attributes.background;
          if (currentColor !== result.fromColor) continue;
          const newAttrs = result.attribute === 'fg'
            ? { ...cell.attributes, foreground: result.toColor }
            : { ...cell.attributes, background: result.toColor };
          changes.push({
            x, y,
            oldCell: cell,
            newCell: { char: cell.char, attributes: newAttrs },
          });
        }
      }

      if (changes.length > 0) {
        const cmd = new CellChangeCommand(this.doc, layer.id, changes, 'Replace colors');
        cmd.execute();
        this.undoManager.execute(cmd);
      }
    });
  }

  private openExportDialog(): void {
    const sel = this.selectionTool.getSelection();
    if (sel) {
      this.exportDialog.show({
        x1: Math.min(sel.start.x, sel.end.x),
        y1: Math.min(sel.start.y, sel.end.y),
        x2: Math.max(sel.start.x, sel.end.x),
        y2: Math.max(sel.start.y, sel.end.y),
      });
    } else {
      this.exportDialog.show();
    }
  }

  private openCanvasSizeDialog(): void {
    this.canvasSizeDialog.show(this.doc.width, this.doc.height, ({ width, height }) => {
      this.doc.resize(width, height);
      this.undoManager.clear();
      eventBus.emit(Events.SELECTION_CHANGED, null);
    });
  }

  private importText(): void {
    this.openFileDialog('.txt', (text) => {
      importPlainText(text, this.doc, this.undoManager);
    });
  }

  private importTS(): void {
    this.openFileDialog('.ts,.js', (text) => {
      importTypeScript(text, this.doc, this.undoManager);
    });
  }

  /** File ▸ Open: a saved .json drawing opens in a new tab. */
  private openFile(): void {
    this.openFileDialog('.json,application/json', (text, fileName) => {
      try {
        const data = JSON.parse(text);
        if (typeof data?.width !== 'number' || typeof data?.height !== 'number' || !Array.isArray(data?.layers)) {
          throw new Error('not a drawing');
        }
        const name = fileName.replace(/\.json$/i, '').replace(/\.asciimator$/i, '') || 'Opened';
        this.tabManager?.openTab(name, data);
        showToast(`Opened ${fileName}`);
      } catch {
        showToast(`Couldn't open ${fileName}: it isn't an Asciimator drawing.`);
      }
    });
  }

  /** File ▸ Save: download the current tab as a .json file you can open later. */
  private saveFile(): void {
    const name = (this.tabManager?.getActiveSession().name ?? 'drawing').replace(/[\\/:*?"<>|]+/g, '-');
    const blob = new Blob([exportJSON(this.doc)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private openFileDialog(accept: string, callback: (content: string, fileName: string) => void): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => callback(reader.result as string, file.name);
      reader.readAsText(file);
    });
    input.click();
  }

  private closeCurrentTab(): void {
    if (!this.tabManager) return;
    const active = this.tabManager.getActiveSession();
    this.tabManager.closeTab(active.id);
  }

  private toggleConsole(): void {
    const current = localStorage.getItem('asciimator-console-visible') === 'true';
    const next = !current;
    localStorage.setItem('asciimator-console-visible', String(next));
    eventBus.emit(Events.CONSOLE_TOGGLED, next);
  }

  private getBackdropMode(): BackdropMode {
    const stored = localStorage.getItem('asciimator-canvas-backdrop');
    return stored === 'checker' ? 'checker' : 'solid';
  }

  private setBackdropMode(mode: BackdropMode): void {
    localStorage.setItem('asciimator-canvas-backdrop', mode);
    eventBus.emit(Events.CANVAS_BACKDROP_CHANGED, { mode });
  }

  private showShortcuts(): void {
    const rows: Array<[string, string] | [string]> = [
      ['Tools'],
      ['S', 'Select: click a box to move, resize or label it; drag to select characters'],
      ['P', 'Pencil'],
      ['L', 'Line: box lines or a character (Border setting)'],
      ['B or R', 'Box: drag to draw; switches to Select when you let go'],
      ['C / O', 'Circle / filled circle'],
      ['F', 'Fill an area'],
      ['T', 'Text: click (or just start typing over the canvas); Esc to finish'],
      ['E', 'Eraser (makes cells empty)'],
      ['I', 'Pick the character and colors under the mouse'],
      ['Boxes (Select tool)'],
      ['Double-click / Enter', 'Type a label inside the box'],
      ['Drag', 'Move it; drag a corner to resize'],
      ['Arrows', 'Nudge (Shift = 5 cells)'],
      ['Delete', 'Remove it'],
      ['Alt-drag', 'Select characters even on top of a box'],
      ['Edit'],
      [`${MOD}Z / ${MOD}${SHIFT}Z`, 'Undo / redo'],
      [`${MOD}C / ${MOD}X / ${MOD}V`, 'Copy, cut, paste (the selection, the box, or the whole drawing)'],
      [`${MOD}A`, 'Select all'],
      ['Delete', 'Clear the selection (boxes inside it too)'],
      ['Esc', 'Deselect, close a menu, or leave the Text tool'],
      ['View'],
      [`${MOD}+ / ${MOD}−`, 'Zoom in / out'],
      [`${MOD}-scroll, pinch`, 'Zoom at the mouse'],
      [`${MOD}0 / ${MOD}1`, 'Fit to window / actual size'],
    ];
    showInfoDialog('Keyboard Shortcuts', shortcutTable(rows), 560);
  }
}
