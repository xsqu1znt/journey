import {
  InstancedBufferAttribute,
  AdditiveBlending, CylinderGeometry, DoubleSide, Group, MeshBasicNodeMaterial, PlaneGeometry, PointLight, SphereGeometry,
  Sprite, SpriteNodeMaterial, Vector3, type Texture, type UniformNode,
} from 'three/webgpu';
import {
  cameraPosition, cos, dot, float, Fn, Loop, modelWorldMatrixInverse, positionLocal, instancedBufferAttribute, length, mix, normalWorldGeometry, positionWorld, sin, smoothstep,
  texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { smoothstep as ease } from '../../timeline/acts.ts';
import type { TimelineState } from '../../timeline/types.ts';
import { sampleAscentDisplacement } from '../flightPath.ts';
import { group, mesh, randomSequence } from '../geometry.ts';
import { VACUUM_EXIT, type RocketModel } from '../models/RocketModel.ts';
import { grain } from './noise.ts';

class PuffField {
  readonly opacity = uniform(0);
  readonly heat = uniform(0);
  readonly sprite: Sprite;

  constructor(map: Texture, count: number, mode: 'vent' | 'deluge' | 'rcs', clock: UniformNode<'float'>) {
    const random = randomSequence(count);
    const data = Float32Array.from({ length: count * 4 }, random);
    const seed = instancedBufferAttribute<'vec4'>(new InstancedBufferAttribute(data, 4), 'vec4');
    const a = seed.x.mul(6.283);
    const life = clock.mul(mode === 'rcs' ? 1.2 : mode === 'vent' ? 0.29 : 0.108).add(seed.z).fract();
    const radius = seed.y.mul(0.5).add(0.5).mul(life);
    const material = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    material.lights = false;
    const side = seed.x.step(0.5).mul(2).sub(1);

    // --- Advect each billboard in the emitting object's local coordinates ---
    if (mode === 'deluge') {
      const travel = life.mul(1.74).min(1);
      const spread = life.smoothstep(0.08, 0.96);
      const roll = sin(travel.mul(Math.PI)).mul(seed.w).mul(3.1);
      material.positionNode = vec3(cos(a).mul(spread).mul(28), life.pow(1.7).mul(seed.w).mul(9).add(1.64).add(roll),
        side.mul(radius).mul(57).add(sin(a).mul(spread).mul(9)));
      const size = life.mul(17).add(2.8).mul(seed.w.add(0.67));
      material.scaleNode = vec2(size.mul(1.32), size);
    } else if (mode === 'vent') {
      material.positionNode = vec3(life.mul(-6.7).add(-1.95), life.pow(1.4).mul(-5.7).add(seed.w.step(0.5).mul(13)).add(29),
        sin(a).mul(radius).mul(2));
      material.scaleNode = vec2(life.mul(4).add(0.46));
    } else {
      material.positionNode = vec3(side.mul(life.mul(6).add(2)), life.mul(-2).add(33), cos(a).mul(radius));
      material.scaleNode = vec2(life.mul(2.6).add(0.47));
    }

    // --- Dissolve the density boundary with screen-space interleaved noise ---
    const coords = uv().mul(0.48).add(varying(seed.xy));
    const cloud = texture(map, coords).r.mul(0.75).add(texture(map, coords.mul(3.1)).r.mul(0.25));
    const d = length(uv().sub(0.5)).mul(2);
    const density = cloud.mul(1.43).sub(d.mul(0.8)).add(grain.sub(0.5).mul(0.028));
    const age = varying(life);
    const fade = smoothstep(0, 0.085, age).mul(float(1).sub(smoothstep(0.59, 1, age)));
    const transmission = density.max(0).mul(-2.4).exp();
    const hot = age.mul(-4.7).exp().mul(this.heat).mul(transmission.add(0.51));
    const scatter = cloud.mul(0.53).add(uv().y.mul(0.64)).pow(2);
    const silver = mode === 'deluge' ? vec3(0.135, 0.144, 0.17) : vec3(0.29, 0.34, 0.41);
    const rim = float(1).sub(smoothstep(0.02, 0.5, density));
    material.colorNode = mix(vec3(0.011, 0.018, 0.031), silver, scatter)
      .add(vec3(2.9, 0.73, 0.114).mul(hot).mul(rim.add(0.45)).mul(float(1.46).sub(uv().y)));
    material.opacityNode = smoothstep(0.023, 0.34, density).mul(float(1).sub(smoothstep(0.75, 1, d)))
      .mul(fade).mul(this.opacity);
    this.sprite = new Sprite(material);
    this.sprite.count = count;
    this.sprite.frustumCulled = false;
    this.sprite.renderOrder = 5;
  }

  set(alpha: number, heat = 0) {
    this.sprite.visible = alpha > 0.001;
    this.opacity.value = alpha;
    this.heat.value = heat;
  }
}

export class PlumeAndSmoke {
  private readonly clock = uniform(0);
  readonly steps = uniform(14);
  private readonly ignition = uniform(0);
  private readonly burn = uniform(0);
  private readonly main: Group;
  private readonly vacuum: Group;
  private readonly light = new PointLight(0xff9c53, 0, 95);
  private readonly vent: PuffField;
  private readonly deluge: PuffField;
  private readonly deck = new Group();
  private readonly deckOpacity = uniform(0);
  private readonly deckHeat = uniform(0);
  private readonly cloudAnchor = sampleAscentDisplacement(0.422, new Vector3());
  private readonly rcs: PuffField;

  constructor(vehicle: RocketModel, pad: Group, scene: Group, map: Texture) {
    this.main = group(vehicle.booster);
    this.vacuum = group(vehicle.upper, 0, VACUUM_EXIT);
    // Keep the engine point light on the permanently visible air group so light count stays constant.
    scene.add(this.light);
    this.vent = new PuffField(map, 45, 'vent', this.clock);
    this.deluge = new PuffField(map, 178, 'deluge', this.clock);
    this.rcs = new PuffField(map, 32, 'rcs', this.clock);
    vehicle.booster.add(this.vent.sprite, this.rcs.sprite);
    pad.add(this.deluge.sprite);
    scene.add(this.deck);

    // --- Scatter ignition light through a bounded volume around the engine cluster ---
    const haze = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    haze.lights = false;
    haze.colorNode = vec3(1.86, 0.47, 0.096);
    haze.opacityNode = Fn(() => {
      const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
      const ray = positionLocal.sub(eye).normalize();
      const step = dot(positionLocal, ray).mul(-2).max(0).div(this.steps).toVar();
      const optical = float(0).toVar();
      Loop({ start: 0, end: this.steps, type: 'float' }, ({ i }) => {
        const at = positionLocal.add(ray.mul(i.add(grain).mul(step)));
        const density = texture(map, at.xy.mul(0.031).add(at.z.mul(0.016)).add(this.clock.mul(0.031))).level(float(1)).r;
        optical.addAssign(density.mul(at.length().smoothstep(2, 16).oneMinus())
          .div(dot(at, at).mul(0.16).add(1)));
      });
      return optical.mul(step).mul(this.ignition).mul(0.13);
    })();
    mesh(this.main, new SphereGeometry(16, 32, 20), haze, 0, -4).renderOrder = 6;

    // --- Three windswept strata with a localized pool of transmitted engine light ---
    for (let i = 0; i < 3; i++) {
      const mat = new MeshBasicNodeMaterial({ transparent: true, side: DoubleSide, depthWrite: false });
      mat.lights = false;
      mat.forceSinglePass = true;
      const wind = vec2(this.clock.mul(0.0024 + i * 0.0003), i * 0.37);
      const drift = uv().mul(vec2(2.1, 4.5)).add(wind);
      const broad = texture(map, drift).r;
      const warp = drift.add(vec2(broad.mul(0.27), broad.mul(0.17)));
      const ribbons = texture(map, warp.mul(vec2(1.58, 3.76))).r;
      const wisp = texture(map, warp.mul(vec2(4.7, 12))).r;
      const edge = broad.mul(0.49).add(ribbons.mul(0.34)).add(wisp.mul(0.17)).add(grain.sub(0.5).mul(0.016));
      const radius = length(positionWorld.xz);
      const depth = edge.mul(2.1);
      const transmitted = radius.mul(-0.035).exp().mul(this.deckHeat)
        .mul(depth.mul(depth.negate().exp()).mul(2.7));
      const height = positionWorld.y.sub(cameraPosition.y).abs();
      const twilight = mix(vec3(0.009, 0.014, 0.038), vec3(0.094, 0.118, 0.176), ribbons.mul(wisp).mul(1.37));
      mat.colorNode = twilight.add(vec3(2.08, 0.45, 0.051).mul(transmitted));
      mat.opacityNode = edge.smoothstep(0.316, 0.705).mul(float(1).sub(radius.smoothstep(230, 520)))
        .mul(height.smoothstep(2, 29)).mul(this.deckOpacity);
      const sheet = mesh(this.deck, new PlaneGeometry(1200, 1200), mat, 0, i * 10.5);
      sheet.rotation.x = -Math.PI / 2;
      sheet.renderOrder = 2;
    }

    // --- Nest hot cores, a shock train and the turbulent mixing layer ---
    for (const vacuum of [false, true]) {
      for (let i = 0; i < 3; i++) {
        const extent = (vacuum ? 25 : 35) * (1 + i * 0.23);
        const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false,
          side: DoubleSide, blending: AdditiveBlending });
        mat.lights = false;
        const t = float(1).sub(uv().y);
        const wave = t.mul(41).sub(this.clock.mul(3.1));
        const ripple = sin(wave).mul(0.5).add(0.5);
        const noise = texture(map, vec2(uv().x.mul(2), t.mul(3).sub(this.clock.mul(1.9)))).r;
        const edge = smoothstep(0, 0.64, noise.add(0.53).sub(t).add(grain.mul(0.07)));
        const view = cameraPosition.sub(positionWorld).normalize();
        const column = dot(normalWorldGeometry, view).abs();
        if (vacuum) {
          // Rarefied vacuum exhaust expands cleanly from the bell exit plane into a wide gossamer cone.
          mat.forceSinglePass = true;
          const streaks = texture(map, vec2(uv().x.mul(7), t.mul(1.8).sub(this.clock.mul(1.4)))).r;
          const ionized = mix(vec3(0.32, 0.44, 1.15), vec3(0.11, 0.48, 0.88), noise);
          mat.colorNode = mix(vec3(2.2, 1.15, 0.55), ionized, t.smoothstep(0.01, 0.14));
          const exitFade = t.smoothstep(0, 0.085);
          mat.opacityNode = uv().y.pow(2.55).mul(exitFade).mul(column.pow(1.55))
            .mul(edge).mul(streaks.mul(0.55).add(0.45))
            .mul(this.burn).mul(0.095 / (i + 1));
        } else {
          const core = vec3(2.9, 5.1, 8).mul(ripple.pow(3).add(0.34));
          mat.colorNode = mix(core, vec3(1.53, 0.43, 0.069), float(i / 2))
            .add(vec3(7.5, 5.7, 3.2).mul(t.mul(-9).exp()));
          mat.opacityNode = uv().y.pow(1.5).mul(edge).mul(this.ignition)
            .mul(column.smoothstep(0, 0.81)).mul(0.54 / (i + 1));
        }
        const jet = mesh(vacuum ? this.vacuum : this.main,
          new CylinderGeometry(vacuum ? 1.54 + i * 0.04 : 1.15 + i * 0.29,
            (vacuum ? 6.8 : 1.6) * (i + 0.65), extent, 40, vacuum ? 12 : 72, true), mat, 0, -extent / 2);
        const vertices = jet.geometry.getAttribute('position');
        for (let j = 0; !vacuum && j < vertices.count; j++) {
          const y = 0.5 - vertices.getY(j) / extent;
          const shape = 1 - (0.56 - i * 0.21) * Math.abs(Math.sin(y * 20.5)) * (1 - y);
          vertices.setXYZ(j, vertices.getX(j) * shape, vertices.getY(j), vertices.getZ(j) * shape);
        }
        jet.renderOrder = 4;
      }
    }
  }

  update(state: TimelineState, aim: number, ascentPos: Vector3, axis: Vector3) {
    const p = state.progress;
    this.clock.value = state.reducedMotion ? 0 : state.time;

    // --- Track engine state and local illumination ---
    const ignition = ease(0.34, 0.352, p) * (1 - ease(0.496, 0.512, p));
    this.ignition.value = ignition;
    this.light.intensity = ignition * (1150 + Math.sin(this.clock.value * 47) * 70);
    this.main.visible = ignition > 0;
    this.main.scale.y = Math.max(0.001, ignition * (0.16 + 0.84 * ease(0.351, 0.383, p)));
    if (this.main.visible) {
      this.main.updateWorldMatrix(true, false);
      this.light.position.set(0, -1.6, 0).applyMatrix4(this.main.matrixWorld);
    }
    this.burn.value = ease(0.529, 0.547, p) - ease(0.59, 0.608, p)
      + ease(0.656, 0.668, p) - ease(0.713, 0.73, p);
    this.vacuum.visible = this.burn.value > 0;
    this.vacuum.scale.y = Math.max(0.001, this.burn.value);

    // --- Roll steam through the trench and slice diagonally through the stratified cloud deck ---
    this.vent.set(0.39 * ease(0.29, 0.306, p) * (1 - ease(0.342, 0.355, p)));
    this.deluge.set(ease(0.34, 0.356, p) * (1 - ease(0.386, 0.44, p)), ignition * (1 - ease(0.356, 0.39, p)));
    this.deckOpacity.value = 0.63 * ease(0.385, 0.407, p) * (1 - ease(0.436, 0.46, p));
    this.deck.visible = this.deckOpacity.value > 0;
    // Move cloud deck strictly opposite the integrated 3D ascent path so clouds rush diagonally down-left along -axis!
    this.deck.position.set(
      this.cloudAnchor.x - ascentPos.x - aim * axis.x,
      this.cloudAnchor.y - ascentPos.y - aim * axis.y,
      this.cloudAnchor.z - ascentPos.z - aim * axis.z,
    );
    const dy = ascentPos.y - this.cloudAnchor.y;
    this.deckHeat.value = ignition * Math.exp(-Math.pow((dy - 12) / 52, 2));
    this.rcs.set(ease(0.51, 0.516, p) * (1 - ease(0.528, 0.548, p)));
  }
}
