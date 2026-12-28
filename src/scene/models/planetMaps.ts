import { RedFormat, RepeatWrapping, SRGBColorSpace, Texture, type WebGPURenderer } from 'three/webgpu';

function atlas(color = false, tile = false) {
  const map = new Texture();
  map.wrapS = RepeatWrapping;
  if (tile) map.wrapT = RepeatWrapping;
  map.flipY = false;
  map.anisotropy = 4;
  if (color) map.colorSpace = SRGBColorSpace;
  return map;
}

export class PlanetMaps {
  readonly day = atlas(true);
  readonly terrain = atlas();
  readonly clouds = atlas();
  readonly lroc = atlas(true);
  readonly lola = atlas();
  /** Baked sunlight for the strip of Moon the flyby passes over. */
  readonly strip = atlas();
  readonly weather = atlas(false, true);
  readonly regolith = atlas(false, true);
  private readonly controller = new AbortController();

  constructor() {
    // One channel takes a quarter of the memory.
    this.strip.format = RedFormat;
  }

  load(renderer: WebGPURenderer) {
    const gl = renderer.getContext();
    // WebGPU guarantees 8192. Check WebGL2 separately on older hardware.
    const small = (gl instanceof WebGL2RenderingContext && gl.getParameter(gl.MAX_TEXTURE_SIZE) < 8192)
      || ('deviceMemory' in navigator && Number(navigator.deviceMemory) <= 4)
      || matchMedia('(pointer: coarse)').matches;
    const base = import.meta.env.BASE_URL + 'planets/' + (small ? 'small/' : '');
    return Promise.all(this.entries().map(async ([name, map]) => {
      const { signal } = this.controller;
      try {
        const response = await fetch(base + name + '.webp', { signal });
        if (!response.ok) throw new Error(response.statusText);
        const bitmap = await createImageBitmap(await response.blob(), {
          imageOrientation: 'flipY', colorSpaceConversion: 'none',
        });
        if (signal.aborted) return bitmap.close();
        map.image = bitmap;
        map.needsUpdate = true;
        renderer.initTexture(map);
      } catch (error) {
        if (!signal.aborted) console.error('[Journey] Could not load ' + name, error);
      }
    }));
  }

  private entries() {
    const { day, terrain, clouds, lroc, lola, strip, weather, regolith } = this;
    return Object.entries({ day, terrain, clouds, lroc, lola, strip, weather, regolith });
  }

  dispose() {
    this.controller.abort();
    for (const [, map] of this.entries()) {
      map.dispose();
      if (map.image instanceof ImageBitmap) map.image.close();
    }
  }
}
