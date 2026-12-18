import { eventBus, Events } from '../core/EventBus';
import type { BoxShape, BorderStyle, BoxFill, ShapeKind, Position } from '../core/types';
import { shapeKind, KIND_NAMES, canHaveLabel, lineEnds, setLineEnds } from '../document/ShapeGeometry';

/**
 * Settings panel for the Line, Box and Circle tools, and for a shape picked
 * with the Select tool.
 * - Border/Style (lines and boxes): single lines, double lines, or the selected character.
 * - Fill (boxes and circles): none / blank / character. Merge lines (line styles).
 * - With a shape selected: its size and position as number fields, plus
 *   label, stacking, To characters and Delete.
 * With nothing selected, the settings apply to the next shape you draw.
 */
export class BoxStylePicker {
  private element: HTMLElement;
  private tool = '';
  private border: BorderStyle = 'single';
  private currentChar = '█';
  private defaults: Record<ShapeKind, { fill: BoxFill; merge: boolean }> = {
    box: { fill: 'none', merge: true },
    ellipse: { fill: 'none', merge: false },
    line: { fill: 'none', merge: true },
    text: { fill: 'none', merge: false },
  };
  private box: BoxShape | null = null;

  constructor(container: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'box-style-picker';
    this.element.style.display = 'none';
    container.appendChild(this.element);

    eventBus.on(Events.TOOL_CHANGED, (name: unknown) => {
      this.tool = name as string;
      this.render();
    });
    eventBus.on<BoxShape | null>(Events.SHAPE_SELECTED, (shape) => {
      this.box = shape;
      this.render();
    });
    eventBus.on<string>(Events.CHAR_CHANGED, (ch) => {
      this.currentChar = ch;
      this.render();
    });
    this.render();
  }

