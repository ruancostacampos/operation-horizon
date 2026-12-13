import * as THREE from 'three';
import { Entity } from '../entities/Entity';
import { PlayerJet } from '../entities/PlayerJet';
import { EnemyJet } from '../entities/EnemyJet';
import { GroundTarget } from '../entities/GroundTarget';
import { Missile } from '../entities/Missile';
import { AudioManager } from '../core/AudioManager';
import { AssetManager } from '../core/AssetManager';
import { ParticleSystem } from './ParticleSystem';

export type MissileLoadoutKey = 'MSL' | '2AAM' | '4AAM' | '4AGM';

export interface GunBullet {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
  damage: number;
  isAlive: boolean;
}

export class WeaponSystem {
  public readonly activeMissiles: Missile[] = [];
  public readonly activeBullets: GunBullet[] = [];

  public selectedTarget: Entity | null = null;
  public lockedTargets: Entity[] = [];
  public isLocked = false;
  public loadout: MissileLoadoutKey = 'MSL';
  public spLoadout: MissileLoadoutKey = 'MSL';
  public activeWeaponSlot: 1 | 2 = 1;
  public missileAmmo = 24;
  private mslSlotAmmo = 24;
  private spSlotAmmo = 0;
  public gunAmmo = 800;
  public flareAmmo = 6;
  public flareCooldown = 0;
  public readonly flareReloadTime = 3.5;

  public readonly tubeCooldowns: [number, number] = [0, 0];
  public readonly tubeReloadTime = 3.0;

  private readonly scene: THREE.Scene;
  private readonly audio: AudioManager;
  private readonly particles: ParticleSystem;
  private readonly assets: AssetManager;
  private gunCooldown = 0;
  private gunSide = 1;
  private missileSlotCounter = 0;

  private readonly bulletGeom = new THREE.BoxGeometry(0.28, 0.28, 8.5);
  private readonly bulletMat = new THREE.MeshBasicMaterial({ color: 0xffe478 });
  private readonly forwardVec = new THREE.Vector3();
  private readonly toTargetVec = new THREE.Vector3();

  private readonly baseLockMaxRange = 3000;
  private lockMaxRange = 3000;
  private readonly lockCosThreshold = Math.cos(THREE.MathUtils.degToRad(20));
  private seekerAcquireRange = 3250;
  private readonly seekerAcquireCos = Math.cos(THREE.MathUtils.degToRad(32));

  public setLockRangeOverride(maxRange: number | null): void {
    this.lockMaxRange = maxRange ?? this.baseLockMaxRange;
    this.seekerAcquireRange = maxRange !== null ? maxRange + 200 : this.baseLockMaxRange + 250;
  }

  /**
   * Sea-skimming radar evasion: breaks lock on any incoming enemy missiles
   * whenever the player flies below the radar horizon (e.g. y < 60m over the sea).
   */
  public breakEnemyLocksBySeaSkimming(player: PlayerJet, minAlt: number): boolean {
    if (!player.isAlive || player.position.y >= minAlt) return false;
    let brokeAny = false;
    for (const m of this.activeMissiles) {
      if (m.isAlive && m.ownerFaction === 'enemy' && m.target === player) {
        m.target = null;
        brokeAny = true;
      }
    }
    return brokeAny;
  }

  /**
   * Returns true when a target is within the missile seeker's wider acquisition cone
   * (just before or during lock-on), triggering the AC7 moving seeker reticle to glide onto it.
   */
  public isInSeekerAcquisitionCone(player: PlayerJet, target: Entity): boolean {
    if (!target.isAlive) return false;
    player.getForward(this.forwardVec);
    this.toTargetVec.subVectors(target.position, player.position);
    const dist = this.toTargetVec.length();
    if (dist > this.seekerAcquireRange || dist <= 1) return false;
    this.toTargetVec.divideScalar(dist);
    return this.forwardVec.dot(this.toTargetVec) >= this.seekerAcquireCos;
  }

  constructor(scene: THREE.Scene, audio: AudioManager, particles: ParticleSystem, assets: AssetManager) {
    this.scene = scene;
    this.audio = audio;
    this.particles = particles;
    this.assets = assets;
  }

