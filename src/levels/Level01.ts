import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { AssetManager, type AircraftModelKey, type TerrainTextures } from '../core/AssetManager';
import { EnemyJet } from '../entities/EnemyJet';
import { GroundTarget, GroundTargetType, createGroundTargetFallbackMesh } from '../entities/GroundTarget';
import { Entity } from '../entities/Entity';
import type { MissionId } from '../systems/MissionManager';

export interface LevelData {
  missionId: MissionId;
  terrainObjects: THREE.Object3D[];
  structureColliders: THREE.Box3[];
  enemies: Entity[];
  enemyJets: EnemyJet[];
  groundTargets: GroundTarget[];
  playerStart: THREE.Vector3;
  playerStartYaw: number;
  playerInitialThrottle: number;
  levelGroup: THREE.Group;
  getTerrainHeight?: (x: number, z: number) => number;
  updateEnvironment?: (dt: number, elapsed: number) => void;
  cloudLayerBand?: { minY: number; maxY: number };
  seaSkimAltitude?: number;
}

export class Level01 {
  public static build(
    scene: THREE.Scene,
    assets: AssetManager,
    enemyModelKey: AircraftModelKey = 'soviet_plane',
    renderer?: THREE.WebGLRenderer,
    missionId: MissionId = 'mission_01'
  ): LevelData {
    const levelGroup = new THREE.Group();
    levelGroup.name = 'Level01Root';

    // 1. Physical Three.js Sky Shader — golden side-angle sun (cross-lighting the aircraft wings!)
    const sunDir = new THREE.Vector3();
    const sky = createPhysicalAC7Sky(sunDir);
    levelGroup.add(sky);

    // Generate real PBR sky reflections (IBL) so sunlight & blue sky glint off aircraft metal!
    if (renderer) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new THREE.Scene();
      const envSky = createPhysicalAC7Sky(new THREE.Vector3());
      envScene.add(envSky);
      const envRT = pmrem.fromScene(envScene, 0.04);
      scene.environment = envRT.texture;
      pmrem.dispose();
    }

    // Crisp atmospheric fog (halved density so sky, clouds & valley keep rich contrast)
    scene.background = null;
    scene.fog = new THREE.FogExp2(0x7c9cb8, 0.000082);

