import {
  DoubleSide, Group, Mesh, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial,
  Quaternion, RingGeometry, TorusGeometry, Vector3, type Texture,
} from 'three/webgpu';
import { abs, bumpMap, cos, float, mix, output, positionLocal, sin, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { smoothstep as ease } from '../../timeline/acts.ts';
import {
  flightAxisWorld,
  flightBankRad,
  flightPitchRad,
  flightYawRad,
  sampleVehicleLocalOffset,
} from '../flightPath.ts';
import { batch, beam, box, drum, group, mesh, metal, profile, sphere } from '../geometry.ts';

export const VACUUM_EXIT = 32.9;
const tau = Math.PI * 2;
const vertical = new Vector3(0, 1, 0);

export class RocketModel {
  readonly root = new Group();
  readonly axis = new Vector3(0, 1, 0);
  private readonly worldAxis = new Vector3(0, 1, 0);
  private readonly camAxis = new Vector3(0, 1, 0);
  private readonly localOffset = new Vector3();
  readonly stack = group(this.root);
  readonly booster = group(this.stack);
  private readonly interstage = group(this.booster);
  readonly upper = group(this.stack);
  private readonly nozzle = group(this.upper, 0, 36);
  private readonly halves = [group(this.upper), group(this.upper)];
  private readonly probe = group(this.stack, 0, 45);
  private readonly wings = [group(this.probe), group(this.probe)];
  private readonly hinges: Group[] = [];
  private readonly dish = group(this.probe, 0, 1.7, 1.08);
  private readonly heat = uniform(0);
  private readonly frost = uniform(0);
  private readonly carbon = new MeshPhysicalNodeMaterial({ metalness: 0.34, anisotropy: 0.42, clearcoat: 0.19, clearcoatRoughness: 0.3 });
  private readonly composite = metal(0x202c39, 0.33, 0.36);
  private readonly inconel = metal(0x766c67, 0.78, 0.32);
  private readonly titanium = metal(0xc6cdd6, 0.72, 0.29);
  private readonly black = metal(0x10161e, 0.23, 0.53);
  private readonly gold = metal(0xe29a36, 0.81, 0.32);

  constructor(map: Texture) {
    // --- Wound pressure shells, overlapping joints and insulated dome edges ---
    const y = positionLocal.y;
    const winding = vec2(uv().x.mul(180), y.mul(14));
    const weave = sin(winding.x.add(winding.y).mul(tau)).mul(cos(winding.x.sub(winding.y).mul(tau)))
      .mul(float(1).sub(winding.y.fwidth().smoothstep(0.12, 0.55)));
    const grain = texture(map, vec2(uv().x.mul(2), y.mul(0.23))).r;
    const seam = y.add(0.19).div(2.46).fract().sub(0.5).abs().smoothstep(0.486, 0.498);
    const end = y.sub(4.4).abs().min(y.sub(30.54).abs()).min(y.sub(37.32).abs()).min(y.sub(44).abs());
    const ice = end.add(grain.mul(1.45)).mul(-0.8).exp().mul(1.19).min(0.8).mul(this.frost);
    const char = float(1).sub(y.add(grain.mul(1.7)).smoothstep(2.8, 6));
    const graphite = vec3(0.022, 0.031, 0.045).mul(weave.mul(0.21).add(grain.mul(0.53)).add(0.72));
    this.carbon.colorNode = mix(mix(graphite, vec3(0.009, 0.007, 0.006), char),
      vec3(0.57, 0.66, 0.72), ice).mul(float(1).sub(seam.mul(0.62)));
    this.carbon.roughnessNode = grain.mul(0.16).add(0.235).add(weave.mul(0.07))
      .add(ice.mul(0.43)).add(seam.mul(0.16)).add(char.mul(0.31));
    this.carbon.metalnessNode = float(0.34).mul(float(1).sub(ice));
    this.composite.colorNode = graphite;

    // --- Brushed alloy and heat oxidation ---
    const brush = texture(map, vec2(uv().x.mul(0.68), y.mul(3.6))).r;
    this.titanium.roughnessNode = brush.mul(0.23).add(0.17);
    const temper = sin(y.mul(10.4).add(grain.mul(2.4))).mul(0.5).add(0.5);
    this.inconel.colorNode = mix(vec3(0.115, 0.124, 0.176), vec3(0.36, 0.197, 0.103), temper)
      .mul(brush.mul(0.47).add(0.65));
    this.inconel.roughnessNode = brush.mul(0.26).add(0.19);

    // --- Creased aluminized Kapton. TSL bumpMap takes forward differences
    // of the height field in screen space before lighting each facet. ---
    const foil = vec2(positionLocal.x.add(positionLocal.z.mul(0.63)), y.sub(positionLocal.z.mul(0.41)));
    const pleats = texture(map, foil.mul(vec2(0.59, 0.29))).r.sub(0.48).abs();
    const crinkle = pleats.add(texture(map, foil.mul(1.38)).r.mul(0.28));
    this.gold.normalNode = bumpMap(crinkle, float(3.15));
    this.gold.colorNode = vec3(0.99, 0.54, 0.097).mul(crinkle.mul(0.51).add(0.73));
    this.gold.roughnessNode = crinkle.mul(0.36).add(0.17);

    // --- Build the independent stages ---
    this.buildBooster();
    this.buildUpper();
    this.buildSurveyor();

    // --- Preserve colour in subpixel solar glints before the bloom pass ---
    const peak = output.r.max(output.g).max(output.b);
    const highlight = vec4(output.rgb.div(peak.sub(0.7).max(0).mul(0.45).add(1)), output.a);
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
    lining.colorNode = vec3(0.019, 0.009, 0.007);

    // --- Pressure vessel, fittings and raceways ---
    drum(booster, carbon, 2, 29.95, 17.02);
    drum(booster, black, 2.08, 0.87, 1.69, 2, 8);
    for (const y of [1.44, 2.38, 4.1, 9.5, 15.55, 16, 23.2, 30.46, 31.92]) {
      drum(booster, y === 15.55 ? chrome : titanium, 2.025, y === 15.55 ? 0.34 : 0.103, y);
      if (y === 2.38 || y === 15.55 || y === 31.92) {
        for (let j = 0; j < 36; j++) {
          const x = Math.sin(j * tau / 36), z = Math.cos(j * tau / 36);
          beam(booster, titanium, 0.043, 2.018 * x, y, 2.018 * z, 2.066 * x, y, 2.066 * z);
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
      box(unit, black, 1, 7.65, 0.31, 0, 6.14, 2.04).rotation.x = -0.034;
      for (const side of [-1, 1]) {
        beam(unit, alloy, 0.12, 0.58 * side, 2.49, 2.35, side * 0.09, 10.71, 1.95);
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

    // --- Separation sleeve and pneumatic actuators ---
    drum(this.interstage, black, 2, 4, 34);
    drum(this.interstage, titanium, 2.04, 0.32, 35.83);
    for (let i = 0; i < 8; i++) {
      const x = 2 * Math.sin(i * tau / 8), z = 2 * Math.cos(i * tau / 8);
      beam(this.interstage, titanium, 0.089, x, 34.42, z, x, 36.12, z);
    }
    batch(this.interstage);
  }

  private buildUpper() {
    const { upper, titanium, black, carbon } = this;
    drum(upper, carbon, 1.97, 8.49, 40.5);
    for (const y of [36.2, 37.1, 41, 44.65]) drum(upper, titanium, 2, 0.19, y);
    for (const y of [36.52, 44.23]) sphere(upper, titanium, 1.86, 0, y, 0).scale.y = 0.55;
    for (let i = 0; i < 4; i++) {
      const a = i * tau / 4, x = Math.sin(a), z = Math.cos(a);
      box(upper, titanium, 0.56, 0.78, 0.32, x * 1.99, 43.37, z * 1.99).rotation.y = a;
      for (const y of [43.19, 43.55]) beam(upper, black, 0.128, x * 2, y, z * 2, x * 2.31, y, z * 2.31);
    }
    // --- Twin feed lines, insulated harness and thrust frame ---
    for (const side of [-1, 1]) {
      const z = 1.92 * side;
      box(upper, black, 0.42, 7.39, 0.19, -0.57, 40.5, z);
      for (const x of [-0.68, -0.49]) beam(upper, titanium, 0.049, x, 36.54, z * 1.042, x, 44.08, z * 1.042);
      for (let j = 0; j < 9; j++) box(upper, black, 0.36, 0.073, 0.125, -0.58, 36.9 + j * 0.86, z * 1.05);
    }
    for (let i = 0; i < 12; i++) {
      const x = Math.sin(i * tau / 12), z = Math.cos(i * tau / 12);
      beam(upper, titanium, 0.061, x * 1.74, 36.18, z * 1.74, x * 0.51, 35.4, z * 0.51);
      beam(upper, black, 0.106, x * 1.47, 36.25, z * 1.47, x * 1.39, 35.89, z * 1.39);
    }
    batch(upper);

    // --- Deployable radiatively cooled extension ---
    const ceramic = metal(0x392c32, 0.73, 0.42);
    ceramic.colorNode = this.inconel.colorNode;
    ceramic.roughnessNode = this.inconel.roughnessNode;
    ceramic.side = DoubleSide;
    const lip = positionLocal.y.add(3.1).abs().mul(-4).exp();
    ceramic.emissiveNode = mix(vec3(0.97, 0.024, 0.003), vec3(3.85, 0.46, 0.046), lip)
      .mul(this.heat).mul(sin(positionLocal.y.mul(104)).mul(0.09).add(1));
    profile(this.nozzle, ceramic, [[1.64, -3.1], [1.61, -2.94], [1.43, -2.21], [1.12, -1.52],
      [0.73, -0.97], [0.42, -0.68], [0.39, -0.56], [0.52, -0.23], [0.52, 0]]);
    for (const y of [-3.08, -1.51, -0.35]) mesh(this.nozzle,
      new TorusGeometry(y < -2 ? 1.64 : y < -1 ? 1.12 : 0.52, 0.048, 6, 48), titanium, 0, y).rotation.x = Math.PI / 2;
    batch(this.nozzle);

    // --- Ogive clamshells with separate centres of rotation ---
    const skin = metal(0xe4e8e8, 0.22, 0.35);
    skin.side = DoubleSide;
    for (let i = 0; i < 2; i++) {
      const half = this.halves[i];
      const outline = [[2, -6], [2.41, -4.76], [2.43, 0.47], [2.36, 2.05],
        [2.14, 3.5], [1.77, 4.74], [1.26, 5.79], [0.68, 6.61], [0.24, 6.94], [0, 7]];
      profile(half, skin, outline, Math.PI * i, Math.PI);
      for (let j = 1; j < outline.length; j++) {
        const [r, y] = outline[j - 1], [s, h] = outline[j];
        for (const side of [-1, 1]) beam(half, black, 0.026, 0, y, side * r, 0, h, side * s);
      }
      for (const y of [-4.73, 0.44]) profile(half, titanium, [[2.443, y], [2.443, y + 0.079]], Math.PI * i, Math.PI);
      batch(half);
    }
  }

  private buildSurveyor() {
    const { probe, black, titanium, gold, composite } = this;
    // --- Foil-wrapped bus and baffled optical instrument ---
    drum(probe, gold, 1.36, 2.75, 1.5, 1.36, 8);
    drum(probe, black, 0.89, 0.19, 0.056);
    drum(probe, titanium, 0.7, 0.061, -0.058);
    drum(probe, black, 0.54, 0.057, -0.104);
    for (const y of [0.21, 2.83, 3.32]) drum(probe, titanium, 1.39, 0.12, y, 1.39, 8);
    const lens = metal(0x164a69, 0.48, 0.085);
    for (const s of [-1, 1]) {
      const tube = group(probe, s * 0.65, 3.27);
      drum(tube, composite, 0.61, 4.65, 2.28);
      for (let i = 0; i < 7; i++) drum(tube, i % 3 ? black : titanium, 0.633, 0.135, 0.33 + i * 0.71);
      drum(tube, lens, 0.54, 0.08, 4.617);
      mesh(tube, new RingGeometry(0.48, 0.627, 40), titanium, 0, 4.68).rotation.x = -Math.PI / 2;
      batch(tube);
    }
    for (let i = 0; i < 8; i++) {
      const a = i * tau / 8;
      beam(probe, titanium, 0.035, Math.sin(a) * 1.36, 0.25, Math.cos(a) * 1.36,
        Math.sin(a) * 1.36, 2.95, Math.cos(a) * 1.36);
    }
    for (const side of [-1, 1]) {
      beam(probe, black, 0.146, side * 1.22, 1.75, 0, side * 1.51, 1.75, 0);
      beam(probe, titanium, 0.087, side * 1.5, 1.75, -0.39, side * 1.5, 1.75, 0.39);
    }
    batch(probe);

    // --- Accordion solar blankets and steerable high-gain antenna ---
    const solar = new MeshPhysicalNodeMaterial({ metalness: 0.38, roughness: 0.24, clearcoat: 0.88, clearcoatRoughness: 0.09 });
    const tile = uv().mul(vec2(8, 12));
    const cell = abs(tile.fract().sub(0.5));
    const grid = cell.x.max(cell.y).smoothstep(0.456, 0.496);
    const contacts = cell.x.mul(8).fract().smoothstep(0.91, 1);
    const glass = mix(vec3(0.006, 0.017, 0.054), vec3(0.013, 0.056, 0.16), tile.y.floor().mul(7).sin().mul(0.25).add(0.65));
    solar.colorNode = mix(glass, vec3(0.43, 0.42, 0.36), grid.mul(0.54).add(contacts.mul(0.12)));
    for (let i = 0; i < 2; i++) {
      const s = i * 2 - 1;
      let panel = this.wings[i];
      panel.position.set(s * 1.5, 1.75, 0);
      for (let j = 0; j < 3; j++) {
        if (j > 0) {
          panel = group(panel, s * 2.39, 0.13 * (j % 2 ? 1 : -1));
          this.hinges.push(panel);
        }
        box(panel, solar, 2.31, 0.087, 2.49, s * 1.19);
        for (const z of [-1.28, 1.28]) box(panel, titanium, 2.37, 0.07, 0.055, s * 1.19, 0, z);
        box(panel, gold, 0.12, 0.17, 2.6, 0);
        batch(panel);
      }
    }
    const reflector = metal(0xf4ece0, 0.51);
    reflector.side = DoubleSide;
    profile(this.dish, reflector, [[0, 0], [0.4, 0.05], [0.83, 0.21], [1.11, 0.39]]);
    for (let i = 0; i < 3; i++) beam(this.dish, titanium, 0.022,
      Math.sin(i * tau / 3), 0.32, Math.cos(i * tau / 3), 0, 0.88, 0);
    sphere(this.dish, gold, 0.123, 0, 0.91, 0);
    batch(this.dish);
  }

  update(p: number, aim: number, cameraQuaternion: Quaternion) {
    // --- Stack and curve the vehicle smoothly along the unified gravity flight path ---
    this.root.visible = p > 0.23;
    if (!this.root.visible) {
      this.axis.copy(vertical);
      this.root.position.set(0, 0, 0);
      return;
    }
    this.stack.position.y = -aim;
    // Apply organic lunar slingshot lift + graceful left-banking exit curve in camera space
    sampleVehicleLocalOffset(p, this.localOffset).applyQuaternion(cameraQuaternion);
    this.root.position.copy(this.localOffset);

    // During atmospheric ascent (p <= 0.48), use world-locked flight axis matching pad & clouds;
    // blend smoothly into 3D camera-relative attitude:
    //   - Front 3/4 hero angle away from Earth (yaw ~ -48° -> nose angled toward camera-right)
    //   - Dynamic 3D upward bank slingshotting around the Moon (yaw -22° -> +36°, strong roll)
    //   - Flatter 3/4 rear chase flying into the screen toward the exoplanet (yaw ~ +56°)
    //   - Graceful left bank curving off-screen at the finale (yaw -> +122°, left roll)
    flightAxisWorld(p, this.worldAxis);
    const alpha = flightPitchRad(p);
    const yaw = flightYawRad(p);
    const horiz = Math.cos(alpha);
    this.camAxis
      .set(horiz * Math.cos(yaw), Math.sin(alpha), -horiz * Math.sin(yaw))
      .normalize()
      .applyQuaternion(cameraQuaternion);

    const orbitalBlend = ease(0.475, 0.545, p);
    this.axis.copy(this.worldAxis).lerp(this.camAxis, orbitalBlend).normalize();

    this.root.quaternion.setFromUnitVectors(vertical, this.axis);
    this.stack.rotation.y = flightBankRad(p);
    this.frost.value = ease(0.284, 0.331, p) * (1 - ease(0.356, 0.405, p));

    // --- Mate and release the booster ---
    const erect = ease(0.23, 0.269, p);
    const separate = ease(0.51, 0.56, p);
    this.booster.visible = p < 0.574;
    this.booster.position.set((1 - erect) * 41 + 13 * separate, 11 * (1 - erect) - separate * 101, -21 * separate);
    this.booster.rotation.z = -1.34 * (1 - erect) + separate * 0.26;
    this.interstage.visible = p > 0.262;
    this.interstage.position.y = (1 - ease(0.262, 0.28, p)) * 61;

    // --- Separate stages, discard fairings, and release the surveyor ---
    const discard = ease(0.53, 0.58, p);
    const release = ease(0.807, 0.858, p);
    const mating = (1 - ease(0.271, 0.298, p)) * 71;
    this.upper.visible = p > 0.271 && p < 0.86;
    this.upper.position.y = mating - release * 69;
    this.upper.rotation.z = release * 0.18;
    this.nozzle.scale.y = 0.47 + 0.53 * ease(0.512, 0.528, p);
    this.heat.value = ease(0.525, 0.544, p) * (1 - ease(0.696, 0.736, p));
    for (let i = 0; i < 2; i++) {
      const half = this.halves[i], s = i * 2 - 1;
      half.visible = p > 0.292 && p < 0.581;
      half.position.set(-s * discard * 56, 51 + (1 - ease(0.292, 0.313, p)) * 59 - discard * 37, s * discard * 19);
      half.rotation.set(discard * s * 1.7, discard * 0.5, discard * s * 3.1);
    }

    // --- Deploy folded instruments (start opening cleanly as probe banks around the Moon) ---
    this.probe.visible = p > 0.271;
    this.probe.position.y = 45 + mating;
    const deploy = ease(0.84, 0.918, p);
    for (let i = 0; i < 2; i++) {
      const s = i * 2 - 1;
      this.wings[i].rotation.set(deploy * 1.17, 0, s * (1 - deploy) * Math.PI * 0.5, 'ZXY');
      this.hinges[i * 2].rotation.z = -s * Math.PI * (1 - ease(0.855, 0.922, p));
      this.hinges[i * 2 + 1].rotation.z = s * Math.PI * (1 - ease(0.872, 0.935, p));
    }
    this.dish.rotation.x = Math.PI / 2 - 0.53 * deploy;
    this.dish.position.z = 1.1 + 1.06 * deploy;
  }
}
