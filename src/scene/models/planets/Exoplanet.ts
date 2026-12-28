import { DoubleSide, Group, MeshBasicNodeMaterial, RingGeometry, SphereGeometry,
  type Node, type Quaternion, type Texture, type Vector3 } from 'three/webgpu';
import { cameraProjectionMatrix, dot, mix, modelViewMatrix, modelWorldMatrix, positionLocal,
  sin, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { atmosphere, scatter } from '../../effects/AtmosphereHaze.ts';
import { mesh } from '../../geometry.ts';
import { eye, radial } from './surface.ts';

function ringDensity(r: Node<'float'>) {
  const inner = r.smoothstep(1.19, 1.42);
  const outer = r.smoothstep(2.18, 2.39).oneMinus();
  const division = r.sub(1.82).abs().smoothstep(0.035, 0.046);
  const encke = mix(r.sub(2.11).abs().smoothstep(0.004, 0.016), 1, r.fwidth().smoothstep(0.007, 0.024));
  return inner.mul(outer).mul(division).mul(encke).mul(r.smoothstep(1.49, 1.55).mul(0.38).add(0.62));
}

// Use weak perspective for the ring alone. Preserve eye-space depth for
// occlusion, but project both ansae at the tangent cone's centre and scale.
function ringProjection() {
  const center = modelViewMatrix.mul(vec4(0, 0, 0, 1));
  const local = modelViewMatrix.mul(vec4(positionLocal, 0));
  const radius = modelViewMatrix.mul(vec4(1, 0, 0, 0)).xyz.length();
  const depth = center.z.negate();
  const tangent = depth.pow2().sub(radius.pow2()).max(0.0001).sqrt();
  const xy = center.xy.mul(depth).div(tangent.pow2()).add(local.xy.div(tangent));
  const screen = cameraProjectionMatrix.mul(vec4(xy, -1, 1));
  const clip = cameraProjectionMatrix.mul(center.add(local));
  const distant = vec4(screen.xy, clip.z.div(clip.w.max(0.0001)), 1);
  // Inside the ring system the full perspective projection is essential.
  return mix(clip, distant, depth.div(radius).smoothstep(2.5, 3.0));
}

export class Exoplanet extends Group {
  constructor(light: Vector3, private ringNormal: Vector3, noise: Texture, clock: Node<'float'>) {
    super();
    const sun = uniform(light);
    const axis = uniform(ringNormal);

    // --- Differential rotation and shear in the cloud belts ---
    const surface = new MeshBasicNodeMaterial();
    surface.lights = false;
    const lat = positionLocal.y;
    const wind = uv().x.add(clock.mul(0.00018).mul(lat.mul(17).sin()));
    const flow = texture(noise, vec2(wind.mul(4), lat.mul(2))).r.sub(0.5);
    const curl = texture(noise, vec2(wind.mul(9), lat.mul(11)).add(flow.mul(0.38))).r.sub(0.5);
    const stream = lat.add(flow.mul(0.069)).add(curl.mul(0.038));
    const cirrus = texture(noise, vec2(wind.mul(12), stream.mul(32))).r;
    const bands = sin(stream.mul(34)).mul(0.17).add(sin(stream.mul(83)).mul(0.085)).add(cirrus);
    const blue = mix(vec3(0.004, 0.035, 0.092), vec3(0.06, 0.42, 0.49), bands.clamp());
    const ice = mix(blue, vec3(0.81, 0.88, 0.8), bands.add(lat.abs().mul(0.38)).smoothstep(0.61, 1.19));

    // --- Intersect the solar ray with the equatorial ring plane ---
    const incidence = dot(sun, axis);
    const travel = dot(radial, axis).negate().mul(incidence).div(incidence.pow2().max(0.000001));
    const radius = radial.add(sun.mul(travel)).length();
    const shadow = ringDensity(radius).mul(travel.smoothstep(0, 0.08)).mul(0.74);
    const direct = dot(radial, sun).max(0).mul(shadow.oneMinus()).mul(1.68);
    const bounce = vec3(0.007, 0.026, 0.048).mul(dot(radial, eye).clamp().oneMinus().pow2().add(0.21));
    surface.fragmentNode = vec4(scatter(light, ice.mul(direct.add(0.041)).add(bounce), true).max(0), 1);
    mesh(this, new SphereGeometry(1, 256, 128), surface);
    atmosphere(this, light, true);

    // --- Filter unresolved ringlets and scatter starlight around the umbra ---
    const rings = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
    rings.lights = false;
    rings.forceSinglePass = true;
    rings.vertexNode = ringProjection();
    const r = positionLocal.xy.length();
    const grain = texture(noise, vec2(r.mul(3), 0.17)).r;
    const fine = sin(r.mul(517)).mul(r.fwidth().smoothstep(0.002, 0.006).oneMinus());
    const medium = sin(r.mul(121)).mul(r.fwidth().smoothstep(0.009, 0.026).oneMinus());
    const bandsAlpha = grain.mul(0.58).add(medium.mul(0.14)).add(fine.mul(0.16)).add(0.21);
    const point = modelWorldMatrix.mul(vec4(positionLocal, 0)).xyz.normalize().mul(r);
    const behind = dot(point, sun).min(0);
    const umbra = point.sub(sun.mul(behind)).length().smoothstep(0.82, 1.18);
    const forward = dot(eye, sun).negate().max(0).pow(6);
    const dust = mix(vec3(0.055, 0.20, 0.31), vec3(0.86, 0.77, 0.61), grain);
    rings.colorNode = dust.mul(forward.mul(1.18).add(0.63)).mul(umbra.mul(0.75).add(0.25));
    rings.opacityNode = ringDensity(r).mul(bandsAlpha);
    mesh(this, new RingGeometry(1.17, 2.41, 384, 8), rings).rotation.x = -Math.PI / 2;
  }

  orient(orientation: Quaternion) {
    this.quaternion.copy(orientation);
    this.ringNormal.set(0, 1, 0).applyQuaternion(this.quaternion);
  }
}
