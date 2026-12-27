import {
  ACTS,
  clamp01,
  getHudSilentState,
  lerp,
  rangeProgress,
  SPACE_AUTOCRUISE_START,
} from '../timeline/acts.ts';
import type { EngineStatus, TimelineState } from '../timeline/types.ts';
import { computeBeatEnvelope, STORY_BEATS, type StoryBeat } from './beats.ts';

interface BeatDomHandle {
  beat: StoryBeat;
  root: HTMLElement;
  headlineEl: HTMLElement;
  bodyEl: HTMLElement | null;
  eyebrowEl: HTMLElement | null;
  wasActive: boolean;
}

export interface StoryOverlayCallbacks {
  onSeekTo: (progress: number) => void;
  onToggleCruise: () => void;
  onReplay: () => void;
}

/**
 * Zero-allocation-per-frame DOM storytelling & whisper-quiet HUD controller.
 * Drives beat envelopes, chrome sun-glint tracking, silent-window HUD fading,
 * chapter rail navigation, space auto-cruise pill, and optional ?debug telemetry.
 */
export class StoryOverlay {
  private readonly callbacks: StoryOverlayCallbacks;
  private readonly beats: BeatDomHandle[] = [];

  private readonly scrollCueEl: HTMLElement;
  private readonly replayBtnEl: HTMLButtonElement;
  private readonly telemetryEl: HTMLElement;
  private readonly telClockEl: HTMLElement;
  private readonly telAltEl: HTMLElement;
  private readonly telVelEl: HTMLElement;
  private readonly railEl: HTMLElement;
  private readonly railItems: HTMLButtonElement[] = [];
  private readonly cruiseWrapEl: HTMLElement;
  private readonly cruiseBtnEl: HTMLButtonElement;
  private readonly cruiseLabelEl: HTMLElement;
  private readonly cruiseFillEl: HTMLElement;
  private readonly debugEl: HTMLElement;

  private readonly debugEnabled: boolean;
  private lastClock = '';
  private lastAlt = '';
  private lastVel = '';
  private lastActiveActIdx = -1;
  private lastCruisePaused: boolean | null = null;
  private endDwellSec = 0;
  private replayShown = false;
  private scrollCueHidden = false;

  constructor(callbacks: StoryOverlayCallbacks) {
    this.callbacks = callbacks;

    const beatsLayer = document.getElementById('beats-layer')!;
    this.scrollCueEl = document.getElementById('scroll-cue')!;
    this.replayBtnEl = document.getElementById('replay-btn') as HTMLButtonElement;
    this.telemetryEl = document.getElementById('telemetry-strip')!;
    this.telClockEl = document.getElementById('tel-clock')!;
    this.telAltEl = document.getElementById('tel-alt')!;
    this.telVelEl = document.getElementById('tel-vel')!;
    this.railEl = document.getElementById('chapter-rail')!;
    this.cruiseWrapEl = document.getElementById('cruise-wrap')!;
    this.cruiseBtnEl = document.getElementById('cruise-pill') as HTMLButtonElement;
    this.cruiseLabelEl = document.getElementById('cruise-label')!;
    this.cruiseFillEl = document.getElementById('cruise-fill')!;
    this.debugEl = document.getElementById('debug-hud')!;

    this.debugEnabled =
      typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug');
    if (this.debugEnabled) {
      this.debugEl.hidden = false;
    }

    this.mountBeats(beatsLayer);
    this.mountChapterRail();
    this.bindControls();
  }

