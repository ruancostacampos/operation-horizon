import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { AssetManager, type AircraftModelKey, type TerrainTextures } from '../core/AssetManager';
import { EnemyJet } from '../entities/EnemyJet';
import { GroundTarget, GroundTargetType, createGroundTargetFallbackMesh } from '../entities/GroundTarget';
import { Entity } from '../entities/Entity';

export interface LevelData {
  terrainObjects: THREE.Object3D[];
  structureColliders: THREE.Box3[];
  enemies: Entity[];
  enemyJets: EnemyJet[];
  groundTargets: GroundTarget[];
  playerStart: THREE.Vector3;
  levelGroup: THREE.Group;
}

export class Level01 {
  public static build(
    scene: THREE.Scene,
    assets: AssetManager,
    enemyModelKey: AircraftModelKey = 'soviet_plane',
    renderer?: THREE.WebGLRenderer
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

    // 3. PBR Tiled Terrain with Diffuse + Normal Map
    const terrainObjects: THREE.Object3D[] = [];
    const terrainModel = assets.getModel('terrain_map');
    const envTex = assets.getTerrainTextures();
    if (terrainModel) {
      applyPBRTerrainMaterial(terrainModel, envTex);
      levelGroup.add(terrainModel);
      terrainObjects.push(terrainModel);
    } else {
      const fallbackTerrain = new THREE.Mesh(
        new THREE.PlaneGeometry(9000, 9000, 48, 48).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({
          map: envTex.map,
          normalMap: envTex.normalMap,
          roughness: 0.9,
        })
      );
      levelGroup.add(fallbackTerrain);
      terrainObjects.push(fallbackTerrain);
    }

    // Helper to sample exact terrain Y at (x, z)
    levelGroup.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const sampleTerrainY = (x: number, z: number): number => {
      raycaster.set(new THREE.Vector3(x, 1200, z), down);
      const hits = raycaster.intersectObjects(terrainObjects, true);
      return hits.length > 0 ? hits[0].point.y : 0;
    };

    // 4. Enemy Military Airbase Complex in the valley around the TGT objectives
    const structureColliders: THREE.Box3[] = [];
    levelGroup.add(createEnemyMilitaryBase(sampleTerrainY, structureColliders));

    // 5. Layered Volumetric-Shaded Cumulus Clouds (800m-2200m) + High Cirrus Layer (3800m)
    levelGroup.add(createSoftCumulusClouds());
    levelGroup.add(createHighCirrusLayer());

    // 6. Realistic Multi-Tier Pine Trees, Leafy Shrubs & Namaqualand Boulders outside the base perimeter
    levelGroup.add(createInstancedRocksAndFoliage(sampleTerrainY, envTex));

    // Spawn 4 Enemy Aircraft patrolling & hunting with authentic AC7 aircraft designations
    const enemyJets: EnemyJet[] = [];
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
      const jet = new EnemyJet({
        name: cfg.name,
        mesh,
        patrolCenter: cfg.center,
        patrolRadius: cfg.radius,
        patrolAltitude: cfg.alt,
        initialAngle: cfg.angle,
      });
      enemyJets.push(jet);
    }

    // Spawn 6 Ground Targets (TGT): 2 Bunkers, 2 Radars, 2 SAM sites
    const groundTargets: GroundTarget[] = [];
    const groundConfigs: Array<{ name: string; type: GroundTargetType; x: number; z: number }> = [
      { name: 'BUNKER-1', type: 'BUNKER', x: -340, z: 320 },
      { name: 'BUNKER-2', type: 'BUNKER', x: 360, z: 480 },
      { name: 'RADAR-1', type: 'RADAR', x: -580, z: 760 },
      { name: 'RADAR-2', type: 'RADAR', x: 540, z: 860 },
      { name: 'SAM-1', type: 'SAM', x: -120, z: 680 },
      { name: 'SAM-2', type: 'SAM', x: 180, z: 980 },
    ];

    for (const cfg of groundConfigs) {
      const mesh = createGroundTargetFallbackMesh(cfg.type);
      const y = sampleTerrainY(cfg.x, cfg.z);
      levelGroup.add(mesh);
      const gt = new GroundTarget({
        name: cfg.name,
        targetType: cfg.type,
        mesh,
        position: new THREE.Vector3(cfg.x, y, cfg.z),
      });
      groundTargets.push(gt);
    }

