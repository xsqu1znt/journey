import type { ActDefinition, ActId, TelemetrySnapshot } from './types.ts';

export const LIFTOFF = 0.355;

/**
 * Master cinematic timeline acts spanning normalized t in [0, 1].
 * Auto-cruise begins at liftoff, partway through ignition.
 */
export const ACTS: readonly ActDefinition[] = [
  {
    id: 'threshold',
    index: 0,
    code: '00',
    label: 'Threshold',
    start: 0.0,
    end: 0.08,
    autoCruiseRate: 0,
    focalBias: 'center',
  },
  {
    id: 'starfall',
    index: 1,
    code: '01',
    label: 'Night Sky',
    start: 0.08,
    end: 0.17,
    autoCruiseRate: 0,
    focalBias: 'center',
  },
  {
    id: 'assembly',
    index: 2,
    code: '02',
    label: 'Assembly',
    start: 0.17,
    end: 0.34,
    autoCruiseRate: 0,
    focalBias: 'right',
  },
  {
    id: 'ignition',
    index: 3,
    code: '03',
    label: 'Liftoff',
    start: 0.34,
    end: 0.46,
    autoCruiseRate: 0.004,
    focalBias: 'center',
  },
  {
    id: 'jellyfish',
    index: 4,
    code: '04',
    label: 'Twilight Plume',
    start: 0.46,
    end: 0.58,
    autoCruiseRate: 0.0045,
    focalBias: 'left',
  },
  {
    id: 'earthrise',
    index: 5,
    code: '05',
    label: 'Earthrise',
    start: 0.58,
    end: 0.73,
    autoCruiseRate: 0.0042,
    focalBias: 'lower',
  },
  {
    id: 'moon',
    index: 6,
    code: '06',
    label: 'Translunar',
    start: 0.73,
    end: 0.86,
    autoCruiseRate: 0.0048,
    focalBias: 'right',
  },
  {
    id: 'deepSpace',
    index: 7,
    code: '07',
    label: 'Beyond',
    start: 0.86,
    end: 1.0,
    autoCruiseRate: 0.0042,
    focalBias: 'center',
  },
] as const;

// Distance per unit of progress (vh). Linear ramps keep wheel sensitivity
// continuous across the pad reveal and liftoff without changing act timings.
const scrollRates = [
  [0, 3600],
  [ACTS[2].start - 0.05, 3600],
  [ACTS[2].start + 0.05, 4700],
  [LIFTOFF - 0.045, 4700],
  [LIFTOFF + 0.045, 7500],
  [1, 7500],
];
let travel = 0;
const segments = scrollRates.slice(1).map(([end, endRate], i) => {
  const [start, rate] = scrollRates[i];
  const distance = travel;
  const slope = (endRate - rate) / (end - start);
  travel += (end - start) * (rate + endRate) / 2;
  return { start, end, rate, slope, distance, endDistance: travel };
});

export const SCROLL_BUDGET_VH = travel + 100;

export function scrollAtProgress(p: number) {
  for (const { start, end, rate, slope, distance } of segments) {
    if (p >= end) continue;
    const offset = p - start;
    return (distance + offset * (rate + slope * offset / 2)) / travel;
  }
  return 1;
}

export function progressAtScroll(scroll: number) {
  const distance = scroll * travel;
  for (const segment of segments) {
    if (distance >= segment.endDistance) continue;
    const { start, rate, slope } = segment;
    const offset = distance - segment.distance;
    // Rationalized quadratic root also covers constant-rate segments.
    return start + 2 * offset / (rate + Math.sqrt(rate ** 2 + 2 * slope * offset));
  }
  return 1;
}

/**
 * Piecewise smoothstepped auto-cruise velocity curve [t, progress/sec].
 */
const CRUISE_KEYS: readonly (readonly [number, number])[] = [
  [LIFTOFF, 0.004],
  [0.39, 0.005],
  [0.429, 0.0038], // Hold on the engine
  [0.48, 0.0055],
  [0.543, 0.0038], // Twilight plume
  [0.58, 0.005],
  [0.63, 0.0038], // Gentle breath over Earthrise
  [0.69, 0.0046], // Departure burn
  [0.712, 0.0030],
  [0.746, 0.0022], // Moon rises ahead as a crescent
  [0.772, 0.0018], // Curve smoothly into Earthset
  [0.785, 0.0015], // Drift through the Earthset
  [0.806, 0.0015],
  [0.830, 0.0025], // Sweep over periapsis & separate upper stage
  [0.858, 0.0024], // The destination star clears the lunar limb
  [0.905, 0.0034], // The Moon falls away as the wings deploy
  [0.935, 0.0024], // Deep-space straightaway
  [0.946, 0.0028], // Exoplanet reveal
  [0.962, 0.0021], // Long, slow final departure bank
  [1.0, 0.0018],
];

