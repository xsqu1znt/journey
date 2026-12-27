import {
  ACESFilmicToneMapping, DirectionalLight, Group, HemisphereLight, Mesh, Scene, Sprite, Vector3,
  WebGPUBackend, WebGPURenderer, type BufferGeometry, type Material,
} from 'three/webgpu';
import { smoothstep as ease } from '../timeline/acts.ts';
import type { EngineStatus, TimelineState } from '../timeline/types.ts';
import { CameraRig } from '../scene/CameraRig.ts';
import { sampleAscentDisplacement } from '../scene/flightPath.ts';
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
  readonly rim = new DirectionalLight(0x9fcfff, 4.1);
  readonly fill = new HemisphereLight(0x9cb9ef, 0x4b566e, 0.13);
  readonly environment: ReturnType<typeof makeEnvironment>;
  private readonly ascentPos = new Vector3();

  constructor(renderer: WebGPURenderer) {
    this.environment = makeEnvironment(renderer);
    this.scene.environment = this.environment.texture;
    this.scene.add(this.sky.root, this.pad.root, this.rocket.root, this.air, this.planets.root, this.sun, this.rim, this.fill);
    this.rocket.booster.add(this.veil.root);
  }

  update(state: TimelineState) {
    const p = state.progress;

    // --- Lock camera, targets and flight axis to the same timeline sample ---
    this.rig.update(state);
    this.planets.update(state, this.rig);
    const aim = this.rig.path[5];

    // --- Integrate true curved 3D ascent displacement along the rocket's gravity turn ---
    sampleAscentDisplacement(p, this.ascentPos);
    this.rocket.update(p, aim, this.rig.camera.quaternion);
    this.pad.update(state, aim, this.ascentPos, this.rocket.axis);
    this.sky.update(state, this.rig.camera);
    this.plume.update(state, aim, this.ascentPos, this.rocket.axis);
    this.veil.update(state);

    // --- Cross from sodium work lights through blue Earthshine into backlight ---
    const dawn = ease(0.33, 0.477, p);
    const orbit = ease(0.46, 0.624, p);
    const coast = ease(0.688, 0.805, p);
    const beyond = ease(0.83, 0.948, p);
    this.scene.environmentIntensity = 0.36 + 0.48 * dawn + 0.39 * orbit - 0.62 * coast - 0.24 * beyond;
    this.scene.environmentRotation.y = 0.23 * dawn + 0.44 * orbit + 0.18 * beyond;
    this.sun.intensity = 0.34 + 4.35 * dawn - 0.84 * beyond;
    this.sun.position.set(0.73, 0.68, 0.4 - beyond * 1.26).applyQuaternion(this.rig.camera.quaternion);
    this.rim.intensity = 1.25 + 1.74 * dawn - 1.14 * coast;
    this.rim.position.set(-0.81, 0.43 - 0.62 * orbit, -0.67 + 0.92 * beyond).applyQuaternion(this.rig.camera.quaternion);
    this.fill.intensity = 0.105 + 0.105 * dawn - 0.17 * coast;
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
    this.planets.earthTexture.dispose();
    this.planets.moonTexture.dispose();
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
  private frames = 0;
  private elapsed = 0;
  private mean = 0;
  private sunScreenX?: number;

  constructor(private container: HTMLElement) {}

  async init(): Promise<EngineStatus> {
    if (this.disposed) throw new Error('JourneyEngine has been disposed');
    const renderer = new WebGPURenderer({
      antialias: true, powerPreference: 'high-performance', forceWebGL: !('gpu' in navigator),
    });
    await renderer.init();
    if (this.disposed) {
      renderer.dispose();
      return this.status;
    }
    this.renderer = renderer;
    this.status.backend = renderer.backend instanceof WebGPUBackend ? 'webgpu' : 'webgl';
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.domElement.setAttribute('aria-hidden', 'true');
    this.container.appendChild(renderer.domElement);
    const flight = this.flight = new Flight(renderer);
    flight.rig.camera.coordinateSystem = renderer.coordinateSystem;
    this.resize(this.container.clientWidth || window.innerWidth, this.container.clientHeight || window.innerHeight);
    this.post = new PostProcessing(renderer, flight.scene, flight.rig.camera);
    return this.status;
  }

  update(state: TimelineState) {
    if (!this.flight || !this.post || this.disposed) return;
    this.budget(state.dt);
    this.flight.update(state);
    this.sunScreenX = state.progress > 0.852 ? this.flight.planets.sunX : undefined;
    this.post.render(state.progress);
  }

  private budget(dt: number) {
    if (dt <= 0) return;
    this.elapsed += dt;
    this.frames++;
    if (this.elapsed < 0.75) return;
    const fps = this.frames / this.elapsed;
    this.mean = this.mean ? this.mean * 0.58 + fps * 0.42 : fps;
    this.status.fps = Math.round(this.mean);
    this.frames = this.elapsed = 0;
    const previous = this.quality;
    if (this.mean < 55) this.quality = 2;
    else if (this.mean < 120 && this.quality === 0) this.quality = 1;
    else if (this.mean > 135) this.quality = 0;
    else if (this.mean > 78 && this.quality === 2) this.quality = 1;
    if (this.quality !== previous) {
      this.status.qualityTier = this.quality === 0 ? 'ultra' : this.quality === 1 ? 'high' : 'balanced';
      this.post?.quality(this.quality);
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
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(width, height);
  }

  getStatus(): EngineStatus { return this.status; }
  getSunScreenX() { return this.sunScreenX; }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.post?.dispose();
    this.flight?.dispose();
    this.renderer?.domElement.remove();
    this.renderer?.dispose();
    this.post = this.flight = this.renderer = undefined;
  }
}
