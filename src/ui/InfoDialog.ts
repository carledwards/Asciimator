/**
 * A simple in-app dialog for reading (shortcuts, about). Replaces browser
 * alert() boxes: Esc, the Close button or a click outside closes it.
 */
export function showInfoDialog(title: string, body: HTMLElement | string, width = 460): void {
  const overlay = document.createElement('div');
  overlay.className = 'export-dialog-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'export-dialog info-dialog';
  dialog.style.width = `${width}px`;

  const heading = document.createElement('h3');
  heading.className = 'export-dialog-title';
  heading.textContent = title;
  dialog.appendChild(heading);

  const content = document.createElement('div');
  content.className = 'info-dialog-body';
  if (typeof body === 'string') content.textContent = body;
  else content.appendChild(body);
  dialog.appendChild(content);

  const buttons = document.createElement('div');
  buttons.className = 'export-dialog-buttons';
  const close = document.createElement('button');
  close.className = 'export-dialog-btn export-dialog-btn-primary';
  close.textContent = 'Close';
  buttons.appendChild(close);
  dialog.appendChild(buttons);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      done();
    }
  };
  const done = () => {
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
  };
  close.addEventListener('click', done);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) done(); });
  document.addEventListener('keydown', onKey, true);

  overlay.appendChild(dialog);
  document.body.appendChild(overlay);
  close.focus();
}

/** A two-column table of keys and what they do; rows with no key become section headings. */
export function shortcutTable(rows: Array<[string, string] | [string]>): HTMLElement {
  const table = document.createElement('div');
  table.className = 'shortcut-table';
  for (const row of rows) {
    if (row.length === 1) {
      const h = document.createElement('div');
      h.className = 'shortcut-heading';
      h.textContent = row[0];
      table.appendChild(h);
      continue;
    }
    const key = document.createElement('kbd');
    key.textContent = row[0];
    const what = document.createElement('span');
    what.textContent = row[1];
    table.appendChild(key);
    table.appendChild(what);
  }
  return table;
}
