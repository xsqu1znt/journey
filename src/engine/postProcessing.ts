import {
  ACESFilmicToneMapping, Layers, MeshBasicNodeMaterial, RenderPipeline, SRGBColorSpace, Vector2, Vector3, Vector4,
  WebGPUBackend, type Object3D, type PerspectiveCamera, type Scene, type WebGPURenderer,
} from 'three/webgpu';
import {
  Break, Fn, If, Loop, builtinAOContext, dot, float, getScreenPosition, getViewPosition, mix,
  normalViewGeometry, pass, reflect, renderOutput, screenUV, sin, textureSize, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { smoothstep as ease } from '../timeline/acts.ts';
import { grain } from '../scene/effects/noise.ts';

function makePass(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera, occlusion: boolean) {
  // --- Keep multisampled colour independent of single-sample normal/depth reads ---
  const beauty = pass(scene, camera, { samples: 4 });
  const hdr = beauty.getTextureNode();
  const weight = uniform(0), exposure = uniform(1);
  const reflections = uniform(0), steps = uniform(22);
  const up = uniform(new Vector3());

  let prepass: ReturnType<typeof pass> | null = null;
  let normals: MeshBasicNodeMaterial | null = null;
  let ambient: ReturnType<typeof ao> | null = null;
  let prepassDepth: ReturnType<ReturnType<typeof pass>['getTextureNode']> | null = null;
  let base = hdr.rgb;

  // --- Allocate the layer-1 prepass, GTAO and wet-pad SSR only for the full WebGPU pass ---
  if (occlusion) {
    prepass = pass(scene, camera, { samples: 0 });
    const layers = new Layers();
    layers.set(1);
    prepass.setLayers(layers);
    normals = new MeshBasicNodeMaterial();
    normals.lights = false;
    normals.fragmentNode = vec4(normalViewGeometry, 1);
    prepass.overrideMaterial = normals;
    const depth = prepass.getTextureNode('depth');
    prepassDepth = depth;
    const normalTex = prepass.getTextureNode();
    ambient = ao(depth, normalTex, camera);
    ambient.samples.value = 12;
    ambient.resolutionScale = 0.62;

    // --- Filter in AO texels, rejecting taps on the other side of a silhouette ---
    const field = ambient.getTextureNode();
    const texel = vec2(1).div(vec2(textureSize(field, 0)));
    const center = depth.sample(screenUV).r;
    let sum = field.sample(screenUV).r.mul(2);
    let total: typeof sum = float(2);
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const at = screenUV.add(texel.mul(vec2(x, y)));
      const delta = depth.sample(at).r.sub(center).abs();
      const valid = delta.div(center.oneMinus().max(0.0001)).smoothstep(0.003, 0.024).oneMinus();
      sum = sum.add(field.sample(at).r.mul(valid));
      total = total.add(valid);
    }
    beauty.contextNode = builtinAOContext(mix(float(1), sum.div(total), weight));

    // --- Trace wet-pad and tidal-apron reflections with Fresnel response and subtle ripple stretch ---
    const projection = uniform(camera.projectionMatrix), inverse = uniform(camera.projectionMatrixInverse);
    const reflected = Fn(() => {
      const light = vec3(0).toVar();
      If(reflections.greaterThan(0), () => {
        const n = normalTex.sample(screenUV).xyz;
        const surface = getViewPosition(screenUV, depth.sample(screenUV).r, inverse);
        const direction = surface.normalize();
        const grazing = dot(direction, n).abs().oneMinus().clamp();
        const upDot = dot(n, up);
        If(upDot.greaterThan(0.78).and(surface.z.greaterThan(-170)), () => {
          const ray = reflect(direction, n);
          const fresnel = grazing.pow(3.1).mul(0.92).add(0.08).mul(upDot.smoothstep(0.78, 0.9));
          const ripple = sin(surface.x.mul(1.7).add(surface.z.mul(2.9))).mul(0.00075);
          // Deterministic quadratic stepping avoids screen-space stipple noise on wet terrain
          Loop({ start: 1, end: steps, type: 'float' }, ({ i }) => {
            const t = i.div(steps);
            const dist = t.mul(t).mul(64).add(0.12);
            const point = surface.add(ray.mul(dist));
            const at = getScreenPosition(point, projection);
            const edge = at.sub(0.5).abs();
            If(edge.x.max(edge.y).greaterThan(0.5), () => { Break(); });
            const z = getViewPosition(at, depth.sample(at).r, inverse).z;
            const penetration = z.sub(point.z);
            If(penetration.greaterThan(0.028), () => {
              // Single midpoint step refines the intersection between consecutive quadratic samples
              const prevT = i.sub(0.5).div(steps);
              const midPoint = surface.add(ray.mul(prevT.mul(prevT).mul(64).add(0.12)));
              const midAt = getScreenPosition(midPoint, projection);
              const midZ = getViewPosition(midAt, depth.sample(midAt).r, inverse).z;
              const useMid = midZ.sub(midPoint.z).greaterThan(0.028);
              const hitAt = useMid.select(midAt, at);
              const hitPen = useMid.select(midZ.sub(midPoint.z), penetration);
              const hitEdge = hitAt.sub(0.5).abs();
              const fade = hitEdge.x.max(hitEdge.y).smoothstep(0.41, 0.5).oneMinus()
                .mul(hitPen.smoothstep(0.42, 4.2).oneMinus()).mul(t.oneMinus());
              const spread = vec2(0.00055, 0.0024).mul(t.add(0.35));
              const sampleUV = hitAt.add(vec2(ripple, 0)).clamp(vec2(0.001), vec2(0.999));
              const color = hdr.sample(sampleUV).level(float(0)).rgb.mul(2)
                .add(hdr.sample(sampleUV.add(spread)).level(float(0)).rgb)
                .add(hdr.sample(sampleUV.sub(spread)).level(float(0)).rgb).mul(0.25);
              light.assign(color.min(3.8).mul(fade).mul(surface.z.smoothstep(-170, -92))
                .mul(fresnel).mul(reflections));
              Break();
            });
          });
        });
      });
      return light;
    })();
    base = hdr.rgb.add(reflected);
  }

  // --- Integrate the visible corona radially, occluded by planetary limbs and local craft ---
  const sunUV = uniform(new Vector2()), shafts = uniform(0), aspect = uniform(1);
  const projScale = uniform(new Vector2(1, 1)), projOffset = uniform(new Vector2(0, 0));
  const bodies = [
    uniform(new Vector4(0, 0, -1, 0)),
    uniform(new Vector4(0, 0, -1, 0)),
    uniform(new Vector4(0, 0, -1, 0)),
  ] as const;
  const rays = Fn(() => {
    const sum = vec3(0).toVar();
    const delta = sunUV.sub(screenUV);
    const radius = delta.mul(vec2(aspect, 1)).length();
    If(shafts.greaterThan(0).and(radius.lessThan(0.32)), () => {
      const vis = float(1).toVar();
      Loop({ start: 0, end: steps, type: 'float' }, ({ i }) => {
        const t = i.add(grain).div(steps);
        const at = screenUV.add(delta.mul(t));
        const ndc = vec2(at.x.mul(2).sub(1), float(1).sub(at.y.mul(2)));
        const dir = vec3(ndc.add(projOffset).mul(projScale), -1).normalize();
        for (const body of bodies) {
          const b = dot(dir, body.xyz);
          const dist = dot(body.xyz, body.xyz).max(0.0001).sqrt();
          const perp = dot(body.xyz, body.xyz).sub(b.mul(b)).max(0).sqrt();
          // Constant angular penumbra keeps large limbs crisp while avoiding a hard shadow wedge behind distant bodies.
          const penumbra = dist.mul(0.009).max(body.w.mul(0.012));
          const clear = perp.sub(body.w).div(penumbra).smoothstep(-0.5, 1.35);
          vis.mulAssign(body.w.greaterThan(0).and(b.greaterThan(0)).select(clear, float(1)));
        }
        if (prepassDepth) {
          vis.mulAssign(prepassDepth.sample(at).r.smoothstep(0.999, 0.99999));
        }
        const source = hdr.sample(at).level(float(0)).rgb.sub(0.34).max(0).min(2);
        sum.addAssign(source.mul(vis).mul(t.mul(t)));
      });
    });
    return sum.div(steps).mul(shafts).mul(radius.smoothstep(0, 0.30).oneMinus().pow2());
  })();

  // --- Resolve highlights in linear light before the film curve ---
  // Keep bloom above NASA cloud and regolith peaks so only engines, lamps and stars bloom.
  const glow = bloom(hdr, 0.22, 0.38, 1.32);
  glow.smoothWidth.value = 0.34;
  const offset = screenUV.sub(0.5);
  const shade = float(1).sub(dot(offset, offset).mul(0.27));
  const lit = vec4(base.add(rays).add(glow.rgb).mul(shade).mul(exposure), 1);
  const display = renderOutput(lit, ACESFilmicToneMapping, SRGBColorSpace, false);
  const pipeline = new RenderPipeline(renderer, vec4(display.rgb.add(grain.sub(0.5).div(255)), 1));
  pipeline.outputColorTransform = false;
  return {
    pipeline, beauty, prepass, normals, ambient, weight, glow, exposure, reflections, steps, up,
    sunUV, shafts, aspect, projScale, projOffset, bodies,
    dispose() {
      pipeline.dispose();
      ambient?.dispose();
      glow.dispose();
      beauty.dispose();
      normals?.dispose();
      prepass?.dispose();
    },
  };
}

