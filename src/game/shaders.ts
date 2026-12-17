import * as THREE from 'three';

/**
 * Atmospheric sunset/twilight sky dome matching the exponential horizon fog,
 * featuring Rayleigh/Mie sunset glow, blazing low sun disc, and warm twilight wisps.
 */
export function createSunsetSkyDome(sunDirection: THREE.Vector3): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
} {
  const geo = new THREE.SphereGeometry(220, 32, 20);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone().normalize() },
      uTime: { value: 0 },
      uZenithColor: { value: new THREE.Color('#1c2541') },
      uMidSkyColor: { value: new THREE.Color('#5a3d5c') },
      uHorizonColor: { value: new THREE.Color('#d97d48') },
      uSunGlowColor: { value: new THREE.Color('#ffb86b') },
      uSunCoreColor: { value: new THREE.Color('#fff1cc') },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunGlowColor;
      uniform vec3 uSunCoreColor;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p *= 2.05;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, 0.0, 1.0);

        // Smooth twilight vertical gradient
        vec3 sky = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.34, elev));
        sky = mix(sky, uZenithColor, smoothstep(0.26, 0.85, elev));

        // Atmospheric Mie scattering & low sunset halo
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float horizonBand = pow(1.0 - elev, 3.2);
        sky += uSunGlowColor * (pow(sunDot, 5.0) * 0.65 + horizonBand * pow(sunDot, 2.0) * 0.45);

        // Crisp glowing solar disc (drives UnrealBloomPass on GPU)
        float sunDisc = smoothstep(0.9965, 0.9992, sunDot);
        sky += uSunCoreColor * sunDisc * 3.8;
        sky += uSunGlowColor * pow(sunDot, 42.0) * 1.15;

        // Soft wispy sunset clouds lit from below
        if (dir.y > 0.03) {
          vec2 cloudUv = dir.xz / (dir.y + 0.18) * 1.15 + vec2(uTime * 0.008, uTime * 0.004);
          float c = fbm(cloudUv * 2.2);
          float cloudMask = smoothstep(0.48, 0.78, c) * smoothstep(0.03, 0.22, dir.y) * (1.0 - smoothstep(0.55, 0.92, dir.y));
          vec3 cloudLit = mix(vec3(0.32, 0.22, 0.30), uSunGlowColor * 1.25, pow(sunDot, 2.2) * 0.75 + 0.25);
          sky = mix(sky, cloudLit, cloudMask * 0.55);
        }

        // Below horizon smoothly matches warm dusky fog
        if (dir.y < 0.0) {
          sky = mix(uHorizonColor * 0.88, vec3(0.18, 0.12, 0.09), clamp(-dir.y * 5.0, 0.0, 1.0));
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  return { mesh, material };
}

/**
 * Volumetric sunbeam / god-ray cone shader slicing diagonally through tree canopy gaps.
 * Uses view-normal Fresnel fade so shafts dissolve softly at grazing silhouettes.
 */
export function createGodRayMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color('#ffc478') },
      uOpacity: { value: 0.29 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        vec3 viewDir = normalize(vViewPos);
        float edgeFade = pow(abs(dot(normalize(vNormalView), viewDir)), 1.55);
        float verticalFade = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.72, 1.0, vUv.y));
        float shimmer = 0.8 + 0.2 * sin(vUv.x * 18.84 + uTime * 0.45) * cos(vUv.y * 6.0 - uTime * 0.25);
        float camDist = length(vViewPos);
        float nearFade = smoothstep(1.2, 4.5, camDist);

        float alpha = edgeFade * verticalFade * shimmer * nearFade * uOpacity;
        gl_FragColor = vec4(uColor * (1.1 + 0.35 * vUv.y), alpha);
      }
    `,
  });
}

/**
 * Animated Fresnel twilight reflective water shader used as a crisp software-WebGL
 * counterpart to planar Three.js Water (same geometry, luminous dusk sky & sun reflections).
 */
export function createFallbackWaterMaterial(
  sunDirection: THREE.Vector3,
  normalMap: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDirection.clone().normalize() },
      uNormalMap: { value: normalMap },
      uDeepColor: { value: new THREE.Color('#1d3845') },
      uShallowColor: { value: new THREE.Color('#2f4c52') },
      uSkyHorizon: { value: new THREE.Color('#f09d58') },
      uSkyMid: { value: new THREE.Color('#8c5f78') },
      uSkyZenith: { value: new THREE.Color('#354c78') },
      uSunColor: { value: new THREE.Color('#ffe0a3') },
      uFogColor: { value: new THREE.Color('#c87b52') },
      uFogDensity: { value: 0.0155 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform sampler2D uNormalMap;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyZenith;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      void main() {
        vec2 uv1 = vWorldPos.xz * 0.14 + vec2(uTime * 0.022, uTime * 0.015);
        vec2 uv2 = vWorldPos.xz * 0.21 + vec2(-uTime * 0.018, uTime * 0.026);
        vec3 n1 = texture2D(uNormalMap, uv1).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(uNormalMap, uv2).xyz * 2.0 - 1.0;
        vec3 N = normalize(vec3((n1.x + n2.x) * 0.12, 1.0, (n1.y + n2.y) * 0.12));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 R = reflect(-V, N);
        float ndotv = max(dot(V, N), 0.0);
        float fresnel = clamp(0.32 + pow(1.0 - ndotv, 2.6) * 0.68, 0.0, 1.0);

        // Luminous twilight sky reflection matching the sky dome
        float rElev = clamp(R.y, 0.0, 1.0);
        vec3 reflSky = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.36, rElev));
        reflSky = mix(reflSky, uSkyZenith, smoothstep(0.28, 0.82, rElev));

        // Subtle warm sunset glow reflected along sun azimuth
        vec3 sunDir = normalize(uSunDir);
        float reflSunDot = max(dot(normalize(R), sunDir), 0.0);
        reflSky += uSunColor * (pow(reflSunDot, 12.0) * 0.65 + pow(reflSunDot, 90.0) * 1.9);

        // Sparkling ripple glints across the water surface
        vec3 H = normalize(sunDir + V);
        float specSharp = pow(max(dot(N, H), 0.0), 140.0) * 2.2;
        float specBroad = pow(max(dot(N, H), 0.0), 18.0) * 0.42;

        float edgeDist = length(vUv - 0.5) * 2.0;
        vec3 waterBody = mix(uDeepColor, uShallowColor, smoothstep(0.45, 0.96, edgeDist));
        vec3 col = mix(waterBody, reflSky, fresnel) + uSunColor * (specSharp + specBroad);

        // Match exponential horizon fog
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}
