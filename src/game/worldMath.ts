export interface Vec2 {
  x: number;
  y: number;
}

export interface ColliderCircle {
  x: number;
  z: number;
  radius: number;
}

export interface LandmarkDef {
  id: string;
  name: string;
  subtitle: string;
  x: number;
  z: number;
  discoverRadius: number;
}

export const WORLD_RADIUS = 58;
export const TERRAIN_SIZE = 180;
export const WATER_LEVEL = -0.32;
export const PLAYER_EYE_HEIGHT = 1.68;
export const PLAYER_RADIUS = 0.55;

export const POND_CENTER = { x: 6, z: -12 };
export const POND_RADIUS_X = 14.5;
export const POND_RADIUS_Z = 10.5;

export const LANDMARKS: LandmarkDef[] = [
  {
    id: 'dock',
    name: 'Píer do Lago',
    subtitle: 'Lanterna de bronze sobre as águas calmas',
    x: 0.5,
    z: -4.2,
    discoverRadius: 3.8,
  },
  {
    id: 'arch',
    name: 'Arco das Raízes',
    subtitle: 'Ruína antiga coberta de musgo dourado',
    x: -18,
    z: -16,
    discoverRadius: 4.5,
  },
  {
    id: 'camp',
    name: 'Acampamento do Vale',
    subtitle: 'Brasas aquecidas sob os pinheiros altos',
    x: 22,
    z: 6,
    discoverRadius: 4.5,
  },
  {
    id: 'overlook',
    name: 'Pedra do Mirante',
    subtitle: 'Rocha elevada com vista para o crepúsculo',
    x: -24,
    z: 18,
    discoverRadius: 4.8,
  },
  {
    id: 'monolith',
    name: 'Altar das Árvores Antigas',
    subtitle: 'Monólito ancestral no coração da mata',
    x: 10,
    z: -34,
    discoverRadius: 4.8,
  },
];

// Deterministic PRNG (Mulberry32) so terrain, trees, rocks, and tests are 100% reproducible
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes signed normalized distance to the elliptical pond basin (0 at center, 1 at rim).
 */
export function pondNormalizedDist(x: number, z: number): number {
  const dx = (x - POND_CENTER.x) / POND_RADIUS_X;
  const dz = (z - POND_CENTER.z) / POND_RADIUS_Z;
  // Subtle organic shoreline wobble
  const angle = Math.atan2(dz, dx);
  const wobble =
    1 + 0.12 * Math.sin(angle * 3 + 0.7) + 0.06 * Math.cos(angle * 5 - 1.1);
  return Math.hypot(dx, dz) / wobble;
}

/**
 * Returns distance to the curved dirt trail network so trails remain smooth and clear of trees.
 */
export function trailFactorAt(x: number, z: number): number {
  // Trail 1: Spawn (0, 14) -> Dock (0, -2) -> Arch (-18, -16)
  // Trail 2: Spawn (0, 14) -> Camp (22, 6)
  // Trail 3: Spawn (0, 14) -> Overlook (-24, 18)
  // Trail 4: Arch (-18, -16) -> Monolith (10, -34)
  const segments: Array<[number, number, number, number]> = [
    [0, 16, 0, -2],
    [0, 4, -18, -16],
    [0, 12, 22, 6],
    [0, 14, -24, 18],
    [-18, -16, 10, -34],
    [22, 6, 18, -22],
    [18, -22, 10, -34],
  ];

  let minDist = Infinity;
  for (let i = 0; i < segments.length; i++) {
    const [ax, az, bx, bz] = segments[i];
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz;
    const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / lenSq));
    const px = ax + abx * t;
    const pz = az + abz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < minDist) minDist = d;
  }

  // 1 on trail center, 0 outside 2.6m width
  return 1 - smoothstep(0.9, 2.7, minDist);
}

/**
 * Continuous analytical forest heightfield.
 * - Gentle rolling hills across playable zone
 * - Depressed basin for the Twilight Pond (below WATER_LEVEL)
 * - Elevated overlook mound in the southwest
 * - Rising natural hillside ring past WORLD_RADIUS so the forest never ends in a void edge
 */
export function groundHeightAt(x: number, z: number): number {
  // Layered low-frequency rolling hills
  const hills =
    Math.sin(x * 0.042 + 0.5) * Math.cos(z * 0.038 - 0.3) * 2.1 +
    Math.sin((x + z) * 0.075) * 0.72 +
    Math.cos(x * 0.13 - z * 0.11) * 0.24;

  // Flatten the spawn meadow slightly around (0, 14)
  const spawnDist = Math.hypot(x - 0, z - 14);
  const spawnFlatten = 1 - smoothstep(3, 12, spawnDist);

  // Elevated scenic overlook near (-24, 18)
  const overlookDist = Math.hypot(x + 24, z - 18);
  const overlookHill = (1 - smoothstep(2, 14, overlookDist)) * 3.4;

  // Ancient monolith clearing plateau near (10, -34)
  const monolithDist = Math.hypot(x - 10, z + 34);
  const monolithPlateau = (1 - smoothstep(3, 11, monolithDist)) * 1.4;

  let h = hills * (1 - spawnFlatten * 0.65) + 0.65 + overlookHill + monolithPlateau;

  // Carve the reflective Twilight Pond basin
  const pd = pondNormalizedDist(x, z);
  if (pd < 1.38) {
    const basin = 1 - smoothstep(0.62, 1.38, pd);
    const bedDepth = WATER_LEVEL - 1.35;
    h = h * (1 - basin) + bedDepth * basin;
  }

  // Natural perimeter hills rising smoothly outside playable radius
  const radial = Math.hypot(x, z);
  if (radial > WORLD_RADIUS - 4) {
    const rimT = smoothstep(WORLD_RADIUS - 4, WORLD_RADIUS + 26, radial);
    const ridgeNoise = 1 + 0.25 * Math.sin(Math.atan2(z, x) * 7);
    h += rimT * rimT * 14.5 * ridgeNoise;
  }

  return h;
}

