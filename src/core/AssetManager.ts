import * as THREE from 'three';
import { GLTFLoader, type GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export type ModelKey =
  | 'douglas_a26'
  | 'soviet_plane'
  | 'aim9_missile'
  | 'aim120_missile'
  | 'player_jet'
  | 'enemy_jet'
  | 'sam_site'
  | 'terrain_map'
  | 'env_boulder'
  | 'env_pine'
  | 'env_shrub';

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

const MODEL_PATHS: Record<ModelKey, string> = {
  douglas_a26: '/models/aircraft/douglas_a-26_invader.glb',
  soviet_plane: '/models/aircraft/wwii_soviet_plane_with_interior.glb',
  aim9_missile: '/models/weapons/aim-9_missile.glb',
  aim120_missile: '/models/weapons/aim-120_amraam_missile.glb',
  player_jet: '/models/aircraft/player_jet.glb',
  enemy_jet: '/models/aircraft/enemy_jet.glb',
  sam_site: '/models/targets/sam_site.glb',
  terrain_map: '/models/environment/terrain/terrain_map.glb',
  env_boulder: '/models/environment/boulder/namaqualand_boulder_02_1k.gltf',
  env_pine: '/models/environment/pine/pine_sapling_small_1k.gltf',
  env_shrub: '/models/environment/shrub/searsia_burchellii_1k.gltf',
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
      'aim9_missile',
      'aim120_missile',
      'sam_site',
      'terrain_map',
    ];
    const totalTasks = keysToLoad.length + 1; // +1 for terrain PBR textures
    let completed = 0;

    const loadModels = keysToLoad.map(async (key) => {
      const url = MODEL_PATHS[key];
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
        } else if (key === 'aim9_missile' || key === 'aim120_missile') {
          finalGroup = this.normalizeMissile(gltf.scene, key === 'aim120_missile' ? 3.2 : 2.8);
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

  private async loadTerrainPBRTextures(): Promise<void> {
    const loadTex = async (
      url: string,
      isSRGB: boolean,
      repeat = 1
    ): Promise<THREE.Texture | null> => {
      try {
        const tex = await this.texLoader.loadAsync(url);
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

    for (const mesh of meshesToInspect) {
      const geom = mesh.geometry;
      const pos = geom.attributes.position;
      const idx = geom.index;
      if (!pos || !idx) continue;

      const bodyIndices: number[] = [];
      const leftIndices: number[] = [];
      const rightIndices: number[] = [];

      const arr = idx.array;
      for (let i = 0; i < arr.length; i += 3) {
        const a = arr[i];
        const b = arr[i + 1];
        const c = arr[i + 2];
        const cx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
        const cy = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;

        if (cx < -5.45 && cy > 1.1) {
          leftIndices.push(a, b, c);
        } else if (cx < -5.45 && cy < -1.1) {
          rightIndices.push(a, b, c);
        } else {
          bodyIndices.push(a, b, c);
        }
      }

      if (leftIndices.length === 0 && rightIndices.length === 0) continue;

      propParent = mesh.parent;

      const newBodyGeom = geom.clone();
      newBodyGeom.setIndex(bodyIndices);
      mesh.geometry = newBodyGeom;

      const buildPropPart = (triIndices: number[], hub: THREE.Vector3): THREE.Mesh => {
        const subGeom = geom.clone();
        subGeom.setIndex(triIndices);
        subGeom.translate(-hub.x, -hub.y, -hub.z);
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
    // Remove stray distant ground/prop node ('Plane') and oversized rigged pilot mesh ('metarig')
    // which otherwise explode when cloned in Three.js
    const strayPlane = rawScene.getObjectByName('Plane');
    if (strayPlane) {
      strayPlane.removeFromParent();
    }
    const strayRig = rawScene.getObjectByName('metarig');
    if (strayRig) {
      strayRig.removeFromParent();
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
      const propCenter = new THREE.Vector3();
      helixMesh.geometry.boundingBox?.getCenter(propCenter);
      helixMesh.geometry.translate(-propCenter.x, -propCenter.y, -propCenter.z);
      helixMesh.position.add(propCenter);
      helixMesh.userData.isPropeller = true;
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

  public getModel(key: ModelKey): THREE.Group | null {
    const cached = this.models.get(key);
    if (!cached) return null;
    return SkeletonUtils.clone(cached) as THREE.Group;
  }
}
