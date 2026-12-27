import {
  clamp01,
  computeTelemetry,
  getActAt,
  getAutoCruiseRateAt,
  SCROLL_BUDGET_VH,
  SPACE_AUTOCRUISE_START,
} from '../timeline/acts.ts';
import type { TimelineState } from '../timeline/types.ts';

export interface ScrollControllerOptions {
  /** Total virtual scroll travel in lvh multiples (default 2000lvh). */
  scrollHeightVh?: number;
  /** Smoothing stiffness while actively scrolling (higher = tighter). */
  activeStiffness?: number;
  /** Smoothing stiffness while gliding/settling (lower = silkier). */
  settleStiffness?: number;
}

/**
 * Frame-rate-independent smooth scroll, timeline scrubber, and space-flight auto-cruise engine.
 *
 * - Responsive yet velvety exponential damping tuned for 144Hz displays.
 * - Uses `lvh` height so mobile browser chrome never shifts normalized scroll progress.
 * - Space auto-cruise engages smoothly over 1.8s at t = 0.58 (and releases over 0.6s).
 * - Scrolling forward adds smoothly to cruise (and re-engages cruise if paused by a reverse scrub).
 * - Scrolling backward pauses cruise so it never fights the user while inspecting a frame.
 * - `Space` or the HUD pill explicitly toggles Pause / Resume.
 */
export class SmoothTimelineController {
  private readonly spacerEl: HTMLElement;
  private scrollHeightVh: number;
  private readonly activeStiffness: number;
  private readonly settleStiffness: number;

  private targetProgress = 0;
  private currentProgress = 0;
  private velocity = 0;
  private elapsedTime = 0;

  private inputActivity = 0;
  private userPausedCruise = false;
  private pausedByReverseScrub = false;
  private cruiseEase = 0;
  private hasInteracted = false;

  // HUD interaction wake timer (2.5s after pointer/touch/focus)
  private hudWakeTimer = 0;

  private pointerTargetX = 0;
  private pointerTargetY = 0;
  private pointerX = 0;
  private pointerY = 0;

  private lastSyncedScrollY = -1;
  private maxScrollPx = 1;

  // Touch state
  private touchActive = false;
  private lastTouchY = 0;
  private touchVelocityPx = 0;

  // Reduced motion
  private reducedMotion = false;
  private reducedMotionMedia: MediaQueryList | null = null;

  private disposed = false;

  constructor(spacerEl: HTMLElement, options: ScrollControllerOptions = {}) {
    this.spacerEl = spacerEl;
    this.scrollHeightVh = options.scrollHeightVh ?? SCROLL_BUDGET_VH;
    this.activeStiffness = options.activeStiffness ?? 13.5;
    this.settleStiffness = options.settleStiffness ?? 8.2;

    if (typeof window !== 'undefined' && window.matchMedia) {
      this.reducedMotionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = this.reducedMotionMedia.matches;
      this.reducedMotionMedia.addEventListener('change', this.onReducedMotionChange);
    }

    this.updateDimensions();
    this.bindEvents();
  }

  public updateDimensions(): void {
    this.spacerEl.style.height = `${this.scrollHeightVh}lvh`;
    // Measure rendered height so maxScrollPx matches CSS lvh accurately
    const measuredHeight = this.spacerEl.getBoundingClientRect().height;
    const vh = Math.max(window.innerHeight, 320);
    const totalHeight = measuredHeight > vh ? measuredHeight : Math.round((this.scrollHeightVh / 100) * vh);
    this.maxScrollPx = Math.max(1, totalHeight - vh);
  }

  public seekTo(progress: number, instant = false): void {
    const clamped = clamp01(progress);
    this.targetProgress = clamped;
    this.hasInteracted = true;
    if (instant) {
      this.currentProgress = clamped;
      this.velocity = 0;
    }
    this.inputActivity = 1;
    // Seeking to start resets cruise pauses cleanly
    if (clamped < SPACE_AUTOCRUISE_START) {
      this.pausedByReverseScrub = false;
      this.userPausedCruise = false;
    } else {
      // Jumping into a space chapter allows cruise unless explicitly paused
      this.pausedByReverseScrub = false;
    }
    if (!instant) {
      this.wakeHud();
    }
    this.syncWindowScroll(true);
  }

  public toggleAutoCruise(silent = false): boolean {
    const currentlyPaused = this.userPausedCruise || this.pausedByReverseScrub;
    if (currentlyPaused) {
      this.userPausedCruise = false;
      this.pausedByReverseScrub = false;
    } else {
      this.userPausedCruise = true;
    }
    if (!silent) {
      this.wakeHud();
    }
    return !(this.userPausedCruise || this.pausedByReverseScrub);
  }

  public isCruisePaused(): boolean {
    return this.userPausedCruise || this.pausedByReverseScrub || this.reducedMotion;
  }

