import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { ACTS, smoothstep as ease } from '../timeline/acts.ts';
import type { TimelineState } from '../timeline/types.ts';

// Distances in vehicle metres. Positive elevation looks down. Aim is measured
// from the booster nozzle plane along the flight axis. Bias is in NDC.
const keys = [
  // scroll, azimuth, elevation, distance, vertical FOV, aim, bias X, bias Y
  [0, -0.53, -0.87, 114, 60, 8, 0, 0],
  [ACTS[1].start, -0.49, -0.79, 100, 59, 8, 0, 0],
  [0.126, -0.445, -0.54, 83, 56, 7, 0.12, -0.05],
  [ACTS[2].start, -0.396, -0.145, 64, 49, 6, 0.34, -0.09],
  [0.209, -0.349, -0.11, 51, 46, 5, 0.37, -0.05],
  [0.25, -0.302, -0.18, 74, 45, 16, 0.37, -0.02],
  [0.307, -0.237, -0.265, 91, 44, 28, 0.36, 0],
  [ACTS[3].start, -0.201, -0.32, 78, 51, 26, 0.16, 0],
  [0.36, -0.18, -0.34, 81, 52, 24, 0.11, 0.025],
  [0.409, -0.126, -0.29, 111, 50, 22, 0.145, 0.1],
  [0.435, -0.098, -0.236, 139, 49, 17, 0.14, 0.16],
  [ACTS[4].start, -0.071, -0.18, 186, 48, 6, 0.055, 0.24],
  [0.495, -0.034, -0.132, 217, 48, 2, -0.08, 0.25],
  [0.524, -0.004, -0.11, 147, 47, 28, -0.235, 0.17],
  [0.558, 0.03, -0.094, 65, 45, 43, -0.29, 0.04],
  [ACTS[5].start, 0.054, -0.081, 45, 44, 43, -0.195, -0.04],
  [0.648, 0.126, -0.046, 63, 47, 43, 0.11, -0.19],
  [0.703, 0.182, -0.024, 56, 46, 43, 0.19, -0.16],
  [ACTS[6].start, 0.211, -0.012, 53, 45, 43, 0.23, -0.19],
  [0.792, 0.276, 0.014, 48, 45, 44, 0.27, -0.22],
  [0.835, 0.322, 0.028, 35, 45, 48.5, 0.25, -0.245],
  [ACTS[7].start, 0.348, 0.033, 31, 45, 49, 0.15, -0.31],
  [0.905, 0.396, 0.041, 28, 46, 49, -0.045, -0.35],
  [0.945, 0.438, 0.047, 25, 47, 49, -0.24, -0.365],
  [1, 0.495, 0.054, 14, 49, 49, -0.35, -0.38],
];

const DEG = Math.PI / 180;

// Monotone cubic Hermite preserves the extrema of the camera path.
function tangent(a: number[], b: number[], c: number[], axis: number) {
  if (a === b || b === c) return 0;
  const left = (b[axis] - a[axis]) / (b[0] - a[0]);
  const right = (c[axis] - b[axis]) / (c[0] - b[0]);
  return left * right > 0 ? 2 * left * right / (left + right) : 0;
}

export class CameraRig {
  readonly camera = new PerspectiveCamera(50, 1, 0.3, 6200);
  readonly path = new Float64Array(8);
  private mx = 0;
  private my = 0;
  private readonly look = new Vector3();

  update(state: TimelineState) {
    // --- Sample the orbit ---
    const p = state.progress;
    let i = 0;
    while (i < keys.length - 2 && p > keys[i + 1][0]) i++;
    const a = keys[Math.max(0, i - 1)], b = keys[i], c = keys[i + 1], d = keys[Math.min(i + 2, keys.length - 1)];
    const span = c[0] - b[0], t = (p - b[0]) / span;
    const u = t * t * (3 - 2 * t);
    const path = this.path;
    for (let j = 1; j < path.length; j++) {
      path[j] = b[j] + (c[j] - b[j]) * u + t * (1 - t) * span *
        ((1 - t) * tangent(a, b, c, j) - t * tangent(b, c, d, j));
    }

    // --- Stabilize the pointing direction ---
    const damp = 1 - Math.exp(-5 * state.dt);
    this.mx = state.reducedMotion ? 0 : this.mx + (state.pointerX - this.mx) * damp;
    this.my = state.reducedMotion ? 0 : this.my + (state.pointerY - this.my) * damp;
    const shake = state.reducedMotion ? 0 : 0.16 * ease(0.34, 0.355, p) * (1 - ease(0.355, 0.395, p));
    const az = path[1] + this.mx * 0.022, el = path[2] - this.my * 0.012;
    const cam = this.camera;
    const portrait = ease(1.23, 0.72, cam.aspect);
    const narrow = Math.max(0, 0.86 / cam.aspect - 1);
    const r = path[3] * (1 + 0.36 * portrait + narrow * ease(0.4, 0.55, p));
    const floor = -path[5] - 3.4 - 80 * ease(0.355, 0.399, p);
    const lift = Math.max(0, floor - r * Math.sin(el));
    const height = r * Math.sin(el) + lift;
    const horizontal = r * Math.cos(el);
    cam.position.set(horizontal * Math.sin(az), height, horizontal * Math.cos(az));
    this.look.set(0, lift * (1 - ease(0.132, 0.17, p)), 0);
    this.look.x = shake * Math.sin(state.time * 83);
    this.look.y += shake * Math.cos(state.time * 67);
    cam.lookAt(this.look);

    // --- Shift the lens without skewing the orbit ---
    cam.fov = path[4];
    cam.updateProjectionMatrix();
    const m = cam.projectionMatrix.elements;
    const mobileLift = ease(0.152, 0.193, p) * (1 - ease(0.563, 0.604, p))
      + ease(0.7, 0.748, p) * (1 - ease(0.811, 0.868, p));
    m[8] = -path[6] * (1 - portrait * 0.74) - this.mx * 0.016;
    m[9] = -path[7] - portrait * mobileLift * 0.34 + this.my * 0.014;

    // --- Pass the near side of the deployed array on one continuous dolly ---
    // Move the camera in metres. Keep the optical axis steady as the nearby
    // probe moves out of frame much faster than the distant ring system.
    const pass = ease(0.928, 1, p);
    cam.translateX(24 * pass * pass);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld();
  }

  // Place distant bodies by apparent angular size, independent of the lens shift.
  place(target: Vector3, x: number, y: number, depth: number) {
    const cam = this.camera;
    const e = cam.projectionMatrix.elements;
    const half = Math.tan(cam.fov * DEG * 0.5) * depth;
    target.set((x + e[8]) * half * cam.aspect, (y + e[9]) * half, -depth)
      .applyQuaternion(cam.quaternion).add(cam.position);
    return half;
  }
}
