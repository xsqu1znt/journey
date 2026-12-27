import {
  ACESFilmicToneMapping, RenderPipeline, SRGBColorSpace, type PerspectiveCamera, type Scene,
  type WebGPURenderer,
} from 'three/webgpu';
import { dot, float, mix, mrt, normalView, output, pass, renderOutput, screenUV, uniform, vec4 } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { smoothstep as ease } from '../timeline/acts.ts';
import { grain } from '../scene/effects/noise.ts';

function makePass(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera, occlusion: boolean) {
  const beauty = pass(scene, camera, { samples: 0 });
  if (occlusion) beauty.setMRT(mrt({ output, normal: normalView }));
  const hdr = beauty.getTextureNode('output');
  const ambient = occlusion ? ao(beauty.getTextureNode('depth'), beauty.getTextureNode('normal'), camera) : null;
  const weight = uniform(0);
  if (ambient) {
    ambient.radius.value = 1.62;
    ambient.thickness.value = 1.15;
    ambient.samples.value = 12;
    ambient.resolutionScale = 0.6;
  }
  const glow = bloom(hdr, 0.36, 0.46, 1.04);
  glow.smoothWidth.value = 0.31;
  const attenuated = ambient ? hdr.rgb.mul(mix(float(1), ambient.getTextureNode().r, weight)) : hdr.rgb;
  const offset = screenUV.sub(0.5);
  const shade = float(1).sub(dot(offset, offset).mul(0.27));
  const lit = vec4(attenuated.add(glow.rgb).mul(shade), 1);
  const display = renderOutput(lit, ACESFilmicToneMapping, SRGBColorSpace, false);
  const pipeline = new RenderPipeline(renderer, vec4(display.rgb.add(grain.sub(0.5).div(255)), 1));
  pipeline.outputColorTransform = false;
  return {
    pipeline, ambient, weight, glow,
    dispose() {
      pipeline.dispose();
      ambient?.dispose();
      glow.dispose();
      beauty.dispose();
    },
  };
}

export class PostProcessing {
  private readonly plain: ReturnType<typeof makePass>;
  private nearby?: ReturnType<typeof makePass>;
  private bypass = false;

  constructor(private renderer: WebGPURenderer, private scene: Scene, private camera: PerspectiveCamera) {
    this.plain = makePass(renderer, scene, camera, false);
    try {
      this.nearby = makePass(renderer, scene, camera, true);
    } catch (error) {
      console.warn('[Journey] Ambient occlusion unavailable', error);
    }
  }

  quality(level: number) {
    const ambient = this.nearby?.ambient;
    if (ambient) {
      ambient.samples.value = level === 0 ? 12 : level === 1 ? 8 : 4;
      ambient.resolutionScale = level === 0 ? 0.6 : level === 1 ? 0.48 : 0.35;
    }
    const scale = level === 0 ? 0.5 : level === 1 ? 0.4 : 0.29;
    this.plain.glow.setResolutionScale(scale);
    this.nearby?.glow.setResolutionScale(scale);
  }

  render(p: number) {
    const weight = ease(0.166, 0.206, p) * (1 - ease(0.407, 0.474, p))
      + ease(0.521, 0.567, p) * (1 - ease(0.824, 0.89, p));
    const active = weight > 0 && this.nearby ? this.nearby : this.plain;
    active.weight.value = 0.59 * weight;
    try {
      if (this.bypass) this.renderer.render(this.scene, this.camera);
      else active.pipeline.render();
    } catch (error) {
      // A backend can defer validation until the first draw. Restore the canvas
      // state before switching subsequent frames to a simpler path.
      this.renderer.setMRT(null);
      this.renderer.setRenderTarget(null);
      this.renderer.toneMapping = ACESFilmicToneMapping;
      this.renderer.outputColorSpace = SRGBColorSpace;
      if (active === this.nearby && !this.bypass) {
        this.nearby.dispose();
        this.nearby = undefined;
        console.warn('[Journey] Disabled GTAO after a backend error', error);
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