  public hasUserInteracted(): boolean {
    return this.hasInteracted;
  }

  public isHudAwake(): boolean {
    return this.hudWakeTimer > 0;
  }

  public wakeHud(): void {
    this.hudWakeTimer = 2.5;
  }

  public tick(rawDt: number): TimelineState {
    const dt = Math.min(Math.max(rawDt, 0.0005), 0.05);
    this.elapsedTime += dt;

    if (this.hudWakeTimer > 0) {
      this.hudWakeTimer = Math.max(0, this.hudWakeTimer - dt);
    }

    // Touch inertia after finger lift
    if (!this.touchActive && Math.abs(this.touchVelocityPx) > 0.5) {
      const deltaProgress = (this.touchVelocityPx * dt) / this.maxScrollPx;
      this.applyUserDelta(deltaProgress);
      this.touchVelocityPx *= Math.exp(-6.5 * dt);
      if (Math.abs(this.touchVelocityPx) <= 0.5) {
        this.touchVelocityPx = 0;
      }
    }

    // Decay user input activity
    this.inputActivity *= Math.exp(-5.0 * dt);

    // Space-flight auto-cruise logic (1.8s time-based ease-in, 0.6s ease-out)
    const inSpaceRegime = this.currentProgress >= SPACE_AUTOCRUISE_START && this.targetProgress >= SPACE_AUTOCRUISE_START - 0.001;
    const baseCruiseRate = getAutoCruiseRateAt(this.currentProgress);

    const wantsCruise =
      inSpaceRegime &&
      baseCruiseRate > 0 &&
      !this.userPausedCruise &&
      !this.pausedByReverseScrub &&
      !this.reducedMotion &&
      !this.touchActive &&
      this.targetProgress < 1.0;

    if (wantsCruise) {
      this.cruiseEase = Math.min(1, this.cruiseEase + dt / 1.8);
    } else {
      this.cruiseEase = Math.max(0, this.cruiseEase - dt / 0.6);
    }

    // Smooth cubic ease on the wall-clock cruise envelope
    const easedEnvelope = this.cruiseEase * this.cruiseEase * (3 - 2 * this.cruiseEase);

    if (easedEnvelope > 0.0001 && baseCruiseRate > 0) {
      const cruiseStep = baseCruiseRate * easedEnvelope * dt;
      this.targetProgress = clamp01(this.targetProgress + cruiseStep);
      this.syncWindowScroll(false);
    }

    // Frame-rate independent critically-responsive exponential smoothing
    const prevProgress = this.currentProgress;
    const stiffness = this.reducedMotion
      ? 24
      : this.settleStiffness + (this.activeStiffness - this.settleStiffness) * this.inputActivity;
    const alpha = 1 - Math.exp(-stiffness * dt);

    this.currentProgress += (this.targetProgress - this.currentProgress) * alpha;
    if (Math.abs(this.targetProgress - this.currentProgress) < 1e-6) {
      this.currentProgress = this.targetProgress;
    }

    this.velocity = (this.currentProgress - prevProgress) / dt;

    // Smooth pointer parallax
    const ptrAlpha = 1 - Math.exp(-7.0 * dt);
    const ptrScale = this.reducedMotion ? 0 : 1;
    this.pointerX += (this.pointerTargetX * ptrScale - this.pointerX) * ptrAlpha;
    this.pointerY += (this.pointerTargetY * ptrScale - this.pointerY) * ptrAlpha;

    const { act, local } = getActAt(this.currentProgress);
    const telemetry = computeTelemetry(this.currentProgress);

    return {
      progress: this.currentProgress,
      targetProgress: this.targetProgress,
      velocity: this.velocity,
      time: this.elapsedTime,
      dt,
      act,
      actLocal: local,
      pointerX: this.pointerX,
      pointerY: this.pointerY,
      autoCruiseActive: wantsCruise && easedEnvelope > 0.02,
      autoCruisePausedByUser: this.userPausedCruise || this.pausedByReverseScrub,
      telemetry,
      reducedMotion: this.reducedMotion,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('scroll', this.onNativeScroll);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('focusin', this.onFocusIn);
    window.removeEventListener('touchstart', this.onTouchStart);
    window.removeEventListener('touchmove', this.onTouchMove);
    window.removeEventListener('touchend', this.onTouchEnd);
    window.removeEventListener('touchcancel', this.onTouchEnd);
    this.reducedMotionMedia?.removeEventListener('change', this.onReducedMotionChange);
  }

  private bindEvents(): void {
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('scroll', this.onNativeScroll, { passive: true });
    window.addEventListener('resize', this.onResize, { passive: true });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    window.addEventListener('focusin', this.onFocusIn);
    window.addEventListener('touchstart', this.onTouchStart, { passive: true });
    window.addEventListener('touchmove', this.onTouchMove, { passive: false });
    window.addEventListener('touchend', this.onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', this.onTouchEnd, { passive: true });
  }

  private applyUserDelta(deltaProgress: number): void {
    if (deltaProgress === 0) return;
    this.hasInteracted = true;
    this.targetProgress = clamp01(this.targetProgress + deltaProgress);
    this.inputActivity = 1;

    // Scrolling backward pauses cruise so it never fights the user while inspecting a frame.
    // Scrolling forward while paused by a backward scrub smoothly re-engages cruise (unless explicitly paused via Space/button).
    if (deltaProgress < 0) {
      if (this.currentProgress >= SPACE_AUTOCRUISE_START || this.targetProgress >= SPACE_AUTOCRUISE_START) {
        this.pausedByReverseScrub = true;
      }
    } else if (deltaProgress > 0) {
      if (this.pausedByReverseScrub && !this.userPausedCruise) {
        this.pausedByReverseScrub = false;
      }
    }

    this.syncWindowScroll(false);
  }

  private syncWindowScroll(force: boolean): void {
    const desiredY = Math.round(this.targetProgress * this.maxScrollPx);
    if (!force && Math.abs(desiredY - this.lastSyncedScrollY) < 1) return;
    this.lastSyncedScrollY = desiredY;
    window.scrollTo({ top: desiredY, behavior: 'instant' as ScrollBehavior });
  }

  private readonly onWheel = (e: WheelEvent): void => {
    if (e.ctrlKey) return;
    e.preventDefault();

    let deltaPx = e.deltaY;
    if (e.deltaMode === 1) {
      deltaPx *= 32;
    } else if (e.deltaMode === 2) {
      deltaPx *= window.innerHeight * 0.85;
    }

    const clampedPx = Math.sign(deltaPx) * Math.min(Math.abs(deltaPx), 260);
    const deltaProgress = (clampedPx * 1.05) / this.maxScrollPx;
    this.applyUserDelta(deltaProgress);
  };

  private readonly onNativeScroll = (): void => {
    const actualY = window.scrollY;
    if (Math.abs(actualY - this.lastSyncedScrollY) <= 2) {
      return;
    }
    const nextProgress = clamp01(actualY / this.maxScrollPx);
    const delta = nextProgress - this.targetProgress;
    this.hasInteracted = true;
    this.lastSyncedScrollY = actualY;
    this.targetProgress = nextProgress;
    this.inputActivity = 1;
    if (delta < 0 && nextProgress >= SPACE_AUTOCRUISE_START) {
      this.pausedByReverseScrub = true;
    }
  };

  private readonly onResize = (): void => {
    this.updateDimensions();
    this.syncWindowScroll(true);
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

    this.wakeHud();

    switch (e.key) {
      case 'ArrowDown':
      case 'j':
        e.preventDefault();
        this.applyUserDelta(0.015);
        break;
      case 'ArrowUp':
      case 'k':
        e.preventDefault();
        this.applyUserDelta(-0.015);
        break;
      case 'PageDown':
        e.preventDefault();
        this.applyUserDelta(0.055);
        break;
      case 'PageUp':
        e.preventDefault();
        this.applyUserDelta(-0.055);
        break;
      case 'Home':
        e.preventDefault();
        this.seekTo(0);
        break;
      case 'End':
        e.preventDefault();
        this.seekTo(1);
        break;
      case ' ':
        if (target?.tagName === 'BUTTON') return;
        e.preventDefault();
        if (this.currentProgress >= SPACE_AUTOCRUISE_START) {
          this.toggleAutoCruise();
        } else {
          this.applyUserDelta(0.045);
        }
        break;
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const w = Math.max(window.innerWidth, 1);
    const h = Math.max(window.innerHeight, 1);
    this.pointerTargetX = (e.clientX / w) * 2 - 1;
    this.pointerTargetY = (e.clientY / h) * 2 - 1;
    this.wakeHud();
  };

  private readonly onFocusIn = (): void => {
    this.wakeHud();
  };

  private readonly onTouchStart = (e: TouchEvent): void => {
    if (e.touches.length !== 1) return;
    this.touchActive = true;
    this.lastTouchY = e.touches[0].clientY;
    this.touchVelocityPx = 0;
    this.wakeHud();
  };

  private readonly onTouchMove = (e: TouchEvent): void => {
    if (!this.touchActive || e.touches.length !== 1) return;
    const currentY = e.touches[0].clientY;
    const dy = this.lastTouchY - currentY;
    this.lastTouchY = currentY;
    if (Math.abs(dy) > 0) {
      e.preventDefault();
      this.touchVelocityPx = dy * 18;
      this.applyUserDelta((dy * 1.25) / this.maxScrollPx);
    }
  };

  private readonly onTouchEnd = (): void => {
    this.touchActive = false;
  };

  private readonly onReducedMotionChange = (e: MediaQueryListEvent): void => {
    this.reducedMotion = e.matches;
  };
}
