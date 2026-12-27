import {
  AdditiveBlending, CylinderGeometry, DoubleSide, Group, MeshBasicNodeMaterial,
  PlaneGeometry, PointLight, Vector3, type Texture,
} from 'three/webgpu';
import { cameraPosition, dot, float, mix, normalWorldGeometry, positionWorld, sin, texture, uniform, uv, vec3 } from 'three/tsl';
import { noise } from '../effects/noise.ts';
import { ACTS, smoothstep as ease } from '../../timeline/acts.ts';
import type { TimelineState } from '../../timeline/types.ts';
import { batch, beam, box, drum, group, mesh, metal, profile, sphere } from '../geometry.ts';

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
  private readonly lamps = new PointLight(0xffe5ba, 0, 76);

  constructor(map: Texture) {
    const steel = metal(0x7a8a99), white = metal(0xd4dce3, 0.45), graphite = metal(0x283341);
    const orange = metal(0xd05a2e, 0.45), concrete = metal(0x515966, 0.04, 0.85);
    const beacon = new MeshBasicNodeMaterial(), lamp = new MeshBasicNodeMaterial();
    beacon.colorNode = vec3(15, 0.12, 0.027).mul(sin(this.clock.mul(4)).mul(0.5).add(0.5).pow(6).add(0.07)).mul(this.power);
    lamp.colorNode = vec3(10, 7.9, 5.7).mul(this.power);
    const cone = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending,
      side: DoubleSide, depthWrite: false });
    cone.colorNode = vec3(0.85, 0.79, 0.62);
    const chord = dot(normalWorldGeometry, cameraPosition.sub(positionWorld).normalize()).abs();
    cone.opacityNode = uv().y.pow(2).mul(this.power).mul(chord).mul(0.092);

    // --- Coastal plain, access roads and perimeter lights ---
    const terrain = metal(0x27313a, 0.06, 0.89);
    const area = positionWorld.xz;
    const sand = texture(map, area.mul(0.009)).r.mul(texture(map, area.mul(0.071)).r);
    const sea = area.x.add(sand.mul(60)).smoothstep(115, 133);
    const distance = area.length();
    const contact = distance.smoothstep(3, 18).mul(0.75).add(0.25);
    const ground = vec3(0.049, 0.042, 0.038).mul(sand.add(0.15)).mul(contact);
    const water = vec3(0.003, 0.014, 0.025).mul(sand.add(0.62));
    terrain.colorNode = mix(mix(ground, water, sea), vec3(0.004, 0.009, 0.016), distance.smoothstep(100, 430));
    terrain.roughnessNode = mix(float(0.95), float(0.38), sea);
    const plain = new PlaneGeometry(1700, 1700, 168, 168);
    const points = plain.getAttribute('position');
    for (let i = 0; i < points.count; i++) {
      const x = points.getX(i), z = points.getY(i);
      const hills = ease(130, 315, Math.hypot(x, z)) * (1 - ease(38, 116, x));
      const detail = noise(x / 84, z / 64) * 27 + noise(x / 26, z / 19) * 8;
      points.setZ(i, hills * detail);
    }
    plain.computeVertexNormals();
    mesh(this.root, plain, terrain, 0, -0.14).rotation.x = -Math.PI / 2;
    box(this.root, graphite, 8, 0.12, 340, 22, -0.07, -67);
    for (let i = 0; i < 60; i++) box(this.services, lamp, 0.17, 0.18, 0.32, 18 + 8 * (i % 2), 0, 78 - Math.floor(i / 2) * 10);
    batch(this.root);

    // --- Split foundation, trench and diverter ---
    for (const side of [-1, 1]) {
      box(this.slab, concrete, 12, 1, 24, side * 9, 0.42);
      box(this.slab, graphite, 0.54, 2.6, 21, side * 3, 1.24);
      box(this.slab, steel, 5.4, 0.29, 5.9, 0, 1.53, side * 2.4).rotation.x = side * 0.52;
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

    // --- Tank farm, arrestor masts and volumetric work lights ---
    for (let i = 0; i < 4; i++) {
      const x = i < 2 ? -21 : 21, z = i % 2 ? 22 : -22;
      beam(this.services, steel, 0.18, x, 0, z, x, 68, z);
      beam(this.services, orange, 0.21, x, 61, z, x, 65, z);
      sphere(this.services, beacon, 0.31, x, 68, z);
      box(this.services, lamp, 1.91, 0.8, 0.64, x, 23, z);
      const direction = new Vector3(x, 16, z);
      const volume = mesh(this.services, new CylinderGeometry(0.45, 8.5, direction.length(), 24, 1, true),
        cone, x / 2, 15, z / 2);
      volume.quaternion.setFromUnitVectors(up, direction.normalize());
      const tx = -33 + i * 11;
      sphere(this.services, white, 4.6, tx, 6.7, -31);
      beam(this.services, graphite, 2.78, tx, 0, -31, tx, 4.1, -31);
      beam(this.services, steel, 0.22, tx, 1.8, -31, -7, 1.8, -7);
    }
    batch(this.services);
    this.lamps.position.set(6, 18, 8);
    this.root.add(this.lamps);
  }

  private readonly feed: Group;

  update(state: TimelineState, aim: number, ascent: number) {
    const p = state.progress;
    this.root.visible = p > 0.16 && p < 0.432;
    if (!this.root.visible) return;
    this.root.position.y = -MOUNT_HEIGHT - aim - ascent - 15 * (1 - ease(0.16, 0.17, p));
    this.slab.position.y = -3 * (1 - ease(ACTS[2].start, 0.194, p));
    this.mount.scale.y = Math.max(0.001, ease(0.189, 0.215, p));
    this.mount.rotation.y = -0.4 * (1 - ease(0.19, 0.215, p));
    for (let i = 0; i < this.tiers.length; i++) {
      const tier = this.tiers[i], start = 0.201 + i * 0.0063;
      const t = ease(start, start + 0.015, p);
      tier.visible = t > 0;
      tier.scale.y = t + Math.sin(t * Math.PI * 2.5) * 0.1 * (1 - t);
      tier.position.y = i * 5.8 - (1 - t) * 2;
    }
    this.services.visible = p > 0.23;
    this.services.position.y = -11.5 * (1 - ease(0.23, 0.267, p));
    this.services.scale.y = 0.17 + 0.83 * ease(0.23, 0.282, p);
    this.feed.visible = p > 0.254;
    this.mount.visible = p > 0.189;
    this.feed.scale.y = Math.max(0.001, ease(0.254, 0.284, p));
    this.power.value = ease(0.258, 0.28, p);
    this.lamps.intensity = 320 * this.power.value;
    this.clock.value = state.reducedMotion ? 0 : state.time;
    const retract = ease(0.32, 0.345, p);
    this.tower.rotation.z = 0.205 * retract;
    for (let i = 0; i < this.arms.length; i++) {
      const arm = this.arms[i];
      arm.visible = p > 0.267;
      arm.scale.x = Math.max(0.001, ease(0.267, 0.285, p));
      arm.rotation.y = -1.48 * (1 - ease(0.284, 0.313, p) + retract);
    }
    for (let i = 0; i < this.clamps.length; i++) this.clamps[i].rotation.x = ease(0.351, 0.355, p) * 1.8;
  }
}
