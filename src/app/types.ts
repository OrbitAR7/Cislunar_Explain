import type { App } from './App';
import type { Binding } from '../ui/widgets';

export type Tag = 'live' | 'pre';

export interface ReadoutRow {
  label: string;
  value: string;
  /** LIVE (computed in the browser now) or PRECOMPUTED (from a research package) */
  tag?: Tag;
  /** where a precomputed value comes from, shown on hover/focus */
  source?: string;
  color?: string;
}

export interface LegendItem {
  label: string;
  color: string;
  kind: 'line' | 'dot' | 'ring' | 'diamond';
}

export interface Beat {
  id: string;
  label: string;
}

export interface CameraView {
  label: string;
  go: () => void;
}

export interface SourceLink {
  text: string;
  href: string;
}

/** One of the short guided steps. */
export interface Step {
  kind: 'step';
  /** also its name in the address: ?step=id */
  id: string;
  title: string;
  /** paragraphs; only <b>, <i>, <sub>, <sup>, <a> markup */
  body: string[];
  /** the one thing to do, and what to notice */
  action: string;
  /** the sentence that leads on to the next step */
  lead: string;
  enter(app: App): void;
  exit(app: App): void;
  /** called every animation frame with the elapsed real time in seconds */
  frame(app: App, dtReal: number): void;
  controls(app: App, bindings: Binding[]): HTMLElement[];
  readout(app: App): ReadoutRow[];
  /** what the closed "Go deeper" section holds, above the limits and sources */
  deeper(app: App, bindings: Binding[]): HTMLElement[];
  /** the graph, for the steps that show one */
  graph?: { root: HTMLElement } | null;
  /** a text equivalent of what the scene shows now */
  describe(app: App): string;
  /** what the clock in the top bar says, or null where nothing runs */
  clock(app: App): string | null;
  frameName(app: App): string;
  cameraViews(app: App): CameraView[];
  sources: SourceLink[];
  limits: string;
  /** multiplies the simulation rate (0 holds the clock) */
  rateScale(app: App): number;
  /** the full scene on the same subject, opened from "Go deeper" */
  full?: Chapter;
}

/** What the stage can show. */
export type Stop = Step | Chapter;

/** A full scene for those who want all of it: several views, every control, tagged values. */
export interface Chapter {
  kind?: undefined;
  id: string;
  title: string;
  /** paragraphs; only <b>, <i>, <sub>, <sup> markup */
  body: string[];
  beats?: Beat[];
  /** the beat that is active, for aria-pressed */
  activeBeat?(): string | null;
  beat?(id: string): void;
  enter(app: App): void;
  exit(app: App): void;
  /** called every animation frame with the real elapsed time in seconds */
  frame(app: App, dtReal: number): void;
  /** controls for the briefing panel; push UI refreshers into `bindings` */
  controls?(app: App, bindings: Binding[]): HTMLElement[];
  readout(app: App): ReadoutRow[];
  /** a text equivalent of what the scene shows now */
  describe(app: App): string;
  legend(app: App): LegendItem[];
  cameraViews(app: App): CameraView[];
  instrument?(app: App, bindings: Binding[]): HTMLElement | null;
  sources: SourceLink[];
  limits: string;
  /** multiplies the simulation rate (e.g. slow motion through perilune) */
  rateScale?(app: App): number;
  /** whether the frame switch applies in this chapter */
  frames?: boolean;
}
