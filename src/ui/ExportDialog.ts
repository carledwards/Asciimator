import { Document } from '../document/Document';
import { CompositeBuffer } from '../rendering/CompositeBuffer';
import { ExportRegion, exportVisibleText, exportAnsiText, contentBounds } from '../io/ExportPlainText';
import { exportTypeScript } from '../io/ExportTypeScript';
import { exportPython } from '../io/ExportPython';
import { exportJSON } from '../io/ExportJSON';
import { exportSVG } from '../io/ExportSVG';
import { exportPNG } from '../io/ExportPNG';
import { getPaletteColor } from '../core/DosColors';
import { glyphRects } from '../io/GlyphShapes';
import { showToast } from './Toast';

type Kind = 'text' | 'ansi' | 'image' | 'code' | 'file';
type AreaMode = 'drawing' | 'selection' | 'whole' | 'custom';
type DragMode = 'none' | 'new' | 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface Settings {
  kind: Kind;
  markdown: boolean;
  imageFormat: 'png' | 'svg';
  transparent: boolean;
  codeLang: 'typescript' | 'python';
  codeColors: boolean;
}

const SETTINGS_KEY = 'asciimator-export-settings';
const DEFAULTS: Settings = {
  kind: 'text', markdown: false, imageFormat: 'png', transparent: true, codeLang: 'typescript', codeColors: false,
};

const KINDS: Array<{ id: Kind; label: string; detail: string }> = [
  { id: 'text', label: 'Text', detail: 'Plain characters, for chat, email, a README or a code comment.' },
  { id: 'ansi', label: 'Colored text', detail: 'Text with color codes, for terminals and shell scripts.' },
  { id: 'image', label: 'Image', detail: 'A picture (PNG or SVG) that looks like the canvas.' },
  { id: 'code', label: 'Code', detail: 'A TypeScript or Python string you can use in a program.' },
  { id: 'file', label: 'Asciimator file', detail: 'The whole tab with layers and boxes, to open again later.' },
];

/** Area picture: pixels per cell before it's scaled to fit the dialog */
const PIC_W = 8;
const PIC_H = 12;
/** How close (in screen pixels) the pointer must be to grab an edge or corner */
const GRAB_PX = 10;

/**
 * File ▸ Export. You pick what you want (text, colored text, image, code or a
 * file), and the preview shows exactly what Copy or Download will give you.
 * The area starts around your drawing (or selection); drag anywhere on the
 * little picture to choose a different one.
 */
export class ExportDialog {
  private overlay: HTMLElement | null = null;
  private objectUrls: string[] = [];
  private onKey: ((e: KeyboardEvent) => void) | null = null;

  constructor(
    private doc: Document,
    private compositeBuffer: CompositeBuffer,
    private getName: () => string = () => 'drawing',
  ) {}

