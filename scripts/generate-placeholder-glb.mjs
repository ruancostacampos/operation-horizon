import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../public/models');
fs.mkdirSync(outDir, { recursive: true });

/**
 * Minimal, dependency-free GLB 2.0 serializer for Three.js Groups/Meshes.
 * Supports BufferGeometry (position, normal, index) + MeshStandardMaterial (color, emissive, metalness, roughness).
 */
function exportGroupToGLB(rootGroup) {
  rootGroup.updateMatrixWorld(true);

  const nodes = [];
  const meshes = [];
  const materials = [];
  const accessors = [];
  const bufferViews = [];
  const binaryChunks = [];
  let byteOffset = 0;

  function appendBuffer(typedArray, target) {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const padded = pad > 0 ? Buffer.concat([raw, Buffer.alloc(pad)]) : raw;
    const viewIndex = bufferViews.length;
    const view = {
      buffer: 0,
      byteOffset,
      byteLength: raw.length,
    };
    if (target) view.target = target;
    bufferViews.push(view);
    binaryChunks.push(padded);
    byteOffset += padded.length;
    return viewIndex;
  }

  function addAccessor(typedArray, componentType, type, target, computeMinMax = false) {
    const bufferView = appendBuffer(typedArray, target);
    const itemSize = type === 'VEC3' ? 3 : type === 'VEC2' ? 2 : 1;
    const count = typedArray.length / itemSize;
    const acc = {
      bufferView,
      componentType,
      count,
      type,
    };
    if (computeMinMax && itemSize === 3) {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < typedArray.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = typedArray[i + k];
          if (v < min[k]) min[k] = v;
          if (v > max[k]) max[k] = v;
        }
      }
      acc.min = min;
      acc.max = max;
    }
    const idx = accessors.length;
    accessors.push(acc);
    return idx;
  }

  function addMaterial(mat) {
    const color = mat.color ? mat.color.clone().convertSRGBToLinear() : new THREE.Color(0.8, 0.8, 0.8);
    const emissive = mat.emissive ? mat.emissive.clone().convertSRGBToLinear() : new THREE.Color(0, 0, 0);
    const emissiveIntensity = mat.emissiveIntensity ?? 1;
    const gltfMat = {
      name: mat.name || `mat_${materials.length}`,
      pbrMetallicRoughness: {
        baseColorFactor: [color.r, color.g, color.b, mat.opacity ?? 1],
        metallicFactor: mat.metalness ?? 0.3,
        roughnessFactor: mat.roughness ?? 0.6,
      },
      doubleSided: mat.side === THREE.DoubleSide,
    };
    if (emissive.r > 0 || emissive.g > 0 || emissive.b > 0) {
      gltfMat.emissiveFactor = [
        Math.min(1, emissive.r * emissiveIntensity),
        Math.min(1, emissive.g * emissiveIntensity),
        Math.min(1, emissive.b * emissiveIntensity),
      ];
    }
    const idx = materials.length;
    materials.push(gltfMat);
    return idx;
  }

  const rootChildren = [];

  rootGroup.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    let geom = obj.geometry.clone();
    if (!geom.attributes.normal) {
      geom.computeVertexNormals();
    }

    const posAttr = geom.attributes.position;
    const normAttr = geom.attributes.normal;
    const posArray = new Float32Array(posAttr.array);
    const normArray = new Float32Array(normAttr.array);

    const posAcc = addAccessor(posArray, 5126, 'VEC3', 34962, true);
    const normAcc = addAccessor(normArray, 5126, 'VEC3', 34962, false);

    const primitive = {
      attributes: {
        POSITION: posAcc,
        NORMAL: normAcc,
      },
      material: addMaterial(obj.material),
      mode: 4,
    };

    if (geom.index) {
      const idxArray =
        posAttr.count > 65535
          ? new Uint32Array(geom.index.array)
          : new Uint16Array(geom.index.array);
      const compType = posAttr.count > 65535 ? 5125 : 5123;
      primitive.indices = addAccessor(idxArray, compType, 'SCALAR', 34963, false);
    }

    const meshIndex = meshes.length;
    meshes.push({
      name: obj.name || `mesh_${meshIndex}`,
      primitives: [primitive],
    });

    const nodeIndex = nodes.length;
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    obj.matrixWorld.decompose(pos, quat, scl);

    nodes.push({
      name: obj.name || `node_${nodeIndex}`,
      mesh: meshIndex,
      translation: [pos.x, pos.y, pos.z],
      rotation: [quat.x, quat.y, quat.z, quat.w],
      scale: [scl.x, scl.y, scl.z],
    });
    rootChildren.push(nodeIndex);
  });

  const gltf = {
    asset: { version: '2.0', generator: 'ace-web-3d-placeholder-gen' },
    scene: 0,
    scenes: [{ nodes: rootChildren }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }],
  };

  const jsonStr = JSON.stringify(gltf);
  const jsonBufRaw = Buffer.from(jsonStr, 'utf8');
  const jsonPad = (4 - (jsonBufRaw.length % 4)) % 4;
  const jsonBuf = jsonPad > 0 ? Buffer.concat([jsonBufRaw, Buffer.from(' '.repeat(jsonPad))]) : jsonBufRaw;

  const binBuf = Buffer.concat(binaryChunks);

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuf.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]);
}