  private mountBeats(container: HTMLElement): void {
    const frag = document.createDocumentFragment();

    for (let i = 0; i < STORY_BEATS.length; i++) {
      const beat = STORY_BEATS[i];
      const article = document.createElement('article');
      article.className = `story-beat story-beat--${beat.position}`;
      article.dataset.beat = beat.id;

      let eyebrowEl: HTMLElement | null = null;
      if (beat.eyebrow) {
        eyebrowEl = document.createElement('p');
        eyebrowEl.className = 'beat-eyebrow';
        eyebrowEl.textContent = beat.eyebrow;
        article.appendChild(eyebrowEl);
      }

      const headlineWrap = document.createElement('div');
      headlineWrap.className = 'beat-headline-wrap';

      const heading = document.createElement(beat.isTitle ? 'h1' : 'h2');
      heading.className = beat.isTitle ? 'beat-title' : 'beat-headline';
      if (beat.isChromeHeader) {
        heading.classList.add('chrome');
      }
      heading.style.maxWidth = `${beat.maxWidthCh}ch`;

      if (beat.entranceStyle === 'mask-rise') {
        const span = document.createElement('span');
        span.className = 'beat-mask-line';
        span.textContent = beat.headline;
        heading.appendChild(span);
      } else {
        heading.textContent = beat.headline;
      }

      headlineWrap.appendChild(heading);
      article.appendChild(headlineWrap);

      let bodyEl: HTMLElement | null = null;
      if (beat.body) {
        bodyEl = document.createElement('p');
        bodyEl.className = 'beat-body';
        if (beat.entranceStyle === 'mask-rise') {
          const span = document.createElement('span');
          span.className = 'beat-mask-line';
          span.textContent = beat.body;
          bodyEl.appendChild(span);
        } else {
          bodyEl.textContent = beat.body;
        }
        article.appendChild(bodyEl);
      }

      frag.appendChild(article);
      this.beats.push({
        beat,
        root: article,
        headlineEl: heading,
        bodyEl,
        eyebrowEl,
        wasActive: false,
      });
    }

    container.appendChild(frag);
  }