  show(selection?: ExportRegion): void {
    if (this.overlay) return;
    const settings = loadSettings();
    const whole: ExportRegion = { x1: 0, y1: 0, x2: this.doc.width - 1, y2: this.doc.height - 1 };
    const drawn = contentBounds(this.compositeBuffer);
    let areaMode: AreaMode = selection ? 'selection' : drawn ? 'drawing' : 'whole';
    let region: ExportRegion = selection ?? drawn ?? whole;

    // Current output, kept for Copy and Download
    let outText = '';
    let outBlob: Blob | null = null;
    let seq = 0;

    // === Layout ===
    this.overlay = el('div', 'export-dialog-overlay');
    const dialog = el('div', 'export-dialog export2');
    this.overlay.appendChild(dialog);
    const title = el('h3', 'export-dialog-title', 'Export');
    dialog.appendChild(title);

    const body = el('div', 'export2-body');
    const left = el('div', 'export2-left');
    const right = el('div', 'export2-right');
    body.append(left, right);
    dialog.appendChild(body);

    // What do you want?
    left.appendChild(el('div', 'export2-heading', 'What do you want?'));
    const kindList = el('div', 'export2-kinds');
    left.appendChild(kindList);

    // Options (depend on the kind)
    const optionsHeading = el('div', 'export2-heading', 'Options');
    const options = el('div', 'export2-options');
    left.append(optionsHeading, options);

    // Area
    const areaSection = el('div', 'export2-area');
    areaSection.appendChild(el('div', 'export2-heading', 'Area'));
    const areaButtons = el('div', 'box-seg export2-area-buttons');
    areaSection.appendChild(areaButtons);
    const pic = document.createElement('canvas');
    pic.className = 'export2-pic';
    areaSection.appendChild(pic);
    const areaInfo = el('div', 'export2-note');
    areaSection.appendChild(areaInfo);
    left.appendChild(areaSection);

    // Preview
    right.appendChild(el('div', 'export2-heading', 'Preview: exactly what you’ll get'));
    const previewText = document.createElement('textarea');
    previewText.className = 'export2-preview-text';
    previewText.readOnly = true;
    previewText.spellcheck = false;
    previewText.wrap = 'off';
    const previewImageWrap = el('div', 'export2-preview-image');
    const previewImage = document.createElement('img');
    previewImage.alt = 'Export preview';
    previewImageWrap.appendChild(previewImage);
    const previewNote = el('div', 'export2-note');
    const previewWarn = el('div', 'export2-warn');
    right.append(previewText, previewImageWrap, previewNote, previewWarn);

    // Buttons
    const buttons = el('div', 'export-dialog-buttons');
    const cancelBtn = el('button', 'export-dialog-btn', 'Close') as HTMLButtonElement;
    const downloadBtn = el('button', 'export-dialog-btn') as HTMLButtonElement;
    const copyBtn = el('button', 'export-dialog-btn export-dialog-btn-primary') as HTMLButtonElement;
    buttons.append(cancelBtn, downloadBtn, copyBtn);
    dialog.appendChild(buttons);

    document.body.appendChild(this.overlay);

    // === Rendering the controls ===

    const renderKinds = () => {
      kindList.innerHTML = '';
      for (const k of KINDS) {
        const row = el('label', `export2-kind ${settings.kind === k.id ? 'selected' : ''}`);
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'export-kind';
        radio.checked = settings.kind === k.id;
        radio.addEventListener('change', () => {
          settings.kind = k.id;
          refresh();
        });
        const text = el('div', 'export2-kind-text');
        text.append(el('div', 'export2-kind-label', k.label), el('div', 'export2-kind-detail', k.detail));
        row.append(radio, text);
        kindList.appendChild(row);
      }
    };

    const checkbox = (label: string, checked: boolean, onChange: (v: boolean) => void, title?: string) => {
      const row = el('label', 'box-check');
      if (title) row.title = title;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.addEventListener('change', () => onChange(input.checked));
      row.append(input, document.createTextNode(label));
      return row;
    };

    const segmented = <T extends string>(choices: Array<[T, string]>, value: T, onPick: (v: T) => void) => {
      const seg = el('div', 'box-seg');
      for (const [id, label] of choices) {
        const btn = el('button', `box-seg-btn ${id === value ? 'selected' : ''}`, label) as HTMLButtonElement;
        btn.addEventListener('click', () => onPick(id));
        seg.appendChild(btn);
      }
      return seg;
    };

    const renderOptions = () => {
      options.innerHTML = '';
      const k = settings.kind;
      if (k === 'text') {
        options.appendChild(checkbox('Wrap in a Markdown code block (```)', settings.markdown, (v) => { settings.markdown = v; refresh(); },
          'Keeps the spacing when pasted into GitHub, Slack, Discord and other Markdown places'));
      } else if (k === 'image') {
        options.appendChild(segmented<'png' | 'svg'>([['png', 'PNG'], ['svg', 'SVG']], settings.imageFormat, (v) => { settings.imageFormat = v; refresh(); }));
        options.appendChild(checkbox('Transparent background', settings.transparent, (v) => { settings.transparent = v; refresh(); },
          'Off: empty cells are filled with black'));
      } else if (k === 'code') {
        options.appendChild(segmented<'typescript' | 'python'>([['typescript', 'TypeScript'], ['python', 'Python']], settings.codeLang, (v) => { settings.codeLang = v; refresh(); }));
        options.appendChild(checkbox('Include colors', settings.codeColors, (v) => { settings.codeColors = v; refresh(); },
          'Adds arrays with each character’s colors'));
      }
      const hasOptions = options.childElementCount > 0;
      optionsHeading.style.display = hasOptions ? '' : 'none';
      options.style.display = hasOptions ? '' : 'none';
    };

    const renderAreaButtons = () => {
      areaButtons.innerHTML = '';
      const choices: Array<[AreaMode, string, ExportRegion | null]> = [
        ['drawing', 'Drawing', drawn],
        ['selection', 'Selection', selection ?? null],
        ['whole', 'Whole canvas', whole],
      ];
      for (const [mode, label, r] of choices) {
        if (!r) continue;
        const btn = el('button', `box-seg-btn ${areaMode === mode ? 'selected' : ''}`, label) as HTMLButtonElement;
        btn.addEventListener('click', () => {
          areaMode = mode;
          region = { ...r };
          refresh();
        });
        areaButtons.appendChild(btn);
      }
    };

    // === The area picture ===

    const drawPicture = () => {
      pic.width = this.doc.width * PIC_W;
      pic.height = this.doc.height * PIC_H;
      const ctx = pic.getContext('2d');
      if (!ctx) return;
      const cells = this.compositeBuffer.flatten();
      const transparent = this.compositeBuffer.getTransparencyMap();
      ctx.fillStyle = '#0a0e28';
      ctx.fillRect(0, 0, pic.width, pic.height);
      ctx.font = `bold ${Math.floor(PIC_H * 0.8)}px "Courier New", Consolas, monospace`;
      ctx.textBaseline = 'top';
      for (let y = 0; y < this.doc.height; y++) {
        for (let x = 0; x < this.doc.width; x++) {
          const cell = cells[y][x];
          const px = x * PIC_W;
          const py = y * PIC_H;
          if (!transparent[y][x]) {
            ctx.fillStyle = getPaletteColor(cell.attributes.background);
            ctx.fillRect(px, py, PIC_W, PIC_H);
          }
          const ch = cell.char || ' ';
          if (ch === ' ') continue;
          ctx.fillStyle = getPaletteColor(cell.attributes.foreground);
          const rects = glyphRects(ch, PIC_W, PIC_H);
          if (rects) {
            for (const r of rects) {
              ctx.globalAlpha = r.alpha;
              ctx.fillRect(px + r.x, py + r.y, r.w, r.h);
            }
            ctx.globalAlpha = 1;
          } else {
            ctx.fillText(ch, px, py + 1);
          }
        }
      }
      // Dim everything outside the area, then outline it with corner handles
      const rx = region.x1 * PIC_W;
      const ry = region.y1 * PIC_H;
      const rw = (region.x2 - region.x1 + 1) * PIC_W;
      const rh = (region.y2 - region.y1 + 1) * PIC_H;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillRect(0, 0, pic.width, ry);
      ctx.fillRect(0, ry + rh, pic.width, pic.height - ry - rh);
      ctx.fillRect(0, ry, rx, rh);
      ctx.fillRect(rx + rw, ry, pic.width - rx - rw, rh);
      ctx.strokeStyle = '#55ffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(rx + 1, ry + 1, rw - 2, rh - 2);
      ctx.fillStyle = '#55ffff';
      const hs = 8;
      for (const [hx, hy] of [[rx, ry], [rx + rw, ry], [rx, ry + rh], [rx + rw, ry + rh]]) {
        ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
      }
    };

    /** Pointer position in picture pixels, plus how many picture pixels one screen pixel is */
    const picPoint = (e: PointerEvent) => {
      const rect = pic.getBoundingClientRect();
      const scale = pic.width / Math.max(1, rect.width);
      return { x: (e.clientX - rect.left) * scale, y: (e.clientY - rect.top) * (pic.height / Math.max(1, rect.height)), scale };
    };
    const picCell = (e: PointerEvent) => {
      const p = picPoint(e);
      return {
        x: Math.max(0, Math.min(this.doc.width - 1, Math.floor(p.x / PIC_W))),
        y: Math.max(0, Math.min(this.doc.height - 1, Math.floor(p.y / PIC_H))),
      };
    };
    const dragModeAt = (e: PointerEvent): DragMode => {
      const { x, y, scale } = picPoint(e);
      const grab = GRAB_PX * scale;
      const l = region.x1 * PIC_W, r = (region.x2 + 1) * PIC_W;
      const t = region.y1 * PIC_H, b = (region.y2 + 1) * PIC_H;
      const nearL = Math.abs(x - l) <= grab, nearR = Math.abs(x - r) <= grab;
      const nearT = Math.abs(y - t) <= grab, nearB = Math.abs(y - b) <= grab;
      const inX = x > l - grab && x < r + grab, inY = y > t - grab && y < b + grab;
      if (nearT && nearL) return 'nw';
      if (nearT && nearR) return 'ne';
      if (nearB && nearL) return 'sw';
      if (nearB && nearR) return 'se';
      if (nearT && inX) return 'n';
      if (nearB && inX) return 's';
      if (nearL && inY) return 'w';
      if (nearR && inY) return 'e';
      if (x > l && x < r && y > t && y < b) return 'move';
      return 'new';
    };
    const cursorFor = (m: DragMode) => ({
      n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
      ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize',
      move: 'move', new: 'crosshair', none: 'default',
    } as Record<DragMode, string>)[m];

    let drag: { mode: DragMode; start: { x: number; y: number }; from: ExportRegion } | null = null;

    pic.addEventListener('pointerdown', (e) => {
      const mode = dragModeAt(e);
      const start = picCell(e);
      drag = { mode, start, from: { ...region } };
      if (mode === 'new') region = { x1: start.x, y1: start.y, x2: start.x, y2: start.y };
      areaMode = 'custom';
      pic.setPointerCapture(e.pointerId);
      e.preventDefault();
      refreshArea();
    });
    pic.addEventListener('pointermove', (e) => {
      if (!drag) {
        pic.style.cursor = cursorFor(dragModeAt(e));
        return;
      }
      const c = picCell(e);
      const f = drag.from;
      const dx = c.x - drag.start.x, dy = c.y - drag.start.y;
      let next = { ...f };
      if (drag.mode === 'new') {
        next = { x1: drag.start.x, y1: drag.start.y, x2: c.x, y2: c.y };
      } else if (drag.mode === 'move') {
        const mx = Math.max(-f.x1, Math.min(this.doc.width - 1 - f.x2, dx));
        const my = Math.max(-f.y1, Math.min(this.doc.height - 1 - f.y2, dy));
        next = { x1: f.x1 + mx, y1: f.y1 + my, x2: f.x2 + mx, y2: f.y2 + my };
      } else {
        if (drag.mode.includes('w')) next.x1 = f.x1 + dx;
        if (drag.mode.includes('e')) next.x2 = f.x2 + dx;
        if (drag.mode.includes('n')) next.y1 = f.y1 + dy;
        if (drag.mode.includes('s')) next.y2 = f.y2 + dy;
      }
      region = normalize(next, this.doc.width, this.doc.height);
      refreshArea();
    });
    const endDrag = (e: PointerEvent) => {
      if (!drag) return;
      drag = null;
      if (pic.hasPointerCapture(e.pointerId)) pic.releasePointerCapture(e.pointerId);
      void renderOutput();
    };
    pic.addEventListener('pointerup', endDrag);
    pic.addEventListener('pointercancel', endDrag);

    // === Output ===

    const ext = () => {
      switch (settings.kind) {
        case 'text': return settings.markdown ? 'md' : 'txt';
        case 'ansi': return 'ans';
        case 'image': return settings.imageFormat;
        case 'code': return settings.codeLang === 'python' ? 'py' : 'ts';
        case 'file': return 'json';
      }
    };

    const regionHasBackgrounds = () => {
      const t = this.compositeBuffer.getTransparencyMap();
      for (let y = region.y1; y <= region.y2; y++) {
        for (let x = region.x1; x <= region.x2; x++) if (!t[y]?.[x]) return true;
      }
      return false;
    };

    const showImage = async (blob: Blob, mySeq: number) => {
      const url = URL.createObjectURL(blob);
      this.objectUrls.push(url);
      if (mySeq !== seq) return;
      previewImage.src = url;
      previewText.style.display = 'none';
      previewImageWrap.style.display = '';
    };
    const showText = (text: string) => {
      previewText.value = text;
      previewText.style.display = '';
      previewImageWrap.style.display = 'none';
    };

    const renderOutput = async () => {
      const mySeq = ++seq;
      const k = settings.kind;
      outBlob = null;
      outText = '';
      previewWarn.textContent = '';
      const w = region.x2 - region.x1 + 1;
      const h = region.y2 - region.y1 + 1;

      if (k === 'text') {
        const text = exportVisibleText(this.compositeBuffer, region);
        outText = settings.markdown ? '```\n' + text + '\n```' : text;
        showText(outText);
        const lines = text ? text.split('\n') : [];
        const widest = Math.max(0, ...lines.map(l => [...l].length));
        previewNote.textContent = lines.length
          ? `${lines.length} line${lines.length === 1 ? '' : 's'}, up to ${widest} characters wide. Spaces at line ends are removed.`
          : 'Nothing in this area.';
        if (regionHasBackgrounds()) {
          previewWarn.textContent = 'Background colors can’t go in plain text, so colored spaces come out blank. Choose Colored text or Image to keep them.';
        }
      } else if (k === 'ansi') {
        outText = exportAnsiText(this.compositeBuffer, region);
        // Color codes are unreadable, so show how it will look in a terminal
        const blob = await exportPNG(this.compositeBuffer, region, true, '#000000');
        await showImage(blob, mySeq);
        previewNote.textContent = `How it looks in a terminal (black background). ${h} lines. Copy gives the text with color codes.`;
      } else if (k === 'image') {
        const fill = settings.transparent ? undefined : '#000000';
        if (settings.imageFormat === 'svg') {
          outText = exportSVG(this.compositeBuffer, region, true, fill);
          outBlob = new Blob([outText], { type: 'image/svg+xml' });
        } else {
          outBlob = await exportPNG(this.compositeBuffer, region, true, fill);
        }
        await showImage(outBlob, mySeq);
        previewNote.textContent = `${w * 10} × ${h * 16} pixels${settings.transparent ? ', transparent background' : ''}.`;
      } else if (k === 'code') {
        outText = settings.codeLang === 'python'
          ? exportPython(this.compositeBuffer, 'ascii_art', region, settings.codeColors)
          : exportTypeScript(this.compositeBuffer, 'asciiArt', region, settings.codeColors);
        showText(outText);
        previewNote.textContent = `${settings.codeLang === 'python' ? 'Python' : 'TypeScript'}, ${h} lines of art.`;
      } else {
        outText = exportJSON(this.doc);
        showText(outText);
        const layers = this.doc.layerManager.getLayers();
        const boxes = layers.reduce((n, l) => n + l.shapes.length, 0);
        previewNote.textContent = `Everything in this tab: ${layers.length} layer${layers.length === 1 ? '' : 's'}, ${boxes} box${boxes === 1 ? '' : 'es'}, ${this.doc.width} × ${this.doc.height} canvas. Open it again with File ▸ Open File.`;
      }

      // Buttons say exactly what they do
      const label = ext().toUpperCase();
      downloadBtn.textContent = `Download .${ext()}`;
      if (k === 'image' && settings.imageFormat === 'png') copyBtn.textContent = 'Copy image';
      else if (k === 'image') copyBtn.textContent = 'Copy SVG code';
      else if (k === 'file') copyBtn.textContent = 'Copy file contents';
      else if (k === 'code') copyBtn.textContent = 'Copy code';
      else copyBtn.textContent = 'Copy text';
      copyBtn.title = `Copy the ${label === 'ANS' ? 'text with color codes' : 'preview'} to the clipboard`;
      copyBtn.disabled = !outText && !outBlob;
    };

    const refreshArea = () => {
      renderAreaButtons();
      drawPicture();
      const w = region.x2 - region.x1 + 1;
      const h = region.y2 - region.y1 + 1;
      areaInfo.textContent = `${w} × ${h} characters. Drag on the picture to choose an area.`;
    };

    const refresh = () => {
      saveSettings(settings);
      renderKinds();
      renderOptions();
      areaSection.style.display = settings.kind === 'file' ? 'none' : '';
      refreshArea();
      void renderOutput();
    };

    // === Actions ===

    copyBtn.addEventListener('click', async () => {
      try {
        if (settings.kind === 'image' && settings.imageFormat === 'png' && outBlob) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': outBlob })]);
          showToast('Copied the image');
        } else {
          await navigator.clipboard.writeText(outText);
          showToast(settings.kind === 'ansi' ? 'Copied text with color codes' : 'Copied');
        }
      } catch {
        showToast('The browser blocked the clipboard. Use Download instead.');
      }
    });

