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
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Missing canvas support for terrain generation');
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
  // --- Blur the combined silhouette in two sliding passes. Canvas filters
  // otherwise allocate and blur a full-size surface for each continent. ---
  const h = w / 2, pixels = context.getImageData(0, 0, w, h).data;
  const radius = Math.round(w / 134), n = 2 * radius + 1;
  const row = new Uint16Array(w * h), coast = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = -radius; x < w; x++) {
      const i = y * w + x;
      if (x + radius < w) sum += pixels[4 * (i + radius) + 3];
      if (x > radius) sum -= pixels[4 * (i - radius - 1) + 3];
      if (x >= 0) row[i] = sum;
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -radius; y < h; y++) {
      if (y + radius < h) sum += row[(y + radius) * w + x];
      if (y > radius) sum -= row[(y - radius - 1) * w + x];
      if (y >= 0) coast[y * w + x] = sum / (n * n);
    }
  }
  return coast;
}

// Make a low-frequency wind field once. Rotate patches of the flow around
// storm centres, then bilinearly sample it when laying down the filaments.
function windField() {
  const field = new Float32Array(257 * 129 * 2);
  for (let y = 0; y <= 128; y++) {
    for (let x = 0; x <= 256; x++) {
      const u = x / 8, v = y / 8, k = (y * 257 + x) * 2;
      const a = noise(u, v, 31), b = noise(u * 2, v * 2, 63);
      const cx = Math.floor(u / 4), cy = Math.floor(v / 4);
      const dx = u - cx * 4 - 1.5 - noise(cx, cy, 7);
      const dy = v - cy * 4 - 1.5 - noise(cx + 3, cy, 7);
      const spin = Math.max(0, 1 - (dx * dx + dy * dy) / 1.42);
      const angle = (v < 8 ? -1 : 1) * spin * spin * (0.35 + noise(cx, cy + 4, 7) * 2.93);
      const sn = Math.sin(angle), cs = Math.cos(angle) - 1;
      field[k] = (a - 0.5) * 1.24 + dx * cs - dy * sn;
      field[k + 1] = (b - 0.5) * 0.16 + (a - 0.5) * 0.49 + dx * sn + dy * cs;
    }
  }
  return field;
}

// Pack elevation, aridity, night lights and independently advected clouds.
export function earthMap(w = 1024) {
  const coast = continents(w), wind = windField();
  const pixels = new Uint8Array(w * w * 2);
  const random = randomSequence(8524);
  const h = w / 2;
  for (let y = 0; y < h; y++) {
    const latitude = Math.abs(2 * y / h - 1);
    const arid = smoothstep(0.18, 0.29, latitude) * (1 - smoothstep(0.35, 0.46, latitude));
    const v = y * 32 / w, row = Math.floor(v * 8), fy = v * 8 - row;
    const shear = Math.sin(v * 1.61) * 0.46;
    for (let x = 0; x < w; x++) {
      // --- Distort the coast at progressively finer scales ---
      const i = (y * w + x) * 4, u = x * 32 / w;
      const a = noise(u, v, 31), b = noise(u * 4, v * 4, 127), c = noise(u * 16, v * 16);
      const dx = Math.round((a * 0.58 + b * 0.29 + c * 0.13 - 0.5) * w * 0.04);
      const dy = Math.round((noise(u + 13, v, 31) * 0.72 + c * 0.28 - 0.5) * w * 0.034);
      const edge = coast[Math.min(h - 1, Math.max(0, y + dy)) * w + (x + dx + w) % w] / 255;
      const terrain = a * 0.36 + b * 0.3 + c * 0.19 + random() * 0.15;
      const level = (edge - 0.41) * 0.56 + (terrain - 0.5) * 0.69;
      const city = level > 0 && latitude < 0.66 ? smoothstep(0.59, 0.88, b + c * 0.097) : 0;

      // --- Advect stretched trade winds, storm fronts and high cirrus ---
      const col = Math.floor(u * 8), fx = u * 8 - col, k = (row * 257 + col) * 2;
      const wx = (wind[k] * (1 - fx) + wind[k + 2] * fx) * (1 - fy) + (wind[k + 514] * (1 - fx) + wind[k + 516] * fx) * fy;
      const wy = (wind[k + 1] * (1 - fx) + wind[k + 3] * fx) * (1 - fy) + (wind[k + 515] * (1 - fx) + wind[k + 517] * fx) * fy;
      const s = u + wx + shear + b * 0.079, t = v + wy + c * 0.038;
      const front = noise(s, t * 1.69, 31);
      const trail = noise(s * 2, t * 7.2, 63);
      const cirrus = noise(s * 4, t * 19 + front * 1.93, 127);
      const cloud = front * 0.42 + trail * 0.27 + cirrus * 0.19 + c * 0.12;
      const coverage = smoothstep(0.483, 0.746, cloud) + smoothstep(0.61, 0.92, cirrus) * front * 0.26;

      // --- Encode all four channels in one upload ---
      pixels[i] = Math.min(255, Math.max(0, (level + 0.5) * 255));
      pixels[i + 1] = Math.min(255, (arid * 0.58 + terrain * 0.56) * 255);
      const light = random();
      pixels[i + 2] = city * light * light * light * light * 255;
      pixels[i + 3] = Math.min(255, coverage * 255);
    }
  }
  return atlas(pixels, w);
}

