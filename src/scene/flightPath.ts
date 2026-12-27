import { Vector3 } from 'three/webgpu';
import { clamp01, smoothstep as ease } from '../timeline/acts.ts';

/**
 * Unified 3D curved flight kinematics for Meridian-1.
 *
 * Coordinate convention in camera-relative orbital space:
 * - pitch α (deg): angle from horizontal (+90 = straight up, 0 = level, <0 = slight downward)
 * - yaw (deg): angle around Y from +X right:
 *     - yaw < 0 (e.g. -48°): nose points forward-right AND TOWARD camera (+Z) -> front 3/4 hero angle!
 *     - yaw = 0: pure broadside right (+X)
 *     - yaw > 0 (e.g. +56°): nose points forward-right AND INTO screen (-Z) -> flatter 3/4 rear chase toward exoplanet!
 *     - yaw > +90° (e.g. +116°): nose banks LEFT-AND-FORWARD (-X, -Z) as probe gracefully exits left!
 * - bank (deg): organic 3D roll around the vehicle's longitudinal axis (gentle right bank past Earth,
 *     dynamic upward 3D bank pulling around the Moon, graceful left bank on finale exit).
 */

const DEG = Math.PI / 180;

// [progress p, pitch α (deg), yaw (deg), bank roll (deg)]
const FLIGHT_KEYS: readonly (readonly [number, number, number, number])[] = [
  [0.0, 90, 0, 0],
  [0.355, 90, 0, 0], // Vertical liftoff
  [0.382, 82, 2, 0], // Tower clearance & initial pitchover
  [0.415, 62, 6, 4], // Diagonal gravity turn entering cloud deck
  [0.448, 46, 10, 6], // Exiting cloud deck
  [0.495, 34, -8, 4], // Twilight jellyfish — beginning rotation toward front 3/4 angle
  [0.545, 26, -34, 8], // Stage sep & fairing jettison — rotating toward head-on 3/4 angle
  [0.59, 20, -48, 12], // Front 3/4 hero view — Earth rises from bottom-left behind the tail!
  [0.655, 16, -46, 18], // Flying away from Earth, banking gently to the right
  [0.72, 14, -38, 22], // Earth shrinking behind tail, Moon entering from right
  [0.775, 14, -22, 26], // Approaching Moon's sunlit limb (Earth clearly visible below/right of text)
  [0.815, 12, 4, 46], // Lunar periapsis & NASA Earthset — pulled by lunar gravity, banking up/into 3D turn!
  [0.852, 8, 36, 72], // Slingshot around the Moon — crisp 3D upward bank (wings beginning to unfold!)
  [0.89, -2, 54, 24], // Flattening out into 3/4 rear-chase angle pointing directly into screen at exoplanet
  [0.932, -1, 58, 4], // Flat, steady approach angle flying toward the ringed exoplanet
  [0.966, 3, 98, -40], // Banking gracefully to the left as probe curves off-screen
  [1.0, 6, 126, -52], // Cleared cleanly off left in a smooth bank, leaving the ringed exoplanet finale
];

function hermiteTangent(
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  col: number,
): number {
  if (a === b || b === c) return 0;
  const left = (b[col] - a[col]) / (b[0] - a[0]);
  const right = (c[col] - b[col]) / (c[0] - b[0]);
  return left * right > 0 ? (2 * left * right) / (left + right) : 0;
}

function sampleFlightKey(p: number, col: number): number {
  const clamped = clamp01(p);
  let i = 0;
  while (i < FLIGHT_KEYS.length - 2 && clamped > FLIGHT_KEYS[i + 1][0]) i++;
  const a = FLIGHT_KEYS[Math.max(0, i - 1)];
  const b = FLIGHT_KEYS[i];
  const c = FLIGHT_KEYS[i + 1];
  const d = FLIGHT_KEYS[Math.min(i + 2, FLIGHT_KEYS.length - 1)];
  const span = c[0] - b[0];
  if (span <= 0) return b[col];
  const t = (clamped - b[0]) / span;
  const u = t * t * (3 - 2 * t);
  return (
    b[col] +
    (c[col] - b[col]) * u +
    t * (1 - t) * span * ((1 - t) * hermiteTangent(a, b, c, col) - t * hermiteTangent(b, c, d, col))
  );
}

/** Flight pitch angle α(p) in radians measured from horizontal. */
export function flightPitchRad(p: number): number {
  return sampleFlightKey(p, 1) * DEG;
}

/** 3D flight yaw angle in radians (- = toward camera front-3/4, + = into screen rear-chase, >90° = left exit). */
export function flightYawRad(p: number): number {
  return sampleFlightKey(p, 2) * DEG;
}

/** Organic 3D bank roll angle in radians around the flight axis. */
export function flightBankRad(p: number): number {
  return sampleFlightKey(p, 3) * DEG;
}

