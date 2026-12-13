import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { AssetManager, type AircraftModelKey } from '../core/AssetManager';
import { EnemyJet } from '../entities/EnemyJet';
import { GroundTarget } from '../entities/GroundTarget';
import type { LevelData } from './Level01';

export const LEVEL02_MUSIC_TENSION = 'audio/music/mission02_tension.ogg';
export const LEVEL02_MUSIC_CLIMAX = 'audio/music/mission02_climax.ogg';

export interface CarrierStrikeHandle {
  hullGroup: THREE.Group;
  velocity: THREE.Vector3;
  bridgeTarget: GroundTarget;
  samDeckTarget: GroundTarget;
  flightDeckTarget: GroundTarget;
  sinking: boolean;
  sinkElapsed: number;
  explosionTimer: number;
}

export class Level02 {
  public static build(
    scene: THREE.Scene,
    assets: AssetManager,
    renderer?: THREE.WebGLRenderer
  ): LevelData {
    const levelGroup = new THREE.Group();
    levelGroup.name = 'Level02Root';

    // 1. Overcast Late-Afternoon Sky + PMREM reflections
    const sunDir = new THREE.Vector3();
    const sky = createOvercastOceanSky(sunDir);
    levelGroup.add(sky);

    if (renderer) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new THREE.Scene();
      const envSky = createOvercastOceanSky(new THREE.Vector3());
      envScene.add(envSky);
      const envRT = pmrem.fromScene(envScene, 0.05);
      scene.environment = envRT.texture;
      pmrem.dispose();
    }

    // Warm afternoon maritime haze (blends seamlessly with sunset horizon)
    scene.background = null;
    scene.fog = new THREE.FogExp2(0x8a959c, 0.00011);

