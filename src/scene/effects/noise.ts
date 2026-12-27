import { DataTexture, RedFormat, RepeatWrapping, LinearFilter, LinearMipmapLinearFilter } from 'three/webgpu';
import { interleavedGradientNoise, screenCoordinate } from 'three/tsl';
import { randomSequence } from '../geometry.ts';

export const grain = interleavedGradientNoise(screenCoordinate);

const rng = randomSequence(1776);
const field = Float32Array.from({ length: 65536 }, rng);

// Tileable value noise. Each octave wraps on a power-of-two period.
export function noise(x: number, y: number, mask = 255) {
  const i = Math.floor(x), j = Math.floor(y);
  let u = x - i, v = y - j;
  u *= u * (3 - 2 * u);
  v *= v * (3 - 2 * v);
  const a = (j & mask) << 8, b = ((j + 1) & mask) << 8;
  const l = i & mask, r = (i + 1) & mask;
  return (field[a + l] * (1 - u) + field[a + r] * u) * (1 - v)
       + (field[b + l] * (1 - u) + field[b + r] * u) * v;
}

export function turbulence() {
  const size = 512;
  const pixels = new Uint8Array(size * size);
  for (let i = 0; i < pixels.length; i++) {
    const x = (i % size) / size, y = Math.floor(i / size) / size;
    let sum = 0;
    for (let f = 8, amplitude = 0.48; f <= 256; f *= 2, amplitude *= 0.53) {
      sum += noise(x * f, y * f, f - 1) * amplitude;
    }
    pixels[i] = Math.min(255, sum * 255);
  }
  const map = new DataTexture(pixels, size, size, RedFormat);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}
