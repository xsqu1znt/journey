import {
  BoxGeometry, CylinderGeometry, Group, LatheGeometry, Material, Mesh, MeshStandardNodeMaterial,
  Object3D, SphereGeometry, Vector2, Vector3, type BufferGeometry,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function randomSequence(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function metal(color: number, metalness = 0.66, roughness = 0.36) {
  return new MeshStandardNodeMaterial({ color, metalness, roughness });
}

export function group(parent: Object3D, x = 0, y = 0, z = 0) {
  const node = new Group();
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

export function mesh(parent: Object3D, geo: BufferGeometry, mat: Material, x = 0, y = 0, z = 0) {
  const node = new Mesh(geo, mat);
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

export function box(parent: Object3D, mat: Material, w: number, h: number, d: number, x = 0, y = 0, z = 0) {
  return mesh(parent, new BoxGeometry(w, h, d), mat, x, y, z);
}

export function drum(parent: Object3D, mat: Material, r: number, h: number, y: number, top = r, sides = 40, openEnded = false) {
  return mesh(parent, new CylinderGeometry(top, r, h, sides, 1, openEnded), mat, 0, y);
}

// Hollow chamfered collar with no interior caps, preventing coplanar z-fighting with tank domes.
export function collar(parent: Object3D, mat: Material, inner: number, outer: number, h: number, y: number, sides = 40) {
  const half = h * 0.5, bevel = Math.min(h * 0.18, (outer - inner) * 0.35);
  return profile(parent, mat, [
    [inner, y - half],
    [outer - bevel, y - half],
    [outer, y - half + bevel],
    [outer, y + half - bevel],
    [outer - bevel, y + half],
    [inner, y + half],
    [inner, y - half],
  ], 0, Math.PI * 2, sides);
}

export function sphere(parent: Object3D, mat: Material, radius: number, x: number, y: number, z: number) {
  return mesh(parent, new SphereGeometry(radius, 24, 16), mat, x, y, z);
}

export function profile(parent: Object3D, mat: Material, points: number[][], start = 0, arc = 2 * Math.PI, segments = 48) {
  return mesh(parent, new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), segments, start, arc), mat);
}

const up = new Vector3(0, 1, 0);
export function beam(parent: Object3D, mat: Material, r: number,
  x: number, y: number, z: number, u: number, v: number, w: number) {
  const delta = new Vector3(u - x, v - y, w - z);
  const pipe = drum(parent, mat, r, delta.length(), (y + v) * 0.5, r, 8);
  pipe.position.x = (x + u) * 0.5;
  pipe.position.z = (z + w) * 0.5;
  pipe.quaternion.setFromUnitVectors(up, delta.normalize());
  return pipe;
}

// Combine fixed hardware once while preserving the independent animated pivots.
export function batch(parent: Group) {
  const buckets = new Map<Material, BufferGeometry[]>();
  for (const part of parent.children.slice()) {
    if (!(part instanceof Mesh) || Array.isArray(part.material)) continue;
    part.updateMatrix();
    const shapes = buckets.get(part.material) ?? [];
    shapes.push(part.geometry.applyMatrix4(part.matrix));
    buckets.set(part.material, shapes);
    part.removeFromParent();
  }
  for (const [mat, shapes] of buckets) {
    mesh(parent, mergeGeometries(shapes), mat);
    for (const geometry of shapes) geometry.dispose();
  }
}
