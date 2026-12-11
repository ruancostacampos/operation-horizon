import * as THREE from 'three';
import { Entity } from './Entity';

export type GroundTargetType =
  | 'BUNKER'
  | 'RADAR'
  | 'SAM'
  | 'FUEL_TANK'
  | 'CARGO_SHIP'
  | 'FRIGATE'
  | 'CARRIER_BRIDGE'
  | 'CARRIER_SAM'
  | 'CARRIER_DECK';

export class GroundTarget extends Entity {
  public readonly targetType: GroundTargetType;
  public readonly isPriorityTarget: boolean;
  public readonly splashRadius: number;
  public readonly splashDamage: number;
  public readonly moveVelocity = new THREE.Vector3();
  public readonly samRange: number;
  public readonly samInterval: number;
  public readonly samMinTargetAlt: number;
  private radarDish: THREE.Object3D | null = null;
  private samCooldown: number;
  private seaSkimWarnCooldown = 0;

  // Physical destruction lifecycle (smoking charred wreck or 3.5s sinking vessel)
  public destroyState: 'alive' | 'wreck_smoking' | 'sinking' | 'gone' = 'alive';
  private destroyTimer = 0;
  private wreckSmokeTimer = 0;
  private sinkRollDir = 1;

  constructor(params: {
    name: string;
    targetType: GroundTargetType;
    mesh: THREE.Object3D;
    position: THREE.Vector3;
    maxHp?: number;
    hitRadius?: number;
    isPriorityTarget?: boolean;
    scoreValue?: number;
    moveVelocity?: THREE.Vector3;
    samRange?: number;
    samInterval?: number;
    samMinTargetAlt?: number;
  }) {
    const defaultHp =
      params.targetType === 'FRIGATE'
        ? 250
        : params.targetType === 'CARRIER_DECK'
          ? 200
          : params.targetType === 'BUNKER' ||
              params.targetType === 'CARGO_SHIP' ||
              params.targetType === 'CARRIER_BRIDGE' ||
              params.targetType === 'CARRIER_SAM'
            ? 150
            : params.targetType === 'FUEL_TANK'
              ? 45
              : 100;
    const defaultScore =
      params.targetType === 'FUEL_TANK'
        ? 200
        : params.targetType === 'FRIGATE'
          ? 650
          : params.targetType === 'CARGO_SHIP'
            ? 450
            : params.targetType === 'CARRIER_DECK' ||
                params.targetType === 'CARRIER_BRIDGE' ||
                params.targetType === 'CARRIER_SAM'
              ? 900
              : 350;
    const defaultHitRadius =
      params.targetType === 'CARGO_SHIP'
        ? 38
        : params.targetType === 'FRIGATE'
          ? 28
          : params.targetType === 'CARRIER_DECK'
            ? 44
            : params.targetType === 'CARRIER_BRIDGE' || params.targetType === 'CARRIER_SAM'
              ? 26
              : params.targetType === 'FUEL_TANK'
                ? 14
                : 17;

    super({
      name: params.name,
      faction: 'enemy',
      category: 'ground',
      mesh: params.mesh,
      maxHp: params.maxHp ?? defaultHp,
      hitRadius: params.hitRadius ?? defaultHitRadius,
      isTargetable: true,
      scoreValue: params.scoreValue ?? defaultScore,
    });

    this.targetType = params.targetType;
    this.isPriorityTarget = params.isPriorityTarget ?? params.targetType !== 'FUEL_TANK';
    this.splashRadius = params.targetType === 'FUEL_TANK' ? 120 : 0;
    this.splashDamage = params.targetType === 'FUEL_TANK' ? 150 : 0;
    if (params.moveVelocity) {
      this.moveVelocity.copy(params.moveVelocity);
    }
    this.samRange = params.samRange ?? (params.targetType === 'FRIGATE' || params.targetType === 'CARRIER_SAM' ? 2500 : 2200);
    this.samInterval = params.samInterval ?? (params.targetType === 'FRIGATE' || params.targetType === 'CARRIER_SAM' ? 14.0 : 18.0);
    this.samMinTargetAlt = params.samMinTargetAlt ?? (params.targetType === 'FRIGATE' || params.targetType === 'CARRIER_SAM' ? 60 : 0);
    this.samCooldown = 5 + Math.random() * 5;
    this.mesh.position.copy(params.position);
    this.radarDish = this.mesh.getObjectByName('radar_dish') ?? null;
  }

