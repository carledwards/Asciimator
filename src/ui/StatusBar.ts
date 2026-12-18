import { Position } from '../core/types';
import { DOS_COLOR_NAMES, isTransparent } from '../core/DosColors';
import { eventBus, Events } from '../core/EventBus';
import { CompositeBuffer } from '../rendering/CompositeBuffer';

function colorName(index: number): string {
  return isTransparent(index) ? 'Transparent' : (DOS_COLOR_NAMES[index] ?? String(index));
}

function charLabel(ch: string): string {
  return ch === ' ' ? 'Space' : `"${ch}"`;
}

export class StatusBar {
  private element: HTMLElement;
  private hover: Position | null = null;
  private toolName = 'pencil';
  private currentChar = '█';
  private foreground = 15;
  private background = 0;
  private zoom = 1;

  constructor(private container: HTMLElement, private compositeBuffer: CompositeBuffer) {
    this.element = document.createElement('div');
    this.element.className = 'status-bar';
    container.appendChild(this.element);

    eventBus.on(Events.CURSOR_MOVED, (pos: unknown) => {
      this.hover = pos as Position;
      this.render();
    });
    eventBus.on(Events.CURSOR_HIDDEN, () => {
      this.hover = null;
      this.render();
    });
    eventBus.on(Events.DOCUMENT_CHANGED, () => {
      if (this.hover) this.render();
    });
    eventBus.on(Events.TOOL_CHANGED, (name: unknown) => {
      this.toolName = name as string;
      this.render();
    });
    eventBus.on(Events.CHAR_CHANGED, (ch: unknown) => {
      this.currentChar = ch as string;
      this.render();
    });
    eventBus.on(Events.COLOR_CHANGED, (data: unknown) => {
      const d = data as { foreground?: number; background?: number };
      if (d.foreground !== undefined) this.foreground = d.foreground;
      if (d.background !== undefined) this.background = d.background;
      this.render();
    });
    eventBus.on(Events.ZOOM_APPLIED, (z: unknown) => {
      this.zoom = z as number;
      this.render();
    });

    this.render();
  }

  /** What's under the mouse, as shown on screen: character, colors, and which layer (or box) it comes from. */
  private describeHover(): string {
    if (!this.hover) return 'Cell: —';
    const { x, y } = this.hover;
    const owner = this.compositeBuffer.getOwnerMap()[y]?.[x];
    if (!owner) return `Cell ${x},${y}: empty`;
    const cell = this.compositeBuffer.getCell(x, y);
    const bgTransparent = this.compositeBuffer.getTransparencyMap()[y]?.[x];
    const bg = bgTransparent ? 'Transparent' : colorName(cell.attributes.background);
    const multi = this.compositeBuffer.getLayerManager().getLayers().length > 1;
    const boxLabel = owner.boxName ?? 'box';
    const source = owner.box ? ` · ${boxLabel}${multi ? ` on ${owner.layerName}` : ''}` : multi ? ` · ${owner.layerName}` : '';
    return `Cell ${x},${y}: ${charLabel(cell.char)} ${colorName(cell.attributes.foreground)} on ${bg}${source}`;
  }

  private render(): void {
    this.element.innerHTML = '';

    const items = [
      this.describeHover(),
      `Tool: ${this.toolName}`,
      this.toolName === 'eraser'
        ? 'Brush: Empty (erases)'
        : `Brush: ${charLabel(this.currentChar)} ${colorName(this.foreground)} on ${colorName(this.background)}`,
    ];

    for (const text of items) {
      const span = document.createElement('span');
      span.className = 'status-item';
      span.textContent = text;
      this.element.appendChild(span);
    }

    const spacer = document.createElement('span');
    spacer.className = 'status-spacer';
    this.element.appendChild(spacer);

    const zoom = document.createElement('button');
    zoom.className = 'status-item status-zoom';
    zoom.textContent = `${Math.round(this.zoom * 100)}%`;
    zoom.title = 'Zoom (click to fit to window)';
    zoom.addEventListener('click', () => eventBus.emit(Events.ZOOM_FIT, null));
    this.element.appendChild(zoom);
  }
}
