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
  private readonly moonAim = new Vector3();
  private readonly forwardAim = new Vector3();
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

    // --- 1. Earthrise -> continuous orbital sweep -> Apollo Earthset (p: 0.558 -> 0.825) ---
    // Single unbroken parameter u in [0, 1] with strictly leftward momentum (never stops or reverses).
    this.earth.visible = p < 0.825;
    if (this.earth.visible) {
      const u = Math.min(1, Math.max(0, (p - 0.558) / (0.825 - 0.558)));
      // Sun rotates smoothly from bright day globe into a glowing sapphire Earthset crescent
      const sunAngle = u * 1.38;
      this.sun
        .set(0.49 * Math.cos(sunAngle) - 0.25 * Math.sin(sunAngle), 0.74 - 0.22 * u, 0.22 - 1.05 * u)
        .normalize()
        .applyQuaternion(camera.quaternion);

      // Apparent radius stays monumental through Earthrise (u ~ 0.35), then recedes smoothly into Earthset
      const dist = 1 + 14.5 * Math.pow(u, 3.1);
      const radius = (1.42 / dist) * (0.68 + 0.32 * portrait);

      // Continuous parabolic horizon arc: rises into Earthrise (u ~ 0.32), curves steadily down-left into Earthset
      const riseArc = Math.sin(Math.min(1, u * 1.48) * Math.PI * 0.5);
      const setDrop = Math.pow(Math.max(0, (u - 0.28) / 0.72), 1.7);
      const top = -1.24 + 1.31 * riseArc - 0.96 * setDrop;

      // Monotonic leftward sweep: Earth glides smoothly beneath the vehicle and sets off the left limb
      const earthX = 0.24 - 1.32 * Math.pow(u, 1.32) - 0.68 * Math.pow(u, 2.55);
      const lens = camera.projectionMatrix.elements;
      const center = top - radius * Math.hypot(1, (top + lens[9]) / lens[5]);
      const half = rig.place(this.earth.position, earthX, center, 980);
      this.earth.scale.setScalar(half * radius);
      this.earth.rotation.set(0.19, 0.33 + u * 1.55, -0.29);
    }

    // --- 2. Translunar Approach -> Sweeping Gravity-Assist Flyby Around the Moon (p: 0.700 -> 0.895) ---
    // Moon approaches from the right, swells huge at periapsis (m ~ 0.68), and sweeps continuously
    // underneath and off to the LEFT as Meridian-1 whips around its limb toward deep space.
    this.moon.visible = p > 0.700 && p < 0.895;
    if (this.moon.visible) {
      const m = Math.min(1, Math.max(0, (p - 0.700) / (0.895 - 0.700)));
      // Rotate illumination smoothly as we swing around the lunar limb, keeping a crisp sunlit crescent at periapsis
      const phaseAngle = m * 0.68;
      this.moonSun
        .set(
          -0.88 * Math.cos(phaseAngle) + 0.32 * Math.sin(phaseAngle),
          0.48 - 0.1 * m,
          0.24 - 0.68 * Math.sin(phaseAngle),
        )
        .normalize()
        .applyQuaternion(camera.quaternion);

      // Strictly monotonic right-to-left flyby sweep (clears left-aligned copy at t=0.79, whips past at periapsis!)
      const moonX = 1.58 - 1.36 * m - 2.22 * m * m - narrow * 0.14 * Math.sin(m * Math.PI);
      // Graceful grazing arc: enters upper-right, sweeps under the spacecraft at periapsis, exits lower-left
      const moonY = 0.16 + narrow * 0.16 - 0.66 * Math.pow(m, 1.55);
      // Perspective swell through closest approach (m ~ 0.72), never shrinking awkwardly backward!
      const approachCurve = Math.sin(Math.min(1, m * 1.36) * Math.PI * 0.5);
      const flybySwell = 0.08 + 0.86 * Math.pow(approachCurve, 1.35) - 0.14 * Math.pow(Math.max(0, m - 0.72) / 0.28, 1.5);
      const moonSize = rig.place(this.moon.position, moonX, moonY, 428);
      this.moon.scale.setScalar(moonSize * flybySwell * portrait);
      this.moon.rotation.set(-0.1, 0.62 + m * 1.35, -0.12);
    }

    // --- 3. Deep Space Exoplanet Unveiled Continuously Ahead-Right as the Moon Clears Left (p: 0.835 -> 1.00) ---
    const approach = Math.min(1, Math.max(0, (p - 0.835) / (1.0 - 0.835)));
    this.planet.visible = this.star.visible = this.dust.visible = p > 0.835;
    this.arrival.value = ease(0.835, 0.915, p);
    // Smooth unbroken rightward-to-center approach as the spacecraft flies forward into the system
    const x = 0.84 - 0.80 * Math.pow(approach, 0.82);
    const y = -0.14 - 0.22 * approach;
    this.farSun.set(0.77, 0.37, -0.62).normalize().applyQuaternion(camera.quaternion);
    const size = rig.place(this.planet.position, x, y, 945);
    const r = (0.005 + Math.pow(approach, 1.38) * 0.445) * Math.min(1, aspect * 0.87);
    this.planet.scale.setScalar(size * r);
    this.planet.quaternion.copy(camera.quaternion);
    this.planet.rotateZ(0.238);
    this.planet.rotateX(-0.037);
    this.ringNormal.set(0, -Math.sin(ringTilt), Math.cos(ringTilt)).applyQuaternion(this.planet.quaternion);

    // Compute forward nose-bearing target:
    // Aim slightly tangent-ahead of the Moon's upper-right limb on approach (realistic flyby aim),
    // then transition seamlessly forward onto the approaching exoplanet so the vehicle NEVER looks backward!
    rig.place(this.moonAim, 0.72, 0.22, 428);
    rig.place(this.forwardAim, 0.78, -0.12, 945);
    const farTarget = p > 0.835 ? this.planet.position : this.forwardAim;
    this.destination.copy(this.moonAim).lerp(farTarget, ease(0.77, 0.855, p));

    this.sunX = 0.5 + 0.5 * (x + r * 0.939 / aspect);
    const starSize = rig.place(this.star.position, this.sunX * 2 - 1, y + r * 0.447, 1900);
    this.star.scale.setScalar(starSize * (0.32 + 1.19 * approach));
    this.dust.position.copy(camera.position);
    this.dust.quaternion.copy(camera.quaternion);
  }
}
