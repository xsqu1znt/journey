import { clamp01, smoothstep } from '../timeline/acts.ts';

export type BeatPosition =
  | 'center'
  | 'center-low'
  | 'left-center'
  | 'left-low'
  | 'right-center'
  | 'left-top';

export type EntranceStyle =
  | 'title-recede'
  | 'horizon-rise'
  | 'mask-rise'
  | 'ascent-lift'
  | 'lateral-right'
  | 'lateral-left'
  | 'exposure-push';

export interface StoryBeat {
  id: string;
  startT: number;
  peakT: number;
  endT: number;
  position: BeatPosition;
  eyebrow: string | null;
  headline: string;
  body: string | null;
  entranceStyle: EntranceStyle;
  isChromeHeader: boolean;
  /** Keep visible at initial load (t = 0) with no fade-in required. */
  visibleAtLoad?: boolean;
  /** Stay visible at t = 1 without fading out. */
  holdAtEnd?: boolean;
  /** Max headline measure in ch matching composition grid. */
  maxWidthCh: number;
  /** Whether this is the primary hero title (Title role vs Headline role). */
  isTitle?: boolean;
}

/**
 * Editorial storytelling beats across all 8 acts.
 * Each beat pairs a distinct directional motion grammar with deliberate silent windows.
 */
export const STORY_BEATS: readonly StoryBeat[] = [
  {
    id: 'title',
    startT: 0.0,
    peakT: 0.025,
    endT: 0.065,
    position: 'center',
    eyebrow: null,
    headline: 'Journey',
    body: 'Meridian-1 is built to look for other worlds.',
    entranceStyle: 'title-recede',
    isChromeHeader: true,
    visibleAtLoad: true,
    maxWidthCh: 14,
    isTitle: true,
  },
  {
    id: 'old-light',
    startT: 0.078,
    peakT: 0.12,
    endT: 0.162,
    position: 'center-low',
    eyebrow: null,
    headline: 'Some of this light left before we had telescopes.',
    body: 'It has been travelling toward us ever since. Meridian-1 goes the other way.',
    entranceStyle: 'horizon-rise',
    isChromeHeader: false,
    maxWidthCh: 24,
  },
  {
    id: 'tank',
    startT: 0.19,
    peakT: 0.222,
    endT: 0.25,
    position: 'left-center',
    eyebrow: 'Primary structure',
    headline: 'The tank is the airframe.',
    body: 'One carbon composite shell holds the cryogenic propellant and carries the flight loads. No liner. No inner frame.',
    entranceStyle: 'mask-rise',
    isChromeHeader: false,
    maxWidthCh: 18,
  },
  {
    id: 'mass',
    startT: 0.264,
    peakT: 0.294,
    endT: 0.32,
    position: 'left-center',
    eyebrow: 'Fuelled stage, by mass',
    headline: '3.8% rocket. 96.2% propellant.',
    body: 'At 388 seconds of specific impulse, that is 12.4 km/s before payload.',
    entranceStyle: 'mask-rise',
    isChromeHeader: false,
    maxWidthCh: 18,
  },
  // 0.320 – 0.405 SILENCE: countdown hold, ignition, liftoff & auto-cruise handoff
  {
    id: 'engine',
    startT: 0.405,
    peakT: 0.429,
    endT: 0.45,
    position: 'left-low',
    eyebrow: 'Full-flow staged combustion',
    headline: 'Nothing is thrown away.',
    body: 'All the propellant drives the turbines, then burns in the main chamber.',
    entranceStyle: 'ascent-lift',
    isChromeHeader: false,
    maxWidthCh: 16,
  },
  // 0.450 – 0.518 SILENCE: twilight jellyfish bloom & stage separation
  {
    id: 'twilight',
    startT: 0.518,
    peakT: 0.543,
    endT: 0.565,
    position: 'right-center',
    eyebrow: null,
    headline: 'Night below. Sunlight above.',
    body: "The exhaust has climbed out of Earth's shadow. The ground is still in it.",
    entranceStyle: 'lateral-right',
    isChromeHeader: false,
    maxWidthCh: 16,
  },
  // 0.565 – 0.630 SILENCE: Earthrise
  {
    id: 'earth',
    startT: 0.632,
    peakT: 0.663,
    endT: 0.69,
    position: 'left-top',
    eyebrow: null,
    headline: 'Everything we know about life, we learned there.',
    body: null,
    entranceStyle: 'exposure-push',
    isChromeHeader: true,
    maxWidthCh: 20,
  },
  {
    id: 'coast',
    startT: 0.736,
    peakT: 0.75,
    endT: 0.764,
    position: 'left-center',
    eyebrow: null,
    headline: 'The burn took minutes. The quiet takes three days.',
    body: 'Engines cold. 378,000 km of coast to the Moon.',
    entranceStyle: 'lateral-left',
    isChromeHeader: false,
    maxWidthCh: 18,
  },
  // 0.764 – 0.928 SILENCE: Earthset, periapsis & the destination star
  {
    id: 'distance',
    startT: 0.928,
    peakT: 0.938,
    endT: 0.948,
    position: 'center',
    eyebrow: null,
    headline: 'The nearest star is 77,000 years away.',
    body: 'At 16.6 km/s, in a straight line.',
    entranceStyle: 'exposure-push',
    isChromeHeader: false,
    maxWidthCh: 22,
  },
  // 0.948 – 0.966 SILENCE: the probe banks away and leaves the planet behind
  {
    id: 'finale',
    // Rises as the probe leaves the frame. Ends past 1 so the fade can take its time.
    startT: 0.966,
    peakT: 0.985,
    endT: 1.03,
    position: 'center',
    eyebrow: null,
    headline: 'Someone has to leave first.',
    body: null,
    entranceStyle: 'exposure-push',
    isChromeHeader: true,
    holdAtEnd: true,
    maxWidthCh: 22,
  },
] as const;

