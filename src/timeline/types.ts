export type ActId =
  | 'threshold'
  | 'starfall'
  | 'assembly'
  | 'ignition'
  | 'jellyfish'
  | 'earthrise'
  | 'moon'
  | 'deepSpace';

export interface ActDefinition {
  id: ActId;
  index: number;
  code: string;
  label: string;
  start: number;
  end: number;
  /** Relative auto-cruise speed multiplier (0 = manual scroll only). */
  autoCruiseRate: number;
  /** Where the primary 3D focal subject should sit so editorial copy has clean negative space. */
  focalBias: 'center' | 'right' | 'left' | 'lower';
}

export interface TelemetrySnapshot {
  missionClock: string;
  altitudeText: string;
  velocityText: string;
  phaseLabel: string;
  downrangeText: string;
  /** 0 before liftoff, peaks near Max-Q / liftoff, 0 in vacuum. */
  dynamicPressure: number;
  /** 0..1 atmospheric density (1 at sea level, 0 above 120 km). */
  atmosphereDensity: number;
  /** True once in orbital / deep-space auto-cruise regime. */
  inSpaceFlight: boolean;
}

export interface TimelineState {
  /** Smoothed normalized timeline progress in [0, 1]. */
  progress: number;
  /** Raw target progress in [0, 1]. */
  targetProgress: number;
  /** Signed instantaneous scroll/scrub velocity in progress units per second. */
  velocity: number;
  /** Elapsed clock time in seconds (continuous, never pauses). */
  time: number;
  /** Frame delta time in seconds (clamped for stability). */
  dt: number;
  /** Active act definition. */
  act: ActDefinition;
  /** Local progress [0, 1] inside the active act. */
  actLocal: number;
  /** Normalized pointer offset in [-1, 1] for subtle parallax. */
  pointerX: number;
  pointerY: number;
  /** Auto-cruise status for HUD & subtle camera drift. */
  autoCruiseActive: boolean;
  autoCruisePausedByUser: boolean;
  /** Computed realistic aerospace telemetry. */
  telemetry: TelemetrySnapshot;
  /** Accessibility flag: true if prefers-reduced-motion is enabled. */
  reducedMotion: boolean;
}

export interface EngineStatus {
  backend: 'webgpu' | 'webgl';
  fps: number;
  qualityTier: 'ultra' | 'high' | 'balanced';
}
