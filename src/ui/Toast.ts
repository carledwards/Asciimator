export interface ToastAction {
  label: string;
  run: () => void;
}

let container: HTMLElement | null = null;

function getContainer(): HTMLElement {
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
  }
  return container;
}

/** Show a short, non-blocking message at the bottom of the screen. */
export function showToast(message: string, action?: ToastAction, durationMs = 3500): void {
  const el = document.createElement('div');
  el.className = 'toast';

  const text = document.createElement('span');
  text.textContent = message;
  el.appendChild(text);

  const dismiss = () => {
    el.classList.add('toast-leaving');
    window.setTimeout(() => el.remove(), 200);
  };

  if (action) {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      action.run();
      dismiss();
    });
    el.appendChild(btn);
  }

  getContainer().appendChild(el);
  window.setTimeout(dismiss, action ? durationMs * 2 : durationMs);
}
