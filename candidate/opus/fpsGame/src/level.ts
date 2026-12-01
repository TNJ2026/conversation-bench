// Builds "Yard 09": geometry, colliders, roofs, lights and the layout data other systems use.
import {
  Scene,
  Mesh,
  MeshBuilder,
  TransformNode,
  Vector3,
  Color3,
  PointLight,
  SpotLight,
  PBRMaterial,
  StandardMaterial,
  Texture,
  AbstractMesh,
  Vector4,
} from "@babylonjs/core";
import { World, Ceiling, MAP, setGroundSurfaceFn, Surface } from "./world";
import { uvBox, snowCap, StaticBatcher, corrugatedPanel } from "./geo";
import { Mats, pbrFromSet, MAX_LIGHTS } from "./materials";
import { groundSet, GroundLayout, canvasTexture } from "./textures";
import { RNG } from "./noise";

export interface Puddle {
  x: number;
  z: number;
  rx: number;
  rz: number;
}

export interface LevelData {
  world: World;
  casters: AbstractMesh[];
  reflectables: AbstractMesh[];
  spawn: { x: number; z: number; yaw: number };
  patrols: { x: number; z: number }[][];
  puddles: Puddle[];
  roofs: Ceiling[];
  warmLights: PointLight[];
  ground: Mesh;
}

const CTR_L = 6.06;
const CTR_W = 2.44;
const CTR_H = 2.59;

