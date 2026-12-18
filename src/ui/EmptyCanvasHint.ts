import { eventBus, Events } from '../core/EventBus';
import { CompositeBuffer } from '../rendering/CompositeBuffer';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/** A short "how to start" note over a blank canvas; it goes away as soon as anything is drawn. */
export class EmptyCanvasHint {
  private element: HTMLElement;
  private scheduled = false;

  constructor(container: HTMLElement, private compositeBuffer: CompositeBuffer) {
    this.element = document.createElement('div');
    this.element.className = 'empty-canvas-hint';
    const paste = IS_MAC ? '⌘V' : 'Ctrl+V';
    this.element.innerHTML = `
      <div class="empty-canvas-hint-title">Start drawing</div>
      <div>Pick <b>Pencil</b>, <b>Line</b> or <b>Box</b> above, then drag on the canvas.</div>
      <div>Or paste text with <b>${paste}</b>. Your work is saved automatically.</div>
      <div><button class="empty-canvas-ai">✦ Or describe it and let AI draw it</button></div>`;
    this.element.querySelector('.empty-canvas-ai')!.addEventListener('click', () => eventBus.emit(Events.AI_DIALOG_OPEN, null));
    container.style.position = 'relative';
    container.appendChild(this.element);

    for (const ev of [Events.RENDER_REQUEST, Events.DOCUMENT_CHANGED, Events.SHAPES_CHANGED, Events.TAB_CHANGED, Events.LAYER_CHANGED]) {
      eventBus.on(ev, () => this.schedule());
    }
    this.update();
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;
      this.update();
    });
  }

  private update(): void {
    const layers = this.compositeBuffer.getLayerManager().getLayers();
    const empty = layers.every(l => l.shapes.length === 0 && l.cells.every(row => row.every(c => !c)));
    this.element.style.display = empty ? '' : 'none';
  }
}
