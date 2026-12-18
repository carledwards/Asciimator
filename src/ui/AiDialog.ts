import { eventBus, Events } from '../core/EventBus';
import { buildAiPrompt } from '../io/AiDrawing';
import { showToast } from './Toast';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const REQUEST_KEY = 'asciimator-ai-request';

const EXAMPLES = [
  'A DOS-style file manager with two side-by-side panels, a menu bar and a function-key bar',
  'A retro text editor with a menu bar, a code window, a scroll bar and a status line',
  'A setup wizard dialog on a blue screen with OK and Cancel buttons',
  'A network diagram: a client, a server and a database as labeled boxes joined by lines',
];

/**
 * "Draw with AI": write what you want, copy a prompt into any chat AI, then
 * paste its reply back (here, or with Cmd/Ctrl+V on the canvas). The reply
 * opens in a new tab as editable boxes, lines, circles and text.
 */
export function showAiDialog(width: number, height: number): void {
  const overlay = document.createElement('div');
  overlay.className = 'export-dialog-overlay';
  const dialog = document.createElement('div');
  dialog.className = 'export-dialog ai-dialog';

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    e.className = cls;
    if (text) e.textContent = text;
    return e;
  };

  dialog.appendChild(el('h3', 'export-dialog-title', '✦ Draw with AI'));
  dialog.appendChild(el('div', 'ai-intro',
    'Describe a screen or diagram. Copy the prompt into Claude, ChatGPT or another chat AI, then paste its answer back. '
    + 'You get boxes, lines and text you can move, resize and edit.'));

  // Step 1
  dialog.appendChild(el('div', 'ai-step', '1  What should it draw?'));
  const request = el('textarea', 'ai-textarea');
  request.rows = 3;
  request.placeholder = EXAMPLES[0];
  request.value = localStorage.getItem(REQUEST_KEY) ?? '';
  dialog.appendChild(request);
  const examples = el('div', 'ai-examples');
  for (const ex of EXAMPLES) {
    const chip = el('button', 'ai-example', ex.length > 48 ? ex.slice(0, 46) + '…' : ex);
    chip.title = ex;
    chip.addEventListener('click', () => { request.value = ex; request.focus(); });
    examples.appendChild(chip);
  }
  dialog.appendChild(examples);

  const sizeRow = el('div', 'ai-size');
  sizeRow.appendChild(el('span', '', 'Canvas'));
  const w = el('input', 'ai-num');
  w.type = 'number'; w.min = '10'; w.max = '300'; w.value = String(width);
  const h = el('input', 'ai-num');
  h.type = 'number'; h.min = '5'; h.max = '200'; h.value = String(height);
  sizeRow.appendChild(w);
  sizeRow.appendChild(el('span', '', '×'));
  sizeRow.appendChild(h);
  sizeRow.appendChild(el('span', 'ai-muted', 'columns × rows'));
  const copy = el('button', 'export-dialog-btn export-dialog-btn-primary ai-copy', 'Copy prompt');
  sizeRow.appendChild(copy);
  dialog.appendChild(sizeRow);

  // Step 2
  dialog.appendChild(el('div', 'ai-step', '2  Paste the AI’s answer'));
  const answer = el('textarea', 'ai-textarea ai-answer');
  answer.rows = 5;
  answer.placeholder = `Paste the whole reply here (or close this and press ${IS_MAC ? '⌘V' : 'Ctrl+V'} on the canvas)`;
  dialog.appendChild(answer);

  const buttons = el('div', 'export-dialog-buttons');
  const close = el('button', 'export-dialog-btn', 'Close');
  const build = el('button', 'export-dialog-btn export-dialog-btn-primary', 'Build it');
  build.disabled = true;
  buttons.appendChild(close);
  buttons.appendChild(build);
  dialog.appendChild(buttons);

  const prompt = () => buildAiPrompt(
    request.value || EXAMPLES[0],
    Math.max(10, Math.min(300, Number(w.value) || width)),
    Math.max(5, Math.min(200, Number(h.value) || height)),
  );

  copy.addEventListener('click', async () => {
    localStorage.setItem(REQUEST_KEY, request.value);
    try {
      await navigator.clipboard.writeText(prompt());
      copy.textContent = 'Copied ✓';
      showToast('Prompt copied. Paste it into your AI chat, then paste its answer in step 2.');
      setTimeout(() => { copy.textContent = 'Copy prompt'; }, 2000);
      answer.focus();
    } catch {
      showToast('Couldn’t copy. Your browser blocked the clipboard.');
    }
  });

  answer.addEventListener('input', () => { build.disabled = answer.value.trim() === ''; });
  build.addEventListener('click', () => {
    localStorage.setItem(REQUEST_KEY, request.value);
    const name = (request.value.trim() || 'AI drawing').split(/\s+/).slice(0, 4).join(' ');
    let ok = false;
    eventBus.emit(Events.AI_DRAWING, { text: answer.value, name, done: (success: boolean) => { ok = success; } });
    if (ok) done();
  });

  // Keys typed here are text, not tool shortcuts
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      done();
    }
  };
  const done = () => {
    localStorage.setItem(REQUEST_KEY, request.value);
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
  };
  close.addEventListener('click', done);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) done(); });
  document.addEventListener('keydown', onKey, true);

  overlay.appendChild(dialog);
  document.body.appendChild(overlay);
  request.focus();
}
