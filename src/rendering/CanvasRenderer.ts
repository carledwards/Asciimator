import { glyphRects } from '../io/GlyphShapes';
import { isBoxChar } from '../tools/BoxDrawing';
import { Cell, Position, CellAttributes } from '../core/types';
import { DOS_PALETTE, getPaletteColor, isTransparent } from '../core/DosColors';
import { eventBus, Events } from '../core/EventBus';
import { CompositeBuffer } from './CompositeBuffer';

interface ToolDragInfo {
  position: Position;
  lines: string[];
}

type BackdropMode = 'solid' | 'checker';

// Box-drawing characters rendered as canvas line segments for pixel-perfect connections.
// Each entry is an array of [x1, y1, x2, y2] in normalized [0,1] cell coordinates.
type LineSeg = [number, number, number, number];

const G = 0.15; // gap offset for double-line pairs
const CM = 0.5 - G; // center-minus
const CP = 0.5 + G; // center-plus

const BOX_CHAR_SEGMENTS: Record<string, LineSeg[]> = {
  // Single-line
  '─': [[0, .5, 1, .5]],
  '│': [[.5, 0, .5, 1]],
  '┌': [[.5, .5, 1, .5], [.5, .5, .5, 1]],
  '┐': [[0, .5, .5, .5], [.5, .5, .5, 1]],
  '└': [[.5, 0, .5, .5], [.5, .5, 1, .5]],
  '┘': [[.5, 0, .5, .5], [0, .5, .5, .5]],
  '├': [[.5, 0, .5, 1], [.5, .5, 1, .5]],
  '┤': [[.5, 0, .5, 1], [0, .5, .5, .5]],
  '┬': [[0, .5, 1, .5], [.5, .5, .5, 1]],
  '┴': [[0, .5, 1, .5], [.5, 0, .5, .5]],
  '┼': [[0, .5, 1, .5], [.5, 0, .5, 1]],

  // Double-line
  '═': [[0, CM, 1, CM], [0, CP, 1, CP]],
  '║': [[CM, 0, CM, 1], [CP, 0, CP, 1]],
  '╔': [[CM, CM, 1, CM], [CM, CM, CM, 1], [CP, CP, 1, CP], [CP, CP, CP, 1]],
  '╗': [[0, CM, CP, CM], [CP, CM, CP, 1], [0, CP, CM, CP], [CM, CP, CM, 1]],
  '╚': [[CM, 0, CM, CP], [CM, CP, 1, CP], [CP, 0, CP, CM], [CP, CM, 1, CM]],
  '╝': [[CP, 0, CP, CP], [0, CP, CP, CP], [CM, 0, CM, CM], [0, CM, CM, CM]],
  '╠': [[CM, 0, CM, 1], [CP, 0, CP, CM], [CP, CP, CP, 1], [CM, CM, 1, CM], [CM, CP, 1, CP]],
  '╣': [[CP, 0, CP, 1], [CM, 0, CM, CM], [CM, CP, CM, 1], [0, CM, CP, CM], [0, CP, CP, CP]],
  '╦': [[0, CM, 1, CM], [0, CP, CM, CP], [CP, CP, 1, CP], [CM, CM, CM, 1], [CP, CM, CP, 1]],
  '╩': [[0, CP, 1, CP], [0, CM, CM, CM], [CP, CM, 1, CM], [CM, 0, CM, CP], [CP, 0, CP, CP]],
  '╬': [
    [CM, 0, CM, CM], [CM, CP, CM, 1], [CP, 0, CP, CM], [CP, CP, CP, 1],
    [0, CM, CM, CM], [CP, CM, 1, CM], [0, CP, CM, CP], [CP, CP, 1, CP],
  ],

  // Mixed: a single line meeting a double one. Same positions as above so they line up.
  '╟': [[CM, 0, CM, 1], [CP, 0, CP, 1], [CP, .5, 1, .5]],
  '╢': [[CM, 0, CM, 1], [CP, 0, CP, 1], [0, .5, CM, .5]],
  '╞': [[.5, 0, .5, 1], [.5, CM, 1, CM], [.5, CP, 1, CP]],
  '╡': [[.5, 0, .5, 1], [0, CM, .5, CM], [0, CP, .5, CP]],
  '╤': [[0, CM, 1, CM], [0, CP, 1, CP], [.5, CP, .5, 1]],
  '╥': [[0, .5, 1, .5], [CM, .5, CM, 1], [CP, .5, CP, 1]],
  '╧': [[0, CM, 1, CM], [0, CP, 1, CP], [.5, 0, .5, CM]],
  '╨': [[0, .5, 1, .5], [CM, 0, CM, .5], [CP, 0, CP, .5]],
  '╪': [[0, CM, 1, CM], [0, CP, 1, CP], [.5, 0, .5, 1]],
  '╫': [[CM, 0, CM, 1], [CP, 0, CP, 1], [0, .5, 1, .5]],
  '╒': [[.5, CM, 1, CM], [.5, CP, 1, CP], [.5, CM, .5, 1]],
  '╓': [[CM, .5, 1, .5], [CM, .5, CM, 1], [CP, .5, CP, 1]],
  '╕': [[0, CM, .5, CM], [0, CP, .5, CP], [.5, CM, .5, 1]],
  '╖': [[0, .5, CP, .5], [CM, .5, CM, 1], [CP, .5, CP, 1]],
  '╘': [[.5, CM, 1, CM], [.5, CP, 1, CP], [.5, 0, .5, CP]],
  '╙': [[CM, .5, 1, .5], [CM, 0, CM, .5], [CP, 0, CP, .5]],
  '╛': [[0, CM, .5, CM], [0, CP, .5, CP], [.5, 0, .5, CP]],
  '╜': [[0, .5, CP, .5], [CM, 0, CM, .5], [CP, 0, CP, .5]],
};

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private charWidth: number = 0;
  private charHeight: number = 0;
  private animationFrameId: number | null = null;
  private isDirty = true;
  private zoom = 1;
  /** While true, the canvas re-fits whenever the window or document size changes. */
  private fitMode = true;
  private viewport: HTMLElement | null = null;
  private static readonly MIN_ZOOM = 0.3;
  private static readonly MAX_ZOOM = 6;
  private static readonly ZOOM_STEP = 1.25;

  // Cursor overlay
  private cursorPosition: Position | null = null;
  private cursorAttributes: CellAttributes | null = null;
  private cursorChar: string = '';

  // Selection overlay
  private selectionStart: Position | null = null;
  private selectionEnd: Position | null = null;

  // Tool preview overlay
  private previewCells: Map<string, Cell> = new Map();
  private toolDragInfo: ToolDragInfo | null = null;

  // Selected box (Box tool): outline + corner handles
  private boxHandles: { x: number; y: number; w: number; h: number } | null = null;
  /** For a selected line: handles at its two ends instead of the corners */
  private lineEnds: Array<{ x: number; y: number }> | null = null;
  /** Faint outline of the box under the mouse (Selection tool) */
  private boxHover: { x: number; y: number; w: number; h: number } | null = null;

  // Move guide lines
  private moveGuides = false;
  private backdropMode: BackdropMode;
  private readonly backdropSolid = '#1b2238';
  private readonly emptyDot = '#3a4670';
  private readonly spaceMarker = '#56638f';
  private readonly checkerA = '#cccccc';
  private readonly checkerB = '#999999';

  constructor(
    private container: HTMLElement,
    private compositeBuffer: CompositeBuffer,
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'ascii-canvas';
    this.canvas.style.cursor = 'none';
    container.appendChild(this.canvas);

    this.ctx = this.canvas.getContext('2d')!;
    const storedBackdrop = localStorage.getItem('asciimator-canvas-backdrop');
    this.backdropMode = storedBackdrop === 'checker' ? 'checker' : 'solid';
    this.calculateDimensions();

    eventBus.on(Events.RENDER_REQUEST, () => this.markDirty());
    eventBus.on(Events.ZOOM_CHANGED, (z: unknown) => {
      this.fitMode = false;
      this.setZoom(z as number);
    });
    eventBus.on(Events.ZOOM_STEP, (step: unknown) => {
      this.fitMode = false;
      this.setZoom(this.zoom * Math.pow(CanvasRenderer.ZOOM_STEP, step as number));
    });
    eventBus.on(Events.ZOOM_FIT, () => {
      this.fitMode = true;
      this.fitToViewport();
    });
    eventBus.on<ToolDragInfo | null>(Events.TOOL_DRAG_INFO, (info) => {
      this.toolDragInfo = info;
      this.markDirty();
    });
    eventBus.on<{ mode: BackdropMode }>(Events.CANVAS_BACKDROP_CHANGED, (payload) => {
      this.backdropMode = payload.mode === 'checker' ? 'checker' : 'solid';
      this.markDirty();
    });
  }

  /**
   * Hook up the scrolling element that holds the canvas: enables
   * ⌘/Ctrl-scroll and trackpad-pinch zoom, and re-fitting on resize.
   */
  attachViewport(viewport: HTMLElement): void {
    this.viewport = viewport;
    viewport.addEventListener('wheel', (e) => {
      // Trackpad pinch arrives as a wheel event with ctrlKey set.
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      this.fitMode = false;
      // Mouse wheels send ~100 per notch, trackpad pinches a few units per event:
      // cap each event so one notch is about one zoom step.
      const delta = Math.max(-22, Math.min(22, e.deltaY));
      const factor = Math.exp(-delta * 0.01);
      this.setZoom(this.zoom * factor, e.clientX, e.clientY);
    }, { passive: false });
    const viewportObserver = new ResizeObserver(() => {
      if (this.fitMode) this.fitToViewport();
    });
    viewportObserver.observe(viewport);
  }

  /** Set zoom, keeping the canvas point under (clientX, clientY) in place when given. */
  private setZoom(zoom: number, clientX?: number, clientY?: number): void {
    const next = Math.max(CanvasRenderer.MIN_ZOOM, Math.min(CanvasRenderer.MAX_ZOOM, zoom));
    const before = this.canvas.getBoundingClientRect();
    const fx = clientX !== undefined && before.width ? (clientX - before.left) / before.width : 0.5;
    const fy = clientY !== undefined && before.height ? (clientY - before.top) / before.height : 0.5;

    this.zoom = next;
    this.calculateDimensions();
    this.markDirty();

    if (this.viewport && clientX !== undefined && clientY !== undefined) {
      const after = this.canvas.getBoundingClientRect();
      this.viewport.scrollLeft += after.left + fx * after.width - clientX;
      this.viewport.scrollTop += after.top + fy * after.height - clientY;
    }
  }

  private fitToViewport(): void {
    if (!this.viewport) return;
    const style = getComputedStyle(this.viewport);
    const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 2; // + canvas border
    const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + 2;
    const availW = this.viewport.clientWidth - padX;
    const availH = this.viewport.clientHeight - padY;
    if (availW <= 0 || availH <= 0) return;
    const cols = this.compositeBuffer.getWidth();
    const rows = this.compositeBuffer.getHeight();
    // charWidth = floor(10 * zoom), charHeight = floor(1.6 * charWidth)
    const zoom = Math.min(availW / (10 * cols), availH / (16 * rows));
    this.setZoom(zoom);
  }

  getZoom(): number { return this.zoom; }

  private calculateDimensions(): void {
    const CHAR_ASPECT_RATIO = 1.6;
    const baseCharWidth = 10 * this.zoom;
    this.charWidth = Math.max(3, Math.floor(baseCharWidth));
    this.charHeight = Math.floor(this.charWidth * CHAR_ASPECT_RATIO);
    this.canvas.width = this.charWidth * this.compositeBuffer.getWidth();
    this.canvas.height = this.charHeight * this.compositeBuffer.getHeight();
    this.canvas.style.width = `${this.canvas.width}px`;
    this.canvas.style.height = `${this.canvas.height}px`;
    eventBus.emit(Events.ZOOM_APPLIED, this.zoom);
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  refreshDimensions(): void {
    if (this.fitMode && this.viewport) {
      this.fitToViewport();
      return;
    }
    this.calculateDimensions();
    this.markDirty();
  }

  getCharDimensions(): { width: number; height: number } {
    return { width: this.charWidth, height: this.charHeight };
  }

  screenToGrid(clientX: number, clientY: number): Position {
    const rect = this.canvas.getBoundingClientRect();
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    const x = Math.floor(relX / this.charWidth);
    const y = Math.floor(relY / this.charHeight);
    return {
      x: Math.max(0, Math.min(x, this.compositeBuffer.getWidth() - 1)),
      y: Math.max(0, Math.min(y, this.compositeBuffer.getHeight() - 1)),
    };
  }

  setCursor(position: Position | null, char: string, attributes: CellAttributes | null): void {
    this.cursorPosition = position;
    this.cursorChar = char;
    this.cursorAttributes = attributes;
    this.markDirty();
  }

  setSelection(start: Position | null, end: Position | null): void {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.markDirty();
  }

  setPreviewCells(cells: Map<string, Cell>): void {
    this.previewCells = cells;
    this.markDirty();
  }

  clearPreview(): void {
    this.previewCells.clear();
    this.markDirty();
  }

  /** Show (or clear with null) the selected box's outline and resize handles. */
  setBoxHandles(rect: { x: number; y: number; w: number; h: number } | null, ends?: Array<{ x: number; y: number }>): void {
    this.boxHandles = rect ? { x: rect.x, y: rect.y, w: rect.w, h: rect.h } : null;
    this.lineEnds = rect && ends ? ends : null;
    this.markDirty();
  }

  setBoxHover(rect: { x: number; y: number; w: number; h: number } | null): void {
    const same = rect && this.boxHover && rect.x === this.boxHover.x && rect.y === this.boxHover.y
      && rect.w === this.boxHover.w && rect.h === this.boxHover.h;
    if (same || (!rect && !this.boxHover)) return;
    this.boxHover = rect ? { x: rect.x, y: rect.y, w: rect.w, h: rect.h } : null;
    this.markDirty();
  }

  setMoveGuides(show: boolean): void {
    this.moveGuides = show;
    this.markDirty();
  }

  markDirty(): void {
    this.isDirty = true;
  }

  startRenderLoop(): void {
    const animate = () => {
      this.animationFrameId = requestAnimationFrame(animate);
      if (this.isDirty) {
        this.renderFrame();
        this.isDirty = false;
      }
    };
    this.animationFrameId = requestAnimationFrame(animate);
  }

  stopRenderLoop(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  private renderFrame(): void {
    const buffer = this.compositeBuffer.flatten();
    const transparencyMap = this.compositeBuffer.getTransparencyMap();
    const occupancyMap = this.compositeBuffer.getOccupancyMap();
    const w = this.compositeBuffer.getWidth();
    const h = this.compositeBuffer.getHeight();

    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    const fontSize = Math.floor(this.charHeight * 0.75);
    this.ctx.font = `bold ${fontSize}px "Courier New", "Consolas", monospace`;
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const key = `${x},${y}`;
        const previewCell = this.previewCells.get(key);
        const cell = previewCell ?? buffer[y][x];
        const bgTransparent = previewCell
          ? isTransparent(previewCell.attributes.background)
          : transparencyMap[y][x];
        const occupied = !!previewCell || occupancyMap[y][x];
        this.drawCell(x, y, cell, bgTransparent, occupied);
      }
    }

    // Draw selection
    if (this.selectionStart && this.selectionEnd) {
      this.drawSelection();
      if (this.moveGuides) {
        this.drawMoveGuides();
      }
    }

    if (this.boxHover && !this.sameRect(this.boxHover, this.boxHandles)) {
      const { x, y, w, h } = this.boxHover;
      this.ctx.strokeStyle = 'rgba(85, 255, 255, 0.45)';
      this.ctx.lineWidth = 1;
      this.ctx.strokeRect(x * this.charWidth + 0.5, y * this.charHeight + 0.5, w * this.charWidth - 1, h * this.charHeight - 1);
    }

    if (this.boxHandles) {
      this.drawBoxHandles();
    }

    if (this.toolDragInfo) {
      this.drawToolDragInfo();
    }

    // Draw cursor overlay
    if (this.cursorPosition && this.cursorAttributes) {
      this.drawCursor();
    }
  }

  private drawTransparentBackdrop(px: number, py: number, showDot: boolean): void {
    if (this.backdropMode === 'solid') {
      this.ctx.fillStyle = this.backdropSolid;
      this.ctx.fillRect(px, py, this.charWidth, this.charHeight);
      if (showDot) {
        // A faint dot marks truly empty cells, so they can't be mistaken for a black space.
        const r = Math.max(0.75, this.charWidth / 12);
        this.ctx.fillStyle = this.emptyDot;
        this.ctx.beginPath();
        this.ctx.arc(px + this.charWidth / 2, py + this.charHeight / 2, r, 0, Math.PI * 2);
        this.ctx.fill();
      }
      return;
    }

    const halfW = this.charWidth / 2;
    const halfH = this.charHeight / 2;
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        this.ctx.fillStyle = (row + col) % 2 === 0 ? this.checkerA : this.checkerB;
        this.ctx.fillRect(px + col * halfW, py + row * halfH, halfW, halfH);
      }
    }
  }

  /** A dim ␣ shape: marks a space with a transparent background, which is otherwise invisible. */
  private drawSpaceMarker(px: number, py: number): void {
    const w = this.charWidth;
    const h = this.charHeight;
    const left = px + w * 0.22;
    const right = px + w * 0.78;
    const base = py + h * 0.68;
    const tick = h * 0.12;
    this.ctx.strokeStyle = this.backdropMode === 'solid' ? this.spaceMarker : '#666666';
    this.ctx.lineWidth = Math.max(1, w / 10);
    this.ctx.beginPath();
    this.ctx.moveTo(left, base - tick);
    this.ctx.lineTo(left, base);
    this.ctx.lineTo(right, base);
    this.ctx.lineTo(right, base - tick);
    this.ctx.stroke();
  }

  private drawCell(x: number, y: number, cell: Cell, bgTransparent: boolean, occupied: boolean): void {
    const px = x * this.charWidth;
    const py = y * this.charHeight;

    // Background
    if (bgTransparent) {
      const blank = !cell.char || cell.char === ' ';
      // Dot = truly empty. A space with no background gets a dim ␣ instead.
      this.drawTransparentBackdrop(px, py, blank && !occupied);
      if (blank && occupied) this.drawSpaceMarker(px, py);
    } else {
      this.ctx.fillStyle = getPaletteColor(cell.attributes.background);
      this.ctx.fillRect(px, py, this.charWidth, this.charHeight);
    }

    // Character
    if (cell.char && cell.char !== ' ' && cell.char.charCodeAt(0) > 31) {
      const segments = BOX_CHAR_SEGMENTS[cell.char];
      const rects = segments ? null : glyphRects(cell.char, this.charWidth, this.charHeight);
      if (segments) {
        this.drawBoxSegments(px, py, segments, cell.attributes);
      } else if (rects && isBoxChar(cell.char)) {
        // Other box characters (mixed junctions such as ╟ ╤ ╪) as solid strokes, like image export
        this.ctx.fillStyle = isTransparent(cell.attributes.foreground) ? '#888888' : getPaletteColor(cell.attributes.foreground);
        for (const r of rects) this.ctx.fillRect(px + r.x, py + r.y, r.w, r.h);
      } else {
        this.ctx.fillStyle = isTransparent(cell.attributes.foreground)
          ? '#888888'
          : getPaletteColor(cell.attributes.foreground);
        this.ctx.fillText(cell.char, px + this.charWidth / 2, py + this.charHeight / 2);
      }
    }
  }

  private drawBoxSegments(px: number, py: number, segments: LineSeg[], attrs: CellAttributes): void {
    this.ctx.strokeStyle = isTransparent(attrs.foreground)
      ? '#888888'
      : getPaletteColor(attrs.foreground);
    this.ctx.lineWidth = Math.max(1.5, this.charWidth * 0.15);
    this.ctx.lineCap = 'butt';
    for (const [x1, y1, x2, y2] of segments) {
      this.ctx.beginPath();
      this.ctx.moveTo(px + x1 * this.charWidth, py + y1 * this.charHeight);
      this.ctx.lineTo(px + x2 * this.charWidth, py + y2 * this.charHeight);
      this.ctx.stroke();
    }
  }

  private drawCursor(): void {
    if (!this.cursorPosition || !this.cursorAttributes) return;
    const px = this.cursorPosition.x * this.charWidth;
    const py = this.cursorPosition.y * this.charHeight;

    // Draw inverted background
    this.ctx.fillStyle = getPaletteColor(this.cursorAttributes.background);
    this.ctx.fillRect(px, py, this.charWidth, this.charHeight);

    // Draw inverted character
    if (this.cursorChar && this.cursorChar !== ' ') {
      this.ctx.fillStyle = getPaletteColor(this.cursorAttributes.foreground);
      this.ctx.fillText(this.cursorChar, px + this.charWidth / 2, py + this.charHeight / 2);
    }
  }

  private drawSelection(): void {
    if (!this.selectionStart || !this.selectionEnd) return;
    const x1 = Math.min(this.selectionStart.x, this.selectionEnd.x);
    const y1 = Math.min(this.selectionStart.y, this.selectionEnd.y);
    const x2 = Math.max(this.selectionStart.x, this.selectionEnd.x);
    const y2 = Math.max(this.selectionStart.y, this.selectionEnd.y);

    const px = x1 * this.charWidth;
    const py = y1 * this.charHeight;
    const pw = (x2 - x1 + 1) * this.charWidth;
    const ph = (y2 - y1 + 1) * this.charHeight;

    this.ctx.strokeStyle = '#ffffff';
    this.ctx.lineWidth = 2;
    this.ctx.setLineDash([4, 4]);
    this.ctx.strokeRect(px, py, pw, ph);
    this.ctx.setLineDash([]);

    this.ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    this.ctx.fillRect(px, py, pw, ph);
  }

  private sameRect(a: { x: number; y: number; w: number; h: number } | null, b: { x: number; y: number; w: number; h: number } | null): boolean {
    return !!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  }

  private drawBoxHandles(): void {
    if (!this.boxHandles) return;
    const { x, y, w, h } = this.boxHandles;
    const px = x * this.charWidth;
    const py = y * this.charHeight;
    const pw = w * this.charWidth;
    const ph = h * this.charHeight;

    this.ctx.strokeStyle = '#55ffff';
    this.ctx.lineWidth = 1;
    this.ctx.setLineDash([3, 3]);
    this.ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
    this.ctx.setLineDash([]);

    // Handles: the four corners, or a line's two ends (centered on their cells)
    const size = Math.max(6, Math.min(this.charWidth, 10));
    const corners = this.lineEnds
      ? this.lineEnds.map(e => [(e.x + 0.5) * this.charWidth, (e.y + 0.5) * this.charHeight])
      : [[px, py], [px + pw, py], [px, py + ph], [px + pw, py + ph]];
    for (const [cx, cy] of corners) {
      this.ctx.fillStyle = '#55ffff';
      this.ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
      this.ctx.strokeStyle = '#000000';
      this.ctx.strokeRect(cx - size / 2 + 0.5, cy - size / 2 + 0.5, size - 1, size - 1);
    }
  }

  private drawMoveGuides(): void {
    if (!this.selectionStart || !this.selectionEnd) return;

    const x1 = Math.min(this.selectionStart.x, this.selectionEnd.x);
    const y1 = Math.min(this.selectionStart.y, this.selectionEnd.y);
    const x2 = Math.max(this.selectionStart.x, this.selectionEnd.x);
    const y2 = Math.max(this.selectionStart.y, this.selectionEnd.y);

    const px = x1 * this.charWidth;
    const py = y1 * this.charHeight;
    const pw = (x2 - x1 + 1) * this.charWidth;
    const ph = (y2 - y1 + 1) * this.charHeight;
    const midPx = px + pw / 2;
    const midPy = py + ph / 2;

    const docWidth = this.compositeBuffer.getWidth();
    const docHeight = this.compositeBuffer.getHeight();
    const canvasW = this.canvas.width;
    const canvasH = this.canvas.height;

    const guideColor = 'rgba(0, 220, 255, 0.85)';
    this.ctx.strokeStyle = guideColor;
    this.ctx.lineWidth = 1.5;
    this.ctx.setLineDash([4, 4]);

    // Top: vertical from canvas top to selection top
    if (y1 > 0) {
      this.ctx.beginPath();
      this.ctx.moveTo(midPx, 0);
      this.ctx.lineTo(midPx, py);
      this.ctx.stroke();
    }

    // Bottom: vertical from selection bottom to canvas bottom
    if (y2 < docHeight - 1) {
      this.ctx.beginPath();
      this.ctx.moveTo(midPx, py + ph);
      this.ctx.lineTo(midPx, canvasH);
      this.ctx.stroke();
    }

    // Left: horizontal from canvas left to selection left
    if (x1 > 0) {
      this.ctx.beginPath();
      this.ctx.moveTo(0, midPy);
      this.ctx.lineTo(px, midPy);
      this.ctx.stroke();
    }

    // Right: horizontal from selection right to canvas right
    if (x2 < docWidth - 1) {
      this.ctx.beginPath();
      this.ctx.moveTo(px + pw, midPy);
      this.ctx.lineTo(canvasW, midPy);
      this.ctx.stroke();
    }

    this.ctx.setLineDash([]);

    // Draw labels
    const topDist = y1;
    const bottomDist = docHeight - y2 - 1;
    const leftDist = x1;
    const rightDist = docWidth - x2 - 1;

    const labelFontSize = Math.max(11, Math.floor(this.charHeight * 0.45) + 2);
    this.ctx.font = `bold ${labelFontSize}px "Courier New", "Consolas", monospace`;
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';

    if (y1 > 0) {
      this.drawGuideLabel(String(topDist), midPx, py / 2);
    }
    if (y2 < docHeight - 1) {
      this.drawGuideLabel(String(bottomDist), midPx, py + ph + (canvasH - py - ph) / 2);
    }
    if (x1 > 0) {
      this.drawGuideLabel(String(leftDist), px / 2, midPy);
    }
    if (x2 < docWidth - 1) {
      this.drawGuideLabel(String(rightDist), px + pw + (canvasW - px - pw) / 2, midPy);
    }
  }

  private drawGuideLabel(text: string, cx: number, cy: number): void {
    const metrics = this.ctx.measureText(text);
    const padX = 4;
    const padY = 2;
    const tw = metrics.width + padX * 2;
    const th = this.ctx.measureText('0').actualBoundingBoxAscent * 2 + padY * 2;

    this.ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    const radius = 3;
    const rx = cx - tw / 2;
    const ry = cy - th / 2;
    this.ctx.beginPath();
    this.ctx.roundRect(rx, ry, tw, th, radius);
    this.ctx.fill();

    this.ctx.fillStyle = 'rgba(0, 200, 255, 0.9)';
    this.ctx.fillText(text, cx, cy);
  }

  private drawToolDragInfo(): void {
    if (!this.toolDragInfo || this.toolDragInfo.lines.length === 0) return;
    const padX = 6;
    const padY = 4;
    const lineGap = 2;
    const fontSize = Math.max(12, Math.floor(this.charHeight * 0.5) + 2);
    const x = this.toolDragInfo.position.x * this.charWidth + 10;
    const y = this.toolDragInfo.position.y * this.charHeight + 10;

    this.ctx.font = `bold ${fontSize}px "Courier New", "Consolas", monospace`;
    this.ctx.textAlign = 'left';
    this.ctx.textBaseline = 'top';

    const lineHeights = this.toolDragInfo.lines.map(() => fontSize);
    const textW = Math.max(...this.toolDragInfo.lines.map(t => this.ctx.measureText(t).width));
    const textH = lineHeights.reduce((a, b) => a + b, 0) + lineGap * (lineHeights.length - 1);
    const boxW = Math.ceil(textW + padX * 2);
    const boxH = Math.ceil(textH + padY * 2);

    const clampedX = Math.max(2, Math.min(x, this.canvas.width - boxW - 2));
    const clampedY = Math.max(2, Math.min(y, this.canvas.height - boxH - 2));

    this.ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    this.ctx.beginPath();
    this.ctx.roundRect(clampedX, clampedY, boxW, boxH, 4);
    this.ctx.fill();

    this.ctx.fillStyle = 'rgba(0, 200, 255, 0.95)';
    let ty = clampedY + padY;
    for (const line of this.toolDragInfo.lines) {
      this.ctx.fillText(line, clampedX + padX, ty);
      ty += fontSize + lineGap;
    }
  }

}