    // 2. High-contrast sculpted daylight lighting (stronger directional key vs. deeper ambient shadows)
    const hemiLight = new THREE.HemisphereLight(0x9ec7f0, 0x262e22, 0.68);
    levelGroup.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffe6bf, 1.8);
    sunLight.position.copy(sunDir).multiplyScalar(3600);
    levelGroup.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0x7ab4f0, 0.55);
    rimLight.position.copy(sunDir).multiplyScalar(-2400).setY(1100);
    levelGroup.add(rimLight);

    // 3. Smooth Indexed High-Resolution Terrain Mesh (140x140 indexed quads -> 100% smooth normals, zero faceting/grid!)
    const terrainObjects: THREE.Object3D[] = [];
    const envTex = assets.getTerrainTextures();
    const terrainGroup = createSmoothAC7Terrain();
    levelGroup.add(terrainGroup);
    terrainObjects.push(terrainGroup);

    // Helper to sample exact terrain Y at (x, z) in O(1) math (zero CPU raycast overhead!)
    const sampleTerrainY = (x: number, z: number): number => sampleValleyTerrainHeight(x, z);

    // 4. Enemy Military Airbase Complex in the valley using uploaded GLB structures
    const structureColliders: THREE.Box3[] = [];
    levelGroup.add(createEnemyMilitaryBase(sampleTerrainY, structureColliders, assets));

    // 5. Layered Volumetric-Shaded Cumulus Clouds (800m-2200m) + High Cirrus Layer (3800m)
    levelGroup.add(createSoftCumulusClouds());
    levelGroup.add(createHighCirrusLayer());

    // 6. Realistic Sketchfab Pine Trees (InstancedMesh), Leafy Shrubs & Boulders outside the base perimeter
    levelGroup.add(createInstancedRocksAndFoliage(sampleTerrainY, envTex, assets));

    const enemyJets: EnemyJet[] = [];
    const groundTargets: GroundTarget[] = [];

    if (missionId === 'dev_sandbox') {
      // === DEV TEST LEVEL (Sandbox: 4 Enemy Fighters + 6 Ground Targets active simultaneously) ===
      const enemyNames =
        enemyModelKey === 'soviet_plane'
          ? ['YAK-3', 'YAK-3', 'YAK-3M', 'YAK-3 PYRO']
          : ['A-26B', 'A-26B', 'A-26C', 'A-26B REAPER'];
      const patrolConfigs = [
        { name: enemyNames[0], center: new THREE.Vector3(-420, 0, 420), radius: 520, alt: 460, angle: 0.3 },
        { name: enemyNames[1], center: new THREE.Vector3(480, 0, 580), radius: 560, alt: 540, angle: 2.0 },
        { name: enemyNames[2], center: new THREE.Vector3(0, 0, 1050), radius: 640, alt: 620, angle: 3.9 },
        { name: enemyNames[3], center: new THREE.Vector3(-120, 0, 180), radius: 440, alt: 400, angle: 5.1 },
      ];

      for (const cfg of patrolConfigs) {
        const mesh =
          assets.getModel(enemyModelKey) ??
          assets.getModel('enemy_jet') ??
          createFallbackEnemyJet();
        levelGroup.add(mesh);
        enemyJets.push(
          new EnemyJet({
            name: cfg.name,
            mesh,
            patrolCenter: cfg.center,
            patrolRadius: cfg.radius,
            patrolAltitude: cfg.alt,
            initialAngle: cfg.angle,
            aiProfile: 'standard',
          })
        );
      }

      const groundConfigs: Array<{ name: string; type: GroundTargetType; x: number; z: number }> = [
        { name: 'BUNKER-1', type: 'BUNKER', x: -340, z: 320 },
        { name: 'BUNKER-2', type: 'BUNKER', x: 360, z: 480 },
        { name: 'RADAR-1', type: 'RADAR', x: -580, z: 760 },
        { name: 'RADAR-2', type: 'RADAR', x: 540, z: 860 },
        { name: 'SAM-1', type: 'SAM', x: -120, z: 680 },
        { name: 'SAM-2', type: 'SAM', x: 180, z: 980 },
      ];
      for (const cfg of groundConfigs) {
        const mesh =
          (cfg.type === 'RADAR'
            ? assets.getModel('radar_truck')
            : cfg.type === 'SAM'
              ? assets.getModel('iris_t_sam')
              : cfg.type === 'BUNKER'
                ? assets.getModel('battlefield_bunker')
                : null) ?? createGroundTargetFallbackMesh(cfg.type);
        const y = sampleTerrainY(cfg.x, cfg.z);
        levelGroup.add(mesh);
        groundTargets.push(
          new GroundTarget({
            name: cfg.name,
            targetType: cfg.type,
            mesh,
            position: new THREE.Vector3(cfg.x, y, cfg.z),
          })
        );
      }

      scene.add(levelGroup);
      return {
        missionId,
        terrainObjects,
        structureColliders,
        enemies: [...enemyJets, ...groundTargets],
        enemyJets,
        groundTargets,
        playerStart: new THREE.Vector3(0, 380, -1350),
        playerStartYaw: 0,
        playerInitialThrottle: 0.55,
        levelGroup,
        getTerrainHeight: sampleValleyTerrainHeight,
      };
    }

    // === MISSION 01: "OPERATION FIRST LIGHT" (Phase 1: GROUND_STRIKE) ===
    // 6 Priority TGT targets (2x RADAR, 2x BUNKER, 2x SAM) + 4x Secondary FUEL_TANK (120m chain-reaction splash!)
    const m01GroundConfigs: Array<{
      name: string;
      type: GroundTargetType;
      x: number;
      z: number;
      maxHp: number;
      priority: boolean;
    }> = [
      { name: 'RADAR-1', type: 'RADAR', x: -240, z: 420, maxHp: 100, priority: true },
      { name: 'RADAR-2', type: 'RADAR', x: 260, z: 780, maxHp: 100, priority: true },
      { name: 'BUNKER-1', type: 'BUNKER', x: -160, z: 680, maxHp: 150, priority: true },
      { name: 'BUNKER-2', type: 'BUNKER', x: 220, z: 460, maxHp: 150, priority: true },
      { name: 'SAM-1', type: 'SAM', x: -80, z: 920, maxHp: 100, priority: true },
      { name: 'SAM-2', type: 'SAM', x: 140, z: 260, maxHp: 100, priority: true },
      // 4x Secondary FUEL_TANK placed beside priority TGTs + 4x Base Fuel Depot silos (all shootable & chain-exploding!)
      { name: 'FUEL-1', type: 'FUEL_TANK', x: -200, z: 485, maxHp: 45, priority: false },
      { name: 'FUEL-2', type: 'FUEL_TANK', x: -105, z: 645, maxHp: 45, priority: false },
      { name: 'FUEL-3', type: 'FUEL_TANK', x: 175, z: 515, maxHp: 45, priority: false },
      { name: 'FUEL-4', type: 'FUEL_TANK', x: 215, z: 730, maxHp: 45, priority: false },
      { name: 'DEPOT-1', type: 'FUEL_TANK', x: 168, z: 715, maxHp: 40, priority: false },
      { name: 'DEPOT-2', type: 'FUEL_TANK', x: 206, z: 715, maxHp: 40, priority: false },
      { name: 'DEPOT-3', type: 'FUEL_TANK', x: 168, z: 755, maxHp: 40, priority: false },
      { name: 'DEPOT-4', type: 'FUEL_TANK', x: 206, z: 755, maxHp: 40, priority: false },
    ];

    for (const cfg of m01GroundConfigs) {
      const mesh =
        (cfg.type === 'FUEL_TANK'
          ? assets.getModel('rusted_tank')
          : cfg.type === 'RADAR'
            ? assets.getModel('radar_truck')
            : cfg.type === 'SAM'
              ? assets.getModel('iris_t_sam')
              : cfg.type === 'BUNKER'
                ? assets.getModel('battlefield_bunker')
                : null) ?? createGroundTargetFallbackMesh(cfg.type);
      const y = sampleTerrainY(cfg.x, cfg.z);
      levelGroup.add(mesh);
      groundTargets.push(
        new GroundTarget({
          name: cfg.name,
          targetType: cfg.type,
          mesh,
          position: new THREE.Vector3(cfg.x, y, cfg.z),
          maxHp: cfg.maxHp,
          isPriorityTarget: cfg.priority,
        })
      );
    }

    scene.add(levelGroup);

    return {
      missionId,
      terrainObjects,
      structureColliders,
      enemies: [...groundTargets],
      enemyJets,
      groundTargets,
      // Spawn at 1200m altitude pointing North (-Z) straight down the valley toward the enemy base
      playerStart: new THREE.Vector3(0, 1200, 3500),
      playerStartYaw: Math.PI,
      playerInitialThrottle: 0.45,
      levelGroup,
      getTerrainHeight: sampleValleyTerrainHeight,
    };
  }

  /**
   * Mission 01 Phase 2 (AIR_INTERCEPT): Spawns 3 beginner-AI fighters 3500m away at 1500m altitude.
   */
  public static spawnPhase2AirIntercept(
    level: LevelData,
    assets: AssetManager,
    enemyModelKey: AircraftModelKey,
    playerPos: THREE.Vector3
  ): EnemyJet[] {
    const hasMig21 = Boolean(assets.getModel('mig21_bison'));
    const baseName = hasMig21 ? 'MIG-21' : enemyModelKey === 'soviet_plane' ? 'YAK-3' : 'A-26B';
    const spawned: EnemyJet[] = [];
    const offsets: Array<[number, number, number]> = [
      [-650, 1500, -2600],
      [0, 1540, -2850],
      [650, 1480, -2550],
    ];

    for (let i = 0; i < offsets.length; i++) {
      const [ox, alt, oz] = offsets[i];
      const spawnPos = new THREE.Vector3(
        THREE.MathUtils.clamp(playerPos.x + ox, -3200, 3200),
        alt,
        THREE.MathUtils.clamp(playerPos.z + oz, -3200, 3200)
      );
      const mesh =
        assets.getModel('mig21_bison') ??
        assets.getModel(enemyModelKey) ??
        assets.getModel('enemy_jet') ??
        createFallbackEnemyJet();
      level.levelGroup.add(mesh);

      const jet = new EnemyJet({
        name: `${baseName}-${i + 1}`,
        mesh,
        patrolCenter: new THREE.Vector3(0, 0, 500),
        patrolRadius: 950,
        patrolAltitude: alt,
        initialAngle: i * 2.1,
        aiProfile: 'beginner',
        maxHp: 55,
        scoreValue: 500,
        isPriorityTarget: true,
        startPosition: spawnPos,
      });
      level.enemyJets.push(jet);
      level.enemies.push(jet);
      spawned.push(jet);
    }

    return spawned;
  }

  /**
   * Mission 01 Phase 3 (FINAL_TARGET): Spawns Heavy Bomber Leader ALPHA-1 (HP: 300) + 1x Escort.
   */
  public static spawnPhase3FinalTarget(
    level: LevelData,
    assets: AssetManager,
    enemyModelKey: AircraftModelKey,
    playerPos: THREE.Vector3
  ): EnemyJet[] {
    const spawned: EnemyJet[] = [];
    const baseZ = THREE.MathUtils.clamp(playerPos.z - 2200, -2900, 2900);

    // 1. ALPHA-1 Heavy Bomber Leader — Real Tupolev Tu-95 Bear GLB (300 HP)
    const leaderMesh =
      assets.getModel('tupolev_tu95') ??
      assets.getModel('douglas_a26') ??
      assets.getModel(enemyModelKey) ??
      createFallbackEnemyJet();
    level.levelGroup.add(leaderMesh);

    const alphaOne = new EnemyJet({
      name: 'TU-95 ALPHA-1',
      mesh: leaderMesh,
      patrolCenter: new THREE.Vector3(0, 0, 450),
      patrolRadius: 1100,
      patrolAltitude: 1350,
      initialAngle: 0.5,
      aiProfile: 'bomber',
      maxHp: 300,
      scoreValue: 1500,
      isPriorityTarget: true,
      startPosition: new THREE.Vector3(0, 1380, baseZ),
    });
    level.enemyJets.push(alphaOne);
    level.enemies.push(alphaOne);
    spawned.push(alphaOne);

    // 2. Escort Fighter (MiG-21 Bison)
    const escortMesh =
      assets.getModel('mig21_bison') ??
      assets.getModel('soviet_plane') ??
      assets.getModel(enemyModelKey) ??
      createFallbackEnemyJet();
    level.levelGroup.add(escortMesh);

    const escort = new EnemyJet({
      name: 'MIG-21 ESCORT',
      mesh: escortMesh,
      patrolCenter: new THREE.Vector3(120, 0, 450),
      patrolRadius: 950,
      patrolAltitude: 1420,
      initialAngle: 0.65,
      aiProfile: 'beginner',
      maxHp: 65,
      scoreValue: 650,
      isPriorityTarget: false,
      startPosition: new THREE.Vector3(240, 1420, baseZ + 120),
    });
    level.enemyJets.push(escort);
    level.enemies.push(escort);
    spawned.push(escort);

    return spawned;
  }
}

