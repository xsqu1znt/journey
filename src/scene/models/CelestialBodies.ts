import {
  InstancedBufferAttribute,
  AdditiveBlending, DoubleSide, Group, MeshBasicNodeMaterial, RingGeometry, SphereGeometry,
  Sprite, SpriteNodeMaterial, Vector3, type Texture,
} from 'three/webgpu';
import {
  abs, cameraPosition, cross, dot, float, instancedBufferAttribute, length, mix, normalWorldGeometry,
  normalize, positionLocal, positionWorld, sin, smoothstep, texture, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { smoothstep as ease } from '../../timeline/acts.ts';
import type { TimelineState } from '../../timeline/types.ts';
import type { CameraRig } from '../CameraRig.ts';
import { atmosphere } from '../effects/AtmosphereHaze.ts';
import { group, mesh, randomSequence } from '../geometry.ts';
import { earthMap, lunarMap } from './planetMaps.ts';

const eye = normalize(cameraPosition.sub(positionWorld));
const geometric = normalWorldGeometry;
const fresnel = float(1).sub(dot(geometric, eye).clamp(0, 1));

function displacedNormal(map: Texture, scale: number) {
  const step = 1 / map.width;
  const dx = texture(map, uv().add(vec2(step, 0))).r.sub(texture(map, uv().sub(vec2(step, 0))).r);
  const dy = texture(map, uv().add(vec2(0, 2 * step))).r.sub(texture(map, uv().sub(vec2(0, 2 * step))).r);
  const east = normalize(cross(vec3(0, 1, 0), geometric));
  const north = cross(geometric, east);
  return normalize(geometric.sub(east.mul(dx.mul(scale))).sub(north.mul(dy.mul(scale))));
}

export class CelestialBodies {
  readonly root = new Group();
  readonly earthTexture = earthMap();
  readonly moonTexture = lunarMap();
  private readonly earth = group(this.root);
  private readonly moon = group(this.root);
  private readonly planet = group(this.root);
  private readonly sun = new Vector3();
  private readonly moonSun = new Vector3();
  private readonly farSun = new Vector3();
  private readonly clock = uniform(0);
  private readonly star: Sprite;
  private readonly dust: Sprite;
  private readonly arrival = uniform(0);
  sunX = 0.5;

  constructor(map: Texture) {
    this.buildOcean(this.earth, this.sun, false);
    this.buildOcean(this.planet, this.farSun, true);

    // --- Shade lunar relief in grazing light ---
    const moon = new MeshBasicNodeMaterial();
    const rock = texture(this.moonTexture);
    const sun = uniform(this.moonSun);
    const light = dot(displacedNormal(this.moonTexture, 4.8), sun).max(0)
      .mul(smoothstep(-0.12, 0.13, dot(geometric, sun)));
    moon.colorNode = vec3(0.88, 0.846, 0.794).mul(rock.g).mul(light.mul(1.79).add(0.026))
      .add(vec3(0.052, 0.075, 0.13).mul(fresnel.pow(4)));
    mesh(this.moon, new SphereGeometry(1, 144, 80), moon);

    // --- Icy ringlets and Cassini-like gaps ---
    const rings = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
    const radius = length(positionLocal.xy);
    const striation = sin(radius.mul(493)).mul(0.13).add(sin(radius.mul(154)).mul(0.18)).add(0.63);
    const bands = texture(map, vec2(radius.mul(2), 0.63)).r.mul(striation);
    const gap = smoothstep(0.024, 0.046, abs(radius.sub(1.76)));
    rings.colorNode = mix(vec3(0.22, 0.65, 0.81), vec3(1.21, 1.18, 0.96), bands);
    rings.opacityNode = bands.mul(0.54).mul(gap).mul(smoothstep(1.17, 1.41, radius))
      .mul(float(1).sub(smoothstep(1.95, 2.41, radius)));
    mesh(this.planet, new RingGeometry(1.17, 2.41, 192), rings).rotation.x = 1.36;

    // --- Backlight and dust in the foreground ---
    const glow = new SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    const d = length(uv().sub(0.5)).mul(2);
    glow.colorNode = vec3(1, 0.73, 0.42).mul(d.mul(-5).exp().mul(0.47)
      .add(d.mul(-22).exp().mul(4)).add(float(1).sub(smoothstep(0.031, 0.047, d)).mul(14)));
    glow.opacityNode = this.arrival.mul(float(1).sub(smoothstep(0.65, 1, d)));
    this.star = new Sprite(glow);
    this.root.add(this.star);
    const dust = new SpriteNodeMaterial({ blending: AdditiveBlending, depthWrite: false });
    const seed = instancedBufferAttribute<'vec3'>(new InstancedBufferAttribute(Float32Array.from({ length: 432 }, randomSequence(4872)), 3), 'vec3');
    dust.positionNode = vec3(seed.x.sub(0.5).mul(62), seed.y.sub(0.5).mul(35),
      seed.z.add(this.clock.mul(0.019)).fract().mul(41).sub(46));
    dust.scaleNode = vec2(seed.y.mul(0.055).add(0.021));
    dust.colorNode = vec3(0.86, 0.75, 0.51);
    dust.opacityNode = float(1).sub(smoothstep(0.04, 1, d)).mul(this.arrival).mul(0.44);
    this.dust = new Sprite(dust);
    this.dust.count = 144;
    this.dust.frustumCulled = false;
    this.root.add(this.dust);
  }

  private buildOcean(parent: Group, direction: Vector3, ice: boolean) {
    const mat = new MeshBasicNodeMaterial();
    const sun = uniform(direction);
    const day = dot(geometric, sun);
    const data = texture(this.earthTexture);
    const n = displacedNormal(this.earthTexture, ice ? 1.13 : 0.65);
    const land = smoothstep(0.48, 0.52, data.r);
    const snow = smoothstep(0.85, 0.99, abs(positionLocal.y).add(data.r.mul(0.09)));
    const ocean = mix(vec3(0.002, 0.019, 0.089), vec3(0.013, 0.172, 0.28), data.r.mul(2).pow(4).min(1));
    const soil = mix(vec3(0.041, 0.092, 0.044), vec3(0.46, 0.29, 0.132), data.g.pow(2));
    const terrain = ice ? mix(vec3(0.003, 0.083, 0.114), vec3(0.32, 0.65, 0.78),
      smoothstep(0.29, 0.76, data.g.add(positionLocal.y.mul(0.33)))) : mix(ocean, soil, land);
    const water = mix(terrain, vec3(0.8, 0.94, 1), snow);
    const glint = dot(geometric, normalize(eye.add(sun))).max(0).pow(115)
      .mul(float(1).sub(land)).mul(smoothstep(0.01, 0.29, day));
    const sunlit = dot(n, sun).max(0).mul(smoothstep(-0.1, 0.14, day));
    const twilight = smoothstep(-0.27, 0.38, day);
    const glow = ice ? vec3(0.034, 0.87, 1.24) : vec3(0.026, 0.32, 1.58);
    const limb = mix(vec3(1.41, 0.29, 0.046), glow, twilight).mul(fresnel.pow(3.5))
      .mul(smoothstep(-0.31, 0.23, day)).mul(1.8);
    const cities = vec3(2.68, 1.07, 0.27).mul(data.b).mul(float(1).sub(smoothstep(-0.33, -0.03, day)));
    mat.colorNode = water.mul(sunlit.mul(1.77).add(ice ? 0.032 : 0.014)).add(limb).add(glint.mul(1.3))
      .add(ice ? vec3(0) : cities).add(glow.mul(sunlit).mul(0.04));
    mesh(parent, new SphereGeometry(1, 160, 96), mat);

    const clouds = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const wind = vec2(this.clock.mul(0.00059).mul(sin(uv().y.mul(21)).mul(0.29).add(1)), 0);
    clouds.colorNode = vec3(0.84, 0.92, 1).mul(day.max(0).mul(1.37).add(0.009)).add(limb);
    clouds.opacityNode = texture(this.earthTexture, uv().add(wind)).a.mul(ice ? 0.39 : 0.88);
    mesh(parent, new SphereGeometry(1.004, 128, 80), clouds);
    atmosphere(parent, direction, ice);
  }

  update(state: TimelineState, rig: CameraRig) {
    const p = state.progress, camera = rig.camera;
    this.clock.value = state.reducedMotion ? 0 : state.time;
    this.root.visible = p > 0.558;
    if (!this.root.visible) return;
    const aspect = camera.aspect;
    const portrait = Math.min(1, aspect);
    // --- Rise from below the orbital plane, then retreat to a crescent ---
    const rise = ease(0.558, 0.642, p), recede = ease(0.642, 0.756, p), leave = ease(0.735, 0.803, p);
    this.earth.visible = p < 0.803;
    this.sun.set(0.51, 0.72, 0.04 - recede * 0.69).normalize().applyQuaternion(camera.quaternion);
    const half = rig.place(this.earth.position, 0.06 - 0.56 * recede - leave, -4.1 + rise * 2.98 + recede * 1.24, 980);
    this.earth.scale.setScalar(half * (1.22 - recede * 1.09) * (0.78 + 0.22 * portrait));
    this.earth.rotation.set(0.19, 1.21 + rise * 0.51 + recede * 0.97, -0.29);

    // --- Lunar flyby ---
    const enter = ease(0.703, 0.79, p), exit = ease(0.797, 0.871, p);
    this.moon.visible = p > 0.703 && p < 0.871;
    this.moonSun.set(-0.91, 0.48, -0.18).normalize().applyQuaternion(camera.quaternion);
    const moonSize = rig.place(this.moon.position, 1.68 - enter * (1.17 + (1 - portrait) * 0.53) + exit * 1.33,
      0.18 + exit * 0.38, 378);
    this.moon.scale.setScalar(moonSize * (0.12 + enter * 0.54 - exit * 0.41) * portrait);
    this.moon.rotation.set(-0.1, 0.66 + enter * 0.61 + exit * 0.74, -0.12);

    // --- Deep space encounter ---
    const approach = ease(0.852, 1, p);
    this.planet.visible = this.star.visible = this.dust.visible = p > 0.852;
    this.arrival.value = ease(0.854, 0.924, p);
    const x = 0.39 * (1 - approach), y = 0.14 - 0.26 * approach;
    this.farSun.set(0.77, 0.37, -0.56).normalize().applyQuaternion(camera.quaternion);
    const size = rig.place(this.planet.position, x, y, 945);
    const r = (0.008 + approach * 0.516) * Math.min(1, aspect * 1.09);
    this.planet.scale.setScalar(size * r);
    this.planet.quaternion.copy(camera.quaternion);
    this.planet.rotateZ(0.26);
    this.planet.rotateX(-0.037);
    this.sunX = 0.5 + 0.5 * (x + r * 0.97 / aspect);
    const starSize = rig.place(this.star.position, this.sunX * 2 - 1, y + r * 0.48, 1900);
    this.star.scale.setScalar(starSize * (0.39 + 1.3 * approach));
    this.dust.position.copy(camera.position);
    this.dust.quaternion.copy(camera.quaternion);
  }
}
