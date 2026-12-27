import { AdditiveBlending, BackSide, Group, MeshBasicNodeMaterial, SphereGeometry, type Vector3 } from 'three/webgpu';
import {
  abs, dot, float, mix, normalWorldGeometry, cameraPosition, positionWorld, smoothstep,
  uniform, vec3,
} from 'three/tsl';
import { mesh } from '../geometry.ts';

export function atmosphere(parent: Group, light: Vector3, ice = false) {
  const sun = uniform(light);
  const n = normalWorldGeometry, eye = cameraPosition.sub(positionWorld).normalize();
  const incidence = dot(n, sun);
  const mu = dot(eye, sun).negate().clamp(-1, 1);
  const rayleigh = mu.mul(mu).add(1).mul(0.75);
  // Henyey-Greenstein phase function with g = 0.74.
  const mie = float(0.4524).div(float(1.5476).sub(mu.mul(1.48)).pow(1.5));
  const tint = ice ? vec3(0.044, 1.43, 1.76) : vec3(0.058, 0.49, 1.95);
  const twilight = vec3(1.92, 0.32, 0.052);
  const scatter = (ice ? tint : mix(twilight, tint, smoothstep(-0.064, 0.089, incidence)))
    .mul(rayleigh).add(vec3(1.3, 0.92, 0.64).mul(mie).mul(0.048));
  for (const height of ice ? [0.014, 0.063] : [0.009, 0.041]) {
    const mat = new MeshBasicNodeMaterial({ side: BackSide, blending: AdditiveBlending, transparent: true, depthWrite: false });
    const chord = Math.sqrt(1 - 1 / ((1 + height) ** 2));
    const tangent = abs(dot(n, eye)).div(chord).clamp(0, 1);
    mat.colorNode = scatter;
    mat.opacityNode = tangent.pow(height < 0.02 ? 2.1 : 5.7).mul(height < 0.02 ? 0.89 : 0.24)
      .mul(smoothstep(-0.23, 0.083, incidence));
    mesh(parent, new SphereGeometry(1 + height, 192, 112), mat).renderOrder = 1;
  }
}
