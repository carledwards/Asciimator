import { eventBus, Events } from '../core/EventBus';

const CHAR_GROUPS = [
  {
    label: 'Letters',
    chars: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  },
  {
    label: 'Numbers & Symbols',
    chars: '0123456789!@#$%^&*()-_=+[]{}|;:\'",.<>?/`~',
  },
  {
    label: 'Box Drawing',
    chars: '─│┌┐└┘├┤┬┴┼═║╔╗╚╝╠╣╦╩╬╒╓╘╙╞╡╤╥╧╨╪╫',
  },
  {
    label: 'Blocks & Shading',
    chars: '█▓▒░▄▀▌▐■□▪▫▬▲►▼◄◆◇○●◘◙',
  },
  {
    label: 'Misc',
    chars: '♠♣♥♦☺☻♪♫☼►◄↑↓→←↔↕▲▼',
  },
];

/** Tools that draw with the selected character. */
const CHAR_TOOLS = new Set(['pencil', 'line', 'rectangle', 'circle', 'fill']);

export class CharacterPicker {
  private element: HTMLElement;
  private selectedChar = '█';
  private activeTool = 'pencil';
  /** The drawing tool to return to when a character is picked from the eraser etc. */
  private lastCharTool = 'pencil';
  /** A box is selected (Selection tool): picking a character changes it instead of switching tools */
  private boxSelected = false;

  /** selectTool: switches the active tool (used for Empty → eraser, and back again). */
  constructor(private container: HTMLElement, private selectTool?: (name: string) => void) {
    this.element = document.createElement('div');
    this.element.className = 'char-picker';
    container.appendChild(this.element);
    eventBus.on(Events.CHAR_CHANGED, (ch: unknown) => {
      const next = (ch as string) ?? ' ';
      if (next !== this.selectedChar) {
        this.selectedChar = next;
        this.render();
      }
    });
    this.render();

    eventBus.on(Events.SHAPE_SELECTED, (shape: unknown) => {
      this.boxSelected = !!shape;
    });
    eventBus.on(Events.TOOL_CHANGED, (name: unknown) => {
      const tool = name as string;
      const wasOrIsEraser = tool === 'eraser' || this.activeTool === 'eraser';
      this.activeTool = tool;
      if (CHAR_TOOLS.has(tool)) this.lastCharTool = tool;
      if (wasOrIsEraser) this.render();
    });
  }

  private render(): void {
    this.element.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'panel-header';
    header.textContent = 'Characters';
    this.element.appendChild(header);

    // Current char display
    const current = document.createElement('div');
    current.className = 'current-char';
    current.textContent = this.activeTool === 'eraser'
      ? 'Current: Empty'
      : this.selectedChar === ' '
        ? 'Current: Space'
        : `Current: ${this.selectedChar}`;
    this.element.appendChild(current);

    // "Empty" (eraser) vs "Space" (a real character that paints its background)
    const blankLabel = document.createElement('div');
    blankLabel.className = 'char-group-label';
    blankLabel.textContent = 'Empty & space';
    this.element.appendChild(blankLabel);

    const blankRow = document.createElement('div');
    blankRow.className = 'char-blank-row';

    const emptyBtn = document.createElement('button');
    emptyBtn.className = `char-blank-btn char-blank-empty ${this.activeTool === 'eraser' ? 'selected' : ''}`;
    emptyBtn.innerHTML = '<span class="char-blank-swatch"></span>Empty';
    emptyBtn.title = 'Empty: removes the cell so lower layers show through (Eraser tool, E)';
    emptyBtn.addEventListener('click', () => this.selectTool?.('eraser'));
    blankRow.appendChild(emptyBtn);

    const spaceBtn = document.createElement('button');
    spaceBtn.className = `char-blank-btn ${this.activeTool !== 'eraser' && this.selectedChar === ' ' ? 'selected' : ''}`;
    spaceBtn.innerHTML = '<span class="char-blank-swatch char-blank-space">␣</span>Space';
    spaceBtn.title = 'Space (U+0020): a blank character painted with the BG color. With BG transparent it hides the character below.';
    spaceBtn.addEventListener('click', () => this.pickChar(' '));
    blankRow.appendChild(spaceBtn);
    this.element.appendChild(blankRow);

    for (const group of CHAR_GROUPS) {
      const label = document.createElement('div');
      label.className = 'char-group-label';
      label.textContent = group.label;
      this.element.appendChild(label);

      const grid = document.createElement('div');
      grid.className = 'char-grid';
      for (const ch of group.chars) {
        const cell = document.createElement('div');
        cell.className = `char-cell ${ch === this.selectedChar ? 'selected' : ''}`;
        cell.textContent = ch;
        cell.title = `${ch} (U+${ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()})`;
        cell.addEventListener('click', () => this.pickChar(ch));
        grid.appendChild(cell);
      }
      this.element.appendChild(grid);
    }
  }

  /** Choose a character; if a non-drawing tool (e.g. the eraser) is active, go back to drawing. */
  private pickChar(ch: string): void {
    this.selectedChar = ch;
    eventBus.emit(Events.CHAR_CHANGED, ch);
    const editingBox = this.activeTool === 'selection' && this.boxSelected;
    if (!CHAR_TOOLS.has(this.activeTool) && !editingBox) this.selectTool?.(this.lastCharTool);
    this.render();
  }

  getSelectedChar(): string { return this.selectedChar; }
}