export function buildLevel(scene: Scene, M: Mats): LevelData {
  const world = new World();
  const batch = new StaticBatcher();
  const casters: AbstractMesh[] = [];
  const reflectables: AbstractMesh[] = [];
  const rng = new RNG(909);
  let snowSeed = 1;
  const temp: TransformNode[] = [];

  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: PBRMaterial | StandardMaterial, uv: Parameters<typeof uvBox>[5] = { kind: "fit" }, parent?: TransformNode, ry = 0, rx = 0, rz = 0) => {
    const m = uvBox("b", w, h, d, scene, uv);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    if (parent) m.parent = parent;
    batch.add(m, mat);
    return m;
  };
  const cyl = (dia: number, h: number, x: number, y: number, z: number, mat: PBRMaterial, parent?: TransformNode, rx = 0, rz = 0, tess = 16, ry = 0) => {
    const m = MeshBuilder.CreateCylinder("c", { diameter: dia, height: h, tessellation: tess }, scene);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    if (parent) m.parent = parent;
    batch.add(m, mat);
    return m;
  };
  const snow = (w: number, d: number, t: number, x: number, y: number, z: number, parent?: TransformNode, ry = 0) => {
    const m = snowCap("snow", w, d, t, scene, snowSeed++);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    if (parent) m.parent = parent;
    batch.add(m, M.snow);
    return m;
  };
  const node = (x: number, y: number, z: number, ry = 0) => {
    const n = new TransformNode("n", scene);
    n.position.set(x, y, z);
    n.rotation.y = ry;
    temp.push(n);
    return n;
  };

  // ------------------------------------------------------------ containers
  const blockers: GroundLayout["blockers"] = [];
  function container(cx: number, cz: number, alongZ: boolean, style: number, stack = 1, doorFlip = false) {
    const cm = M.containers[style % M.containers.length];
    const sx = alongZ ? CTR_W : CTR_L;
    const sz = alongZ ? CTR_L : CTR_W;
    blockers.push({ minX: cx - sx / 2, maxX: cx + sx / 2, minZ: cz - sz / 2, maxZ: cz + sz / 2 });
    world.addBox(cx, cz, sx, sz, 0, CTR_H * stack, "metal", "container");
    for (let s = 0; s < stack; s++) {
      const n = node(cx, s * CTR_H, cz, (alongZ ? Math.PI / 2 : 0) + (doorFlip ? Math.PI : 0));
      const st = s === 0 ? style : style + 1;
      const c = M.containers[st % M.containers.length];
      const L = CTR_L,
        W = CTR_W,
        H = CTR_H;
      // side walls (corrugated panels)
      for (const side of [1, -1]) {
        const pnl = corrugatedPanel("ctrPanel", L - 0.26, H - 0.26, 22, 0.04, scene);
        pnl.position.set(0, H / 2, side * (W / 2 - 0.05));
        pnl.rotation.y = side > 0 ? 0 : Math.PI;
        pnl.parent = n;
        batch.add(pnl, c.side);
      }
      // ends
      box(0.05, H - 0.26, W - 0.26, L / 2 - 0.04, H / 2, 0, c.door, { kind: "fit" }, n);
      box(0.05, H - 0.26, W - 0.26, -L / 2 + 0.04, H / 2, 0, c.door, { kind: "fit" }, n, Math.PI);
      // roof & floor
      box(L - 0.1, 0.05, W - 0.1, 0, H - 0.04, 0, c.frame, { kind: "fit" }, n);
      // corner posts
      for (const px of [-1, 1])
        for (const pz of [-1, 1]) {
          box(0.16, H - 0.2, 0.16, px * (L / 2 - 0.08), H / 2, pz * (W / 2 - 0.08), c.frame, { kind: "fit" }, n);
          // ISO corner castings
          for (const py of [0.07, H - 0.07]) box(0.19, 0.14, 0.18, px * (L / 2 - 0.09), py, pz * (W / 2 - 0.09), M.steelDark, { kind: "fit" }, n);
        }
      // top & bottom side rails
      for (const pz of [-1, 1]) {
        box(L - 0.36, 0.13, 0.11, 0, H - 0.07, pz * (W / 2 - 0.05), c.frame, { kind: "fit" }, n);
        box(L - 0.36, 0.17, 0.12, 0, 0.09, pz * (W / 2 - 0.055), c.frame, { kind: "fit" }, n);
      }
      for (const px of [-1, 1]) {
        box(0.12, 0.2, W - 0.36, px * (L / 2 - 0.06), H - 0.1, 0, c.frame, { kind: "fit" }, n);
        box(0.12, 0.2, W - 0.36, px * (L / 2 - 0.06), 0.1, 0, c.frame, { kind: "fit" }, n);
      }
      // door hardware: four lock bars with cam keepers & handles, hinges
      const dx = L / 2 + 0.005;
      for (const bz of [-0.92, -0.38, 0.38, 0.92]) {
        cyl(0.034, H - 0.42, dx + 0.03, H / 2, bz, M.galvanised, n);
        box(0.06, 0.08, 0.09, dx + 0.02, 0.26, bz, M.steelDark, { kind: "fit" }, n);
        box(0.06, 0.08, 0.09, dx + 0.02, H - 0.26, bz, M.steelDark, { kind: "fit" }, n);
        // handle
        box(0.035, 0.03, 0.3, dx + 0.06, 1.05, bz + (bz > 0 ? -0.12 : 0.12), M.galvanised, { kind: "fit" }, n);
        box(0.05, 0.12, 0.05, dx + 0.035, 1.05, bz, M.steelDark, { kind: "fit" }, n);
        for (const gy of [0.6, 1.6]) box(0.04, 0.05, 0.07, dx + 0.025, gy, bz, M.steelDark, { kind: "fit" }, n);
      }
      for (const hz of [-1, 1]) for (const hy of [0.45, 1.3, 2.15]) box(0.07, 0.12, 0.1, dx + 0.02, hy, hz * (W / 2 - 0.15), M.steelDark, { kind: "fit" }, n);
      // door seal gasket line
      box(0.02, H - 0.3, 0.025, dx + 0.005, H / 2, 0, M.rubber, { kind: "fit" }, n);
      // snow on the top-most container
      if (s === stack - 1) snow(L - 0.08, W - 0.08, 0.13 + rng.range(0, 0.08), 0, H + 0.005, 0, n);
      void cm;
    }
  }

  // spawn cover
  container(0, -12.3, false, 0);
  container(-7.2, -13.6, true, 1, 2);
  container(7.4, -14.0, true, 2);
  // central-left / right rows forming the side lanes
  container(-6.6, -4.0, true, 3);
  container(-6.6, 7.6, true, 0, 2, true);
  container(6.6, -5.6, true, 1, 1, true);
  container(6.6, 6.0, true, 2);
  // north yard
  container(-6.6, 14.7, false, 3);
  container(6.0, 14.9, false, 0, 1, true);

  // ------------------------------------------------------------ perimeter wall with pilasters
  const WALL_H = 3.1;
  const wallSeg = (x0: number, z0: number, x1: number, z1: number) => {
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const w = alongX ? len : 0.36;
    const d = alongX ? 0.36 : len;
    box(w, WALL_H, d, cx, WALL_H / 2, cz, M.concreteWall, { kind: "wall", tile: 4 });
    world.addBox(cx, cz, w, d, 0, WALL_H + 0.12, "concrete", "wall");
    // coping
    box(w + (alongX ? 0 : 0.1), 0.12, d + (alongX ? 0.1 : 0), cx, WALL_H + 0.06, cz, M.concreteBlock, { kind: "world", tile: 2 });
    snow(alongX ? len : 0.44, alongX ? 0.44 : len, 0.11, cx, WALL_H + 0.12, cz);
    // pilasters every ~4 m on the inner face
    const n = Math.floor(len / 4);
    for (let k = 0; k <= n; k++) {
      const t = k / Math.max(1, n);
      const px = x0 + (x1 - x0) * t;
      const pz = z0 + (z1 - z0) * t;
      const inward = alongX ? (cz > 0 ? -0.25 : 0.25) : 0;
      const inwardX = alongX ? 0 : cx > 0 ? -0.25 : 0.25;
      box(0.5, WALL_H + 0.25, 0.5, px + inwardX * 0.6, (WALL_H + 0.25) / 2, pz + inward * 0.6, M.concreteWall, { kind: "wall", tile: 2 });
      world.addBox(px + inwardX * 0.6, pz + inward * 0.6, 0.5, 0.5, 0, WALL_H + 0.25, "concrete", "pilaster");
      snow(0.5, 0.5, 0.1, px + inwardX * 0.6, WALL_H + 0.25, pz + inward * 0.6);
    }
  };
  const E = 0.18; // wall half thickness
  wallSeg(MAP.minX - E, MAP.minZ - E, MAP.maxX + E, MAP.minZ - E); // south
  wallSeg(MAP.minX - E, MAP.minZ, MAP.minX - E, MAP.maxZ); // west
  wallSeg(MAP.maxX + E, MAP.minZ, MAP.maxX + E, MAP.maxZ); // east
  wallSeg(MAP.minX - E, MAP.maxZ + E, -3.4, MAP.maxZ + E); // north-west part
  wallSeg(3.4, MAP.maxZ + E, MAP.maxX + E, MAP.maxZ + E); // north-east part

  // ------------------------------------------------------------ north gate (sliding steel gate, warm lamps)
  const warmLights: PointLight[] = [];
  {
    for (const sx of [-1, 1]) {
      const px = sx * 3.55;
      box(0.7, 3.8, 0.7, px, 1.9, MAP.maxZ + 0.1, M.concreteWall, { kind: "wall", tile: 2 });
      box(0.74, 0.9, 0.74, px, 0.45, MAP.maxZ + 0.1, M.hazard, { kind: "fit" });
      snow(0.7, 0.7, 0.12, px, 3.8, MAP.maxZ + 0.1);
      // lamp housing + lens
      box(0.34, 0.22, 0.26, px - sx * 0.05, 3.25, MAP.maxZ - 0.38, M.steelDark, { kind: "fit" });
      box(0.26, 0.04, 0.2, px - sx * 0.05, 3.13, MAP.maxZ - 0.38, M.warmLamp);
      const l = new PointLight("gateLamp" + sx, new Vector3(px - sx * 0.05, 3.0, MAP.maxZ - 0.55), scene);
      l.diffuse = new Color3(1.0, 0.62, 0.3);
      l.specular = new Color3(1.0, 0.62, 0.3);
      l.intensity = 9;
      l.range = 9;
      warmLights.push(l);
    }
    world.addBox(0, MAP.maxZ + 0.05, 7.8, 0.5, 0, 3.8, "metal", "gate");
    // gate leaf: frame, lower sheet, vertical bars, diagonal brace
    const gz = MAP.maxZ - 0.05;
    box(6.4, 0.12, 0.1, 0, 2.6, gz, M.steelYellow);
    box(6.4, 0.12, 0.1, 0, 0.12, gz, M.steelYellow);
    box(6.4, 0.1, 0.1, 0, 1.25, gz, M.steelYellow);
    for (const ex of [-3.15, 3.15, 0]) box(0.12, 2.6, 0.1, ex, 1.35, gz, M.steelYellow);
    box(6.3, 1.1, 0.03, 0, 0.7, gz + 0.02, M.steelGrey);
    for (let k = -14; k <= 14; k++) if (k !== 0) cyl(0.035, 1.3, k * 0.21, 1.95, gz, M.galvanised);
    box(0.08, 0.08, 3.4, -1.55, 1.95, gz - 0.02, M.steelYellow, { kind: "fit" }, undefined, Math.PI / 2, 0.38);
    box(0.08, 0.08, 3.4, 1.55, 1.95, gz - 0.02, M.steelYellow, { kind: "fit" }, undefined, Math.PI / 2, -0.38);
    snow(6.4, 0.12, 0.06, 0, 2.66, gz);
    // gate rail & wheels
    box(7.6, 0.05, 0.12, 0, 0.025, gz, M.steelDark);
    // signboard above the gate
    const sign = MeshBuilder.CreatePlane("gateSign", { width: 3.0, height: 0.62 }, scene);
    const sm = new PBRMaterial("signMat", scene);
    sm.albedoTexture = canvasTexture(scene, "signTex", 1024, 212, (ctx, w, h) => {
      ctx.fillStyle = "#d9d4c4";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#1c2a2e";
      ctx.fillRect(10, 10, w - 20, h - 20);
      ctx.fillStyle = "#e7c23a";
      ctx.fillRect(10, h - 46, w - 20, 36);
      ctx.fillStyle = "#e9e6dc";
      ctx.font = "700 96px Arial, sans-serif";
      ctx.textBaseline = "middle";
      ctx.fillText("RELAY / 09", 40, 80);
      ctx.font = "700 54px 'PingFang SC', 'Microsoft YaHei', sans-serif";
      ctx.fillText("风雪堆场 · 北闸", w - 450, 80);
      ctx.fillStyle = "#1c1b18";
      ctx.font = "700 26px Arial, sans-serif";
      ctx.fillText("AUTHORISED VEHICLES ONLY  ·  限速 10 KM/H", 40, h - 28);
    }, true, false);
    sm.roughness = 0.6;
    sm.metallic = 0.1;
    sm.maxSimultaneousLights = MAX_LIGHTS;
    sign.material = sm;
    sign.position.set(0, 3.45, MAP.maxZ - 0.14);
    sign.rotation.y = Math.PI;
    casters.push(sign);
    box(3.2, 0.1, 0.12, 0, 3.12, MAP.maxZ - 0.05, M.steelDark);
    snow(3.0, 0.12, 0.08, 0, 3.77, MAP.maxZ - 0.12);
  }

  // ------------------------------------------------------------ equipment shed (east lane, walk-through)
  const roofs: Ceiling[] = [];
  {
    const x0 = 8.0,
      x1 = MAP.maxX,
      z0 = -1.6,
      z1 = 4.6,
      RH = 2.95;
    // west wall with door opening z 0.0..2.3
    const wallMat = M.concreteBlock;
    box(0.22, RH, 1.6, x0 + 0.11, RH / 2, z0 + 0.8, wallMat, { kind: "wall", tile: 2 });
    box(0.22, RH, z1 - 2.3, x0 + 0.11, RH / 2, (2.3 + z1) / 2, wallMat, { kind: "wall", tile: 2 });
    box(0.22, RH - 2.25, 2.3, x0 + 0.11, 2.25 + (RH - 2.25) / 2, 1.15, wallMat, { kind: "wall", tile: 2 });
    world.addBox(x0 + 0.11, z0 + 0.8, 0.22, 1.6, 0, RH, "concrete", "shed");
    world.addBox(x0 + 0.11, (2.3 + z1) / 2, 0.22, z1 - 2.3, 0, RH, "concrete", "shed");
    world.addBox(x0 + 0.11, 1.15, 0.22, 2.3, 2.25, RH, "concrete", "shed");
    // door frame in yellow steel
    box(0.26, 0.1, 2.4, x0 + 0.11, 2.27, 1.15, M.steelYellow);
    for (const fz of [0.02, 2.28]) box(0.26, 2.25, 0.08, x0 + 0.11, 1.12, fz, M.steelYellow);
    // roof: steel deck on purlins
    box(x1 - x0 + 0.5, 0.12, z1 - z0 + 0.5, (x0 + x1) / 2 + 0.05, RH + 0.06, (z0 + z1) / 2, M.steelGrey);
    for (let k = 0; k < 5; k++) box(x1 - x0 + 0.3, 0.16, 0.1, (x0 + x1) / 2, RH - 0.08, z0 + 0.3 + k * ((z1 - z0 - 0.6) / 4), M.steelDark);
    world.addBox((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0 + 0.5, z1 - z0 + 0.5, RH, RH + 0.12, "metal", "roof");
    roofs.push({ minX: x0 - 0.2, maxX: x1 + 0.3, minZ: z0 - 0.25, maxZ: z1 + 0.25, y: RH });
    snow(x1 - x0 + 0.45, z1 - z0 + 0.45, 0.22, (x0 + x1) / 2 + 0.05, RH + 0.12, (z0 + z1) / 2);
    // posts at the open corners
    for (const pz of [z0 - 0.1, z1 + 0.1]) {
      box(0.18, RH, 0.18, x1 - 0.1, RH / 2, pz, M.steelYellow);
    }
    // equipment: generator set, electrical cabinets, cable tray
    box(1.05, 1.35, 1.8, 11.65, 0.675, 3.5, M.steelYellow);
    box(1.0, 0.12, 1.7, 11.65, 1.41, 3.5, M.steelDark);
    for (let k = 0; k < 8; k++) box(0.02, 0.6, 0.04, 11.11, 0.85, 2.85 + k * 0.09, M.steelDark);
    cyl(0.12, 0.9, 11.9, 1.85, 4.1, M.pipeRust);
    world.addBox(11.65, 3.5, 1.05, 1.8, 0, 1.45, "metal", "generator");
    for (let k = 0; k < 2; k++) {
      const cz = -1.0 + k * 0.85;
      box(0.62, 2.0, 0.8, 11.95, 1.0, cz, M.steelGrey);
      box(0.02, 1.7, 0.02, 11.63, 1.05, cz + 0.3, M.galvanised);
      box(0.02, 0.22, 0.14, 11.63, 1.3, cz - 0.25, M.steelDark);
    }
    world.addBox(11.95, -0.575, 0.62, 1.7, 0, 2.0, "metal", "cabinet");
    box(0.3, 0.08, z1 - z0, 12.05, 2.55, (z0 + z1) / 2, M.galvanised);
    // warning placard on the cabinets
    const warn = MeshBuilder.CreatePlane("warn", { width: 0.42, height: 0.3 }, scene);
    const wm = new PBRMaterial("warnMat", scene);
    wm.albedoTexture = canvasTexture(scene, "warnTex", 256, 184, (ctx, w, h) => {
      ctx.fillStyle = "#e3b51e";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#111";
      ctx.font = "700 40px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.fillText("⚡ 高压危险", 18, 70);
      ctx.font = "700 26px Arial";
      ctx.fillText("DANGER 10 kV", 30, 130);
    }, true, false);
    wm.roughness = 0.5;
    wm.maxSimultaneousLights = MAX_LIGHTS;
    warn.material = wm;
    warn.position.set(11.63, 1.5, -0.6);
    warn.rotation.y = -Math.PI / 2;
    // warm work lamp under the roof
    box(0.5, 0.08, 0.16, 10.2, RH - 0.2, 1.6, M.steelDark);
    box(0.44, 0.02, 0.1, 10.2, RH - 0.25, 1.6, M.warmLamp);
    const l = new PointLight("shedLamp", new Vector3(10.2, RH - 0.45, 1.6), scene);
    l.diffuse = new Color3(1.0, 0.66, 0.34);
    l.specular = l.diffuse;
    l.intensity = 7;
    l.range = 8;
    warmLights.push(l);
    // amber beacon on generator
    box(0.12, 0.12, 0.12, 11.4, 1.53, 4.15, M.warmLamp);
  }

  // ------------------------------------------------------------ low-roof maintenance rack (west lane, crouch only)
  {
    const x0 = MAP.minX,
      x1 = -8.4,
      z0 = -1.6,
      z1 = 3.6,
      DECK = 1.24; // underside of the edge beams
    box(x1 - x0, 0.1, z1 - z0, (x0 + x1) / 2, DECK + 0.17, (z0 + z1) / 2, M.grate, { kind: "world", tile: 1.0 });
    // yellow/black edge beams
    box(0.14, 0.14, z1 - z0, x1 - 0.07, DECK + 0.07, (z0 + z1) / 2, M.hazard, { kind: "world", tile: 1.2 });
    for (const ez of [z0 + 0.07, z1 - 0.07]) box(x1 - x0, 0.14, 0.14, (x0 + x1) / 2, DECK + 0.07, ez, M.hazard, { kind: "world", tile: 1.2 });
    for (let k = 1; k < 5; k++) box(x1 - x0, 0.1, 0.08, (x0 + x1) / 2, DECK + 0.08, z0 + k * ((z1 - z0) / 5), M.steelDark);
    // posts
    for (const pz of [z0 + 0.07, (z0 + z1) / 2, z1 - 0.07]) {
      box(0.12, DECK, 0.12, x1 - 0.07, DECK / 2, pz, M.steelYellow);
      world.addBox(x1 - 0.07, pz, 0.12, 0.12, 0, DECK, "metal", "post");
    }
    // handrail on the deck
    for (const pz of [z0 + 0.05, z1 - 0.05]) box(0.04, 0.9, 0.04, x1 - 0.05, DECK + 0.65, pz, M.steelYellow);
    box(0.04, 0.04, z1 - z0, x1 - 0.05, DECK + 1.1, (z0 + z1) / 2, M.steelYellow);
    // valves & pipes on the deck
    for (const [px, dia] of [
      [-11.7, 0.34],
      [-11.05, 0.24],
      [-10.5, 0.18],
    ] as const) {
      cyl(dia, z1 - z0 + 1.4, px, DECK + 0.22 + dia / 2, (z0 + z1) / 2, dia > 0.3 ? M.pipeInsulated : M.pipeRust, undefined, Math.PI / 2);
      snow(dia * 0.7, z1 - z0 + 1.2, 0.05, px, DECK + 0.22 + dia - 0.01, (z0 + z1) / 2);
    }
    cyl(0.5, 0.06, -11.05, DECK + 0.62, 1.0, M.steelYellow, undefined, 0, 0, 24);
    cyl(0.06, 0.3, -11.05, DECK + 0.47, 1.0, M.steelDark);
    snow(x1 - x0 - 1.8, z1 - z0 - 0.1, 0.08, -9.3, DECK + 0.22, (z0 + z1) / 2);
    world.addBox((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, DECK, DECK + 0.6, "metal", "rack");
    roofs.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, y: DECK });
    // hanging warning sign
    const hs = MeshBuilder.CreatePlane("lowSign", { width: 0.9, height: 0.22 }, scene);
    const hm = new PBRMaterial("lowSignMat", scene);
    hm.albedoTexture = canvasTexture(scene, "lowSignTex", 512, 128, (ctx, w, h) => {
      ctx.fillStyle = "#e3b51e";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#111";
      ctx.font = "700 54px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.fillText("注意低顶  1.2 M", 26, 84);
    }, true, false);
    hm.roughness = 0.55;
    hm.maxSimultaneousLights = MAX_LIGHTS;
    hs.material = hm;
    for (const [sz, ry] of [
      [z0 - 0.02, 0],
      [z1 + 0.02, Math.PI],
    ] as const) {
      const c = hs.clone("lowSign");
      c.position.set(-10.35, DECK - 0.02 + 0.11 - 0.0, sz);
      c.rotation.y = ry;
    }
    hs.dispose();
  }

  world.ceilings = roofs;

  // ------------------------------------------------------------ concrete pillars
  const pillar = (x: number, z: number, h: number) => {
    box(0.8, h, 0.8, x, h / 2, z, M.concreteWall, { kind: "wall", tile: 1.6 });
    box(0.84, 1.0, 0.84, x, 0.5, z, M.hazard, { kind: "fit" });
    box(0.92, 0.22, 0.92, x, h - 0.4, z, M.steelGrey);
    snow(0.8, 0.8, 0.1, x, h, z);
    world.addBox(x, z, 0.84, 0.84, 0, h, "concrete", "pillar");
    blockers.push({ minX: x - 0.42, maxX: x + 0.42, minZ: z - 0.42, maxZ: z + 0.42 });
  };
  pillar(-3.3, 2.0, 4.2);
  pillar(3.5, -8.0, 4.2);
  pillar(2.4, 11.2, 4.2);

  // ------------------------------------------------------------ jersey barriers (low cover)
  const barrierShape = [new Vector3(-0.32, 0, 0), new Vector3(0.32, 0, 0), new Vector3(0.24, 0.26, 0), new Vector3(0.12, 0.92, 0), new Vector3(-0.12, 0.92, 0), new Vector3(-0.24, 0.26, 0), new Vector3(-0.32, 0, 0)];
  const barrier = (x: number, z: number, alongZ: boolean, len = 2.0) => {
    const path = alongZ ? [new Vector3(x, 0, z - len / 2), new Vector3(x, 0, z + len / 2)] : [new Vector3(x - len / 2, 0, z), new Vector3(x + len / 2, 0, z)];
    const m = MeshBuilder.ExtrudeShape("barrier", { shape: barrierShape, path, cap: Mesh.CAP_ALL, sideOrientation: Mesh.DEFAULTSIDE }, scene);
    batch.add(m, M.concreteBlock);
    snow(alongZ ? 0.22 : len - 0.06, alongZ ? len - 0.06 : 0.22, 0.07, x, 0.92, z);
    // lifting loops
    world.addBox(x, z, alongZ ? 0.64 : len, alongZ ? len : 0.64, 0, 0.92, "concrete", "barrier");
    blockers.push({ minX: x - (alongZ ? 0.32 : len / 2), maxX: x + (alongZ ? 0.32 : len / 2), minZ: z - (alongZ ? len / 2 : 0.32), maxZ: z + (alongZ ? len / 2 : 0.32) });
  };
  barrier(-2.0, -5.6, false, 2.4);
  barrier(2.8, 1.4, false, 2.4);
  barrier(-1.6, 8.2, false, 2.0);
  barrier(-10.3, -9.0, false, 2.0);
  barrier(10.2, -9.6, false, 2.0);
  barrier(10.1, 9.2, true, 2.0);

  // ------------------------------------------------------------ overhead pipeline along the west wall + pipe bridge
  {
    const PY = 3.55;
    for (let z = -15; z <= 15; z += 5) {
      box(0.16, PY, 0.16, -12.05, PY / 2, z, M.steelGrey);
      box(1.3, 0.12, 0.14, -11.5, PY - 0.06, z, M.steelGrey);
      world.addBox(-12.05, z, 0.16, 0.16, 0, PY, "metal", "pipeSupport");
    }
    for (const [px, dia, mat] of [
      [-11.85, 0.36, M.pipeInsulated],
      [-11.3, 0.24, M.pipeRust],
      [-10.95, 0.14, M.galvanised],
    ] as const) {
      cyl(dia, 32, px, PY + dia / 2, 0, mat, undefined, Math.PI / 2);
      snow(dia * 0.75, 31.5, 0.06, px, PY + dia - 0.01, 0);
      // flanges
      for (let z = -14; z <= 14; z += 4) cyl(dia + 0.08, 0.06, px, PY + dia / 2, z + 0.5, M.steelDark, undefined, Math.PI / 2);
    }
    // bridge across the north yard
    const BY = 4.4;
    for (const bx of [-11.9, 0.0, 11.9]) {
      box(0.25, BY, 0.25, bx, BY / 2, 12.9, M.steelYellow);
      world.addBox(bx, 12.9, 0.25, 0.25, 0, BY, "metal", "bridgePost");
      box(0.25, 0.12, 1.2, bx, BY - 0.06, 12.9, M.steelYellow);
    }
    for (const [pz, dia, mat] of [
      [12.6, 0.4, M.pipeInsulated],
      [13.15, 0.26, M.pipeRust],
    ] as const) {
      cyl(dia, 24.8, 0, BY + dia / 2, pz, mat, undefined, 0, Math.PI / 2);
      snow(24.6, dia * 0.75, 0.07, 0, BY + dia - 0.01, pz);
    }
    // vertical riser dropping into the rack
    cyl(0.24, PY - 1.6, -11.3, 1.6 + (PY - 1.6) / 2, 3.9, M.pipeRust);
  }

  // ------------------------------------------------------------ lighting towers
  const tower = (x: number, z: number, ry: number) => {
    const n = node(x, 0, z, ry);
    box(1.1, 0.6, 1.1, 0, 0.3, 0, M.concreteBlock, { kind: "world", tile: 1 }, n);
    snow(1.1, 1.1, 0.08, 0, 0.6, 0, n);
    const H = 12;
    const s0 = 0.28;
    for (const cx of [-1, 1])
      for (const cz of [-1, 1]) cyl(0.07, H, cx * s0, 0.6 + H / 2, cz * s0, M.galvanised, n, 0, 0, 8);
    for (let k = 0; k < 11; k++) {
      const y = 1.2 + k * 1.05;
      for (const r of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
        const b = box(0.03, 1.15, 0.03, Math.sin(r) * s0, y + 0.5, Math.cos(r) * s0, M.galvanised, { kind: "fit" }, n, r + Math.PI / 2, 0, k % 2 ? 0.48 : -0.48);
        void b;
      }
    }
    // head frame + 4 floodlights
    box(1.6, 0.08, 0.5, 0, H + 0.7, 0, M.steelDark, { kind: "fit" }, n);
    box(1.6, 0.05, 0.05, 0, H + 1.25, 0.22, M.galvanised, { kind: "fit" }, n);
    for (let k = 0; k < 4; k++) {
      const fx = -0.6 + k * 0.4;
      box(0.34, 0.3, 0.12, fx, H + 0.95, 0.16, M.steelGrey, { kind: "fit" }, n, 0, -0.5);
      box(0.28, 0.24, 0.02, fx, H + 0.92, 0.23, M.coolLamp, { kind: "fit" }, n, 0, -0.5);
    }
    snow(1.6, 0.5, 0.05, 0, H + 0.74, 0, n);
    world.addBox(x, z, 1.1, 1.1, 0, H, "metal", "tower");
  };
  tower(-10.9, -16.2, 0.6);
  tower(11.0, 16.2, Math.PI + 0.6);
  tower(4.9, 11.4, Math.PI + 0.3);

  // ------------------------------------------------------------ drainage grates & puddles
  const grates = [
    { x: 1.4, z: -1.6, w: 0.6, d: 1.0 },
    { x: -3.9, z: 5.0, w: 1.0, d: 0.6 },
    { x: 9.9, z: -6.4, w: 0.6, d: 1.0 },
    { x: 0.2, z: -9.2, w: 1.0, d: 0.6 },
  ];
  for (const g of grates) {
    box(g.w, 0.03, g.d, g.x, 0.013, g.z, M.grate, { kind: "fit" });
    box(g.w + 0.08, 0.025, 0.04, g.x, 0.012, g.z - g.d / 2 - 0.02, M.steelDark);
    box(g.w + 0.08, 0.025, 0.04, g.x, 0.012, g.z + g.d / 2 + 0.02, M.steelDark);
  }
  const puddles: Puddle[] = [
    { x: 1.0, z: -3.0, rx: 2.1, rz: 1.25 },
    { x: -2.6, z: 4.3, rx: 1.6, rz: 1.05 },
    { x: 0.6, z: 9.3, rx: 1.7, rz: 1.0 },
    { x: -1.2, z: -9.0, rx: 1.4, rz: 0.85 },
    { x: 10.0, z: -5.0, rx: 0.9, rz: 1.6 },
  ];

  // ------------------------------------------------------------ snow drifts against the walls
  {
    const drift = (x: number, z: number, w: number, d: number, t: number) => snow(w, d, t, x, 0.0, z);
    drift(0, MAP.minZ + 0.45, 24.4, 0.9, 0.28);
    drift(MAP.minX + 0.45, -9.5, 0.9, 15, 0.3);
    drift(MAP.minX + 0.45, 10.5, 0.9, 13.0, 0.26);
    drift(MAP.maxX - 0.45, -10, 0.9, 14, 0.28);
    drift(MAP.maxX - 0.45, 11.0, 0.9, 12, 0.3);
    drift(-8.0, MAP.maxZ - 0.45, 9.0, 0.9, 0.3);
    drift(8.2, MAP.maxZ - 0.45, 8.0, 0.9, 0.3);
  }

  // ------------------------------------------------------------ ground
  const tracks = [
    [
      { x: 0, z: 19 },
      { x: 0.3, z: 10 },
      { x: 1.4, z: 2 },
      { x: 1.2, z: -5 },
      { x: -0.5, z: -9.6 },
      { x: -4.0, z: -10.4 },
    ],
    [
      { x: 10.2, z: -18 },
      { x: 10.3, z: -3 },
      { x: 10.2, z: 6 },
      { x: 9.4, z: 12 },
      { x: 5.0, z: 12.0 },
      { x: 2.0, z: 14 },
    ],
    [
      { x: -10.1, z: 19 },
      { x: -10.2, z: 5 },
    ],
  ];
  const layout: GroundLayout = {
    ...MAP,
    blockers,
    roofs: roofs.map((r) => ({ minX: r.minX, maxX: r.maxX, minZ: r.minZ, maxZ: r.maxZ })),
    puddles,
    grates,
    tracks,
  };
  const gset = groundSet(scene, layout);
  const ground = MeshBuilder.CreateGround("ground", { width: MAP.maxX - MAP.minX, height: MAP.maxZ - MAP.minZ, subdivisions: 1 }, scene);
  const gm = pbrFromSet(scene, "groundMat", gset, { bump: 1.0 });
  gm.detailMap.texture = M.groundDetail;
  gm.detailMap.isEnabled = true;
  gm.detailMap.diffuseBlendLevel = 0.18;
  gm.detailMap.roughnessBlendLevel = 0.25;
  gm.detailMap.bumpLevel = 0.7;
  (gm.detailMap.texture as Texture).uScale = 18;
  (gm.detailMap.texture as Texture).vScale = 25;
  ground.material = gm;
  ground.receiveShadows = true;
  ground.isPickable = false;
  reflectables.push(); // the ground is the mirror plane itself – not reflected

  // ground surface classification for impact effects
  setGroundSurfaceFn((x, z): Surface => {
    for (const r of roofs) if (x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ) return "concrete";
    for (const poly of tracks)
      for (let k = 0; k < poly.length - 1; k++) {
        const a = poly[k],
          b = poly[k + 1];
        const vx = b.x - a.x,
          vz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / (vx * vx + vz * vz)));
        if (Math.hypot(x - a.x - vx * t, z - a.z - vz * t) < 1.9) return "concrete";
      }
    return "snow";
  });

  // ------------------------------------------------------------ flush static geometry
  const merged = batch.flush(scene, "yard");
  temp.forEach((t) => t.dispose());
  for (const m of merged) {
    m.receiveShadows = true;
    const matName = m.material?.name ?? "";
    if (!matName.startsWith("warmLamp") && !matName.startsWith("coolLamp")) casters.push(m);
    reflectables.push(m);
  }

  const patrols = [
    [
      { x: -3.2, z: 10.0 },
      { x: 3.6, z: 9.4 },
      { x: 3.8, z: 4.0 },
      { x: -2.0, z: 4.0 },
    ],
    [
      { x: -10.0, z: 12.2 },
      { x: -10.2, z: 5.6 },
      { x: -4.2, z: 2.6 },
      { x: -4.4, z: 11.6 },
    ],
    [
      { x: 10.1, z: -7.4 },
      { x: 10.0, z: 1.4 },
      { x: 10.0, z: 10.6 },
      { x: 9.8, z: 1.4 },
    ],
    [
      { x: -1.2, z: 15.6 },
      { x: 9.0, z: 12.0 },
      { x: 3.6, z: -2.4 },
      { x: -3.2, z: 0.0 },
    ],
  ];

  void Vector4;
  void SpotLight;
  return {
    world,
    casters,
    reflectables,
    spawn: { x: 0.2, z: -15.6, yaw: 0 },
    patrols,
    puddles,
    roofs,
    warmLights,
    ground,
  };
}
