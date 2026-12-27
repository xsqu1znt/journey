import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three/webgpu';
import { smoothstep } from '../../timeline/acts.ts';
import { noise } from '../effects/noise.ts';
import { randomSequence } from '../geometry.ts';

function atlas(data: Uint8Array, width: number) {
  const map = new DataTexture(data, width, width / 2);
  map.wrapS = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}

// Coastline control points in longitude and latitude. The blurred mask is
// perturbed at several frequencies before classifying shoals, coasts and land.
function continents(w: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = w / 2;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Missing canvas support for terrain generation');
  context.filter = 'blur(' + Math.round(w / 146) + 'px)';
  context.fillStyle = 'white';
  const shapes = [
    [-168,66,-150,71,-131,69,-114,73,-93,74,-80,64,-94,58,-79,51,-65,60,-53,48,-71,41,-80,32,-81,24,-86,30,-97,26,-94,18,-86,21,-77,8,-84,9,-106,20,-119,32,-125,47,-133,55,-151,61,-164,57],
    [-79,9,-70,12,-54,5,-49,0,-35,-6,-40,-20,-53,-33,-57,-39,-67,-55,-74,-51,-73,-32,-70,-19,-81,-6],
    [-73,79,-53,83,-19,81,-23,69,-42,60,-49,64,-55,75],
    [-17,15,-10,29,0,36,12,37,22,32,33,31,43,12,51,11,44,0,40,-12,35,-23,26,-34,17,-35,11,-17,13,-1,8,5,-5,5,-14,10],
    [-10,36,-9,44,1,44,9,53,24,56,22,61,6,57,16,68,34,70,41,65,61,69,78,73,105,77,118,70,145,72,180,67,178,58,163,62,155,50,138,55,134,43,121,38,122,29,108,21,106,10,98,16,103,3,93,16,87,22,78,7,68,23,57,26,46,29,57,19,44,13,35,30,30,38,22,38,16,45,12,43,9,45,1,42,-2,37],
    [113,-22,120,-16,132,-12,138,-18,143,-11,154,-26,147,-38,134,-33,127,-31,115,-35],
    [95,5,106,-6,116,-9,109,-9,99,-3],[108,4,118,7,119,-5,110,-4],
    [131,-2,141,-3,151,-10,138,-8],[47,-15,50,-13,47,-26,44,-21],
    [130,31,136,36,145,44,141,36],[166,-46,177,-37,173,-43],[-9,51,-5,58,1,51],
  ];
  for (const points of shapes) {
    context.beginPath();
    for (let j = 0; j < points.length; j += 2) {
      context.lineTo((points[j] + 180) * w / 360, (points[j + 1] + 90) * w / 360);
    }
    context.closePath();
    context.fill();
  }
  return context.getImageData(0, 0, w, w / 2).data;
}

// Pack elevation, vegetation, night lights and an independently advected cloud
// field in a single mipmapped texture. All orbital views share the same atlas.
export function earthMap(w = 2048) {
  const coast = continents(w);
  const pixels = new Uint8Array(w * w * 2);
  const random = randomSequence(8524);
  const h = w / 2;
  for (let y = 0; y < h; y++) {
    const latitude = Math.abs(2 * y / h - 1);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const u = x * 32 / w, v = y * 32 / w;
      const a = noise(u, v, 31), b = noise(u * 3, v * 3), c = noise(u * 13, v * 13);
      const dx = Math.round((a * 0.58 + b * 0.29 + c * 0.13 - 0.5) * w * 0.04);
      const dy = Math.round((noise(u + 13, v, 31) * 0.72 + c * 0.28 - 0.5) * w * 0.034);
      const edge = coast[(Math.min(h - 1, Math.max(0, y + dy)) * w + ((x + dx) & (w - 1))) * 4 + 3] / 255;
      const terrain = a * 0.36 + b * 0.3 + c * 0.19 + random() * 0.15;
      const level = (edge - 0.41) * 0.48 + (terrain - 0.5) * 0.79;
      const arid = smoothstep(0.21, 0.33, latitude) * (1 - smoothstep(0.34, 0.46, latitude));
      const city = level > 0 && latitude < 0.66 ? smoothstep(0.6, 0.94, noise(u * 4, v * 4) + c * 0.13) : 0;
      const swirl = (noise(u * 0.5, v * 0.5, 15) - 0.5) * 3.2;
      const s = u + swirl + 0.22 * b, t = v * 1.75 + 0.52 * a + 0.15 * c;
      const cloud = noise(s, t, 31) * 0.42 + noise(s * 2, t * 2, 63) * 0.26 +
        noise(s * 4, t * 4, 127) * 0.17 + noise(s * 8, t * 8) * 0.1 + c * 0.05;
      pixels[i] = Math.min(255, Math.max(0, (level + 0.5) * 255));
      pixels[i + 1] = Math.min(255, (arid * 0.57 + terrain * 0.57) * 255);
      pixels[i + 2] = Math.round(city * random() ** 5 * 255);
      pixels[i + 3] = smoothstep(0.443, 0.73, cloud) * 255;
    }
  }
  return atlas(pixels, w);
}

export function lunarMap(w = 1536) {
  // --- Excavate nested bowls with raised rims and ejecta aprons ---
  const h = w / 2, relief = new Float32Array(w * h);
  const pixels = new Uint8Array(w * h * 4);
  const random = randomSequence(380650);
  for (let i = 0; i < 12500; i++) {
    const x = random() * w, y = random() * h;
    const radius = Math.min(53, 0.75 / Math.pow(random() + 0.002, 0.75));
    const flatten = Math.max(0.26, Math.sin(y / h * Math.PI));
    const bound = Math.ceil(radius * 1.55 / flatten);
    for (let v = Math.max(0, Math.floor(y - radius * 1.55)); v <= Math.min(h - 1, y + radius * 1.55); v++) {
      for (let u = Math.floor(x - bound); u <= x + bound; u++) {
        const dx = (u - x) * flatten, dy = v - y;
        const d = Math.sqrt(dx * dx + dy * dy) / radius;
        if (d >= 1.55) continue;
        const rim = Math.exp(-((d - 0.96) ** 2) * 56);
        const bowl = smoothstep(0.5, 0.97, d) - 1;
        relief[v * w + (u + w) % w] += (rim * 0.45 + bowl + 0.26 * Math.max(0, 1 - d * 4)) * Math.sqrt(radius);
      }
    }
  }

  // --- Combine highlands and basalt plains with small-scale relief ---
  for (let i = 0; i < relief.length; i++) {
    const x = (i % w) * 16 / w, y = Math.floor(i / w) * 16 / w;
    const speck = noise(x * 14, y * 14) * 0.56 + random() * 0.44;
    const maria = smoothstep(0.35, 0.65, noise(x * 0.5, y * 0.5, 7) * 0.79 + noise(x * 2, y * 2, 31) * 0.21);
    pixels[i * 4] = Math.min(255, Math.max(0, 124 + relief[i] * 14 + (speck - 0.5) * 20));
    pixels[i * 4 + 1] = Math.min(255, 61 + maria * 94 + speck * 50 + Math.max(0, relief[i]) * 17);
    pixels[i * 4 + 3] = 255;
  }
  return atlas(pixels, w);
}
