import { AdditiveBlending, BackSide, MeshBasicNodeMaterial, SphereGeometry,
  type Group, type Node, type Vector3 } from 'three/webgpu';
import { cameraPosition, dot, float, Fn, modelWorldMatrixInverse, positionWorld,
  uniform, vec3, vec4 } from 'three/tsl';
import { mesh } from '../geometry.ts';
import { eye, radial } from '../models/planets/surface.ts';

// Integrate from the camera towards either a solid surface or the far exit
// of the shell. All distances are in body radii, including for an inside eye.
export function scatter(light: Vector3, surface: Node<'vec3'> | null, ice = false, radius = 1) {
  const sun = uniform(light);
  return Fn(() => {
    // --- Clip the chord to the camera and the top of the atmosphere ---
    const scale = ice ? 0.006 : 8 / 6371;
    const top = 1 + 9 * scale;
    const end = radial.mul(surface ? radius : top);
    const mu = dot(end, eye);
    const chord = mu.mul(mu).add(top * top).sub(dot(end, end)).max(0).sqrt().sub(mu);
    const range = modelWorldMatrixInverse.mul(vec4(cameraPosition.sub(positionWorld), 0)).xyz.length();
    const path = chord.min(range).max(0).toVar();

    // --- Molecular and aerosol phase functions ---
    const angle = dot(eye, sun).negate().clamp(-1, 1);
    const rayleigh = angle.mul(angle).add(1).mul(0.75);
    const mie = float(0.4524).div(float(1.5476).sub(angle.mul(1.48)).pow(1.5));
    const molecules = ice ? vec3(0.032, 0.21, 0.29) : vec3(0.046, 0.108, 0.264);
    const ozone = ice ? vec3(0.02, 0.005, 0) : vec3(0.054, 0.037, 0.003);
    const throughput = vec3(1).toVar();
    const radiance = vec3(0).toVar();

    // --- Accumulate Beer-Lambert extinction and single scattering ---
    // Quadratic spacing concentrates surface samples in the lower air.
    const steps = surface ? 5 : 8;
    for (let i = steps; i > 0; i--) {
      const a = (i - 1) / steps, b = i / steps;
      const start = surface ? a * a : a, stop = surface ? b * b : b;
      const p = end.add(eye.mul(path.mul((start + stop) / 2)));
      const h = p.length().sub(1).max(0).div(scale).toVar();
      const density = h.negate().exp();
      const aerosol = h.mul(-4).exp().mul(0.051);
      const ray = molecules.mul(density);
      const extinction = ray.add(aerosol).add(ozone.mul(h.sub(3).pow2().mul(-0.32).exp().mul(0.32)));
      const trans = extinction.mul(path.mul((start - stop) / scale)).exp().toVar();

      // Approximate slant column, including the tangent below the sample
      // when the sun has set locally but still reaches the upper air.
      const cosine = dot(p, sun);
      const horizon = cosine.add(h.mul(2 * scale).sqrt());
      const column = cosine.max(0).pow2().add(scale * 0.64).inverseSqrt();
      const tangent = cosine.min(0).pow2().div(2 * scale).min(h);
      const solar = molecules.add(ozone).mul(tangent.sub(h).exp().mul(column).negate()).exp()
        .mul(horizon.smoothstep(-0.005, 0.005));
      const source = ray.mul(rayleigh).add(aerosol.mul(mie)).div(extinction.max(0.000001));
      radiance.addAssign(throughput.mul(solar).mul(source).mul(trans.oneMinus()));
      throughput.mulAssign(trans);
    }
    const air = radiance.mul(ice ? 1.1 : 0.4);
    return surface ? air.add(throughput.mul(surface)) : air;
  })();
}

export function atmosphere(parent: Group, light: Vector3, ice = false) {
  const mat = new MeshBasicNodeMaterial({
    side: BackSide, blending: AdditiveBlending, transparent: true, depthWrite: false,
  });
  mat.lights = false;
  mat.colorNode = scatter(light, null, ice);
  mesh(parent, new SphereGeometry(1 + 9 * (ice ? 0.006 : 8 / 6371), 320, 160), mat).renderOrder = 1;
}