  public reset(): void {
    for (const m of this.activeMissiles) {
      this.scene.remove(m.mesh);
    }
    this.activeMissiles.length = 0;

    for (const b of this.activeBullets) {
      this.scene.remove(b.mesh);
    }
    this.activeBullets.length = 0;

    this.selectedTarget = null;
    this.lockedTargets = [];
    this.isLocked = false;
    this.mslSlotAmmo = 24;
    this.spSlotAmmo =
      this.spLoadout === '4AAM' || this.spLoadout === '4AGM'
        ? 40
        : this.spLoadout === '2AAM'
          ? 32
          : 0;
    this.activeWeaponSlot = this.spLoadout !== 'MSL' ? 2 : 1;
    this.loadout = this.activeWeaponSlot === 2 ? this.spLoadout : 'MSL';
    this.missileAmmo = this.activeWeaponSlot === 2 ? this.spSlotAmmo : this.mslSlotAmmo;
    this.gunAmmo = 800;
    this.flareAmmo = 6;
    this.flareCooldown = 0;
    this.tubeCooldowns[0] = 0;
    this.tubeCooldowns[1] = 0;
    this.gunCooldown = 0;
    this.setLockRangeOverride(null);
  }

  public setLoadout(loadout: MissileLoadoutKey): void {
    this.spLoadout = loadout;
    this.mslSlotAmmo = 24;
    this.spSlotAmmo =
      loadout === '4AAM' || loadout === '4AGM' ? 40 : loadout === '2AAM' ? 32 : 0;
    this.activeWeaponSlot = loadout !== 'MSL' ? 2 : 1;
    this.loadout = loadout;
    this.missileAmmo = this.activeWeaponSlot === 2 ? this.spSlotAmmo : this.mslSlotAmmo;
  }

  public switchWeapon(targetSlot?: 1 | 2): { slot: 1 | 2; name: MissileLoadoutKey } {
    // Save current slot ammo before switching
    if (this.activeWeaponSlot === 1) {
      this.mslSlotAmmo = this.missileAmmo;
    } else {
      this.spSlotAmmo = this.missileAmmo;
    }

    if (this.spLoadout === 'MSL') {
      // Only standard MSL equipped
      this.activeWeaponSlot = 1;
      this.loadout = 'MSL';
      this.missileAmmo = this.mslSlotAmmo;
      this.audio.playTargetSwitch();
      return { slot: 1, name: 'MSL' };
    }

    const nextSlot: 1 | 2 = targetSlot ?? (this.activeWeaponSlot === 1 ? 2 : 1);
    this.activeWeaponSlot = nextSlot;
    this.loadout = nextSlot === 2 ? this.spLoadout : 'MSL';
    this.missileAmmo = nextSlot === 2 ? this.spSlotAmmo : this.mslSlotAmmo;
    this.lockedTargets = [];
    this.isLocked = false;
    this.audio.playTargetSwitch();
    return { slot: nextSlot, name: this.loadout };
  }

  public getTubeReloadDuration(): number {
    return this.tubeReloadTime + (this.getMaxLocks() > 1 ? 0.6 : 0);
  }

  public getTubeChargeRatio(tubeIndex: 0 | 1): number {
    if (this.missileAmmo <= 0) return 0;
    const total = this.getTubeReloadDuration();
    const remaining = this.tubeCooldowns[tubeIndex];
    if (remaining <= 0) return 1;
    return THREE.MathUtils.clamp(1 - remaining / total, 0, 1);
  }

  /**
   * Returns how many missiles in a multi-lock salvo are currently assigned to `target`.
   */
  public getLockCountForTarget(target: Entity): number {
    const n = this.lockedTargets.length;
    if (n === 0) return 0;
    const idx = this.lockedTargets.indexOf(target);
    if (idx === -1) return 0;
    const maxLocks = this.getMaxLocks();
    if (maxLocks <= 1) return 1;
    const volley = Math.min(this.missileAmmo, maxLocks);
    let count = 0;
    for (let i = 0; i < volley; i++) {
      if (this.lockedTargets[i % n] === target) count++;
    }
    return Math.max(1, count);
  }

  public getMaxLocks(): number {
    return this.loadout === '4AAM' || this.loadout === '4AGM'
      ? 4
      : this.loadout === '2AAM'
        ? 2
        : 1;
  }

  private sortTargetsByAim(player: PlayerJet, enemies: Entity[]): Entity[] {
    player.getForward(this.forwardVec);
    const dir = new THREE.Vector3();

    return enemies
      .filter((e) => e.isAlive && e.isTargetable)
      .map((e) => {
        dir.subVectors(e.position, player.position);
        const dist = Math.max(dir.length(), 1);
        const dot = dir.divideScalar(dist).dot(this.forwardVec); // 1 = dead-center on reticle, -1 = directly behind
        // Slight distance tie-breaker so among equally centered targets, closer wins
        const score = dot - Math.min(dist / 20000, 0.15);
        return { entity: e, score };
      })
      .sort((a, b) => b.score - a.score)
      .map((item) => item.entity);
  }