    // 2. Golden late-afternoon lighting (matching low-horizon sun)
    const hemiLight = new THREE.HemisphereLight(0x9ab3c7, 0x2a241c, 0.78);
    levelGroup.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffcb8c, 1.85);
    sunLight.position.copy(sunDir).multiplyScalar(4200);
    levelGroup.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0x6c94b8, 0.52);
    rimLight.position.copy(sunDir).multiplyScalar(-2600).setY(1200);
    levelGroup.add(rimLight);

    // 3. High-Performance GLSL Shader Ocean (inspired by Three.js webgl_shaders_ocean) at y = 0
    const { oceanMesh, uniforms: oceanUniforms } = createShaderOcean(sunDir);
    levelGroup.add(oceanMesh);
    const terrainObjects: THREE.Object3D[] = [oceanMesh];

    // 4. Three Low Natural Rocky Islets (spatial speed/altitude references, no ocean lighthouses)
    const structureColliders: THREE.Box3[] = [];
    const islandSpecs = [
      { x: -1650, z: 1650, radius: 210, height: 42 },
      { x: 1850, z: 320, radius: 240, height: 48 },
      { x: -1400, z: -2150, radius: 225, height: 44 },
    ];
    for (const spec of islandSpecs) {
      const island = createRockyIsland(spec, structureColliders);
      levelGroup.add(island);
      terrainObjects.push(island);
    }

    // 5. Navigable Cloud Layer between 900m and 1400m altitude + high thin overcast deck
    const cloudGroup = createNavigableCloudLayer();
    levelGroup.add(cloudGroup);

    // 6. Act 1 — Naval Assault Fleet (moving East at 18 m/s)
    const fleetVelocity = new THREE.Vector3(18, 0, 0);
    const groundTargets: GroundTarget[] = [];

    // 3x CARGO_SHIP (TGT, HP: 150) in staggered convoy formation
    const cargoSpawns = [
      { name: 'CARGO-1', pos: new THREE.Vector3(-1200, 0, 520) },
      { name: 'CARGO-2', pos: new THREE.Vector3(-820, 0, 180) },
      { name: 'CARGO-3', pos: new THREE.Vector3(-1260, 0, -170) },
    ];
    for (const c of cargoSpawns) {
      const vesselMesh = buildCargoShipMesh(assets);
      const gt = new GroundTarget({
        name: c.name,
        targetType: 'CARGO_SHIP',
        mesh: vesselMesh,
        position: c.pos,
        maxHp: 150,
        hitRadius: 42,
        isPriorityTarget: true,
        scoreValue: 450,
        moveVelocity: fleetVelocity,
      });
      levelGroup.add(vesselMesh);
      groundTargets.push(gt);
    }

    // 2x FRIGATE (TGT, HP: 250, SAM every 14s if player < 2500m & alt >= 60m)
    const frigateSpawns = [
      { name: 'FRIGATE-1', pos: new THREE.Vector3(-420, 0, 480) },
      { name: 'FRIGATE-2', pos: new THREE.Vector3(-480, 0, -210) },
    ];
    for (const f of frigateSpawns) {
      const vesselMesh = buildFrigateMesh(assets);
      const gt = new GroundTarget({
        name: f.name,
        targetType: 'FRIGATE',
        mesh: vesselMesh,
        position: f.pos,
        maxHp: 250,
        hitRadius: 32,
        isPriorityTarget: true,
        scoreValue: 650,
        moveVelocity: fleetVelocity,
        samRange: 2500,
        samInterval: 14.0,
        samMinTargetAlt: 60,
      });
      levelGroup.add(vesselMesh);
      groundTargets.push(gt);
    }

    const enemyJets: EnemyJet[] = [];
    const updateEnvironment = (_dt: number, elapsed: number): void => {
      oceanUniforms.uTime.value = elapsed;
    };

    scene.add(levelGroup);

    return {
      missionId: 'mission_02',
      terrainObjects,
      structureColliders,
      enemies: [...enemyJets, ...groundTargets],
      enemyJets,
      groundTargets,
      // Spawn at (0, 900, 4500) facing North (-Z)
      playerStart: new THREE.Vector3(0, 900, 4500),
      playerStartYaw: Math.PI,
      playerInitialThrottle: 0.68,
      levelGroup,
      getTerrainHeight: () => 0,
      updateEnvironment,
      cloudLayerBand: { minY: 900, maxY: 1400 },
      seaSkimAltitude: 60,
    };
  }

  /**
   * Act 2 ("CLOUD_DOGFIGHT"): Spawns 4 enemy fighters (VIPER-1 to VIPER-4)
   * scrambling from the North through the cloud layer at y = 1150m.
   */
  public static spawnAct2CloudDogfight(
    level: LevelData,
    assets: AssetManager,
    enemyModelKey: AircraftModelKey,
    playerPos: THREE.Vector3
  ): EnemyJet[] {
    const spawned: EnemyJet[] = [];
    const baseZ = Math.min(playerPos.z - 2200, -1400);
    const configs = [
      { name: 'SU-27 VIPER-1', x: -520, y: 1120, z: baseZ - 120, angle: 0.4 },
      { name: 'SU-27 VIPER-2', x: -160, y: 1180, z: baseZ - 260, angle: 1.9 },
      { name: 'SU-27 VIPER-3', x: 220, y: 1150, z: baseZ - 180, angle: 3.5 },
      { name: 'SU-27 VIPER-4', x: 560, y: 1210, z: baseZ - 320, angle: 5.0 },
    ];

    for (const cfg of configs) {
      const mesh =
        assets.getModel('su27_flanker') ??
        assets.getModel('mig21_bison') ??
        assets.getModel(enemyModelKey) ??
        assets.getModel('enemy_jet') ??
        createFallbackJet();
      const jet = new EnemyJet({
        name: cfg.name,
        mesh,
        patrolCenter: new THREE.Vector3(playerPos.x, 0, Math.min(playerPos.z - 600, 0)),
        patrolRadius: 1100,
        patrolAltitude: cfg.y,
        initialAngle: cfg.angle,
        aiProfile: 'standard',
        maxHp: 70,
        scoreValue: 600,
        isPriorityTarget: true,
        startPosition: new THREE.Vector3(cfg.x, cfg.y, cfg.z),
      });
      level.levelGroup.add(mesh);
      level.enemyJets.push(jet);
      level.enemies.push(jet);
      spawned.push(jet);
    }

    return spawned;
  }

  /**
   * Act 3 ("CARRIER_STRIKE"): Spawns command carrier CVN-01 LEVIATHAN (HP total 500)
   * with 3 attached TGT modules: BRIDGE (150), SAM_DECK (150), FLIGHT_DECK (200).
   */
  public static spawnAct3CarrierStrike(
    level: LevelData,
    assets: AssetManager,
    playerPos: THREE.Vector3
  ): CarrierStrikeHandle {
    // Keep carrier well inside the central combat zone so the player always has >6km of clear airspace around it
    const targetZ = playerPos.z > 0 ? playerPos.z - 2200 : playerPos.z + 2200;
    const startPos = new THREE.Vector3(
      THREE.MathUtils.clamp(playerPos.x - 450, -1600, 800),
      0,
      THREE.MathUtils.clamp(targetZ, -2200, 1800)
    );
    const velocity = new THREE.Vector3(12, 0, 0);

    const hullGroup = buildCarrierHullMesh(assets);
    hullGroup.position.copy(startPos);
    level.levelGroup.add(hullGroup);

    // Sub-target 1: BRIDGE (Command Island, HP 150)
    const bridgeMarker = createCarrierModuleAnchor(0xff5a3c);
    const bridgeTarget = new GroundTarget({
      name: 'CVN-01 BRIDGE',
      targetType: 'CARRIER_BRIDGE',
      mesh: bridgeMarker,
      position: startPos.clone().add(new THREE.Vector3(-42, 34, 24)),
      maxHp: 150,
      hitRadius: 28,
      isPriorityTarget: true,
      scoreValue: 1000,
      moveVelocity: velocity,
    });
    level.levelGroup.add(bridgeMarker);
    level.groundTargets.push(bridgeTarget);
    level.enemies.push(bridgeTarget);

    // Sub-target 2: SAM_DECK (Phalanx/SAM defense sponson, HP 150)
    const samMarker = createCarrierSamDeckMesh(assets);
    const samDeckTarget = new GroundTarget({
      name: 'CVN-01 SAM DECK',
      targetType: 'CARRIER_SAM',
      mesh: samMarker,
      position: startPos.clone().add(new THREE.Vector3(68, 22, -26)),
      maxHp: 150,
      hitRadius: 28,
      isPriorityTarget: true,
      scoreValue: 1000,
      moveVelocity: velocity,
      samRange: 2500,
      samInterval: 14.0,
      samMinTargetAlt: 60,
    });
    level.levelGroup.add(samMarker);
    level.groundTargets.push(samDeckTarget);
    level.enemies.push(samDeckTarget);

    // Sub-target 3: FLIGHT_DECK (Main catapult flight deck, HP 200)
    const deckMarker = createCarrierModuleAnchor(0xffb830);
    const flightDeckTarget = new GroundTarget({
      name: 'CVN-01 FLIGHT DECK',
      targetType: 'CARRIER_DECK',
      mesh: deckMarker,
      position: startPos.clone().add(new THREE.Vector3(18, 21, 0)),
      maxHp: 200,
      hitRadius: 46,
      isPriorityTarget: true,
      scoreValue: 1500,
      moveVelocity: velocity,
    });
    level.levelGroup.add(deckMarker);
    level.groundTargets.push(flightDeckTarget);
    level.enemies.push(flightDeckTarget);

    return {
      hullGroup,
      velocity,
      bridgeTarget,
      samDeckTarget,
      flightDeckTarget,
      sinking: false,
      sinkElapsed: 0,
      explosionTimer: 0,
    };
  }

  /**
   * Launches 1 escort fighter from CVN-01 LEVIATHAN's flight deck.
   */
  public static spawnCarrierEscort(
    level: LevelData,
    assets: AssetManager,
    enemyModelKey: AircraftModelKey,
    carrierPos: THREE.Vector3,
    escortNumber: number
  ): EnemyJet {
    const mesh =
      assets.getModel('su27_flanker') ??
      assets.getModel('mig21_bison') ??
      assets.getModel(enemyModelKey) ??
      assets.getModel('enemy_jet') ??
      createFallbackJet();
    const launchPos = carrierPos.clone().add(new THREE.Vector3(90, 85, 0));
    const jet = new EnemyJet({
      name: `SU-27 ESCORT-${escortNumber}`,
      mesh,
      patrolCenter: carrierPos.clone(),
      patrolRadius: 1050,
      patrolAltitude: 650,
      initialAngle: Math.random() * Math.PI * 2,
      aiProfile: 'standard',
      maxHp: 65,
      scoreValue: 550,
      isPriorityTarget: false,
      startPosition: launchPos,
    });
    level.levelGroup.add(mesh);
    level.enemyJets.push(jet);
    level.enemies.push(jet);
    return jet;
  }
}

