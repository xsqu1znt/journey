import {
  InstancedBufferAttribute,
  AdditiveBlending, BackSide, Group, MeshBasicNodeMaterial, PointsNodeMaterial,
  SphereGeometry, Sprite, Vector3, type PerspectiveCamera, type Texture,
} from 'three/webgpu';
import {
  abs, dot, cameraPosition, exp, float, instancedBufferAttribute, length, mix, modelWorldMatrix,
  normalize, positionLocal, positionWorld, sin, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { EARTH, EARTH_RADIUS } from '../flightPath.ts';
import { ACTS, LIFTOFF, smoothstep as ease } from '../../timeline/acts.ts';
import type { TimelineState } from '../../timeline/types.ts';
import { mesh, randomSequence } from '../geometry.ts';

// Linear RGB approximations of O, B, A, F, G, K and M photospheres.
const spectra = [
  [0.46, 0.64, 1], [0.56, 0.71, 1], [0.83, 0.89, 1], [1, 0.97, 0.94],
  [1, 0.87, 0.67], [1, 0.65, 0.4], [1, 0.42, 0.23],
];

export class Starfield {
  readonly root = new Group();
  private readonly clock = uniform(0);
  private readonly air = uniform(1);
  private readonly zenith = uniform(new Vector3());
  private readonly depression = uniform(0);
  private readonly dusk = uniform(0);
  private readonly exposure = uniform(1);

  constructor(map: Texture) {
    // --- Paint the horizon and the dust lanes of the galactic plane ---
    const sky = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
    sky.lights = false;
    const ray = normalize(positionWorld.sub(cameraPosition));
    const skyRay = normalize(positionLocal);
    const band = dot(skyRay, vec3(0.39, 0.91, 0.14));
    const coords = vec2(skyRay.x.sub(skyRay.z.mul(0.6)), band.mul(1.8));
    const dust = texture(map, coords.mul(0.75)).r;
    const detail = texture(map, coords.mul(3.8)).r;
    const lanes = (offset: number) => {
      const lane = abs(band.add(offset).add(dust.sub(0.5).mul(0.22)));
      return exp(lane.mul(-6)).mul(smoothstep(0.006, 0.075, lane).mul(0.63).add(0.37));
    };
    // Both lanes are fixed to the stars. The second fades in as the air thins, behind the space shots.
    const milkyWay = mix(lanes(0.82), lanes(0), this.air).mul(dust.mul(detail).pow(1.65)).mul(0.19);
    const ridge = texture(map, vec2(ray.x, ray.z).mul(1.8)).r.mul(0.058).sub(0.026);
    // The horizon is the cone of sight lines tangent to the solid Earth.
    const altitudeRay = dot(ray, this.zenith).add(this.depression);
    const above = smoothstep(ridge.sub(0.012), ridge.add(0.021), altitudeRay);
    const horizon = exp(abs(altitudeRay).mul(-6.8));
    const blue = vec3(0.0019, 0.005, 0.014).add(vec3(0.012, 0.029, 0.064).mul(horizon));
    const sunset = vec3(0.31, 0.088, 0.033).mul(exp(abs(altitudeRay).mul(-18)))
      .add(vec3(0.019, 0.054, 0.142).mul(horizon));
    const visibleDust = milkyWay.mul(mix(float(1), above, this.air));
    const night = vec3(0.001, 0.0025, 0.006).add(vec3(0.52, 0.69, 1).mul(visibleDust));
    sky.fragmentNode = vec4(night.add(mix(vec3(0.005, 0.011, 0.024), blue, above).mul(this.air))
      .add(sunset.mul(this.dusk)).max(0), 1);
    // Preserve the opening composition while the whole sky rotates around the camera.
    this.root.rotation.set(-0.14, 0, -0.41);
    const dome = mesh(this.root, new SphereGeometry(4600, 48, 32), sky);
    dome.quaternion.copy(this.root.quaternion).invert();
    dome.renderOrder = -20;

    // --- Sample isotropic stars plus a denser tilted disk ---
    const count = 14600, random = randomSequence(7181);
    const positions = new Float32Array(count * 3), colors = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const a = random() * Math.PI * 2;
      const y = i < 11000 ? random() * 2 - 1 : (random() + random() + random() - 1.5) * 0.23;
      const r = Math.sqrt(1 - y * y), x = r * Math.sin(a), z = r * Math.cos(a);
      positions.set([x * 3900, y * 3900, z * 3900], i * 3);
      const k = random();
      const tint = spectra[k < 0.02 ? 0 : k < 0.16 ? 1 : k < 0.42 ? 2 : k < 0.67 ? 3 : k < 0.83 ? 4 : k < 0.96 ? 5 : 6];
      const flux = Math.min(5, 0.13 * Math.pow(0.006 + random(), -0.83));
      colors.set([tint[0], tint[1], tint[2], flux], i * 4);
    }

    // --- Expand instanced quads since native WebGPU points are always one pixel ---
    const material = new PointsNodeMaterial({ sizeAttenuation: false, transparent: true,
      depthWrite: false, blending: AdditiveBlending });
    material.lights = false;
    // r188 needs InstancedBufferAttribute explicitly for vector data. A raw
    // array would be indexed by quad vertex, stacking every star on one quad.
    const pos = instancedBufferAttribute<'vec3'>(new InstancedBufferAttribute(positions, 3), 'vec3');
    const data = instancedBufferAttribute<'vec4'>(new InstancedBufferAttribute(colors, 4), 'vec4');
    const star = varying(data);
    const altitude = varying(modelWorldMatrix.mul(vec4(pos, 0)).y.div(3900));
    const pulse = sin(this.clock.mul(2.4).add(varying(pos.x))).mul(0.26)
      .mul(this.air).mul(exp(abs(altitude).mul(-2.8))).add(1);
    const radius = length(uv().sub(0.5)).mul(2);
    const core = exp(radius.mul(radius).mul(-6)).add(exp(radius.mul(-3)).mul(0.15));
    const extinction = mix(float(1), smoothstep(0.012, 0.135, altitude), this.air);
    material.positionNode = pos;
    material.sizeNode = vec2(data.w.sqrt().mul(2.2).add(1.55));
    material.colorNode = star.rgb.mul(star.a).mul(pulse).mul(this.exposure);
    material.opacityNode = core.mul(extinction);
    const stars = new Sprite(material);
    stars.count = count;
    stars.frustumCulled = false;
    stars.renderOrder = -10;
    this.root.add(stars);
  }

  update(state: TimelineState, camera: PerspectiveCamera, ship: Vector3) {
    const p = state.progress;
    const set = ease(ACTS[1].start, ACTS[1].end, p);
    this.clock.value = state.reducedMotion ? 0 : state.time;
    const up = this.zenith.value.addVectors(ship, camera.position).sub(EARTH);
    const sine = EARTH_RADIUS / up.length();
    this.depression.value = Math.sqrt(Math.max(0, 1 - sine * sine)) * ease(LIFTOFF, 0.445, p);
    up.normalize();
    this.root.position.copy(camera.position);
    this.root.rotation.set(-0.14 - set * 0.042, -set * 0.036, -0.41 - set * 0.068);
    this.air.value = 1 - ease(0.39, 0.48, p);
    this.dusk.value = ease(0.31, 0.465, p) * (1 - ease(0.47, 0.57, p));
    this.exposure.value = 1.17 - 0.9 * ease(0.118, 0.24, p) + 0.45 * ease(0.53, 0.65, p);
  }
}
