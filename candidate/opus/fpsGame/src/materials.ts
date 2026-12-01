import { PBRMaterial, Scene, Color3, Texture, StandardMaterial } from "@babylonjs/core";
import {
  PBRSet,
  concreteSet,
  containerSideSet,
  containerDoorSet,
  paintedMetalSet,
  gunMetalSet,
  fabricSet,
  snowSet,
  treadSet,
  hazardSet,
  grateSet,
  ContainerStyle,
  detailTexture,
} from "./textures";

export const MAX_LIGHTS = 6;

export function pbrFromSet(scene: Scene, name: string, set: PBRSet, o: { bump?: number; albedoTint?: Color3; uv?: number } = {}): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoTexture = set.albedo;
  m.bumpTexture = set.normal;
  m.bumpTexture.level = o.bump ?? 1;
  m.metallicTexture = set.orm;
  m.useAmbientOcclusionFromMetallicTextureRed = true;
  m.useRoughnessFromMetallicTextureGreen = true;
  m.useMetallnessFromMetallicTextureBlue = true;
  m.metallic = 1;
  m.roughness = 1;
  if (o.albedoTint) m.albedoColor = o.albedoTint;
  m.maxSimultaneousLights = MAX_LIGHTS;
  m.useHorizonOcclusion = true;
  m.useRadianceOcclusion = true;
  return m;
}

export function plainPBR(scene: Scene, name: string, color: Color3, rough: number, metal: number): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = color;
  m.roughness = rough;
  m.metallic = metal;
  m.maxSimultaneousLights = MAX_LIGHTS;
  return m;
}

export const CONTAINER_STYLES: ContainerStyle[] = [
  { paint: [0.15, 0.4, 0.39], id: "RLYU4092217", logo: "RELAY", seed: 101 }, // teal-green
  { paint: [0.52, 0.22, 0.09], id: "NVKU2207714", logo: "NORVIK", seed: 202 }, // rust orange
  { paint: [0.18, 0.42, 0.39], id: "RLYU4108832", logo: "RELAY", seed: 303 },
  { paint: [0.46, 0.2, 0.09], id: "TSHU7731006", logo: "TESSHO", seed: 404 },
];

export interface ContainerMats {
  side: PBRMaterial;
  door: PBRMaterial;
  frame: PBRMaterial;
}

export interface Mats {
  concreteWall: PBRMaterial;
  concreteBlock: PBRMaterial;
  containers: ContainerMats[];
  snow: PBRMaterial;
  steelYellow: PBRMaterial;
  steelGrey: PBRMaterial;
  steelDark: PBRMaterial;
  galvanised: PBRMaterial;
  hazard: PBRMaterial;
  grate: PBRMaterial;
  tread: PBRMaterial;
  robotHull: PBRMaterial;
  robotAccent: PBRMaterial;
  robotDark: PBRMaterial;
  gunMetal: PBRMaterial;
  gunPolymer: PBRMaterial;
  gunPolymerTan: PBRMaterial;
  glove: PBRMaterial;
  glovePalm: PBRMaterial;
  sleeve: PBRMaterial;
  pipeInsulated: PBRMaterial;
  pipeRust: PBRMaterial;
  rubber: PBRMaterial;
  glassDark: PBRMaterial;
  warmLamp: StandardMaterial;
  coolLamp: StandardMaterial;
  groundDetail: Texture;
}

