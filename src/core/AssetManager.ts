import * as THREE from 'three';
import { GLTFLoader, type GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createAfterburnerNozzle } from '../effects/AfterburnerEffect';

export type ModelKey =
  | 'f16c'
  | 'fa18f'
  | 'su33'
  | 'douglas_a26'
  | 'soviet_plane'
  | 'mig21_bison'
  | 'su27_flanker'
  | 'tupolev_tu95'
  | 'aim9_missile'
  | 'aim120_missile'
  | 'aircraft_hangar'
  | 'airport_hangar'
  | 'atc_tower'
  | 'battlefield_bunker'
  | 'bridge'
  | 'pine_tree'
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

export type PlayerJetModelKey = 'f16c' | 'fa18f' | 'su33';
export type AircraftModelKey = PlayerJetModelKey | 'douglas_a26' | 'soviet_plane';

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
  f16c: '/models/aircraft/f16c_fighting_falcon.glb',
  fa18f: '/models/aircraft/fa18f_super_hornet.glb',
  su33: '/models/aircraft/su33_flanker_d.glb',
  douglas_a26: '/models/aircraft/douglas_a-26_invader.glb',
  soviet_plane: '/models/aircraft/wwii_soviet_plane_with_interior.glb',
  mig21_bison: '/models/aircraft/mig21_bison.glb',
  su27_flanker: '/models/aircraft/su27_flanker.glb',
  tupolev_tu95: '/models/aircraft/tu95_bear.glb',
  aim9_missile: '/models/weapons/aim-9_missile.glb',
  aim120_missile: '/models/weapons/aim-120_amraam_missile.glb',
  aircraft_hangar: '/models/structures/aircraft_hangar.glb',
  airport_hangar: '/models/structures/airport_hangar.glb',
  atc_tower: '/models/structures/atc_tower.glb',
  battlefield_bunker: '/models/structures/battlefield_bunker.glb',
  bridge: '/models/structures/bridge.glb',
  pine_tree: '/models/environment/pine_tree.glb',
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
    this.loader.setMeshoptDecoder(MeshoptDecoder);
  }

  public async preloadAll(onProgress?: (loaded: number, total: number, label: string) => void): Promise<void> {
    // Preload optimized game-ready models (skipping raw high-poly scans)
    const keysToLoad: ModelKey[] = [
      'f16c',
      'fa18f',
      'su33',
      'douglas_a26',
      'soviet_plane',
      'mig21_bison',
      'su27_flanker',
      'tupolev_tu95',
      'aim9_missile',
      'aim120_missile',
      'aircraft_hangar',
      'airport_hangar',
      'atc_tower',
      'battlefield_bunker',
      'rusted_tank',
      'iris_t_sam',
      'radar_truck',
      'sam_site',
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
        if (key === 'f16c' || key === 'fa18f' || key === 'su33') {
          finalGroup = this.normalizeFighterJet(gltf.scene, key);
        } else if (key === 'douglas_a26' || key === 'soviet_plane') {
          finalGroup = this.normalizeAircraft(gltf.scene, key);
        } else if (key === 'mig21_bison') {
          finalGroup = this.normalizeEnemyFighterJet(gltf.scene, 15.0);
        } else if (key === 'su27_flanker') {
          finalGroup = this.normalizeEnemyFighterJet(gltf.scene, 17.5);
        } else if (key === 'tupolev_tu95') {
          finalGroup = this.normalizeHeavyBomber(gltf.scene, 34);
        } else if (key === 'aim9_missile' || key === 'aim120_missile') {
          finalGroup = this.normalizeMissile(gltf.scene, key === 'aim120_missile' ? 3.2 : 2.8);
        } else if (key === 'aircraft_hangar') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 48, false);
        } else if (key === 'airport_hangar') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 56, false);
        } else if (key === 'atc_tower') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 48, true);
        } else if (key === 'battlefield_bunker') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 30, false);
        } else if (key === 'bridge') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 130, false);
        } else if (key === 'pine_tree') {
          finalGroup = this.normalizeGroundStructure(gltf.scene, 26, true);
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

  /**
   * Normalizes modern turbine fighter jets (F-16C, F/A-18F, Su-33):
   * - Aligns nose cleanly to +Z, wings to ±X, top to +Y.
   * - Auto-detects nose vs tail direction from wing-width asymmetry.
   * - Attaches dual-layer Afterburner cones (inner orange #FF7A1A + outer blue #3898FF, AdditiveBlending).
   */
  private normalizeFighterJet(rawScene: THREE.Group, key: PlayerJetModelKey): THREE.Group {
    // 1. Strip unwanted Sketchfab stage props & baked-in factory missile rails so our customizable loadouts mount cleanly
    const toRemove: THREE.Object3D[] = [];
    rawScene.traverse((obj) => {
      const nameLower = (obj.name || '').toLowerCase();
      // Tag landing gear vs retracted gear doors so gear automatically retracts in flight!
      if (nameLower.includes('landingon')) {
        obj.userData.isLandingGear = true;
      } else if (nameLower.includes('landingoff')) {
        obj.userData.isLandingGearClosed = true;
        obj.visible = false;
      }
      // Remove factory missile rails on F-16C & F/A-18F so player weapon selection customizes under-wing ordnance
      if (nameLower.includes('rails')) {
        toRemove.push(obj);
        return;
      }
      // Remove Sketchfab floor disc, baked ground shadow & smoke cylinder on Su-33
      if (obj instanceof THREE.Mesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const isStageProp = mats.some((m) => {
          const mn = (m.name || '').toLowerCase();
          return mn === 'floor' || mn === 'smoke' || mn.includes('shadow');
        });
        if (isStageProp) {
          toRemove.push(obj);
        }
      }
    });
    for (const obj of toRemove) {
      obj.parent?.remove(obj);
    }

    rawScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rawScene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    const maxHoriz = Math.max(size.x, size.z, 0.001);
    const targetLen = key === 'f16c' ? 15.8 : key === 'fa18f' ? 17.4 : 18.8;
    const scale = targetLen / maxHoriz;

    const inner = new THREE.Group();
    rawScene.position.sub(center);
    inner.add(rawScene);
    inner.scale.setScalar(scale);

    // Align longest horizontal axis along Z
    if (size.x > size.z) {
      inner.rotation.y = Math.PI / 2;
    }

    const wrapper = new THREE.Group();
    wrapper.name = `normalized_${key}`;
    wrapper.add(inner);
    wrapper.updateMatrixWorld(true);

    // Auto-orient nose toward +Z: jet noses are narrow while rear wings/tails are wide
    const normBox = new THREE.Box3().setFromObject(wrapper);
    const zMin = normBox.min.z;
    const zMax = normBox.max.z;
    const zSpan = Math.max(0.01, zMax - zMin);
    let frontWidthSum = 0;
    let frontCount = 0;
    let backWidthSum = 0;
    let backCount = 0;
    const v = new THREE.Vector3();

    wrapper.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.geometry?.attributes?.position) return;
      const pos = child.geometry.attributes.position as THREE.BufferAttribute;
      const step = Math.max(1, Math.floor(pos.count / 1200));
      for (let i = 0; i < pos.count; i += step) {
        v.fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld);
        const zFrac = (v.z - zMin) / zSpan;
        if (zFrac > 0.72) {
          frontWidthSum += Math.abs(v.x);
          frontCount++;
        } else if (zFrac < 0.28) {
          backWidthSum += Math.abs(v.x);
          backCount++;
        }
      }
    });

    const avgFrontW = frontCount > 0 ? frontWidthSum / frontCount : 0;
    const avgBackW = backCount > 0 ? backWidthSum / backCount : 0;
    if (avgFrontW > avgBackW * 1.15) {
      inner.rotation.y += Math.PI;
      wrapper.updateMatrixWorld(true);
    }

    // Rest landing gear / belly cleanly at y = -1.6 so all 3 jets sit consistently on the Hangar floor
    const groundedBox = new THREE.Box3().setFromObject(wrapper);
    inner.position.y += -2.55 - groundedBox.min.y;
    wrapper.updateMatrixWorld(true);

    // Detect exact rear turbine exhaust nozzle center (Y and Z) excluding landing gear vertices!
    const finalBox = new THREE.Box3().setFromObject(wrapper);
    const fzSpan = Math.max(0.01, finalBox.max.z - finalBox.min.z);
    const fySpan = Math.max(0.01, finalBox.max.y - finalBox.min.y);
    let nozYSum = 0;
    let nozZMin = Infinity;
    let nozCount = 0;

    wrapper.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.geometry?.attributes?.position) return;
      // Skip landing gear meshes so wheels never bias the exhaust nozzle Y downward
      let cur: THREE.Object3D | null = child;
      while (cur) {
        if (cur.userData?.isLandingGear || cur.userData?.isLandingGearClosed) return;
        cur = cur.parent;
      }
      const pos = child.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld);
        if (
          v.z < finalBox.min.z + fzSpan * 0.07 &&
          Math.abs(v.x) < 1.5 &&
          v.y > finalBox.min.y + fySpan * 0.22 &&
          v.y < finalBox.min.y + fySpan * 0.58
        ) {
          nozYSum += v.y;
          if (v.z < nozZMin) nozZMin = v.z;
          nozCount++;
        }
      }
    });

    const exhaustY = nozCount > 8 ? nozYSum / nozCount + 0.14 : finalBox.min.y + fySpan * 0.4;
    const exhaustZ = Number.isFinite(nozZMin) ? nozZMin + 0.25 : finalBox.min.z + 0.25;
    const nozzleOffsets: Array<{ x: number; y: number; r: number }> =
      key === 'f16c'
        ? [{ x: 0, y: exhaustY, r: 0.44 }]
        : key === 'fa18f'
          ? [
              { x: -0.46, y: exhaustY, r: 0.36 },
              { x: 0.46, y: exhaustY, r: 0.36 },
            ]
          : [
              { x: -0.82, y: exhaustY, r: 0.42 },
              { x: 0.82, y: exhaustY, r: 0.42 },
            ];

    for (const noz of nozzleOffsets) {
      const abAssembly = createAfterburnerNozzle(noz.r);
      abAssembly.position.set(noz.x, noz.y, exhaustZ);
      wrapper.add(abAssembly);
    }

    return wrapper;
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

  private normalizeEnemyFighterJet(rawScene: THREE.Group, targetLength: number): THREE.Group {
    rawScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rawScene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxHoriz = Math.max(size.x, size.z, 0.001);
    const scale = targetLength / maxHoriz;

    const inner = new THREE.Group();
    rawScene.position.sub(center);
    inner.add(rawScene);
    inner.scale.setScalar(scale);

    // Align longest fuselage axis along Z (wingspan along X)
    if (size.x > size.z * 1.12) {
      inner.rotation.y = Math.PI / 2;
    }

    // Check which Z end has the taller vertical tail fin -> ensure tail is at -Z and nose faces +Z
    inner.updateMatrixWorld(true);
    let maxPosZY = -Infinity;
    let maxNegZY = -Infinity;
    const v = new THREE.Vector3();
    inner.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry?.attributes?.position) return;
      const pos = obj.geometry.attributes.position as THREE.BufferAttribute;
      const step = Math.max(1, Math.floor(pos.count / 400));
      for (let i = 0; i < pos.count; i += step) {
        v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
        if (v.z > targetLength * 0.18 && v.y > maxPosZY) maxPosZY = v.y;
        if (v.z < -targetLength * 0.18 && v.y > maxNegZY) maxNegZY = v.y;
      }
    });
    if (maxPosZY > maxNegZY + 0.35) {
      inner.rotation.y += Math.PI;
    }

    const wrapper = new THREE.Group();
    wrapper.name = 'normalized_enemy_fighter';
    wrapper.add(inner);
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
