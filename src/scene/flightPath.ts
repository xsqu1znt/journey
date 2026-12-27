import { Vector3 } from 'three/webgpu';
import { clamp01, smoothstep as ease } from '../timeline/acts.ts';

/**
 * Unified curved trajectory & orbital gravity-wrap kinematics for Meridian-1.
 *
 * Single source of truth for:
 * - Screen/world flight pitch angle α(p) (radians from +X horizontal: +π/2 = straight up, 0 = horizontal right, -0.44 = wrapping down-right)
 * - 3D flight axis vector in world space (always matching the rocket nose)
 * - Exact integrated 3D ascent displacement (so launch pad & twilight clouds move strictly opposite the rocket nose!)
 * - Exact integrated lunar slingshot path (so the Moon sweeps strictly opposite the rocket's curved gravity-wrap velocity!)
 */

const DEG = Math.PI / 180;

// [progress p, flight pitch angle α in degrees from +X horizontal, slight depth yaw in degrees, bank roll in degrees]
const FLIGHT_KEYS: readonly (readonly [number, number, number, number])[] = [
  [0.0, 90, 0, 0],
  [0.355, 90, 0, 0], // Vertical liftoff
  [0.382, 82, 2, 0], // Clearing tower, initial pitchover kick
  [0.415, 62, 6, 4], // Entering stratified cloud deck diagonally up-right
  [0.448, 46, 11, 7], // Exiting cloud deck at dramatic gravity-turn angle
  [0.495, 34, 16, 8], // Twilight jellyfish bloom
  [0.545, 27, 20, 6], // Stage separation & fairing jettison
  [0.59, 21, 22, 3], // Climbing over Earth's rising left limb
  [0.642, 0, 22, -6], // Cresting Earth's curved top limb (tangent horizontal)
  [0.682, -16, 20, -14], // Wrapping downward around Earth's curved gravity well
  [0.728, 16, 20, 8], // Hyperbolic TLI departure climbing out from Earthset toward Moon
  [0.778, 24, 22, 12], // Climbing up-right over the Moon's sunlit leading shoulder
  [0.822, 0, 22, -4], // Lunar periapsis: skimming tangent right over the curved lunar limb
  [0.858, -24, 20, -18], // Lunar gravity-assist slingshot: wrapping down-right around far limb
  [0.905, -11, 18, -6], // Straightening out toward the approaching ringed exoplanet
  [0.96, -4, 15, 0], // Deep-space cruise alignment
  [1.0, -2, 14, 0],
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

/** Flight pitch angle α(p) in radians measured from +X horizontal (+π/2 = straight up, 0 = right, <0 = down-right). */
export function flightPitchRad(p: number): number {
  return sampleFlightKey(p, 1) * DEG;
}

/** Gentle into-scene yaw angle in radians. */
export function flightYawRad(p: number): number {
  return sampleFlightKey(p, 2) * DEG;
}

/** Organic orbital bank/roll angle in radians along curved gravity turns. */
export function flightBankRad(p: number): number {
  return sampleFlightKey(p, 3) * DEG;
}

/** Writes the unit 3D rocket nose vector in world space into `out`. */
export function flightAxisWorld(p: number, out: Vector3): Vector3 {
  const alpha = flightPitchRad(p);
  const yaw = flightYawRad(p);
  const horiz = Math.cos(alpha);
  return out.set(horiz * Math.cos(yaw), Math.sin(alpha), -horiz * Math.sin(yaw)).normalize();
}

// --- Precomputed exact integrated 3D ascent path (p in [0.355, 0.48]) ---
// Guarantees launch pad & ascent cloud layers move strictly along -rocket.axis at every frame!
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
    // Smooth accelerating ascent speed profile (matches ~640m compressed tracking climb by p=0.46)
    const speed = 1380 * Math.max(0, u) / (0.46 - ASCENT_START);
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

// --- Precomputed exact integrated lunar slingshot path (p in [0.700, 0.895]) ---
// Moon moves strictly along -V_rocket(α(p)) around periapsis (p = 0.822),
// creating an authentic curved gravity-assist wrap around the lunar limb!
export const MOON_START = 0.7;
export const MOON_PERIAPSIS = 0.822;
export const MOON_END = 0.895;
const MOON_STEPS = 128;
const moonPathX = new Float32Array(MOON_STEPS + 1);
const moonPathY = new Float32Array(MOON_STEPS + 1);

{
  // Speed profile peaks smoothly at periapsis (Keplerian vis-viva acceleration during closest pass!)
  const moonSpeed = (p: number): number => {
    const m = clamp01((p - MOON_START) / (MOON_END - MOON_START));
    const periBoost = Math.exp(-Math.pow((p - MOON_PERIAPSIS) / 0.055, 2));
    return 11.2 + 12.8 * periBoost + 6.5 * m;
  };

  const dp = (MOON_END - MOON_START) / MOON_STEPS;
  const rawX = new Float32Array(MOON_STEPS + 1);
  const rawY = new Float32Array(MOON_STEPS + 1);
  let x = 0;
  let y = 0;
  for (let i = 0; i < MOON_STEPS; i++) {
    const pMid = MOON_START + (i + 0.5) * dp;
    const alpha = flightPitchRad(pMid);
    const spd = moonSpeed(pMid);
    // Relative to the vehicle, the Moon moves opposite the rocket's instantaneous curved velocity!
    x -= Math.cos(alpha) * spd * dp;
    y -= Math.sin(alpha) * spd * dp;
    rawX[i + 1] = x;
    rawY[i + 1] = y;
  }

  // Anchor periapsis (p = 0.822) just below the spacecraft so the surveyor skims right over the Moon's curved horizon
  const periIdx = Math.round(((MOON_PERIAPSIS - MOON_START) / (MOON_END - MOON_START)) * MOON_STEPS);
  const anchorX = -0.04 - rawX[periIdx];
  const anchorY = -0.56 - rawY[periIdx];
  for (let i = 0; i <= MOON_STEPS; i++) {
    moonPathX[i] = rawX[i] + anchorX;
    moonPathY[i] = rawY[i] + anchorY;
  }
}

/** Samples exact velocity-locked lunar NDC position `(x, y)` for `p in [MOON_START, MOON_END]`. */
export function sampleMoonScreenPos(p: number, out: { x: number; y: number }): void {
  const f = clamp01((p - MOON_START) / (MOON_END - MOON_START)) * MOON_STEPS;
  const i0 = Math.min(MOON_STEPS - 1, Math.floor(f));
  const frac = f - i0;
  out.x = moonPathX[i0] + (moonPathX[i0 + 1] - moonPathX[i0]) * frac;
  out.y = moonPathY[i0] + (moonPathY[i0 + 1] - moonPathY[i0]) * frac;
}

/**
 * Subtle organic orbital curve offset for the vehicle inside the viewport so you feel
 * the spacecraft physically arcing over Earth's zenith and wrapping around the Moon's limb.
 */
export function vehicleCurveLift(p: number): number {
  const earthArc = Math.sin(ease(0.57, 0.71, p) * Math.PI) * 1.4;
  const moonArc = Math.sin(ease(0.76, 0.88, p) * Math.PI) * 1.8;
  return earthArc + moonArc;
}