export function lunarMap(w = 1536) {
  const h = w / 2, relief = new Float32Array(w * h);
  const pixels = new Uint8Array(w * h * 4);
  const random = randomSequence(380650);

  // --- Impact gardening, with broad shallow bowls and eroded aprons ---
  for (let i = 0; i < 10300; i++) {
    const x = random() * w, y = random() * h;
    const radius = Math.min(26, 0.81 / Math.pow(random() + 0.003, 0.625));
    const flatten = Math.max(0.26, Math.sin(y / h * Math.PI));
    const bound = Math.ceil(radius * 1.36 / flatten);
    const depth = Math.sqrt(radius) * (0.49 + random() * 0.49);
    const inv = 1 / (radius * radius);
    for (let v = Math.max(0, Math.floor(y - radius * 1.36)); v <= Math.min(h - 1, y + radius * 1.36); v++) {
      const dy = v - y;
      for (let u = Math.floor(x - bound); u <= x + bound; u++) {
        const dx = (u - x) * flatten, d2 = (dx * dx + dy * dy) * inv;
        if (d2 > 1.84) continue;
        const rim = Math.max(0, 1 - Math.abs(d2 - 0.93) * 1.21);
        const bowl = smoothstep(0.08, 0.98, d2) - 1;
        relief[v * w + (u + w) % w] += (rim * rim * 0.27 + bowl * 0.69 + 0.14 * Math.max(0, 1 - d2 * 9)) * depth;
      }
    }
  }

  // --- Bright rays of fresh ejecta radiate from a southern impact ---
  const tx = Math.round(w * 0.082), ty = Math.round(h * 0.347);
  for (let ray = 0; ray < 39; ray++) {
    const a = random() * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
    const reach = w * (0.023 + random() * 0.136);
    for (let r = 0; r < reach; r++) {
      const width = 1 + r * 0.041;
      const offset = (random() - 0.5) * width;
      const x = Math.round(tx + dx * r + dy * offset), y = Math.round(ty + dy * r - dx * offset);
      const index = (y * w + (x + w) % w) * 4 + 2;
      pixels[index] = Math.min(64, pixels[index] + (1 - r / reach) * (16 + 24 * random()));
    }
  }

  // --- Smooth basalt seas interrupt the rough, brighter highlands ---
  for (let i = 0; i < relief.length; i++) {
    const x = (i % w) * 16 / w, y = Math.floor(i / w) * 16 / w;
    const grain = random() - 0.5;
    const hills = noise(x * 16, y * 16) - 0.5;
    const basin = noise(x * 0.5, y * 0.5, 7) * 0.71 + noise(x * 2, y * 2, 31) * 0.29;
    const maria = 1 - smoothstep(0.385, 0.505, basin + hills * 0.051);
    const undulation = hills * 12 + grain * 5 + relief[i] * 10;
    pixels[i * 4] = 128 + undulation * (1 - 0.72 * maria);
    pixels[i * 4 + 1] = 159 - maria * 67 + hills * 31 + grain * 24 + Math.max(0, relief[i]) * 16;
    pixels[i * 4 + 3] = 255;
  }
  return atlas(pixels, w);
}
