import * as THREE from 'three';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

export interface ForestTextureBundle {
  ground: PbrTextureSet;
  bark: PbrTextureSet;
  rock: PbrTextureSet;
  wood: PbrTextureSet;
  foliage: PbrTextureSet;
  waterNormals: THREE.DataTexture;
  glowSprite: THREE.CanvasTexture;
  dispose: () => void;
}

function hash2D(
  ix: number,
  iy: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const x = ((ix % periodX) + periodX) % periodX;
  const y = ((iy % periodY) + periodY) % periodY;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function tileableValueNoise(
  u: number,
  v: number,
  freqX: number,
  freqY: number,
  seed: number,
): number {
  const x = u * freqX;
  const y = v * freqY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2D(ix, iy, freqX, freqY, seed);
  const n10 = hash2D(ix + 1, iy, freqX, freqY, seed);
  const n01 = hash2D(ix, iy + 1, freqX, freqY, seed);
  const n11 = hash2D(ix + 1, iy + 1, freqX, freqY, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function fbmTileable(
  u: number,
  v: number,
  baseFreqX: number,
  baseFreqY: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = baseFreqX;
  let fy = baseFreqY;
  for (let o = 0; o < octaves; o++) {
    sum += tileableValueNoise(u, v, fx, fy, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

function heightToNormalTexture(
  heights: Float32Array,
  size: number,
  strength: number,
  maxAnisotropy: number,
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heights[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function roughnessArrayToTexture(
  values: Float32Array,
  size: number,
  maxAnisotropy: number,
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, Math.round(values[i] * 255)));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function finalizeColorCanvas(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createGroundPbr(maxAnisotropy: number): PbrTextureSet {
  const size = 384;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const base = fbmTileable(u, v, 6, 6, 4, 11);
      const mossMask = fbmTileable(u, v, 4, 4, 3, 29);
      const fine = fbmTileable(u, v, 24, 24, 3, 71);
      const grit = tileableValueNoise(u, v, 48, 48, 103);

      // Rich organic forest soil + leaf litter
      let r = 68 + base * 30 + fine * 18 + grit * 8;
      let g = 55 + base * 24 + fine * 15 + grit * 6;
      let b = 38 + base * 16 + fine * 10 + grit * 4;

      // Soft forest moss & clover patches
      const moss = Math.max(0, Math.min(1, (mossMask - 0.42) * 2.6));
      r = r * (1 - moss) + (48 + fine * 24) * moss;
      g = g * (1 - moss) + (68 + fine * 30) * moss;
      b = b * (1 - moss) + (34 + fine * 14) * moss;

      // Subtle warm pine-needle litter blended naturally (never blocky)
      const litter = Math.max(0, Math.min(1, (fine - 0.56) * 2.8)) * (1 - moss * 0.6);
      r = r * (1 - litter) + (112 + grit * 22) * litter;
      g = g * (1 - litter) + (74 + grit * 14) * litter;
      b = b * (1 - litter) + (42 + grit * 10) * litter;

      const idx = y * size + x;
      img.data[idx * 4] = Math.min(255, Math.round(r));
      img.data[idx * 4 + 1] = Math.min(255, Math.round(g));
      img.data[idx * 4 + 2] = Math.min(255, Math.round(b));
      img.data[idx * 4 + 3] = 255;

      heights[idx] = base * 0.45 + fine * 0.35 + grit * 0.2;
      roughs[idx] = 0.86 + fine * 0.12 - moss * 0.04;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Fine fallen pine needles painted across tile with wraparound
  ctx.lineWidth = 1;
  for (let i = 0; i < 420; i++) {
    const px = hash2D(i, 3, 512, 512, 901) * size;
    const py = hash2D(i, 7, 512, 512, 902) * size;
    const ang = hash2D(i, 11, 512, 512, 903) * Math.PI * 2;
    const len = 3 + hash2D(i, 13, 512, 512, 904) * 6;
    const warm = i % 3 === 0;
    ctx.strokeStyle = warm
      ? 'rgba(138, 86, 48, 0.34)'
      : 'rgba(64, 82, 42, 0.28)';
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const sx = px + ox;
        const sy = py + oy;
        if (sx < -10 || sx > size + 10 || sy < -10 || sy > size + 10) continue;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
        ctx.stroke();
      }
    }
  }

  const map = finalizeColorCanvas(canvas, 34, 34, maxAnisotropy);
  const normalMap = heightToNormalTexture(heights, size, 1.9, maxAnisotropy);
  normalMap.repeat.set(34, 34);
  const roughnessMap = roughnessArrayToTexture(roughs, size, maxAnisotropy);
  roughnessMap.repeat.set(34, 34);

  return { map, normalMap, roughnessMap };
}

function createBarkPbr(maxAnisotropy: number): PbrTextureSet {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Seamless vertical bark fissures with periodic X and Y frequencies
      const warp = fbmTileable(u, v, 4, 2, 2, 201) * 0.065;
      const ridge = fbmTileable(u + warp, v, 16, 4, 4, 211);
      const plate = Math.pow(Math.sin((u + warp) * Math.PI * 18) * 0.5 + 0.5, 0.72);
      const crevice = Math.max(0, Math.min(1, ridge * 0.75 + plate * 0.25));
      const detail = fbmTileable(u, v, 32, 16, 2, 233);
      const lichen = fbmTileable(u, v, 6, 4, 3, 257);

      let r = 34 + crevice * 68 + detail * 14;
      let g = 25 + crevice * 46 + detail * 10;
      let b = 20 + crevice * 30 + detail * 7;

      if (lichen > 0.69 && crevice > 0.52) {
        const lm = Math.min(1, (lichen - 0.69) * 3.8);
        r = r * (1 - lm) + 84 * lm;
        g = g * (1 - lm) + 96 * lm;
        b = b * (1 - lm) + 64 * lm;
      }

      const idx = y * size + x;
      img.data[idx * 4] = Math.min(255, Math.round(r));
      img.data[idx * 4 + 1] = Math.min(255, Math.round(g));
      img.data[idx * 4 + 2] = Math.min(255, Math.round(b));
      img.data[idx * 4 + 3] = 255;

      heights[idx] = crevice * 0.8 + detail * 0.2;
      roughs[idx] = 0.84 + (1 - crevice) * 0.14;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = finalizeColorCanvas(canvas, 2, 4, maxAnisotropy);
  const normalMap = heightToNormalTexture(heights, size, 3.8, maxAnisotropy);
  normalMap.repeat.set(2, 4);
  const roughnessMap = roughnessArrayToTexture(roughs, size, maxAnisotropy);
  roughnessMap.repeat.set(2, 4);

  return { map, normalMap, roughnessMap };
}

function createFoliagePbr(maxAnisotropy: number): PbrTextureSet {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cluster = fbmTileable(u, v, 10, 10, 4, 601);
      const leaf = fbmTileable(u, v, 28, 28, 2, 631);
      const shade = 0.62 + cluster * 0.32 + leaf * 0.18;

      const idx = y * size + x;
      // Neutral light-gray tinted base so per-instance colors tint cleanly without darkening
      img.data[idx * 4] = Math.min(255, Math.round(shade * 238));
      img.data[idx * 4 + 1] = Math.min(255, Math.round(shade * 246));
      img.data[idx * 4 + 2] = Math.min(255, Math.round(shade * 228));
      img.data[idx * 4 + 3] = 255;

      heights[idx] = cluster * 0.6 + leaf * 0.4;
      roughs[idx] = 0.72 + (1 - leaf) * 0.22;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = finalizeColorCanvas(canvas, 3, 3, maxAnisotropy);
  const normalMap = heightToNormalTexture(heights, size, 2.8, maxAnisotropy);
  normalMap.repeat.set(3, 3);
  const roughnessMap = roughnessArrayToTexture(roughs, size, maxAnisotropy);
  roughnessMap.repeat.set(3, 3);

  return { map, normalMap, roughnessMap };
}

function createRockPbr(maxAnisotropy: number): PbrTextureSet {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const strata = fbmTileable(u, v, 4, 8, 4, 307);
      const cracks = Math.abs(fbmTileable(u, v, 8, 8, 3, 331) - 0.5) * 2;
      const crackFactor = Math.min(1, cracks * 3.8);
      const grain = fbmTileable(u, v, 24, 24, 2, 353);
      const moss = fbmTileable(u, v, 4, 4, 3, 379);

      let r = (76 + strata * 52 + grain * 18) * (0.48 + 0.52 * crackFactor);
      let g = (78 + strata * 50 + grain * 17) * (0.48 + 0.52 * crackFactor);
      let b = (80 + strata * 46 + grain * 16) * (0.48 + 0.52 * crackFactor);

      const mossMix = Math.max(0, Math.min(0.85, (moss - 0.56) * 3.2));
      r = r * (1 - mossMix) + 60 * mossMix;
      g = g * (1 - mossMix) + 82 * mossMix;
      b = b * (1 - mossMix) + 44 * mossMix;

      const idx = y * size + x;
      img.data[idx * 4] = Math.min(255, Math.round(r));
      img.data[idx * 4 + 1] = Math.min(255, Math.round(g));
      img.data[idx * 4 + 2] = Math.min(255, Math.round(b));
      img.data[idx * 4 + 3] = 255;

      heights[idx] = strata * 0.55 * crackFactor + grain * 0.25;
      roughs[idx] = 0.72 + grain * 0.2 + mossMix * 0.08;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = finalizeColorCanvas(canvas, 2, 2, maxAnisotropy);
  const normalMap = heightToNormalTexture(heights, size, 3.4, maxAnisotropy);
  normalMap.repeat.set(2, 2);
  const roughnessMap = roughnessArrayToTexture(roughs, size, maxAnisotropy);
  roughnessMap.repeat.set(2, 2);

  return { map, normalMap, roughnessMap };
}

function createWoodPbr(maxAnisotropy: number): PbrTextureSet {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const plankEdge = (v * 6) % 1;
    const seam = plankEdge < 0.035 || plankEdge > 0.965 ? 0.28 : 1.0;
    const plankId = Math.floor(v * 6);

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grain = fbmTileable(u, v + plankId * 0.17, 4, 16, 3, 419);
      const ring = Math.sin((v * 48 + grain * 8) * Math.PI) * 0.5 + 0.5;
      const tone = 0.85 + hash2D(plankId, 1, 16, 16, 431) * 0.26;

      const r = (94 + ring * 26 + grain * 18) * tone * seam;
      const g = (68 + ring * 18 + grain * 13) * tone * seam;
      const b = (48 + ring * 12 + grain * 8) * tone * seam;

      const idx = y * size + x;
      img.data[idx * 4] = Math.min(255, Math.round(r));
      img.data[idx * 4 + 1] = Math.min(255, Math.round(g));
      img.data[idx * 4 + 2] = Math.min(255, Math.round(b));
      img.data[idx * 4 + 3] = 255;

      heights[idx] = (ring * 0.35 + grain * 0.4) * seam;
      roughs[idx] = 0.65 + (1 - ring) * 0.24;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = finalizeColorCanvas(canvas, 1, 1, maxAnisotropy);
  const normalMap = heightToNormalTexture(heights, size, 2.4, maxAnisotropy);
  const roughnessMap = roughnessArrayToTexture(roughs, size, maxAnisotropy);

  return { map, normalMap, roughnessMap };
}

function createWaterNormalMap(maxAnisotropy: number): THREE.DataTexture {
  const size = 256;
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const w1 = Math.sin((u * 4 + v * 2) * Math.PI * 2) * 0.25;
      const w2 = Math.cos((u * 3 - v * 5) * Math.PI * 2) * 0.2;
      const w3 = fbmTileable(u, v, 8, 8, 3, 521) * 0.55;
      heights[y * size + x] = w1 + w2 + w3;
    }
  }
  return heightToNormalTexture(heights, size, 1.75, maxAnisotropy);
}

function createGlowSprite(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2,
  );
  grad.addColorStop(0, 'rgba(255, 245, 210, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 198, 118, 0.72)');
  grad.addColorStop(0.65, 'rgba(255, 148, 64, 0.22)');
  grad.addColorStop(1, 'rgba(255, 120, 40, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createForestTextures(maxAnisotropy: number): ForestTextureBundle {
  const cappedAniso = Math.min(maxAnisotropy, 8);
  const ground = createGroundPbr(cappedAniso);
  const bark = createBarkPbr(cappedAniso);
  const rock = createRockPbr(cappedAniso);
  const wood = createWoodPbr(cappedAniso);
  const foliage = createFoliagePbr(cappedAniso);
  const waterNormals = createWaterNormalMap(cappedAniso);
  const glowSprite = createGlowSprite();

  return {
    ground,
    bark,
    rock,
    wood,
    foliage,
    waterNormals,
    glowSprite,
    dispose: () => {
      for (const set of [ground, bark, rock, wood, foliage]) {
        set.map.dispose();
        set.normalMap.dispose();
        set.roughnessMap.dispose();
      }
      waterNormals.dispose();
      glowSprite.dispose();
    },
  };
}
