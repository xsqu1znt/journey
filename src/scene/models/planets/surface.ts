import { cameraPosition, cross, dot, float, modelWorldMatrix, modelWorldMatrixInverse, normalWorldGeometry,
  positionWorld, texture, textureSize, uv, vec2, vec4 } from 'three/tsl';
import type { Node, Texture } from 'three/webgpu';

export const eye = cameraPosition.sub(positionWorld).normalize();
export const radial = normalWorldGeometry;
const axis = modelWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();
const parallel = cross(axis, radial);
export const east = parallel.normalize();
export const north = cross(radial, east);
const circumference = parallel.length().max(0.05).mul(2 * Math.PI);
export const proximity = float(1).sub(modelWorldMatrixInverse.mul(vec4(cameraPosition.sub(positionWorld), 0))
  .xyz.length().smoothstep(0.08, 1.7));

export function angularOffset(direction: Node<'vec3'>) {
  return vec2(dot(direction, east).div(circumference), dot(direction, north).div(Math.PI));
}

// Height range is in planet radii. Account for narrowing longitude lines.
export function slope(map: Texture, range: number) {
  const pixel = vec2(1).div(vec2(textureSize(texture(map))));
  const x = vec2(pixel.x, 0), y = vec2(0, pixel.y);
  const dx = texture(map, uv().add(x)).r.sub(texture(map, uv().sub(x)).r);
  const dy = texture(map, uv().add(y)).r.sub(texture(map, uv().sub(y)).r);
  return east.mul(dx.div(circumference)).add(north.mul(dy.div(2 * Math.PI)))
    .mul(float(range / 2).div(pixel.x));
}
