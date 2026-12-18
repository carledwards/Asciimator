import { ToolManager } from '../tools/ToolManager';
import { eventBus, Events } from '../core/EventBus';

const TOOL_TITLES: Record<string, string> = {
  pencil: 'Pencil',
  line: 'Line: drag to draw a line you can move and reshape later (see Border)',
  rectangle: 'Box: drag to draw a box you can move, resize and label later',
  circle: 'Circle: drag to draw a circle or oval you can move and resize later (see Fill)',
  dropper: 'Pick: copy the character and colors under the mouse',
  fill: 'Fill',
  text: 'Text',
  eraser: 'Eraser (makes cells empty)',
  selection: 'Select: click a box to move, resize or label it; drag to select characters',
};

/** Short name shown next to each icon (hidden on narrow windows) and the icon's CSS class */
const TOOL_LOOK: Record<string, { label: string; icon: string }> = {
  selection: { label: 'Select', icon: 'tool-select-icon-file' },
  pencil: { label: 'Pencil', icon: 'tool-pencil-icon-file' },
  line: { label: 'Line', icon: 'tool-line-icon-file' },
  rectangle: { label: 'Box', icon: 'tool-box-icon-file' },
  circle: { label: 'Circle', icon: 'tool-circle-icon-file' },
  fill: { label: 'Fill', icon: 'tool-fill-icon-file' },
  dropper: { label: 'Pick', icon: 'tool-dropper-icon-file' },
  text: { label: 'Text', icon: '' },
  eraser: { label: 'Erase', icon: '' },
};

/** Select first: it's the tool for changing things that are already drawn */
const TOOL_ORDER = ['selection', 'pencil', 'line', 'rectangle', 'circle', 'fill', 'text', 'eraser', 'dropper'];

export class Toolbar {
  private element: HTMLElement;

  constructor(private container: HTMLElement, private toolManager: ToolManager) {
    this.element = document.createElement('div');
    this.element.className = 'toolbar';
    container.appendChild(this.element);
    this.render();

    eventBus.on(Events.TOOL_CHANGED, () => this.render());
  }

  private render(): void {
    this.element.innerHTML = '';
    const rank = (name: string) => {
      const i = TOOL_ORDER.indexOf(name);
      return i < 0 ? TOOL_ORDER.length : i;
    };
    const tools = [...this.toolManager.getTools()].sort((a, b) => rank(a.getName()) - rank(b.getName()));
    const activeToolName = this.toolManager.getActiveToolName();

    for (const tool of tools) {
      const name = tool.getName();
      const look = TOOL_LOOK[name] ?? { label: name, icon: '' };
      const btn = document.createElement('button');
      btn.className = `toolbar-btn ${name === activeToolName ? 'active' : ''}`;
      btn.title = `${TOOL_TITLES[name] ?? name} (${tool.getShortcut()})`;
      const icon = document.createElement('span');
      if (look.icon) {
        icon.className = look.icon;
      } else {
        icon.className = 'tool-glyph';
        icon.textContent = tool.getIcon();
      }
      btn.appendChild(icon);
      const label = document.createElement('span');
      label.className = 'toolbar-label';
      label.textContent = look.label;
      btn.appendChild(label);
      btn.addEventListener('click', () => {
        this.toolManager.setActiveTool(name);
      });
      this.element.appendChild(btn);
    }

    // Draw with AI: kept at the far end, apart from the drawing tools
    const ai = document.createElement('button');
    ai.className = 'toolbar-btn toolbar-ai-btn';
    ai.title = 'Draw with AI: describe a screen or diagram, get editable boxes, lines and text';
    ai.innerHTML = '<span class="tool-glyph">✦</span><span class="toolbar-label-always">Draw with AI</span>';
    ai.addEventListener('click', () => eventBus.emit(Events.AI_DIALOG_OPEN, null));
    this.element.appendChild(ai);
  }
}
