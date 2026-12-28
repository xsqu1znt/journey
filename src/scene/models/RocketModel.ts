import {
  CanvasTexture, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial,
  TorusGeometry, Vector3, type Node, type Texture,
} from 'three/webgpu';
import {
  abs, atan, bumpMap, cameraPosition, cos, dot, float, mix, normalLocal, normalWorldGeometry, output,
  positionLocal, positionWorld, sin, texture, transformNormalToView, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { smoothstep as ease } from '../../timeline/acts.ts';
import {
  flightAxisWorld,
  flightBankRad,
  flightPitchRad,
} from '../flightPath.ts';
import { batch, beam, box, collar, drum, group, mesh, metal, profile, sphere } from '../geometry.ts';

export const VACUUM_EXIT = 32.9;
const tau = Math.PI * 2;

export class RocketModel {
  readonly root = new Group();
  readonly axis = new Vector3(0, 1, 0);
  readonly stack = group(this.root);
  readonly booster = group(this.stack);
  private readonly interstage = group(this.booster);
  readonly upper = group(this.stack);
  private readonly nozzle = group(this.upper, 0, 36);
  private readonly halves = [group(this.upper), group(this.upper)];
  private readonly probe = group(this.stack, 0, 45);
  private readonly wings = [group(this.probe), group(this.probe)];
  private readonly hinges: Group[] = [];
  private readonly dish = group(this.probe, 0, 1.7, 1.68);
  private readonly boom = group(this.probe, 0, 1.7, 1.38);
  readonly sunlight = uniform(new Vector3());
  readonly irradiance = uniform(0);
  private readonly heat = uniform(0);
  private readonly frost = uniform(0);
  private readonly carbon = new MeshPhysicalNodeMaterial({
    metalness: 0.42, anisotropy: 0.46, clearcoat: 0.28, clearcoatRoughness: 0.22,
  });
  private readonly composite = new MeshPhysicalNodeMaterial({
    color: 0x222a34, metalness: 0.36, roughness: 0.34, clearcoat: 0.18, clearcoatRoughness: 0.28,
  });
  private readonly inconel = metal(0x6d6664, 0.82, 0.32);
  private readonly titanium = metal(0xc8cfd8, 0.82, 0.26);
  private readonly black = metal(0x0f141c, 0.24, 0.54);
  private readonly gold = metal(0xf5a623, 0.95, 0.18);

  constructor(map: Texture) {
    // --- Wound pressure shells, overlapping joints and insulated dome edges ---
    const y = positionLocal.y;
    const backlight = dot(normalWorldGeometry, this.sunlight).negate().smoothstep(-0.21, 0.94).mul(this.irradiance);
    const winding = vec2(uv().x.mul(180), y.mul(14));
    const weave = sin(winding.x.add(winding.y).mul(tau)).mul(cos(winding.x.sub(winding.y).mul(tau)))
      .mul(float(1).sub(winding.fwidth().x.max(winding.y.fwidth()).smoothstep(0.12, 0.55)));
    const grain = texture(map, vec2(uv().x.mul(2), y.mul(0.23))).r;
    const seam = y.add(0.19).div(2.46).fract().sub(0.5).abs().smoothstep(0.486, 0.498);
    const end = y.sub(4.4).abs().min(y.sub(30.54).abs()).min(y.sub(37.32).abs()).min(y.sub(44).abs());
    const ice = end.add(grain.mul(2.1)).mul(-0.69).exp().mul(1.58).min(0.89).mul(this.frost);
    const char = float(1).sub(y.add(grain.mul(1.7)).smoothstep(2.8, 6));
    const graphite = vec3(0.028, 0.033, 0.041).mul(weave.mul(0.28).add(grain.mul(0.75)).add(0.62));
    const panels = uv().x.mul(12).floor().mul(17).add(y.add(0.19).div(2.46).floor()).sin();
    const worn = graphite.mul(panels.mul(0.14).add(1)).add(grain.smoothstep(0.68, 0.85).mul(0.014));
    this.carbon.emissiveNode = vec3(0.24, 0.36, 0.49).mul(ice).mul(backlight);
    this.carbon.colorNode = mix(mix(worn, vec3(0.009, 0.007, 0.006), char),
      vec3(0.57, 0.66, 0.72), ice).mul(float(1).sub(seam.mul(0.62)));
    this.carbon.roughnessNode = grain.mul(0.15).add(0.21).add(weave.mul(0.06))
      .add(ice.mul(0.43)).add(seam.mul(0.16)).add(char.mul(0.31));
    this.carbon.metalnessNode = float(0.42).mul(float(1).sub(ice));
    this.composite.colorNode = vec3(0.034, 0.039, 0.049).mul(grain.mul(0.45).add(0.74));
    this.composite.roughnessNode = grain.mul(0.14).add(0.27);

    // --- Brushed alloy and heat-cycled niobium/inconel oxidation ---
    const brush = texture(map, vec2(uv().x.mul(0.68), y.mul(3.6))).r;
    this.titanium.roughnessNode = brush.mul(0.2).add(0.15);
    const temper = texture(map, vec2(uv().x.mul(1.4), y.mul(0.38))).r;

    // --- Creased aluminized Kapton MLI ---
    const p = positionLocal;
    const w1 = texture(map, vec2(p.x.add(p.z.mul(0.6)), y.add(p.z.mul(0.4))).mul(0.5)).r.sub(0.5);
    const w2 = texture(map, vec2(p.z.sub(p.x.mul(0.6)), p.x.add(y.mul(0.7))).mul(0.5)).r.sub(0.5);
    // Broader, shallower folds on the walls keep grazing reflections continuous.
    const wall = normalLocal.y.abs().oneMinus();
    const q = p.mul(mix(1, 0.72, wall)).add(vec3(w1, w2, w1.sub(w2)).mul(mix(0.48, 0.34, wall)));
    const wave = (v: Node<'float'>, k: Node<'vec3'>) => {
      const s = sin(v);
      const h = s.mul(s).add(0.012).sqrt();
      return { h, g: k.mul(s.mul(cos(v)).div(h)) };
    };
    const f1 = wave(q.x.add(q.y).add(q.z).mul(4.1), vec3(4.1, 4.1, 4.1));
    const f2 = wave(q.x.sub(q.y).sub(q.z).mul(4.7).add(1.1), vec3(4.7, -4.7, -4.7));
    const f3 = wave(q.y.sub(q.x).sub(q.z).mul(5.2).add(2.3), vec3(-5.2, 5.2, -5.2));
    const softness = wall.mul(0.38).add(0.001);
    const fold = f1.h.sub(f2.h).smoothstep(softness.negate(), softness);
    const broad = mix(f1.h, f2.h, fold).mul(0.65).add(f3.h.mul(0.35));
    const broadGrad = mix(f1.g, f2.g, fold).mul(0.65).add(f3.g.mul(0.35));
    const fine1 = wave(q.x.mul(9.2).add(q.z.mul(6.4)).add(w2.mul(1.8)), vec3(9.2, 0, 6.4));
    const fine2 = wave(q.y.mul(9.8).sub(q.x.mul(6.1)).add(w1.mul(1.8)), vec3(-6.1, 9.8, 0));
    const crease = fine1.h.sub(fine2.h).smoothstep(-0.16, 0.16);
    const fine = mix(fine1.h, fine2.h, crease);
    const fineGrad = mix(fine1.g, fine2.g, crease);
    // Remove unresolved creases from both shading and normals.
    const detail = p.fwidth().length().smoothstep(0.025, 0.085).oneMinus().mul(mix(0.22, 0.105, wall));
    const crinkle = mix(broad, fine, detail);
    const grad = mix(broadGrad, fineGrad, detail);
    const tangentGrad = grad.sub(normalLocal.mul(dot(grad, normalLocal)));
    this.gold.normalNode = transformNormalToView(normalLocal.sub(tangentGrad.mul(mix(0.135, 0.063, wall))).normalize()).normalize();
    this.gold.colorNode = vec3(1.0, 0.62, 0.13).mul(crinkle.mul(0.28).add(0.80));
    this.gold.roughnessNode = mix(0.26, 0.51, wall).sub(crinkle.mul(0.13));
    this.gold.metalnessNode = mix(0.95, 0.76, wall);

    // --- Build the independent stages ---
    const inconelColor = mix(vec3(0.075, 0.072, 0.084), vec3(0.165, 0.132, 0.108), temper)
      .mul(brush.mul(0.42).add(0.66));
    const inconelRoughness = brush.mul(0.24).add(0.21);
    this.inconel.colorNode = inconelColor;
    this.inconel.roughnessNode = inconelRoughness;

    this.buildBooster();
    this.buildUpper(map);
    this.buildSurveyor();

    // --- Preserve colour in subpixel solar glints before the bloom pass ---
    const peak = output.r.max(output.g).max(output.b);
    const highlight = vec4(output.rgb.div(peak.sub(1.15).max(0).mul(0.34).add(1)), output.a);
    this.root.traverse(part => {
      if (part instanceof Mesh && part.material instanceof MeshStandardNodeMaterial) {
        part.material.outputNode = highlight;
      }
    });
  }

  private buildBooster() {
    const { booster, carbon, titanium, black } = this;
    const alloy = metal(0x58617c, 0.82, 0.25);
    const chrome = metal(0xdbe3f1, 0.97, 0.14);
    const copper = metal(0xa56c49, 0.7);
    const lining = new MeshBasicNodeMaterial({ side: DoubleSide });
    lining.lights = false;
    lining.colorNode = vec3(0.019, 0.009, 0.007);

    // --- Pressure vessel, hollow stiffening collars and raceways ---
    drum(booster, carbon, 2, 29.88, 16.98, 2, 40, true);
    drum(booster, black, 2.08, 0.87, 1.69, 2, 8);
    // Bulkhead plates recessed cleanly away from stage seams
    drum(booster, black, 1.98, 0.08, 2.08);
    drum(booster, black, 1.98, 0.08, 31.86);
    for (const y of [1.44, 2.38, 4.1, 9.5, 15.55, 16, 23.2, 30.46, 31.92]) {
      collar(booster, y === 15.55 ? chrome : titanium, 1.98, 2.035, y === 15.55 ? 0.34 : 0.11, y);
      if (y === 2.38 || y === 15.55 || y === 31.92) {
        for (let j = 0; j < 36; j++) {
          const x = Math.sin(j * tau / 36), z = Math.cos(j * tau / 36);
          beam(booster, titanium, 0.043, 2.025 * x, y, 2.025 * z, 2.072 * x, y, 2.072 * z);
        }
      }
    }
    for (const z of [-2, 2]) {
      box(booster, titanium, 0.185, 28.7, 0.106, 0, 16.7, z);
      for (let y = 3; y < 31; y += 2) box(booster, black, 0.27, 0.113, 0.16, 0, y, z);
    }
    for (let i = 0; i < 4; i++) {
      const a = (i + 0.5) * tau / 4;
      const unit = group(booster);
      unit.rotation.y = a;
      box(unit, black, 1, 7.55, 0.31, 0, 6.24, 2.04).rotation.x = -0.034;
      for (const side of [-1, 1]) {
        beam(unit, alloy, 0.12, 0.58 * side, 2.52, 2.35, side * 0.09, 10.71, 1.95);
        box(unit, titanium, 0.095, 2.4, 0.21, side * 0.76, 29.67, 2.12);
      }
      for (let j = -3; j <= 3; j++) {
        box(unit, alloy, 1.48, 0.062, 0.17, 0, 29.67 + j * 0.38, 2.13);
        box(unit, titanium, 0.037, 2.35, 0.17, j * 0.23, 29.67, 2.13);
      }
      batch(unit);
    }

    // --- Eight peripheral engines and the central gimballed bell ---
    for (let i = 0; i < 9; i++) {
      const a = i * tau / 8, r = i === 8 ? 0 : 1.34;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const bell = profile(booster, this.inconel, [[0.49, 0], [0.42, 0.28], [0.31, 0.58], [0.14, 0.87], [0.21, 1], [0.21, 1.4]]);
      bell.position.set(x, 0, z);
      const liner = profile(booster, lining, [[0.456, 0], [0.11, 0.85], [0, 0.88]]);
      liner.position.set(x, 0, z);
      for (let j = 0; j < 6; j++) {
        const y = j * 0.112;
        mesh(booster, new TorusGeometry(0.487 - y * (0.209 + y * 0.15), j ? 0.017 : 0.04, 5, 24),
          j ? copper : alloy, x, y, z).rotation.x = Math.PI / 2;
      }
      beam(booster, titanium, 0.053, x + 0.33, 0.55, z, x + 0.29, 1.36, z);
    }
    batch(booster);

    // --- Separation sleeve and pneumatic actuators, clear of booster and upper rings ---
    drum(this.interstage, black, 2, 3.84, 33.96, 2, 40, true);
    drum(this.interstage, black, 1.98, 0.08, 32.16);
    collar(this.interstage, titanium, 1.97, 2.045, 0.28, 35.82);
    for (let i = 0; i < 8; i++) {
      const x = 2 * Math.sin(i * tau / 8), z = 2 * Math.cos(i * tau / 8);
      beam(this.interstage, titanium, 0.089, x, 34.48, z, x, 35.98, z);
    }
    batch(this.interstage);
  }

  private buildUpper(map: Texture) {
    const { upper, titanium, black, carbon } = this;
    // --- Open pressure barrel with hollow collars and non-overlapping domes ---
    drum(upper, carbon, 1.97, 8.38, 40.42, 1.97, 40, true);
    for (const y of [36.22, 37.1, 41, 44.62]) collar(upper, titanium, 1.93, 2.015, 0.19, y);
    // Aft and forward pressure domes sit cleanly inside the open barrel with zero overlapping flat caps
    sphere(upper, titanium, 1.93, 0, 36.6, 0).scale.y = 0.45;
    sphere(upper, titanium, 1.93, 0, 44.34, 0).scale.y = 0.29;
    // Stepped payload separation collar cleanly merged into the forward dome (no coplanar flat cap)
    profile(upper, black, [
      [0.94, 44.78], [0.94, 44.96], [0, 44.96],
    ], 0, tau, 40);

    // --- Riveted longitudinal joints, access covers and painted registration ---
    const gasket = metal(0x39414b, 0.59, 0.46);
    for (let i = 0; i < 12; i++) {
      const a = tau * i / 12, x = Math.sin(a), z = Math.cos(a);
      box(upper, gasket, 0.036, 7.0, 0.036, 1.986 * x, 40.86, 1.986 * z).rotation.y = a;
      for (const y of [37.28, 40.81, 41.2, 44.46]) {
        beam(upper, titanium, 0.041, 1.97 * x, y, 1.97 * z, 2.02 * x, y, 2.02 * z);
      }
      if (i % 3 === 1) {
        box(upper, titanium, 0.73, 0.86, 0.12, x * 1.96, 42.3, z * 1.96).rotation.y = a;
        box(upper, gasket, 0.61, 0.74, 0.09, x * 2.01, 42.3, z * 2.01).rotation.y = a;
      }
    }
    this.registration();

    for (let i = 0; i < 4; i++) {
      const a = i * tau / 4, x = Math.sin(a), z = Math.cos(a);
      box(upper, titanium, 0.56, 0.78, 0.32, x * 1.99, 43.37, z * 1.99).rotation.y = a;
      for (const y of [43.19, 43.55]) beam(upper, black, 0.128, x * 2, y, z * 2, x * 2.31, y, z * 2.31);
    }
    // --- Twin feed lines, insulated harness and thrust frame ---
    for (const side of [-1, 1]) {
      const z = 1.93 * side;
      box(upper, black, 0.42, 7.12, 0.18, -0.57, 40.66, z);
      for (const x of [-0.68, -0.49]) beam(upper, titanium, 0.048, x, 36.58, z * 1.045, x, 44.08, z * 1.045);
      for (let j = 0; j < 8; j++) {
        box(upper, black, 0.36, 0.072, 0.12, -0.58, 37.55 + j * 0.84, z * 1.055);
      }
    }
    for (let i = 0; i < 12; i++) {
      const x = Math.sin(i * tau / 12), z = Math.cos(i * tau / 12);
      beam(upper, titanium, 0.061, x * 1.74, 36.18, z * 1.74, x * 0.51, 35.4, z * 0.51);
      beam(upper, black, 0.106, x * 1.47, 36.25, z * 1.47, x * 1.39, 35.89, z * 1.39);
    }
    batch(upper);

    // --- Deployable radiatively cooled bell with axial regen channels and hollow interior ---
    const phi = atan(positionLocal.x, positionLocal.z);
    const axialRibs = sin(phi.mul(96)).mul(0.5).add(0.5);
    const hoopBands = sin(positionLocal.y.mul(48)).mul(0.5).add(0.5);
    const ribRelief = axialRibs.mul(0.76).add(hoopBands.mul(0.24));
    // u = 0 at the cooler exit lip (-3.10), u = 1 at the throat choke (-0.56)
    const u = positionLocal.y.add(3.1).div(2.54).clamp();
    // Exterior hot zone peaks across the radiative niobium mid-bell and cools sharply to a dark metallic lip
    const extZone = u.smoothstep(0.14, 0.72).mul(u.smoothstep(0.99, 0.82));
    const extTemp = extZone.mul(0.88).add(u.pow(2.4).mul(0.12));
    const brush = texture(map, vec2(uv().x.mul(0.68), positionLocal.y.mul(3.6))).r;
    const temper = texture(map, vec2(uv().x.mul(1.4), positionLocal.y.mul(0.38))).r;
    const ceramic = metal(0x1b191d, 0.86, 0.34);
    ceramic.colorNode = mix(vec3(0.032, 0.03, 0.036), vec3(0.075, 0.058, 0.048), temper)
      .mul(brush.mul(0.42).add(0.64)).mul(ribRelief.mul(0.24).add(0.82));
    ceramic.roughnessNode = brush.mul(0.24).add(0.22).add(axialRibs.mul(0.08));
    ceramic.normalNode = bumpMap(ribRelief, float(1.65));
    ceramic.emissiveNode = mix(vec3(0.22, 0.012, 0.001), vec3(1.22, 0.14, 0.013), extTemp)
      .mul(extTemp.pow(1.45).mul(0.96).add(0.04))
      .mul(this.heat).mul(axialRibs.mul(0.34).add(0.72));

    const bellOuter = [
      [1.61, -3.12], [1.64, -3.09], [1.61, -2.92], [1.43, -2.21], [1.12, -1.52],
      [0.73, -0.97], [0.44, -0.68], [0.42, -0.56], [0.54, -0.23], [0.54, 0],
    ];
    profile(this.nozzle, ceramic, bellOuter, 0, tau, 64);

    // Reversed profile points give FrontSide inward-facing normals with real wall thickness and rolled lip
    const bellInner = [
      [0.48, 0], [0.48, -0.23], [0.36, -0.56], [0.38, -0.68], [0.67, -0.97],
      [1.06, -1.52], [1.37, -2.21], [1.55, -2.92], [1.58, -3.09], [1.61, -3.12],
    ];
    const liner = metal(0x0d0a0c, 0.42, 0.66);
    liner.normalNode = bumpMap(axialRibs.mul(0.82).add(hoopBands.mul(0.18)), float(1.8));
    // Dark cool wall near the exit lip, climbing smoothly into an incandescent mid-wall and white-hot throat
    const midGlow = mix(vec3(0.05, 0.004, 0.001), vec3(2.8, 0.42, 0.045), u.smoothstep(0.14, 0.78).pow(1.65));
    const hotWall = mix(midGlow, vec3(9.5, 5.4, 2.1), u.smoothstep(0.72, 1).pow(1.8));
    liner.emissiveNode = hotWall.mul(this.heat).mul(axialRibs.mul(0.24).add(0.78));
    profile(this.nozzle, liner, bellInner, 0, tau, 64);

    // White-hot recessed throat choke facing downward (-Y) into the bell cavity, well below the aft dome
    const throat = new MeshBasicNodeMaterial();
    throat.lights = false;
    const radial = positionLocal.xz.length().div(0.37).clamp();
    throat.colorNode = mix(vec3(15, 12.2, 8.6), vec3(6.5, 2.4, 0.45), radial.pow(1.7)).mul(this.heat);
    profile(this.nozzle, throat, [
      [0, -0.53], [0.16, -0.54], [0.28, -0.555], [0.37, -0.57],
    ], 0, tau, 32);

    // Structural regenerative-manifold and stiffening bands on the exterior
    for (const [r, y, tube] of [[1.645, -3.04, 0.026], [1.41, -2.14, 0.028], [1.125, -1.51, 0.036], [0.545, -0.34, 0.044]]) {
      mesh(this.nozzle, new TorusGeometry(r, tube, 8, 64), this.inconel, 0, y).rotation.x = Math.PI / 2;
    }
    batch(this.nozzle);

    // --- Ogive clamshells with separate centres of rotation ---
    const skin = metal(0xe4e8e8, 0.22, 0.35);
    skin.side = DoubleSide;
    skin.emissiveNode = vec3(0.17, 0.105, 0.053).mul(this.irradiance)
      .mul(dot(normalWorldGeometry, this.sunlight).negate().smoothstep(0, 1));
    for (let i = 0; i < 2; i++) {
      const half = this.halves[i];
      const outline = [[2, -6], [2.41, -4.76], [2.43, 0.47], [2.36, 2.05],
        [2.14, 3.5], [1.77, 4.74], [1.26, 5.79], [0.68, 6.61], [0.24, 6.94], [0, 7]];
      profile(half, skin, outline, Math.PI * i, Math.PI);
      for (let j = 1; j < outline.length; j++) {
        const [r, y] = outline[j - 1], [s, h] = outline[j];
        for (const side of [-1, 1]) beam(half, black, 0.026, 0, y, side * r, 0, h, side * s);
      }
      for (const y of [-4.73, 0.44]) {
        profile(half, titanium, [
          [2.43, y], [2.462, y + 0.012], [2.462, y + 0.072], [2.43, y + 0.084],
        ], Math.PI * i, Math.PI);
      }
      batch(half);
    }
  }

  private registration() {
    // --- Paint both sides from the same mipmapped stencil ---
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#e4e9eb';
    ctx.font = 'bold 68px sans-serif';
    ctx.fillText('MERIDIAN-1', 54, 72, 448);
    ctx.fillStyle = '#ef7535';
    ctx.fillRect(6, 21, 31, 51);
    const map = new CanvasTexture(canvas);
    const paint = metal(0xffffff, 0.13, 0.51);
    paint.map = map;
    paint.transparent = true;
    paint.depthWrite = false;
    paint.addEventListener('dispose', () => map.dispose());
    for (const side of [-1, 1]) {
      const decal = profile(this.upper, paint, [[1.988, 37.58], [1.988, 40.62]], -0.145, 0.29, 12);
      decal.rotation.y = side * Math.PI / 2 + Math.PI / 4;
      const coords = decal.geometry.getAttribute('uv');
      for (let i = 0; i < coords.count; i++) coords.setXY(i, coords.getY(i), 1 - coords.getX(i));
    }
  }

  private buildSurveyor() {
    const { probe, black, titanium, gold, composite } = this;
    // --- Foil-wrapped octagonal bus with hollow trim collars and stepped adapter ---
    drum(probe, gold, 1.36, 2.68, 1.5, 1.36, 8);
    // Stepped payload adapter with open top sockets embedded inside the stage above (zero coplanar caps)
    profile(probe, titanium, [[0, -0.02], [0.72, -0.02], [0.72, 0.07]], 0, tau, 40);
    profile(probe, black, [[0.70, 0.04], [0.94, 0.04], [0.94, 0.21]], 0, tau, 40);
    // Hollow octagonal structural collars cleanly offset from bus end caps (0.16 and 2.84)
    collar(probe, titanium, 1.35, 1.40, 0.12, 0.25, 8);
    collar(probe, titanium, 1.35, 1.40, 0.12, 2.75, 8);
    // Single continuous composite instrument deck + top optical plate (no stacked coplanar faces)
    profile(probe, composite, [
      [1.22, 2.81], [1.22, 3.09], [1.39, 3.12], [1.39, 3.25], [0, 3.25],
    ], 0, tau, 8);
    collar(probe, titanium, 1.38, 1.415, 0.10, 3.175, 8);

    // --- Twin baffled optical telescopes with deeply recessed convex coated glass lenses ---
    const baffle = metal(0x040507, 0.06, 0.94);
    const lens = new MeshPhysicalNodeMaterial({
      color: 0x020914, metalness: 0.06, roughness: 0.035, ior: 1.62,
      clearcoat: 1, clearcoatRoughness: 0.02, iridescence: 0.94, iridescenceIOR: 1.36,
    });
    const lensEye = cameraPosition.sub(positionWorld).normalize();
    const lensFresnel = dot(normalWorldGeometry, lensEye).abs().oneMinus().clamp();
    // Subtle anti-reflective optical coating sheen across the curved meniscus
    const coating = mix(vec3(0.015, 0.065, 0.14), vec3(0.11, 0.34, 0.56), lensFresnel.pow(2.2));
    lens.emissiveNode = coating.mul(this.irradiance.mul(0.55).add(0.18));

    // Curved spherical meniscus cap recessed 0.42 m inside the y = 4.72 sunshade lip
    const meniscus: number[][] = [];
    for (let k = 0; k <= 12; k++) {
      const a = (k / 12) * 0.52;
      meniscus.push([Math.sin(a) / Math.sin(0.52) * 0.552, 4.14 + (Math.cos(a) - Math.cos(0.52)) / (1 - Math.cos(0.52)) * 0.16]);
    }

    for (const s of [-1, 1]) {
      const tube = group(probe, s * 0.65, 3.265);
      // Hollow outer composite barrel embedded cleanly into the instrument deck (-0.08 -> 4.66)
      drum(tube, composite, 0.61, 4.74, 2.29, 0.61, 40, true);
      // Seven hollow retaining bands (no solid internal caps!)
      for (let i = 0; i < 7; i++) {
        collar(tube, i % 3 ? black : titanium, 0.606, 0.635, 0.13, 0.34 + i * 0.68);
      }
      // Beveled front titanium aperture bezel framing the open mouth
      profile(tube, titanium, [
        [0.61, 4.60], [0.632, 4.64], [0.632, 4.71], [0.615, 4.73],
        [0.565, 4.73], [0.558, 4.69], [0.558, 4.62],
      ], 0, tau, 48);
      // Deep matte-black optical sunshade interior + recessed knife-edge stray-light baffles
      profile(tube, baffle, [
        [0.558, 4.69], [0.558, 4.52], [0.522, 4.50], [0.558, 4.48],
        [0.558, 4.35], [0.526, 4.33], [0.558, 4.31],
        [0.558, 4.12], [0.558, 3.92], [0, 3.92],
      ], 0, tau, 48);
      // Deeply recessed curved optical glass lens
      profile(tube, lens, meniscus.slice().reverse(), 0, tau, 48);
      batch(tube);
    }
    // Octagonal corner longerons spanning strictly between the lower and upper collars
    for (let i = 0; i < 8; i++) {
      const a = i * tau / 8;
      beam(probe, titanium, 0.035, Math.sin(a) * 1.36, 0.285, Math.cos(a) * 1.36,
        Math.sin(a) * 1.36, 2.715, Math.cos(a) * 1.36);
    }
    for (const side of [-1, 1]) {
      beam(probe, black, 0.098, side * 1.22, 1.75, 0, side * 1.72, 1.75, 0);
      beam(probe, titanium, 0.041, side * 1.72, 1.75, 0, side * 1.84, 1.75, 0);
    }
    batch(probe);

    // --- Accordion solar blankets with crisp anisotropic cell grid and grazing Fresnel reflection ---
    const solar = new MeshPhysicalNodeMaterial({
      metalness: 0.42, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.04,
      iridescence: 0.62, iridescenceIOR: 1.42,
    });
    const tile = uv().mul(vec2(6, 10));
    const fw = tile.fwidth().max(0.002);
    const cellX = abs(tile.x.fract().sub(0.5));
    const cellY = abs(tile.y.fract().sub(0.5));
    // Filter X and Y grid lines independently so foreshortened grazing views preserve the cross-grid
    const lineX = cellX.smoothstep(float(0.452).sub(fw.x), float(0.49).add(fw.x))
      .mul(fw.x.smoothstep(0.38, 0.92).oneMinus().mul(0.84).add(0.16));
    const lineY = cellY.smoothstep(float(0.452).sub(fw.y), float(0.49).add(fw.y))
      .mul(fw.y.smoothstep(0.38, 0.92).oneMinus().mul(0.84).add(0.16));
    const busbar = abs(tile.x.fract().sub(0.5)).smoothstep(float(0.025).add(fw.x), float(0.004)).mul(0.55)
      .mul(fw.x.smoothstep(0.16, 0.42).oneMinus());
    const grid = lineX.max(lineY);
    const cellHash = tile.x.floor().mul(13).add(tile.y.floor().mul(7)).sin().mul(0.5).add(0.5);
    const silicon = mix(vec3(0.014, 0.038, 0.115), vec3(0.028, 0.078, 0.215), cellHash);
    const silver = vec3(0.76, 0.79, 0.84);
    const solarEye = cameraPosition.sub(positionWorld).normalize();
    const solarFresnel = dot(normalWorldGeometry, solarEye).abs().oneMinus().clamp();
    const solarBack = dot(normalWorldGeometry, this.sunlight).negate().smoothstep(-0.1, 0.85).mul(this.irradiance);
    solar.colorNode = mix(silicon, silver, grid.mul(0.82).add(busbar.mul(0.45)).clamp());
    solar.roughnessNode = mix(float(0.11).add(cellHash.mul(0.045)), float(0.24), grid);
    solar.metalnessNode = mix(float(0.38), float(0.88), grid.max(busbar));
    solar.normalNode = bumpMap(grid.negate().mul(0.55).add(cellHash.mul(0.14)), float(0.55));
    // Subtle grazing sapphire sheen + backlit Kapton-substrate transmission keep cells and grid legible
    const sheen = mix(vec3(0.018, 0.058, 0.175), vec3(0.28, 0.36, 0.5), grid.mul(0.82).add(busbar.mul(0.35)))
      .mul(solarFresnel.pow(2.3).mul(0.42).add(solarBack.mul(0.24)).add(0.032));
    solar.emissiveNode = sheen;

    for (let i = 0; i < 2; i++) {
      const s = i * 2 - 1;
      let panel = this.wings[i];
      panel.position.set(s * 1.84, 1.75, 0);
      beam(panel, gold, 0.038, 0, 0, -0.39, 0, 0, 0.39);
      // Non-overlapping root yoke: clears gold axle (0.038) and butts cleanly against solar wafer (0.10)
      box(panel, titanium, 0.052, 0.068, 0.78, s * 0.072);
      for (let j = 0; j < 3; j++) {
        if (j > 0) {
          panel = group(panel, s * 2.39, 0.115 * (j % 2 ? -1 : 1));
          this.hinges.push(panel);
        }
        // Butt-jointed solar cell slab (x: 0.10..2.28, z: -0.86..0.86) and structural perimeter frame
        box(panel, solar, 2.18, 0.056, 1.72, s * 1.19);
        for (const z of [-0.888, 0.888]) box(panel, titanium, 2.24, 0.072, 0.052, s * 1.19, 0, z);
        box(panel, titanium, 0.044, 0.072, 1.72, s * 2.304, 0, 0);
        if (j > 0) {
          beam(panel, gold, 0.039, 0, 0, -0.94, 0, 0, 0.94);
          box(panel, titanium, 0.052, 0.068, 1.72, s * 0.072);
        }
        if (j < 2) {
          for (const z of [-0.72, 0.72]) {
            beam(panel, titanium, 0.026, s * 2.32, 0, z, s * 2.39, j ? 0.115 : -0.115, z);
          }
        }
        batch(panel);
      }
    }

    // --- Telescoping feed boom and azimuth bearing standing clearly off the bus ---
    beam(probe, black, 0.16, 0, 1.7, 1.24, 0, 1.7, 1.44);
    beam(this.boom, titanium, 0.072, 0, 0, 0, 0, 0, 1);
    collar(this.boom, black, 0.072, 0.105, 0.08, 0, 16).rotation.x = Math.PI / 2;
    sphere(this.dish, black, 0.082, 0, -0.065, 0);
    beam(this.dish, titanium, 0.06, -0.18, -0.055, 0, 0.18, -0.055, 0);
    const reflector = metal(0xf4ece0, 0.42, 0.34);
    reflector.side = DoubleSide;
    mesh(this.dish, new TorusGeometry(0.94, 0.017, 6, 64), titanium, 0, 0.245).rotation.x = Math.PI / 2;
    profile(this.dish, reflector, [[0, 0], [0.33, 0.03], [0.68, 0.13], [0.94, 0.245]]);
    for (let i = 0; i < 3; i++) beam(this.dish, titanium, 0.021,
      0.90 * Math.sin(i * tau / 3), 0.23, 0.90 * Math.cos(i * tau / 3), 0, 0.54, 0);
    sphere(this.dish, gold, 0.092, 0, 0.575, 0);
    batch(this.dish);
  }

  update(p: number, aim: number) {
    // --- Follow the tangent, rolling about the longitudinal axis ---
    this.root.visible = p > 0.23;
    flightAxisWorld(p, this.axis);
    if (!this.root.visible) return;
    this.stack.position.y = -aim;
    // During the unpowered lunar coast, ease attitude up toward local lunar horizontal (<= 15 deg).
    const coastTrim = ((11 + 4 * ease(0.782, 0.808, p)) * Math.PI / 180)
      * ease(0.754, 0.782, p) * (1 - ease(0.810, 0.844, p));
    this.root.rotation.set(0, 0, flightPitchRad(p) + coastTrim - Math.PI / 2, 'YXZ');
    this.stack.rotation.y = flightBankRad(p);
    this.frost.value = ease(0.284, 0.331, p) * (1 - ease(0.356, 0.405, p));

    // --- Mate and release the booster ---
    const erect = ease(0.23, 0.269, p);
    const separate = Math.max(0, (p - 0.51) / 0.05);
    this.booster.visible = p < 0.603;
    this.booster.position.set(
      (1 - erect) * 41 + 61 * separate ** 2,
      11 * (1 - erect) - separate * (48 + 62 * separate),
      -21 * separate,
    );
    this.booster.rotation.z = -1.34 * (1 - erect) + separate * 0.48;
    this.interstage.visible = p > 0.262;
    this.interstage.position.y = (1 - ease(0.262, 0.28, p)) * 61;

    // --- Separate stages, discard fairings, and release the surveyor ---
    const discard = Math.max(0, (p - 0.53) / 0.05);
    const release = Math.max(0, (p - 0.832) / 0.026);
    const mating = (1 - ease(0.271, 0.298, p)) * 71;
    this.upper.visible = p > 0.271 && p < 0.880;
    this.upper.rotation.set(-0.14 * release, 0.11 * release, 0.22 * release);
    this.upper.position.set(0, -39, 0).applyQuaternion(this.upper.quaternion);
    this.upper.position.y += 39 + mating - release * (24 + 16 * release);
    this.upper.position.x += 16 * release + 24 * release ** 2;
    this.upper.position.z = -(26 * release + 28 * release ** 2);
    this.nozzle.scale.y = 0.47 + 0.53 * ease(0.512, 0.528, p);
    this.heat.value = (ease(0.525, 0.544, p) - ease(0.592, 0.628, p) + ease(0.654, 0.669, p)) * (1 - ease(0.71, 0.74, p));
    for (let i = 0; i < 2; i++) {
      const half = this.halves[i], s = i * 2 - 1;
      half.visible = p > 0.292 && p < 0.608;
      half.position.set(
        -s * discard * (52 + 23 * discard),
        51 + (1 - ease(0.292, 0.313, p)) * 59 - discard ** 2 * 32,
        s * discard * 19,
      );
      half.rotation.set(discard * s * 1.7, discard * 0.5, discard * s * 1.6);
    }

    // --- Deploy folded instruments with solar faces angled toward the star and camera ---
    this.probe.visible = p > 0.271;
    this.probe.position.y = 45 + mating;
    const deploy = ease(0.864, 0.922, p);
    // Slew solar array pitch after root hinges swing clear of the octagonal bus.
    const slew = ease(0.882, 0.934, p);
    for (let i = 0; i < 2; i++) {
      const s = i * 2 - 1;
      this.wings[i].rotation.set(slew * 1.95, 0, s * (1 - deploy) * Math.PI * 0.5, 'ZXY');
      this.hinges[i * 2].rotation.z = -s * Math.PI * (1 - ease(0.872, 0.926, p));
      this.hinges[i * 2 + 1].rotation.z = s * Math.PI * (1 - ease(0.884, 0.934, p));
    }
    this.dish.rotation.x = Math.PI / 2 - 0.53 * deploy;
    this.dish.position.z = 1.68 + 0.98 * deploy;
    this.boom.scale.z = this.dish.position.z - this.boom.position.z;
  }
}