  public update(
    dt: number,
    playerPos?: THREE.Vector3,
    onFireSam?: (site: GroundTarget) => void,
    onSeaSkimEvade?: (site: GroundTarget) => void
  ): void {
    if (!this.isAlive) return;
    if (this.moveVelocity.lengthSq() > 0.0001) {
      this.mesh.position.addScaledVector(this.moveVelocity, dt);
    }
    if (this.radarDish) {
      this.radarDish.rotation.y += dt * 1.4;
    }
    const canFireSam =
      this.targetType === 'SAM' || this.targetType === 'FRIGATE' || this.targetType === 'CARRIER_SAM';
    if (canFireSam && playerPos && onFireSam) {
      this.samCooldown = Math.max(0, this.samCooldown - dt);
      this.seaSkimWarnCooldown = Math.max(0, this.seaSkimWarnCooldown - dt);
      const dist = this.mesh.position.distanceTo(playerPos);
      if (dist < this.samRange) {
        if (this.samMinTargetAlt > 0 && playerPos.y < this.samMinTargetAlt) {
          // Player is sea-skimming below radar horizon!
          if (this.seaSkimWarnCooldown <= 0) {
            this.seaSkimWarnCooldown = 2.5;
            onSeaSkimEvade?.(this);
          }
        } else if (this.samCooldown <= 0) {
          onFireSam(this);
          this.samCooldown = this.samInterval;
        }
      }
    }
  }