  public cycleTarget(player: PlayerJet, enemies: Entity[]): void {
    const ranked = this.sortTargetsByAim(player, enemies);

    if (ranked.length === 0) {
      this.selectedTarget = null;
      this.isLocked = false;
      return;
    }

    // Ace Combat style: if the target closest to the reticle is not currently selected,
    // snap straight to it; otherwise advance to the next closest target to the reticle.
    if (!this.selectedTarget || !this.selectedTarget.isAlive || this.selectedTarget !== ranked[0]) {
      this.selectedTarget = ranked[0];
    } else {
      const idx = ranked.indexOf(this.selectedTarget);
      this.selectedTarget = ranked[(idx + 1) % ranked.length];
    }
    this.audio.playTargetSwitch();
  }

  public updateTargeting(player: PlayerJet, enemies: Entity[]): void {
    const ranked = this.sortTargetsByAim(player, enemies);

    if (!this.selectedTarget || !this.selectedTarget.isAlive) {
      this.selectedTarget = ranked[0] ?? null;
    }

    this.lockedTargets = [];
    if (!this.selectedTarget) {
      this.isLocked = false;
      return;
    }

    player.getForward(this.forwardVec);
    const maxLocks = this.getMaxLocks();
    const cosLimit = maxLocks > 1 ? Math.cos(THREE.MathUtils.degToRad(26)) : this.lockCosThreshold;

    const isInCone = (target: Entity): boolean => {
      this.toTargetVec.subVectors(target.position, player.position);
      const dist = this.toTargetVec.length();
      if (dist > this.lockMaxRange || dist <= 1) return false;
      this.toTargetVec.divideScalar(dist);
      return this.forwardVec.dot(this.toTargetVec) >= cosLimit;
    };

    // Always prioritize primary selected target first
    if (isInCone(this.selectedTarget)) {
      this.lockedTargets.push(this.selectedTarget);
    }

    // For 2AAM / 4AAM, acquire additional targets inside the multi-lock cone
    if (maxLocks > 1) {
      for (const candidate of ranked) {
        if (this.lockedTargets.length >= maxLocks) break;
        if (candidate === this.selectedTarget) continue;
        if (isInCone(candidate)) {
          this.lockedTargets.push(candidate);
        }
      }
    }

    this.isLocked = this.lockedTargets.length > 0;
  }

  public tryFireGun(player: PlayerJet): void {
    if (this.gunCooldown > 0 || this.gunAmmo <= 0 || !player.isAlive) return;

    this.gunCooldown = 0.065;
    this.gunAmmo--;
    this.gunSide *= -1;

    player.getForward(this.forwardVec);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(player.quaternion);
    const origin = player.position
      .clone()
      .addScaledVector(this.forwardVec, 5.5)
      .addScaledVector(right, this.gunSide * 1.15);

    const mesh = new THREE.Mesh(this.bulletGeom, this.bulletMat);
    mesh.position.copy(origin);
    mesh.quaternion.copy(player.quaternion);
    this.scene.add(mesh);

    const speed = player.speed + 680;
    this.activeBullets.push({
      mesh,
      velocity: this.forwardVec.clone().multiplyScalar(speed),
      life: 1.8,
      damage: 11,
      isAlive: true,
    });
  }

  public tryFireMissile(player: PlayerJet): number {
    if (this.missileAmmo <= 0 || !player.isAlive) return 0;

    const readyTube = this.tubeCooldowns[0] <= 0 ? 0 : this.tubeCooldowns[1] <= 0 ? 1 : -1;
    if (readyTube === -1) return 0;

    const maxVolley = this.getMaxLocks();
    const volleyCount = Math.min(
      this.missileAmmo,
      this.lockedTargets.length > 0 ? Math.min(maxVolley, Math.max(1, this.lockedTargets.length)) : maxVolley === 1 ? 1 : maxVolley
    );

    this.tubeCooldowns[readyTube] = this.tubeReloadTime + (maxVolley > 1 ? 0.6 : 0);
    this.missileAmmo -= volleyCount;

    const modelKey = this.loadout === 'MSL' ? 'aim9_missile' : 'aim120_missile';

    for (let i = 0; i < volleyCount; i++) {
      const slot = this.missileSlotCounter++;
      const origin = player.getHardpointWorldPosition(slot);
      const target = this.lockedTargets.length > 0 ? this.lockedTargets[i % this.lockedTargets.length] : null;
      const modelMesh = this.assets.getModel(modelKey);
      const missile = new Missile(origin, player.quaternion, target, 'player', modelMesh);
      this.scene.add(missile.mesh);
      this.activeMissiles.push(missile);
    }

    const speedFactor = THREE.MathUtils.clamp(
      (player.speed - player.minSpeed) / Math.max(1, player.maxSpeed - player.minSpeed),
      0,
      1
    );
    this.audio.playMissileFire(1.0, speedFactor);
    return volleyCount;
  }

