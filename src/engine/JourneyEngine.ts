import {
  ACESFilmicToneMapping, Color, DirectionalLight, GPUTimer, Group, HemisphereLight, Mesh, MeshStandardNodeMaterial,
  PCFShadowMap, Quaternion, Scene, Sprite, Vector3, Vector4, WebGPUBackend, WebGPURenderer, type BufferGeometry, type Material,
} from 'three/webgpu';
import { smoothstep as ease } from '../timeline/acts.ts';
import type { EngineStatus, TimelineState } from '../timeline/types.ts';
import { CameraRig } from '../scene/CameraRig.ts';
import {
  EARTH, FAR_SUN, STAR, flightPitchRad, moonPosition, sampleAscentDisplacement, SUN,
} from '../scene/flightPath.ts';
import { LaunchPadModel } from '../scene/models/LaunchPadModel.ts';
import { RocketModel } from '../scene/models/RocketModel.ts';
import { CelestialBodies } from '../scene/models/CelestialBodies.ts';
import { Starfield } from '../scene/effects/Starfield.ts';
import { PlumeAndSmoke } from '../scene/effects/PlumeAndSmoke.ts';
import { SpaceJellyfish } from '../scene/effects/SpaceJellyfish.ts';
import { turbulence } from '../scene/effects/noise.ts';
import { makeEnvironment } from './envMap.ts';
import { PostProcessing } from './postProcessing.ts';

class Flight {
  readonly rig = new CameraRig();
  readonly scene = new Scene();
  readonly map = turbulence();
  readonly pad = new LaunchPadModel(this.map);
  readonly rocket = new RocketModel(this.map);
  readonly sky = new Starfield(this.map);
  readonly planets = new CelestialBodies(this.map);
  readonly air = new Group();
  readonly plume = new PlumeAndSmoke(this.rocket, this.pad.root, this.air, this.map);
  readonly veil = new SpaceJellyfish(this.map);
  readonly sun = new DirectionalLight(0xffdeb8, 3.4);
  readonly source = new Vector3();
  readonly occluders: [Vector4, Vector4, Vector4] = [new Vector4(), new Vector4(), new Vector4()];
  readonly rim = new DirectionalLight(0x9fcfff, 4.1);
  readonly fill = new HemisphereLight(0x9cb9ef, 0x4b566e, 0.13);
  readonly environment: ReturnType<typeof makeEnvironment>;
  private readonly ascentPos = new Vector3();
  private readonly earthDir = new Vector3(0, -1, 0);
  private readonly moonDir = new Vector3(0, -1, 0);
  private readonly starDir = new Vector3();
  private readonly reflection = new Quaternion();
  private readonly skyRotation = new Quaternion();
  private readonly sunDir = new Vector3().copy(SUN);
  private readonly sourceView = new Vector3();
  private readonly farRim = new Vector3(-0.585, 0.29, 0.315)
    .applyAxisAngle(new Vector3(0, 0, 1), flightPitchRad(1))
    .normalize();
  private readonly padSunColor = new Color(0xffdeb8);
  private readonly spaceSunColor = new Color(0xfff5e8);
  private readonly padRimColor = new Color(0x9fcfff);
  private readonly earthRimColor = new Color(0x5eb2ff);
  private readonly moonRimColor = new Color(0xd8dde6);
  private readonly beyondRimColor = new Color(0xaed8e8);

  constructor(renderer: WebGPURenderer) {
    this.environment = makeEnvironment(renderer);
    this.scene.environment = this.environment.texture;
    this.scene.add(
      this.sky.root, this.pad.root, this.pad.lights, this.rocket.root, this.air, this.planets.root,
      this.sun, this.sun.target, this.rim, this.fill,
    );
    this.rocket.booster.add(this.veil.root);

    // --- Restrict shadow casters and the normal prepass to physical surfaces ---
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(renderer.backend instanceof WebGPUBackend ? 2048 : 1024);
    this.sun.shadow.radius = 1.45;
    for (const root of [this.rocket.root, this.pad.root]) {
      root.traverse(part => {
        if (!(part instanceof Mesh)) return;
        if (root === this.pad.root && part.material.depthWrite) part.layers.enable(1);
        if (!(part.material instanceof MeshStandardNodeMaterial)) return;
        part.receiveShadow = true;
        part.castShadow = !part.material.transparent;
        if (part.castShadow) part.layers.enable(1);
        if (root === this.rocket.root) part.material.envNode = this.environment.node;
      });
    }
  }