    downloadBtn.addEventListener('click', () => {
      const name = this.getName().replace(/[\\/:*?"<>|]+/g, '-').trim() || 'drawing';
      const blob = outBlob ?? new Blob([outText], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name}.${ext()}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    cancelBtn.addEventListener('click', () => this.close());
    this.overlay.addEventListener('click', (e) => { if (e.target === this.overlay) this.close(); });
    this.onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      }
    };
    document.addEventListener('keydown', this.onKey, true);

    refresh();
    copyBtn.focus();
  }

  private close(): void {
    if (this.onKey) document.removeEventListener('keydown', this.onKey, true);
    this.onKey = null;
    for (const url of this.objectUrls) URL.revokeObjectURL(url);
    this.objectUrls = [];
    this.overlay?.remove();
    this.overlay = null;
  }
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function normalize(r: ExportRegion, width: number, height: number): ExportRegion {
  const clampX = (v: number) => Math.max(0, Math.min(width - 1, v));
  const clampY = (v: number) => Math.max(0, Math.min(height - 1, v));
  return {
    x1: clampX(Math.min(r.x1, r.x2)), x2: clampX(Math.max(r.x1, r.x2)),
    y1: clampY(Math.min(r.y1, r.y2)), y2: clampY(Math.max(r.y1, r.y2)),
  };
}

function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    if (raw && KINDS.some(k => k.id === raw.kind)) return { ...DEFAULTS, ...raw };
  } catch {
    // fall through to defaults
  }
  return { ...DEFAULTS };
}

function saveSettings(s: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}
