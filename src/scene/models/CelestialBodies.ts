import {
  AdditiveBlending, Euler, Group, InstancedBufferAttribute, Matrix4, Quaternion, Sprite, SpriteNodeMaterial, Vector3,
  type Object3D, type PerspectiveCamera, type Texture, type Vector4,
} from 'three/webgpu';
import {
  float, instancedBufferAttribute, length, smoothstep, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { smoothstep as ease } from '../../timeline/acts.ts';
import type { TimelineState } from '../../timeline/types.ts';
import type { CameraRig } from '../CameraRig.ts';
import {
  EARTH, EARTH_RADIUS, FAR_SUN, flightPitchRad, moonPosition, MOON_RADIUS, PLANET, PLANET_RADIUS, STAR, SUN,
} from '../flightPath.ts';
import { group, randomSequence } from '../geometry.ts';
import { PlanetMaps } from './planetMaps.ts';
import { buildEarth } from './planets/Earth.ts';
import { buildMoon } from './planets/Moon.ts';
import { Exoplanet } from './planets/Exoplanet.ts';

const yAxis = new Vector3(0, 1, 0);

// Fixed-in-space Earth orientation showing Atlantic, Americas, Europe and Africa across Earthrise and Earthset.
const earthBaseQuat = new Quaternion().setFromEuler(new Euler(-0.95, 1.52, -0.25, 'YXZ'));

// Fixed-in-space Moon orientation keeping the equatorial maria band along the XY slingshot track and lit by SUN.
const moonNorth = new Vector3(-0.78, 0.59, -0.20).normalize();
const moonPrime = new Vector3(0.45, 0.25, -0.86)
  .addScaledVector(moonNorth, -new Vector3(0.45, 0.25, -0.86).dot(moonNorth))
  .normalize();
const moonEast = new Vector3().crossVectors(moonPrime, moonNorth).normalize();
const moonBaseQuat = new Quaternion().setFromRotationMatrix(
  new Matrix4().makeBasis(moonPrime, moonNorth, moonEast),
);

// Fixed-in-space destination exoplanet orientation in the outbound flight frame, matching hero ring tilt.
const planetOutQuat = new Quaternion()
  .setFromAxisAngle(new Vector3(0, 0, 1), flightPitchRad(1))
  .multiply(new Quaternion().setFromEuler(new Euler(0, -Math.PI / 2, 0, 'YXZ')))
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.175))
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.185));

export class CelestialBodies {
  readonly root = new Group();
  readonly destination = new Vector3();
  private readonly ringNormal = new Vector3();
  readonly maps = new PlanetMaps();
  private readonly planet: Exoplanet;
  private readonly earth = group(this.root);
  private readonly moon = group(this.root);
  private readonly sun = new Vector3().copy(SUN);
  private readonly moonSun = new Vector3().copy(SUN);
  private readonly farSun = new Vector3().copy(FAR_SUN);
  private readonly eye = new Vector3();
  private readonly clock = uniform(0);
  readonly star: Sprite;
  private readonly dust: Sprite;
  private readonly glare = uniform(0);
  private readonly arrival = uniform(0);
  private readonly viewPos = new Vector3();
  private readonly spinQuat = new Quaternion();
  sunX = 0.5;

  constructor(map: Texture) {
    buildEarth(this.earth, this.sun, this.maps, map, this.clock);
    buildMoon(this.moon, this.moonSun, this.maps, map);
    this.planet = new Exoplanet(this.farSun, this.ringNormal, map, this.clock);
    this.planet.orient(planetOutQuat);
    this.moon.quaternion.copy(moonBaseQuat);
    this.earth.quaternion.copy(earthBaseQuat);
    this.root.add(this.planet);

    // --- Backlight and dust in the foreground ---
    const glow = new SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    glow.lights = false;
    const d = length(uv().sub(0.5)).mul(2);
    const corona = d.mul(-7.5).exp().mul(0.59).add(d.mul(-29).exp().mul(3.65));
    const disc = float(1).sub(smoothstep(0.017, 0.03, d));
    glow.colorNode = vec3(1, 0.71, 0.43).mul(corona).add(vec3(16, 14, 11).mul(disc));
    glow.opacityNode = this.glare.mul(float(1).sub(smoothstep(0.48, 0.96, d)));
    this.star = new Sprite(glow);
    this.root.add(this.star);
    const dust = new SpriteNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
    dust.lights = false;
    const seed = instancedBufferAttribute<'vec3'>(new InstancedBufferAttribute(Float32Array.from({ length: 432 }, randomSequence(4872)), 3), 'vec3');
    // Stream cosmic dust cleanly along the spacecraft's forward velocity vector
    dust.positionNode = vec3(
      seed.x.sub(this.clock.mul(0.024)).fract().sub(0.5).mul(66),
      seed.y.sub(0.5).mul(36),
      seed.z.add(this.clock.mul(0.012)).fract().mul(38).sub(44),
    );
    dust.scaleNode = vec2(seed.y.mul(0.055).add(0.021));
    dust.colorNode = vec3(0.86, 0.75, 0.51);
    dust.opacityNode = float(1).sub(smoothstep(0.04, 1, d)).mul(this.arrival).mul(0.44);
    this.dust = new Sprite(dust);
    this.dust.count = 144;
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 2;
    this.root.add(this.dust);
  }

