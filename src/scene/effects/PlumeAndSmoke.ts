import {
  InstancedBufferAttribute,
  AdditiveBlending, CylinderGeometry, DoubleSide, Group, MeshBasicNodeMaterial, PointLight,
  Sprite, SpriteNodeMaterial, type Texture, type UniformNode,
} from 'three/webgpu';
import {
  cos, float, instancedBufferAttribute, length, mix, sin, smoothstep,
  texture, uniform, uv, varying, vec2, vec3,
} from 'three/tsl';
import { smoothstep as ease } from '../../timeline/acts.ts';
import type { TimelineState } from '../../timeline/types.ts';
import { group, mesh, randomSequence } from '../geometry.ts';
import { VACUUM_EXIT, type RocketModel } from '../models/RocketModel.ts';
import { grain } from './noise.ts';

class PuffField {
  readonly opacity = uniform(0);
  readonly heat = uniform(0);
  readonly sprite: Sprite;

  constructor(map: Texture, count: number, mode: 'vent' | 'deluge' | 'deck' | 'rcs', clock: UniformNode<'float'>) {
    const random = randomSequence(count);
    const data = Float32Array.from({ length: count * 4 }, random);
    const seed = instancedBufferAttribute<'vec4'>(new InstancedBufferAttribute(data, 4), 'vec4');
    const a = seed.x.mul(6.283);
    const life = clock.mul(mode === 'rcs' ? 1.2 : mode === 'vent' ? 0.29 : 0.108).add(seed.z).fract();
    const radius = seed.y.mul(0.5).add(0.5).mul(life);
    const material = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const side = seed.x.step(0.5).mul(2).sub(1);

    // --- Advect each billboard in the emitting object's local coordinates ---
    if (mode === 'deluge') {
      material.positionNode = vec3(cos(a).mul(radius).mul(39), life.pow(2).mul(seed.w).mul(23).add(1.8),
        sin(a).mul(radius).mul(45).add(side.mul(life).mul(9)));
      material.scaleNode = vec2(life.mul(18).add(4).mul(seed.w.add(0.65)));
    } else if (mode === 'vent') {
      material.positionNode = vec3(life.mul(-9).add(-1.81), life.mul(-3).add(seed.w.step(0.5).mul(13)).add(29),
        sin(a).mul(radius).mul(2));
      material.scaleNode = vec2(life.mul(4).add(0.46));
    } else if (mode === 'deck') {
      material.positionNode = vec3(cos(a).mul(seed.y).mul(163), seed.w.mul(18), sin(a).mul(seed.y).mul(163));
      material.scaleNode = vec2(seed.z.mul(41).add(21), seed.w.mul(17).add(11));
    } else {
      material.positionNode = vec3(side.mul(life.mul(6).add(2)), life.mul(-2).add(33), cos(a).mul(radius));
      material.scaleNode = vec2(life.mul(2.6).add(0.47));
    }

    // --- Dissolve the density boundary with screen-space interleaved noise ---
    const coords = uv().mul(0.48).add(varying(seed.xy));
    const cloud = texture(map, coords).r.mul(0.75).add(texture(map, coords.mul(3.1)).r.mul(0.25));
    const d = length(uv().sub(0.5)).mul(2);
    const density = cloud.mul(1.32).sub(d.mul(0.73)).add(grain.sub(0.5).mul(0.13));
    const fade = mode === 'deck' ? float(1) : sin(varying(life).mul(Math.PI));
    const hot = mode === 'deck' ? varying(seed.y).mul(-6).exp() : varying(life).mul(-4.3).exp();
    const ambient = mode === 'deluge' ? vec3(0.138, 0.159, 0.192) : vec3(0.35, 0.45, 0.61);
    material.colorNode = ambient.mul(cloud.add(uv().y).pow(2)).add(vec3(4.9, 1.36, 0.27)
      .mul(this.heat).mul(hot).mul(float(1.5).sub(uv().y)));
    material.opacityNode = smoothstep(0.04, 0.48, density).mul(float(1).sub(smoothstep(0.77, 1, d)))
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
  private readonly ignition = uniform(0);
  private readonly burn = uniform(0);
  private readonly main: Group;
  private readonly vacuum: Group;
  private readonly light = new PointLight(0xff9c53, 0, 95);
  private readonly vent: PuffField;
  private readonly deluge: PuffField;
  private readonly deck: PuffField;
  private readonly rcs: PuffField;

  constructor(vehicle: RocketModel, pad: Group, scene: Group, map: Texture) {
    this.main = group(vehicle.booster);
    this.vacuum = group(vehicle.upper, 0, VACUUM_EXIT);
    this.main.add(this.light);
    this.light.position.y = -1.6;
    this.vent = new PuffField(map, 45, 'vent', this.clock);
    this.deluge = new PuffField(map, 178, 'deluge', this.clock);
    this.deck = new PuffField(map, 164, 'deck', this.clock);
    this.rcs = new PuffField(map, 32, 'rcs', this.clock);
    vehicle.booster.add(this.vent.sprite, this.rcs.sprite);
    pad.add(this.deluge.sprite);
    scene.add(this.deck.sprite);

    // --- Nest hot cores, a shock train and the turbulent mixing layer ---
    for (const vacuum of [false, true]) {
      for (let i = 0; i < 3; i++) {
        const extent = (vacuum ? 21 : 35) * (1 + i * 0.23);
        const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false,
          side: DoubleSide, blending: AdditiveBlending });
        const t = float(1).sub(uv().y);
        const wave = t.mul(41).sub(this.clock.mul(3.1));
        const ripple = sin(wave).mul(0.5).add(0.5);
        const noise = texture(map, vec2(uv().x.mul(2), t.mul(3).sub(this.clock.mul(1.9)))).r;
        const edge = smoothstep(0, 0.64, noise.add(0.53).sub(t).add(grain.mul(0.07)));
        const core = vec3(2.9, 5.1, 8).mul(ripple.pow(3).add(0.34));
        const outer = vacuum ? vec3(0.12, 0.46, 1.03) : vec3(1.53, 0.43, 0.069);
        mat.colorNode = mix(core, outer, float(i / 2)).add(vec3(7.5, 5.7, 3.2).mul(t.mul(-9).exp()));
        mat.opacityNode = uv().y.pow(1.5).mul(edge).mul(vacuum ? this.burn : this.ignition).mul(0.67 / (i + 1));
        const jet = mesh(vacuum ? this.vacuum : this.main,
          new CylinderGeometry(1.15 + i * 0.29, (vacuum ? 3.9 : 1.6) * (i + 0.46), extent, 40, 72, true), mat, 0, -extent / 2);
        const vertices = jet.geometry.getAttribute('position');
        for (let j = 0; j < vertices.count; j++) {
          const y = 0.5 - vertices.getY(j) / extent;
          const shape = 1 - (0.56 - i * 0.21) * Math.abs(Math.sin(y * 20.5)) * (1 - y);
          vertices.setXYZ(j, vertices.getX(j) * shape, vertices.getY(j), vertices.getZ(j) * shape);
        }
        jet.renderOrder = 4;
      }
    }
  }

  update(state: TimelineState, aim: number, ascent: number) {
    const p = state.progress;
    this.clock.value = state.reducedMotion ? 0 : state.time;
    const ignition = ease(0.34, 0.352, p) * (1 - ease(0.496, 0.512, p));
    this.ignition.value = ignition;
    this.light.intensity = ignition * (1150 + Math.sin(this.clock.value * 47) * 70);
    this.main.visible = ignition > 0;
    this.main.scale.y = Math.max(0.001, ignition * (0.16 + 0.84 * ease(0.351, 0.383, p)));
    this.burn.value = ease(0.529, 0.547, p) * (1 - ease(0.683, 0.712, p));
    this.vacuum.visible = this.burn.value > 0;
    this.vacuum.scale.y = Math.max(0.001, this.burn.value);
    this.vent.set(0.39 * ease(0.29, 0.306, p) * (1 - ease(0.342, 0.355, p)));
    this.deluge.set(ease(0.34, 0.356, p) * (1 - ease(0.386, 0.44, p)), ignition * (1 - ease(0.356, 0.39, p)));
    this.deck.set(0.82 * ease(0.4, 0.418, p) * (1 - ease(0.436, 0.46, p)), 0.52);
    this.deck.sprite.position.y = 282 - ascent - aim;
    this.rcs.set(ease(0.51, 0.516, p) * (1 - ease(0.528, 0.548, p)));
  }
}