export function createMaterials(scene: Scene): Mats {
  const concreteWall = pbrFromSet(scene, "concreteWall", concreteSet(scene, "cwall", 5, true));
  const concreteBlock = pbrFromSet(scene, "concreteBlock", concreteSet(scene, "cblock", 9, false, [0.56, 0.555, 0.54]));
  const containers: ContainerMats[] = CONTAINER_STYLES.map((s, i) => ({
    side: pbrFromSet(scene, "ctrSide" + i, containerSideSet(scene, s)),
    door: pbrFromSet(scene, "ctrDoor" + i, containerDoorSet(scene, s)),
    frame: pbrFromSet(scene, "ctrFrame" + i, paintedMetalSet(scene, "ctrFrame" + i, [s.paint[0] * 0.8, s.paint[1] * 0.8, s.paint[2] * 0.8], s.seed + 3, 1.2, 0.55)),
  }));
  const snowS = snowSet(scene, "snow", 4);
  const snow = pbrFromSet(scene, "snow", snowS, { bump: 0.6 });
  // a little subsurface-ish brightness for snow
  snow.subSurface.isTranslucencyEnabled = false;
  const steelYellow = pbrFromSet(scene, "steelYellow", paintedMetalSet(scene, "steelYellow", [0.72, 0.52, 0.08], 61, 1.1, 0.5));
  const steelGrey = pbrFromSet(scene, "steelGrey", paintedMetalSet(scene, "steelGrey", [0.38, 0.4, 0.41], 62, 1.0, 0.55));
  const steelDark = pbrFromSet(scene, "steelDark", gunMetalSet(scene, "steelDark", [0.16, 0.165, 0.17], 63, 0.6, 0.8));
  const galvanised = pbrFromSet(scene, "galv", gunMetalSet(scene, "galv", [0.55, 0.56, 0.56], 64, 0.85, 0.4));
  galvanised.roughness = 1;
  const hazard = pbrFromSet(scene, "hazard", hazardSet(scene, "hazard"));
  const grate = pbrFromSet(scene, "grate", grateSet(scene, "grate"), { bump: 1.2 });
  const tread = pbrFromSet(scene, "tread", treadSet(scene, "tread"), { bump: 1.2 });
  const robotHull = pbrFromSet(scene, "robotHull", paintedMetalSet(scene, "robotHull", [0.5, 0.52, 0.53], 71, 1.2, 0.45));
  const robotAccent = pbrFromSet(scene, "robotAccent", paintedMetalSet(scene, "robotAccent", [0.78, 0.33, 0.06], 72, 1.3, 0.45));
  const robotDark = pbrFromSet(scene, "robotDark", gunMetalSet(scene, "robotDark", [0.12, 0.12, 0.125], 73, 0.75, 1.0));
  const gunMetal = pbrFromSet(scene, "gunMetal", gunMetalSet(scene, "gunMetal", [0.17, 0.17, 0.175], 81, 0.6, 1.0), { bump: 0.6 });
  const gunPolymer = pbrFromSet(scene, "gunPolymer", gunMetalSet(scene, "gunPoly", [0.13, 0.135, 0.135], 82, 0.0, 0.35), { bump: 0.8 });
  gunPolymer.roughness = 1.15;
  const gunPolymerTan = pbrFromSet(scene, "gunPolymerTan", gunMetalSet(scene, "gunPolyTan", [0.3, 0.28, 0.22], 83, 0.0, 0.5), { bump: 0.8 });
  const glove = pbrFromSet(scene, "glove", fabricSet(scene, "glove", [0.3, 0.31, 0.27], 91), { bump: 0.9 });
  const glovePalm = pbrFromSet(scene, "glovePalm", fabricSet(scene, "glovePalm", [0.42, 0.34, 0.24], 92), { bump: 0.5 });
  glovePalm.roughness = 0.85;
  const sleeve = pbrFromSet(scene, "sleeve", fabricSet(scene, "sleeve", [0.28, 0.34, 0.4], 93), { bump: 0.8 });
  const pipeInsulated = pbrFromSet(scene, "pipeIns", gunMetalSet(scene, "pipeIns", [0.62, 0.63, 0.62], 94, 0.7, 0.6));
  const pipeRust = pbrFromSet(scene, "pipeRust", paintedMetalSet(scene, "pipeRust", [0.45, 0.22, 0.12], 95, 1.4, 0.7));
  const rubber = plainPBR(scene, "rubber", new Color3(0.05, 0.05, 0.055), 0.85, 0);
  const glassDark = plainPBR(scene, "glassDark", new Color3(0.02, 0.025, 0.03), 0.08, 0.2);

  const warmLamp = new StandardMaterial("warmLamp", scene);
  warmLamp.disableLighting = true;
  warmLamp.emissiveColor = new Color3(3.2, 1.7, 0.6);
  const coolLamp = new StandardMaterial("coolLamp", scene);
  coolLamp.disableLighting = true;
  coolLamp.emissiveColor = new Color3(1.6, 1.75, 1.9);

  const groundDetail = detailTexture(scene, "detail", 17);
  return {
    concreteWall,
    concreteBlock,
    containers,
    snow,
    steelYellow,
    steelGrey,
    steelDark,
    galvanised,
    hazard,
    grate,
    tread,
    robotHull,
    robotAccent,
    robotDark,
    gunMetal,
    gunPolymer,
    gunPolymerTan,
    glove,
    glovePalm,
    sleeve,
    pipeInsulated,
    pipeRust,
    rubber,
    glassDark,
    warmLamp,
    coolLamp,
    groundDetail,
  };
}

/** Per-instance copy of a textured PBR material that shares the source textures (cloning would
 *  duplicate the DynamicTextures without their canvas content and never become ready). */
export function sharedCopy(src: PBRMaterial, name: string): PBRMaterial {
  const m = new PBRMaterial(name, src.getScene());
  m.albedoTexture = src.albedoTexture;
  m.bumpTexture = src.bumpTexture;
  m.metallicTexture = src.metallicTexture;
  m.useAmbientOcclusionFromMetallicTextureRed = src.useAmbientOcclusionFromMetallicTextureRed;
  m.useRoughnessFromMetallicTextureGreen = src.useRoughnessFromMetallicTextureGreen;
  m.useMetallnessFromMetallicTextureBlue = src.useMetallnessFromMetallicTextureBlue;
  m.metallic = src.metallic;
  m.roughness = src.roughness;
  m.albedoColor = src.albedoColor.clone();
  m.maxSimultaneousLights = src.maxSimultaneousLights;
  m.useHorizonOcclusion = true;
  m.useRadianceOcclusion = true;
  return m;
}
