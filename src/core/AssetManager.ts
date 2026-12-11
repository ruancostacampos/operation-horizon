import * as THREE from 'three';
import { GLTFLoader, type GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export type ModelKey =
  | 'douglas_a26'
  | 'soviet_plane'
  | 'tupolev_tu95'
  | 'aim9_missile'
  | 'aim120_missile'
  | 'aircraft_hangar'
  | 'airport_hangar'
  | 'atc_tower'
  | 'rusted_tank'
  | 'iris_t_sam'
  | 'radar_truck'
  | 'player_jet'
  | 'enemy_jet'
  | 'sam_site'
  | 'terrain_map'
  | 'env_boulder'
  | 'env_pine'
  | 'env_shrub'
  | 'cargo_ship'
  | 'aircraft_carrier'
  | 'lighthouse'
  | 'phalanx_ciws'
  | 'frigate_hull';

export type AircraftModelKey = 'douglas_a26' | 'soviet_plane';

export interface TerrainTextures {
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  pineBarkMap: THREE.Texture | null;
  pineFoliageMap: THREE.Texture | null;
  shrubMap: THREE.Texture | null;
  boulderMap: THREE.Texture | null;
  boulderNormalMap: THREE.Texture | null;
}

const resolveAssetUrl = (path: string): string =>
  `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`;

const MODEL_PATHS: Record<ModelKey, string> = {
  douglas_a26: '/models/aircraft/douglas_a-26_invader.glb',
  soviet_plane: '/models/aircraft/wwii_soviet_plane_with_interior.glb',
  tupolev_tu95: '/models/aircraft/tupolev_tu-95_bear.glb',
  aim9_missile: '/models/weapons/aim-9_missile.glb',
  aim120_missile: '/models/weapons/aim-120_amraam_missile.glb',
  aircraft_hangar: '/models/structures/aircraft_hangar.glb',
  airport_hangar: '/models/structures/airport_hangar.glb',
  atc_tower: '/models/structures/air_traffic_control_tower.glb',
  rusted_tank: '/models/structures/rusted_tank_storage.glb',
  iris_t_sam: '/models/targets/iris_t_sam.glb',
  radar_truck: '/models/targets/renault_trm_radar_truck.glb',
  player_jet: '/models/aircraft/player_jet.glb',
  enemy_jet: '/models/aircraft/enemy_jet.glb',
  sam_site: '/models/targets/sam_site.glb',
  terrain_map: '/models/environment/terrain/terrain_map.glb',
  env_boulder: '/models/environment/boulder/namaqualand_boulder_02_1k.gltf',
  env_pine: '/models/environment/pine/pine_sapling_small_1k.gltf',
  env_shrub: '/models/environment/shrub/searsia_burchellii_1k.gltf',
  cargo_ship: '/models/naval/cargo_ship.glb',
  aircraft_carrier: '/models/naval/aircraft_carrier.glb',
  lighthouse: '/models/naval/lighthouse.glb',
  phalanx_ciws: '/models/naval/phalanx_ciws.glb',
  frigate_hull: '/models/naval/frigate_hull.glb',
};

interface SpecGlossExtension {
  diffuseFactor?: [number, number, number, number];
  diffuseTexture?: { index: number; texCoord?: number };
  glossinessFactor?: number;
}

function registerSpecGlossPlugin(loader: GLTFLoader): void {
  loader.register((parser: GLTFParser) => ({
    name: 'KHR_materials_pbrSpecularGlossiness',
    getMaterialType: () => THREE.MeshStandardMaterial,
    extendMaterialParams: async (materialIndex: number, materialParams: Record<string, unknown>) => {
      const materialDef = parser.json.materials?.[materialIndex];
      const ext = materialDef?.extensions?.KHR_materials_pbrSpecularGlossiness as
        | SpecGlossExtension
        | undefined;
      if (!ext) return;

      const pending: Promise<unknown>[] = [];

      if (Array.isArray(ext.diffuseFactor)) {
        const [r, g, b, a] = ext.diffuseFactor;
        materialParams.color = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
        materialParams.opacity = a ?? 1;
      }

      if (ext.diffuseTexture) {
        pending.push(
          parser.assignTexture(materialParams, 'map', ext.diffuseTexture, THREE.SRGBColorSpace)
        );
      }

      const gloss = typeof ext.glossinessFactor === 'number' ? ext.glossinessFactor : 0.4;
      materialParams.roughness = THREE.MathUtils.clamp(1.0 - gloss, 0.15, 0.95);
      materialParams.metalness = 0.28;

      await Promise.all(pending);
    },
  }));
}

export class AssetManager {
  private readonly loader = new GLTFLoader();
  private readonly texLoader = new THREE.TextureLoader();
  private readonly models = new Map<ModelKey, THREE.Group>();
  private navalLoadPromise: Promise<void> | null = null;
  private terrainTextures: TerrainTextures = {
    map: null,
    normalMap: null,
    roughnessMap: null,
    pineBarkMap: null,
    pineFoliageMap: null,
    shrubMap: null,
    boulderMap: null,
    boulderNormalMap: null,
  };

  constructor() {
    registerSpecGlossPlugin(this.loader);
  }

  public async preloadAll(onProgress?: (loaded: number, total: number, label: string) => void): Promise<void> {
    // Only preload game-ready models (skip 400k-600k tri raw scans to keep load fast and 60 FPS)
    const keysToLoad: ModelKey[] = [
      'douglas_a26',
      'soviet_plane',
      'tupolev_tu95',
      'aim9_missile',
      'aim120_missile',
      'aircraft_hangar',
      'airport_hangar',
      'atc_tower',
      'rusted_tank',
      'iris_t_sam',
      'radar_truck',
      'sam_site',
      'terrain_map',
    ];
    const totalTasks = keysToLoad.length + 1; // +1 for terrain PBR textures
    let completed = 0;

    const loadModels = keysToLoad.map(async (key) => {
      const url = resolveAssetUrl(MODEL_PATHS[key]);
      try {
        const gltf = await this.loader.loadAsync(url);
        gltf.scene.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = false;
            child.receiveShadow = false;
          }
        });

        let finalGroup: THREE.Group = gltf.scene;
        if (key === 'douglas_a26' || key === 'soviet_plane') {
          finalGroup = this.normalizeAircraft(gltf.scene, key);
        } else if (key === 'tupolev_tu95') {
          finalGroup = this.normalizeHeavyBomber(gltf.scene, 30);
        } else if (key === 'aim9_missile' || key === 'aim120_missile') {
          finalGroup = this.normalizeMissile(gltf.scene, key === 'aim120_missile' ? 3.2 : 2.8);
        } else if (key === 'aircraft_hangar') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 48, false);
        } else if (key === 'airport_hangar') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 56, false);
        } else if (key === 'atc_tower') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 46, true);
        } else if (key === 'rusted_tank') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 20, false);
        } else if (key === 'iris_t_sam') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 20, false);
        } else if (key === 'radar_truck') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 18, false);
        }

        this.models.set(key, finalGroup);
      } catch (err) {
        console.warn(`[AssetManager] Failed to load ${url}, using fallback:`, err);
      } finally {
        completed++;
        onProgress?.(completed, totalTasks, key);
      }
    });

    const loadTerrainTex = this.loadTerrainPBRTextures().finally(() => {
      completed++;
      onProgress?.(completed, totalTasks, 'terrain_textures');
    });

    await Promise.all([...loadModels, loadTerrainTex]);
  }

  /**
   * Loads Level 02 naval models on demand (or silently in the background) so initial
   * Hangar boot remains fast while ensuring full 3D fleet assets for Operation Iron Tide.
   */
  public preloadNavalModels(): Promise<void> {
    if (this.navalLoadPromise) return this.navalLoadPromise;
    const navalKeys: ModelKey[] = [
      'cargo_ship',
      'aircraft_carrier',
      'lighthouse',
      'phalanx_ciws',
      'frigate_hull',
    ];

    this.navalLoadPromise = Promise.all(
      navalKeys.map(async (key) => {
        if (this.models.has(key)) return;
        const url = resolveAssetUrl(MODEL_PATHS[key]);
        try {
          const gltf = await this.loader.loadAsync(url);
          gltf.scene.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.castShadow = false;
              child.receiveShadow = false;
            }
          });
          let finalGroup: THREE.Group = gltf.scene;
          if (key === 'cargo_ship') {
            finalGroup = this.normalizeNavalVessel(gltf.scene, 135);
          } else if (key === 'aircraft_carrier') {
            finalGroup = this.normalizeNavalVessel(gltf.scene, 320);
          } else if (key === 'frigate_hull') {
            finalGroup = this.normalizeNavalVessel(gltf.scene, 110);
          } else if (key === 'lighthouse') {
            finalGroup = this.normalizeGroundStructure(gltf.scene, 36, true);
          } else if (key === 'phalanx_ciws') {
            finalGroup = this.normalizeGroundStructure(gltf.scene, 11, true);
          }
          this.models.set(key, finalGroup);
        } catch (err) {
          console.warn(`[AssetManager] Failed to load naval model ${url}, using fallback:`, err);
        }
      })
    ).then(() => undefined);

    return this.navalLoadPromise;
  }

  /**
   * Normalizes a naval vessel so its longest horizontal axis aligns with +X (heading East),
   * centered on XZ and resting cleanly at the waterline (y = 0).
   */
  private normalizeNavalVessel(rawScene: THREE.Group, targetLength: number): THREE.Group {
    const wrapper = new THREE.Group();
    wrapper.add(rawScene);
    wrapper.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(rawScene);
    const size = box.getSize(new THREE.Vector3());
    const maxHoriz = Math.max(size.x, size.z, 0.001);
    const scale = targetLength / maxHoriz;
    rawScene.scale.setScalar(scale);

    // Orient bow along +X (Eastward heading) if the raw model's longest axis is Z
    if (size.z > size.x) {
      rawScene.rotation.y = Math.PI / 2;
    }

    wrapper.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(rawScene);
    const center = scaledBox.getCenter(new THREE.Vector3());
    rawScene.position.set(-center.x, -scaledBox.min.y - 1.2, -center.z);
    wrapper.updateMatrixWorld(true);
    return wrapper;
  }

  private async loadTerrainPBRTextures(): Promise<void> {
    const loadTex = async (
      url: string,
      isSRGB: boolean,
      repeat = 1
    ): Promise<THREE.Texture | null> => {
      try {
        const tex = await this.texLoader.loadAsync(resolveAssetUrl(url));
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        if (repeat > 1) tex.repeat.set(repeat, repeat);
        tex.anisotropy = 4;
        if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
      } catch {
        return null;
      }
    };

    const [map, normalMap, pineBarkMap, pineFoliageMap, shrubMap, boulderMap, boulderNormalMap] =
      await Promise.all([
        loadTex('/models/environment/terrain/textures/rocky_terrain_02_diff_1k.jpg', true, 48),
        loadTex('/models/environment/terrain/textures/rocky_terrain_02_nor_gl_1k.jpg', false, 48),
        loadTex('/models/environment/pine/textures/pine_sapling_small_bark_diff_1k.jpg', true, 2),
        loadTex('/models/environment/pine/textures/pine_sapling_small_twig_diff_1k.jpg', true, 3),
        loadTex('/models/environment/shrub/textures/searsia_burchellii_diff_1k.jpg', true, 2),
        loadTex('/models/environment/boulder/textures/namaqualand_boulder_02_diff_1k.jpg', true, 1),
        loadTex('/models/environment/boulder/textures/namaqualand_boulder_02_nor_gl_1k.jpg', false, 1),
      ]);

    this.terrainTextures = {
      map,
      normalMap,
      roughnessMap: null,
      pineBarkMap,
      pineFoliageMap,
      shrubMap,
      boulderMap,
      boulderNormalMap,
    };
  }

  public getTerrainTextures(): TerrainTextures {
    return this.terrainTextures;
  }

  private normalizeAircraft(rawScene: THREE.Group, key: AircraftModelKey): THREE.Group {
    if (key === 'soviet_plane') {
      return this.normalizeSovietPlane(rawScene);
    }

    this.extractA26Propellers(rawScene);

    rawScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rawScene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = 17.0 / maxDim;

    const inner = new THREE.Group();
    rawScene.position.sub(center);
    inner.add(rawScene);
    inner.scale.setScalar(scale);
    inner.rotation.y = Math.PI / 2;

    const wrapper = new THREE.Group();
    wrapper.name = 'normalized_douglas_a26';
    wrapper.add(inner);

    return wrapper;
  }

  private extractA26Propellers(rawScene: THREE.Group): void {
    rawScene.updateMatrixWorld(true);

    const leftHub = new THREE.Vector3(-5.68, 2.89, -0.72);
    const rightHub = new THREE.Vector3(-5.68, -2.89, -0.72);

    const leftPropGroup = new THREE.Group();
    leftPropGroup.name = 'a26_prop_left';
    leftPropGroup.position.copy(leftHub);
    leftPropGroup.userData.isPropeller = true;
    leftPropGroup.userData.propAxis = 'x';

    const rightPropGroup = new THREE.Group();
    rightPropGroup.name = 'a26_prop_right';
    rightPropGroup.position.copy(rightHub);
    rightPropGroup.userData.isPropeller = true;
    rightPropGroup.userData.propAxis = 'x';

    let propParent: THREE.Object3D | null = null;
    const meshesToInspect: THREE.Mesh[] = [];
    rawScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry?.index) {
        meshesToInspect.push(obj);
      }
    });

    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();

    for (const mesh of meshesToInspect) {
      mesh.updateMatrix();
      const geom = mesh.geometry;
      const pos = geom.attributes.position as THREE.BufferAttribute | undefined;
      const idx = geom.index;
      if (!pos || !idx) continue;

      const bodyIndices: number[] = [];
      const leftIndices: number[] = [];
      const rightIndices: number[] = [];

      const arr = idx.array;
      const m = mesh.matrix;
      let strippedWires = false;

      for (let i = 0; i < arr.length; i += 3) {
        const a = arr[i];
        const b = arr[i + 1];
        const c = arr[i + 2];

        // Apply mesh.matrix so quantized GLB coordinates map back to exact model meters!
        vA.fromBufferAttribute(pos, a).applyMatrix4(m);
        vB.fromBufferAttribute(pos, b).applyMatrix4(m);
        vC.fromBufferAttribute(pos, c).applyMatrix4(m);

        // Surgically strip long ultra-thin radio antenna wire triangles (8.63m & 3.17m long, ~2.8mm thin)
        const d1 = vA.distanceTo(vB);
        const d2 = vB.distanceTo(vC);
        const d3 = vC.distanceTo(vA);
        if (Math.max(d1, d2, d3) > 2.8 && Math.min(d1, d2, d3) < 0.012) {
          strippedWires = true;
          continue;
        }

        const cx = (vA.x + vB.x + vC.x) / 3;
        const cy = (vA.y + vB.y + vC.y) / 3;

        if (cx < -5.45 && cy > 1.1) {
          leftIndices.push(a, b, c);
        } else if (cx < -5.45 && cy < -1.1) {
          rightIndices.push(a, b, c);
        } else {
          bodyIndices.push(a, b, c);
        }
      }

      if (leftIndices.length === 0 && rightIndices.length === 0 && !strippedWires) continue;

      if (leftIndices.length > 0 || rightIndices.length > 0) {
        propParent = mesh.parent;
      }

      const newBodyGeom = geom.clone();
      newBodyGeom.setIndex(bodyIndices);
      mesh.geometry = newBodyGeom;

      const buildPropPart = (triIndices: number[], hub: THREE.Vector3): THREE.Mesh => {
        const subGeom = geom.clone();
        // De-quantize Int16/normalized position attribute to Float32Array so applyMatrix4 & translate never truncate!
        const srcPos = subGeom.attributes.position as THREE.BufferAttribute;
        const floatArr = new Float32Array(srcPos.count * 3);
        const tmp = new THREE.Vector3();
        for (let k = 0; k < srcPos.count; k++) {
          tmp.fromBufferAttribute(srcPos, k).applyMatrix4(m).sub(hub);
          floatArr[k * 3] = tmp.x;
          floatArr[k * 3 + 1] = tmp.y;
          floatArr[k * 3 + 2] = tmp.z;
        }
        subGeom.setAttribute('position', new THREE.BufferAttribute(floatArr, 3));
        subGeom.setIndex(triIndices);
        subGeom.computeBoundingBox();
        subGeom.computeBoundingSphere();
        const propMesh = new THREE.Mesh(subGeom, mesh.material);
        propMesh.castShadow = true;
        propMesh.receiveShadow = true;
        return propMesh;
      };

      if (leftIndices.length > 0) {
        leftPropGroup.add(buildPropPart(leftIndices, leftHub));
      }
      if (rightIndices.length > 0) {
        rightPropGroup.add(buildPropPart(rightIndices, rightHub));
      }
    }

    if (propParent) {
      propParent.add(leftPropGroup, rightPropGroup);
    }
  }

  private normalizeSovietPlane(rawScene: THREE.Group): THREE.Group {
    // Remove stray distant ground/prop node ('Plane'), antenna wires ('Cables'),
    // and oversized rigged pilot mesh ('metarig') which otherwise explode when cloned
    for (const removeName of ['Plane', 'metarig', 'Cables', 'Cables_Cables_0']) {
      const obj = rawScene.getObjectByName(removeName);
      if (obj) obj.removeFromParent();
    }
    const skinnedToRemove: THREE.Object3D[] = [];
    rawScene.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
        skinnedToRemove.push(obj);
      }
    });
    for (const sm of skinnedToRemove) {
      sm.removeFromParent();
    }

    const helixMesh = rawScene.getObjectByName('Helix_Helix_0');
    if (helixMesh instanceof THREE.Mesh && helixMesh.geometry) {
      helixMesh.geometry = helixMesh.geometry.clone();
      helixMesh.geometry.computeBoundingBox();
      const bbox = helixMesh.geometry.boundingBox;
      const posAttr = helixMesh.geometry.attributes.position as THREE.BufferAttribute | undefined;

      // For a 3-bladed propeller, AABB center is off-axis! Use the spinner-tip vertices
      // (z near min.z) to find the exact geometric shaft center so the propeller spins dead-straight.
      const propCenter = new THREE.Vector3();
      if (bbox && posAttr) {
        let tipX = 0;
        let tipY = 0;
        let tipCount = 0;
        const tipZCut = bbox.min.z + 0.35;
        for (let i = 0; i < posAttr.count; i++) {
          if (posAttr.getZ(i) < tipZCut) {
            tipX += posAttr.getX(i);
            tipY += posAttr.getY(i);
            tipCount++;
          }
        }
        if (tipCount > 0) {
          propCenter.set(tipX / tipCount, tipY / tipCount, (bbox.min.z + bbox.max.z) * 0.5);
        } else {
          bbox.getCenter(propCenter);
        }
      } else {
        bbox?.getCenter(propCenter);
      }

      helixMesh.geometry.translate(-propCenter.x, -propCenter.y, -propCenter.z);
      helixMesh.position.add(propCenter);
      helixMesh.userData.isPropeller = true;
      helixMesh.userData.propAxis = 'z';
    }

    rawScene.updateMatrixWorld(true);
    const bodyObj =
      rawScene.getObjectByName('Plane.004_Plane_0') ?? rawScene.getObjectByName('Plane.004') ?? rawScene;
    const box = new THREE.Box3().setFromObject(bodyObj);
    if (helixMesh) {
      box.expandByObject(helixMesh);
    }

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    let rotationY = 0;
    if (helixMesh) {
      const propWorldPos = new THREE.Vector3();
      helixMesh.getWorldPosition(propWorldPos);
      const noseDir = propWorldPos.sub(center);
      const currentYaw = Math.atan2(noseDir.x, noseDir.z);
      rotationY = -currentYaw;
    }

    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = 15.5 / maxDim;

    const inner = new THREE.Group();
    rawScene.position.sub(center);
    inner.add(rawScene);
    inner.scale.setScalar(scale);
    inner.rotation.y = rotationY;

    const wrapper = new THREE.Group();
    wrapper.name = 'normalized_soviet_plane';
    wrapper.add(inner);

    return wrapper;
  }

  private normalizeMissile(rawScene: THREE.Group, targetLength: number): THREE.Group {
    rawScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rawScene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = targetLength / maxDim;

    const inner = new THREE.Group();
    rawScene.position.sub(center);
    inner.add(rawScene);
    inner.scale.setScalar(scale);

    // Only rotate if the loaded missile's longest axis is not already along Z
    if (size.y > size.z && size.y >= size.x) {
      inner.rotation.x = Math.PI / 2;
    } else if (size.x > size.z && size.x >= size.y) {
      inner.rotation.y = Math.PI / 2;
    }

    const wrapper = new THREE.Group();
    wrapper.name = 'normalized_missile';
    wrapper.add(inner);
    return wrapper;
  }

  private normalizeGroundStructure(
    rawScene: THREE.Group,
    targetSize: number,
    scaleByHeight: boolean
  ): THREE.Group {
    rawScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rawScene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const refDim = scaleByHeight ? Math.max(size.y, 0.001) : Math.max(size.x, size.z, 0.001);
    const scale = targetSize / refDim;

    // Center X/Z at origin and snap base cleanly to y = 0
    rawScene.position.set(-center.x, -box.min.y, -center.z);

    const wrapper = new THREE.Group();
    wrapper.name = 'normalized_structure';
    const scaled = new THREE.Group();
    scaled.add(rawScene);
    scaled.scale.setScalar(scale);
    wrapper.add(scaled);
    return wrapper;
  }

  private normalizeHeavyBomber(rawScene: THREE.Group, targetSpan: number): THREE.Group {
    rawScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rawScene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxHoriz = Math.max(size.x, size.z, 0.001);
    const scale = targetSpan / maxHoriz;

    const inner = new THREE.Group();
    rawScene.position.sub(center);
    inner.add(rawScene);
    inner.scale.setScalar(scale);

    // If fuselage is along X instead of Z, rotate 90 deg so wingspan aligns with X and nose along +Z
    if (size.z > size.x * 1.15) {
      // Already elongated along Z (or wingspan along X)
    } else if (size.x > size.z * 1.15) {
      // Wingspan along X, fuselage along Z — standard orientation
    }

    const wrapper = new THREE.Group();
    wrapper.name = 'normalized_tu95';
    wrapper.add(inner);
    return wrapper;
  }

  public getModel(key: ModelKey): THREE.Group | null {
    const cached = this.models.get(key);
    if (!cached) return null;
    return SkeletonUtils.clone(cached) as THREE.Group;
  }
}