    scene.add(levelGroup);

    return {
      terrainObjects,
      structureColliders,
      enemies: [...enemyJets, ...groundTargets],
      enemyJets,
      groundTargets,
      playerStart: new THREE.Vector3(0, 380, -1350),
      levelGroup,
    };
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

  const formationCount = 20;
  for (let f = 0; f < formationCount; f++) {
    const angle = (f / formationCount) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    const dist = 900 + rand() * 3600;
    const centerAlt = 850 + rand() * 1350;
    const cx = Math.cos(angle) * dist;
    const cz = Math.sin(angle) * dist;

    const puffCount = 8 + Math.floor(rand() * 6);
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

function applyPBRTerrainMaterial(terrainModel: THREE.Group, tex: TerrainTextures): void {
  const valleyTint = new THREE.Color(0xb2c496);
  const hillTint = new THREE.Color(0xc9bd9f);
  const rockTint = new THREE.Color(0xcfc4b2);
  const snowTint = new THREE.Color(0xffffff);
  const tmp = new THREE.Color();

  terrainModel.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    const pos = geom.attributes.position;
    if (!pos) return;

    const uvs = new Float32Array(pos.count * 2);
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);

      uvs[i * 2] = (x + 4500) / 9000;
      uvs[i * 2 + 1] = (z + 4500) / 9000;

      if (y < 40) {
        tmp.lerpColors(valleyTint, hillTint, y / 40);
      } else if (y < 155) {
        tmp.lerpColors(hillTint, rockTint, (y - 40) / 115);
      } else if (y < 275) {
        tmp.lerpColors(rockTint, snowTint, (y - 155) / 120);
      } else {
        tmp.copy(snowTint);
      }

      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeVertexNormals();

    obj.material = new THREE.MeshStandardMaterial({
      map: tex.map,
      normalMap: tex.normalMap,
      normalScale: new THREE.Vector2(1.2, 1.2),
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.04,
    });
  });
}