function createJetModel(options) {
  const { primaryColor, accentColor, canopyColor, glowColor, canards = false } = options;
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: primaryColor,
    metalness: 0.45,
    roughness: 0.42,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    metalness: 0.35,
    roughness: 0.5,
  });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: canopyColor,
    metalness: 0.85,
    roughness: 0.15,
    emissive: canopyColor,
    emissiveIntensity: 0.15,
  });
  const nozzleMat = new THREE.MeshStandardMaterial({
    color: 0x22262c,
    metalness: 0.7,
    roughness: 0.35,
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: glowColor,
    emissive: glowColor,
    emissiveIntensity: 1.0,
    roughness: 0.2,
  });

  // Fuselage main body (+Z forward)
  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.9, 8.2), bodyMat);
  fuselage.name = 'fuselage';
  group.add(fuselage);

  // Nose cone (+Z)
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.82, 4.4, 6), bodyMat);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, -0.05, 6.2);
  nose.name = 'nose';
  group.add(nose);

  // Cockpit canopy
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.65, 3.1), canopyMat);
  canopy.position.set(0, 0.62, 2.3);
  canopy.rotation.x = 0.08;
  canopy.name = 'canopy';
  group.add(canopy);

  // Main swept wings (left & right)
  const leftWing = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.18, 3.2), bodyMat);
  leftWing.position.set(-3.3, -0.05, -0.4);
  leftWing.rotation.y = 0.38;
  group.add(leftWing);

  const rightWing = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.18, 3.2), bodyMat);
  rightWing.position.set(3.3, -0.05, -0.4);
  rightWing.rotation.y = -0.38;
  group.add(rightWing);

  // Wingtip accent stripes
  const leftTip = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.22, 2.1), accentMat);
  leftTip.position.set(-5.7, -0.04, -1.35);
  group.add(leftTip);

  const rightTip = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.22, 2.1), accentMat);
  rightTip.position.set(5.7, -0.04, -1.35);
  group.add(rightTip);

  // Optional forward canards for enemy fighters
  if (canards) {
    const leftCanard = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 1.1), accentMat);
    leftCanard.position.set(-1.55, 0.05, 3.1);
    leftCanard.rotation.y = 0.35;
    group.add(leftCanard);

    const rightCanard = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 1.1), accentMat);
    rightCanard.position.set(1.55, 0.05, 3.1);
    rightCanard.rotation.y = -0.35;
    group.add(rightCanard);
  }

  // Horizontal stabilizers
  const leftStab = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.14, 1.5), bodyMat);
  leftStab.position.set(-2.1, -0.05, -4.1);
  leftStab.rotation.y = 0.3;
  group.add(leftStab);

  const rightStab = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.14, 1.5), bodyMat);
  rightStab.position.set(2.1, -0.05, -4.1);
  rightStab.rotation.y = -0.3;
  group.add(rightStab);

  // Twin angled vertical tail fins
  const leftTail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.1, 1.9), accentMat);
  leftTail.position.set(-1.15, 1.0, -3.5);
  leftTail.rotation.z = 0.28;
  group.add(leftTail);

  const rightTail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.1, 1.9), accentMat);
  rightTail.position.set(1.15, 1.0, -3.5);
  rightTail.rotation.z = -0.28;
  group.add(rightTail);

  // Twin engine nozzles & afterburner cores (-Z)
  for (const x of [-0.55, 0.55]) {
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.44, 1.1, 8), nozzleMat);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(x, -0.05, -4.45);
    group.add(nozzle);

    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.32, 0.35, 8), glowMat);
    glow.rotation.x = Math.PI / 2;
    glow.position.set(x, -0.05, -4.95);
    glow.name = 'afterburner_core';
    group.add(glow);
  }

  return group;
}