function createOvercastOceanSky(outSunDir: THREE.Vector3): Sky {
  const sky = new Sky();
  sky.scale.setScalar(42000);

  const uniforms = sky.material.uniforms;
  uniforms['turbidity'].value = 8.5;
  uniforms['rayleigh'].value = 2.6;
  uniforms['mieCoefficient'].value = 0.006;
  uniforms['mieDirectionalG'].value = 0.86;

  // Golden late-afternoon sun ahead-left on the northern horizon (creates a shimmering sun path on the waves)
  const phi = THREE.MathUtils.degToRad(90 - 5.5);
  const theta = THREE.MathUtils.degToRad(192);
  outSunDir.setFromSphericalCoords(1, phi, theta);
  uniforms['sunPosition'].value.copy(outSunDir);

  return sky;
}

function createShaderOcean(sunDir: THREE.Vector3): {
  oceanMesh: THREE.Mesh;
  uniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uSunsetGlow: { value: THREE.Color };
    uDeepColor: { value: THREE.Color };
    uShallowColor: { value: THREE.Color };
    uSkyHorizon: { value: THREE.Color };
    uSkyZenith: { value: THREE.Color };
  };
} {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
    uSunColor: { value: new THREE.Color('#ffe0a8') },
    uSunsetGlow: { value: new THREE.Color('#e89954') },
    uDeepColor: { value: new THREE.Color('#072230') },
    uShallowColor: { value: new THREE.Color('#144759') },
    uSkyHorizon: { value: new THREE.Color('#9aa6ad') },
    uSkyZenith: { value: new THREE.Color('#2f536e') },
  };

  const oceanMat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSunsetGlow;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyZenith;

      varying vec3 vWorldPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      // Dynamic multi-octave ocean swells with stretched crests (inspired by Three.js webgl_shaders_ocean)
      float waveHeight(vec2 xz, float t, float detailFade) {
        const mat2 rot1 = mat2(0.80, -0.60, 0.60, 0.80);
        const mat2 rot2 = mat2(0.54,  0.84, -0.84, 0.54);

        // Broad rolling ocean swells
        vec2 p0 = vec2(xz.x * 0.0024, xz.y * 0.0052) + vec2(t * 0.18, t * 0.12);
        float h = noise2D(p0) * 1.15;

        // Cross-swells for dynamic wave pockets
        vec2 p1 = (rot1 * xz) * vec2(0.0065, 0.0135) + vec2(-t * 0.34, t * 0.24);
        h += noise2D(p1) * 0.62;

        // Mid-frequency choppy waves
        vec2 p2 = (rot2 * xz) * 0.022 + vec2(t * 0.55, -t * 0.38);
        h += noise2D(p2) * 0.32 * detailFade;

        // Fine sparkling surface ripples
        vec2 p3 = (rot1 * rot2 * xz) * 0.062 + vec2(-t * 0.85, -t * 0.58);
        h += noise2D(p3) * 0.14 * detailFade * detailFade;

        return h;
      }

      void main() {
        vec3 toCam = cameraPosition - vWorldPos;
        float dist = length(toCam);
        vec3 V = toCam / max(dist, 0.001);
        vec3 viewDirHoriz = normalize(vec3(-V.x, 0.0, -V.z));
        vec3 sunDirHoriz = normalize(vec3(uSunDir.x, 0.0, uSunDir.z));
        float sunAlign = max(dot(viewDirHoriz, sunDirHoriz), 0.0);

        // Smooth distance-based detail attenuation (no moire at high altitude)
        float detailFade = clamp(1.0 - dist / 6200.0, 0.0, 1.0);
        float eps = mix(1.3, 10.5, clamp(dist / 4500.0, 0.0, 1.0));

        float hC = waveHeight(vWorldPos.xz, uTime, detailFade);
        float hX = waveHeight(vWorldPos.xz + vec2(eps, 0.0), uTime, detailFade);
        float hZ = waveHeight(vWorldPos.xz + vec2(0.0, eps), uTime, detailFade);

        float normalStrength = mix(0.28, 0.92, detailFade);
        vec3 N = normalize(vec3((hC - hX) * normalStrength, 1.0, (hC - hZ) * normalStrength));

        // Schlick Fresnel reflection (rich grazing reflections like Three.js Water)
        float NdotV = max(dot(N, V), 0.0);
        float fresnel = 0.05 + 0.95 * pow(1.0 - NdotV, 3.8);

        // Dynamic horizon color matching the afternoon sunset sky in every direction
        vec3 horizonTint = mix(uSkyHorizon, uSunsetGlow, pow(sunAlign, 2.2) * 0.82);
        horizonTint += uSunColor * pow(sunAlign, 8.0) * 0.45;

        // Reflected sky gradient
        vec3 R = reflect(-V, N);
        float skyGrad = clamp(R.y * 1.6, 0.0, 1.0);
        vec3 skyRefl = mix(horizonTint, uSkyZenith, pow(skyGrad, 0.58));

        // Warm golden reflection on wave faces toward the sun
        float sunReflBroad = pow(max(dot(R, uSunDir), 0.0), 5.0);
        skyRefl += uSunsetGlow * sunReflBroad * 0.55;

        // Deep ocean water body with subtle green-teal scatter in wave crests
        float crest = smoothstep(0.75, 1.85, hC);
        vec3 waterBody = mix(uDeepColor, uShallowColor, crest * 0.72 + (1.0 - NdotV) * 0.2);

        // Multi-layer solar glitter path across the waves (signature webgl_shaders_ocean look)
        vec3 H = normalize(uSunDir + V);
        float NdotH = max(dot(N, H), 0.0);
        float specCore = pow(NdotH, 260.0) * 2.4;
        float specMid  = pow(NdotH, 42.0)  * 0.68;
        float specWide = pow(NdotH, 10.0)  * 0.22;
        vec3 specular = uSunColor * (specCore + specMid) + uSunsetGlow * specWide;

        vec3 col = mix(waterBody, skyRefl, clamp(fresnel * 0.92, 0.0, 0.95)) + specular;

        // Seamless horizon haze blend (eliminates any hard dark ocean edge!)
        float horizonBlend = smoothstep(2600.0, 13500.0, dist);
        col = mix(col, horizonTint, horizonBlend * 0.92);

        // Soft circular outer fade before camera far plane so ocean melts invisibly into Sky
        float edgeAlpha = 1.0 - smoothstep(13500.0, 19500.0, dist);

        gl_FragColor = vec4(col, edgeAlpha);
      }
    `,
    depthWrite: true,
  });

  // Huge circular ocean disc (zero square corners!)
  const oceanGeom = new THREE.CircleGeometry(21000, 64).rotateX(-Math.PI / 2);
  const oceanMesh = new THREE.Mesh(oceanGeom, oceanMat);
  oceanMesh.position.y = 0;
  oceanMesh.name = 'OceanSurface';
  return { oceanMesh, uniforms };
}

function createRockyIsland(
  spec: { x: number; z: number; radius: number; height: number },
  structureColliders: THREE.Box3[]
): THREE.Group {
  const islandGroup = new THREE.Group();
  islandGroup.position.set(spec.x, 0, spec.z);

  // Sculpted volcanic rocky islet with dark basalt-moss shading
  const geom = new THREE.CylinderGeometry(spec.radius * 0.24, spec.radius, spec.height, 26, 7, false);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const shoreCol = new THREE.Color('#272d2f');
  const rockCol = new THREE.Color('#424844');
  const mossCol = new THREE.Color('#394637');
  const tmpCol = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const angle = Math.atan2(vz, vx);
    const radialNoise = 1 + Math.sin(angle * 3.0 + spec.x) * 0.16 + Math.cos(angle * 5.0 - spec.z) * 0.1;
    const hNorm = THREE.MathUtils.clamp((vy + spec.height * 0.5) / spec.height, 0, 1);
    const yJitter = hNorm > 0.12 && hNorm < 0.92 ? Math.sin(angle * 4 + vy * 0.15) * 3.5 : 0;
    pos.setXYZ(i, vx * radialNoise, vy + yJitter, vz * radialNoise);

    if (hNorm < 0.25) {
      tmpCol.copy(shoreCol).lerp(rockCol, hNorm / 0.25);
    } else {
      tmpCol.copy(rockCol).lerp(mossCol, (hNorm - 0.25) * 0.85);
    }
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();

  const rockMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.06,
  });
  const rockMesh = new THREE.Mesh(geom, rockMat);
  rockMesh.position.y = spec.height * 0.42;
  islandGroup.add(rockMesh);

  // Register collider box for the rocky islet
  islandGroup.updateMatrixWorld(true);
  const collider = new THREE.Box3().setFromCenterAndSize(
    new THREE.Vector3(spec.x, spec.height * 0.52, spec.z),
    new THREE.Vector3(spec.radius * 1.35, spec.height * 1.1, spec.radius * 1.35)
  );
  structureColliders.push(collider);

  return islandGroup;
}

function createNavigableCloudLayer(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'NavigableCloudDeck';

  // Soft fluffy cloud puff canvas texture with smooth alpha falloff
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const puffs = [
    { x: 128, y: 128, r: 102, a: 0.62 },
    { x: 88, y: 136, r: 74, a: 0.48 },
    { x: 168, y: 134, r: 78, a: 0.48 },
    { x: 128, y: 96, r: 68, a: 0.44 },
    { x: 108, y: 152, r: 64, a: 0.36 },
    { x: 152, y: 150, r: 62, a: 0.36 },
  ];
  for (const p of puffs) {
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
    grad.addColorStop(0, `rgba(255,255,255,${p.a})`);
    grad.addColorStop(0.5, `rgba(255,255,255,${p.a * 0.45})`);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const cloudTex = new THREE.CanvasTexture(canvas);
  cloudTex.colorSpace = THREE.SRGBColorSpace;

  const topColor = new THREE.Color('#dfe8f0');
  const baseColor = new THREE.Color('#6f8599');

  // 34 large cloud formations spread across the combat zone between y = 900m and y = 1400m
  let seed = 4217;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 34; i++) {
    const cx = (rand() - 0.5) * 9500;
    const cz = (rand() - 0.5) * 9500;
    const baseY = 930 + rand() * 390; // 930m - 1320m
    const puffCount = 5 + Math.floor(rand() * 4);

    for (let j = 0; j < puffCount; j++) {
      const hFrac = j / Math.max(1, puffCount - 1);
      const col = baseColor.clone().lerp(topColor, hFrac);
      const mat = new THREE.SpriteMaterial({
        map: cloudTex,
        color: col,
        transparent: true,
        opacity: 0.42 + hFrac * 0.16,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      const scaleW = 460 + rand() * 380;
      const scaleH = 190 + rand() * 140;
      sprite.scale.set(scaleW, scaleH, 1);
      sprite.position.set(
        cx + (rand() - 0.5) * 420,
        THREE.MathUtils.clamp(baseY + (hFrac - 0.35) * 220, 900, 1400),
        cz + (rand() - 0.5) * 420
      );
      group.add(sprite);
    }
  }

  return group;
}

let sharedWakeTexture: THREE.CanvasTexture | null = null;

function getSoftShipWakeTexture(): THREE.CanvasTexture {
  if (sharedWakeTexture) return sharedWakeTexture;
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Soft V-shaped foaming wake fading smoothly from bow (+X = right) to stern (-X = left)
  const gradX = ctx.createLinearGradient(w, 0, 0, 0);
  gradX.addColorStop(0.0, 'rgba(215, 235, 245, 0.55)');
  gradX.addColorStop(0.28, 'rgba(195, 222, 238, 0.36)');
  gradX.addColorStop(0.7, 'rgba(175, 210, 230, 0.14)');
  gradX.addColorStop(1.0, 'rgba(175, 210, 230, 0.0)');

  ctx.fillStyle = gradX;
  ctx.beginPath();
  ctx.moveTo(w, h * 0.4);
  ctx.lineTo(w, h * 0.6);
  ctx.lineTo(0, h * 0.95);
  ctx.lineTo(0, h * 0.05);
  ctx.closePath();
  ctx.fill();

  // Soft radial mask on top/bottom edges to remove any sharp line
  ctx.globalCompositeOperation = 'destination-in';
  const gradY = ctx.createLinearGradient(0, 0, 0, h);
  gradY.addColorStop(0.0, 'rgba(255,255,255,0)');
  gradY.addColorStop(0.22, 'rgba(255,255,255,0.85)');
  gradY.addColorStop(0.5, 'rgba(255,255,255,1)');
  gradY.addColorStop(0.78, 'rgba(255,255,255,0.85)');
  gradY.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradY;
  ctx.fillRect(0, 0, w, h);

  sharedWakeTexture = new THREE.CanvasTexture(canvas);
  sharedWakeTexture.colorSpace = THREE.SRGBColorSpace;
  return sharedWakeTexture;
}

function createShipWake(length: number, width: number): THREE.Mesh {
  const wake = new THREE.Mesh(
    new THREE.PlaneGeometry(length, width).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: getSoftShipWakeTexture(),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    })
  );
  // Trail behind the stern (-X since vessels sail East along +X)
  wake.position.set(-length * 0.56, 0.65, 0);
  return wake;
}

function buildCargoShipMesh(assets: AssetManager): THREE.Group {
  const group = new THREE.Group();
  const model = assets.getModel('cargo_ship');
  if (model) {
    group.add(model);
  } else {
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(128, 16, 26),
      new THREE.MeshStandardMaterial({ color: 0x5c362c, roughness: 0.8 })
    );
    hull.position.y = 7;
    const containers = new THREE.Mesh(
      new THREE.BoxGeometry(82, 12, 22),
      new THREE.MeshStandardMaterial({ color: 0x3b6e8c, roughness: 0.7 })
    );
    containers.position.set(10, 20, 0);
    const bridge = new THREE.Mesh(
      new THREE.BoxGeometry(18, 22, 20),
      new THREE.MeshStandardMaterial({ color: 0xd9dde0, roughness: 0.6 })
    );
    bridge.position.set(-40, 25, 0);
    group.add(hull, containers, bridge);
  }
  group.add(createShipWake(190, 24));
  return group;
}

function buildFrigateMesh(assets: AssetManager): THREE.Group {
  const group = new THREE.Group();
  const hullModel = assets.getModel('frigate_hull');
  if (hullModel) {
    group.add(hullModel);
  } else {
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(108, 12, 18),
      new THREE.MeshStandardMaterial({ color: 0x4b5863, roughness: 0.65, metalness: 0.35 })
    );
    hull.position.y = 5;
    group.add(hull);
  }

  // Naval combat superstructure + rotating radar mast + Phalanx CIWS / SAM turret
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x53626e, roughness: 0.6, metalness: 0.35 });
  const superstructure = new THREE.Mesh(new THREE.BoxGeometry(36, 12, 12), deckMat);
  superstructure.position.set(-4, 13, 0);
  group.add(superstructure);

  const radarPivot = new THREE.Group();
  radarPivot.name = 'radar_dish';
  radarPivot.position.set(-6, 22, 0);
  const dish = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 3.6, 11),
    new THREE.MeshStandardMaterial({ color: 0x9aa8b3, roughness: 0.5, metalness: 0.5 })
  );
  radarPivot.add(dish);
  group.add(radarPivot);

  const ciws = assets.getModel('phalanx_ciws');
  if (ciws) {
    ciws.position.set(24, 11, 0);
    group.add(ciws);
  }

  group.add(createShipWake(165, 18));
  return group;
}

function buildCarrierHullMesh(assets: AssetManager): THREE.Group {
  const group = new THREE.Group();
  const model = assets.getModel('aircraft_carrier');
  if (model) {
    group.add(model);
  } else {
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(310, 22, 68),
      new THREE.MeshStandardMaterial({ color: 0x444f59, roughness: 0.65, metalness: 0.35 })
    );
    hull.position.y = 10;
    const island = new THREE.Mesh(
      new THREE.BoxGeometry(36, 28, 18),
      new THREE.MeshStandardMaterial({ color: 0x5a6570, roughness: 0.6, metalness: 0.3 })
    );
    island.position.set(-42, 34, 24);
    group.add(hull, island);
  }
  group.add(createShipWake(360, 56));
  return group;
}

function createCarrierSamDeckMesh(assets: AssetManager): THREE.Group {
  const group = new THREE.Group();
  const ciws = assets.getModel('phalanx_ciws');
  if (ciws) {
    group.add(ciws);
  } else {
    const turret = new THREE.Mesh(
      new THREE.CylinderGeometry(4, 5, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0x62707d, roughness: 0.55, metalness: 0.45 })
    );
    group.add(turret);
  }
  return group;
}

function createCarrierModuleAnchor(glowColor: number): THREE.Group {
  const group = new THREE.Group();
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(2.2, 8, 8),
    new THREE.MeshBasicMaterial({ color: glowColor })
  );
  group.add(beacon);
  return group;
}

function createFallbackJet(): THREE.Group {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.ConeGeometry(2.4, 15, 6),
    new THREE.MeshStandardMaterial({ color: 0x66727d, roughness: 0.45, metalness: 0.55 })
  );
  body.rotation.x = Math.PI / 2;
  const wings = new THREE.Mesh(
    new THREE.BoxGeometry(14, 0.45, 4.5),
    new THREE.MeshStandardMaterial({ color: 0x4c5660, roughness: 0.5, metalness: 0.5 })
  );
  group.add(body, wings);
  return group;
}
