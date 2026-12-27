import {
  DataTexture, DataUtils, EquirectangularReflectionMapping, HalfFloatType, LinearFilter,
  PMREMGenerator, RGBAFormat, type WebGPURenderer,
} from 'three/webgpu';

// Linear radiance, independent of the visible sky. The cool lower hemisphere
// provides Earthshine, while narrow strips give polished metal a legible edge.
export function makeEnvironment(renderer: WebGPURenderer) {
  const width = 512, height = width / 2;
  const data = new Uint16Array(width * height * 4);
  const half = DataUtils.toHalfFloat;
  const azimuth = Math.PI * 2 / width;
  const strip = (x: number) => Math.exp(-x * x);
  for (let j = 0; j < height; j++) {
    const latitude = (j + 0.5 - height / 2) * azimuth;
    const horizon = strip(latitude / 0.053);
    const earth = strip((latitude + 0.69) / 0.53);
    const key = strip((latitude - 0.52) / 0.042);
    const softbox = strip((latitude - 0.12) / 0.48);
    for (let i = 0; i < width; i++) {
      const theta = (i + 0.5 - width / 2) * azimuth;
      const warm = 9 * softbox * strip((theta - 0.62) / 0.078);
      const cool = 5.6 * softbox * strip((theta - 2.54) / 0.14);
      const solar = 116 * key * strip((theta + 0.8) / 0.053);
      const k = (j * width + i) * 4;
      data[k] = half(0.009 + earth * 0.084 + horizon * 0.41 + warm + cool * 0.46 + solar);
      data[k + 1] = half(0.017 + earth * 0.195 + horizon * 0.73 + warm * 0.59 + cool * 0.74 + solar * 0.92);
      data[k + 2] = half(0.044 + earth * 0.42 + horizon * 1.21 + warm * 0.29 + cool + solar * 0.79);
      data[k + 3] = 0x3c00;
    }
  }

  // --- Prefilter once and keep only the radiance mip chain ---
  const source = new DataTexture(data, width, height, RGBAFormat, HalfFloatType);
  source.mapping = EquirectangularReflectionMapping;
  source.magFilter = source.minFilter = LinearFilter;
  source.needsUpdate = true;
  const generator = new PMREMGenerator(renderer);
  try {
    return generator.fromEquirectangular(source);
  } finally {
    generator.dispose();
    source.dispose();
  }
}
