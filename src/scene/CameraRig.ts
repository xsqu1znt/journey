import { PerspectiveCamera, Quaternion, Vector3 } from 'three/webgpu';
import { ACTS, smoothstep as ease } from '../timeline/acts.ts';
import { flightPitchRad } from './flightPath.ts';
import type { TimelineState } from '../timeline/types.ts';

const xAxis = new Vector3(1, 0, 0);
const yAxis = new Vector3(0, 1, 0);
const zAxis = new Vector3(0, 0, 1);
// Use the opposite pole of the same outbound frame so azimuth can stay
// positive all the way through the flyby. A half roll restores outbound up.
const outboundTurn = flightPitchRad(1) + Math.PI;

// Distances in vehicle metres. Positive elevation looks down. Aim is measured
// from the booster nozzle plane along the flight axis. Bias is in NDC.
// The craft crosses the frame once per move: right of the headlines through the
// flyby, then a single slow drift left before it banks away.
const keys = [
  // scroll, azimuth, elevation, distance, vertical FOV, aim, bias X, bias Y
  [0, -0.53, -0.87, 104, 60, 8, 0, 0],
  [ACTS[1].start, -0.49, -0.74, 88, 59, 8, 0.03, 0],
  [0.126, -0.445, -0.47, 74, 55, 7, 0.14, -0.04],
  [ACTS[2].start, -0.396, -0.20, 64, 49, 6, 0.30, -0.07],
  [0.209, -0.349, -0.13, 62, 46, 6, 0.36, -0.05],
  [0.25, -0.302, -0.18, 73, 45, 15, 0.37, -0.02],
  [0.297, -0.245, -0.25, 85, 45, 25, 0.35, 0],
  [ACTS[3].start, -0.201, -0.32, 88, 48, 27, 0.23, 0],
  [0.375, -0.165, -0.36, 94, 50, 25, 0.14, 0.03],
  [0.409, -0.126, -0.41, 112, 50, 22, 0.13, 0.09],
  [0.435, -0.098, -0.44, 138, 49, 17, 0.11, 0.14],
  [0.46, -0.071, -0.39, 172, 48, 9, 0.05, 0.17],
  [0.495, -0.02, -0.24, 196, 48, 6, -0.10, 0.18],
  [0.524, 0.05, -0.11, 146, 47, 26, -0.23, 0.17],
  [0.558, 0.18, 0.03, 87, 46, 41, -0.31, 0.12],
  [0.592, 0.33, 0.09, 53, 45, 43, -0.12, 0.05],
  [0.634, 0.53, 0.10, 41, 46, 43, 0.18, -0.03],
  [0.675, 0.74, 0.12, 41, 47, 43, 0.33, -0.01],
  [0.698, 0.84, 0.22, 44, 48, 43, 0.37, 0.05],
  [0.730, 0.93, 0.66, 50, 49, 43, 0.37, 0.05],
  [0.748, 0.98, 0.83, 55, 49, 43, 0.37, 0.09],
  [0.768, 1.12, 0.55, 60, 47, 43, 0.40, 0.17],
  [0.790, 1.28, 0.17, 65, 44, 43, 0.45, 0.24],
  [0.812, 1.39, 0.06, 61, 44, 43, 0.47, 0.19],
  [0.832, 1.46, 0.05, 51, 43, 46, 0.46, 0.09],
  [0.855, 1.51, 0.03, 43, 43, 49, 0.42, 0.02],
  [0.885, 1.53, 0.05, 41, 43, 49, 0.16, -0.10],
  [0.913, 1.49, 0.08, 45, 43, 49, -0.18, -0.18],
  [0.938, 1.45, 0.10, 48, 42, 49, -0.44, -0.22],
  [0.960, 1.45, 0.10, 47, 42, 49, -0.54, -0.21],
  [1, 1.45, 0.10, 45, 40, 49, -0.56, -0.20],
];

// Monotone cubic Hermite preserves the extrema of the camera path.
function tangent(a: number[], b: number[], c: number[], axis: number) {
  if (a === b || b === c) return 0;
  const left = (b[axis] - a[axis]) / (b[0] - a[0]);
  const right = (c[axis] - b[axis]) / (c[0] - b[0]);
  return left * right > 0 ? 2 * left * right / (left + right) : 0;
}

// Position, quaternion, FOV, lens shift X and Y, and aim.
const channels = 11;
const samples = 2000;
// The camera carries weight: every pose is a Gaussian average of the choreography
// around it, so no key, blend or handover can stop or turn it abruptly.
const inertia = 0.0095;

