import { Pt } from '../geom';

export interface PEvt extends Pt {
  sx: number; sy: number;
  shift: boolean; alt: boolean; ctrl: boolean;
  pressure: number; button: number; pointerType: string;
  /** Pen tilt, when the pen reports it: the direction the pen leans (radians, on the canvas) and how far (0 upright … 1 flat). */
  tiltDir?: number; tilt?: number;
  e: PointerEvent | MouseEvent;
}

export interface KEvt { key: string; shift: boolean; ctrl: boolean; alt: boolean; raw: KeyboardEvent }

export interface Tool {
  id: string;
  label: string;
  key: string;           // default shortcut
  icon: string;          // svg markup
  hint?: string;         // status bar hint
  cursor?: string;
  down?(e: PEvt): void;
  move?(e: PEvt): void;  // while pressed
  up?(e: PEvt): void;
  hover?(e: PEvt): void; // while not pressed
  dblclick?(e: PEvt): void;
  keydown?(e: KEvt): boolean; // return true if handled
  activate?(): void;
  deactivate?(): void;
  overlay?(): string;    // screen-space svg markup
  options?(): HTMLElement | null; // mode bar contents
  cancel?(): void;
  /** the pointer left the canvas (hover previews end) */
  leave?(): void;
  /** may holding the left button still here open the tool wheel? (default: drawing tools anywhere, others on empty canvas) */
  holdOk?(e: PEvt): boolean;
}

export const tools: Record<string, Tool> = {};
export const toolOrder: string[] = [];
export function registerTool(t: Tool) { tools[t.id] = t; toolOrder.push(t.id); }
