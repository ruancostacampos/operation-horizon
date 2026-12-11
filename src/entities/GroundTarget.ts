import * as THREE from 'three';
import { Entity } from './Entity';

export type GroundTargetType = 'BUNKER' | 'RADAR' | 'SAM';

export class GroundTarget extends Entity {
  public readonly targetType: GroundTargetType;
  private radarDish: THREE.Object3D | null = null;

  constructor(params: {
    name: string;
    targetType: GroundTargetType;
    mesh: THREE.Object3D;
    position: THREE.Vector3;
  }) {
    super({
      name: params.name,
      faction: 'enemy',
      category: 'ground',
      mesh: params.mesh,
      maxHp: params.targetType === 'BUNKER' ? 85 : 55,
      hitRadius: 16,
      isTargetable: true,
      scoreValue: 350,
    });

    this.targetType = params.targetType;
    this.mesh.position.copy(params.position);
    this.radarDish = this.mesh.getObjectByName('radar_dish') ?? null;
  }

  public update(dt: number): void {
    if (!this.isAlive) return;
    if (this.radarDish) {
      this.radarDish.rotation.y += dt * 1.4;
    }
  }
}

export function createGroundTargetFallbackMesh(type: GroundTargetType): THREE.Group {
  const group = new THREE.Group();

  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x5c605a, roughness: 0.9, metalness: 0.1 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x2f3530, roughness: 0.6, metalness: 0.5 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xff453a,
    emissive: 0xff3b30,
    emissiveIntensity: 0.9,
  });

  if (type === 'BUNKER') {
    const base = new THREE.Mesh(new THREE.BoxGeometry(24, 8, 18), concreteMat);
    base.position.y = 4;
    group.add(base);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(26, 2.2, 20), darkMetalMat);
    roof.position.y = 8.8;
    group.add(roof);

    const slit = new THREE.Mesh(new THREE.BoxGeometry(16, 1.5, 18.4), accentMat);
    slit.position.y = 5.5;
    group.add(slit);
  } else if (type === 'RADAR') {
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 5.5, 14, 6), concreteMat);
    tower.position.y = 7;
    group.add(tower);

    const dishPivot = new THREE.Group();
    dishPivot.name = 'radar_dish';
    dishPivot.position.y = 16;

    const dish = new THREE.Mesh(new THREE.BoxGeometry(12, 5, 1.2), darkMetalMat);
    dish.rotation.x = -0.25;
    dishPivot.add(dish);

    const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.1, 8, 8), accentMat);
    beacon.position.y = 3.5;
    dishPivot.add(beacon);

    group.add(dishPivot);
  } else {
    // SAM
    const pad = new THREE.Mesh(new THREE.BoxGeometry(16, 2.4, 16), concreteMat);
    pad.position.y = 1.2;
    group.add(pad);

    const turret = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.2, 4.5, 8), darkMetalMat);
    turret.position.y = 4.6;
    group.add(turret);

    for (const x of [-1.8, 0, 1.8]) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 8.5, 6), darkMetalMat);
      tube.position.set(x, 8.2, 1.2);
      tube.rotation.x = -0.65;
      group.add(tube);
    }

    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.95, 8, 8), accentMat);
    beacon.position.set(0, 11.2, -1.5);
    group.add(beacon);
  }

  return group;
}
