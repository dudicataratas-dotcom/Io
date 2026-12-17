import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Water } from 'three/addons/objects/Water.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ForestAudioEngine, FootstepSurface } from './audioEngine';
import { buildForestWorld, ForestWorldObjects } from './forestProps';
import { createForestTextures, ForestTextureBundle } from './proceduralTextures';
import { createFallbackWaterMaterial, createSunsetSkyDome } from './shaders';
import {
  LANDMARKS,
  PLAYER_EYE_HEIGHT,
  POND_CENTER,
  POND_RADIUS_X,
  POND_RADIUS_Z,
  WATER_LEVEL,
  clampPitch,
  findNewlyDiscoveredLandmarks,
  getCardinalDirection,
  getPierFloorHeight,
  groundHeightAt,
  resolvePlayerPosition,
  walkableHeightAt,
} from './worldMath';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export interface HudSnapshot {
  phase: GamePhase;
  discoveredCount: number;
  totalLandmarks: number;
  discoveredIds: string[];
  nearestUndiscoveredName: string | null;
  nearestUndiscoveredDist: number | null;
  compass: string;
  distanceMeters: number;
  elapsedSeconds: number;
  toastTitle: string | null;
  toastSubtitle: string | null;
}

export interface ForestEngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onWebglError: (message: string) => void;
}