  lightSurfaces(p: number) {
    // --- Compute real Earth and Moon bounce directions from the vehicle's inertial position ---
    this.earthDir.subVectors(EARTH, this.ascentPos).normalize();
    moonPosition(p, this.moonDir).sub(this.ascentPos).normalize();

    const dawn = ease(0.33, 0.477, p);
    const space = ease(0.46, 0.56, p);
    const orbit = ease(0.46, 0.624, p);
    const lunar = ease(0.735, 0.785, p);
    const beyond = ease(0.895, 0.930, p);
    const earthBounce = ease(0.50, 0.60, p) * (1 - lunar);
    const moonBounce = lunar * (1 - beyond);

    // --- Aim the probe key from the ship toward the same star that lights the planet ---
    this.starDir.subVectors(STAR, this.ascentPos).normalize();
    this.sunDir.copy(SUN).lerp(this.starDir, beyond).normalize();

    // --- Track the vehicle with a tight shadow frustum as stages separate and wings deploy ---
    const shadow = this.sun.shadow;
    const span = 43 - 31 * ease(0.52, 0.581, p) - 1.5 * ease(0.864, 0.922, p);
    const camera = shadow.camera;
    camera.left = camera.bottom = -span;
    camera.right = camera.top = span;
    camera.near = 1;
    camera.far = 4 * span;
    camera.updateProjectionMatrix();
    shadow.normalBias = 1.05 * span / shadow.mapSize.x;
    shadow.bias = -0.0001;
    shadow.autoUpdate = this.rocket.root.visible || this.pad.root.visible;
    shadow.radius = 1.45 - 0.45 * space;

    this.sun.target.position.set(0, 0, 0);
    this.sun.target.updateMatrixWorld();
    this.sun.position.copy(this.sunDir).multiplyScalar(2 * span);

    // --- Carve high-contrast orbital key/dark/rim lighting with bounce from the active body ---
    this.sun.color.copy(this.padSunColor).lerp(this.spaceSunColor, space);
    this.sun.intensity = (0.34 + 4.35 * dawn - 0.55 * beyond) * (1 + 0.42 * space);

    this.rim.position
      .set(-0.81, 0.43 - 0.62 * orbit, -0.67).normalize()
      .lerp(this.earthDir, earthBounce)
      .lerp(this.moonDir, moonBounce)
      .lerp(this.farRim, beyond)
      .normalize();
    this.rim.color
      .copy(this.padRimColor)
      .lerp(this.earthRimColor, earthBounce)
      .lerp(this.moonRimColor, moonBounce)
      .lerp(this.beyondRimColor, beyond);
    const rimBase = 1.25 + 1.74 * dawn - 1.14 * lunar + 0.45 * beyond;
    this.rim.intensity = rimBase * (1 - 0.82 * space) + 0.24 * moonBounce + 0.34 * beyond;

    this.fill.intensity = (0.105 + 0.105 * dawn - 0.17 * lunar + 0.05 * beyond) * (1 - 0.94 * space);

    // --- Rotate the planet/moon IBL so Earth and Moon reflections always come from their true side ---
    const earthAngle = Math.atan2(this.earthDir.x, -this.earthDir.y);
    let moonAngle = Math.atan2(this.moonDir.x, -this.moonDir.y);
    if (this.moonDir.y > 0 && this.moonDir.x > 0) moonAngle -= Math.PI * 2;
    const bodyAngle = earthAngle * (1 - lunar) + moonAngle * lunar;
    this.scene.environmentRotation.set(0, 0, bodyAngle * (1 - beyond) - Math.PI * beyond);
    if (beyond > 0) {
      this.reflection.setFromUnitVectors(FAR_SUN, this.starDir).slerp(this.skyRotation.identity(), 1 - beyond);
      this.skyRotation.setFromEuler(this.scene.environmentRotation);
      this.scene.environmentRotation.setFromQuaternion(this.skyRotation.premultiply(this.reflection));
    }
    const envBase = 0.36 + 0.48 * dawn + 0.39 * orbit - 0.62 * lunar - 0.16 * beyond;
    this.scene.environmentIntensity = envBase * (1 - 0.34 * earthBounce) + 0.34 * beyond;

    this.rocket.sunlight.value.copy(this.sunDir);
    this.rocket.irradiance.value = this.sun.intensity / 6.2;
    this.environment.update(p);

    // --- Project the inertial sun, or the visible destination star on approach ---
    const view = this.rig.camera;
    const useStar = this.planets.root.visible && this.planets.star.visible;
    if (useStar) {
      this.planets.star.getWorldPosition(this.source);
    } else {
      // Place SUN past every compressed body limit (max 4400) so foreground planets occlude it.
      this.source.copy(this.sunDir).multiplyScalar(4500).add(view.position);
    }
    this.sourceView.copy(this.source).applyMatrix4(view.matrixWorldInverse);
    if (this.sourceView.z >= -view.near) {
      // Reject sources behind the camera so sun shafts never appear antipodally.
      this.planets.occluders(view, 0, this.occluders);
      this.source.set(0, 0, 2);
      return;
    }
    this.planets.occluders(view, this.source.distanceTo(view.position), this.occluders);
    this.source.project(view);
  }