export class PostProcessing {
  private readonly plain: ReturnType<typeof makePass>;
  private nearby?: ReturnType<typeof makePass>;
  private bypass = false;

  constructor(private renderer: WebGPURenderer, private scene: Scene, private camera: PerspectiveCamera) {
    this.plain = makePass(renderer, scene, camera, false);
    if (!(renderer.backend instanceof WebGPUBackend)) return;
    try {
      this.nearby = makePass(renderer, scene, camera, true);
    } catch (error) {
      console.warn('[Journey] Ambient occlusion unavailable', error);
    }
  }

  quality(level: number) {
    const ambient = this.nearby?.ambient;
    if (ambient) {
      ambient.resolutionScale = level === 0 ? 0.62 : level === 1 ? 0.5 : 0.38;
    }
    const scale = level === 0 ? 0.5 : level === 1 ? 0.4 : 0.29;
    this.plain.steps.value = [22, 14, 8][level];
    if (this.nearby) this.nearby.steps.value = this.plain.steps.value;
    this.plain.glow.setResolutionScale(scale);
    this.nearby?.glow.setResolutionScale(scale);
  }

  // Compile pipelines asynchronously into the active beauty/prepass targets without mutating live poses.
  async warmAsync(targets: Object3D[], exclude: Object3D[], includePrepass: boolean) {
    if (this.bypass) return;
    const passSet = this.nearby ?? this.plain;
    const saved = new Map<Object3D, { visible: boolean; culled: boolean }>();
    const remember = (obj: Object3D) => {
      if (!saved.has(obj)) saved.set(obj, { visible: obj.visible, culled: obj.frustumCulled });
    };
    const show = (obj: Object3D) => {
      for (let p: Object3D | null = obj.parent; p && p !== this.scene; p = p.parent) {
        remember(p);
        p.visible = true;
      }
      obj.traverse(child => {
        remember(child);
        child.visible = true;
        child.frustumCulled = false;
      });
    };
    const hide = (obj: Object3D) => {
      remember(obj);
      obj.visible = false;
    };
    const restore = () => {
      for (const [obj, state] of saved) {
        obj.visible = state.visible;
        obj.frustumCulled = state.culled;
      }
      saved.clear();
    };

    // PassNode.compileAsync projects synchronously before awaiting pipeline compilation,
    // so visibility and frustum flags can be restored immediately without affecting live frames.
    const works: Promise<void>[] = [];
    try {
      for (const target of targets) show(target);
      for (const hidden of exclude) hide(hidden);
      works.push(passSet.beauty.compileAsync(this.renderer));
      if (this.nearby) works.push(this.plain.beauty.compileAsync(this.renderer));
    } finally {
      restore();
    }
    await Promise.all(works);

    if (includePrepass && passSet.prepass && passSet.normals) {
      const prevLayers = this.camera.layers.mask;
      const prevOverride = this.scene.overrideMaterial;
      let prepassWork: Promise<void>;
      try {
        for (const target of targets) show(target);
        for (const hidden of exclude) hide(hidden);
        this.camera.layers.set(1);
        this.scene.overrideMaterial = passSet.normals;
        prepassWork = passSet.prepass.compileAsync(this.renderer);
      } finally {
        this.camera.layers.mask = prevLayers;
        this.scene.overrideMaterial = prevOverride;
        restore();
      }
      await prepassWork;
    }
  }

