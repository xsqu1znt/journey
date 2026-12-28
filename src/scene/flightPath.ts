import { Vector3 } from 'three/webgpu';
import { LIFTOFF as launch, smoothstep as ease } from '../timeline/acts.ts';

// Launch vertical is +Y, ascent pitches into +X, and the lunar gravity assist
// bends downward in the XY plane around a Moon moving at one constant inertial
// velocity on the same physical clock that drives the ship.
export const EARTH_RADIUS = 48000;
export const MOON_RADIUS = 18000;
export const PLANET_RADIUS = 90000;
export const SUN = new Vector3(0.24, 0.14, -0.96).normalize();
export const EARTH = new Vector3(0, -EARTH_RADIUS * 1.041, 0);

// --- Real Newtonian hyperbolic flyby parameters (in Rm and physical clock tau) ---
const periapsisRadiusRm = 1.11;
const deflectionRad = 114 * Math.PI / 180;
const periapsisP = 0.824;
const orbitClockRate = 162000 / MOON_RADIUS;
const coastClockRate = 200;
const earthsetClockRate = 2.5;
const passClockRate = 3.60;
const depClockRate = 228;
const depClockStart = 0.838;
const depClockEnd = 0.915;

const inAxis = new Vector3(1, 0, 0);
const inwardAxis = new Vector3(0, -1, 0);
// Modest constant inertial Moon velocity in Rm per unit tau (passes ahead-and-below
// so the ship swings over the Moon's sunlit northern hemisphere and gains +60% speed).
const lunarVelocity = inAxis.clone().multiplyScalar(-0.30).addScaledVector(inwardAxis, 0.20);
const incomingSpeed = 1.0;

// --- Solve the 2-body hyperbolic orbit in the Moon's rest frame ---
const incomingRel = inAxis.clone().multiplyScalar(incomingSpeed).sub(lunarVelocity);
const vxIn = incomingRel.dot(inAxis);
const vyIn = incomingRel.dot(inwardAxis);
const vInf = Math.hypot(vxIn, vyIn);
const thetaIn = Math.atan2(vyIn, vxIn);
const eccentricity = 1 / Math.sin(deflectionRad / 2);
const semiMajor = periapsisRadiusRm / (eccentricity - 1);
const muMoon = semiMajor * vInf * vInf;
const meanMotion = Math.sqrt(muMoon / (semiMajor * semiMajor * semiMajor));
const semiMinor = semiMajor * Math.sqrt(eccentricity * eccentricity - 1);
const thetaPeri = thetaIn + deflectionRad / 2;
const phiPeri = thetaPeri - Math.PI / 2;
// Unit Moon-to-ship vector and unit relative velocity vector at periapsis.
const periHat = inAxis.clone().multiplyScalar(Math.cos(phiPeri)).addScaledVector(inwardAxis, Math.sin(phiPeri));
const velPeriHat = inAxis.clone().multiplyScalar(Math.cos(thetaPeri)).addScaledVector(inwardAxis, Math.sin(thetaPeri));

const outboundRel = inAxis.clone().multiplyScalar(vInf * Math.cos(thetaIn + deflectionRad))
  .addScaledVector(inwardAxis, vInf * Math.sin(thetaIn + deflectionRad));
const outboundVelPhys = outboundRel.clone().add(lunarVelocity);
const outbound = outboundVelPhys.clone().normalize();
const outboundSide = new Vector3(0, 0, 1);

function ascentSpeed(p: number) {
  const ascent = 1380 * Math.max(0, p - launch) / 0.105 ** 2;
  return ascent + (162000 - ascent) * ease(0.55, 0.66, p);
}

function ascentPitchRad(p: number) {
  return Math.PI / 2 * (1 - ease(launch, 0.557, p));
}

// --- Shared physical clock d(tau)/dp driving both ship and Moon ---
function clockRateAt(p: number) {
  // Speed is felt relative to the nearest world, so the coast rises and falls
  // by ratio: Earth shrinks and the Moon grows at an even pace.
  const pass = ascentSpeed(p) / MOON_RADIUS
    * (coastClockRate / orbitClockRate) ** ease(0.655, 0.728, p)
    * (earthsetClockRate / coastClockRate) ** ease(0.728, 0.790, p)
    * (passClockRate / earthsetClockRate) ** ease(0.800, 0.840, p);
  const dep = pass * (depClockRate / passClockRate) ** ease(depClockStart, depClockEnd, p);
  const transit = ease(0.914, 0.948, p) * (1 - ease(0.952, 0.997, p));
  return dep + transit * 3740;
}

const steps = 4000;
const clockRates = Array.from({ length: steps + 1 }, (_, i) => clockRateAt(i / steps));
const clocks = [0];
for (let i = 1; i <= steps; i++) {
  clocks.push(clocks[i - 1] + 0.5 * (clockRates[i - 1] + clockRates[i]) / steps);
}

function sampleClock(p: number) {
  const index = p * steps;
  const i = Math.min(steps - 1, Math.floor(index));
  const f = index - i;
  return clocks[i]
    + clockRates[i] * f * (1 - 0.5 * f) / steps
    + clockRates[i + 1] * 0.5 * f * f / steps;
}

