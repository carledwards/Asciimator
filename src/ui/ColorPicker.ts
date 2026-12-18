import { DOS_PALETTE, DOS_COLOR_NAMES, TRANSPARENT_COLOR, isTransparent } from '../core/DosColors';
import { eventBus, Events } from '../core/EventBus';

export class ColorPicker {
  private element: HTMLElement;
  private foreground = 15;
  private background = 0;

  constructor(private container: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'color-picker';
    container.appendChild(this.element);
    eventBus.on(Events.COLOR_CHANGED, (data: unknown) => {
      const d = data as { foreground?: number; background?: number };
      let changed = false;
      if (d.foreground !== undefined && d.foreground !== this.foreground) {
        this.foreground = d.foreground;
        changed = true;
      }
      if (d.background !== undefined && d.background !== this.background) {
        this.background = d.background;
        changed = true;
      }
      if (changed) this.render();
    });
    this.render();
  }

  private render(): void {
    this.element.innerHTML = '';

    // Foreground section
    this.element.appendChild(this.heading('Text', this.foreground));

    const fgGrid = document.createElement('div');
    fgGrid.className = 'color-grid';
    for (let i = 0; i < 16; i++) {
      const swatch = this.createSwatch(i, 'fg');
      if (i === this.foreground) this.markSelected(swatch, i);
      fgGrid.appendChild(swatch);
    }
    // Transparent swatch
    const fgTransparent = this.createTransparentSwatch('fg');
    if (isTransparent(this.foreground)) this.markSelected(fgTransparent, TRANSPARENT_COLOR);
    fgGrid.appendChild(fgTransparent);
    this.element.appendChild(fgGrid);

    // Background section
    this.element.appendChild(this.heading('Background', this.background));

    const bgGrid = document.createElement('div');
    bgGrid.className = 'color-grid';
    for (let i = 0; i < 16; i++) {
      const swatch = this.createSwatch(i, 'bg');
      if (i === this.background) this.markSelected(swatch, i);
      bgGrid.appendChild(swatch);
    }
    // Transparent swatch
    const bgTransparent = this.createTransparentSwatch('bg');
    if (isTransparent(this.background)) this.markSelected(bgTransparent, TRANSPARENT_COLOR);
    bgGrid.appendChild(bgTransparent);
    this.element.appendChild(bgGrid);

    // Preview
    const preview = document.createElement('div');
    preview.className = 'color-preview';
    if (isTransparent(this.background)) {
      preview.style.background = 'repeating-conic-gradient(#cccccc 0% 25%, #999999 0% 50%) 50% / 12px 12px';
    } else {
      preview.style.backgroundColor = DOS_PALETTE[this.background];
    }
    if (isTransparent(this.foreground)) {
      preview.style.color = '#888888';
    } else {
      preview.style.color = DOS_PALETTE[this.foreground];
    }
    preview.textContent = 'Aa';
    preview.title = `What you draw: ${this.colorName(this.foreground)} on ${this.colorName(this.background)}`;
    this.element.appendChild(preview);
  }

  /** "Text (FG)" with a chip and the name of the current color. */
  private heading(text: string, color: number): HTMLElement {
    const label = document.createElement('div');
    label.className = 'color-label';
    const title = document.createElement('span');
    title.textContent = text;
    title.title = text === 'Text' ? 'Foreground (FG): the color of characters and lines' : 'Background (BG): the color behind each character';
    const current = document.createElement('span');
    current.className = 'color-current';
    const chip = document.createElement('span');
    chip.className = `color-current-chip ${isTransparent(color) ? 'color-swatch-transparent' : ''}`;
    if (!isTransparent(color)) chip.style.backgroundColor = DOS_PALETTE[color];
    current.appendChild(chip);
    current.appendChild(document.createTextNode(this.colorName(color)));
    label.appendChild(title);
    label.appendChild(current);
    return label;
  }

  private colorName(color: number): string {
    return isTransparent(color) ? 'Transparent' : DOS_COLOR_NAMES[color];
  }

  /** Ring plus a check mark that shows on any color (dark mark on light colors). */
  private markSelected(swatch: HTMLElement, color: number): void {
    swatch.classList.add('selected');
    const light = [7, 10, 11, 14, 15, 9, 12, 13].includes(color) || isTransparent(color);
    swatch.classList.add(light ? 'selected-on-light' : 'selected-on-dark');
    swatch.textContent = '✓';
    swatch.title += ' (selected)';
  }

  private createSwatch(colorIndex: number, type: 'fg' | 'bg'): HTMLElement {
    const swatch = document.createElement('div');
    swatch.className = 'color-swatch';
    swatch.style.backgroundColor = DOS_PALETTE[colorIndex];
    swatch.title = DOS_COLOR_NAMES[colorIndex];
    swatch.addEventListener('click', () => {
      if (type === 'fg') {
        this.foreground = colorIndex;
        eventBus.emit(Events.COLOR_CHANGED, { foreground: colorIndex });
      } else {
        this.background = colorIndex;
        eventBus.emit(Events.COLOR_CHANGED, { background: colorIndex });
      }
      this.render();
    });
    return swatch;
  }

  private createTransparentSwatch(type: 'fg' | 'bg'): HTMLElement {
    const swatch = document.createElement('div');
    swatch.className = 'color-swatch color-swatch-transparent';
    swatch.title = 'Transparent';
    swatch.addEventListener('click', () => {
      if (type === 'fg') {
        this.foreground = TRANSPARENT_COLOR;
        eventBus.emit(Events.COLOR_CHANGED, { foreground: TRANSPARENT_COLOR });
      } else {
        this.background = TRANSPARENT_COLOR;
        eventBus.emit(Events.COLOR_CHANGED, { background: TRANSPARENT_COLOR });
      }
      this.render();
    });
    return swatch;
  }

  getForeground(): number { return this.foreground; }
  getBackground(): number { return this.background; }
}