// Reusable scratch vectors (Zero GC inside render loop)
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _moveVec = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpTarget = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class ForestEngine {
  private container: HTMLElement;
  private callbacks: ForestEngineCallbacks;
  private isSoftwareGl: boolean;

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;

  private textures!: ForestTextureBundle;
  private world!: ForestWorldObjects;
  private audio = new ForestAudioEngine();

  private sunLight!: THREE.DirectionalLight;
  private sunDirection = new THREE.Vector3(-0.32, 0.21, -0.92).normalize();
  private skyMaterial!: THREE.ShaderMaterial;
  private waterMesh!: THREE.Mesh;
  private fallbackWaterMat: THREE.ShaderMaterial | null = null;
  private planarWater: Water | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  // Game & player state
  private phase: GamePhase = 'title';
  private freeRoamAfterWin = false;
  private playerX = 0;
  private playerZ = 14.5;
  private playerY = 2.0;
  private velX = 0;
  private velZ = 0;
  private velY = 0;
  private isGrounded = true;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;

  private yaw = 0.08;
  private targetYaw = 0.08;
  private pitch = -0.05;
  private targetPitch = -0.05;
  private headBobPhase = 0;
  private stepAccum = 0;

  private distanceMeters = 0;
  private elapsedSeconds = 0;
  private discoveredIds = new Set<string>();
  private toastTitle: string | null = null;
  private toastSubtitle: string | null = null;
  private toastTimer = 0;

  // Unified input state
  private keys = new Set<string>();
  private joystickX = 0;
  private joystickY = 0;
  private isTouchDragging = false;
  private lookPointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Loop & lifecycle
  private frameId = 0;
  private disposed = false;
  private lastTimeMs = 0;
  private worldTime = 0;
  private hudThrottleAccum = 0;

  // Bound event listeners
  private onResizeBound: () => void;
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onBlurBound: () => void;
  private onVisibilityBound: () => void;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;

  constructor(container: HTMLElement, callbacks: ForestEngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.onResizeBound = () => this.handleResize();
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onBlurBound = () => this.clearHeldInputs();
    this.onVisibilityBound = () => {
      if (document.hidden) this.clearHeldInputs();
    };
    this.onContextLostBound = (e) => {
      e.preventDefault();
    };
    this.onContextRestoredBound = () => {
      this.handleResize();
    };

    try {
      this.initScene();
      this.bindEvents();
      this.resetPlayerToSpawn();
      this.syncBodyDataset();
      this.emitHudSnapshot();
      this.lastTimeMs = performance.now();
      this.tick();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'WebGL indisponível neste dispositivo.';
      this.callbacks.onWebglError(msg);
    }
  }

  private initScene(): void {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2),
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    canvas.setAttribute('data-testid', 'forest-canvas');
    this.container.appendChild(canvas);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#c87b52');
    this.scene.fog = new THREE.FogExp2('#c87b52', 0.0155);

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.12, 260);

    // Mandatory studio/outdoor PBR environment reflection map on every device
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.42;
    roomEnv.dispose();
    pmrem.dispose();

    // Atmospheric twilight sky dome
    const sky = createSunsetSkyDome(this.sunDirection);
    this.skyMaterial = sky.material;
    this.scene.add(sky.mesh);

    // Warm/cool color-temperature lighting rig
    // 1) Cool twilight sky / warm dark loam hemisphere fill
    const hemiLight = new THREE.HemisphereLight('#7a8db8', '#33251a', 0.82);
    hemiLight.position.set(0, 50, 0);
    this.scene.add(hemiLight);

    // 2) Warm golden-hour directional sunset key light with real-time soft shadows
    this.sunLight = new THREE.DirectionalLight('#ffa35c', 2.85);
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(64);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 140;
    const frustum = 28;
    this.sunLight.shadow.camera.left = -frustum;
    this.sunLight.shadow.camera.right = frustum;
    this.sunLight.shadow.camera.top = frustum;
    this.sunLight.shadow.camera.bottom = -frustum;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    this.sunLight.shadow.radius = 3.2;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // 3) Subtle cool rim backlight from twilight sky opposite sun
    const rimLight = new THREE.DirectionalLight('#6478a8', 0.52);
    rimLight.position.set(22, 18, 34);
    this.scene.add(rimLight);

    // Procedural PBR textures
    this.textures = createForestTextures(this.renderer.capabilities.getMaxAnisotropy());

    // Build terrain, dense trees, rocks, ferns, 5 composite landmarks, volumetric god rays, dust motes
    this.world = buildForestWorld(
      this.scene,
      this.textures,
      this.sunDirection,
      this.isSoftwareGl,
    );

    // Reflective Twilight Pond Water
    // GPU: real-time planar mirror Water addon; Software WebGL: animated Fresnel sunset water shader
    const waterGeo = new THREE.CircleGeometry(
      Math.max(POND_RADIUS_X, POND_RADIUS_Z) * 1.18,
      40,
    );
    if (this.isSoftwareGl) {
      this.fallbackWaterMat = createFallbackWaterMaterial(
        this.sunDirection,
        this.textures.waterNormals,
      );
      this.waterMesh = new THREE.Mesh(waterGeo, this.fallbackWaterMat);
      this.waterMesh.rotation.x = -Math.PI / 2;
      this.waterMesh.position.set(POND_CENTER.x, WATER_LEVEL, POND_CENTER.z);
      this.waterMesh.scale.set(1.06, 0.84, 1);
      this.scene.add(this.waterMesh);
    } else {
      this.planarWater = new Water(waterGeo, {
        textureWidth: 512,
        textureHeight: 512,
        waterNormals: this.textures.waterNormals,
        sunDirection: this.sunDirection.clone(),
        sunColor: 0xffd28a,
        waterColor: 0x1e3c45,
        distortionScale: 1.25,
        fog: true,
      });
      this.planarWater.rotation.x = -Math.PI / 2;
      this.planarWater.position.set(POND_CENTER.x, WATER_LEVEL, POND_CENTER.z);
      this.planarWater.scale.set(1.06, 0.84, 1);
      this.waterMesh = this.planarWater;
      this.scene.add(this.planarWater);
    }

    // Post-processing: UnrealBloomPass + OutputPass (ACESFilmic tone mapping) on GPU
    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.44, // Warm golden glow strength
        0.62, // Soft atmospheric radius
        0.78, // Threshold so sun, lanterns, and glints bloom softly
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('visibilitychange', this.onVisibilityBound);

    const canvas = this.renderer.domElement;
    canvas.addEventListener('webglcontextlost', this.onContextLostBound);
    canvas.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    // Unified Pointer Events for mobile swipe-to-look & desktop drag-to-look
    canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    window.addEventListener('pointermove', this.onWindowPointerMove);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerUp);
  }

  private onCanvasPointerDown = (e: PointerEvent): void => {
    if (this.phase !== 'playing') return;
    if (this.lookPointerId !== null) return;
    // Left mouse button or any touch contact on the canvas starts camera drag look
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    this.audio.unlock();
    this.lookPointerId = e.pointerId;
    this.isTouchDragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private onWindowPointerMove = (e: PointerEvent): void => {
    if (!this.isTouchDragging || e.pointerId !== this.lookPointerId) return;
    if (this.phase !== 'playing') return;

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    const sensitivity = e.pointerType === 'touch' ? 0.0054 : 0.0042;
    this.targetYaw -= dx * sensitivity;
    this.targetPitch = clampPitch(this.targetPitch - dy * sensitivity);
    document.body.dataset.yaw = this.targetYaw.toFixed(2);
  };

  private onWindowPointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.lookPointerId) {
      this.lookPointerId = null;
      this.isTouchDragging = false;
    }
  };

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;

    if (this.phase === 'title' && (code === 'Enter' || code === 'Space')) {
      e.preventDefault();
      this.startGame();
      return;
    }

    if (code === 'Escape' || code === 'KeyP') {
      if (this.phase === 'playing') {
        e.preventDefault();
        this.setPaused(true);
      } else if (this.phase === 'paused') {
        e.preventDefault();
        this.setPaused(false);
      }
      return;
    }

    if (this.phase !== 'playing') return;

    if (code === 'Space' && !e.repeat) {
      e.preventDefault();
      this.jumpBufferTimer = 0.14;
    }

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    this.keys.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
    if (e.code === 'Space' && this.velY > 0) {
      this.velY *= 0.55;
    }
  }

  private clearHeldInputs(): void {
    this.keys.clear();
    this.joystickX = 0;
    this.joystickY = 0;
    this.isTouchDragging = false;
    this.lookPointerId = null;
  }

  public setJoystickVector(x: number, y: number): void {
    this.joystickX = x;
    this.joystickY = y;
    if (Math.hypot(x, y) > 0.05) {
      this.audio.unlock();
    }
  }

  public triggerJump(): void {
    if (this.phase !== 'playing') return;
    this.audio.unlock();
    this.jumpBufferTimer = 0.14;
  }

  public setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  public startGame(): void {
    this.audio.unlock();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.clearHeldInputs();
    if (this.phase === 'gameover') {
      this.resetRun();
    } else if (this.phase === 'title') {
      this.resetPlayerToSpawn();
    }
    this.phase = 'playing';
    this.audio.setPaused(false);
    this.syncBodyDataset();
    this.emitHudSnapshot();
  }

  public continueExploring(): void {
    this.freeRoamAfterWin = true;
    this.phase = 'playing';
    this.audio.setPaused(false);
    this.clearHeldInputs();
    this.syncBodyDataset();
    this.emitHudSnapshot();
  }

  public setPaused(paused: boolean): void {
    if (this.phase !== 'playing' && this.phase !== 'paused') return;
    this.phase = paused ? 'paused' : 'playing';
    this.audio.setPaused(paused);
    this.clearHeldInputs();
    if (paused && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.syncBodyDataset();
    this.emitHudSnapshot();
  }

  public returnToTitle(): void {
    this.phase = 'title';
    this.audio.setPaused(false);
    this.clearHeldInputs();
    this.syncBodyDataset();
    this.emitHudSnapshot();
  }

  public resetRun(): void {
    this.discoveredIds.clear();
    this.freeRoamAfterWin = false;
    this.distanceMeters = 0;
    this.elapsedSeconds = 0;
    this.toastTitle = null;
    this.toastSubtitle = null;
    this.toastTimer = 0;
    this.world.resetLandmarks();
    this.resetPlayerToSpawn();
    this.clearHeldInputs();
    this.phase = 'playing';
    this.audio.unlock();
    this.audio.setPaused(false);
    this.syncBodyDataset();
    this.emitHudSnapshot();
  }

  private resetPlayerToSpawn(): void {
    // Open woodland trail overlooking the reflective pond, wooden pier lantern, and sunset sunbeams
    this.playerX = -0.2;
    this.playerZ = 10.6;
    this.playerY = walkableHeightAt(this.playerX, this.playerZ) + PLAYER_EYE_HEIGHT;
    this.velX = 0;
    this.velZ = 0;
    this.velY = 0;
    this.isGrounded = true;
    // Frame the reflective Twilight Pond, glowing pier lantern, ancient monolith, and sunbeams
    this.yaw = -0.22;
    this.targetYaw = -0.22;
    this.pitch = -0.07;
    this.targetPitch = -0.07;
    this.headBobPhase = 0;
    this.stepAccum = 0;
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    if (this.composer) {
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(width, height);
    }
  }

  private syncBodyDataset(): void {
    document.body.dataset.state = this.phase;
    document.body.dataset.discovered = `${this.discoveredIds.size}/${LANDMARKS.length}`;
    document.body.dataset.pos = `${this.playerX.toFixed(1)},${this.playerZ.toFixed(1)}`;
    document.body.dataset.yaw = this.yaw.toFixed(2);
  }

  private emitHudSnapshot(): void {
    let nearestName: string | null = null;
    let nearestDist: number | null = null;

    for (const lm of LANDMARKS) {
      if (this.discoveredIds.has(lm.id)) continue;
      const d = Math.hypot(lm.x - this.playerX, lm.z - this.playerZ);
      if (nearestDist === null || d < nearestDist) {
        nearestDist = d;
        nearestName = lm.name;
      }
    }

    this.callbacks.onHudUpdate({
      phase: this.phase,
      discoveredCount: this.discoveredIds.size,
      totalLandmarks: LANDMARKS.length,
      discoveredIds: Array.from(this.discoveredIds),
      nearestUndiscoveredName: nearestName,
      nearestUndiscoveredDist: nearestDist !== null ? Math.round(nearestDist) : null,
      compass: getCardinalDirection(this.yaw),
      distanceMeters: Math.round(this.distanceMeters),
      elapsedSeconds: Math.floor(this.elapsedSeconds),
      toastTitle: this.toastTitle,
      toastSubtitle: this.toastSubtitle,
    });
  }

  private updateTitleCamera(dt: number): void {
    // Cinematic slow twilight glide overlooking the reflective pond and sunbeam canopy
    const t = this.worldTime * 0.14;
    const camX = Math.sin(t) * 14.5 - 2.0;
    const camZ = 11.5 + Math.cos(t * 0.7) * 5.2;
    const camY = Math.max(groundHeightAt(camX, camZ) + 4.4, 5.2);

    this.camera.position.set(camX, camY, camZ);
    _tmpTarget.set(POND_CENTER.x - 4.0, WATER_LEVEL + 2.2, POND_CENTER.z - 5.0);
    this.camera.lookAt(_tmpTarget);

    // Keep shadow frustum centered near pond during title showcase
    this.updateShadowAnchor(POND_CENTER.x, POND_CENTER.z);
    void dt;
  }

  private updatePlayer(dt: number): void {
    this.elapsedSeconds += dt;

    // Keyboard turning support (Q/E or Left/Right arrow keys alongside touch swipe)
    const turnSpeed = 1.95;
    if (this.keys.has('KeyQ')) this.targetYaw += turnSpeed * dt;
    if (this.keys.has('KeyE')) this.targetYaw -= turnSpeed * dt;

    // Frame-rate independent exponential camera damping
    this.yaw = THREE.MathUtils.damp(this.yaw, this.targetYaw, 14, dt);
    this.pitch = THREE.MathUtils.damp(this.pitch, this.targetPitch, 14, dt);

    // Merge keyboard WASD/Arrows with analog virtual joystick
    let inputForward = 0;
    let inputStrafe = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inputForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inputForward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inputStrafe += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inputStrafe -= 1;

    // Virtual joystick: y up is negative screen delta, so forward = -joystickY
    inputStrafe += this.joystickX;
    inputForward += -this.joystickY;

    const inputMag = Math.hypot(inputForward, inputStrafe);
    if (inputMag > 1) {
      inputForward /= inputMag;
      inputStrafe /= inputMag;
    }

    const sprinting =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      Math.hypot(this.joystickX, this.joystickY) > 0.88;
    const maxSpeed = sprinting ? 6.8 : 4.55;

    // Forward & right basis vectors on XZ plane from yaw
    _forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    _moveVec
      .set(0, 0, 0)
      .addScaledVector(_forward, inputForward * maxSpeed)
      .addScaledVector(_right, inputStrafe * maxSpeed);

    const accelLambda = inputMag > 0.05 ? 11.5 : 13.5;
    this.velX = THREE.MathUtils.damp(this.velX, _moveVec.x, accelLambda, dt);
    this.velZ = THREE.MathUtils.damp(this.velZ, _moveVec.z, accelLambda, dt);

    const prevX = this.playerX;
    const prevZ = this.playerZ;
    const resolved = resolvePlayerPosition(
      this.playerX + this.velX * dt,
      this.playerZ + this.velZ * dt,
      this.world.colliders,
    );
    this.playerX = resolved.x;
    this.playerZ = resolved.z;

    const movedStep = Math.hypot(this.playerX - prevX, this.playerZ - prevZ);
    this.distanceMeters += movedStep;

    // Jump physics with coyote time & input buffer
    const floorY = walkableHeightAt(this.playerX, this.playerZ);
    const eyeFloorY = floorY + PLAYER_EYE_HEIGHT;

    if (this.isGrounded) {
      this.coyoteTimer = 0.11;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
      if (this.coyoteTimer > 0) {
        this.velY = 5.4;
        this.isGrounded = false;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
      }
    }

    if (!this.isGrounded || this.velY > 0) {
      this.velY -= 15.0 * dt;
      this.playerY += this.velY * dt;
      if (this.playerY <= eyeFloorY) {
        this.playerY = eyeFloorY;
        this.velY = 0;
        this.isGrounded = true;
        this.audio.playFootstep(this.getCurrentSurface());
      }
    } else {
      // Smooth terrain elevation following
      this.playerY = THREE.MathUtils.damp(this.playerY, eyeFloorY, 18, dt);
    }

    // Distance-synced natural gait bob & procedural footsteps
    if (this.isGrounded && movedStep > 0.002) {
      this.headBobPhase += movedStep * 2.85;
      this.stepAccum += movedStep;
      if (this.stepAccum >= 2.15) {
        this.stepAccum = 0;
        this.audio.playFootstep(this.getCurrentSurface());
      }
    }

    const bobStrength = this.isGrounded ? Math.min(1, Math.hypot(this.velX, this.velZ) / 4.2) : 0;
    const bobY = Math.sin(this.headBobPhase) * 0.055 * bobStrength;
    const bobX = Math.cos(this.headBobPhase * 0.5) * 0.025 * bobStrength;

    // Apply camera transform
    this.camera.position.set(
      this.playerX + _right.x * bobX,
      this.playerY + bobY,
      this.playerZ + _right.z * bobX,
    );
    _euler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(_euler);

    // Keep real-time directional shadow camera anchored around player
    this.updateShadowAnchor(this.playerX, this.playerZ);

    // Check landmark discoveries
    const newlyFound = findNewlyDiscoveredLandmarks(
      this.playerX,
      this.playerZ,
      this.discoveredIds,
    );
    if (newlyFound.length > 0) {
      for (const lm of newlyFound) {
        this.discoveredIds.add(lm.id);
        this.world.markLandmarkDiscovered(lm.id);
        this.world.triggerDiscoveryBurst(
          lm.x,
          walkableHeightAt(lm.x, lm.z) + 1.8,
          lm.z,
        );
        this.toastTitle = lm.name;
        this.toastSubtitle = lm.subtitle;
        this.toastTimer = 4.2;
      }

      const allFound = this.discoveredIds.size >= LANDMARKS.length;
      this.audio.playDiscoveryChime(allFound);

      if (allFound && !this.freeRoamAfterWin) {
        this.phase = 'gameover';
        this.clearHeldInputs();
      }
      this.syncBodyDataset();
      this.emitHudSnapshot();
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastTitle = null;
        this.toastSubtitle = null;
        this.emitHudSnapshot();
      }
    }
  }

  private getCurrentSurface(): FootstepSurface {
    if (getPierFloorHeight(this.playerX, this.playerZ) !== null) {
      return 'wood';
    }
    const groundY = groundHeightAt(this.playerX, this.playerZ);
    if (groundY < WATER_LEVEL + 0.35) {
      return 'shore';
    }
    return 'earth';
  }

  private updateShadowAnchor(cx: number, cz: number): void {
    if (this.isSoftwareGl) return;
    // Quantize anchor slightly to reduce shadow-edge shimmer during walking
    const snapX = Math.round(cx * 2) / 2;
    const snapZ = Math.round(cz * 2) / 2;
    this.sunLight.target.position.set(snapX, 0, snapZ);
    this.sunLight.position
      .copy(this.sunDirection)
      .multiplyScalar(64)
      .add(this.sunLight.target.position);
    this.sunLight.target.updateMatrixWorld();
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 90);
    }
  }

  private tick = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastTimeMs) / 1000;
    this.lastTimeMs = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    if (this.phase !== 'paused') {
      this.worldTime += dt;
      this.skyMaterial.uniforms.uTime.value = this.worldTime;

      if (this.planarWater) {
        this.planarWater.material.uniforms['time'].value = this.worldTime * 0.55;
      } else if (this.fallbackWaterMat) {
        this.fallbackWaterMat.uniforms.uTime.value = this.worldTime;
      }

      this.world.updateDynamicElements(this.worldTime, dt);

      if (this.phase === 'title') {
        this.updateTitleCamera(dt);
      } else if (this.phase === 'playing') {
        this.updatePlayer(dt);
      }
    }

    // Throttle React HUD state updates to ~6Hz
    this.hudThrottleAccum += dt;
    if (this.hudThrottleAccum >= 0.16 && this.phase === 'playing') {
      this.hudThrottleAccum = 0;
      this.syncBodyDataset();
      this.emitHudSnapshot();
    }

    if (this.isSoftwareGl || !this.composer) {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.composer.render();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener('visibilitychange', this.onVisibilityBound);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerUp);

    if (this.renderer) {
      const canvas = this.renderer.domElement;
      canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
      canvas.removeEventListener('webglcontextlost', this.onContextLostBound);
      canvas.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
      if (canvas.parentElement === this.container) {
        this.container.removeChild(canvas);
      }
    }

    this.audio.dispose();
    this.world?.dispose();
    this.textures?.dispose();
    this.skyMaterial?.dispose();
    this.fallbackWaterMat?.dispose();
    this.waterMesh?.geometry?.dispose();
    this.envRenderTarget?.dispose();
    this.composer?.dispose();
    this.renderer?.dispose();
  }
}