  private render(): void {
    // Keep a size field's text while someone is typing in it
    if (this.element.contains(document.activeElement) && (document.activeElement as HTMLElement).tagName === 'INPUT'
      && (document.activeElement as HTMLInputElement).type === 'number') {
      this.syncNumbers();
      return;
    }
    this.element.innerHTML = '';
    // Shown for the Line, Box and Circle tools, and for a shape picked with the Select tool
    const box = this.tool === 'selection' ? this.box : null;
    const toolKinds: Record<string, ShapeKind> = { line: 'line', rectangle: 'box', circle: 'ellipse' };
    const kind: ShapeKind | undefined = box ? shapeKind(box) : toolKinds[this.tool];
    this.element.style.display = kind ? '' : 'none';
    if (!kind) return;
    const defaults = this.defaults[kind];
    const border = box?.style ?? this.border;
    const char = box?.char ?? this.currentChar;
    const fill = box?.fill ?? defaults.fill;
    const merge = box?.merge ?? defaults.merge;
    const noun = KIND_NAMES[kind];

    const header = document.createElement('div');
    header.className = 'panel-header';
    header.textContent = box ? (box.name ?? `Selected ${noun.toLowerCase()}`) : noun;
    this.element.appendChild(header);

    // Size and position of the selected shape: type a number, or use the arrow keys in a field
    if (box) this.element.appendChild(this.sizeFields(box, kind));

    const shown = char === ' ' ? '␣' : char;

    if (kind === 'text' && box) {
      this.element.appendChild(this.hint('Drag to move, arrows nudge. Double-click (or Enter) to edit the text. Pick colors above to recolor it.'));
      this.element.appendChild(this.actionButtons([
        ['label', 'Edit text', 'Change the words'],
        ['front', 'To front', 'Draw above the other shapes on this layer'],
        ['back', 'To back', 'Draw below the other shapes on this layer'],
        ['flatten', 'To characters', 'Turn it into ordinary characters'],
        ['delete', 'Delete', ''],
      ]));
      return;
    }

    // Border: boxes and lines can use box-drawing lines; circles are always drawn with the character
    if (kind !== 'ellipse') {
      this.element.appendChild(this.label(kind === 'line' ? 'Style' : 'Border'));
      const borders: Array<{ id: BorderStyle; label: string; preview: string; title: string }> = [
        { id: 'single', label: 'Single', preview: kind === 'line' ? '───' : '┌─┐', title: 'Box-drawing lines that join where they cross (straight across or down only)' },
        { id: 'double', label: 'Double', preview: kind === 'line' ? '═══' : '╔═╗', title: 'Double box-drawing lines that join where they cross (straight across or down only)' },
        { id: 'char', label: 'Character', preview: shown.repeat(3), title: 'Draw with the selected character (pick one below); lines can go at any angle' },
      ];
      for (const b of borders) {
        const option = document.createElement('div');
        option.className = `box-style-option ${b.id === border ? 'selected' : ''}`;
        option.title = b.title;
        option.addEventListener('click', () => {
          this.border = b.id;
          eventBus.emit(Events.BOX_STYLE_CHANGED, b.id);
          this.render();
        });
        const label = document.createElement('span');
        label.className = 'box-style-label';
        label.textContent = b.label;
        const preview = document.createElement('span');
        preview.className = 'box-style-preview';
        preview.textContent = b.preview;
        option.appendChild(label);
        option.appendChild(preview);
        this.element.appendChild(option);
      }
    } else {
      this.element.appendChild(this.hint(`Drawn with ${shown}. Pick another character below to change it.`));
    }

    // Fill (boxes and circles)
    if (kind !== 'line') {
      this.element.appendChild(this.label('Fill'));
      const fills: Array<{ id: BoxFill; label: string; title: string }> = [
        { id: 'none', label: 'None', title: 'See-through: whatever is behind shows inside' },
        { id: 'blank', label: 'Blank', title: 'Covers whatever is behind, like a card' },
        { id: 'char', label: shown, title: 'Filled with the selected character' },
      ];
      const seg = document.createElement('div');
      seg.className = 'box-seg';
      for (const f of fills) {
        const btn = document.createElement('button');
        btn.className = `box-seg-btn ${f.id === fill ? 'selected' : ''}`;
        btn.textContent = f.label;
        btn.title = f.title;
        btn.addEventListener('click', () => this.update(kind, { fill: f.id }));
        seg.appendChild(btn);
      }
      this.element.appendChild(seg);
    }

    // Merge (only box-drawing lines can join other lines)
    if (kind !== 'ellipse') {
      const mergeRow = this.checkbox('box-merge', 'Merge lines', merge, (v) => this.update(kind, { merge: v }));
      mergeRow.title = 'Join with lines underneath (┼ ├ ┬) instead of covering them';
      if (border === 'char') {
        mergeRow.classList.add('disabled');
        (mergeRow.querySelector('input') as HTMLInputElement).disabled = true;
        mergeRow.title = 'Only Single and Double lines can join other lines';
      }
      this.element.appendChild(mergeRow);
    }

    if (!box) {
      const how: Record<ShapeKind, string> = {
        box: 'Drag on the canvas to draw a box. You can move, resize and label it afterwards.',
        ellipse: 'Drag on the canvas to draw a circle or oval. You can move, resize and label it afterwards.',
        line: 'Drag on the canvas to draw a line. You can move it and drag its ends afterwards.',
        text: '',
      };
      this.element.appendChild(this.hint(how[kind]));
      return;
    }

    this.element.appendChild(this.hint(kind === 'line'
      ? 'Drag to move, drag an end to reshape. Arrows nudge, Alt+arrows move the second end.'
      : 'Drag to move, corners resize. Arrows nudge, Alt+arrows resize. Double-click to label.'));
    const buttons: Array<[string, string, string]> = [];
    if (canHaveLabel(box)) buttons.push(['label', box.label ? 'Edit label' : 'Add label', 'Text centered inside; moves and resizes with it']);
    buttons.push(['front', 'To front', 'Draw above the other shapes on this layer']);
    buttons.push(['back', 'To back', 'Draw below the other shapes on this layer']);
    buttons.push(['flatten', 'To characters', 'Turn it into ordinary characters (like the pencil draws). It can no longer be moved or resized.']);
    buttons.push(['delete', 'Delete', '']);
    this.element.appendChild(this.actionButtons(buttons));
  }

  private actionButtons(buttons: Array<[string, string, string]>): HTMLElement {
    const actions = document.createElement('div');
    actions.className = 'box-actions';
    for (const [action, label, title] of buttons) {
      const btn = document.createElement('button');
      btn.className = `box-action ${action === 'delete' ? 'box-action-danger' : ''}`;
      btn.textContent = label;
      if (title) btn.title = title;
      btn.addEventListener('click', () => eventBus.emit(Events.SHAPE_ACTION, action));
      actions.appendChild(btn);
    }
    return actions;
  }

