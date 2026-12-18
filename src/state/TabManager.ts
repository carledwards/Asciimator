import { Document } from '../document/Document';
import { Command } from './Command';
import { DocumentData } from '../core/types';
import { eventBus, Events } from '../core/EventBus';
import { showToast } from '../ui/Toast';

export interface TabSession {
  id: string;
  name: string;
  doc: Document;
  undoStack: Command[];
  redoStack: Command[];
}

let nextId = 1;

function createTabId(): string {
  return `tab-${nextId++}`;
}

export class TabManager {
  private sessions: TabSession[] = [];
  private activeIndex = 0;
  private tabCounter = 0;

  createTab(): TabSession {
    this.tabCounter++;
    const session: TabSession = {
      id: createTabId(),
      name: `Untitled ${this.tabCounter}`,
      doc: new Document(80, 25),
      undoStack: [],
      redoStack: [],
    };
    this.sessions.push(session);
    this.activeIndex = this.sessions.length - 1;
    eventBus.emit(Events.TAB_LIST_CHANGED, null);
    eventBus.emit(Events.TAB_CHANGED, session);
    return session;
  }

  /**
   * Replace all tabs with saved ones without emitting events.
   * Used once at startup, before the UI is listening.
   */
  restore(tabs: { name: string; doc: DocumentData }[], activeIndex: number): TabSession {
    this.sessions = tabs.map(t => ({
      id: createTabId(),
      name: t.name,
      doc: Document.fromData(t.doc),
      undoStack: [],
      redoStack: [],
    }));
    this.tabCounter = Math.max(this.sessions.length, ...this.sessions.map(s => {
      const m = /^Untitled (\d+)$/.exec(s.name);
      return m ? Number(m[1]) : 0;
    }));
    this.activeIndex = Math.min(Math.max(0, activeIndex), this.sessions.length - 1);
    return this.sessions[this.activeIndex];
  }

  /** Open a saved drawing (File ▸ Open) in a new tab. */
  openTab(name: string, data: DocumentData): TabSession {
    const session: TabSession = {
      id: createTabId(),
      name,
      doc: Document.fromData(data),
      undoStack: [],
      redoStack: [],
    };
    this.sessions.push(session);
    this.activeIndex = this.sessions.length - 1;
    eventBus.emit(Events.TAB_LIST_CHANGED, null);
    eventBus.emit(Events.TAB_CHANGED, session);
    return session;
  }

  /** Close a tab. A message offers to reopen it; closing the last tab leaves a blank one. */
  closeTab(id: string): TabSession | null {
    const idx = this.sessions.findIndex(s => s.id === id);
    if (idx < 0) return null;
    const closed = this.sessions[idx];
    if (this.sessions.length <= 1) {
      this.tabCounter++;
      this.sessions.push({
        id: createTabId(), name: `Untitled ${this.tabCounter}`, doc: new Document(80, 25), undoStack: [], redoStack: [],
      });
    }
    showToast(`Closed ${closed.name}`, { label: 'Reopen', run: () => this.reopen(closed, idx) }, 6000);

    const wasActive = idx === this.activeIndex;
    this.sessions.splice(idx, 1);

    if (this.activeIndex >= this.sessions.length) {
      this.activeIndex = this.sessions.length - 1;
    } else if (this.activeIndex > idx) {
      this.activeIndex--;
    }

    const active = this.sessions[this.activeIndex];
    eventBus.emit(Events.TAB_LIST_CHANGED, null);
    if (wasActive) {
      eventBus.emit(Events.TAB_CHANGED, active);
    }
    return active;
  }

  private reopen(session: TabSession, index: number): void {
    if (this.sessions.includes(session)) return;
    const at = Math.min(index, this.sessions.length);
    this.sessions.splice(at, 0, session);
    this.activeIndex = at;
    eventBus.emit(Events.TAB_LIST_CHANGED, null);
    eventBus.emit(Events.TAB_CHANGED, session);
  }

  switchTab(id: string): TabSession | null {
    const idx = this.sessions.findIndex(s => s.id === id);
    if (idx < 0 || idx === this.activeIndex) return null;
    this.activeIndex = idx;
    const session = this.sessions[this.activeIndex];
    eventBus.emit(Events.TAB_CHANGED, session);
    return session;
  }

  renameTab(id: string, name: string): void {
    const session = this.sessions.find(s => s.id === id);
    if (session) {
      session.name = name;
      eventBus.emit(Events.TAB_LIST_CHANGED, null);
    }
  }

  getActiveSession(): TabSession {
    return this.sessions[this.activeIndex];
  }

  getSessions(): TabSession[] {
    return this.sessions;
  }

  getActiveIndex(): number {
    return this.activeIndex;
  }
}
