import { MeshBasicNodeMaterial, SphereGeometry, type Group, type Node, type Texture, type Vector3 } from 'three/webgpu';
import { dot, float, mix, sin, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { atmosphere, scatter } from '../../effects/AtmosphereHaze.ts';
import { mesh } from '../../geometry.ts';
import type { PlanetMaps } from '../planetMaps.ts';
import { angularOffset, east, eye, north, proximity, radial, slope } from './surface.ts';

export function buildEarth(parent: Group, light: Vector3, maps: PlanetMaps, noise: Texture, clock: Node<'float'>) {
  const sun = uniform(light);
  const day = dot(radial, sun);
  const terrain = texture(maps.terrain);
  const land = terrain.g.smoothstep(0.16, 0.86);
  const detail = texture(noise, uv().mul(vec2(171, 91))).r.sub(0.5).mul(proximity);
  const chop = texture(noise, uv().mul(vec2(503, 307))).r.sub(0.5).mul(proximity);

  // --- Advect weather and trace sunlight through the elevated layer ---
  const drift = clock.mul(0.000034).mul(sin(uv().y.mul(23)).mul(0.36).add(1));
  const wind = uv().add(vec2(drift, 0));
  const wisps = texture(noise, wind.mul(vec2(55, 38))).r.sub(0.5);
  const eddies = texture(noise, wind.mul(vec2(247, 174)).add(wisps.mul(0.1))).r.sub(0.5);
  const weather = wind.add(vec2(wisps, eddies).mul(0.0012).mul(proximity));
  const cloud = texture(maps.clouds, weather).r;
  // Shear the small-scale turbulence without stretching the satellite map.
  const filaments = texture(maps.weather, wind.mul(vec2(39, 22)).add(vec2(eddies, wisps).mul(0.045))).r;
  const billows = texture(maps.weather, wind.mul(vec2(117, 68)).add(filaments.mul(0.08))).r;
  const breakup = filaments.add(billows).sub(1).mul(0.64).add(wisps.add(eddies).mul(0.32)).mul(proximity);
  const density = cloud.add(breakup)
    .smoothstep(0.06, 0.88).mul(cloud.smoothstep(0, 0.14));
  const offset = angularOffset(sun).mul(float(0.0016).div(day.max(0.075)));
  const shadow = texture(maps.clouds, weather.add(offset)).bias(float(0.85)).r.mul(0.76).oneMinus();
  const lowSun = weather.add(offset.mul(0.36));
  const upstream = texture(maps.weather, lowSun.mul(vec2(39, 22))).r.sub(0.5).mul(proximity);
  const self = texture(maps.clouds, lowSun).r.add(upstream.mul(0.52)).clamp();
  const sunset = mix(vec3(1, 0.34, 0.1), vec3(1), day.smoothstep(-0.02, 0.18));

  // --- Resolve mountain slopes and wind-roughened water ---
  const normal = radial.sub(slope(maps.terrain, 0.0026)).normalize();
  const ocean = radial.add(east.mul(detail.mul(0.18))).add(north.mul(chop.mul(0.18))).normalize();
  const half = sun.add(eye).normalize();
  const nh = dot(ocean, half).max(0);
  const roughness2 = detail.mul(0.02).add(0.014);
  const distribution = roughness2.div(nh.pow2().mul(roughness2.sub(1)).add(1).pow2());
  const fresnel = dot(half, eye).clamp().oneMinus().pow(5).mul(0.98).add(0.02);
  const glint = distribution.mul(fresnel).div(dot(radial, eye).max(0.13).mul(4))
    .mul(day.smoothstep(0, 0.12)).mul(land.oneMinus());
  const albedo = texture(maps.day).rgb.mul(detail.add(chop).mul(0.34).add(1))
    .add(vec3(0.0003, 0.007, 0.038).mul(land.oneMinus()));
  const diffuse = dot(normal, sun).max(0).mul(day.smoothstep(-0.02, 0.045));
  const cities = vec3(1.45, 0.61, 0.18).mul(terrain.b).mul(day.smoothstep(-0.22, -0.04).oneMinus());
  const ground = albedo.mul(diffuse).add(glint).mul(shadow).mul(sunset).mul(1.75)
    .add(cities).add(albedo.mul(0.003));
  const material = new MeshBasicNodeMaterial();
  material.lights = false;
  material.fragmentNode = vec4(scatter(light, ground).max(0), 1);
  mesh(parent, new SphereGeometry(1, 384, 192), material);

  // --- Elevated cloud tops catch low sunlight before the ground ---
  const forward = dot(eye, sun).negate().max(0).pow(12);
  const transmitted = self.mul(day.clamp().oneMinus()).mul(0.72).oneMinus();
  const cloudLight = breakup.mul(0.76).add(1).mul(day.add(0.09).max(0).sqrt().mul(transmitted).mul(1.17))
    .add(forward.mul(1.4).mul(density.oneMinus())).mul(day.smoothstep(-0.06, 0.045));
  const clouds = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  clouds.lights = false;
  clouds.colorNode = scatter(light, sunset.mul(cloudLight).add(0.001), false, 1.0016);
  clouds.opacityNode = density.mul(0.97);
  mesh(parent, new SphereGeometry(1.0016, 384, 192), clouds);
  atmosphere(parent, light);
}