/**
 * Physical Three.js Sky shader tuned for dramatic Ace Combat 7 side-lighting:
 * sun placed off to the side/front-right (azimuth 118°, elevation 24°) so golden light
 * rakes across the aircraft wings and fuselage without blinding the player straight ahead.
 */
function createPhysicalAC7Sky(outSunDir: THREE.Vector3): Sky {
  const sky = new Sky();
  sky.scale.setScalar(11500);

  const uniforms = sky.material.uniforms;
  uniforms['turbidity'].value = 4.5;
  uniforms['rayleigh'].value = 2.4;
  uniforms['mieCoefficient'].value = 0.004;
  uniforms['mieDirectionalG'].value = 0.78;

  const phi = THREE.MathUtils.degToRad(90 - 24);
  const theta = THREE.MathUtils.degToRad(118);
  outSunDir.setFromSphericalCoords(1, phi, theta);
  uniforms['sunPosition'].value.copy(outSunDir);

  return sky;
}

/**
 * Generates a soft procedural cumulus cloud texture on an offscreen Canvas 2D
 * using smooth pow(1 - r, 2.5) radial falloff so overlapping clouds blend seamlessly.
 */
function createSoftCloudTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Soft organic lobes with pow(1 - r, 2.5) falloff
  const lobes = [
    { cx: 0.5, cy: 0.52, rx: 0.46, ry: 0.42, w: 0.72 },
    { cx: 0.36, cy: 0.54, rx: 0.34, ry: 0.32, w: 0.55 },
    { cx: 0.65, cy: 0.54, rx: 0.34, ry: 0.32, w: 0.55 },
    { cx: 0.48, cy: 0.42, rx: 0.32, ry: 0.3, w: 0.58 },
    { cx: 0.58, cy: 0.45, rx: 0.28, ry: 0.27, w: 0.48 },
  ];

  for (let y = 0; y < size; y++) {
    const ny = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const nx = x / (size - 1);
      // Outer circular boundary with pow(1 - r, 2.5)
      const dx0 = (nx - 0.5) * 2;
      const dy0 = (ny - 0.5) * 2;
      const r0 = Math.min(1, Math.hypot(dx0, dy0));
      const outerMask = Math.pow(1 - r0, 2.5);

      let density = 0;
      for (const l of lobes) {
        const lx = (nx - l.cx) / l.rx;
        const ly = (ny - l.cy) / l.ry;
        const lr = Math.min(1, Math.hypot(lx, ly));
        density += Math.pow(1 - lr, 2.5) * l.w;
      }

      const alpha = Math.min(1, density * outerMask * 1.65);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Multi-layered bright white cumulus cloud formations (3x larger fluffy billboards,
 * altitudes 800m-2200m, sunlit crown #F2F6FA -> light blue-grey base #A2B5C7).
 */
function createSoftCumulusClouds(): THREE.Group {
  const group = new THREE.Group();
  const cloudTex = createSoftCloudTexture();

  const baseColor = new THREE.Color('#A2B5C7');
  const topColor = new THREE.Color('#F2F6FA');
  const tierMaterials: THREE.SpriteMaterial[] = [];
  for (let t = 0; t < 5; t++) {
    const col = baseColor.clone().lerp(topColor, t / 4);
    tierMaterials.push(
      new THREE.SpriteMaterial({
        map: cloudTex,
        color: col,
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
        fog: true,
      })
    );
  }

  let seed = 8831;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const formationCount = 13;
  for (let f = 0; f < formationCount; f++) {
    const angle = (f / formationCount) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    const dist = 1000 + rand() * 3500;
    const centerAlt = 880 + rand() * 1300;
    const cx = Math.cos(angle) * dist;
    const cz = Math.sin(angle) * dist;

    const puffCount = 6 + Math.floor(rand() * 4);
    for (let p = 0; p < puffCount; p++) {
      const heightRatio = rand();
      const tierIdx = Math.min(4, Math.floor(heightRatio * 5));
      const sprite = new THREE.Sprite(tierMaterials[tierIdx]);

      const spreadX = (rand() - 0.5) * 900;
      const spreadZ = (rand() - 0.5) * 720;
      const offsetY = (heightRatio - 0.35) * 260;

      // 3x scale for sweeping, continuous soft cloud banks
      const w = (260 + rand() * 340) * 3;
      const h = (145 + rand() * 175) * 3;
      sprite.scale.set(w, h, 1);
      sprite.position.set(cx + spreadX, centerAlt + offsetY, cz + spreadZ);
      group.add(sprite);
    }
  }

  return group;
}

/**
 * High-altitude wispy cirrus cloud sheet at 3800m with subtle 0.22 opacity.
 */
function createHighCirrusLayer(): THREE.Mesh {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < 42; i++) {
    const x = (i * 97) % size;
    const y = (i * 151) % size;
    const rx = 70 + ((i * 37) % 130);
    const ry = 10 + ((i * 19) % 24);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.25 + ((i % 5) - 2) * 0.08);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, rx);
    g.addColorStop(0, 'rgba(244, 248, 255, 0.55)');
    g.addColorStop(0.55, 'rgba(225, 236, 250, 0.22)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;

  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(16000, 16000),
    new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    })
  );
  plane.rotation.x = Math.PI / 2;
  plane.position.y = 3800;
  return plane;
}

