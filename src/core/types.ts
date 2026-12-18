export interface CellAttributes {
  foreground: number;
  background: number;
}

export interface Cell {
  char: string;
  attributes: CellAttributes;
}

/** null = transparent (shows layer below) */
export type LayerCell = Cell | null;

export interface Position {
  x: number;
  y: number;
}

export type ShapeKind = 'box' | 'ellipse' | 'line' | 'text';

/**
 * A drawn object that stays editable: a box, a circle/ellipse or a line.
 * x, y, w, h are its bounding rectangle. A line's two ends are opposite
 * corners of that rectangle: top-left to bottom-right, or (flip) top-right
 * to bottom-left.
 */
export interface BoxShape {
  id: string;
  /** Missing means 'box' (drawings saved before circles and lines were objects) */
  kind?: ShapeKind;
  /** Lines only: runs from the top-right corner to the bottom-left one */
  flip?: boolean;
  /** Shown in the Layers panel, e.g. "Box 3" or a name you give it */
  name?: string;
  /** Hidden boxes aren't drawn; locked boxes can't be picked on the canvas */
  hidden?: boolean;
  locked?: boolean;
  /** Text shown centered inside the box; moves and resizes with it. Lines split on \n. For a text object, its text. */
  label?: string;
  /** Top-left cell */
  x: number;
  y: number;
  /** Size in cells (1 wide or 1 tall draws a straight line) */
  w: number;
  h: number;
  /** Border: box-drawing lines, or the box's character repeated */
  style: BorderStyle;
  /** Character used for a 'char' border and/or a 'char' fill */
  char: string;
  foreground: number;
  background: number;
  /** Join with box lines underneath (┼ ├ ┬ …) instead of covering them (line borders only) */
  merge: boolean;
  /** Inside: see-through, blanked out (covers what's behind), or filled with the character */
  fill: BoxFill;
}

export type BorderStyle = 'single' | 'double' | 'char';
export type BoxFill = 'none' | 'blank' | 'char';

export interface LayerData {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  cells: LayerCell[][];
  groupId?: string;
  shapes?: BoxShape[];
}

export interface LayerGroupData {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  collapsed: boolean;
  order?: number;
  kind?: 'layer' | 'animation';
}

export interface DocumentData {
  width: number;
  height: number;
  layers: LayerData[];
  activeLayerId: string;
  groups?: LayerGroupData[];
}

export interface InputModifiers {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

export interface MouseEventData {
  position: Position;
  isButtonDown: boolean;
  modifiers: InputModifiers;
}

export interface KeyEventData {
  key: string;
  modifiers: InputModifiers;
}

export const DEFAULT_ATTRIBUTES: CellAttributes = {
  foreground: 15,
  background: 0,
};

export const DEFAULT_CHAR = ' ';
