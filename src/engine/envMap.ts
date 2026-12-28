import {
  DataTexture, DataUtils, EquirectangularReflectionMapping, HalfFloatType, LinearFilter,
  PMREMGenerator, RGBAFormat, Vector3, type RenderTarget, type WebGPURenderer,
} from 'three/webgpu';
import { mix, pmremTexture, uniform } from 'three/tsl';
import { smoothstep as ease } from '../timeline/acts.ts';
import { FAR_SUN, flightAxisWorld } from '../scene/flightPath.ts';
import { noise } from '../scene/effects/noise.ts';

type Site = 'pad' | 'earth' | 'moon' | 'beyond';

const outboundDir = flightAxisWorld(1, new Vector3());
const outboundSide = new Vector3(0, 0, 1);

function panorama(generator: PMREMGenerator, site: Site) {
  const width = 384, height = width / 2;
  const data = new Uint16Array(width * height * 4);
  const half = DataUtils.toHalfFloat;
  const azimuth = Math.PI * 2 / width;
  const strip = (x: number) => Math.exp(-x * x);

  // --- Synthesize physical environment radiance per act without lifting black space ---
  for (let j = 0; j < height; j++) {
    const latitude = (j + 0.5 - height / 2) * azimuth;
    const cosLat = Math.cos(latitude), sinLat = Math.sin(latitude);
    const horizon = strip(latitude / 0.052);
    const earthDisc = ease(0.02, -0.05, latitude);
    const softbox = strip((latitude - 0.11) / 0.44);
    for (let i = 0; i < width; i++) {
      const theta = (i + 0.5 - width / 2) * azimuth;
      const cloud = noise(i / 14, j / 7, 31) * 0.62 + noise(i / 4, j / 3, 127) * 0.38;
      const k = (j * width + i) * 4;
      if (site === 'pad') {
        // Dark coastal night sky with warm sodium work-light fixtures and cool zenith falloff
        const warm = 12.5 * softbox * strip((theta - 0.62) / 0.072);
        const cool = 5.4 * softbox * strip((theta - 2.54) / 0.14);
        const lamps = strip((latitude + 0.04) / 0.024) * Math.pow(Math.cos(theta * 12), 24) * 7.5;
        const glow = strip((latitude - 0.01) / 0.075) * 0.12;
        data[k] = half(0.005 + horizon * 0.09 + glow * 0.3 + warm + cool * 0.38 + lamps);
        data[k + 1] = half(0.01 + horizon * 0.18 + glow * 0.45 + warm * 0.56 + cool * 0.68 + lamps * 0.52);
        data[k + 2] = half(0.025 + horizon * 0.36 + glow * 0.85 + warm * 0.24 + cool + lamps * 0.16);
      } else if (site === 'earth') {
        // Centered on -Y so scene.environmentRotation.z aligns Earth reflections with the true Earth direction.
        const limb = strip((latitude + 0.012) / 0.026);
        const broadClouds = earthDisc * ease(0.44, 0.78, cloud) * 0.58;
        const brightClouds = earthDisc * ease(0.62, 0.86, cloud) * 1.15;
        const ocean = earthDisc * (0.18 + 0.38 * noise(i / 28, j / 14, 15));
        const clouds = broadClouds + brightClouds;
        data[k] = half(0.0003 + clouds + ocean * 0.03 + limb * 0.28);
        data[k + 1] = half(0.0005 + clouds * 1.02 + ocean * 0.16 + limb * 0.82);
        data[k + 2] = half(0.0009 + clouds * 1.06 + ocean * 0.48 + limb * 1.85);
      } else if (site === 'moon') {
        // Centered on -Y so scene.environmentRotation.z aims lunar regolith bounce directly from the Moon.
        const lobe = -sinLat;
        const moon = ease(0.28, 0.62, lobe) * (0.42 + 1.18 * cloud);
        const rimArc = strip((lobe - 0.38) / 0.07) * 0.42;
        data[k] = half(0.0003 + moon + rimArc);
        data[k + 1] = half(0.0004 + moon * 0.97 + rimArc * 0.96);
        data[k + 2] = half(0.0008 + moon * 0.93 + rimArc * 0.92);
      } else {
        // Baked in the environmentRotation.z = -PI world frame: worldDir = (-x, -y, z).
        const wx = -cosLat * Math.cos(theta), wy = -sinLat, wz = cosLat * Math.sin(theta);
        // Flight rotates this reference direction onto the ship-to-star ray each frame.
        const starDot = Math.max(-1, Math.min(1, wx * FAR_SUN.x + wy * FAR_SUN.y + wz * FAR_SUN.z));
        const starAng = Math.acos(starDot);
        const starCore = strip(starAng / 0.065) * 26;
        const starHalo = strip(starAng / 0.22) * 1.5;
        const plDot = Math.max(-1, Math.min(1, wx * outboundDir.x + wy * outboundDir.y + wz * outboundDir.z));
        const plAng = Math.acos(plDot);
        const planetArc = strip(plAng / 0.34) * 1.45;
        // Grazing icy-ring bounce and warm aft specular highlights so crinkled Kapton catches rich glints on every face.
        const sideDot = Math.max(-1, Math.min(1, wx * outboundSide.x + wy * outboundSide.y + wz * outboundSide.z));
        const ringBounce = strip((plDot - 0.32) / 0.34) * strip((Math.abs(sideDot) - 0.72) / 0.28) * 1.55;
        const aftHighlight = strip((plDot + 0.86) / 0.16) * strip((sideDot - 0.25) / 0.22) * 3.8;
        const aftScatter = strip((plDot + 0.72) / 0.34) * 0.42 + aftHighlight;
        const milky = strip((wy * 0.8 + wz * 0.22) / 0.26) * ease(0.42, 0.82, cloud) * 0.16;
        data[k] = half(0.0003 + starCore + starHalo + planetArc * 0.58 + ringBounce * 0.95 + aftScatter * 0.92 + milky * 0.56);
        data[k + 1] = half(0.0004 + starCore * 0.86 + starHalo * 0.72 + planetArc * 0.82 + ringBounce * 0.86 + aftScatter * 0.76 + milky * 0.68);
        data[k + 2] = half(0.0008 + starCore * 0.62 + starHalo * 0.44 + planetArc * 1.05 + ringBounce * 0.74 + aftScatter * 0.54 + milky * 0.96);
      }
      data[k + 3] = 0x3c00;
    }
  }

  // --- Prefilter once and keep only the radiance mip chain ---
  const source = new DataTexture(data, width, height, RGBAFormat, HalfFloatType);
  source.mapping = EquirectangularReflectionMapping;
  source.magFilter = source.minFilter = LinearFilter;
  source.needsUpdate = true;
  try {
    return generator.fromEquirectangular(source);
  } finally {
    source.dispose();
  }
}