  update(state: TimelineState) {
    const p = state.progress;

    // --- Lock camera, targets and flight axis to the same timeline sample ---
    this.rig.update(state);
    const aim = this.rig.path[5];

    // --- Share one inertial displacement from launch through arrival ---
    sampleAscentDisplacement(p, this.ascentPos);
    this.planets.update(state, this.rig, this.ascentPos);
    this.rocket.update(p, aim);
    this.pad.update(state, aim, this.ascentPos, this.rocket.axis);
    this.sky.update(state, this.rig.camera, this.ascentPos);
    this.plume.update(state, aim, this.ascentPos, this.rocket.axis);
    this.veil.update(state);
  }

  dispose() {
    const materials = new Set<Material>();
    const geometries = new Set<BufferGeometry>();
    this.scene.traverse(object => {
      if (object instanceof Mesh || object instanceof Sprite) {
        geometries.add(object.geometry);
        if (Array.isArray(object.material)) object.material.forEach(mat => materials.add(mat));
        else materials.add(object.material);
      }
    });
    for (const material of materials) material.dispose();
    for (const geometry of geometries) geometry.dispose();
    this.planets.maps.dispose();
    this.sun.shadow.dispose();
    this.scene.environment = null;
    this.environment.dispose();
    this.map.dispose();
    this.scene.clear();
  }
}

export class JourneyEngine {
  private renderer?: WebGPURenderer;
  private flight?: Flight;
  private post?: PostProcessing;
  private disposed = false;
  private status: EngineStatus = { backend: 'webgl', fps: 0, qualityTier: 'ultra' };
  private quality = 0;
  private readonly intervals: number[] = [];
  private timer?: GPUTimer;
  private readonly gpuTimes: number[] = [];
  private previousProgress = NaN;
  private pressure = 0;
  private sunScreenX?: number;
  private mapsReady?: Promise<void[]>;
  private warmStage = 0;

  constructor(private container: HTMLElement) {}

  async init(): Promise<EngineStatus> {
    if (this.disposed) throw new Error('JourneyEngine has been disposed');
    const renderer = new WebGPURenderer({
      antialias: false, powerPreference: 'high-performance', forceWebGL: !('gpu' in navigator),
    });
    await renderer.init();
    if (this.disposed) {
      renderer.dispose();
      return this.status;
    }
    // --- Configure the backend before creating render targets ---
    this.renderer = renderer;
    const isWebGPU = renderer.backend instanceof WebGPUBackend;
    if (isWebGPU && renderer.hasFeature('timestamp-query')) this.timer = new GPUTimer(renderer);
    this.status.backend = isWebGPU ? 'webgpu' : 'webgl';
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.domElement.setAttribute('aria-hidden', 'true');
    this.container.appendChild(renderer.domElement);

    // --- Build the scene, await NASA maps on planet deep links, and set full resolution ---
    const flight = this.flight = new Flight(renderer);
    const initial = Number.parseFloat(new URLSearchParams(location.search).get('t') ?? '0');
    if (initial >= 0.435 && initial < 0.925) {
      this.mapsReady = flight.planets.maps.load(renderer);
      await this.mapsReady;
    }
    if (this.disposed) return this.status;
    flight.rig.camera.coordinateSystem = renderer.coordinateSystem;
    this.resize(this.container.clientWidth || window.innerWidth, this.container.clientHeight || window.innerHeight);
    this.post = new PostProcessing(renderer, flight.scene, flight.rig.camera);
    return this.status;
  }