  /**
   * Triggers realistic physical destruction instead of instant disappearance:
   * - Naval vessels (CARGO_SHIP, FRIGATE): 3.5s sinking sequence (tilting + dropping below sea + 3 deck blasts).
   * - Ground structures (BUNKER, RADAR, SAM, FUEL_TANK): charred matte charcoal (#1A1A1D), flattened (scale.y *= 0.35),
   *   10s black smoke plume, plus 2 delayed secondary blasts (0.3s & 0.6s) on FUEL_TANK and SAM.
   */
  public startDestruction(
    scheduleSecondaryExplosion: (pos: THREE.Vector3, scale: number, delaySec: number) => void
  ): void {
    if (this.destroyState !== 'alive') return;

    if (this.targetType === 'CARGO_SHIP' || this.targetType === 'FRIGATE') {
      this.destroyState = 'sinking';
      this.destroyTimer = 3.5;
      this.wreckSmokeTimer = 0;
      this.sinkRollDir = Math.random() < 0.5 ? -1 : 1;
      this.moveVelocity.multiplyScalar(0.15);

      // Schedule 3 sequential blasts marching along the vessel deck during sinking
      const halfLen = this.targetType === 'CARGO_SHIP' ? 52 : 38;
      const delays = [0.35, 1.25, 2.2];
      const offsets = [-halfLen * 0.65, 0, halfLen * 0.65];
      for (let i = 0; i < 3; i++) {
        const blastPos = this.mesh.position
          .clone()
          .add(new THREE.Vector3(offsets[i], 10 + Math.random() * 6, (Math.random() - 0.5) * 10));
        scheduleSecondaryExplosion(blastPos, 1.55, delays[i]);
      }
      this.charMaterials();
      return;
    }

    // Ground targets & carrier sub-modules -> charred smoking rubble for 10s
    this.destroyState = 'wreck_smoking';
    this.destroyTimer = 10.0;
    this.wreckSmokeTimer = 0;
    this.charMaterials();

    const isCarrierModule =
      this.targetType === 'CARRIER_BRIDGE' ||
      this.targetType === 'CARRIER_SAM' ||
      this.targetType === 'CARRIER_DECK';
    if (!isCarrierModule) {
      this.mesh.scale.y *= 0.35;
    }

    // Delayed secondary cook-off explosions (0.3s and 0.6s) for FUEL_TANK and SAM sites
    if (this.targetType === 'FUEL_TANK' || this.targetType === 'SAM') {
      const p1 = this.mesh.position
        .clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * 12, 5, (Math.random() - 0.5) * 12));
      const p2 = this.mesh.position
        .clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * 14, 7, (Math.random() - 0.5) * 14));
      scheduleSecondaryExplosion(p1, 1.35, 0.3);
      scheduleSecondaryExplosion(p2, 1.65, 0.6);
    }
  }

  private charMaterials(): void {
    this.mesh.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const applyChar = (mat: THREE.Material): THREE.Material => {
          const cloned = mat.clone();
          if (
            cloned instanceof THREE.MeshStandardMaterial ||
            cloned instanceof THREE.MeshLambertMaterial ||
            cloned instanceof THREE.MeshPhongMaterial
          ) {
            cloned.color.set('#1A1A1D');
            if ('emissive' in cloned && cloned.emissive) {
              cloned.emissive.setHex(0x000000);
            }
            if (cloned instanceof THREE.MeshStandardMaterial) {
              cloned.roughness = 0.96;
              cloned.metalness = 0.08;
            }
          }
          return cloned;
        };
        child.material = Array.isArray(child.material)
          ? child.material.map(applyChar)
          : applyChar(child.material);
      }
    });
  }

  public updateDestruction(
    dt: number,
    onSmoke: (pos: THREE.Vector3, scale: number) => void
  ): void {
    if (this.destroyState === 'alive' || this.destroyState === 'gone') return;

    this.destroyTimer -= dt;
    this.wreckSmokeTimer -= dt;

    if (this.destroyState === 'sinking') {
      this.mesh.position.addScaledVector(this.moveVelocity, dt);
      // Roll sideways and sink beneath the ocean surface over 3.5s
      this.mesh.rotation.x += this.sinkRollDir * 0.16 * dt;
      this.mesh.rotation.z += this.sinkRollDir * 0.22 * dt;
      this.mesh.position.y -= 10.5 * dt;

      if (this.wreckSmokeTimer <= 0) {
        this.wreckSmokeTimer = 0.18;
        const smokePos = this.mesh.position.clone().add(new THREE.Vector3(0, 8, 0));
        onSmoke(smokePos, 1.35);
      }

      if (this.destroyTimer <= 0) {
        this.destroyState = 'gone';
        this.mesh.visible = false;
      }
    } else if (this.destroyState === 'wreck_smoking') {
      if (this.moveVelocity.lengthSq() > 0.0001) {
        this.mesh.position.addScaledVector(this.moveVelocity, dt);
      }
      if (this.wreckSmokeTimer <= 0) {
        this.wreckSmokeTimer = 0.28;
        const smokePos = this.mesh.position
          .clone()
          .add(new THREE.Vector3((Math.random() - 0.5) * 6, 4, (Math.random() - 0.5) * 6));
        onSmoke(smokePos, 1.05);
      }
      if (this.destroyTimer <= 0) {
        this.destroyState = 'gone';
      }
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
  } else if (type === 'FUEL_TANK') {
    // Industrial white/grey fuel tank with hazard red band (chain-reaction target)
    const tankMat = new THREE.MeshStandardMaterial({ color: 0xc2c6c2, roughness: 0.65, metalness: 0.28 });
    const hazardMat = new THREE.MeshStandardMaterial({
      color: 0xd94b2b,
      emissive: 0x551208,
      emissiveIntensity: 0.45,
      roughness: 0.55,
    });
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.2, 11, 14), tankMat);
    tank.position.y = 5.5;
    group.add(tank);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(7.32, 7.32, 2.0, 14), hazardMat);
    band.position.y = 6.2;
    group.add(band);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 7.2, 1.2, 14), darkMetalMat);
    cap.position.y = 11.4;
    group.add(cap);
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
