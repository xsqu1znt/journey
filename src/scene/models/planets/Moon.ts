import { MeshBasicNodeMaterial, SphereGeometry, type Group, type Texture, type Vector3 } from 'three/webgpu';
import { dot, mix, positionLocal, texture, textureSize, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { mesh } from '../../geometry.ts';
import type { PlanetMaps } from '../planetMaps.ts';
import { angularOffset, east, eye, north, proximity, radial, slope } from './surface.ts';

// LOLA unsigned TIFF stores half-metres above 1,727,400 m.
// The delivery map expands the 6–55% interval of the 16-bit source.
const range = 0.49 * 65535 / (2 * 1737400);
const datum = (10000 - 0.06 * 65535 / 2) / 1737400;

export function buildMoon(parent: Group, light: Vector3, maps: PlanetMaps, noise: Texture) {
  const moon = new MeshBasicNodeMaterial();
  moon.lights = false;
  const sun = uniform(light);
  const height = texture(maps.lola).r;
  moon.positionNode = positionLocal.mul(height.mul(range).add(1 - datum));

  // --- Locate the high-resolution strip, whose centre follows the ground track ---
  // Bounds match scripts/bake-moon-strip.py.
  const latitude = uv().y.sub(0.5).mul(180), longitude = uv().x.sub(0.5).mul(360);
  const local = vec2(longitude.add(57).add(latitude.mul(0.17)).div(44).add(0.5), latitude.add(60).div(98));
  const edge = local.sub(0.5).abs().smoothstep(0.42, 0.495).oneMinus();
  const inStrip = edge.x.mul(edge.y);

  // --- Resolve sub-texel micro-relief without visible tiling, shimmer or repeated stamps ---
  const u = uv();
  const warpA = texture(noise, u.mul(vec2(19, 11))).r.sub(0.5);
  const warpB = texture(noise, u.mul(vec2(31, 17)).add(vec2(0.37, 0.61))).r.sub(0.5);
  // Blend two incommensurate rotated octaves so regolith features never repeat across the close-up frame.
  const baseA = u.mul(vec2(36, 18)).add(vec2(warpA, warpB).mul(0.085));
  const c = 0.743, s = 0.669;
  const rotUV = vec2(u.x.mul(c).sub(u.y.mul(s)), u.x.mul(s).add(u.y.mul(c)));
  const baseB = rotUV.mul(vec2(59, 31)).add(vec2(0.41, 0.73)).add(vec2(warpB, warpA.negate()).mul(0.075));
  const blend = texture(noise, u.mul(vec2(13, 7))).r.smoothstep(0.22, 0.78);

  const texel = vec2(1).div(vec2(textureSize(texture(maps.regolith))));
  const stepX = vec2(texel.x, 0), stepY = vec2(0, texel.y);
  const dxA = texture(maps.regolith, baseA.add(stepX)).r.sub(texture(maps.regolith, baseA.sub(stepX)).r);
  const dyA = texture(maps.regolith, baseA.add(stepY)).r.sub(texture(maps.regolith, baseA.sub(stepY)).r);
  const dxB = texture(maps.regolith, baseB.add(stepX)).r.sub(texture(maps.regolith, baseB.sub(stepX)).r);
  const dyB = texture(maps.regolith, baseB.add(stepY)).r.sub(texture(maps.regolith, baseB.sub(stepY)).r);
  // Rotate B's finite-difference gradient back into (east, north) and filter high frequencies against grazing shimmer.
  const dxBWorld = dxB.mul(c).add(dyB.mul(s));
  const dyBWorld = dyB.mul(c).sub(dxB.mul(s));
  const dx = dxA.mul(blend.oneMinus()).add(dxBWorld.mul(blend));
  const dy = dyA.mul(blend.oneMinus()).add(dyBWorld.mul(blend));
  const regoFilter = baseA.fwidth().length().smoothstep(0.012, 0.055).oneMinus();
  const facet = east.mul(dx).add(north.mul(dy)).mul(proximity).mul(regoFilter).mul(1.22);

  // Fine mineral grain adds close-range micro-crispness without stamping dark rings onto albedo.
  const gritUV1 = u.mul(vec2(521, 263));
  const gritUV2 = rotUV.mul(vec2(1187, 593));
  const gritFade1 = gritUV1.fwidth().length().smoothstep(0.09, 0.36).oneMinus();
  const gritFade2 = gritUV2.fwidth().length().smoothstep(0.09, 0.36).oneMinus();
  const g1 = texture(noise, gritUV1).r.sub(0.5).mul(gritFade1);
  const g2 = texture(noise, gritUV2).r.sub(0.5).mul(gritFade2);
  const grit = g1.mul(0.62).add(g2.mul(0.38)).mul(proximity);
  const normal = radial.sub(slope(maps.lola, range)).sub(facet)
    .add(east.mul(g1.mul(proximity).mul(0.24)))
    .add(north.mul(g2.mul(proximity).mul(0.24)))
    .normalize();

  // --- Test the local horizon along the solar azimuth, including curvature ---
  const day = dot(radial, sun);
  const offset = angularOffset(sun);
  let visibility = day.smoothstep(-0.069, 0.015);
  for (const distance of [0.0013, 0.0026, 0.005, 0.009, 0.016, 0.028, 0.05, 0.09]) {
    const ridge = texture(maps.lola, u.add(offset.mul(distance))).r;
    const angle = ridge.sub(height).mul(range / distance).sub(distance / 2);
    visibility = visibility.min(day.sub(angle).smoothstep(-0.022, 0.024));
  }

  // --- Lommel-Seeliger single scattering, crater-wall bounce on dayside, and faint earthshine ---
  const incidence = dot(normal, sun).max(0);
  const emergence = dot(normal, eye).max(0);
  // The strip already holds real craters and cast shadows. Add only the finest grain on top.
  const baked = texture(maps.strip, local).r;
  const grain = east.mul(g1).add(north.mul(g2)).mul(proximity).mul(0.34).sub(facet.mul(0.2));
  const fine = baked.mul(baked).mul(0.8);
  const sunlight = mix(incidence.mul(visibility), fine.add(dot(grain, sun).mul(fine.smoothstep(0, 0.08))).max(0), inStrip);
  const response = sunlight.div(sunlight.add(emergence).add(0.035));
  const rock = texture(maps.lroc).rgb.mul(grit.mul(0.28).add(1));
  const craterBounce = vec3(0.014, 0.0135, 0.013).mul(day.smoothstep(0.0, 0.28));
  const ambient = vec3(0.0018, 0.0025, 0.004).add(craterBounce);
  moon.fragmentNode = vec4(rock.mul(response.mul(1.76).add(ambient)).max(0), 1);
  mesh(parent, new SphereGeometry(1, 640, 320), moon);
}