  private mountChapterRail(): void {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < ACTS.length; i++) {
      const act = ACTS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rail-item';
      btn.setAttribute('aria-label', act.label);

      const label = document.createElement('span');
      label.className = 'rail-label';
      label.textContent = act.label;

      const tick = document.createElement('span');
      tick.className = 'rail-tick';
      tick.setAttribute('aria-hidden', 'true');

      btn.appendChild(label);
      btn.appendChild(tick);

      const targetT = act.start === 0 ? 0 : act.start + 0.004;
      btn.addEventListener('click', () => {
        this.callbacks.onSeekTo(targetT);
      });

      this.railItems.push(btn);
      frag.appendChild(btn);
    }
    this.railEl.appendChild(frag);
  }

  private bindControls(): void {
    this.cruiseBtnEl.addEventListener('click', () => {
      this.callbacks.onToggleCruise();
    });

    this.replayBtnEl.addEventListener('click', () => {
      this.callbacks.onReplay();
    });
  }

  public update(
    state: TimelineState,
    options: {
      hasInteracted: boolean;
      hudAwake: boolean;
      cruisePaused: boolean;
      sunScreenX?: number;
      engineStatus?: EngineStatus;
    },
  ): void {
    const t = state.progress;

    // 1. Dynamic sun-tracking chrome glint (subtle specular shift tied to scene light)
    this.updateChromeLighting(t, state.pointerX, options.sunScreenX);

    // 2. Story beats driven purely by timeline `t` (fully reversible on scrub)
    for (let i = 0; i < this.beats.length; i++) {
      const handle = this.beats[i];
      const env = computeBeatEnvelope(handle.beat, t);

      if (!env.active) {
        if (handle.wasActive) {
          handle.root.classList.remove('is-active');
          handle.root.style.opacity = '0';
          handle.wasActive = false;
        }
        continue;
      }

      if (!handle.wasActive) {
        handle.root.classList.add('is-active');
        handle.wasActive = true;
      }

      handle.root.style.opacity = env.opacity.toFixed(4);

      if (handle.beat.entranceStyle === 'mask-rise' && !state.reducedMotion) {
        const risePx = (1 - env.enterProgress) * 12;
        handle.root.style.setProperty('--rise-y', `${risePx.toFixed(2)}px`);
      } else if (handle.beat.entranceStyle === 'exposure' && !state.reducedMotion) {
        const brightness = lerp(0.4, 1.0, env.enterProgress);
        handle.headlineEl.style.filter =
          brightness < 0.995 ? `brightness(${brightness.toFixed(3)})` : '';
      }
    }

    // 3. Initial scroll cue — vanishes after first interaction or movement
    if (!this.scrollCueHidden && (options.hasInteracted || t > 0.008)) {
      this.scrollCueHidden = true;
      this.scrollCueEl.classList.add('is-hidden');
    }

    // 4. "Fly it again" appears cleanly 2.0s after arriving at t = 1.0
    if (t >= 0.997) {
      this.endDwellSec += state.dt;
      if (this.endDwellSec >= 2.0 && !this.replayShown) {
        this.replayShown = true;
        this.replayBtnEl.hidden = false;
        requestAnimationFrame(() => this.replayBtnEl.classList.add('is-visible'));
      }
    } else {
      this.endDwellSec = 0;
      if (this.replayShown) {
        this.replayShown = false;
        this.replayBtnEl.classList.remove('is-visible');
        this.replayBtnEl.hidden = true;
      }
    }

    // 5. Whisper-quiet HUD with silent window suppression & 2.5s interaction wake
    const silentState = getHudSilentState(t);
    const suppressHud = silentState === 'hidden' && !options.hudAwake;

    // Telemetry strip (visible from t >= 0.19)
    const showTelemetry = t >= 0.19 && !suppressHud;
    const clockOnly = silentState === 'clock-only' && !options.hudAwake;
    this.telemetryEl.classList.toggle('is-visible', showTelemetry);
    this.telemetryEl.classList.toggle('is-clock-only', clockOnly);

    if (showTelemetry) {
      const tel = state.telemetry;
      if (tel.missionClock !== this.lastClock) {
        this.lastClock = tel.missionClock;
        this.telClockEl.textContent = tel.missionClock;
      }
      if (tel.altitudeText !== this.lastAlt) {
        this.lastAlt = tel.altitudeText;
        this.telAltEl.textContent = tel.altitudeText;
      }
      if (tel.velocityText !== this.lastVel) {
        this.lastVel = tel.velocityText;
        this.telVelEl.textContent = tel.velocityText;
      }
    }

    // Right-edge chapter rail (quietly visible once scrolled past title or on wake, suppressed in silent windows)
    const showRail = (t > 0.03 || options.hudAwake) && !suppressHud;
    this.railEl.classList.toggle('is-visible', showRail);
    this.railEl.classList.toggle('is-hidden-silent', suppressHud);

    if (state.act.index !== this.lastActiveActIdx) {
      if (this.lastActiveActIdx >= 0) {
        this.railItems[this.lastActiveActIdx]?.classList.remove('is-active');
      }
      this.railItems[state.act.index]?.classList.add('is-active');
      this.lastActiveActIdx = state.act.index;
    }

    // Bottom-right space auto-cruise pill (appears at t >= 0.58)
    const inSpace = t >= SPACE_AUTOCRUISE_START && t < 0.999;
    const showCruise = inSpace && !suppressHud;
    this.cruiseWrapEl.classList.toggle('is-visible', showCruise);

    if (inSpace) {
      const spaceProgress = rangeProgress(t, SPACE_AUTOCRUISE_START, 1.0);
      this.cruiseFillEl.style.transform = `scaleX(${spaceProgress.toFixed(4)})`;

      if (this.lastCruisePaused !== options.cruisePaused) {
        this.lastCruisePaused = options.cruisePaused;
        this.cruiseLabelEl.textContent = options.cruisePaused ? 'Resume' : 'Pause';
        this.cruiseBtnEl.setAttribute('aria-pressed', options.cruisePaused ? 'true' : 'false');
      }
    }

    // 6. Optional ?debug overlay
    if (this.debugEnabled && options.engineStatus) {
      const st = options.engineStatus;
      this.debugEl.textContent = `${st.backend.toUpperCase()}・${Math.round(st.fps)} FPS・${st.qualityTier}・t=${t.toFixed(4)}・${state.act.id}`;
    }
  }

  private updateChromeLighting(t: number, pointerX: number, sunScreenX?: number): void {
    // Project scene sun X (0..100%) with subtle pointer parallax so chrome headers share the scene's light
    let sunX = 50;
    let glint = 'rgb(127 166 217 / 0.24)'; // subtle twilight blue default

    if (typeof sunScreenX === 'number' && Number.isFinite(sunScreenX)) {
      sunX = clamp01(sunScreenX) * 100;
    } else if (t < 0.1) {
      sunX = 50 + pointerX * 8 + t * 140;
    } else if (t < 0.74) {
      // Earthrise: sunlit Earth limb & grazing terminator sun on the right-lower quadrant
      sunX = 64 + pointerX * 7 + (t - 0.63) * 120;
      glint = 'rgb(127 166 217 / 0.30)';
    } else {
      // Finale: distant backlit star near center-upper
      sunX = 52 + pointerX * 6 + (t - 0.96) * 90;
      glint = 'rgb(255 180 107 / 0.24)';
    }

    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--sun-x', `${sunX.toFixed(1)}%`);
    rootStyle.setProperty('--glint', glint);
  }
}