function createSamSiteModel() {
  const group = new THREE.Group();

  const baseMat = new THREE.MeshStandardMaterial({ color: 0x454d3e, roughness: 0.85, metalness: 0.2 });
  const turretMat = new THREE.MeshStandardMaterial({ color: 0x5d6752, roughness: 0.7, metalness: 0.3 });
  const tubeMat = new THREE.MeshStandardMaterial({ color: 0x2c3329, roughness: 0.55, metalness: 0.45 });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff3b2f,
    emissive: 0xff3b2f,
    emissiveIntensity: 1.0,
  });

  const pad = new THREE.Mesh(new THREE.BoxGeometry(16, 2.5, 16), baseMat);
  pad.position.y = 1.25;
  group.add(pad);

  const turret = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.2, 4.5, 8), turretMat);
  turret.position.y = 4.75;
  group.add(turret);

  for (const offset of [-1.8, 0, 1.8]) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 8.5, 6), tubeMat);
    tube.position.set(offset, 8.2, 1.4);
    tube.rotation.x = -0.65;
    group.add(tube);
  }

  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 8), beaconMat);
  beacon.position.set(0, 11.2, -1.5);
  group.add(beacon);

  return group;
}

function createTerrainModel() {
  const group = new THREE.Group();
  const size = 9000;
  const segments = 90;
  const geom = new THREE.PlaneGeometry(size, size, segments, segments);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const distFromCenter = Math.hypot(x, z);

    // Keep central basin relatively flat for ground targets & dramatic surrounding ridges
    const basinFactor = Math.min(1, Math.max(0, (distFromCenter - 950) / 1400));
    const ridge1 = Math.sin(x * 0.0014) * Math.cos(z * 0.0012) * 260;
    const ridge2 = Math.sin(x * 0.0031 + 1.2) * Math.sin(z * 0.0027 + 0.7) * 120;
    const peaks = Math.max(0, Math.sin(x * 0.0008 - z * 0.0009)) * 220;
    const y = Math.max(0, (ridge1 + ridge2 + peaks + 90) * basinFactor);
    pos.setY(i, y);
  }
  geom.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0x26352d,
    roughness: 0.92,
    metalness: 0.05,
    flatShading: true,
  });
  const mesh = new THREE.Mesh(geom, terrainMat);
  mesh.name = 'terrain_surface';
  group.add(mesh);

  return group;
}

const assets = [
  {
    file: 'player_jet.glb',
    group: createJetModel({
      primaryColor: 0x708294,
      accentColor: 0x2a8cff,
      canopyColor: 0x5be3ff,
      glowColor: 0x38c4ff,
      canards: false,
    }),
  },
  {
    file: 'enemy_jet.glb',
    group: createJetModel({
      primaryColor: 0x3b4048,
      accentColor: 0xd93829,
      canopyColor: 0xffaa33,
      glowColor: 0xff5a1f,
      canards: true,
    }),
  },
  {
    file: 'sam_site.glb',
    group: createSamSiteModel(),
  },
  {
    file: 'terrain_map.glb',
    group: createTerrainModel(),
  },
];

for (const asset of assets) {
  const glb = exportGroupToGLB(asset.group);
  const fullPath = path.join(outDir, asset.file);
  fs.writeFileSync(fullPath, glb);
  console.log(`Generated ${asset.file} (${(glb.length / 1024).toFixed(1)} KB)`);
}