/** Writes the unit 3D rocket nose vector during world-locked atmospheric ascent into `out`. */
export function flightAxisWorld(p: number, out: Vector3): Vector3 {
  const alpha = flightPitchRad(p);
  const yaw = Math.max(0, flightYawRad(p)); // Keep atmospheric gravity turn purely forward-right
  const horiz = Math.cos(alpha);
  return out.set(horiz * Math.cos(yaw), Math.sin(alpha), -horiz * Math.sin(yaw)).normalize();
}

// --- Precomputed exact integrated 3D ascent path (p in [0.355, 0.48]) ---
// Guarantees launch pad & ascent cloud layers move strictly opposite the rocket nose!
const ASCENT_START = 0.355;
const ASCENT_END = 0.48;
const ASCENT_STEPS = 128;
const ascentX = new Float32Array(ASCENT_STEPS + 1);
const ascentY = new Float32Array(ASCENT_STEPS + 1);
const ascentZ = new Float32Array(ASCENT_STEPS + 1);

{
  const tmp = new Vector3();
  const dp = (ASCENT_END - ASCENT_START) / ASCENT_STEPS;
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < ASCENT_STEPS; i++) {
    const pMid = ASCENT_START + (i + 0.5) * dp;
    const u = (pMid - ASCENT_START) / (0.46 - ASCENT_START);
    const speed = (1380 * Math.max(0, u)) / (0.46 - ASCENT_START);
    flightAxisWorld(pMid, tmp);
    x += tmp.x * speed * dp;
    y += tmp.y * speed * dp;
    z += tmp.z * speed * dp;
    ascentX[i + 1] = x;
    ascentY[i + 1] = y;
    ascentZ[i + 1] = z;
  }
}

/** Writes exact integrated 3D vehicle displacement since liftoff (in local tracking metres) into `out`. */
export function sampleAscentDisplacement(p: number, out: Vector3): Vector3 {
  if (p <= ASCENT_START) return out.set(0, 0, 0);
  const f = clamp01((p - ASCENT_START) / (ASCENT_END - ASCENT_START)) * ASCENT_STEPS;
  const i0 = Math.min(ASCENT_STEPS - 1, Math.floor(f));
  const frac = f - i0;
  return out.set(
    ascentX[i0] + (ascentX[i0 + 1] - ascentX[i0]) * frac,
    ascentY[i0] + (ascentY[i0 + 1] - ascentY[i0]) * frac,
    ascentZ[i0] + (ascentZ[i0 + 1] - ascentZ[i0]) * frac,
  );
}

// --- Lunar Flyby & NASA Earthset Timing Constants ---
export const MOON_START = 0.70;
export const MOON_PERIAPSIS = 0.822;
export const MOON_END = 0.895;

/**
 * Smooth continuous Moon path sweeping right -> center -> left across the foreground
 * (depth = 428, cleanly occluding the distant Earth at depth = 980 for an authentic 3D Earthset!).
 */
export function sampleMoonScreenPos(p: number, out: { x: number; y: number }): void {
  const m = clamp01((p - MOON_START) / (MOON_END - MOON_START));
  // Strictly monotonic right-to-left sweep accelerating smoothly through periapsis (m ~ 0.64):
  // - m = 0.00 (t=0.700): x = +1.55 (entering right)
  // - m = 0.44 (t=0.785): x = +0.58 (framed right, clearing left-aligned coast copy)
  // - m = 0.59 (t=0.812): x = +0.22 (sunlit left limb crosses x ~ -0.18 -> exact NASA Earthset!)
  // - m = 0.75 (t=0.842): x = -0.45 (sweeping past left as probe banks around it)
  // - m = 1.00 (t=0.895): x = -1.78 (exited cleanly off left)
  out.x = 1.55 - 1.52 * m - 1.81 * m * m;
  // Gentle orbital grazing arc: dips slightly through periapsis, sweeps gently up-left on slingshot exit
  out.y = -0.02 - 0.14 * Math.sin(m * Math.PI) + 0.16 * Math.pow(Math.max(0, (m - 0.55) / 0.45), 1.4);
}

/**
 * Subtle organic orbital curve lift + final left-banking exit curve offset in camera-local metres.
 */
export function sampleVehicleLocalOffset(p: number, out: Vector3): Vector3 {
  // Subtle lunar gravity-pull upward arc during slingshot (0.76 -> 0.88)
  const moonPullY = Math.sin(ease(0.76, 0.88, p) * Math.PI) * 1.8;
  // Graceful left-and-forward banking curve completely clearing the left edge by t = 0.985
  const bankExit = ease(0.928, 0.986, p);
  const exitCurve = bankExit * bankExit;
  return out.set(-40 * exitCurve, moonPullY + 3.6 * exitCurve, -22 * exitCurve);
}