  render(p: number, source: Vector3, occluders: readonly [Vector4, Vector4, Vector4]) {
    // --- Use the prepass only while local geometry can occupy the frame ---
    const weight = ease(0.151, 0.19, p) * (1 - ease(0.985, 0.999, p));
    const active = weight > 0 && this.nearby ? this.nearby : this.plain;
    active.up.value.set(0, 1, 0).transformDirection(this.camera.matrixWorldInverse);
    active.reflections.value = active.steps.value > 8
      ? 0.54 * ease(0.15, 0.195, p) * (1 - ease(0.337, 0.355, p)) : 0;
    active.aspect.value = this.camera.aspect;
    const m = this.camera.projectionMatrix.elements;
    active.projScale.value.set(1 / m[0], 1 / m[5]);
    active.projOffset.value.set(m[8], m[9]);
    for (let i = 0; i < 3; i++) active.bodies[i].value.copy(occluders[i]);
    active.sunUV.value.set(0.5 + source.x * 0.5, 0.5 - source.y * 0.5);
    const edgeFade = (1 - ease(0.92, 1.04, Math.abs(source.x))) * (1 - ease(0.92, 1.04, Math.abs(source.y)));
    active.shafts.value = source.z < 1 && source.z > 0 && edgeFade > 0
      ? 0.21 * ease(0.37, 0.45, p) * edgeFade : 0;
    active.weight.value = 0.86 * weight;
    // Hold orbital and deep-space exposure just under unity so NASA clouds and lunar regolith never clip.
    active.exposure.value = 1 + 0.26 * ease(0.133, 0.22, p) - 0.37 * ease(0.34, 0.41, p)
      + 0.08 * ease(0.49, 0.58, p);
    if (active.ambient) {
      active.ambient.radius.value = 1.74 - 1.02 * ease(0.49, 0.59, p);
      active.ambient.thickness.value = active.ambient.radius.value * 0.86;
    }

    // --- Restore renderer state if a backend fails during a draw ---
    try {
      if (this.bypass) this.renderer.render(this.scene, this.camera);
      else active.pipeline.render();
    } catch (error) {
      // A backend can defer validation until the first draw. Restore the canvas
      // state before switching subsequent frames to a simpler path.
      this.renderer.setMRT(null);
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(0x000000, 1);
      this.renderer.toneMapping = ACESFilmicToneMapping;
      this.renderer.outputColorSpace = SRGBColorSpace;
      if (active === this.nearby && !this.bypass) {
        const failed = this.nearby;
        this.nearby = undefined;
        console.warn('[Journey] Disabled GTAO after a backend error', error);
        failed.dispose();
      } else if (!this.bypass) {
        this.bypass = true;
        console.warn('[Journey] Switching to direct rendering', error);
      } else {
        throw error;
      }
    }
  }

  dispose() {
    this.nearby?.dispose();
    this.plain.dispose();
  }
}
