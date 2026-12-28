import {
  clamp01,
  computeTelemetry,
  getActAt,
  getAutoCruiseRateAt,
  SCROLL_BUDGET_VH,
  progressAtScroll,
  scrollAtProgress,
  LIFTOFF,
} from '../timeline/acts.ts';
import type { TimelineState } from '../timeline/types.ts';

export interface ScrollControllerOptions {
  /** Spacer height in large viewport height units. */
  scrollHeightVh?: number;
  /** Wheel input scale multiplier (lower = calmer, more deliberate scroll travel). */
  wheelMultiplier?: number;
  /** Critically damped spring omega (rad/s) for silky yet responsive cinema motion. */
  smoothOmega?: number;
}

/**
 * Frame-rate-independent smooth scroll, timeline scrubber, and flight auto-cruise engine.
 */
export class SmoothTimelineController {
  private readonly spacerEl: HTMLElement;
  private scrollHeightVh: number;
  private readonly wheelMultiplier: number;
  private readonly smoothOmega: number;

  private targetProgress = 0;
  private currentProgress = 0;
  private springVelocity = 0;
  private velocity = 0;
  private elapsedTime = 0;

  private userPausedCruise = false;
  private pausedByReverseScrub = false;
  /** Forward autoplay speed in progress per second, 0 while the user drives. */
  private cruiseVelocity = 0;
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
    this.wheelMultiplier = options.wheelMultiplier ?? 0.52;
    this.smoothOmega = options.smoothOmega ?? 5.4;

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
    const measuredHeight = this.spacerEl.getBoundingClientRect().height;
    const vh = Math.max(window.innerHeight, 320);
    const totalHeight =
      measuredHeight > vh ? measuredHeight : Math.round((this.scrollHeightVh / 100) * vh);
    this.maxScrollPx = Math.max(1, totalHeight - vh);
  }

  public seekTo(progress: number, instant = false): void {
    const clamped = clamp01(progress);
    this.targetProgress = clamped;
    this.hasInteracted = true;
    if (instant) {
      this.currentProgress = clamped;
      this.springVelocity = 0;
      this.velocity = 0;
    }
    this.touchVelocityPx = 0;
    if (!instant) this.springVelocity += this.cruiseVelocity;
    this.cruiseVelocity = 0;
    this.pausedByReverseScrub = false;
    // Replaying or returning to the pad starts a fresh flight.
    if (clamped < LIFTOFF) this.userPausedCruise = false;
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
      this.releaseCruise();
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

    // --- Apply touch inertia after finger lift ---
    if (!this.touchActive && Math.abs(this.touchVelocityPx) > 0.5) {
      const deltaScroll = (this.touchVelocityPx * dt) / this.maxScrollPx;
      this.applyUserDelta(deltaScroll);
      this.touchVelocityPx *= Math.exp(-4.8 * dt);
      if (Math.abs(this.touchVelocityPx) <= 0.5) {
        this.touchVelocityPx = 0;
      }
    }

    // --- Hand over between the manual spring and cruise at matching speed ---
    // Cruise moves both positions together, so none of its motion is queued in
    // the spring when the next wheel event, reverse scrub or pause arrives.
    const prevProgress = this.currentProgress;
    const cruiseRate = getAutoCruiseRateAt(this.currentProgress);
    const cruiseAllowed = cruiseRate > 0 && !this.isCruisePaused() && !this.touchActive;
    if (!cruiseAllowed) {
      this.releaseCruise();
    } else if (this.cruiseVelocity === 0) {
      const remaining = this.targetProgress - this.currentProgress;
      if (
        remaining >= 0 &&
        remaining * this.smoothOmega <= cruiseRate &&
        this.springVelocity >= 0 &&
        this.springVelocity <= cruiseRate
      ) {
        this.cruiseVelocity = Math.max(this.springVelocity, 1e-6);
        this.springVelocity = 0;
        this.targetProgress = this.currentProgress;
      }
    }
    if (this.cruiseVelocity > 0) {
      this.cruiseVelocity += (cruiseRate - this.cruiseVelocity) * (1 - Math.exp(-dt / 0.6));
      this.currentProgress = clamp01(this.currentProgress + this.cruiseVelocity * dt);
      this.targetProgress = this.currentProgress;
      this.syncWindowScroll(false);
    }

    // --- Integrate the critically damped manual spring ---
    if (this.reducedMotion) {
      const alpha = 1 - Math.exp(-20 * dt);
      this.currentProgress += (this.targetProgress - this.currentProgress) * alpha;
      this.springVelocity = 0;
    } else {
      const omega = this.smoothOmega;
      const delta = this.currentProgress - this.targetProgress;
      const expTerm = Math.exp(-omega * dt);
      const temp = (this.springVelocity + omega * delta) * dt;
      this.springVelocity = (this.springVelocity - omega * temp) * expTerm;
      this.currentProgress = clamp01(this.targetProgress + (delta + temp) * expTerm);

      if (
        Math.abs(this.targetProgress - this.currentProgress) < 1e-6 &&
        Math.abs(this.springVelocity) < 1e-5
      ) {
        this.currentProgress = this.targetProgress;
        this.springVelocity = 0;
      }
    }

    this.velocity = (this.currentProgress - prevProgress) / dt;

    // --- Smooth pointer parallax ---
    const ptrAlpha = 1 - Math.exp(-4.5 * dt);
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
      autoCruiseActive: this.cruiseVelocity > 0.02 * cruiseRate,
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

  private applyUserDelta(deltaScroll: number): void {
    if (deltaScroll === 0) return;
    this.releaseCruise();
    const scroll = clamp01(scrollAtProgress(this.targetProgress) + deltaScroll);
    this.scrubTo(progressAtScroll(scroll));
    this.syncWindowScroll(false);
  }

  private scrubTo(progress: number): void {
    this.hasInteracted = true;
    if (progress < this.targetProgress) {
      this.pausedByReverseScrub = Math.max(this.currentProgress, this.targetProgress) >= LIFTOFF;
    } else if (progress > this.targetProgress) {
      this.pausedByReverseScrub = false;
    }
    this.targetProgress = progress;
    this.springVelocity += this.cruiseVelocity;
    this.cruiseVelocity = 0;
  }

  // Coast to a stop. A lead of v / omega makes the spring decay exponentially from v without rebound.
  private releaseCruise(): void {
    if (this.cruiseVelocity === 0) return;
    this.springVelocity = this.cruiseVelocity;
    this.targetProgress = clamp01(this.currentProgress + this.cruiseVelocity / this.smoothOmega);
    this.cruiseVelocity = 0;
    this.syncWindowScroll(false);
  }

  private syncWindowScroll(force: boolean): void {
    const desiredY = Math.round(scrollAtProgress(this.targetProgress) * this.maxScrollPx);
    if (!force && Math.abs(desiredY - this.lastSyncedScrollY) < 1) return;
    this.lastSyncedScrollY = desiredY;
    window.scrollTo({ top: desiredY, behavior: 'instant' as ScrollBehavior });
  }

  private readonly onWheel = (e: WheelEvent): void => {
    if (e.ctrlKey) return;
    e.preventDefault();

    let deltaPx = e.deltaY;
    if (e.deltaMode === 1) {
      deltaPx *= 28;
    } else if (e.deltaMode === 2) {
      deltaPx *= window.innerHeight * 0.7;
    }

    // Softly compress fast mousewheel bursts while keeping small trackpad scrolls crisp and exact
    const absPx = Math.abs(deltaPx);
    const shapedPx = Math.sign(deltaPx) * Math.min(absPx, 140 + Math.sqrt(Math.max(0, absPx - 140)) * 5);
    const deltaScroll = (shapedPx * this.wheelMultiplier) / this.maxScrollPx;
    this.applyUserDelta(deltaScroll);
  };

  private readonly onNativeScroll = (): void => {
    const actualY = window.scrollY;
    if (Math.abs(actualY - this.lastSyncedScrollY) < 1) {
      return;
    }
    const nextProgress = progressAtScroll(clamp01(actualY / this.maxScrollPx));
    this.lastSyncedScrollY = actualY;
    this.scrubTo(nextProgress);
  };

  private readonly onResize = (): void => {
    this.updateDimensions();
    this.syncWindowScroll(true);
  };

  private stepProgress(step: number) {
    const from = scrollAtProgress(this.targetProgress);
    const to = scrollAtProgress(clamp01(this.targetProgress + step));
    this.applyUserDelta(to - from);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

    this.wakeHud();

    switch (e.key) {
      case 'ArrowDown':
      case 'j':
        e.preventDefault();
        this.stepProgress(0.01);
        break;
      case 'ArrowUp':
      case 'k':
        e.preventDefault();
        this.stepProgress(-0.01);
        break;
      case 'PageDown':
        e.preventDefault();
        this.stepProgress(0.04);
        break;
      case 'PageUp':
        e.preventDefault();
        this.stepProgress(-0.04);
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
        if (this.currentProgress >= LIFTOFF) {
          this.toggleAutoCruise();
        } else {
          this.stepProgress(0.032);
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
      this.touchVelocityPx = dy * 12;
      this.applyUserDelta((dy * 0.85) / this.maxScrollPx);
    }
  };

  private readonly onTouchEnd = (): void => {
    this.touchActive = false;
  };

  private readonly onReducedMotionChange = (e: MediaQueryListEvent): void => {
    this.reducedMotion = e.matches;
    if (this.reducedMotion) this.cruiseVelocity = 0;
  };
}