export interface SilentWindow {
  start: number;
  end: number;
  hudMode: 'hidden' | 'clock-only-until-liftoff' | 'visible';
}

export const SILENT_WINDOWS: readonly SilentWindow[] = [
  { start: 0.065, end: 0.078, hudMode: 'hidden' },
  { start: 0.162, end: 0.19, hudMode: 'hidden' },
  { start: 0.32, end: 0.405, hudMode: 'clock-only-until-liftoff' },
  { start: 0.45, end: 0.518, hudMode: 'hidden' },
  { start: 0.565, end: 0.63, hudMode: 'hidden' },
  { start: 0.695, end: 0.742, hudMode: 'visible' },
  { start: 0.768, end: 0.928, hudMode: 'hidden' },
  { start: 0.948, end: 0.954, hudMode: 'hidden' },
];

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function rangeProgress(t: number, start: number, end: number): number {
  return clamp01((t - start) / (end - start));
}

export function getActById(id: ActId): ActDefinition {
  return ACTS.find((a) => a.id === id) ?? ACTS[0];
}

export function getActAt(t: number): { act: ActDefinition; local: number } {
  const clamped = clamp01(t);
  for (let i = 0; i < ACTS.length; i++) {
    const act = ACTS[i];
    if (clamped <= act.end || i === ACTS.length - 1) {
      return {
        act,
        local: rangeProgress(clamped, act.start, act.end),
      };
    }
  }
  return { act: ACTS[0], local: 0 };
}

/**
 * Returns the position-based auto-cruise progress/sec rate at timeline position `t`.
 * Positive from liftoff to the end. The controller eases in after manual input.
 */
export function getAutoCruiseRateAt(t: number): number {
  if (t < LIFTOFF || t >= 1.0) return 0;
  for (let i = 0; i < CRUISE_KEYS.length - 1; i++) {
    const [t0, r0] = CRUISE_KEYS[i];
    const [t1, r1] = CRUISE_KEYS[i + 1];
    if (t <= t1) {
      const s = smoothstep(t0, t1, t);
      // Settle onto the held end frame over the last few seconds.
      return Math.min(lerp(r0, r1, s), (1 - t) / 2.4);
    }
  }
  return CRUISE_KEYS[CRUISE_KEYS.length - 1][1];
}

export function getHudSilentState(t: number): 'visible' | 'hidden' | 'clock-only' {
  for (let i = 0; i < SILENT_WINDOWS.length; i++) {
    const w = SILENT_WINDOWS[i];
    if (t >= w.start && t <= w.end) {
      if (w.hudMode === 'hidden') return 'hidden';
      if (w.hudMode === 'clock-only-until-liftoff') {
        return t <= LIFTOFF ? 'clock-only' : 'hidden';
      }
      return 'visible';
    }
  }
  return 'visible';
}

function pad2(n: number): string {
  return Math.floor(Math.abs(n)).toString().padStart(2, '0');
}

/**
 * Physically consistent Meridian-1 flight telemetry from normalized timeline progress `t`.
 * - Continuous monotonic mission clock across all act seams
 * - LEO orbital velocity reaches 7.79 km/s at 185 km, burns to 10.92 km/s at TLI
 * - Translunar coast obeys realistic vis-viva velocity decay (7.8 -> 3.5 -> 1.4 km/s over 378,000 km)
 * - Deep-space kick stage reaches 16.6 km/s by t = 0.895
 */
