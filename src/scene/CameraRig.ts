import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { ACTS, smoothstep as ease } from '../timeline/acts.ts';
import type { TimelineState } from '../timeline/types.ts';

// Distances in vehicle metres. Positive elevation looks down. Aim is measured
// from the booster nozzle plane along the flight axis. Bias is in NDC.
const keys = [
  // scroll, azimuth, elevation, distance, vertical FOV, aim, bias X, bias Y
  [0, -1.8, -0.67, 115, 62, 8, 0, 0],
  [ACTS[1].start, -1.64, -0.39, 121, 65, 9, 0, 0],
  [0.126, -1.36, -0.49, 138, 60, 10, 0, 0],
  [ACTS[2].start, -1.04, 0.05, 118, 49, 5, 0.28, -0.02],
  [0.205, -0.68, 0.32, 78, 43, 6, 0.38, 0],
  [0.25, -0.02, 0.18, 96, 45, 18, 0.38, 0],
  [0.307, 0.82, 0.04, 95, 43, 28, 0.36, 0],
  [ACTS[3].start, 1.12, -0.29, 71, 56, 24, 0.13, 0],
  [0.36, 1.22, -0.33, 73, 57, 23, 0.05, 0.06],
  [0.403, 0.74, -0.42, 106, 49, 19, -0.02, 0.07],
  [ACTS[4].start, 0.13, -0.19, 169, 48, 6, -0.24, 0.21],
  [0.497, -0.12, -0.06, 202, 48, 2, -0.27, 0.29],
  [0.528, -0.28, -0.11, 130, 48, 32, -0.25, 0.14],
  [0.565, -0.54, -0.2, 57, 45, 43, -0.22, 0],
  [ACTS[5].start, -0.67, -0.23, 43, 45, 44, -0.1, -0.07],
  [0.648, 0.23, -0.07, 75, 50, 44, 0.06, -0.24],
  [0.703, 0.76, 0.18, 60, 46, 45, 0.24, -0.19],
  [ACTS[6].start, 0.82, 0.22, 49, 43, 46, 0.34, -0.1],
  [0.796, 0.27, 0.06, 63, 47, 47, 0.28, -0.19],
  [ACTS[7].start, -0.49, -0.17, 27, 48, 49, 0.27, 0],
  [0.92, -0.26, 0.02, 22, 48, 49, -0.17, -0.05],
  [0.965, 0.38, 0.16, 17, 53, 49, -0.67, -0.25],
  [1, 0.69, 0.19, 12, 56, 49, -2.46, -0.63],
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
    const az = path[1] + this.mx * 0.048, el = path[2] - this.my * 0.032;
    const cam = this.camera;
    const portrait = ease(1.2, 0.46, cam.aspect);
    const r = path[3] * (1 + portrait * (0.14 + 0.48 * ease(0.41, 0.52, p)));
    cam.position.set(r * Math.cos(el) * Math.sin(az), r * Math.sin(el), r * Math.cos(el) * Math.cos(az));
    this.look.set(shake * Math.sin(state.time * 83), shake * Math.cos(state.time * 67), 0);
    cam.lookAt(this.look);

    // --- Shift the lens without skewing the orbit ---
    cam.fov = path[4];
    cam.updateProjectionMatrix();
    const m = cam.projectionMatrix.elements;
    m[8] = -path[6] * (1 - portrait * 0.72 * (1 - ease(0.925, 1, p))) - this.mx * 0.022;
    m[8] += portrait * ease(0.955, 1, p) * 0.83;
    m[9] = -path[7] + this.my * 0.019;
    // Dolly physically past the probe. Extreme lens shifts would stretch the
    // distant planet into an ellipse as the surveyor exits the frame.
    const dolly = ease(0.85, 0.95, p);
    cam.translateX(m[8] * r * dolly / m[0]);
    cam.translateY(m[9] * r * dolly / m[5]);
    m[8] *= 1 - dolly;
    m[9] *= 1 - dolly;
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