  /**
   * Number fields for the selected shape. Boxes and circles: W, H, X, Y.
   * Lines: where they start and end. Enter (or leaving the field) applies;
   * arrow keys step by 1, Shift by 10. Each change is one undo step.
   */
  private sizeFields(box: BoxShape, kind: ShapeKind): HTMLElement {
    const grid = document.createElement('div');
    grid.className = 'shape-size';
    const fields: Array<[string, string, number, number, (v: number) => Partial<BoxShape>]> = [];
    if (kind === 'line') {
      const [a, b] = lineEnds(box);
      const ends = (na: Position, nb: Position): Partial<BoxShape> => {
        const copy = { ...box };
        setLineEnds(copy, na, nb);
        return { x: copy.x, y: copy.y, w: copy.w, h: copy.h, flip: copy.flip };
      };
      fields.push(['X1', 'ax', a.x, -999, v => ends({ x: v, y: a.y }, b)]);
      fields.push(['Y1', 'ay', a.y, -999, v => ends({ x: a.x, y: v }, b)]);
      fields.push(['X2', 'bx', b.x, -999, v => ends(a, { x: v, y: b.y })]);
      fields.push(['Y2', 'by', b.y, -999, v => ends(a, { x: b.x, y: v })]);
    } else if (kind === 'text') {
      // Text is as big as its words: only its position can be typed
      fields.push(['X', 'x', box.x, -999, v => ({ x: v })]);
      fields.push(['Y', 'y', box.y, -999, v => ({ y: v })]);
    } else {
      fields.push(['W', 'w', box.w, 1, v => ({ w: v })]);
      fields.push(['H', 'h', box.h, 1, v => ({ h: v })]);
      fields.push(['X', 'x', box.x, -999, v => ({ x: v })]);
      fields.push(['Y', 'y', box.y, -999, v => ({ y: v })]);
    }
    for (const [label, key, value, min, toPatch] of fields) {
      const wrap = document.createElement('label');
      wrap.className = 'shape-size-field';
      const name = document.createElement('span');
      name.textContent = label;
      wrap.title = ({ X1: 'Start column', Y1: 'Start row', X2: 'End column', Y2: 'End row', W: 'Width', H: 'Height', X: 'Left column', Y: 'Top row' } as Record<string, string>)[label] ?? label;
      const input = document.createElement('input');
      input.type = 'number';
      input.min = String(min);
      input.max = '999';
      input.value = String(value);
      input.dataset.key = key;
      const apply = () => {
        const n = Math.round(Number(input.value));
        if (!Number.isFinite(n) || input.value.trim() === '') { input.value = String(this.currentValue(key)); return; }
        const v = Math.max(min, Math.min(999, n));
        if (v !== this.currentValue(key)) eventBus.emit(Events.SHAPE_UPDATE, toPatch(v));
        input.value = String(this.currentValue(key));
      };
      input.addEventListener('keydown', (e) => {
        e.stopPropagation(); // typing digits mustn't trigger tool shortcuts
        if (e.key === 'Enter') { apply(); input.select(); }
        else if (e.key === 'Escape') { input.value = String(this.currentValue(key)); input.blur(); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const step = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1);
          input.value = String(Math.max(min, this.currentValue(key) + step));
          apply();
        }
      });
      input.addEventListener('change', apply);
      wrap.appendChild(name);
      wrap.appendChild(input);
      grid.appendChild(wrap);
    }
    return grid;
  }

  /** The selected shape's value for a size field. */
  private currentValue(key: string): number {
    const box = this.box;
    if (!box) return 0;
    if (key === 'w' || key === 'h' || key === 'x' || key === 'y') return box[key];
    const [a, b] = lineEnds(box);
    return { ax: a.x, ay: a.y, bx: b.x, by: b.y }[key] ?? 0;
  }

  /** Update the size fields that aren't being typed in (after a drag, undo, or a change from another field). */
  private syncNumbers(): void {
    for (const input of this.element.querySelectorAll<HTMLInputElement>('.shape-size input')) {
      if (input !== document.activeElement && input.dataset.key) input.value = String(this.currentValue(input.dataset.key));
    }
  }

  /** Change the selected shape, or the settings for the next shape of this kind if none is selected. */
  private update(kind: ShapeKind, patch: Partial<BoxShape>): void {
    if (!this.box || this.tool !== 'selection') {
      if (patch.fill !== undefined) this.defaults[kind].fill = patch.fill;
      if (patch.merge !== undefined) this.defaults[kind].merge = patch.merge;
      this.render();
    }
    eventBus.emit(Events.SHAPE_UPDATE, patch);
  }

  private label(text: string): HTMLElement {
    const el = document.createElement('div');
    el.className = 'char-group-label';
    el.textContent = text;
    return el;
  }

  private hint(text: string): HTMLElement {
    const el = document.createElement('div');
    el.className = 'box-hint';
    el.textContent = text;
    return el;
  }

  private checkbox(id: string, label: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
    const row = document.createElement('label');
    row.className = 'box-check';
    row.htmlFor = id;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = id;
    input.checked = checked;
    input.addEventListener('change', () => {
      onChange(input.checked);
      input.blur(); // keep keyboard shortcuts working on the canvas
    });
    row.appendChild(input);
    row.appendChild(document.createTextNode(label));
    return row;
  }
}