// --- Evaluate exact Keplerian hyperbolic velocity in Moon's rest frame ---
function solveHyperbolicAnomaly(tauRel: number) {
  const meanAnomaly = meanMotion * tauRel;
  let H = Math.asinh(meanAnomaly / eccentricity);
  for (let k = 0; k < 10; k++) {
    const f = eccentricity * Math.sinh(H) - H - meanAnomaly;
    const fp = eccentricity * Math.cosh(H) - 1;
    const dH = f / fp;
    H -= dH;
    if (Math.abs(dH) < 1e-13) break;
  }
  return H;
}

function hyperbolicVelRel(tauRel: number, out: Vector3) {
  const H = solveHyperbolicAnomaly(tauRel);
  const dTauDH = (eccentricity * Math.cosh(H) - 1) / meanMotion;
  return out.copy(periHat).multiplyScalar(-semiMajor * Math.sinh(H) / dTauDH)
    .addScaledVector(velPeriHat, semiMinor * Math.cosh(H) / dTauDH);
}

const clockAtPeri = sampleClock(periapsisP);
const tmpVel = new Vector3();

// --- Evaluate the smooth physical ship velocity (per unit p) at any progress p ---
function sampleShipVelocity(p: number, out: Vector3) {
  if (p <= 0.700) {
    const pitch = ascentPitchRad(p);
    return out.set(Math.cos(pitch), Math.sin(pitch), 0).multiplyScalar(clockRateAt(p) * MOON_RADIUS);
  }
  const tauRel = sampleClock(p) - clockAtPeri;
  const vHyp = hyperbolicVelRel(tauRel, tmpVel).add(lunarVelocity);
  // Enter Moon's sphere of influence smoothly past 0.700 and exit onto straightaway past 0.912.
  const wIn = ease(0.700, 0.730, p);
  const wOut = ease(0.912, 0.928, p);
  return out.copy(inAxis).multiplyScalar(incomingSpeed)
    .lerp(vHyp, wIn)
    .lerp(outboundVelPhys, wOut)
    .multiplyScalar(clockRateAt(p) * MOON_RADIUS);
}

const velocities = Array.from({ length: steps + 1 }, (_, i) => sampleShipVelocity(i / steps, new Vector3()));
const positions = [new Vector3()];
for (let i = 1; i <= steps; i++) {
  const delta = velocities[i - 1].clone().add(velocities[i]).multiplyScalar(0.5 / steps);
  positions.push(positions[i - 1].clone().add(delta));
}

export function flightAxisWorld(p: number, out: Vector3) {
  if (p <= 0.700) {
    const pitch = ascentPitchRad(p);
    return out.set(Math.cos(pitch), Math.sin(pitch), 0);
  }
  return sampleShipVelocity(p, out).normalize();
}

const tmpAxis = new Vector3();
export function flightPitchRad(p: number) {
  const axis = flightAxisWorld(p, tmpAxis);
  return Math.atan2(axis.y, axis.x);
}

// The nose follows the thrust under power, then holds still through the coast even
// as lunar gravity bends the path. It turns onto the outbound track with the slingshot,
// once the Moon is in view to explain it.
export function attitudePitchRad(p: number) {
  const pitch = flightPitchRad(p);
  return p <= 0.700 ? pitch : pitch * ease(0.775, 0.880, p);
}

export function flightBankRad(p: number) {
  // Roll the solar wings toward the camera as they deploy, then hold steady until
  // the probe banks hard out of the final shot.
  return 0.18 * ease(0.39, 0.57, p)
    - 0.53 * ease(0.845, 0.918, p)
    - 0.85 * ease(0.940, 0.984, p);
}

// Integrate the linear interpolation of the endpoint velocities inside each
// interval. Both position and velocity agree at every boundary, in either direction.
export function sampleAscentDisplacement(p: number, out: Vector3) {
  const index = p * steps;
  const i = Math.min(steps - 1, Math.floor(index));
  const f = index - i;
  return out.copy(positions[i])
    .addScaledVector(velocities[i], f * (1 - 0.5 * f) / steps)
    .addScaledVector(velocities[i + 1], 0.5 * f * f / steps);
}

// Anchor Moon so ship - moon equals the exact periapsis displacement at periapsisP.
const moonAtPeri = sampleAscentDisplacement(periapsisP, new Vector3())
  .addScaledVector(periHat, -periapsisRadiusRm * MOON_RADIUS);

export function moonPosition(p: number, out: Vector3) {
  const elapsed = sampleClock(p) - clockAtPeri;
  return out.copy(moonAtPeri).addScaledVector(lunarVelocity, elapsed * MOON_RADIUS);
}

// The outbound track passes below and to the left of the ring plane.
const outboundUp = new Vector3().crossVectors(outboundSide, outbound);
export const PLANET = positions[steps].clone().addScaledVector(outbound, 7 * PLANET_RADIUS)
  .addScaledVector(outboundSide, 2.1 * PLANET_RADIUS).addScaledVector(outboundUp, 2.0 * PLANET_RADIUS);
export const STAR = PLANET.clone().addScaledVector(outbound, 6.5 * PLANET_RADIUS)
  .addScaledVector(outboundSide, 3.77 * PLANET_RADIUS).addScaledVector(outboundUp, 1.18 * PLANET_RADIUS);
export const FAR_SUN = STAR.clone().sub(PLANET).normalize();
