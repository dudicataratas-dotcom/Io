import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ForestTextureBundle } from './proceduralTextures';
import { createGodRayMaterial } from './shaders';
import {
  ColliderCircle,
  LANDMARKS,
  POND_CENTER,
  TERRAIN_SIZE,
  WATER_LEVEL,
  WORLD_RADIUS,
  createSeededRandom,
  groundHeightAt,
  pondNormalizedDist,
  smoothstep,
  trailFactorAt,
} from './worldMath';

export interface LandmarkVisual {
  id: string;
  beaconMesh: THREE.Mesh;
  beaconMaterial: THREE.MeshStandardMaterial;
  haloSprite: THREE.Sprite;
  light: THREE.PointLight | null;
  discovered: boolean;
  pulsePhase: number;
}

export interface ForestWorldObjects {
  colliders: ColliderCircle[];
  landmarks: Map<string, LandmarkVisual>;
  godRayMaterial: THREE.ShaderMaterial;
  updateDynamicElements: (elapsed: number, dt: number) => void;
  triggerDiscoveryBurst: (x: number, y: number, z: number) => void;
  markLandmarkDiscovered: (id: string) => void;
  resetLandmarks: () => void;
  dispose: () => void;
}

function buildNormalizedGeometry(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  // Compute smooth normals BEFORE converting to non-indexed so merged foliage & trunks stay smooth (never faceted low-poly)
  if (!geom.getAttribute('normal')) {
    geom.computeVertexNormals();
  }
  const nonIndexed = geom.index ? geom.toNonIndexed() : geom.clone();
  if (!nonIndexed.getAttribute('uv')) {
    const count = nonIndexed.getAttribute('position').count;
    nonIndexed.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  return nonIndexed;
}

/**
 * Creates a multi-tiered organic pine canopy geometry (5 drooping bough whorls merged)
 * with smooth vertex normals and textured needle clusters.
 */
function createPineCanopyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tiers = [
    { y: 2.9, radius: 2.45, height: 2.8, segs: 14 },
    { y: 4.6, radius: 2.05, height: 2.6, segs: 14 },
    { y: 6.2, radius: 1.62, height: 2.4, segs: 12 },
    { y: 7.7, radius: 1.18, height: 2.1, segs: 12 },
    { y: 9.0, radius: 0.72, height: 1.8, segs: 10 },
  ];

  tiers.forEach((tier, tierIdx) => {
    const cone = new THREE.ConeGeometry(tier.radius, tier.height, tier.segs, 3, false);
    const pos = cone.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const angle = Math.atan2(vz, vx);
      const radial = Math.hypot(vx, vz);
      const droop = radial > 0.2 ? Math.sin(angle * 5 + tierIdx * 1.4) * 0.22 : 0;
      const flutter = 1 + 0.13 * Math.cos(angle * 6 + tierIdx * 2.1);
      pos.setXYZ(i, vx * flutter, vy - droop * (vy < 0 ? 1.1 : 0.35), vz * flutter);
    }
    cone.translate(0, tier.y, 0);
    cone.computeVertexNormals();
    parts.push(buildNormalizedGeometry(cone));
    cone.dispose();
  });

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Creates a gnarled pine trunk with flared root buttress at the base (y = 0).
 */
function createPineTrunkGeometry(): THREE.BufferGeometry {
  const cyl = new THREE.CylinderGeometry(0.16, 0.42, 7.8, 12, 6);
  cyl.translate(0, 3.9, 0);
  const pos = cyl.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const ang = Math.atan2(vz, vx);
    const rootFactor = Math.max(0, 1 - vy / 1.6);
    const flare = 1 + rootFactor * rootFactor * (0.55 + 0.25 * Math.sin(ang * 4));
    const bendX = Math.sin(vy * 0.35) * 0.14;
    const bendZ = Math.cos(vy * 0.28) * 0.08;
    pos.setXYZ(i, vx * flare + bendX, vy, vz * flare + bendZ);
  }
  cyl.computeVertexNormals();
  return cyl;
}

/**
 * Creates a composite broadleaf oak canopy (6 overlapping smooth ruffled foliage clusters).
 */
function createOakCanopyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const lobes = [
    { x: 0, y: 5.6, z: 0, r: 2.05 },
    { x: 1.4, y: 4.9, z: 0.65, r: 1.5 },
    { x: -1.3, y: 5.0, z: 0.55, r: 1.48 },
    { x: 0.25, y: 4.8, z: -1.35, r: 1.48 },
    { x: -0.5, y: 6.4, z: -0.25, r: 1.35 },
    { x: 0.85, y: 6.0, z: -0.65, r: 1.2 },
  ];
  lobes.forEach((lobe, idx) => {
    const sphere = new THREE.SphereGeometry(lobe.r, 14, 10);
    const pos = sphere.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const n =
        1 +
        0.13 * Math.sin(vx * 2.4 + idx) * Math.cos(vz * 2.6 - idx) +
        0.07 * Math.sin(vy * 3.1 + vx * 1.9);
      pos.setXYZ(i, vx * n, vy * 0.78 * n, vz * n);
    }
    sphere.translate(lobe.x, lobe.y, lobe.z);
    sphere.computeVertexNormals();
    parts.push(buildNormalizedGeometry(sphere));
    sphere.dispose();
  });
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Creates a branched oak trunk with 3 upper boughs.
 */
function createOakTrunkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const main = new THREE.CylinderGeometry(0.28, 0.56, 4.4, 8, 4);
  main.translate(0, 2.2, 0);
  parts.push(buildNormalizedGeometry(main));
  main.dispose();

  const branches = [
    { rx: 0.48, rz: -0.42, tx: 0.65, ty: 4.3, tz: 0.3, len: 2.2 },
    { rx: -0.36, rz: 0.52, tx: -0.62, ty: 4.2, tz: -0.22, len: 2.1 },
    { rx: 0.52, rz: 0.18, tx: 0.12, ty: 4.4, tz: -0.65, len: 2.0 },
  ];
  for (const b of branches) {
    const cyl = new THREE.CylinderGeometry(0.11, 0.22, b.len, 6, 2);
    cyl.rotateX(b.rx);
    cyl.rotateZ(b.rz);
    cyl.translate(b.tx, b.ty, b.tz);
    parts.push(buildNormalizedGeometry(cyl));
    cyl.dispose();
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Organic multi-frond forest fern rosette geometry.
 */
function createFernGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const frondCount = 7;
  for (let i = 0; i < frondCount; i++) {
    const ang = (i / frondCount) * Math.PI * 2 + (i % 2) * 0.18;
    const plane = new THREE.PlaneGeometry(0.42, 1.35, 1, 4);
    const pos = plane.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k);
      const y = pos.getY(k) + 0.675; // 0 to 1.35
      const t = y / 1.35;
      const taper = Math.sin(t * Math.PI) * (1 - t * 0.25);
      const archZ = t * t * 0.72;
      const liftY = Math.sin(t * Math.PI * 0.78) * 0.68;
      pos.setXYZ(k, x * taper, liftY, archZ);
    }
    plane.rotateY(ang);
    plane.computeVertexNormals();
    parts.push(buildNormalizedGeometry(plane));
    plane.dispose();
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Faceted displaced forest boulder geometry pivoted near bottom-center.
 */
function createBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const warp =
      0.84 +
      0.16 * Math.sin(x * 3.1 + y * 2.2) +
      0.12 * Math.cos(z * 3.7 - x * 1.9);
    const flatBottom = y < -0.35 ? -0.35 + (y + 0.35) * 0.35 : y * 0.74;
    pos.setXYZ(i, x * warp, flatBottom * warp + 0.32, z * warp);
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildForestWorld(
  scene: THREE.Scene,
  textures: ForestTextureBundle,
  sunDirection: THREE.Vector3,
  isSoftwareGl: boolean,
): ForestWorldObjects {
  const disposables: Array<{ dispose: () => void }> = [];
  const colliders: ColliderCircle[] = [];
  const landmarks = new Map<string, LandmarkVisual>();
  const rng = createSeededRandom(20261216);

  // ---------------------------------------------------------------------------
  // 1. FOREST TERRAIN WITH ANALYTICAL HEIGHTFIELD & VERTEX-BLENDED BIOME TINTS
  // ---------------------------------------------------------------------------
  const terrainSegs = 112;
  const terrainGeo = new THREE.PlaneGeometry(
    TERRAIN_SIZE,
    TERRAIN_SIZE,
    terrainSegs,
    terrainSegs,
  );
  terrainGeo.rotateX(-Math.PI / 2);

  const posAttr = terrainGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = groundHeightAt(x, z);
    posAttr.setY(i, y);

    const trail = trailFactorAt(x, z);
    const pd = pondNormalizedDist(x, z);
    const shoreWet = 1 - smoothstep(0.88, 1.24, pd);

    // Rich forest moss/loam tint -> warm russet trail -> dark wet shoreline bed
    tmpColor.setRGB(0.86, 0.88, 0.78);
    if (trail > 0.02) {
      tmpColor.lerp(new THREE.Color('#b88963'), trail * 0.72);
    }
    if (shoreWet > 0.02 || y < WATER_LEVEL + 0.25) {
      const wetAmt = Math.max(shoreWet, 1 - smoothstep(WATER_LEVEL - 0.1, WATER_LEVEL + 0.35, y));
      tmpColor.lerp(new THREE.Color('#4a3c30'), wetAmt * 0.75);
    }
    // Slight sunlit slope warmth on higher overlooks
    if (y > 2.2) {
      tmpColor.lerp(new THREE.Color('#96966f'), smoothstep(2.2, 5.5, y) * 0.35);
    }

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: textures.ground.map,
    normalMap: textures.ground.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: textures.ground.roughnessMap,
    roughness: 0.96,
    metalness: 0.01,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);
  disposables.push(terrainGeo, terrainMat);

  // ---------------------------------------------------------------------------
  // 2. SHARED PBR MATERIALS FOR TREES, FOLIAGE, ROCKS, WOOD & BRONZE
  // ---------------------------------------------------------------------------
  const barkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.bark.map,
    normalMap: textures.bark.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: textures.bark.roughnessMap,
    roughness: 0.94,
    metalness: 0.01,
  });

  const pineFoliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.foliage.map,
    normalMap: textures.foliage.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: textures.foliage.roughnessMap,
    roughness: 0.88,
    metalness: 0.01,
  });

  const oakFoliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.foliage.map,
    normalMap: textures.foliage.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: textures.foliage.roughnessMap,
    roughness: 0.84,
    metalness: 0.02,
  });

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.rock.map,
    normalMap: textures.rock.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: textures.rock.roughnessMap,
    roughness: 0.86,
    metalness: 0.05,
  });

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: textures.wood.roughnessMap,
    roughness: 0.8,
    metalness: 0.04,
  });

  const bronzeMat = new THREE.MeshStandardMaterial({
    color: '#6b4c32',
    roughness: 0.34,
    metalness: 0.78,
  });

  const fernMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  disposables.push(
    barkMat,
    pineFoliageMat,
    oakFoliageMat,
    rockMat,
    woodMat,
    bronzeMat,
    fernMat,
  );

  // ---------------------------------------------------------------------------
  // 3. DENSE FOREST INSTANCING (PINES + OAKS + BOULDERS + FERNS + REEDS)
  // ---------------------------------------------------------------------------
  interface TreePlacement {
    x: number;
    y: number;
    z: number;
    scale: number;
    rotY: number;
    leanX: number;
    leanZ: number;
    isOak: boolean;
  }

  const pinePlacements: TreePlacement[] = [];
  const oakPlacements: TreePlacement[] = [];

  const isClearOfKeyAreas = (x: number, z: number, minPad = 0): boolean => {
    // Keep spawn vista (looking north-northeast over the pier, reflective pond & sunbeams) wide and unobstructed
    if (Math.hypot(x - 0.5, z - 12.2) < 6.8 + minPad) return false;
    if (x > -5.5 && x < 7.5 && z > -4 && z < 16) return false;

    // Keep pond water basin clear
    if (pondNormalizedDist(x, z) < 1.12 + minPad * 0.06) return false;

    // Keep dirt trails open for smooth exploration
    if (trailFactorAt(x, z) > 0.24) return false;

    // Keep landmarks clear
    for (const lm of LANDMARKS) {
      if (Math.hypot(x - lm.x, z - lm.z) < 5.2 + minPad) return false;
    }

    return true;
  };

  // Place playable forest trees (dense canopy with natural clearings)
  const targetPlayableTrees = 210;
  let attempts = 0;
  while (pinePlacements.length + oakPlacements.length < targetPlayableTrees && attempts < 2400) {
    attempts++;
    const angle = rng() * Math.PI * 2;
    const radius = Math.sqrt(rng()) * (WORLD_RADIUS + 4);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    if (!isClearOfKeyAreas(x, z, 0.3)) continue;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 0.35) continue;

    // Enforce natural minimum trunk spacing
    let tooClose = false;
    const minSpace = 3.2;
    for (const t of pinePlacements) {
      if ((t.x - x) ** 2 + (t.z - z) ** 2 < minSpace * minSpace) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      for (const t of oakPlacements) {
        if ((t.x - x) ** 2 + (t.z - z) ** 2 < minSpace * minSpace) {
          tooClose = true;
          break;
        }
      }
    }
    if (tooClose) continue;

    const isOak = rng() < 0.26;
    const placement: TreePlacement = {
      x,
      y: y - 0.18,
      z,
      scale: isOak ? 0.88 + rng() * 0.42 : 0.92 + rng() * 0.62,
      rotY: rng() * Math.PI * 2,
      leanX: (rng() - 0.5) * 0.08,
      leanZ: (rng() - 0.5) * 0.08,
      isOak,
    };

    if (isOak) oakPlacements.push(placement);
    else pinePlacements.push(placement);

    colliders.push({
      x,
      z,
      radius: (isOak ? 0.58 : 0.48) * placement.scale,
    });
  }

  // Dense outer conifer backdrop ring (natural horizon boundary, no wall box!)
  for (let i = 0; i < 110; i++) {
    const angle = (i / 110) * Math.PI * 2 + (rng() - 0.5) * 0.08;
    const radius = WORLD_RADIUS + 4 + rng() * 18;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const y = groundHeightAt(x, z);
    pinePlacements.push({
      x,
      y: y - 0.25,
      z,
      scale: 1.25 + rng() * 0.7,
      rotY: rng() * Math.PI * 2,
      leanX: (rng() - 0.5) * 0.06,
      leanZ: (rng() - 0.5) * 0.06,
      isOak: false,
    });
  }

  // Build Pine InstancedMeshes (Trunks + Multi-Tier Canopies)
  const pineTrunkGeo = createPineTrunkGeometry();
  const pineCanopyGeo = createPineCanopyGeometry();
  disposables.push(pineTrunkGeo, pineCanopyGeo);

  const pineTrunks = new THREE.InstancedMesh(pineTrunkGeo, barkMat, pinePlacements.length);
  const pineCanopies = new THREE.InstancedMesh(
    pineCanopyGeo,
    pineFoliageMat,
    pinePlacements.length,
  );
  pineTrunks.castShadow = true;
  pineTrunks.receiveShadow = true;
  pineCanopies.castShadow = true;
  pineCanopies.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const pinePalette = [
    new THREE.Color('#273d2c'),
    new THREE.Color('#2f4832'),
    new THREE.Color('#1f3526'),
    new THREE.Color('#374d33'),
  ];

  pinePlacements.forEach((p, idx) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.leanX, p.rotY, p.leanZ);
    dummy.scale.set(p.scale, p.scale * (0.95 + (idx % 5) * 0.04), p.scale);
    dummy.updateMatrix();
    pineTrunks.setMatrixAt(idx, dummy.matrix);
    pineCanopies.setMatrixAt(idx, dummy.matrix);
    pineCanopies.setColorAt(idx, pinePalette[idx % pinePalette.length]);
  });
  pineTrunks.instanceMatrix.needsUpdate = true;
  pineCanopies.instanceMatrix.needsUpdate = true;
  if (pineCanopies.instanceColor) pineCanopies.instanceColor.needsUpdate = true;
  pineTrunks.computeBoundingSphere();
  pineCanopies.computeBoundingSphere();
  scene.add(pineTrunks, pineCanopies);

  // Build Oak InstancedMeshes (Branched Trunks + Autumn-Dusk Foliage Crowns)
  const oakTrunkGeo = createOakTrunkGeometry();
  const oakCanopyGeo = createOakCanopyGeometry();
  disposables.push(oakTrunkGeo, oakCanopyGeo);

  const oakTrunks = new THREE.InstancedMesh(oakTrunkGeo, barkMat, oakPlacements.length);
  const oakCanopies = new THREE.InstancedMesh(
    oakCanopyGeo,
    oakFoliageMat,
    oakPlacements.length,
  );
  oakTrunks.castShadow = true;
  oakTrunks.receiveShadow = true;
  oakCanopies.castShadow = true;
  oakCanopies.receiveShadow = true;

  const oakPalette = [
    new THREE.Color('#4a542c'),
    new THREE.Color('#6b522a'),
    new THREE.Color('#8c4f2b'),
    new THREE.Color('#3f512f'),
  ];

  oakPlacements.forEach((p, idx) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.leanX, p.rotY, p.leanZ);
    dummy.scale.setScalar(p.scale);
    dummy.updateMatrix();
    oakTrunks.setMatrixAt(idx, dummy.matrix);
    oakCanopies.setMatrixAt(idx, dummy.matrix);
    oakCanopies.setColorAt(idx, oakPalette[idx % oakPalette.length]);
  });
  oakTrunks.instanceMatrix.needsUpdate = true;
  oakCanopies.instanceMatrix.needsUpdate = true;
  if (oakCanopies.instanceColor) oakCanopies.instanceColor.needsUpdate = true;
  oakTrunks.computeBoundingSphere();
  oakCanopies.computeBoundingSphere();
  scene.add(oakTrunks, oakCanopies);

  // ---------------------------------------------------------------------------
  // 4. MOSSY BOULDERS, UNDERGROWTH FERNS & SHORELINE REEDS
  // ---------------------------------------------------------------------------
  const boulderGeo = createBoulderGeometry();
  disposables.push(boulderGeo);

  const boulderMatrices: THREE.Matrix4[] = [];
  const boulderColors: THREE.Color[] = [];

  // Ring of natural mossy boulders framing pond shore & forest clusters
  for (let i = 0; i < 88; i++) {
    let x = 0;
    let z = 0;
    let scale = 0.6 + rng() * 1.15;

    if (i < 24) {
      // Pond shoreline boulders (skip wooden pier opening around angle ~1.9-2.4)
      const ang = (i / 24) * Math.PI * 2;
      x = POND_CENTER.x + Math.cos(ang) * 14.8 + (rng() - 0.5) * 2.0;
      z = POND_CENTER.z + Math.sin(ang) * 10.8 + (rng() - 0.5) * 2.0;
      if (Math.abs(x - 0.5) < 3.0 && z > -7 && z < 2) continue;
      scale = 0.55 + rng() * 0.95;
    } else {
      const ang = rng() * Math.PI * 2;
      const rad = 8 + rng() * (WORLD_RADIUS - 10);
      x = Math.cos(ang) * rad;
      z = Math.sin(ang) * rad;
      if (!isClearOfKeyAreas(x, z, -1.2)) continue;
    }

    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL - 0.35) continue;

    dummy.position.set(x, y - 0.14 * scale, z);
    dummy.rotation.set((rng() - 0.5) * 0.3, rng() * Math.PI * 2, (rng() - 0.5) * 0.3);
    dummy.scale.set(scale * (0.9 + rng() * 0.35), scale * (0.7 + rng() * 0.35), scale);
    dummy.updateMatrix();
    boulderMatrices.push(dummy.matrix.clone());

    const shade = 0.84 + rng() * 0.24;
    boulderColors.push(new THREE.Color(shade, shade * 0.98, shade * 0.94));

    if (scale > 0.72) {
      colliders.push({ x, z, radius: scale * 0.85 });
    }
  }

  const boulderMesh = new THREE.InstancedMesh(boulderGeo, rockMat, boulderMatrices.length);
  boulderMesh.castShadow = true;
  boulderMesh.receiveShadow = true;
  boulderMatrices.forEach((m, i) => {
    boulderMesh.setMatrixAt(i, m);
    boulderMesh.setColorAt(i, boulderColors[i]);
  });
  boulderMesh.instanceMatrix.needsUpdate = true;
  if (boulderMesh.instanceColor) boulderMesh.instanceColor.needsUpdate = true;
  boulderMesh.computeBoundingSphere();
  scene.add(boulderMesh);

  // Undergrowth Ferns clustered naturally around trees and mossy banks
  const fernGeo = createFernGeometry();
  disposables.push(fernGeo);

  const fernCount = 220;
  const fernMesh = new THREE.InstancedMesh(fernGeo, fernMat, fernCount);
  fernMesh.receiveShadow = true;
  const fernPalette = [
    new THREE.Color('#3b592c'),
    new THREE.Color('#4d6931'),
    new THREE.Color('#324d27'),
    new THREE.Color('#666d32'),
  ];

  let placedFerns = 0;
  for (let i = 0; i < 650 && placedFerns < fernCount; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = 4 + Math.sqrt(rng()) * (WORLD_RADIUS - 6);
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 0.15 || trailFactorAt(x, z) > 0.45) continue;

    const s = 0.65 + rng() * 0.75;
    dummy.position.set(x, y - 0.04, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(s, s * (0.85 + rng() * 0.3), s);
    dummy.updateMatrix();
    fernMesh.setMatrixAt(placedFerns, dummy.matrix);
    fernMesh.setColorAt(placedFerns, fernPalette[placedFerns % fernPalette.length]);
    placedFerns++;
  }
  fernMesh.count = placedFerns;
  fernMesh.instanceMatrix.needsUpdate = true;
  if (fernMesh.instanceColor) fernMesh.instanceColor.needsUpdate = true;
  fernMesh.computeBoundingSphere();
  scene.add(fernMesh);

  // Pond Edge Reeds (slender vertical reeds along shoreline)
  const reedGeo = new THREE.CylinderGeometry(0.015, 0.035, 1.35, 5);
  reedGeo.translate(0, 0.675, 0);
  const reedMat = new THREE.MeshStandardMaterial({
    color: '#5b6b36',
    roughness: 0.78,
  });
  disposables.push(reedGeo, reedMat);

  const reedMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < 120; i++) {
    const ang = rng() * Math.PI * 2;
    const rScale = 0.92 + rng() * 0.18;
    const x = POND_CENTER.x + Math.cos(ang) * 14.2 * rScale;
    const z = POND_CENTER.z + Math.sin(ang) * 10.2 * rScale;
    if (Math.abs(x - 0.5) < 2.2 && z > -6.5 && z < 1.2) continue;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL - 0.45 || y > WATER_LEVEL + 0.45) continue;
    dummy.position.set(x, y - 0.05, z);
    dummy.rotation.set((rng() - 0.5) * 0.28, rng() * Math.PI * 2, (rng() - 0.5) * 0.28);
    const s = 0.7 + rng() * 0.65;
    dummy.scale.set(1, s, 1);
    dummy.updateMatrix();
    reedMatrices.push(dummy.matrix.clone());
  }
  const reedMesh = new THREE.InstancedMesh(reedGeo, reedMat, reedMatrices.length);
  reedMatrices.forEach((m, i) => reedMesh.setMatrixAt(i, m));
  reedMesh.instanceMatrix.needsUpdate = true;
  reedMesh.computeBoundingSphere();
  scene.add(reedMesh);

  // ---------------------------------------------------------------------------
  // 5. FIVE COMPOSITE HERO LANDMARKS (3-12 PARTS EACH, GROUNDED PIVOTS)
  // ---------------------------------------------------------------------------
  const registerBeacon = (
    id: string,
    parent: THREE.Group,
    localPos: THREE.Vector3,
    withPointLight: boolean,
  ) => {
    const orbGeo = new THREE.OctahedronGeometry(0.24, 1);
    const beaconMat = new THREE.MeshStandardMaterial({
      color: '#ffcf86',
      emissive: '#ff8a2b',
      emissiveIntensity: 1.5,
      roughness: 0.2,
      metalness: 0.1,
    });
    const beaconMesh = new THREE.Mesh(orbGeo, beaconMat);
    beaconMesh.position.copy(localPos);
    parent.add(beaconMesh);
    disposables.push(orbGeo, beaconMat);

    const spriteMat = new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: '#ffb454',
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const haloSprite = new THREE.Sprite(spriteMat);
    haloSprite.position.copy(localPos);
    haloSprite.scale.set(1.5, 1.5, 1.5);
    parent.add(haloSprite);
    disposables.push(spriteMat);

    let light: THREE.PointLight | null = null;
    if (withPointLight) {
      light = new THREE.PointLight('#ff9a42', 3.4, 14, 1.7);
      light.position.copy(localPos);
      parent.add(light);
    }

    landmarks.set(id, {
      id,
      beaconMesh,
      beaconMaterial: beaconMat,
      haloSprite,
      light,
      discovered: false,
      pulsePhase: landmarks.size * 1.3,
    });
  };

  // Landmark 1: Píer do Lago (Wooden dock extending over the reflective pond + bronze lantern)
  {
    const pierGroup = new THREE.Group();
    const deckY = WATER_LEVEL + 0.44;
    pierGroup.position.set(0.5, 0, -3.0);

    // 6 weathered vertical pilings anchored into the pond bed
    const pilingGeo = new THREE.CylinderGeometry(0.11, 0.13, 2.6, 8);
    disposables.push(pilingGeo);
    const pilingCoords = [
      [-1.0, -2.8],
      [1.0, -2.8],
      [-1.0, -0.3],
      [1.0, -0.3],
      [-1.0, 2.2],
      [1.0, 2.2],
    ];
    for (const [px, pz] of pilingCoords) {
      const p = new THREE.Mesh(pilingGeo, barkMat);
      p.position.set(px, deckY - 0.85, pz);
      p.castShadow = true;
      p.receiveShadow = true;
      pierGroup.add(p);
    }

    // 2 longitudinal wooden stringer beams
    const stringerGeo = new THREE.BoxGeometry(0.16, 0.18, 6.4);
    disposables.push(stringerGeo);
    for (const sx of [-0.88, 0.88]) {
      const beam = new THREE.Mesh(stringerGeo, woodMat);
      beam.position.set(sx, deckY - 0.12, 0);
      beam.castShadow = true;
      beam.receiveShadow = true;
      pierGroup.add(beam);
    }

    // 13 weathered deck planks with slight height/rotation realism
    const plankGeo = new THREE.BoxGeometry(2.45, 0.08, 0.42);
    disposables.push(plankGeo);
    for (let i = 0; i < 13; i++) {
      const plank = new THREE.Mesh(plankGeo, woodMat);
      plank.position.set(0, deckY, -2.95 + i * 0.49);
      plank.rotation.y = ((i % 3) - 1) * 0.012;
      plank.castShadow = true;
      plank.receiveShadow = true;
      pierGroup.add(plank);
    }

    // Lantern hanger post at the end of the dock
    const postGeo = new THREE.CylinderGeometry(0.08, 0.1, 2.35, 8);
    const armGeo = new THREE.BoxGeometry(0.1, 0.1, 0.72);
    const capGeo = new THREE.ConeGeometry(0.26, 0.24, 6);
    disposables.push(postGeo, armGeo, capGeo);

    const post = new THREE.Mesh(postGeo, woodMat);
    post.position.set(-1.02, deckY + 1.15, -2.9);
    post.castShadow = true;
    pierGroup.add(post);

    const arm = new THREE.Mesh(armGeo, bronzeMat);
    arm.position.set(-0.72, deckY + 2.2, -2.9);
    arm.rotation.y = Math.PI / 2;
    pierGroup.add(arm);

    const lanternCap = new THREE.Mesh(capGeo, bronzeMat);
    lanternCap.position.set(-0.46, deckY + 1.98, -2.9);
    pierGroup.add(lanternCap);

    registerBeacon('dock', pierGroup, new THREE.Vector3(-0.46, deckY + 1.72, -2.9), true);
    scene.add(pierGroup);
  }

  // Landmark 2: Arco das Raízes (Ancient mossy stone archway framing the sunset)
  {
    const lm = LANDMARKS[1];
    const archGroup = new THREE.Group();
    const baseY = groundHeightAt(lm.x, lm.z);
    archGroup.position.set(lm.x, baseY - 0.15, lm.z);
    archGroup.rotation.y = 0.52;

    const basePlinthGeo = new THREE.BoxGeometry(1.5, 0.65, 1.5);
    const pillarGeo = new THREE.BoxGeometry(1.05, 4.6, 1.05);
    const lintelGeo = new THREE.BoxGeometry(5.8, 0.95, 1.3);
    const keystoneGeo = new THREE.BoxGeometry(1.2, 1.25, 1.45);
    disposables.push(basePlinthGeo, pillarGeo, lintelGeo, keystoneGeo);

    for (const side of [-1.95, 1.95]) {
      const plinth = new THREE.Mesh(basePlinthGeo, rockMat);
      plinth.position.set(side, 0.32, 0);
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      archGroup.add(plinth);

      const pillar = new THREE.Mesh(pillarGeo, rockMat);
      pillar.position.set(side, 2.75, 0);
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      archGroup.add(pillar);

      // Register world-space collider for each stone pillar
      const worldX = lm.x + Math.cos(-0.52) * side;
      const worldZ = lm.z + Math.sin(-0.52) * side;
      colliders.push({ x: worldX, z: worldZ, radius: 0.95 });
    }

    const lintel = new THREE.Mesh(lintelGeo, rockMat);
    lintel.position.set(0, 5.25, 0);
    lintel.rotation.z = 0.02;
    lintel.castShadow = true;
    lintel.receiveShadow = true;
    archGroup.add(lintel);

    const keystone = new THREE.Mesh(keystoneGeo, rockMat);
    keystone.position.set(0, 5.45, 0);
    keystone.castShadow = true;
    archGroup.add(keystone);

    registerBeacon('arch', archGroup, new THREE.Vector3(0, 2.85, 0), true);
    scene.add(archGroup);
  }

  // Landmark 3: Acampamento do Vale (Stone ring campfire, crossed logs, benches)
  let campfireLight: THREE.PointLight | null = null;
  {
    const lm = LANDMARKS[2];
    const campGroup = new THREE.Group();
    const baseY = groundHeightAt(lm.x, lm.z);
    campGroup.position.set(lm.x, baseY, lm.z);

    // Ring of 9 hearth stones
    const stoneGeo = new THREE.DodecahedronGeometry(0.28, 0);
    disposables.push(stoneGeo);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const stone = new THREE.Mesh(stoneGeo, rockMat);
      stone.position.set(Math.cos(a) * 0.95, 0.16, Math.sin(a) * 0.95);
      stone.scale.set(1.2, 0.72, 1.0);
      stone.rotation.y = a;
      stone.castShadow = true;
      stone.receiveShadow = true;
      campGroup.add(stone);
    }

    // 4 crossed firewood logs
    const logGeo = new THREE.CylinderGeometry(0.09, 0.11, 1.35, 7);
    disposables.push(logGeo);
    for (let i = 0; i < 4; i++) {
      const log = new THREE.Mesh(logGeo, barkMat);
      const a = (i / 4) * Math.PI + 0.3;
      log.position.set(Math.cos(a) * 0.18, 0.22, Math.sin(a) * 0.18);
      log.rotation.set(Math.PI / 2 - 0.32, a, 0);
      log.castShadow = true;
      campGroup.add(log);
    }

    // 2 fallen seating logs around the campfire
    const seatGeo = new THREE.CylinderGeometry(0.26, 0.29, 2.6, 8);
    disposables.push(seatGeo);
    for (const cfg of [
      { x: 0, z: 2.35, ry: 0.12 },
      { x: -2.25, z: -0.5, ry: Math.PI / 2 + 0.25 },
    ]) {
      const seat = new THREE.Mesh(seatGeo, barkMat);
      seat.position.set(cfg.x, 0.24, cfg.z);
      seat.rotation.z = Math.PI / 2;
      seat.rotation.y = cfg.ry;
      seat.castShadow = true;
      seat.receiveShadow = true;
      campGroup.add(seat);
    }

    registerBeacon('camp', campGroup, new THREE.Vector3(0, 0.62, 0), true);
    campfireLight = landmarks.get('camp')?.light ?? null;
    colliders.push({ x: lm.x, z: lm.z, radius: 1.05 });
    scene.add(campGroup);
  }

  // Landmark 4: Pedra do Mirante (Elevated lookout cairn + bronze trail brazier)
  {
    const lm = LANDMARKS[3];
    const overlookGroup = new THREE.Group();
    const baseY = groundHeightAt(lm.x, lm.z);
    overlookGroup.position.set(lm.x, baseY - 0.1, lm.z);

    // Stepped cairn stack of 5 flat granite discs
    const radii = [1.45, 1.05, 0.74, 0.5, 0.32];
    let stackY = 0.22;
    radii.forEach((r, idx) => {
      const slabGeo = new THREE.CylinderGeometry(r * 0.9, r, 0.36, 7);
      disposables.push(slabGeo);
      const slab = new THREE.Mesh(slabGeo, rockMat);
      slab.position.set((idx % 2) * 0.04, stackY, 0);
      slab.rotation.y = idx * 0.7;
      slab.castShadow = true;
      slab.receiveShadow = true;
      overlookGroup.add(slab);
      stackY += 0.34;
    });

    const bowlGeo = new THREE.CylinderGeometry(0.44, 0.24, 0.32, 8);
    disposables.push(bowlGeo);
    const bowl = new THREE.Mesh(bowlGeo, bronzeMat);
    bowl.position.set(0, stackY + 0.08, 0);
    bowl.castShadow = true;
    overlookGroup.add(bowl);

    registerBeacon('overlook', overlookGroup, new THREE.Vector3(0, stackY + 0.42, 0), false);
    colliders.push({ x: lm.x, z: lm.z, radius: 1.3 });
    scene.add(overlookGroup);
  }

  // Landmark 5: Altar das Árvores Antigas (Carved monolith surrounded by standing stones)
  {
    const lm = LANDMARKS[4];
    const altarGroup = new THREE.Group();
    const baseY = groundHeightAt(lm.x, lm.z);
    altarGroup.position.set(lm.x, baseY - 0.12, lm.z);

    // 2-tier circular stone dais
    const dais1Geo = new THREE.CylinderGeometry(3.2, 3.5, 0.35, 12);
    const dais2Geo = new THREE.CylinderGeometry(2.1, 2.35, 0.38, 10);
    const obeliskGeo = new THREE.CylinderGeometry(0.32, 0.78, 5.8, 6);
    const sideStoneGeo = new THREE.CylinderGeometry(0.24, 0.38, 1.9, 6);
    disposables.push(dais1Geo, dais2Geo, obeliskGeo, sideStoneGeo);

    const dais1 = new THREE.Mesh(dais1Geo, rockMat);
    dais1.position.y = 0.17;
    dais1.receiveShadow = true;
    altarGroup.add(dais1);

    const dais2 = new THREE.Mesh(dais2Geo, rockMat);
    dais2.position.y = 0.52;
    dais2.receiveShadow = true;
    altarGroup.add(dais2);

    const obelisk = new THREE.Mesh(obeliskGeo, rockMat);
    obelisk.position.y = 3.5;
    obelisk.castShadow = true;
    obelisk.receiveShadow = true;
    altarGroup.add(obelisk);

    // Bronze band collar around monolith
    const bandGeo = new THREE.TorusGeometry(0.62, 0.07, 8, 16);
    disposables.push(bandGeo);
    const band = new THREE.Mesh(bandGeo, bronzeMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = 3.2;
    altarGroup.add(band);

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const st = new THREE.Mesh(sideStoneGeo, rockMat);
      st.position.set(Math.cos(a) * 3.8, 0.9, Math.sin(a) * 3.8);
      st.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.08;
      st.castShadow = true;
      st.receiveShadow = true;
      altarGroup.add(st);
    }

    registerBeacon('monolith', altarGroup, new THREE.Vector3(0, 6.75, 0), true);
    colliders.push({ x: lm.x, z: lm.z, radius: 1.0 });
    scene.add(altarGroup);
  }

  // ---------------------------------------------------------------------------
  // 6. VOLUMETRIC GOD RAYS (RAIOS DE SOL ATRAVESSANDO AS ÁRVORES)
  // ---------------------------------------------------------------------------
  const godRayMaterial = createGodRayMaterial();
  const rayConeGeo = new THREE.CylinderGeometry(0.85, 3.2, 26, 14, 1, true);
  disposables.push(godRayMaterial, rayConeGeo);

  // Orient volumetric cones parallel to the sunset sun direction
  const upVec = new THREE.Vector3(0, 1, 0);
  const sunRayQuat = new THREE.Quaternion().setFromUnitVectors(
    upVec,
    sunDirection.clone().normalize(),
  );

  const rayAnchorCoords: Array<[number, number, number]> = [
    [-2.5, 4.0, 1.15],
    [4.5, -2.0, 1.35],
    [11.5, -10.5, 1.25],
    [-8.0, -7.5, 1.1],
    [-16.5, -14.0, 1.2],
    [18.5, 3.5, 1.15],
    [-13.0, 8.5, 1.0],
    [1.0, -20.0, 1.3],
    [10.0, -31.0, 1.25],
    [-21.0, 14.5, 1.1],
    [14.0, 15.0, 1.0],
    [-6.0, 18.0, 0.95],
    [25.0, -14.0, 1.15],
    [-26.0, -3.0, 1.1],
  ];

  const rayOffset = sunDirection.clone().normalize().multiplyScalar(11.5);
  rayAnchorCoords.forEach(([rx, rz, scale], idx) => {
    const ry = Math.max(WATER_LEVEL, groundHeightAt(rx, rz));
    const mesh = new THREE.Mesh(rayConeGeo, godRayMaterial);
    mesh.position.set(rx + rayOffset.x, ry + rayOffset.y - 1.5, rz + rayOffset.z);
    mesh.quaternion.copy(sunRayQuat);
    mesh.scale.set(scale, 1 + (idx % 3) * 0.14, scale);
    mesh.renderOrder = 2;
    scene.add(mesh);
  });

  // ---------------------------------------------------------------------------
  // 7. GOLDEN DUST MOTES & TWILIGHT FIREFLIES (ZERO-GC BUFFER UPDATE)
  // ---------------------------------------------------------------------------
  const particleCount = isSoftwareGl ? 140 : 260;
  const particlePositions = new Float32Array(particleCount * 3);
  const particleBases = new Float32Array(particleCount * 3);
  const particlePhases = new Float32Array(particleCount);

  for (let i = 0; i < particleCount; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * 42;
    const px = Math.cos(ang) * rad;
    const pz = Math.sin(ang) * rad - 4;
    const py = Math.max(WATER_LEVEL + 0.5, groundHeightAt(px, pz)) + 0.6 + rng() * 6.5;

    particlePositions[i * 3] = px;
    particlePositions[i * 3 + 1] = py;
    particlePositions[i * 3 + 2] = pz;

    particleBases[i * 3] = px;
    particleBases[i * 3 + 1] = py;
    particleBases[i * 3 + 2] = pz;
    particlePhases[i] = rng() * Math.PI * 2;
  }

  const particleGeo = new THREE.BufferGeometry();
  particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
  const particleMat = new THREE.PointsMaterial({
    map: textures.glowSprite,
    color: '#ffd27d',
    size: 0.42,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const dustPoints = new THREE.Points(particleGeo, particleMat);
  dustPoints.frustumCulled = false;
  scene.add(dustPoints);
  disposables.push(particleGeo, particleMat);

  // Discovery celebratory particle ring buffer (pooled, zero-GC)
  const burstCount = 28;
  const burstPos = new Float32Array(burstCount * 3);
  const burstVel = new Float32Array(burstCount * 3);
  let burstLife = 0;
  const burstGeo = new THREE.BufferGeometry();
  burstGeo.setAttribute('position', new THREE.BufferAttribute(burstPos, 3));
  const burstMat = new THREE.PointsMaterial({
    map: textures.glowSprite,
    color: '#ffe599',
    size: 0.68,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const burstPoints = new THREE.Points(burstGeo, burstMat);
  burstPoints.frustumCulled = false;
  scene.add(burstPoints);
  disposables.push(burstGeo, burstMat);

  const triggerDiscoveryBurst = (x: number, y: number, z: number) => {
    burstLife = 1.4;
    for (let i = 0; i < burstCount; i++) {
      const a = (i / burstCount) * Math.PI * 2;
      const spd = 1.2 + (i % 5) * 0.45;
      burstPos[i * 3] = x;
      burstPos[i * 3 + 1] = y;
      burstPos[i * 3 + 2] = z;
      burstVel[i * 3] = Math.cos(a) * spd;
      burstVel[i * 3 + 1] = 1.8 + (i % 4) * 0.65;
      burstVel[i * 3 + 2] = Math.sin(a) * spd;
    }
    burstGeo.attributes.position.needsUpdate = true;
  };

  const markLandmarkDiscovered = (id: string) => {
    const lm = landmarks.get(id);
    if (!lm || lm.discovered) return;
    lm.discovered = true;
    lm.beaconMaterial.color.set('#fff3cc');
    lm.beaconMaterial.emissive.set('#ffcf56');
    lm.beaconMaterial.emissiveIntensity = 2.8;
    lm.haloSprite.scale.set(2.3, 2.3, 2.3);
    if (lm.light) {
      lm.light.intensity = 5.4;
      lm.light.distance = 20;
    }
  };

  const resetLandmarks = () => {
    landmarks.forEach((lm) => {
      lm.discovered = false;
      lm.beaconMaterial.color.set('#ffcf86');
      lm.beaconMaterial.emissive.set('#ff8a2b');
      lm.beaconMaterial.emissiveIntensity = 1.5;
      lm.haloSprite.scale.set(1.5, 1.5, 1.5);
      if (lm.light) {
        lm.light.intensity = 3.4;
        lm.light.distance = 14;
      }
    });
  };

  const updateDynamicElements = (elapsed: number, dt: number) => {
    godRayMaterial.uniforms.uTime.value = elapsed;

    // Animate drifting golden dust motes & fireflies
    const posArr = particleGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < particleCount; i++) {
      const ph = particlePhases[i];
      posArr[i * 3] = particleBases[i * 3] + Math.sin(elapsed * 0.45 + ph) * 0.85;
      posArr[i * 3 + 1] = particleBases[i * 3 + 1] + Math.sin(elapsed * 0.72 + ph * 1.7) * 0.55;
      posArr[i * 3 + 2] = particleBases[i * 3 + 2] + Math.cos(elapsed * 0.38 + ph) * 0.85;
    }
    particleGeo.attributes.position.needsUpdate = true;

    // Gentle rotation & luminous breathing on landmark beacons
    landmarks.forEach((lm) => {
      lm.beaconMesh.rotation.y = elapsed * (lm.discovered ? 1.4 : 0.75) + lm.pulsePhase;
      const pulse = 1 + Math.sin(elapsed * 2.4 + lm.pulsePhase) * 0.14;
      const baseScale = lm.discovered ? 2.2 : 1.45;
      lm.haloSprite.scale.setScalar(baseScale * pulse);
    });

    // Organic campfire flicker
    if (campfireLight) {
      const baseInt = landmarks.get('camp')?.discovered ? 5.4 : 3.6;
      campfireLight.intensity =
        baseInt +
        Math.sin(elapsed * 9.5) * 0.45 +
        Math.cos(elapsed * 14.2) * 0.25;
    }

    // Update discovery burst particles
    if (burstLife > 0) {
      burstLife = Math.max(0, burstLife - dt);
      const bArr = burstGeo.attributes.position.array as Float32Array;
      for (let i = 0; i < burstCount; i++) {
        bArr[i * 3] += burstVel[i * 3] * dt;
        bArr[i * 3 + 1] += burstVel[i * 3 + 1] * dt;
        bArr[i * 3 + 2] += burstVel[i * 3 + 2] * dt;
        burstVel[i * 3 + 1] -= 1.4 * dt;
      }
      burstGeo.attributes.position.needsUpdate = true;
      burstMat.opacity = Math.min(1, burstLife / 1.0);
    } else if (burstMat.opacity > 0) {
      burstMat.opacity = 0;
    }
  };

  return {
    colliders,
    landmarks,
    godRayMaterial,
    updateDynamicElements,
    triggerDiscoveryBurst,
    markLandmarkDiscovered,
    resetLandmarks,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