/** Smooth deterministic 2D value noise for organic, non-repeating mountain silhouettes */
function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbmMountain(x: number, z: number): number {
  let val = 0;
  let amp = 0.55;
  let freq = 0.00058;
  for (let o = 0; o < 4; o++) {
    const n = valueNoise2D(x * freq + o * 17.3, z * freq - o * 11.7);
    // Ridged organic mountain shaping without repetitive spikes
    const ridge = 1 - Math.abs(n * 2 - 1);
    val += ridge * ridge * amp;
    freq *= 2.05;
    amp *= 0.48;
  }
  return val;
}

let cachedAC7AerialTex: THREE.CanvasTexture | null = null;

/** Shared mountain elevation mask framing the open central combat valley */
function getValleyMountainMask(wx: number, wz: number): number {
  const sideMask = THREE.MathUtils.smoothstep(Math.abs(wx), 1250, 3100);
  const northMask = THREE.MathUtils.smoothstep(-wz, 950, 2800);
  return Math.max(sideMask, northMask);
}

/** O(1) exact analytical terrain height (replaces expensive 39k-triangle per-frame CPU raycasting!) */
function sampleValleyTerrainHeight(x: number, z: number): number {
  const mountainMask = getValleyMountainMask(x, z);
  if (mountainMask <= 0.001) return 0;
  const organic = fbmMountain(x, z);
  return mountainMask * mountainMask * (140 + organic * 540);
}

/**
 * Generates a fast 1024x1024 natural aerial terrain texture mapped 1:1 across the 9000x9000m valley:
 * - Organic meadow/forest/soil tones framing the central military airbase
 * - Natural mountain pine & granite transition on elevated slopes (no river, no artificial squares)
 */