export class CameraRig {
  readonly camera = new PerspectiveCamera(50, 1, 0.3, 6200);
  /** Distance from the booster nozzle plane to the framed point, along the flight axis. */
  aim = 0;
  private readonly draft = new PerspectiveCamera(50, 1, 0.3, 6200);
  private readonly keyed = new Float64Array(8);
  private readonly poses = new Float64Array((samples + 1) * channels);
  private readonly pose = new Float64Array(channels);
  private bakedAspect = 0;
  private readonly look = new Vector3();
  private readonly rollAxis = new Vector3();
  private readonly nudge = new Quaternion();
  private readonly axis = new Vector3();

  update(state: TimelineState) {
    const p = state.progress, cam = this.camera;
    if (cam.aspect !== this.bakedAspect) this.bake(cam.aspect);

    // --- Read the weighted path ---
    const pose = this.pose;
    this.sample(p, pose);
    cam.position.fromArray(pose, 0);
    cam.quaternion.fromArray(pose, 3).normalize();
    cam.fov = pose[7];
    this.aim = pose[10];

    // --- Orbit slightly with the pointer and shake at ignition ---
    const parallax = state.reducedMotion ? 0 : 1 - 0.67 * ease(0.4, 0.46, p);
    const mx = state.pointerX * parallax, my = state.pointerY * parallax;
    this.nudge.setFromAxisAngle(this.axis.copy(yAxis).applyQuaternion(cam.quaternion), mx * 0.022);
    cam.position.applyQuaternion(this.nudge);
    cam.quaternion.premultiply(this.nudge);
    // Stay above the pad while the camera is close to the ground.
    this.nudge.setFromAxisAngle(this.axis.copy(xAxis).applyQuaternion(cam.quaternion), my * 0.012 * ease(0.4, 0.46, p));
    cam.position.applyQuaternion(this.nudge);
    cam.quaternion.premultiply(this.nudge);
    const shake = state.reducedMotion ? 0
      : 0.16 * ease(0.34, 0.355, p) * (1 - ease(0.355, 0.395, p)) / cam.position.length();
    cam.rotateY(shake * Math.sin(state.time * 83));
    cam.rotateX(shake * Math.cos(state.time * 67));

    // --- Shift the lens ---
    cam.updateProjectionMatrix();
    const m = cam.projectionMatrix.elements;
    m[8] = pose[8] - mx * 0.016;
    m[9] = pose[9] + my * 0.014;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld();
  }

  // Precompute the smoothed path once per aspect ratio.
  private bake(aspect: number) {
    // --- Sample the choreography, keeping quaternions on one hemisphere ---
    this.bakedAspect = this.draft.aspect = aspect;
    const raw = new Float64Array(this.poses.length);
    for (let i = 0; i <= samples; i++) {
      const at = i * channels;
      this.choreograph(i / samples, raw, at);
      if (i === 0) continue;
      let dot = 0;
      for (let j = 3; j < 7; j++) dot += raw[at + j] * raw[at + j - channels];
      if (dot < 0) for (let j = 3; j < 7; j++) raw[at + j] *= -1;
    }

    // --- Average each channel over the neighbouring timeline ---
    const reach = Math.ceil(inertia * 3 * samples);
    const weights = Array.from({ length: reach + 1 }, (_, i) => Math.exp(-0.5 * (i / samples / inertia) ** 2));
    const total = 2 * weights.reduce((sum, w) => sum + w, 0) - 1;
    for (let i = 0; i <= samples; i++) {
      for (let j = 0; j < channels; j++) {
        let sum = 0;
        for (let k = -reach; k <= reach; k++) {
          const from = Math.max(0, Math.min(samples, i + k));
          sum += raw[from * channels + j] * weights[Math.abs(k)];
        }
        this.poses[i * channels + j] = sum / total;
      }
    }
  }

  // Catmull-Rom between baked poses keeps the speed continuous.
  private sample(p: number, out: Float64Array) {
    const at = Math.max(0, Math.min(1, p)) * samples;
    const i = Math.min(samples - 1, Math.floor(at)), t = at - i;
    const a = Math.max(0, i - 1) * channels, b = i * channels;
    const c = b + channels, d = Math.min(samples, i + 2) * channels;
    const poses = this.poses;
    for (let j = 0; j < channels; j++) {
      const p0 = poses[a + j], p1 = poses[b + j], p2 = poses[c + j], p3 = poses[d + j];
      out[j] = p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
    }
  }

