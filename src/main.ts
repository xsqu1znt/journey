import '@fontsource-variable/mona-sans/standard.css';
import './styles/main.css';

import { JourneyEngine } from './engine/JourneyEngine.ts';
import { SmoothTimelineController } from './scroll/SmoothTimelineController.ts';
import { StoryOverlay } from './ui/StoryOverlay.ts';

async function bootstrap(): Promise<void> {
  const canvasRoot = document.getElementById('canvas-root');
  const scrollTrack = document.getElementById('scroll-track');

  if (!canvasRoot || !scrollTrack) {
    throw new Error('Journey mount nodes missing from DOM.');
  }

  const timeline = new SmoothTimelineController(scrollTrack);

  const params = new URLSearchParams(window.location.search);
  const initialT = params.get('t');
  if (initialT !== null) {
    const parsed = Number.parseFloat(initialT);
    if (Number.isFinite(parsed)) {
      timeline.seekTo(parsed, true);
    }
  }
  if (params.has('paused')) {
    timeline.toggleAutoCruise(true);
  }

  const overlay = new StoryOverlay({
    onSeekTo: (progress) => timeline.seekTo(progress),
    onToggleCruise: () => {
      timeline.toggleAutoCruise();
    },
    onReplay: () => {
      timeline.seekTo(0);
    },
  });

  const engine = new JourneyEngine(canvasRoot);
  let engineReady = false;

  const handleResize = (): void => {
    timeline.updateDimensions();
    if (engineReady) {
      engine.resize(window.innerWidth, window.innerHeight);
    }
  };

  window.addEventListener('resize', handleResize, { passive: true });
  handleResize();

  let lastFrameMs = performance.now();
  let rafId = 0;

  const frame = (nowMs: number): void => {
    rafId = requestAnimationFrame(frame);

    const rawDt = (nowMs - lastFrameMs) / 1000;
    lastFrameMs = nowMs;

    const state = timeline.tick(rawDt);

    let sunScreenX: number | undefined;
    if (engineReady) {
      engine.update(state);
      sunScreenX = engine.getSunScreenX();
    }

    overlay.update(state, {
      hasInteracted: timeline.hasUserInteracted(),
      hudAwake: timeline.isHudAwake(),
      cruisePaused: timeline.isCruisePaused(),
      sunScreenX,
      engineStatus: engineReady ? engine.getStatus() : undefined,
    });
  };

  // Start rendering title/UI immediately on frame 1 while WebGPU initializes
  rafId = requestAnimationFrame(frame);

  engine
    .init()
    .then(() => {
      engineReady = true;
      engine.resize(window.innerWidth, window.innerHeight);
      document.documentElement.dataset.engineReady = engine.getStatus().backend;
    })
    .catch((err) => {
      console.error('[Journey] Renderer initialization failed:', err);
      document.documentElement.dataset.engineReady = 'error';
    });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      timeline.dispose();
      engine.dispose();
    });
  }
}

void bootstrap();