function createInstancedRocksAndFoliage(
  sampleY: (x: number, z: number) => number,
  envTex: TerrainTextures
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

  // 2. 160 Multi-Tiered Pine Trees textured with the user's real pine bark & pine twig 1K maps
  const trunkGeom = new THREE.CylinderGeometry(0.9, 1.7, 9, 6);
  const trunkMat = new THREE.MeshStandardMaterial({
    map: envTex.pineBarkMap,
    color: 0x8b6c52,
    roughness: 0.95,
  });

  const foliageMat = new THREE.MeshStandardMaterial({
    map: envTex.pineFoliageMap,
    color: 0x739c67,
    roughness: 0.88,
  });
  const tier1Geom = new THREE.ConeGeometry(8.2, 11, 7);
  const tier2Geom = new THREE.ConeGeometry(6.4, 10, 7);
  const tier3Geom = new THREE.ConeGeometry(4.4, 9, 7);

  const treeCount = 160;
  const trunkInst = new THREE.InstancedMesh(trunkGeom, trunkMat, treeCount);
  const tier1Inst = new THREE.InstancedMesh(tier1Geom, foliageMat, treeCount);
  const tier2Inst = new THREE.InstancedMesh(tier2Geom, foliageMat, treeCount);
  const tier3Inst = new THREE.InstancedMesh(tier3Geom, foliageMat, treeCount);

  let tIdx = 0;
  for (let i = 0; i < 450 && tIdx < treeCount; i++) {
    const x = (rand() - 0.5) * 2900;
    const z = rand() * 2800 - 1100;
    if (isInsideBase(x, z)) continue;
    const y = sampleY(x, z);
    if (y > 110) continue;

    const scl = 0.72 + rand() * 0.95;
    const rotY = rand() * Math.PI * 2;

    dummy.rotation.set(0, rotY, 0);
    dummy.scale.setScalar(scl);

    dummy.position.set(x, y + 4.5 * scl, z);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(tIdx, dummy.matrix);

    dummy.position.set(x, y + 11.0 * scl, z);
    dummy.updateMatrix();
    tier1Inst.setMatrixAt(tIdx, dummy.matrix);

    dummy.rotation.set(0, rotY + 0.5, 0);
    dummy.position.set(x, y + 17.0 * scl, z);
    dummy.updateMatrix();
    tier2Inst.setMatrixAt(tIdx, dummy.matrix);

    dummy.rotation.set(0, rotY + 1.0, 0);
    dummy.position.set(x, y + 22.5 * scl, z);
    dummy.updateMatrix();
    tier3Inst.setMatrixAt(tIdx, dummy.matrix);

    tIdx++;
  }
  for (const inst of [trunkInst, tier1Inst, tier2Inst, tier3Inst]) {
    inst.count = tIdx;
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }

  // 3. 110 Organic Leafy Shrubs textured with the user's real searsia_burchellii 1K map
  const shrubGeom = new THREE.IcosahedronGeometry(4.5, 1);
  const shrubMat = new THREE.MeshStandardMaterial({
    map: envTex.shrubMap,
    color: 0x87a86e,
    roughness: 0.9,
  });
  const shrubCount = 110;
  const shrubInst = new THREE.InstancedMesh(shrubGeom, shrubMat, shrubCount);
  let sIdx = 0;
  for (let i = 0; i < 320 && sIdx < shrubCount; i++) {
    const x = (rand() - 0.5) * 2700;
    const z = rand() * 2600 - 1050;
    if (isInsideBase(x, z)) continue;
    const y = sampleY(x, z);
    if (y > 130) continue;

    const scl = 0.7 + rand() * 1.1;
    dummy.position.set(x, y + 2.0 * scl, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(scl * 1.35, scl * 0.72, scl * 1.35);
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
 * main runway with markings & lights, taxiways, arched aircraft hangars, ATC tower, fuel tanks,
 * barracks/warehouses, helipad, and perimeter watchtowers.
 */
function createEnemyMilitaryBase(
  sampleY: (x: number, z: number) => number,
  outColliders: THREE.Box3[]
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

  // 3. Arched Military Hangars along the apron (solid colliders!)
  const hangarArchGeom = new THREE.CylinderGeometry(20, 20, 44, 12, 1, false, 0, Math.PI);
  hangarArchGeom.rotateZ(Math.PI / 2);
  for (const hz of [465, 560, 655]) {
    const hangar = new THREE.Mesh(hangarArchGeom, hangarMat);
    hangar.position.set(-205, baseY, hz);
    base.add(hangar);
    registerSolid(hangar);

    const door = new THREE.Mesh(new THREE.BoxGeometry(2, 15, 28), asphaltMat);
    door.position.set(-184, baseY + 7.5, hz);
    base.add(door);
  }

  // 4. Air Traffic Control (ATC) Tower (solid collider!)
  const towerX = 120;
  const towerZ = 630;
  const towerY = sampleY(towerX, towerZ);
  const towerGroup = new THREE.Group();
  const towerShaft = new THREE.Mesh(new THREE.BoxGeometry(14, 34, 14), concreteMat);
  towerShaft.position.set(towerX, towerY + 17, towerZ);
  const towerCab = new THREE.Mesh(new THREE.CylinderGeometry(11, 8.5, 9, 8), glassMat);
  towerCab.position.set(towerX, towerY + 37, towerZ);
  const towerRoof = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 11.5, 2.5, 8), concreteMat);
  towerRoof.position.set(towerX, towerY + 42.5, towerZ);
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.7, 14, 5), tankMat);
  antenna.position.set(towerX, towerY + 50, towerZ);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.4, 8, 8), redBeaconMat);
  beacon.position.set(towerX, towerY + 57.5, towerZ);
  towerGroup.add(towerShaft, towerCab, towerRoof, antenna, beacon);
  base.add(towerGroup);
  registerSolid(towerShaft);
  registerSolid(towerCab);

  // 5. Fuel Storage Depot (solid cylindrical silos!)
  const tankGeom = new THREE.CylinderGeometry(11, 11, 16, 12);
  for (const [fx, fz] of [
    [165, 720],
    [198, 720],
    [165, 756],
    [198, 756],
  ]) {
    const fy = sampleY(fx, fz);
    const silo = new THREE.Mesh(tankGeom, tankMat);
    silo.position.set(fx, fy + 8, fz);
    base.add(silo);
    registerSolid(silo);
  }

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
