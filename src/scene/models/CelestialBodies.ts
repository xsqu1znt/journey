import {
  InstancedBufferAttribute,
  AdditiveBlending, DoubleSide, Group, MeshBasicNodeMaterial, RingGeometry, SphereGeometry,
  Sprite, SpriteNodeMaterial, Vector3, type Texture,
} from 'three/webgpu';
import {
  abs, cameraPosition, cross, dot, float, instancedBufferAttribute, length, mix, modelWorldMatrix, normalWorldGeometry,
  normalize, positionLocal, positionWorld, sin, smoothstep, texture, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { smoothstep as ease } from '../../timeline/acts.ts';
import type { TimelineState } from '../../timeline/types.ts';
import type { CameraRig } from '../CameraRig.ts';
import { MOON_END, MOON_START, sampleMoonScreenPos } from '../flightPath.ts';
import { atmosphere } from '../effects/AtmosphereHaze.ts';
import { group, mesh, randomSequence } from '../geometry.ts';
import { earthMap, lunarMap } from './planetMaps.ts';

const eye = normalize(cameraPosition.sub(positionWorld));
const geometric = normalWorldGeometry;
const polarAxis = normalize(modelWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz);
const east = normalize(cross(polarAxis, geometric));
const north = cross(geometric, east);
const ringTilt = 1.36;
const fresnel = float(1).sub(dot(geometric, eye).clamp(0, 1));

function displacedNormal(map: Texture, scale: number) {
  const step = 1 / map.width;
  const dx = texture(map, uv().add(vec2(step, 0))).r.sub(texture(map, uv().sub(vec2(step, 0))).r);
  const dy = texture(map, uv().add(vec2(0, 2 * step))).r.sub(texture(map, uv().sub(vec2(0, 2 * step))).r);
  return normalize(geometric.sub(east.mul(dx.mul(scale))).sub(north.mul(dy.mul(scale))));
}

export class CelestialBodies {
  readonly root = new Group();
  readonly destination = new Vector3();
  private readonly ringNormal = new Vector3();
  readonly earthTexture = earthMap();
  readonly moonTexture = lunarMap();
  private readonly earth = group(this.root);
  private readonly moon = group(this.root);
  private readonly planet = group(this.root);
  private readonly sun = new Vector3();
  private readonly moonSun = new Vector3();
  private readonly farSun = new Vector3();
  private readonly moonPos = { x: 0, y: 0 };
  private readonly clock = uniform(0);
  private readonly star: Sprite;
  private readonly dust: Sprite;
  private readonly arrival = uniform(0);
  sunX = 0.5;

  constructor(private map: Texture) {
    this.buildOcean(this.earth, this.sun, false);
    this.buildOcean(this.planet, this.farSun, true);

    // --- Shade lunar relief in grazing light ---
    const moon = new MeshBasicNodeMaterial();
    const rock = texture(this.moonTexture);
    const sun = uniform(this.moonSun);
    const regolith = displacedNormal(this.moonTexture, 1.84);
    const incidence = dot(regolith, sun).max(0);
    const emergence = dot(regolith, eye).max(0);
    const lommelSeeliger = incidence.div(incidence.add(emergence).add(0.15));
    const light = lommelSeeliger.mul(smoothstep(-0.068, 0.085, dot(geometric, sun)));
    const grit = texture(map, uv().mul(vec2(31, 16))).r.sub(0.5).mul(0.056);
    const dustAlbedo = rock.g.add(rock.b.mul(0.73)).add(grit);
    moon.colorNode = vec3(0.94, 0.922, 0.89).mul(dustAlbedo).mul(light.mul(1.32))
      .add(vec3(0.023, 0.031, 0.047).mul(dustAlbedo));
    mesh(this.moon, new SphereGeometry(1, 144, 80), moon);

    // --- Icy ringlets and Cassini-like gaps ---
    const rings = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
    const radius = length(positionLocal.xy);
    const fineRings = float(1).sub(radius.fwidth().smoothstep(0.004, 0.014));
    const striation = sin(radius.mul(481)).mul(fineRings).mul(0.105)
      .add(sin(radius.mul(141)).mul(0.136)).add(0.63);
    const bands = texture(map, vec2(radius.mul(2), 0.63)).r.mul(striation);
    const gap = smoothstep(0.024, 0.046, abs(radius.sub(1.76)));
    rings.colorNode = mix(vec3(0.22, 0.65, 0.81), vec3(1.21, 1.18, 0.96), bands);
    rings.opacityNode = bands.mul(0.54).mul(gap).mul(smoothstep(1.17, 1.41, radius))
      .mul(float(1).sub(smoothstep(1.95, 2.41, radius)));
    mesh(this.planet, new RingGeometry(1.17, 2.41, 192), rings).rotation.x = ringTilt;

    // --- Backlight and dust in the foreground ---
    const glow = new SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    const d = length(uv().sub(0.5)).mul(2);
    const corona = d.mul(-7.5).exp().mul(0.59).add(d.mul(-29).exp().mul(3.65));
    const disc = float(1).sub(smoothstep(0.017, 0.03, d));
    glow.colorNode = vec3(1, 0.71, 0.43).mul(corona).add(vec3(16, 14, 11).mul(disc));
    glow.opacityNode = this.arrival.mul(float(1).sub(smoothstep(0.48, 0.96, d)));
    this.star = new Sprite(glow);
    this.root.add(this.star);
    const dust = new SpriteNodeMaterial({ blending: AdditiveBlending, depthWrite: false });
    const seed = instancedBufferAttribute<'vec3'>(new InstancedBufferAttribute(Float32Array.from({ length: 432 }, randomSequence(4872)), 3), 'vec3');
    // Stream cosmic dust cleanly right-to-left along the spacecraft's forward velocity vector
    dust.positionNode = vec3(
      seed.x.sub(this.clock.mul(0.024)).fract().sub(0.5).mul(66),
      seed.y.sub(0.5).mul(36),
      seed.z.add(this.clock.mul(0.012)).fract().mul(38).sub(44),
    );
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
    // --- Resolve rocky coasts, shallow water and polar ice ---
    const n = displacedNormal(this.earthTexture, ice ? 0.83 : 0.44);
    const land = smoothstep(0.485, 0.515, data.r);
    const snow = smoothstep(0.874, 0.993, abs(positionLocal.y).add(data.r.mul(0.085)));
    const shelf = data.r.smoothstep(0.346, 0.504).pow(2.1);
    const ocean = mix(vec3(0.0019, 0.014, 0.052), vec3(0.011, 0.146, 0.179), shelf);
    const scrub = mix(vec3(0.032, 0.062, 0.039), vec3(0.312, 0.208, 0.114), data.g.pow(2.15));
    const soil = mix(scrub, vec3(0.18, 0.178, 0.174), data.r.smoothstep(0.737, 0.985).mul(0.64));
    const terrain = ice ? mix(vec3(0.003, 0.061, 0.087), vec3(0.24, 0.49, 0.66),
      smoothstep(0.29, 0.76, data.g.add(positionLocal.y.mul(0.33)))) : mix(ocean, soil, land);
    const surface = mix(terrain, vec3(0.73, 0.83, 0.91), snow);

    // --- Advect the cloud layer and trace sunlight back through it ---
    const wind = vec2(this.clock.mul(0.00026).mul(sin(uv().y.mul(21)).mul(0.29).add(1)), 0);
    const drift = uv().add(wind);
    const wisps = texture(this.map, drift.mul(vec2(23, 18))).r.sub(0.5);
    const weather = drift.add(vec2(wisps.mul(0.0045), wisps.mul(0.0029)));
    const fine = texture(this.map, weather.mul(vec2(47, 96))).r;
    const cloud = texture(this.earthTexture, weather).a.mul(fine.mul(0.72).add(0.63)).min(1);
    const offset = vec2(dot(east, sun), dot(north, sun).mul(2)).mul(0.00153);
    const shadow = float(1).sub(texture(this.earthTexture, weather.add(offset)).a.mul(0.45));
    const clearWater = float(1).sub(land).mul(float(1).sub(cloud)).mul(float(1).sub(snow));
    const glint = dot(geometric, normalize(eye.add(sun))).max(0).pow(332)
      .mul(clearWater).mul(smoothstep(0.01, 0.29, day));

    // --- Intersect each sun ray with the inclined ring plane ---
    let sunlight = dot(n, sun).max(0).mul(smoothstep(-0.08, 0.12, day));
    if (ice) {
      const plane = uniform(this.ringNormal);
      const travel = dot(geometric, plane).negate().div(dot(sun, plane));
      const radius = length(geometric.add(sun.mul(travel)));
      const bands = smoothstep(1.18, 1.38, radius).mul(float(1).sub(smoothstep(2.04, 2.39, radius)))
        .mul(smoothstep(0.019, 0.054, abs(radius.sub(1.76))));
      sunlight = sunlight.mul(float(1).sub(bands.mul(smoothstep(0, 0.07, travel)).mul(0.46)));
    }

    // --- Compress the terminator into a narrow scattering arc ---
    const glow = ice ? vec3(0.034, 0.87, 1.24) : vec3(0.027, 0.283, 1.17);
    const tint = ice ? glow : mix(vec3(1.36, 0.197, 0.034), glow, smoothstep(-0.068, 0.106, day));
    const limb = tint.mul(fresnel.pow(ice ? 4.3 : 6.4)).mul(smoothstep(-0.16, 0.075, day)).mul(1.84);
    const cities = vec3(3.29, 1.39, 0.29).mul(data.b).mul(float(1).sub(smoothstep(-0.23, -0.017, day)));
    const diffuse = sunlight.mul(ice ? 1.53 : 1.79).mul(shadow).add(ice ? 0.023 : 0.016);
    mat.colorNode = surface.mul(diffuse).add(limb).add(glow.mul(sunlight).mul(0.023))
      .add(ice ? vec3(0) : cities.add(vec3(1.43, 1.26, 1.05).mul(glint)));
    mesh(parent, new SphereGeometry(1, 192, 112), mat);

    const clouds = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const illumination = ice ? sunlight : day.max(0);
    clouds.colorNode = vec3(0.81, 0.869, 0.956).mul(illumination.mul(1.34).add(0.007)).add(limb);
    clouds.opacityNode = cloud.mul(ice ? 0.32 : 0.91);
    mesh(parent, new SphereGeometry(1.0027, 192, 112), clouds);
    atmosphere(parent, direction, ice);
  }

  update(state: TimelineState, rig: CameraRig) {
    const p = state.progress, camera = rig.camera;
    this.clock.value = state.reducedMotion ? 0 : state.time;
    this.root.visible = p > 0.558;
    if (!this.root.visible) return;
    const aspect = camera.aspect;
    const narrow = ease(1.23, 0.72, aspect);
    const portrait = Math.min(1, aspect);

    // --- 1. Bottom-Left Earthrise -> Continuous Recession -> Real 3D NASA Earthset Behind Moon (p: 0.555 -> 0.828) ---
    // As the camera rotates into front 3/4 view, Earth emerges naturally from the BOTTOM-LEFT behind the
    // vehicle's exhaust tail, then shrinks steadily to-scale as we fly away—setting cleanly behind the
    // Moon's sunlit cratered limb at t ~ 0.808–0.822 (hardware Z-buffer occlusion: Earth at 980 vs Moon at 428!).
    this.earth.visible = p > 0.555 && p < 0.828;
    if (this.earth.visible) {
      const u = Math.min(1, Math.max(0, (p - 0.555) / (0.828 - 0.555)));
      // Keep Earth brightly sunlit along its left/upper limb right through the NASA Earthset!
      this.sun
        .set(-0.52 + 0.65 * (1 - u), 0.64 - 0.16 * u, 0.42 - 0.28 * u)
        .normalize()
        .applyQuaternion(camera.quaternion);

      // Grand during Earthrise (u ~ 0.30), shrinking realistically to a crisp to-scale ~0.115 marble at Earthset
      const dist = 1 + 10.2 * Math.pow(u, 2.25);
      const radius = (1.28 / dist) * (0.7 + 0.3 * portrait);

      // Emerges from bottom-left behind the tail, rises cleanly in lower-left below the chrome headline,
      // then glides cleanly below the coast text onto the lunar Earthset point (x ~ -0.09, y ~ -0.14)
      // so the Moon's bright sunlit limb eclipses it cleanly right during the silent window (t ~ 0.806-0.818)!
      const riseIn = ease(0.0, 0.34, u);
      const earthX = -0.78 + 0.30 * riseIn + 0.39 * Math.pow(u, 1.35);
      const top = -1.25 + 1.25 * riseIn - 0.08 * Math.pow(u, 1.35);
      const lens = camera.projectionMatrix.elements;
      const center = top - radius * Math.hypot(1, (top + lens[9]) / lens[5]);
      const half = rig.place(this.earth.position, earthX, center, 980);
      this.earth.scale.setScalar(half * radius);
      this.earth.rotation.set(0.22, 0.38 + u * 1.45, -0.26);
    }

    // --- 2. Translunar Approach -> Slingshot Flyby Around the Moon (Occluding Earth for NASA Earthset!) ---
    this.moon.visible = p > MOON_START && p < MOON_END;
    if (this.moon.visible) {
      const m = Math.min(1, Math.max(0, (p - MOON_START) / (MOON_END - MOON_START)));
      // Crisp sunlit LEFT lunar limb so as the Moon sweeps right -> left over Earth (t ~ 0.812),
      // bright blue-white Earth peeks right out from behind the sunlit cratered horizon!
      const phaseAngle = m * 0.62;
      this.moonSun
        .set(
          -0.92 * Math.cos(phaseAngle) + 0.25 * Math.sin(phaseAngle),
          0.34 - 0.08 * m,
          0.32 - 0.58 * Math.sin(phaseAngle),
        )
        .normalize()
        .applyQuaternion(camera.quaternion);

      sampleMoonScreenPos(p, this.moonPos);
      const moonX = this.moonPos.x - narrow * 0.1 * Math.sin(m * Math.PI);
      const moonY = this.moonPos.y + narrow * 0.12;
      const approachCurve = Math.sin(Math.min(1, m * 1.35) * Math.PI * 0.5);
      const flybySwell =
        0.10 + 0.68 * Math.pow(approachCurve, 1.25) - 0.08 * Math.pow(Math.max(0, m - 0.74) / 0.26, 1.5);
      const moonSize = rig.place(this.moon.position, moonX, moonY, 428);
      this.moon.scale.setScalar(moonSize * flybySwell * portrait);
      this.moon.rotation.set(-0.08, 0.62 + m * 1.28, -0.1);
    }

    // --- 3. Deep Space Exoplanet Emerging Straight Ahead as Probe Flattens Into Rear-Chase Approach ---
    const approach = Math.min(1, Math.max(0, (p - 0.84) / (1.0 - 0.84)));
    this.planet.visible = this.star.visible = this.dust.visible = p > 0.84;
    this.arrival.value = ease(0.84, 0.915, p);
    const x = 0.82 - 0.78 * Math.pow(approach, 0.82);
    const y = -0.26 - 0.06 * approach;
    this.farSun.set(0.77, 0.37, -0.62).normalize().applyQuaternion(camera.quaternion);
    const size = rig.place(this.planet.position, x, y, 945);
    const r = (0.008 + Math.pow(approach, 1.32) * 0.44) * Math.min(1, aspect * 0.87);
    this.planet.scale.setScalar(size * r);
    this.planet.quaternion.copy(camera.quaternion);
    this.planet.rotateZ(0.238);
    this.planet.rotateX(-0.037);
    this.ringNormal.set(0, -Math.sin(ringTilt), Math.cos(ringTilt)).applyQuaternion(this.planet.quaternion);

    this.destination.copy(this.planet.position);

    this.sunX = 0.5 + 0.5 * (x + r * 0.939 / aspect);
    const starSize = rig.place(this.star.position, this.sunX * 2 - 1, y + r * 0.447, 1900);
    this.star.scale.setScalar(starSize * (0.32 + 1.19 * approach));
    this.dust.position.copy(camera.position);
    this.dust.quaternion.copy(camera.quaternion);
  }
}