/**
 * Checks if a world position is over the wooden pier planks (allowing walking out over the pond).
 */
export function getPierFloorHeight(x: number, z: number): number | null {
  // Pier extends from (0.5, 0.2) northward to (0.5, -6.2), width 2.5m
  if (x >= -0.85 && x <= 1.85 && z >= -6.35 && z <= 0.45) {
    return WATER_LEVEL + 0.46;
  }
  return null;
}

/**
 * Walkable height including the wooden lake pier.
 */
export function walkableHeightAt(x: number, z: number): number {
  const pierY = getPierFloorHeight(x, z);
  const groundY = groundHeightAt(x, z);
  if (pierY !== null) {
    return Math.max(pierY, groundY);
  }
  return groundY;
}

/**
 * Computes normalized virtual joystick vector with circular clamp and deadzone.
 */
export function normalizeJoystickInput(
  dx: number,
  dy: number,
  maxRadius: number,
  deadzone = 0.12,
): Vec2 {
  if (maxRadius <= 0) return { x: 0, y: 0 };
  const dist = Math.hypot(dx, dy);
  if (dist === 0) return { x: 0, y: 0 };

  const clampedNorm = Math.min(dist / maxRadius, 1);
  if (clampedNorm <= deadzone) {
    return { x: 0, y: 0 };
  }

  const rescaled = (clampedNorm - deadzone) / (1 - deadzone);
  return {
    x: (dx / dist) * rescaled,
    y: (dy / dist) * rescaled,
  };
}

/**
 * Clamps vertical look pitch to avoid gimbal flipping while allowing canopy & ground inspection.
 */
export function clampPitch(pitch: number): number {
  const maxPitch = Math.PI * 0.41; // ~74 degrees
  return Math.max(-maxPitch, Math.min(maxPitch, pitch));
}

/**
 * Resolves player movement against tree/rock circle colliders, deep water, and forest perimeter.
 */
export function resolvePlayerPosition(
  nextX: number,
  nextZ: number,
  colliders: readonly ColliderCircle[],
  playerRadius = PLAYER_RADIUS,
): { x: number; z: number; hitWaterEdge: boolean } {
  let x = nextX;
  let z = nextZ;

  // Keep inside natural playable perimeter
  const radial = Math.hypot(x, z);
  const maxPlayable = WORLD_RADIUS - 2.5;
  if (radial > maxPlayable) {
    const scale = maxPlayable / radial;
    x *= scale;
    z *= scale;
  }

  // Push out of circle obstacles (trunks, boulders, pillars)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const dx = x - c.x;
      const dz = z - c.z;
      const minDist = playerRadius + c.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq) || 0.0001;
        const push = minDist - dist;
        x += (dx / dist) * push;
        z += (dz / dist) * push;
      }
    }
  }

  // Prevent walking into deep pond water unless standing on the wooden pier
  let hitWaterEdge = false;
  const pierY = getPierFloorHeight(x, z);
  if (pierY === null) {
    const terrainY = groundHeightAt(x, z);
    if (terrainY < WATER_LEVEL - 0.14) {
      hitWaterEdge = true;
      // Gently push outward from pond center toward shoreline
      const dx = x - POND_CENTER.x;
      const dz = z - POND_CENTER.z;
      const len = Math.hypot(dx, dz) || 1;
      const step = 0.25;
      for (let k = 0; k < 12; k++) {
        x += (dx / len) * step;
        z += (dz / len) * step;
        if (groundHeightAt(x, z) >= WATER_LEVEL - 0.12) break;
      }
    }
  }

  return { x, z, hitWaterEdge };
}

/**
 * Checks which landmarks are within discovery radius and returns any newly discovered IDs.
 */
export function findNewlyDiscoveredLandmarks(
  playerX: number,
  playerZ: number,
  alreadyDiscovered: ReadonlySet<string>,
  landmarks: readonly LandmarkDef[] = LANDMARKS,
): LandmarkDef[] {
  const newlyFound: LandmarkDef[] = [];
  for (const lm of landmarks) {
    if (alreadyDiscovered.has(lm.id)) continue;
    const dist = Math.hypot(playerX - lm.x, playerZ - lm.z);
    if (dist <= lm.discoverRadius) {
      newlyFound.push(lm);
    }
  }
  return newlyFound;
}

/**
 * Converts yaw (radians, where 0 faces -Z North) to a Portuguese cardinal label.
 */
export function getCardinalDirection(yaw: number): string {
  // Normalize angle to [0, 2*PI) where 0 = Norte (-Z), PI/2 = Oeste (-X) or Leste
  // In Three.js right-handed coords: camera facing -Z has yaw = 0.
  // Rotating left (positive yaw) turns toward -X (Oeste). Rotating right (negative yaw) turns toward +X (Leste).
  const deg = (((-yaw * 180) / Math.PI) % 360 + 360) % 360;
  const dirs = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round(deg / 45) % 8;
  return dirs[idx];
}