export function makeEnvironment(renderer: WebGPURenderer) {
  const generator = new PMREMGenerator(renderer);
  const targets: RenderTarget[] = [];
  let pad: RenderTarget, earth: RenderTarget, moon: RenderTarget, beyond: RenderTarget;
  try {
    pad = panorama(generator, 'pad'); targets.push(pad);
    earth = panorama(generator, 'earth'); targets.push(earth);
    moon = panorama(generator, 'moon'); targets.push(moon);
    beyond = panorama(generator, 'beyond'); targets.push(beyond);
  } catch (error) {
    for (const target of targets) target.dispose();
    throw error;
  } finally {
    generator.dispose();
  }

  const orbit = uniform(0), coast = uniform(0), deep = uniform(0), level = uniform(1);
  const earthBlend = mix(pmremTexture(pad.texture), pmremTexture(earth.texture), orbit);
  const moonBlend = mix(earthBlend, pmremTexture(moon.texture), coast);
  const node = mix(moonBlend, pmremTexture(beyond.texture), deep).mul(level);

  return {
    texture: pad.texture, node,
    update(p: number) {
      orbit.value = ease(0.36, 0.54, p);
      coast.value = ease(0.735, 0.785, p);
      deep.value = ease(0.895, 0.930, p);
      // Keep specular reflections vivid in orbit, lunar flyby and deep space while keeping shadows deep.
      level.value = 0.62 + 0.36 * orbit.value - 0.10 * coast.value + 0.28 * deep.value;
    },
    dispose() {
      pad.dispose();
      earth.dispose();
      moon.dispose();
      beyond.dispose();
    },
  };
}