  public spawnEnemyMissile(shooter: EnemyJet, target: PlayerJet): void {
    if (!shooter.isAlive || !target.isAlive) return;
    const fwd = shooter.getForward();
    const origin = shooter.position.clone().addScaledVector(fwd, 5.0);
    const modelMesh = this.assets.getModel('aim9_missile');
    const missile = new Missile(origin, shooter.quaternion, target, 'enemy', modelMesh);
    this.scene.add(missile.mesh);
    this.activeMissiles.push(missile);
    this.audio.playMissileFire(0.5, 0.55);
  }

  public spawnSamMissile(site: GroundTarget, target: PlayerJet): void {
    if (!site.isAlive || !target.isAlive) return;
    const origin = site.position.clone().add(new THREE.Vector3(0, 14, 0));
    const dir = target.position.clone().sub(origin).normalize();
    const launchQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    const modelMesh = this.assets.getModel('aim9_missile');
    const missile = new Missile(origin, launchQuat, target, 'enemy', modelMesh);
    // Slower SAM missile speed for Mission 01 introductory balance
    missile.speed = 235;
    this.scene.add(missile.mesh);
    this.activeMissiles.push(missile);
    this.audio.playMissileFire(0.42, 0.4);
  }

  public tryDeployFlares(player: PlayerJet): boolean {
    if (this.flareAmmo <= 0 || this.flareCooldown > 0 || !player.isAlive) return false;

    this.flareAmmo--;
    this.flareCooldown = this.flareReloadTime;

    const fwd = player.getForward();
    const back = fwd.clone().negate();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(player.quaternion);
    const decoyOrigin = player.position.clone().addScaledVector(back, 5);

    this.particles.spawnFlares(decoyOrigin, right, back);
    this.audio.playFlarePop();

    // Break lock on all incoming enemy missiles within 1150m
    for (const m of this.activeMissiles) {
      if (m.isAlive && m.ownerFaction === 'enemy' && !m.lockBroken) {
        if (m.mesh.position.distanceTo(player.position) <= 1150) {
          m.breakLock(decoyOrigin);
        }
      }
    }
    return true;
  }

  public getNearestEnemyMissileDistance(player: PlayerJet): number | null {
    if (!player.isAlive) return null;
    let nearest = Infinity;
    for (const m of this.activeMissiles) {
      if (m.isAlive && m.ownerFaction === 'enemy' && !m.lockBroken && m.target === player) {
        const d = m.mesh.position.distanceTo(player.position);
        if (d < 1600 && d < nearest) {
          nearest = d;
        }
      }
    }
    return nearest < Infinity ? nearest : null;
  }

  public hasIncomingEnemyMissile(player: PlayerJet): boolean {
    return this.getNearestEnemyMissileDistance(player) !== null;
  }

  public hasPlayerMissileNear(enemy: Entity, radius = 360): boolean {
    const rSq = radius * radius;
    for (const m of this.activeMissiles) {
      if (m.isAlive && m.ownerFaction === 'player' && m.target === enemy) {
        if (m.mesh.position.distanceToSquared(enemy.position) < rSq) {
          return true;
        }
      }
    }
    return false;
  }

  public update(dt: number): void {
    this.gunCooldown = Math.max(0, this.gunCooldown - dt);
    this.flareCooldown = Math.max(0, this.flareCooldown - dt);
    this.tubeCooldowns[0] = Math.max(0, this.tubeCooldowns[0] - dt);
    this.tubeCooldowns[1] = Math.max(0, this.tubeCooldowns[1] - dt);

    for (let i = this.activeMissiles.length - 1; i >= 0; i--) {
      const m = this.activeMissiles[i];
      m.update(dt, (pos) => this.particles.spawnSmoke(pos));
      if (!m.isAlive) {
        this.scene.remove(m.mesh);
        this.activeMissiles.splice(i, 1);
      }
    }

    for (let i = this.activeBullets.length - 1; i >= 0; i--) {
      const b = this.activeBullets[i];
      b.life -= dt;
      if (b.life <= 0 || !b.isAlive) {
        this.scene.remove(b.mesh);
        this.activeBullets.splice(i, 1);
        continue;
      }
      b.mesh.position.addScaledVector(b.velocity, dt);
    }
  }
}