  private async warm() {
    if (!this.flight || !this.post || !this.renderer || this.disposed) return;
    const flight = this.flight, post = this.post, renderer = this.renderer;
    // Start fetching NASA textures once the first frame has painted so startup stays uncontended.
    const maps = this.mapsReady ?? (this.mapsReady = flight.planets.maps.load(renderer));
    const { procedural, textured } = flight.planets.warmGroups();
    // Phase 1: compile vehicle, pad, plumes and procedural exoplanet asynchronously via WebGPU.
    await post.warmAsync(
      [flight.pad.root, flight.rocket.root, flight.air, flight.veil.root, ...procedural],
      textured,
      true,
    );
    if (this.disposed) return;
    // Phase 2: compile Earth and Moon only after real NASA bitmaps are uploaded to GPU.
    await maps;
    if (this.disposed) return;
    await post.warmAsync(textured, [], false);
  }

  update(state: TimelineState) {
    if (!this.flight || !this.post || !this.renderer || this.disposed) return;
    // Sync backing resolution if the display scale factor changed without a window resize
    const targetRatio = this.pixelRatio();
    if (Math.abs(targetRatio - this.renderer.getPixelRatio()) > 1e-4) {
      this.renderer.setPixelRatio(targetRatio);
    }
    const measure = this.budget(state.dt, state.progress);
    this.flight.update(state);
    this.flight.lightSurfaces(state.progress);
    this.sunScreenX = state.progress > 0.852 ? this.flight.planets.sunX : undefined;
    const timer = measure ? this.timer : undefined;
    timer?.begin();
    try {
      this.post.render(state.progress, this.flight.source, this.flight.occluders);
    } finally {
      if (timer) {
        timer.end().then(sample => {
          if (!this.disposed && sample && sample.delta > 0) this.gpuTimes.push(sample.delta / 1000);
        }, () => {
          // Device loss or engine disposal during timestamp readback; drop sample silently
        });
      }
    }
    if (this.warmStage === 0) {
      this.warmStage = 1;
    } else if (this.warmStage === 1) {
      this.warmStage = 2;
      void this.warm().catch(error => {
        if (!this.disposed) console.warn('[Journey] Background shader warm-up failed', error);
      });
    }
  }

  private budget(dt: number, progress: number) {
    const travel = Math.abs(progress - this.previousProgress);
    this.previousProgress = progress;
    if (!Number.isFinite(travel) || travel > 0.01 || document.hidden || dt < 0.002) return;

    // --- Ignore isolated loading stalls and judge sustained misses against a 60 Hz target ---
    const frames = this.intervals;
    frames.push(dt);
    if (frames.length < 48) return frames.length % 6 === 1;
    frames.sort((a, b) => a - b);
    const median = frames[24], slow = frames[40];
    const target = Math.max(1 / 60, Math.min(1 / 48, frames[4]));
    const samples = this.gpuTimes.sort((a, b) => a - b);
    const gpu = samples.length >= 4 ? samples[Math.floor(samples.length / 2)] : 0;
    samples.length = 0;
    this.status.fps = Math.round(1 / median);
    frames.length = 0;
    const previous = this.quality;
    if (gpu > target || median > target * 1.17 || slow > target * 1.45) this.pressure = Math.max(0, this.pressure) + 1;
    else if (slow < target * 1.07 && gpu < target * 0.75) this.pressure = Math.min(0, this.pressure) - 1;
    else this.pressure = 0;
    if (this.pressure >= 2) this.quality = Math.min(2, previous + 1);
    if (this.pressure <= -4) this.quality = Math.max(0, previous - 1);
    if (this.quality !== previous) {
      this.pressure = 0;
      this.status.qualityTier = this.quality === 0 ? 'ultra' : this.quality === 1 ? 'high' : 'balanced';
      this.post?.quality(this.quality);
      if (this.flight) {
        this.flight.pad.steps.value = [16, 12, 8][this.quality];
        this.flight.plume.steps.value = [14, 10, 7][this.quality];
      }
      this.renderer?.setPixelRatio(this.pixelRatio());
    }
  }

  private pixelRatio() {
    const ratio = Math.min(window.devicePixelRatio, 1.75);
    return ratio * (this.quality === 0 ? 1 : this.quality === 1 ? 0.91 : 0.73);
  }

  resize(width: number, height: number) {
    if (!this.flight || !this.renderer || this.disposed || width <= 0 || height <= 0) return;
    this.flight.rig.camera.aspect = width / height;
    this.flight.rig.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(width, height);
  }

  getStatus(): EngineStatus { return this.status; }
  getSunScreenX() { return this.sunScreenX; }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.intervals.length = 0;
    this.gpuTimes.length = 0;
    this.timer = undefined;
    this.post?.dispose();
    this.flight?.dispose();
    this.renderer?.domElement.remove();
    this.renderer?.dispose();
    this.post = this.flight = this.renderer = undefined;
  }
}
