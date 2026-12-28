import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { ACTS, smoothstep as ease } from '../timeline/acts.ts';
import { flightPitchRad } from './flightPath.ts';
import type { TimelineState } from '../timeline/types.ts';

const twoPi = Math.PI * 2;
const outPitch = flightPitchRad(1);
const zAxis = new Vector3(0, 0, 1);
const outUp = new Vector3(0, 1, 0).applyAxisAngle(zAxis, outPitch);

// Earthset camera coordinates in the outbound pitch frame: offset off the -X track
// so Earth sits near the left third while the spacecraft reads as skimming over the limb.
const earthCamLocal = new Vector3(0.959, 0.140, 0.245).normalize().applyAxisAngle(zAxis, -outPitch);
const esAz = Math.atan2(earthCamLocal.x, earthCamLocal.z);
const esEl = Math.asin(earthCamLocal.y);
const portCamLocal = new Vector3(0.9935, 0.070, 0.090).normalize().applyAxisAngle(zAxis, -outPitch);
const portEsAzDelta = Math.atan2(portCamLocal.x, portCamLocal.z) - esAz;
const portEsElDelta = Math.asin(portCamLocal.y) - esEl;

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
  [0.409, -0.126, -0.38, 111, 50, 22, 0.145, 0.1],
  [0.435, -0.098, -0.525, 139, 49, 17, 0.14, 0.16],
  [0.46, -0.071, -0.405, 186, 48, 6, 0.055, 0.19],
  [0.495, -0.034, -0.23, 217, 48, 2, -0.08, 0.19],
  [0.524, 0.04, -0.12, 147, 47, 28, -0.235, 0.17],
  [0.558, 0.16, 0.065, 65, 45, 43, -0.35, 0.11],
  [0.58, 0.29, 0.116, 40, 45, 43, -0.02, 0.09],
  [0.634, 0.53, 0.112, 37, 46, 43, 0.24, -0.04],
  [0.675, 0.79, 0.046, 41, 47, 43, 0.34, -0.06],
  [0.706, 1.04, 0.14, 44, 48, 43, 0.45, 0.08],
  [0.714, 1.08, 0.18, 46, 48, 43, 0.42, 0.10],
  [0.730, 0.04, -0.22, 48, 46, 43, -0.10, -0.04],
  [0.744, -0.82, -0.18, 50, 44, 43, -0.34, -0.06],
  [0.750, esAz + 0.03, -0.12, 51, 43, 43, -0.34, -0.05],
  [0.758, esAz + 0.02, 0.14, 53, 43, 43, -0.26, -0.04],
  [0.770, esAz + 0.01, 0.44, 59, 43, 43, 0.06, -0.04],
  [0.783, esAz, esEl, 68, 44, 43, 0.48, 0.14],
  [0.810, esAz - 0.001, esEl, 68, 44, 43, 0.49, 0.14],
  [0.830, -1.39, 0.06, 52, 43, 46, 0.46, -0.04],
  [0.846, -1.43, -0.06, 42, 43, 48, 0.45, -0.10],
  [0.856, -1.45, -0.02, 38, 43, 49, 0.44, -0.12],
  [0.862, -1.58, 0.08, 38, 43, 49, 0.44, -0.12],
  [0.873, -2.95, 0.94, 38, 43, 49, 0.05, -0.20],
  [0.883, -4.60, 0.80, 40, 43, 49, -0.44, -0.28],
  [0.892, -4.69, 0.58, 40, 43, 49, -0.44, -0.28],
  [0.899, -4.74, 0.48, 40, 43, 49, -0.42, -0.28],
  [0.907, -5.05, 0.82, 38, 43, 49, -0.32, -0.30],
  [0.916, -6.18, 0.72, 36, 43, 49, -0.24, -0.34],
  [0.924, -7.15, 0.25, 35, 43, 49, -0.18, -0.37],
  [0.931, -twoPi - 1.43, -0.09, 34, 43, 49, -0.16, -0.39],
  [0.948, -twoPi - 1.44, -0.10, 35, 42, 49, -0.38, -0.32],
  [0.962, -twoPi - 1.45, -0.10, 35, 42, 49, -0.40, -0.30],
  [1, -twoPi - 1.45, -0.10, 36, 40, 49, -0.41, -0.28],
];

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
  private readonly upWorld = new Vector3(0, 1, 0);
  private readonly look = new Vector3();
  private readonly rollAxis = new Vector3();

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
    const parallax = state.reducedMotion ? 0 : 1 - 0.67 * ease(0.4, 0.46, p);
    const mx = state.pointerX * parallax, my = state.pointerY * parallax;
    const shake = state.reducedMotion ? 0 : 0.16 * ease(0.34, 0.355, p) * (1 - ease(0.355, 0.395, p));
    const cam = this.camera;
    const portrait = ease(1.23, 0.72, cam.aspect);
    const spaceTruck = ease(0.695, 0.720, p);
    const approachW = ease(0.736, 0.748, p) * (1 - ease(0.766, 0.780, p));
    const earthset = ease(0.770, 0.783, p) * (1 - ease(0.810, 0.832, p));
    const starClearW = ease(0.848, 0.858, p) * (1 - ease(0.866, 0.878, p));
    const lookBackW = ease(0.870, 0.878, p) * (1 - ease(0.904, 0.918, p));
    const arrival = ease(0.918, 0.934, p);
    const preSpace = 1 - spaceTruck;

    const az = path[1] + mx * 0.022
      + portrait * (0.22 * Math.sin(2 * path[1]) * preSpace
        - 0.18 * approachW + portEsAzDelta * earthset - 0.13 * arrival);
    const el = path[2] - my * 0.012
      + portrait * (0.04 * approachW + portEsElDelta * earthset + 0.09 * arrival);
    const narrow = Math.max(0, 0.86 / cam.aspect - 1);
    const r = path[3] * (1 + (0.36 * preSpace + 0.30 * spaceTruck + 0.14 * lookBackW + 0.14 * arrival) * portrait
      + narrow * ease(0.4, 0.55, p) * preSpace);
    const floor = -path[5] - 3.4 - 80 * ease(0.355, 0.399, p) - 210 * ease(0.399, 0.444, p);
    const lift = Math.max(0, floor - r * Math.sin(el));
    const height = r * Math.sin(el) + lift;
    const horizontal = r * Math.cos(el);
    cam.position.set(horizontal * Math.sin(az), height, horizontal * Math.cos(az));
    this.look.set(0, lift * (1 - ease(0.132, 0.17, p)), 0);
    this.look.x = shake * Math.sin(state.time * 83);
    this.look.y += shake * Math.cos(state.time * 67);

    // --- Follow the XY lunar gravity assist into the outbound flight frame ---
    const fpT = ease(0.754, 0.783, p);
    cam.position.applyAxisAngle(zAxis, outPitch * fpT);

    // Hold level world +Y through Earthset with a gentle roll (<= 8 deg), then ease smoothly
    // into outUp so the spacecraft's on-screen angle flows across periapsis without a sudden whip.
    const upT = ease(0.810, 0.858, p);
    cam.up.copy(this.upWorld).lerp(outUp, upT);
    cam.up.z += -Math.sin(Math.PI * fpT) * 0.45 + Math.sin(Math.PI * upT) * 0.50;
    cam.up.normalize();
    const esRoll = ((6 + 2 * ease(0.782, 0.808, p)) * Math.PI / 180)
      * ease(0.768, 0.783, p) * (1 - ease(0.810, 0.842, p));
    if (esRoll > 0) {
      this.rollAxis.subVectors(this.look, cam.position).normalize();
      cam.up.applyAxisAngle(this.rollAxis, esRoll);
    }
    cam.lookAt(this.look);

    // --- Keep a normal lens so every celestial sphere stays round ---
    cam.fov = path[4] + portrait * (11 * earthset + 4 * starClearW + 6 * arrival);
    cam.updateProjectionMatrix();
    const m = cam.projectionMatrix.elements;
    const mobileLift = ease(0.152, 0.193, p) * (1 - ease(0.563, 0.604, p));
    const halfHeight = r * Math.tan(cam.fov * Math.PI / 360);
    const x = path[6] * (1 - portrait * (0.74 * preSpace
      + (0.72 - 0.12 * arrival + 0.24 * lookBackW) * spaceTruck))
      + portrait * (0.46 * earthset - 0.30 * starClearW);
    const y = path[7] + portrait * (mobileLift * 0.34 + 0.06 * approachW + 0.32 * earthset
      - 0.24 * starClearW - 0.52 * lookBackW - 0.44 * arrival);
    m[8] = -x * preSpace - mx * 0.016;
    m[9] = -y * preSpace + my * 0.014;

    // --- Truck in space to frame the vehicle while optical axis stays centered on distant bodies ---
    const uExit = Math.max(0, Math.min(1, (p - 0.962) / 0.038));
    const exit = uExit * uExit;
    const exitMargin = 14.0 / halfHeight;
    cam.translateX(halfHeight * (-x * cam.aspect * spaceTruck
      + (cam.aspect * (1 + x) + exitMargin) * exit));
    cam.translateY(-halfHeight * y * spaceTruck);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld();
  }
}
