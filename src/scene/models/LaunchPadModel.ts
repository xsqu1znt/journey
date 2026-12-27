import {
  AdditiveBlending, CylinderGeometry, Group, MeshBasicNodeMaterial,
  PlaneGeometry, PointLight, Vector3, type Texture,
} from 'three/webgpu';
import {
  bumpMap, cameraPosition, dot, float, mix, normalWorldGeometry, positionLocal,
  positionWorld, sin, texture, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { noise } from '../effects/noise.ts';
import { ACTS, smoothstep as ease } from '../../timeline/acts.ts';
import type { TimelineState } from '../../timeline/types.ts';
import { batch, beam, box, group, mesh, metal, profile, sphere } from '../geometry.ts';

export const MOUNT_HEIGHT = 7;
const up = new Vector3(0, 1, 0);

export class LaunchPadModel {
  readonly root = new Group();
  private readonly slab = group(this.root);
  private readonly mount = group(this.root);
  private readonly tower = group(this.root, -6.5, 0, -1);
  private readonly services = group(this.root);
  private readonly tiers: Group[] = [];
  private readonly clamps: Group[] = [];
  private readonly arms: Group[] = [];
  private readonly clock = uniform(0);
  private readonly power = uniform(0);
  private readonly lamps = new PointLight(0xffae63, 0, 48);
  private readonly uplight = new PointLight(0xffb873, 0, 41);
  private readonly mist = uniform(0);

  constructor(map: Texture) {
    const steel = metal(0x7a8a99), white = metal(0xd4dce3, 0.45), graphite = metal(0x283341);
    const orange = metal(0xd05a2e, 0.45), concrete = metal(0x515966, 0.04, 0.85);
    const beacon = new MeshBasicNodeMaterial(), lamp = new MeshBasicNodeMaterial();
    beacon.colorNode = vec3(15, 0.12, 0.027).mul(sin(this.clock.mul(4)).mul(0.5).add(0.5).pow(6).add(0.07)).mul(this.power);
    lamp.colorNode = vec3(9.5, 5.3, 2.19).mul(this.power);
    const cone = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
    cone.colorNode = vec3(1, 0.52, 0.21);
    const chord = dot(normalWorldGeometry, cameraPosition.sub(positionWorld).normalize()).abs();
    cone.opacityNode = uv().y.smoothstep(0, 0.82).mul(uv().y.pow(1.6))
      .mul(this.power).mul(chord.pow(2.3)).mul(0.046);

    // --- Coastal basalt, tidal flats and wet shoreline ---
    const terrain = metal(0x27313a, 0.055, 0.89);
    // Terrain is batched in pad space, so the texture stays put during ascent.
    const area = positionLocal.xz;
    const strata = texture(map, area.mul(vec2(0.0041, 0.0078))).r;
    const rock = texture(map, area.mul(0.063)).r;
    const grit = texture(map, area.mul(0.62)).r;
    const surf = texture(map, area.mul(vec2(0.016, 0.27))).r;
    const shore = area.x.add(area.y.mul(-0.38)).add(strata.mul(82)).add(rock.mul(11));
    const wet = shore.smoothstep(103, 151);
    const sea = shore.smoothstep(141, 155);
    const contact = area.length().smoothstep(7, 31).mul(0.79).add(0.21);
    const stone = mix(vec3(0.012, 0.016, 0.02), vec3(0.076, 0.057, 0.042), strata.mul(rock).mul(1.7));
    const ground = stone.mul(contact).mul(grit.mul(0.72).add(0.54)).mul(float(1).sub(wet.mul(0.47)));
    const water = vec3(0.002, 0.009, 0.016).mul(surf.mul(0.71).add(0.57));
    terrain.colorNode = mix(ground, water, sea);
    terrain.roughnessNode = mix(grit.mul(0.22).add(0.74), surf.mul(0.26).add(0.23), wet);
    terrain.normalNode = bumpMap(mix(rock.add(grit.mul(0.39)), surf.mul(0.21), wet), float(1.72));

    // --- Dissolve the outer mesh into the same marine haze as the sky ---
    const range = cameraPosition.sub(positionWorld).length();
    const haze = range.smoothstep(76, 425).max(this.mist);
    terrain.transparent = true;
    terrain.opacityNode = float(1).sub(haze);
    const plain = new PlaneGeometry(1700, 1700, 160, 160);
    const points = plain.getAttribute('position');
    for (let i = 0; i < points.count; i++) {
      const x = points.getX(i), z = -points.getY(i);
      const hills = ease(73, 196, Math.hypot(x, z)) * (1 - ease(16, 94, x - z * 0.38));
      const detail = noise(x / 84, z / 64) * 11 + noise(x / 26, z / 19) * 4 + noise(x / 13, z / 17);
      points.setZ(i, hills * detail);
    }
    plain.computeVertexNormals();
    mesh(this.root, plain, terrain, 0, -0.14).rotation.x = -Math.PI / 2;

    // --- Weathered slab, service routes and carbon deposits in the trench ---
    const paving = vec2(area.x.add(positionLocal.y), area.y);
    const aggregate = texture(map, paving.mul(0.61)).r;
    const stain = texture(map, paving.mul(0.094)).r;
    const grid = paving.div(3).fract().sub(0.5).abs();
    const seam = grid.x.max(grid.y).smoothstep(0.487, 0.499);
    const trench = area.mul(vec2(0.27, 0.12)).length().add(stain.mul(0.83));
    const burn = float(1).sub(trench.smoothstep(0.82, 2.81));
    const cement = vec3(0.152, 0.146, 0.139).mul(aggregate.mul(0.53).add(stain).add(0.23));
    concrete.colorNode = mix(cement, vec3(0.012, 0.01, 0.009), burn).mul(float(1).sub(seam.mul(0.61)));
    concrete.roughnessNode = aggregate.mul(0.26).add(0.68);
    concrete.normalNode = bumpMap(aggregate.sub(seam.mul(0.22)), float(0.76));
    const road = metal(0x191c20, 0.03, 0.88);
    road.colorNode = vec3(0.017, 0.019, 0.022).mul(aggregate.mul(0.86).add(0.47));
    road.normalNode = bumpMap(aggregate, float(0.55));
    box(this.root, road, 7, 0.12, 228, 22, -0.07, -58);
    const marker = new MeshBasicNodeMaterial();
    marker.colorNode = vec3(1.34, 0.67, 0.3);
    for (let i = 0; i < 44; i++) box(this.root, marker, 0.09, 0.11, 0.23, 18.5 + 7 * (i % 2), 0, 48 - Math.floor(i / 2) * 10);
    const perimeter = group(this.root);
    for (let i = 0; i < 27; i++) {
      const x = i * 9.9 - 117, z = -69 + 11 * Math.cos(i * 1.45);
      beam(perimeter, graphite, 0.079, x, 0, z, x, 3.15, z);
      box(perimeter, marker, 0.44, 0.15, 0.15, x, 3.17, z);
    }
    batch(perimeter);
    batch(this.root);

    // --- Split foundation, trench and diverter ---
    for (const side of [-1, 1]) {
      box(this.slab, concrete, 12, 1, 24, side * 9, 0.42);
      box(this.slab, concrete, 0.54, 2.6, 21, side * 3, 1.24);
      box(this.slab, concrete, 5.4, 0.29, 5.9, 0, 1.53, side * 2.4).rotation.x = side * 0.52;
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 9; i++) {
        const z = i * 2.53 - 10.12;
        box(this.slab, graphite, 0.43, 0.08, 2.43, side * 13.4, 0.94, z);
        box(this.slab, marker, 0.11, 0.083, 0.24, side * 13.4, 0.96, z);
        beam(this.slab, steel, 0.074, side * 3.54, 1.05, z, side * 3.54, 1.46, z);
      }
      beam(this.slab, steel, 0.115, side * 3.54, 1.46, -10.35, side * 3.54, 1.46, 10.35);
    }
    batch(this.slab);
    profile(this.mount, graphite, [[2.6, 7], [2.6, 5.85], [4.45, 5.85], [4.45, 7], [2.6, 7]], Math.PI / 8, Math.PI * 2, 8);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const x = Math.sin(a), z = Math.cos(a);
      beam(this.mount, steel, 0.44, x * 5.7, 0.6, z * 5.7, x * 3.7, 6.2, z * 3.7);
      box(this.mount, white, 3.45, 0.32, 0.38, x * 4.18, 6.75, z * 4.18).rotation.y = a;
      if (i % 2 === 0) {
        const clamp = group(this.mount, x * 2.75, 6.96, z * 2.75);
        clamp.rotation.order = 'YXZ';
        clamp.rotation.y = a;
        box(clamp, orange, 0.68, 1.86, 0.45, 0, 0.93);
        box(clamp, steel, 0.6, 0.45, 1.21, 0, 1.7, -0.42);
        this.clamps.push(clamp);
      }
    }
    batch(this.mount);

    // --- Modular service tower and swing bridges ---
    for (let i = 0; i < 10; i++) {
      const tier = group(this.tower, 0, 5.8 * i);
      this.tiers.push(tier);
      for (const s of [-1, 1]) {
        for (const v of [-1, 1]) {
          beam(tier, steel, 0.18, s * 1.65, 0, v * 1.65, s * 1.65, 5.8, v * 1.65);
          beam(tier, white, 0.08, s * 1.65, 0, v * 1.65, -s * 1.65, 5.8, v * 1.65);
          beam(tier, steel, 0.09, s * 1.65, 0, v * 1.65, s * 1.65, 5.8, -v * 1.65);
        }
      }
      box(tier, graphite, 4, 0.32, 4, 0, 5.7);
      box(tier, steel, 1.33, 5.8, 1.52, -0.76, 2.9);
      box(tier, lamp, 1.9, 0.091, 0.12, 0, 5.5, 1.88);
      batch(tier);
    }
    for (const height of [13, 36, 43, 50, 55]) {
      const arm = group(this.tower, 1.5, height, 0.6);
      this.arms.push(arm);
      box(arm, steel, 3.3, 0.3, 1.28, 1.65);
      box(arm, orange, 0.53, 0.96, 1.2, 3.02, 0.23);
      for (const s of [-0.5, 0.5]) {
        beam(arm, white, 0.065, 0, 0.78, s, 3, 0.78, s);
        beam(arm, steel, 0.118, 0, -1.6, s, 2.85, 0, s);
      }
      batch(arm);
    }
    const pipes = group(this.tower);
    for (let i = 0; i < 4; i++) {
      const x = i * 0.61 - 1;
      beam(pipes, white, 0.17, x, 0, 2.07, x, 55, 2.07);
      for (let j = 1; j < 10; j++) beam(pipes, steel, 0.22, x, j * 5.8, 2.07, x, j * 5.8 + 0.22, 2.07);
    }
    sphere(pipes, beacon, 0.21, 0, 58.3, 0);
    batch(pipes);
    this.feed = pipes;

    // --- Arrestor masts, shielded fixtures and atmospheric light shafts ---
    const tank = metal(0x5a6873, 0.55, 0.66);
    for (let i = 0; i < 4; i++) {
      const x = i < 2 ? -21 : 21, z = i % 2 ? 22 : -22;
      beam(this.services, steel, 0.18, x, 0, z, x, 68, z);
      beam(this.services, orange, 0.21, x, 61, z, x, 65, z);
      sphere(this.services, beacon, 0.31, x, 68, z);
      const direction = new Vector3(x, 16, z);
      const fixture = box(this.services, graphite, 1.15, 0.46, 0.58, x, 23, z);
      fixture.quaternion.setFromUnitVectors(up, direction.clone().normalize());
      const source = box(this.services, lamp, 0.98, 0.11, 0.47, x, 23, z);
      source.quaternion.copy(fixture.quaternion);
      source.translateY(-0.235);
      const volume = mesh(this.services, new CylinderGeometry(0.32, 5.7, direction.length(), 36, 1, true),
        cone, x / 2, 15, z / 2);
      volume.quaternion.copy(fixture.quaternion);

      // --- Recessed vacuum-jacketed vessels with a common feed manifold ---
      const tx = -38 + i * 6.3, tz = -53 - (i % 2) * 2.4;
      const vessel = profile(this.services, tank, [[0, 0.65], [1.23, 0.91], [1.78, 1.44],
        [1.9, 2], [1.9, 6.3], [1.76, 6.93], [1.16, 7.38], [0, 7.61]], 0, Math.PI * 2, 24);
      vessel.position.set(tx, 0, tz);
      for (const y of [1.94, 4.12, 6.33]) beam(this.services, graphite, 1.94, tx, y, tz, tx, y + 0.079, tz);
      for (const side of [-1, 1]) {
        beam(this.services, graphite, 0.19, tx + side, 0, tz, tx + side, 1.42, tz);
        beam(this.services, steel, 0.073, tx + side * 0.3, 0.82, tz + 2, tx + side * 0.3, 7.2, tz + 2);
      }
      beam(this.services, steel, 0.15, tx, 1.32, tz, tx, 1.32, -47);
      beam(this.services, steel, 0.084, tx, 7.5, tz, tx, 8.24, tz);
      sphere(this.services, beacon, 0.106, tx, 8.25, tz);
    }
    for (const y of [0.86, 1.32]) {
      beam(this.services, steel, 0.144, -40, y, -47, -7, y, -47);
      beam(this.services, steel, 0.144, -7, y, -47, -7, y, -7);
    }
    batch(this.services);
    this.lamps.position.set(6, 8.4, 6.7);
    this.uplight.position.set(-8.8, 25, 4.8);
    this.root.add(this.lamps, this.uplight);
  }

  private readonly feed: Group;

  update(state: TimelineState, aim: number, ascentPos: Vector3, axis: Vector3) {
    const p = state.progress;
    this.root.visible = p > 0.086 && p < 0.42;
    if (!this.root.visible) return;
    // --- Move the launch site strictly opposite the vehicle's integrated 3D gravity-turn path ---
    this.root.position.set(
      -ascentPos.x - aim * axis.x,
      -MOUNT_HEIGHT - ascentPos.y - aim * axis.y,
      -ascentPos.z - aim * axis.z,
    );
    this.mist.value = ease(0.36, 0.415, p);

    // --- Assemble the mount and feed towers ---
    this.slab.position.y = -0.83 * (1 - ease(ACTS[2].start, 0.194, p));
    this.mount.scale.y = Math.max(0.001, ease(0.189, 0.215, p));
    this.mount.rotation.y = -0.4 * (1 - ease(0.19, 0.215, p));
    let tierBase = 0;
    for (let i = 0; i < this.tiers.length; i++) {
      const tier = this.tiers[i], start = 0.201 + i * 0.0063;
      const t = ease(start, start + 0.015, p);
      tier.visible = t > 0;
      tier.scale.y = t;
      tier.position.y = tierBase;
      tierBase += t * 5.8;
    }
    this.services.visible = p > 0.23;
    this.services.position.y = -11.5 * (1 - ease(0.23, 0.267, p));
    this.services.scale.y = 0.17 + 0.83 * ease(0.23, 0.282, p);
    this.feed.visible = p > 0.254;
    this.mount.visible = p > 0.189;
    this.feed.scale.y = Math.max(0.001, ease(0.254, 0.284, p));
    // --- Bring up work lights before stack integration ---
    this.power.value = 0.32 + 0.68 * ease(0.202, 0.28, p);
    this.lamps.intensity = 162 * this.power.value;
    this.uplight.intensity = 117 * ease(0.215, 0.273, p);
    this.clock.value = state.reducedMotion ? 0 : state.time;

    // --- Retract service connections and release the clamps ---
    const retract = ease(0.32, 0.345, p);
    for (let i = 0; i < this.arms.length; i++) {
      const arm = this.arms[i];
      arm.visible = p > 0.267;
      arm.scale.x = Math.max(0.001, ease(0.267, 0.285, p));
      arm.rotation.y = -1.48 * (1 - ease(0.284, 0.313, p) + retract);
    }
    for (let i = 0; i < this.clamps.length; i++) this.clamps[i].rotation.x = ease(0.351, 0.355, p) * 1.8;
  }
}
