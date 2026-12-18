import { DocumentData } from '../core/types';
import { TabManager } from './TabManager';

const WORKSPACE_KEY = 'asciimator-workspace';
/** Older single-document autosave, written by earlier versions but never read back. */
const LEGACY_AUTOSAVE_KEY = 'asciimator-autosave';

export interface SavedTab {
  name: string;
  doc: DocumentData;
}

export interface SavedWorkspace {
  version: 1;
  savedAt: number;
  activeIndex: number;
  tabs: SavedTab[];
}

function isDocumentData(value: unknown): value is DocumentData {
  const d = value as DocumentData;
  return !!d
    && typeof d.width === 'number'
    && typeof d.height === 'number'
    && Array.isArray(d.layers)
    && d.layers.length > 0
    && d.layers.every(l => Array.isArray(l?.cells));
}

function hasContent(doc: DocumentData): boolean {
  return doc.layers.some(l => l.cells.some(row => row.some(cell => cell !== null)));
}

/** Read the last saved workspace. Returns null if nothing usable is stored. */
export function loadWorkspace(): SavedWorkspace | null {
  return readWorkspace() ?? readLegacyAutosave();
}

function readJSON(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null; // Storage unavailable or corrupt
  }
}

function readWorkspace(): SavedWorkspace | null {
  const parsed = readJSON(WORKSPACE_KEY) as SavedWorkspace | null;
  const tabs = Array.isArray(parsed?.tabs)
    ? parsed!.tabs.filter(t => isDocumentData(t?.doc))
    : [];
  if (tabs.length === 0) return null;
  const activeIndex = Math.min(Math.max(0, parsed!.activeIndex | 0), tabs.length - 1);
  return { version: 1, savedAt: parsed!.savedAt ?? 0, activeIndex, tabs };
}

function readLegacyAutosave(): SavedWorkspace | null {
  const doc = readJSON(LEGACY_AUTOSAVE_KEY);
  if (!isDocumentData(doc) || !hasContent(doc)) return null;
  return { version: 1, savedAt: 0, activeIndex: 0, tabs: [{ name: 'Untitled 1', doc }] };
}

export function saveWorkspace(tabManager: TabManager): void {
  const workspace: SavedWorkspace = {
    version: 1,
    savedAt: Date.now(),
    activeIndex: tabManager.getActiveIndex(),
    tabs: tabManager.getSessions().map(s => ({ name: s.name, doc: s.doc.toData() })),
  };
  try {
    localStorage.setItem(WORKSPACE_KEY, JSON.stringify(workspace));
  } catch {
    // Quota exceeded or storage disabled: nothing more we can do here.
  }
}