  private choreograph(p: number, out: Float64Array, at: number) {
    // --- Sample the orbit ---
    let i = 0;
    while (i < keys.length - 2 && p > keys[i + 1][0]) i++;
    const a = keys[Math.max(0, i - 1)], b = keys[i], c = keys[i + 1], d = keys[Math.min(i + 2, keys.length - 1)];
    const span = c[0] - b[0], t = (p - b[0]) / span;
    const u = t * t * (3 - 2 * t);
    const path = this.keyed;
    for (let j = 1; j < path.length; j++) {
      path[j] = b[j] + (c[j] - b[j]) * u + t * (1 - t) * span *
        ((1 - t) * tangent(a, b, c, j) - t * tangent(b, c, d, j));
    }

    // --- Weigh the portrait and flight-phase adjustments ---
    const cam = this.draft;
    const portrait = ease(1.23, 0.72, cam.aspect);
    const spaceTruck = ease(0.695, 0.720, p);
    const approach = ease(0.704, 0.748, p) * (1 - ease(0.751, 0.790, p));
    const lunarPass = ease(0.750, 0.790, p);
    const earthset = lunarPass * (1 - ease(0.798, 0.846, p));
    const wings = ease(0.875, 0.925, p) * (1 - ease(0.940, 0.990, p));
    const arrival = ease(0.850, 0.934, p);
    const preSpace = 1 - spaceTruck;
    const turn = ease(0.770, 0.880, p);

    const az = path[1]
      + portrait * (0.22 * Math.sin(2 * path[1]) * preSpace + 0.16 * earthset + 0.13 * arrival);
    const el = path[2] + portrait * (0.04 * approach - 0.07 * earthset - 0.09 * arrival);
    const narrow = Math.max(0, 0.86 / cam.aspect - 1);
    const r = path[3] * (1 + (0.36 * preSpace + 0.30 * spaceTruck + 0.14 * arrival) * portrait
      + narrow * ease(0.4, 0.55, p) * preSpace);
    const floor = -path[5] - 3.4 - 80 * ease(0.355, 0.399, p) - 210 * ease(0.399, 0.444, p);
    const lift = Math.max(0, floor - r * Math.sin(el));
    const height = r * Math.sin(el) + lift;
    const horizontal = r * Math.cos(el);
    cam.position.set(horizontal * Math.sin(az), height, horizontal * Math.cos(az));
    this.look.set(0, lift * (1 - ease(0.132, 0.17, p)), 0);

    // --- Carry the horizon through periapsis and bank into the outbound frame ---
    const pitch = outboundTurn * turn;
    cam.position.applyAxisAngle(zAxis, pitch);
    cam.up.copy(yAxis).applyAxisAngle(zAxis, pitch);
    this.rollAxis.subVectors(this.look, cam.position).normalize();
    const bank = 0.28 * ease(0.710, 0.775, p) + (Math.PI - 0.28) * ease(0.777, 0.948, p);
    cam.up.applyAxisAngle(this.rollAxis, bank);
    cam.lookAt(this.look);

    // --- Keep a normal lens so every celestial sphere stays round ---
    cam.fov = path[4] + portrait * (11 * earthset + 4 * approach + 6 * arrival);
    const mobileLift = ease(0.152, 0.193, p) * (1 - ease(0.563, 0.604, p));
    const halfHeight = r * Math.tan(cam.fov * Math.PI / 360);
    const x = path[6] * (1 - portrait * (0.74 * preSpace
      + (0.72 - 0.12 * arrival) * spaceTruck))
      + portrait * 0.38 * lunarPass * (1 - ease(0.852, 0.896, p));
    const y = path[7] + portrait * (mobileLift * 0.34 + 0.20 * earthset
      + 0.25 * wings - 0.44 * arrival);

    // --- Truck in space to frame the vehicle while optical axis stays centered on distant bodies ---
    // The probe gathers speed, peels off lower left and is gone before the planet settles.
    const exit = ease(0.950, 0.992, p);
    const exitMargin = 16 / halfHeight;
    cam.translateX(halfHeight * (-x * cam.aspect * spaceTruck
      + (cam.aspect * (1 + x) + exitMargin) * exit));
    cam.translateY(halfHeight * (-y * spaceTruck + 0.30 * exit));

    // --- Pan across the arrival while preserving the probe's exit in the near field ---
    const pan = ease(0.935, 1, p);
    cam.position.applyQuaternion(cam.quaternion.invert());
    cam.quaternion.invert();
    cam.rotateY((-0.35 + 0.08 * portrait) * pan);
    cam.rotateX((0.28 + 0.13 * portrait) * pan);
    cam.position.applyQuaternion(cam.quaternion);

    cam.position.toArray(out, at);
    cam.quaternion.toArray(out, at + 3);
    out[at + 7] = cam.fov;
    out[at + 8] = -x * preSpace;
    out[at + 9] = -y * preSpace;
    out[at + 10] = path[5];
  }
}