  // Separate procedural destination meshes from NASA-textured worlds so priming never binds placeholder maps.
  warmGroups(): { procedural: Object3D[]; textured: Object3D[] } {
    return {
      procedural: [this.planet, this.star, this.dust],
      textured: [this.earth, this.moon],
    };
  }

  // Project visible planet spheres into camera view space for sun-shaft limb occlusion.
  occluders(camera: PerspectiveCamera, sourceDist: number, out: readonly [Vector4, Vector4, Vector4]) {
    const bodies = [this.earth, this.moon, this.planet];
    for (let i = 0; i < 3; i++) {
      const body = bodies[i], target = out[i];
      if (!this.root.visible || !body.visible || body.scale.x <= 0) {
        target.set(0, 0, -1, 0);
        continue;
      }
      this.viewPos.copy(body.position).applyMatrix4(camera.matrixWorldInverse);
      // Ignore bodies behind the camera or farther than the light source.
      const dist = this.viewPos.length();
      const radius = this.viewPos.z < 0 && dist < sourceDist ? body.scale.x * (i === 1 ? 0.996 : 1) : 0;
      target.set(this.viewPos.x, this.viewPos.y, this.viewPos.z, radius);
    }
  }

  update(state: TimelineState, rig: CameraRig, ship: Vector3) {
    const p = state.progress, camera = rig.camera;
    this.clock.value = state.reducedMotion ? 0 : state.time;
    this.root.visible = p > 0.439;
    if (!this.root.visible) return;

    // --- Compress distances about the eye, preserving angular radii ---
    this.eye.addVectors(ship, camera.position);
    const place = (body: Group | Sprite, centre: Vector3, radius: number, limit: number) => {
      const delta = body.position.subVectors(centre, this.eye);
      const scale = limit / delta.length();
      delta.multiplyScalar(scale).add(camera.position);
      body.scale.setScalar(radius * scale);
    };
    const approach = ease(0.735, 0.774, p);
    place(this.earth, EARTH, EARTH_RADIUS, 2050 + 980 * approach);
    place(this.moon, moonPosition(p, this.moon.position), MOON_RADIUS, 3100 - 1810 * approach);
    place(this.planet, PLANET, PLANET_RADIUS, 3160);
    // Keep the whole inclined ring in front of the sprite for transparent blending.
    const starDepth = 4400;
    place(this.star, STAR, PLANET_RADIUS * 8, starDepth);
    // A subpixel photosphere still scatters light across the lens.
    const angularSize = this.star.scale.x / starDepth;
    this.star.scale.setScalar(starDepth * Math.hypot(angularSize, 0.24));

    // --- Fade scattered light as the photosphere slips behind the limb ---
    const ray = this.viewPos.subVectors(STAR, this.eye).normalize();
    const clearance = this.eye.sub(PLANET).cross(ray).length() / PLANET_RADIUS - 1;
    const flicker = 1 + 0.042 * Math.sin(this.clock.value * 1.4) + 0.023 * Math.sin(this.clock.value * 2.3);
    const transmission = 0.18 + 0.82 * ease(-0.14, 0.09, clearance);
    this.arrival.value = ease(0.844, 0.860, p);
    this.glare.value = this.arrival.value * (0.68 + angularSize) * transmission * flicker;
    this.planet.rotationTurns.value = 0.12 * ease(0.94, 1, p);

    // --- Keep solar lighting and planetary axes fixed in inertial space ---
    this.sun.copy(SUN);
    this.moonSun.copy(SUN);
    this.farSun.copy(FAR_SUN);
    this.earth.quaternion.copy(earthBaseQuat).multiply(this.spinQuat.setFromAxisAngle(yAxis, this.clock.value * 0.0008));
    this.moon.quaternion.copy(moonBaseQuat);

    // --- Reveal the destination system only once occluded behind the lunar limb ---
    const arrived = p > 0.844;
    this.planet.visible = this.star.visible = this.dust.visible = arrived;
    this.destination.copy(this.planet.position);
    this.sunX = 0.5 + 0.5 * this.eye.copy(this.star.position).project(camera).x;
    this.dust.position.copy(camera.position);
    this.dust.quaternion.copy(camera.quaternion);
  }
}