export interface BeatEnvelope {
  /** Normalized progress through the beat in [0, 1]. */
  local: number;
  /** 0..1 visibility opacity. */
  opacity: number;
  /** 0..1 entrance progress. */
  enterProgress: number;
  /** 0..1 staggered body entrance progress. */
  bodyEnterProgress: number;
  /** 0..1 exit progress (0 while entering/holding, 1 when gone). */
  exitProgress: number;
  /** Whether element should be rendered/interactive. */
  active: boolean;
}

/**
 * Computes a reversible timeline envelope with staggered multi-layer entrances:
 * - Fade/glide in over first 28% (eyebrow leads, body follows cleanly)
 * - Continuous living drift across middle hold
 * - Momentum exit over final 22%
 */
export function computeBeatEnvelope(beat: StoryBeat, t: number): BeatEnvelope {
  const span = Math.max(beat.endT - beat.startT, 1e-5);
  const rawLocal = (t - beat.startT) / span;

  if (rawLocal <= 0) {
    if (beat.visibleAtLoad && t <= beat.startT + 1e-4) {
      return {
        local: 0,
        opacity: 1,
        enterProgress: 1,
        bodyEnterProgress: 1,
        exitProgress: 0,
        active: true,
      };
    }
    return {
      local: 0,
      opacity: 0,
      enterProgress: 0,
      bodyEnterProgress: 0,
      exitProgress: 0,
      active: false,
    };
  }

  if (rawLocal >= 1) {
    if (beat.holdAtEnd) {
      return {
        local: 1,
        opacity: 1,
        enterProgress: 1,
        bodyEnterProgress: 1,
        exitProgress: 0,
        active: true,
      };
    }
    return {
      local: 1,
      opacity: 0,
      enterProgress: 1,
      bodyEnterProgress: 1,
      exitProgress: 1,
      active: false,
    };
  }

  const local = clamp01(rawLocal);
  const enterProgress = beat.visibleAtLoad ? 1 : smoothstep(0.0, 0.28, local);
  const bodyEnterProgress = beat.visibleAtLoad ? 1 : smoothstep(0.07, 0.36, local);
  const exitProgress = beat.holdAtEnd ? 0 : smoothstep(0.78, 1.0, local);
  const opacity = clamp01(enterProgress * (1 - exitProgress));

  return {
    local,
    opacity,
    enterProgress,
    bodyEnterProgress,
    exitProgress,
    active: opacity > 0.002,
  };
}