function createAC7AerialTerrainTexture(): THREE.CanvasTexture {
  if (cachedAC7AerialTex) return cachedAC7AerialTex;

  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const toPx = (worldCoord: number): number => ((worldCoord + 4500) / 9000) * size;
  const toLen = (meters: number): number => (meters / 9000) * size;

  let seed = 918273;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const getMountainMask = getValleyMountainMask;

  // 1. Rich natural meadow & alpine ground base
  ctx.fillStyle = '#405633';
  ctx.fillRect(0, 0, size, size);

  // Broad organic soil/vegetation tonal variation
  for (let i = 0; i < 180; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const r = 35 + rand() * 115;
    const g = ctx.createRadialGradient(px, py, 4, px, py, r);
    const pick = rand();
    const shade =
      pick < 0.35
        ? 'rgba(84, 108, 56, 0.24)'
        : pick < 0.7
          ? 'rgba(42, 64, 34, 0.26)'
          : 'rgba(98, 96, 68, 0.16)';
    g.addColorStop(0, shade);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(px - r, py - r, r * 2, r * 2);
  }

  // 2. Natural organic valley meadows & clearings
  for (let i = 0; i < 140; i++) {
    const gx = (rand() - 0.5) * 3200;
    const gz = -900 + rand() * 5400;
    if (Math.abs(gx) < 360 && gz > 180 && gz < 1080) continue;
    if (getMountainMask(gx, gz) > 0.25) continue;

    const px = toPx(gx);
    const py = toPx(gz);
    const rx = toLen(140 + rand() * 340);
    const ry = toLen(110 + rand() * 280);
    const rot = rand() * Math.PI;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    const g = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
    const pick = rand();
    if (pick < 0.34) {
      g.addColorStop(0, 'rgba(78, 104, 52, 0.34)');
      g.addColorStop(1, 'rgba(78, 104, 52, 0)');
    } else if (pick < 0.68) {
      g.addColorStop(0, 'rgba(46, 70, 36, 0.36)');
      g.addColorStop(1, 'rgba(46, 70, 36, 0)');
    } else {
      g.addColorStop(0, 'rgba(98, 94, 68, 0.24)');
      g.addColorStop(1, 'rgba(98, 94, 68, 0)');
    }
    ctx.scale(1, ry / Math.max(1, rx));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 3. Soft natural woodland shadows under groves
  for (let i = 0; i < 80; i++) {
    const wx = (rand() - 0.5) * 3200;
    const wz = -1000 + rand() * 5200;
    if (Math.abs(wx) < 420 && wz > 160 && wz < 1120) continue;
    const r = toLen(110 + rand() * 210);
    const px = toPx(wx);
    const py = toPx(wz);
    const g = ctx.createRadialGradient(px, py, r * 0.15, px, py, r);
    g.addColorStop(0, 'rgba(32, 52, 26, 0.48)');
    g.addColorStop(0.65, 'rgba(36, 56, 28, 0.22)');
    g.addColorStop(1, 'rgba(36, 56, 28, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(px - r, py - r, r * 2, r * 2);
  }

  // 4. Subtle rural access road leading into the airbase
  ctx.strokeStyle = 'rgba(78, 82, 80, 0.58)';
  ctx.lineWidth = toLen(20);
  ctx.beginPath();
  ctx.moveTo(toPx(-490), toPx(-380));
  ctx.bezierCurveTo(toPx(-460), toPx(450), toPx(-480), toPx(1700), toPx(-620), toPx(4500));
  ctx.stroke();

  ctx.lineWidth = toLen(14);
  ctx.strokeStyle = 'rgba(84, 88, 84, 0.52)';
  ctx.beginPath();
  ctx.moveTo(toPx(-475), toPx(580));
  ctx.lineTo(toPx(-260), toPx(580));
  ctx.stroke();

  // 5. Military Airbase Ground Footprint (aligned cleanly beneath 3D runway, aprons & hangars)
  ctx.fillStyle = '#3f5734';
  ctx.fillRect(toPx(-340), toPx(200), toLen(660), toLen(840));
  ctx.strokeStyle = 'rgba(104, 108, 100, 0.65)';
  ctx.lineWidth = toLen(10);
  ctx.strokeRect(toPx(-340), toPx(200), toLen(660), toLen(840));

  ctx.fillStyle = '#6c716b';
  ctx.fillRect(toPx(-265), toPx(380), toLen(235), toLen(390));
  ctx.fillRect(toPx(105), toPx(360), toLen(135), toLen(240));
  ctx.fillRect(toPx(110), toPx(690), toLen(120), toLen(160));

  ctx.fillStyle = '#2e3338';
  ctx.fillRect(toPx(-8), toPx(240), toLen(56), toLen(760));
  ctx.fillRect(toPx(-40), toPx(435), toLen(50), toLen(24));
  ctx.fillRect(toPx(-40), toPx(655), toLen(50), toLen(24));
  ctx.fillRect(toPx(44), toPx(505), toLen(70), toLen(22));

  // 6. Natural organic mountain & rocky alpine mask + smooth low-frequency tonal variation
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;
  for (let py = 0; py < size; py++) {
    const wz = (py / size) * 9000 - 4500;
    for (let px = 0; px < size; px++) {
      const wx = (px / size) * 9000 - 4500;
      const idx = (py * size + px) * 4;

      const mMask = getMountainMask(wx, wz);
      if (mMask > 0.01) {
        const blend = THREE.MathUtils.smoothstep(mMask, 0.02, 0.38);
        const elev = fbmMountain(wx, wz);
        const rockMix = THREE.MathUtils.clamp(mMask * 0.7 + elev * 0.55 - 0.22, 0, 1);
        const mr = THREE.MathUtils.lerp(56, 124, rockMix);
        const mg = THREE.MathUtils.lerp(74, 122, rockMix);
        const mb = THREE.MathUtils.lerp(48, 118, rockMix);
        d[idx] = d[idx] + (mr - d[idx]) * blend;
        d[idx + 1] = d[idx + 1] + (mg - d[idx + 1]) * blend;
        d[idx + 2] = d[idx + 2] + (mb - d[idx + 2]) * blend;
      }

      const macroVar = (valueNoise2D(wx * 0.008, wz * 0.008) - 0.5) * 10;
      d[idx] = Math.max(0, Math.min(255, d[idx] + macroVar));
      d[idx + 1] = Math.max(0, Math.min(255, d[idx + 1] + macroVar));
      d[idx + 2] = Math.max(0, Math.min(255, d[idx + 2] + macroVar));
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedAC7AerialTex = tex;
  return tex;
}

/**
 * Builds a silky-smooth indexed 96x96 terrain mesh (9000x9000m) with organic flanking mountain ranges
 * and shared smooth vertex normals.
 */
function createSmoothAC7Terrain(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'SmoothAC7Terrain';

  const valleyTint = new THREE.Color(0xf4f6ee);
  const foothillTint = new THREE.Color(0xd2d8cc);
  const cliffTint = new THREE.Color(0xb4b0a8);
  const ridgeTint = new THREE.Color(0xd8dde0);
  const tmp = new THREE.Color();
  const aerialMap = createAC7AerialTerrainTexture();

  const geom = new THREE.PlaneGeometry(9000, 9000, 96, 96);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position as THREE.BufferAttribute;
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);

    uvs[i * 2] = (x + 4500) / 9000;
    uvs[i * 2 + 1] = (z + 4500) / 9000;
    pos.setY(i, sampleValleyTerrainHeight(x, z));
  }

  pos.needsUpdate = true;
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.computeVertexNormals();

  const norm = geom.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ny = norm ? THREE.MathUtils.clamp(norm.getY(i), 0, 1) : 1;
    const slope = 1 - ny;

    if (y < 75) {
      tmp.lerpColors(valleyTint, foothillTint, THREE.MathUtils.clamp(y / 75, 0, 1));
    } else if (y < 280) {
      tmp.lerpColors(foothillTint, cliffTint, THREE.MathUtils.clamp((y - 75) / 205, 0, 1));
    } else {
      tmp.lerpColors(cliffTint, ridgeTint, THREE.MathUtils.clamp((y - 280) / 340, 0, 0.85));
    }

    const rockBlend = THREE.MathUtils.smoothstep(slope, 0.16, 0.42);
    if (rockBlend > 0) {
      tmp.lerp(cliffTint, rockBlend * 0.82);
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mesh = new THREE.Mesh(
    geom,
    new THREE.MeshStandardMaterial({
      map: aerialMap,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
    })
  );
  group.add(mesh);
  return group;
}

function createInstancedRocksAndFoliage(
  sampleY: (x: number, z: number) => number,
  envTex: TerrainTextures,
  assets: AssetManager
): THREE.Group {
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();

  let seed = 4219;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const isInsideBase = (x: number, z: number): boolean =>
    Math.abs(x) < 650 && z > 180 && z < 1120;

  // 1. 60 Namaqualand PBR-textured boulders (uses uploaded boulder diffuse + normal map)
  const rockGeom = new THREE.IcosahedronGeometry(1, 1);
  const rPos = rockGeom.attributes.position;
  for (let i = 0; i < rPos.count; i++) {
    const vx = rPos.getX(i);
    const vy = rPos.getY(i);
    const vz = rPos.getZ(i);
    const bump = 0.84 + 0.3 * Math.sin(vx * 5.2 + vy * 3.7) * Math.cos(vz * 4.6);
    rPos.setXYZ(i, vx * bump, vy * bump, vz * bump);
  }
  rockGeom.computeVertexNormals();

  const rockMat = new THREE.MeshStandardMaterial({
    map: envTex.boulderMap ?? envTex.map,
    normalMap: envTex.boulderNormalMap ?? envTex.normalMap,
    color: 0xc8bfb2,
    roughness: 0.92,
  });
  const rockCount = 60;
  const rockInst = new THREE.InstancedMesh(rockGeom, rockMat, rockCount);
  let rIdx = 0;
  for (let i = 0; i < 200 && rIdx < rockCount; i++) {
    const x = (rand() - 0.5) * 3200;
    const z = rand() * 3000 - 1100;
    if (isInsideBase(x, z)) continue;
    const y = sampleY(x, z);
    if (y > 210) continue;

    const sx = 7 + rand() * 14;
    const sy = 4.5 + rand() * 9;
    const sz = 7 + rand() * 14;
    dummy.position.set(x, y + sy * 0.3, z);
    dummy.rotation.set(rand() * 0.3, rand() * Math.PI * 2, rand() * 0.3);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    rockInst.setMatrixAt(rIdx++, dummy.matrix);
  }
  rockInst.count = rIdx;
  rockInst.instanceMatrix.needsUpdate = true;
  group.add(rockInst);

  // 2. 280 Lush 3-Tier Instanced Pine Trees in 18 natural woodland groves (crisp height & silhouette at 60 FPS)
  const groves: Array<[number, number, number]> = [
    [-760, 320, 240],
    [-820, 780, 260],
    [-640, 1240, 250],
    [-920, -140, 260],
    [1120, 280, 220],
    [1140, 760, 240],
    [1120, 1220, 220],
    [1080, -160, 240],
    [-460, 1620, 260],
    [480, 1680, 220],
    [-860, 1980, 290],
    [1240, 2040, 260],
    [-380, -280, 220],
    [420, -240, 220],
    [-1120, 560, 280],
    [1260, 540, 240],
    [-580, 2420, 280],
    [540, 2460, 240],
  ];

  const trunkGeom = new THREE.CylinderGeometry(1.1, 2.0, 10, 6);
  const trunkMat = new THREE.MeshStandardMaterial({
    map: envTex.pineBarkMap,
    color: 0x7d624c,
    roughness: 0.95,
  });
  const foliageMat = new THREE.MeshStandardMaterial({
    map: envTex.pineFoliageMap,
    color: 0x4f7344,
    roughness: 0.9,
  });
  const tier1Geom = new THREE.ConeGeometry(9.6, 12.5, 7);
  const tier2Geom = new THREE.ConeGeometry(7.4, 11.2, 7);
  const tier3Geom = new THREE.ConeGeometry(5.0, 10.0, 7);

  const treeCount = 280;
  const trunkInst = new THREE.InstancedMesh(trunkGeom, trunkMat, treeCount);
  const tier1Inst = new THREE.InstancedMesh(tier1Geom, foliageMat, treeCount);
  const tier2Inst = new THREE.InstancedMesh(tier2Geom, foliageMat, treeCount);
  const tier3Inst = new THREE.InstancedMesh(tier3Geom, foliageMat, treeCount);

  let tIdx = 0;
  for (let g = 0; g < groves.length && tIdx < treeCount; g++) {
    const [gx, gz, radius] = groves[g];
    const perGrove = Math.ceil(treeCount / groves.length);
    for (let k = 0; k < perGrove && tIdx < treeCount; k++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.65) * radius;
      const x = gx + Math.cos(ang) * dist;
      const z = gz + Math.sin(ang) * dist;
      if (isInsideBase(x, z)) continue;
      const y = sampleY(x, z);
      if (y > 165) continue;

      const scl = 0.95 + rand() * 1.15;
      const rotY = rand() * Math.PI * 2;

      dummy.rotation.set(0, rotY, 0);
      dummy.scale.setScalar(scl);

      dummy.position.set(x, y + 5.0 * scl, z);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(tIdx, dummy.matrix);

      dummy.position.set(x, y + 12.2 * scl, z);
      dummy.updateMatrix();
      tier1Inst.setMatrixAt(tIdx, dummy.matrix);

      dummy.rotation.set(0, rotY + 0.5, 0);
      dummy.position.set(x, y + 18.8 * scl, z);
      dummy.updateMatrix();
      tier2Inst.setMatrixAt(tIdx, dummy.matrix);

      dummy.rotation.set(0, rotY + 1.0, 0);
      dummy.position.set(x, y + 24.8 * scl, z);
      dummy.updateMatrix();
      tier3Inst.setMatrixAt(tIdx, dummy.matrix);

      tIdx++;
    }
  }
  for (const inst of [trunkInst, tier1Inst, tier2Inst, tier3Inst]) {
    inst.count = tIdx;
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }
  void assets;

  // 3. 140 Organic Leafy Shrubs nestled around the forest groves & rocky foothills
  const shrubGeom = new THREE.IcosahedronGeometry(5.5, 1);
  const shrubMat = new THREE.MeshStandardMaterial({
    map: envTex.shrubMap,
    color: 0x708b5c,
    roughness: 0.92,
  });
  const shrubCount = 140;
  const shrubInst = new THREE.InstancedMesh(shrubGeom, shrubMat, shrubCount);
  let sIdx = 0;
  for (let i = 0; i < 360 && sIdx < shrubCount; i++) {
    const [gx, gz, radius] = groves[i % groves.length];
    const ang = rand() * Math.PI * 2;
    const dist = rand() * radius * 1.25;
    const x = gx + Math.cos(ang) * dist;
    const z = gz + Math.sin(ang) * dist;
    if (isInsideBase(x, z)) continue;
    const y = sampleY(x, z);
    if (y > 175) continue;

    const scl = 0.85 + rand() * 1.25;
    dummy.position.set(x, y + 2.2 * scl, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(scl * 1.45, scl * 0.68, scl * 1.45);
    dummy.updateMatrix();
    shrubInst.setMatrixAt(sIdx++, dummy.matrix);
  }
  shrubInst.count = sIdx;
  shrubInst.instanceMatrix.needsUpdate = true;
  group.add(shrubInst);

  return group;
}

/**
 * Builds an enemy military airbase in the combat valley (z: 260..1040) around the 6 TGT objectives:
 * main runway with markings & lights, taxiways, real GLB hangars, ATC tower, rusted fuel tanks,
 * barracks/warehouses, helipad, and perimeter access roads.
 */
function createEnemyMilitaryBase(
  sampleY: (x: number, z: number) => number,
  outColliders: THREE.Box3[],
  assets: AssetManager
): THREE.Group {
  const base = new THREE.Group();
  base.name = 'EnemyMilitaryAirbase';

  const registerSolid = (obj: THREE.Object3D): void => {
    obj.updateMatrixWorld(true);
    outColliders.push(new THREE.Box3().setFromObject(obj));
  };

  const baseY = Math.max(sampleY(0, 620), 0.4) + 0.6;

  const asphaltMat = new THREE.MeshStandardMaterial({ color: 0x30353b, roughness: 0.92, metalness: 0.05 });
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x676b66, roughness: 0.88, metalness: 0.08 });
  const hangarMat = new THREE.MeshStandardMaterial({ color: 0x4b5647, roughness: 0.72, metalness: 0.25 });
  const tankMat = new THREE.MeshStandardMaterial({ color: 0xb9bec2, roughness: 0.55, metalness: 0.35 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x1b3b54, roughness: 0.2, metalness: 0.85 });
  const stripeMat = new THREE.MeshBasicMaterial({ color: 0xeff3f7 });
  const yellowMat = new THREE.MeshBasicMaterial({ color: 0xf4c430 });
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xffe484 });
  const redBeaconMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });

  // 1. Main Runway (running N-S at x = 20, z = 280..960)
  const runway = new THREE.Mesh(new THREE.PlaneGeometry(46, 680), asphaltMat);
  runway.rotation.x = -Math.PI / 2;
  runway.position.set(20, baseY, 620);
  base.add(runway);

  // Centerline dashes & threshold piano keys
  for (let z = 325; z <= 915; z += 42) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 18), stripeMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(20, baseY + 0.12, z);
    base.add(dash);
  }
  for (const endZ of [296, 944]) {
    for (const dx of [-16, -9, -2, 5, 12, 16]) {
      const key = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 16), stripeMat);
      key.rotation.x = -Math.PI / 2;
      key.position.set(20 + dx, baseY + 0.12, endZ);
      base.add(key);
    }
  }

  // Runway edge lights
  const lightGeom = new THREE.BoxGeometry(1.1, 1.4, 1.1);
  for (let z = 300; z <= 940; z += 64) {
    for (const side of [-25, 25]) {
      const l = new THREE.Mesh(lightGeom, lightMat);
      l.position.set(20 + side, baseY + 0.7, z);
      base.add(l);
    }
  }

  // 2. Apron / Tarmac Ramp & Connecting Taxiways
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(210, 260), concreteMat);
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(-135, baseY - 0.05, 560);
  base.add(apron);

  for (const tz of [450, 670]) {
    const taxi = new THREE.Mesh(new THREE.PlaneGeometry(80, 22), asphaltMat);
    taxi.rotation.x = -Math.PI / 2;
    taxi.position.set(-28, baseY - 0.02, tz);
    base.add(taxi);
  }

  // Helipad with yellow "H" marking
  const heliPad = new THREE.Mesh(new THREE.CylinderGeometry(22, 22, 0.4, 16), asphaltMat);
  heliPad.position.set(145, baseY, 520);
  base.add(heliPad);
  const hLeft = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 18), yellowMat);
  hLeft.rotation.x = -Math.PI / 2;
  hLeft.position.set(139, baseY + 0.28, 520);
  const hRight = hLeft.clone();
  hRight.position.x = 151;
  const hMid = new THREE.Mesh(new THREE.PlaneGeometry(14, 2.6), yellowMat);
  hMid.rotation.x = -Math.PI / 2;
  hMid.position.set(145, baseY + 0.28, 520);
  base.add(hLeft, hRight, hMid);

  // 3. Real 3D GLB Hangars along the apron & east pad (solid colliders!)
  const hangarSpecs: Array<{ key: 'aircraft_hangar' | 'airport_hangar'; x: number; z: number; rotY: number }> = [
    { key: 'aircraft_hangar', x: -205, z: 465, rotY: Math.PI / 2 },
    { key: 'airport_hangar', x: -205, z: 565, rotY: Math.PI / 2 },
    { key: 'aircraft_hangar', x: -205, z: 665, rotY: Math.PI / 2 },
    { key: 'airport_hangar', x: 165, z: 410, rotY: -Math.PI / 2 },
  ];
  for (const h of hangarSpecs) {
    const model = assets.getModel(h.key);
    const hy = sampleY(h.x, h.z);
    if (model) {
      model.position.set(h.x, Math.max(hy, baseY - 0.5), h.z);
      model.rotation.y = h.rotY;
      base.add(model);
      registerSolid(model);
    } else {
      const fallback = new THREE.Mesh(new THREE.BoxGeometry(40, 14, 34), hangarMat);
      fallback.position.set(h.x, baseY + 7, h.z);
      base.add(fallback);
      registerSolid(fallback);
    }
  }

  // 4. Real 3D Air Traffic Control (ATC) Tower GLB (solid collider!)
  const towerX = 118;
  const towerZ = 625;
  const towerY = sampleY(towerX, towerZ);
  const atcModel = assets.getModel('atc_tower');
  if (atcModel) {
    atcModel.position.set(towerX, Math.max(towerY, baseY - 0.5), towerZ);
    atcModel.rotation.y = -Math.PI / 2;
    base.add(atcModel);
    registerSolid(atcModel);
  } else {
    const towerShaft = new THREE.Mesh(new THREE.BoxGeometry(14, 34, 14), concreteMat);
    towerShaft.position.set(towerX, towerY + 17, towerZ);
    const towerCab = new THREE.Mesh(new THREE.CylinderGeometry(11, 8.5, 9, 8), glassMat);
    towerCab.position.set(towerX, towerY + 37, towerZ);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.4, 8, 8), redBeaconMat);
    beacon.position.set(towerX, towerY + 46, towerZ);
    base.add(towerShaft, towerCab, beacon);
    registerSolid(towerShaft);
    registerSolid(towerCab);
  }

  // 5. Fuel Depot silos are now spawned as real destructible chain-exploding FUEL_TANK GroundTargets in Level01.build()
  void tankMat;

  // 6. Military Barracks & Supply Warehouses (solid colliders!)
  const bldgConfigs = [
    { x: -165, z: 770, w: 46, h: 11, d: 20 },
    { x: -165, z: 812, w: 46, h: 11, d: 20 },
    { x: 150, z: 390, w: 54, h: 14, d: 26 },
    { x: 230, z: 420, w: 38, h: 10, d: 22 },
  ];
  for (const b of bldgConfigs) {
    const by = sampleY(b.x, b.z);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), concreteMat);
    mesh.position.set(b.x, by + b.h / 2, b.z);
    base.add(mesh);
    registerSolid(mesh);
  }

  // 7. Perimeter Access Road connecting base to outer bunkers/radars
  const roadNS = new THREE.Mesh(new THREE.PlaneGeometry(14, 620), asphaltMat);
  roadNS.rotation.x = -Math.PI / 2;
  roadNS.position.set(-290, baseY - 0.1, 610);
  const roadEW = new THREE.Mesh(new THREE.PlaneGeometry(660, 14), asphaltMat);
  roadEW.rotation.x = -Math.PI / 2;
  roadEW.position.set(20, baseY - 0.1, 410);
  base.add(roadNS, roadEW);

  return base;
}

function createFallbackEnemyJet(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 0.9, 9.5),
    new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.5 })
  );
  const wing = new THREE.Mesh(
    new THREE.BoxGeometry(11, 0.2, 3),
    new THREE.MeshStandardMaterial({ color: 0xd93829, roughness: 0.5 })
  );
  g.add(body, wing);
  return g;
}