export function computeTelemetry(t: number): TelemetrySnapshot {
  const clamped = clamp01(t);

  if (clamped < 0.17) {
    return {
      missionClock: 'LC-01・34.74°N',
      altitudeText: '0.00 km',
      velocityText: '0.00 km/s',
      phaseLabel: 'PRE-INTEGRATION',
      downrangeText: 'STANDBY',
      dynamicPressure: 0,
      atmosphereDensity: 1,
      inSpaceFlight: false,
    };
  }

  if (clamped < LIFTOFF) {
    // Assembly timelapse countdown: T-48:00:00 down to T-00:00:00 at ignition
    const p = rangeProgress(clamped, 0.17, LIFTOFF);
    const remainingSec = Math.max(0, Math.round(Math.pow(1 - p, 2.8) * 172800));
    const hrs = Math.floor(remainingSec / 3600);
    const mins = Math.floor((remainingSec % 3600) / 60);
    const secs = remainingSec % 60;
    const phaseLabel =
      p < 0.25
        ? 'PAD STRUCTURE'
        : p < 0.55
          ? 'BOOSTER MATING'
          : p < 0.82
            ? 'VEHICLE STACKING'
            : 'CRYO PROP LOAD';
    return {
      missionClock: `T-${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`,
      altitudeText: '0.00 km',
      velocityText: '0.00 km/s',
      phaseLabel,
      downrangeText: 'LC-01 PAD',
      dynamicPressure: 0,
      atmosphereDensity: 1,
      inSpaceFlight: false,
    };
  }

  if (clamped < 0.46) {
    // Ignition -> Liftoff -> Max-Q -> Upper Ascent (0 -> 62 km, 0 -> 2.15 km/s, T+00:00:00 -> T+00:02:15)
    const p = rangeProgress(clamped, LIFTOFF, 0.46);
    const tSec = Math.round(p * 135);
    const alt = Math.pow(p, 1.85) * 62;
    const vel = Math.pow(p, 1.45) * 2.15;
    const maxQ = Math.exp(-Math.pow((p - 0.55) / 0.22, 2));
    const phaseLabel =
      p < 0.1
        ? 'MAIN IGNITION'
        : p < 0.42
          ? 'PITCHOVER'
          : p < 0.68
            ? 'MAX-Q'
            : 'UPPER ASCENT';
    return {
      missionClock: `T+00:${pad2(Math.floor(tSec / 60))}:${pad2(tSec % 60)}`,
      altitudeText: `${alt.toFixed(1)} km`,
      velocityText: `${vel.toFixed(2)} km/s`,
      phaseLabel,
      downrangeText: `${(alt * 1.35).toFixed(0)} km DR`,
      dynamicPressure: maxQ,
      atmosphereDensity: clamp01(Math.exp(-alt / 11.5)),
      inSpaceFlight: false,
    };
  }

  if (clamped < 0.58) {
    // Twilight Jellyfish -> MECO -> Stage Sep -> Meridian-Vac Insertion Burn (62 -> 185 km, 2.15 -> 6.85 km/s, T+00:02:15 -> T+00:05:20)
    const p = rangeProgress(clamped, 0.46, 0.58);
    const tSec = Math.round(135 + p * 185); // ends cleanly at 320s = T+00:05:20
    const alt = 62 + p * 123;
    const vel = 2.15 + p * 4.7; // reaches 6.85 km/s at 0.58
    const phaseLabel =
      p < 0.42
        ? 'MESOSPHERE PLUME'
        : p < 0.6
          ? 'MECO・STAGE SEP'
          : p < 0.8
            ? 'MERIDIAN-VAC IGN'
            : 'FAIRING JETTISON';
    return {
      missionClock: `T+00:${pad2(Math.floor(tSec / 60))}:${pad2(tSec % 60)}`,
      altitudeText: `${alt.toFixed(0)} km`,
      velocityText: `${vel.toFixed(2)} km/s`,
      phaseLabel,
      downrangeText: `${(84 + p * 460).toFixed(0)} km DR`,
      dynamicPressure: 0,
      atmosphereDensity: clamp01(0.03 * (1 - p)),
      inSpaceFlight: false,
    };
  }

  if (clamped < 0.73) {
    // Earthrise -> Parking Orbit (7.79 km/s by t=0.61) -> TLI Burn (10.92 km/s near perigee) -> Climb to 6,400 km (decaying to 7.80 km/s)
    // Clock continues smoothly from 320s (T+00:05:20) to T+01:36:00 (5760s)
    const p = rangeProgress(clamped, 0.58, 0.73);
    const totalSec = Math.round(320 + Math.pow(p, 1.35) * 5440);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;

    // Velocity profile:
    // 0.58 -> 0.61 (p: 0 -> 0.20): finish orbital insertion 6.85 -> 7.79 km/s
    // 0.61 -> 0.66 (p: 0.20 -> 0.53): steady parking orbit ~7.79 km/s at 185-240 km
    // 0.66 -> 0.70 (p: 0.53 -> 0.80): TLI burn low in gravity well 7.79 -> 10.92 km/s
    // 0.70 -> 0.73 (p: 0.80 -> 1.00): initial climb from perigee to 6,400 km, slowing 10.92 -> 7.80 km/s
    let vel: number;
    let alt: number;
    if (p < 0.2) {
      const k = smoothstep(0, 0.2, p);
      vel = lerp(6.85, 7.79, k);
      alt = lerp(185, 220, k);
    } else if (p < 0.53) {
      const k = (p - 0.2) / 0.33;
      vel = lerp(7.79, 7.77, k);
      alt = lerp(220, 245, k);
    } else if (p < 0.8) {
      const k = smoothstep(0.53, 0.8, p);
      vel = lerp(7.77, 10.92, k);
      alt = lerp(245, 780, k * k);
    } else {
      const k = smoothstep(0.8, 1.0, p);
      vel = lerp(10.92, 7.8, k);
      alt = lerp(780, 6400, Math.pow(k, 1.4));
    }

    return {
      missionClock: `T+${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`,
      altitudeText: alt < 1000 ? `${alt.toFixed(0)} km` : `${Math.round(alt).toLocaleString('en-US')} km`,
      velocityText: `${vel.toFixed(2)} km/s`,
      phaseLabel: p < 0.53 ? 'PARKING ORBIT' : 'ESCAPE INJECTION',
      downrangeText: 'ORBITAL CRUISE',
      dynamicPressure: 0,
      atmosphereDensity: 0,
      inSpaceFlight: true,
    };
  }

  if (clamped < 0.824) {
    // Translunar Coast: 6,400 km -> 384,400 km over ~74h (T+01:36 -> T+3D 04H)
    // Realistic Keplerian vis-viva decay: 7.80 km/s at 6,400 km -> 3.5 km/s at 50,000 km -> 1.4 km/s at 200,000 km -> 1.08 km/s near Moon
    const p = rangeProgress(clamped, 0.73, 0.824);
    const totalHours = 1.6 + p * 74.4;
    const days = Math.floor(totalHours / 24);
    const hrs = Math.floor(totalHours % 24);
    const mins = Math.floor((totalHours * 60) % 60);

    // Distance progression (faster early when moving fast, slower near apogee)
    const distKm = 6400 + (1 - (1 - p) ** 2) * 378000;
    // Vis-viva-shaped velocity curve matching 7.8 @ 6,400km, ~3.5 @ 50,000km, ~1.4 @ 200,000km
    const mu = 398600.44;
    const r = distKm + 6371;
    const a = 200000; // semi-major axis ~200,000 km transfer ellipse
    const visViva = Math.sqrt(Math.max(0.8, mu * (2 / r - 1 / a)));
    const vel = Math.min(7.8, Math.max(1.08, visViva));

    const clockText =
      days === 0
        ? `T+${pad2(hrs)}:${pad2(mins)}:00`
        : `T+${days}D ${pad2(hrs)}H`;

    return {
      missionClock: clockText,
      altitudeText: `${Math.round(distKm).toLocaleString('en-US')} km`,
      velocityText: `${vel.toFixed(2)} km/s`,
      phaseLabel: 'TRANSLUNAR COAST',
      downrangeText: 'LUNAR CORRIDOR',
      dynamicPressure: 0,
      atmosphereDensity: 0,
      inSpaceFlight: true,
    };
  }

  // --- Leave lunar periapsis and accelerate onto the interstellar track ---
  const p = rangeProgress(clamped, 0.824, 1);
  const rampToCruise = smoothstep(0.824, 0.895, clamped);
  const vel = lerp(1.08, 16.6, rampToCruise);
  const days = Math.floor(76 / 24 + Math.pow(p, 2.4) * 215);
  const au = 384400 / 149597870 + Math.pow(p, 2.8) * 1.84;
  const altText =
    au < 0.02
      ? `${Math.round(au * 149597870).toLocaleString('en-US')} km`
      : `${au.toFixed(2)} AU`;

  return {
    missionClock: `T+${days}D`,
    altitudeText: altText,
    velocityText: `${vel.toFixed(2)} km/s`,
    phaseLabel: p < 0.55 ? 'DEEP SPACE CRUISE' : 'INTERSTELLAR TRAJECTORY',
    downrangeText: 'HELIOCENTRIC',
    dynamicPressure: 0,
    atmosphereDensity: 0,
    inSpaceFlight: true,
  };
}
