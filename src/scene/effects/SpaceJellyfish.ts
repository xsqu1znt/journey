import {
  InstancedBufferAttribute,
  AdditiveBlending, CylinderGeometry, DoubleSide, Group, MeshBasicNodeMaterial, Sprite,
  SpriteNodeMaterial, type Texture,
} from 'three/webgpu';
import {
  cos, float, instancedBufferAttribute, length, mix, positionLocal, sin, smoothstep, texture,
  uniform, uv, varying, vec2, vec3,
} from 'three/tsl';
import type { TimelineState } from '../../timeline/types.ts';
import { smoothstep as ease } from '../../timeline/acts.ts';
import { mesh, randomSequence } from '../geometry.ts';
import { grain } from './noise.ts';

export class SpaceJellyfish {
  readonly root = new Group();
  private readonly clock = uniform(0);
  private readonly strength = uniform(0);
  constructor(map: Texture) {
    // --- Expand a hollow shock front into three fluted curtains ---
    for (let i = 0; i < 3; i++) {
      const mat = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false,
        blending: AdditiveBlending });
      const t = float(1).sub(uv().y), a = uv().x.mul(6.283185);
      const wave = sin(t.mul(19).sub(this.clock.mul(1.35)).add(i * 0.85));
      const fold = sin(a.mul(13).add(t.mul(3))).add(cos(a.mul(21).sub(t.mul(7))).mul(0.57));
      const radius = t.pow(0.72).mul(36 + i * 16).mul(float(1).add(wave.mul(0.066)).add(fold.mul(0.062))).add(1.52);
      const y = t.mul(-150 + i * 19).add(fold.mul(t).mul(8));
      mat.positionNode = vec3(positionLocal.x.mul(radius), y, positionLocal.z.mul(radius));
      const stream = texture(map, vec2(uv().x.mul(8), t.sub(this.clock.mul(0.054)).add(i * 0.21))).r;
      const ripple = texture(map, vec2(uv().x.mul(2), t.mul(4).sub(this.clock.mul(0.22)))).r;
      const blue = mix(vec3(0.12, 1.75, 3.75), vec3(1.86, 0.28, 1.79), t.mul(0.52).add(i * 0.23));
      const tint = mix(vec3(10, 4.5, 1.4), blue, smoothstep(0, 0.22, t));
      const fade = float(1).sub(smoothstep(0.25, 1, t.add(grain.sub(0.5).mul(0.08))));
      const density = stream.pow(2.3).mul(ripple.add(0.34)).mul(wave.mul(0.27).add(0.73));
      mat.colorNode = tint.mul(a.cos().mul(0.28).add(0.83));
      mat.opacityNode = density.mul(fade).mul(this.strength).mul(0.83);
      const veil = mesh(this.root, new CylinderGeometry(1, 1, 1, 96, 88, true), mat);
      veil.frustumCulled = false;
      veil.renderOrder = 3;
    }

    // --- Wisps carried radially outward at the edge of the plume ---
    const random = randomSequence(911);
    const seed = instancedBufferAttribute<'vec4'>(new InstancedBufferAttribute(Float32Array.from({ length: 720 }, random), 4), 'vec4');
    const angle = seed.x.mul(6.283), life = seed.y.add(this.clock.mul(0.056)).fract();
    const radial = life.pow(0.78).mul(seed.z.mul(42).add(27));
    const mist = new SpriteNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
    mist.positionNode = vec3(sin(angle).mul(radial), life.mul(-134), cos(angle).mul(radial));
    mist.scaleNode = vec2(seed.w.mul(11).add(1), seed.z.mul(24).add(5)).mul(life.add(0.24));
    const r = length(uv().sub(0.5)).mul(2);
    mist.colorNode = mix(vec3(0.22, 0.95, 1.84), vec3(1.61, 0.29, 1.63), varying(seed.z));
    mist.opacityNode = smoothstep(0, 0.66, texture(map, uv().mul(0.5).add(varying(seed.xy))).r
      .sub(r.mul(0.74)).add(grain.mul(0.1))).mul(varying(sin(life.mul(Math.PI)))).mul(this.strength).mul(0.23);
    const wisps = new Sprite(mist);
    wisps.count = 180;
    wisps.frustumCulled = false;
    this.root.add(wisps);
  }

  update(state: TimelineState) {
    const p = state.progress;
    this.root.visible = p > 0.45 && p < 0.56;
    if (!this.root.visible) return;
    const spread = ease(0.45, 0.495, p);
    const trail = ease(0.51, 0.56, p);
    this.strength.value = spread * (1 - trail);
    this.clock.value = state.reducedMotion ? 0 : state.time;
    this.root.position.y = -trail * 88;
    this.root.scale.set(0.17 + spread + trail, 0.42 + spread * 0.58, 0.17 + spread + trail);
  }
}
