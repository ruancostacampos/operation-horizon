import * as THREE from 'three';
import { Entity } from '../entities/Entity';
import { PlayerJet } from '../entities/PlayerJet';
import { EnemyJet } from '../entities/EnemyJet';
import { WeaponSystem } from './WeaponSystem';
import { ParticleSystem } from './ParticleSystem';
import { AudioManager } from '../core/AudioManager';

export interface TerrainCheckResult {
  agl: number;
  pullUpWarning: boolean;
  crashed: boolean;
}

export interface AircraftCollisionHit {
  a: PlayerJet | EnemyJet;
  b: EnemyJet;
  severity: 'critical' | 'graze';
  impactPoint: THREE.Vector3;
}

interface HitSphereDef {
  x: number;
  y: number;
  z: number;
  r: number;
  critical: boolean;
}

/**
 * Anatomical collision zones in aircraft local space (+Z = nose, +Y = up, ±X = wings).
 * Critical zones: nose/cockpit, fuselage, tail, engines/inner wings -> fatal mid-air collision.
 * Wingtip zones: outer wingtips -> glancing wingtip scrape if only wingtips touch.
 */
const AIRCRAFT_HIT_SPHERES: readonly HitSphereDef[] = [
  // Sensitive / critical zones
  { x: 0, y: 0, z: 2.3, r: 2.2, critical: true },      // Nose / cockpit
  { x: 0, y: 0, z: -0.6, r: 2.4, critical: true },     // Center fuselage
  { x: 0, y: 0.4, z: -4.0, r: 1.9, critical: true },   // Rear fuselage / tail
  { x: -3.2, y: 0, z: 0.5, r: 2.0, critical: true },   // Left engine / inner wing
  { x: 3.2, y: 0, z: 0.5, r: 2.0, critical: true },    // Right engine / inner wing
  // Non-fatal wingtip zones (glancing scrape)
  { x: -6.4, y: 0, z: -0.2, r: 1.7, critical: false }, // Left outer wingtip
  { x: 6.4, y: 0, z: -0.2, r: 1.7, critical: false },  // Right outer wingtip
];

export class CollisionSystem {
  private readonly raycaster = new THREE.Raycaster();
  private readonly downDir = new THREE.Vector3(0, -1, 0);
  private readonly rayOrigin = new THREE.Vector3();
  private readonly worldCentersA: THREE.Vector3[] = AIRCRAFT_HIT_SPHERES.map(() => new THREE.Vector3());
  private readonly worldCentersB: THREE.Vector3[] = AIRCRAFT_HIT_SPHERES.map(() => new THREE.Vector3());
  private readonly grazeCooldowns = new Map<string, number>();

  public checkTerrain(
    player: PlayerJet,
    terrainObjects: THREE.Object3D[],
    getTerrainHeight?: (x: number, z: number) => number
  ): TerrainCheckResult {
    let groundY = 0;
    if (getTerrainHeight) {
      groundY = getTerrainHeight(player.position.x, player.position.z);
    } else if (terrainObjects.length > 0) {
      this.rayOrigin.set(player.position.x, player.position.y + 40, player.position.z);
      this.raycaster.set(this.rayOrigin, this.downDir);
      this.raycaster.far = 4000;
      const hits = this.raycaster.intersectObjects(terrainObjects, true);
      if (hits.length > 0) {
        groundY = hits[0].point.y;
      }
    }

    const agl = Math.max(0, player.position.y - groundY);
    const forward = player.getForward();
    const isDiving = forward.y < -0.18;

    const pullUpWarning = agl < 110 || (isDiving && agl < 210);
    const crashed = agl < 5.5;

    return { agl, pullUpWarning, crashed };
  }

  public checkStructureCollision(
    player: PlayerJet,
    structureColliders: THREE.Box3[],
    groundTargets: Entity[]
  ): boolean {
    if (!player.isAlive) return false;
    const playerRadius = player.hitRadius * 0.78;

    // 1. Check military base buildings (hangars, ATC tower, fuel silos, warehouses)
    for (const box of structureColliders) {
      if (box.distanceToPoint(player.position) <= playerRadius) {
        return true;
      }
    }

    // 2. Check direct impact with alive ground structures (bunkers, radar towers, SAM pads)
    for (const gt of groundTargets) {
      if (!gt.isAlive) continue;
      const center = gt.position.clone();
      center.y += 6;
      if (player.position.distanceTo(center) <= gt.hitRadius * 0.72 + playerRadius * 0.6) {
        return true;
      }
    }

    return false;
  }

  public resolveProjectiles(
    weapons: WeaponSystem,
    player: PlayerJet,
    enemies: Entity[],
    terrainObjects: THREE.Object3D[],
    structureColliders: THREE.Box3[],
    particles: ParticleSystem,
    audio: AudioManager,
    onEnemyKilled: (enemy: Entity, weaponName: 'MSL' | 'GUN') => void,
    onPlayerHit: (damage: number, killed: boolean) => void,
    getTerrainHeight?: (x: number, z: number) => number
  ): void {
    // 1. Missiles vs Enemies (player missiles) & vs Player (enemy missiles)
    for (const missile of weapons.activeMissiles) {
      if (!missile.isAlive) continue;

      let impacted = false;

      if (missile.ownerFaction === 'player') {
        for (const enemy of enemies) {
          if (!enemy.isAlive) continue;
          const dist = missile.mesh.position.distanceTo(enemy.position);
          if (dist <= enemy.hitRadius + missile.blastRadius * 0.55) {
            impacted = true;
            const killed = enemy.takeDamage(missile.damage);
            particles.spawnExplosion(enemy.position, killed ? 1.6 : 0.9);
            audio.playExplosion(killed ? 1.0 : 0.65, enemy.position);
            if (killed) {
              onEnemyKilled(enemy, 'MSL');
            } else {
              audio.playHitMarker();
            }
            break;
          }
        }
      } else if (player.isAlive) {
        // Enemy homing missile vs Player (tighter hitbox so high-G turns can cleanly dodge)
        const dist = missile.mesh.position.distanceTo(player.position);
        if (dist <= player.hitRadius + 4.0) {
          impacted = true;
          const killed = player.takeDamage(missile.damage);
          particles.spawnExplosion(player.position, killed ? 2.1 : 1.1);
          audio.playExplosion(killed ? 1.2 : 0.85, player.position);
          onPlayerHit(missile.damage, killed);
        }
      }

      // Check missile hitting military buildings
      if (!impacted) {
        for (const box of structureColliders) {
          if (box.distanceToPoint(missile.mesh.position) <= 2.5) {
            impacted = true;
            particles.spawnExplosion(missile.mesh.position, 1.0);
            audio.playExplosion(0.75, missile.mesh.position);
            break;
          }
        }
      }

      // Check missile hitting ground (O(1) height lookup when available — zero CPU raycast!)
      if (!impacted && missile.mesh.position.y < 680) {
        if (getTerrainHeight) {
          const groundY = getTerrainHeight(missile.mesh.position.x, missile.mesh.position.z);
          if (missile.mesh.position.y <= groundY + 2.5) {
            impacted = true;
            particles.spawnExplosion(missile.mesh.position, 0.9);
            audio.playExplosion(0.6, missile.mesh.position);
          }
        } else if (missile.mesh.position.y < 160 && terrainObjects.length > 0) {
          this.rayOrigin.set(missile.mesh.position.x, missile.mesh.position.y + 20, missile.mesh.position.z);
          this.raycaster.set(this.rayOrigin, this.downDir);
          this.raycaster.far = 30;
          const hits = this.raycaster.intersectObjects(terrainObjects, true);
          if (hits.length > 0 && missile.mesh.position.y <= hits[0].point.y + 2.5) {
            impacted = true;
            particles.spawnExplosion(missile.mesh.position, 0.9);
            audio.playExplosion(0.6, missile.mesh.position);
          }
        }
      }

      if (impacted) {
        missile.isAlive = false;
      }
    }

    // 2. Vulcan Gun Bullets vs Enemies
    for (const bullet of weapons.activeBullets) {
      if (!bullet.isAlive) continue;

      for (const enemy of enemies) {
        if (!enemy.isAlive) continue;
        const dist = bullet.mesh.position.distanceTo(enemy.position);
        if (dist <= enemy.hitRadius + 4.8) {
          bullet.isAlive = false;
          const killed = enemy.takeDamage(bullet.damage);
          if (killed) {
            particles.spawnExplosion(enemy.position, 1.45);
            audio.playExplosion(0.95, enemy.position);
            onEnemyKilled(enemy, 'GUN');
          } else {
            particles.spawnHitSpark(bullet.mesh.position);
            audio.playHitMarker();
          }
          break;
        }
      }
    }
  }

  public clearCooldowns(): void {
    this.grazeCooldowns.clear();
  }

  /**
   * Checks mid-air aircraft-to-aircraft collisions (Player vs Enemy and Enemy vs Enemy).
   * - Sensitive/critical part hit (nose, cockpit, fuselage, tail, engines/inner wing): BOTH destroyed.
   * - Wingtip-only graze: heavy structural scrape damage + separation push.
   */
  public checkAircraftCollisions(
    player: PlayerJet,
    enemyJets: EnemyJet[],
    dt: number
  ): AircraftCollisionHit[] {
    // Tick down graze cooldowns
    for (const [key, ttl] of this.grazeCooldowns.entries()) {
      const next = ttl - dt;
      if (next <= 0) {
        this.grazeCooldowns.delete(key);
      } else {
        this.grazeCooldowns.set(key, next);
      }
    }

    const hits: AircraftCollisionHit[] = [];

    // 1. Player vs Enemy aircraft
    if (player.isAlive) {
      for (const enemy of enemyJets) {
        if (!enemy.isAlive) continue;
        const scaleB = enemy.aiProfile === 'bomber' ? 1.75 : 1.0;
        const res = this.testAircraftPair(player, 1.0, enemy, scaleB, 1.0, false);
        if (res) {
          if (res.severity === 'graze') {
            const pairKey = `p:${enemy.id}`;
            if (this.grazeCooldowns.has(pairKey)) continue;
            this.grazeCooldowns.set(pairKey, 0.45);
          }
          hits.push({ a: player, b: enemy, severity: res.severity, impactPoint: res.impactPoint });
          if (res.severity === 'critical') break; // Player is destroyed
        }
      }
    }

    // 2. Enemy vs Enemy aircraft (critical fuselage/engine collisions only)
    for (let i = 0; i < enemyJets.length; i++) {
      const a = enemyJets[i];
      if (!a.isAlive) continue;
      const scaleA = a.aiProfile === 'bomber' ? 1.75 : 1.0;
      for (let j = i + 1; j < enemyJets.length; j++) {
        const b = enemyJets[j];
        if (!b.isAlive) continue;
        const scaleB = b.aiProfile === 'bomber' ? 1.75 : 1.0;
        const res = this.testAircraftPair(a, scaleA, b, scaleB, 0.85, true);
        if (res) {
          hits.push({ a, b, severity: 'critical', impactPoint: res.impactPoint });
          break;
        }
      }
    }

    return hits;
  }

  private testAircraftPair(
    a: Entity,
    scaleA: number,
    b: Entity,
    scaleB: number,
    radiusFactor: number,
    criticalOnly: boolean
  ): { severity: 'critical' | 'graze'; impactPoint: THREE.Vector3 } | null {
    // Fast broad-phase rejection
    const broadRadius = (8.5 * scaleA + 8.5 * scaleB) * radiusFactor;
    if (a.position.distanceToSquared(b.position) > broadRadius * broadRadius) {
      return null;
    }

    const qA = a.mesh.quaternion;
    const qB = b.mesh.quaternion;
    const posA = a.position;
    const posB = b.position;

    for (let i = 0; i < AIRCRAFT_HIT_SPHERES.length; i++) {
      const def = AIRCRAFT_HIT_SPHERES[i];
      this.worldCentersA[i].set(def.x * scaleA, def.y * scaleA, def.z * scaleA).applyQuaternion(qA).add(posA);
      this.worldCentersB[i].set(def.x * scaleB, def.y * scaleB, def.z * scaleB).applyQuaternion(qB).add(posB);
    }

    let grazePoint: THREE.Vector3 | null = null;

    for (let i = 0; i < AIRCRAFT_HIT_SPHERES.length; i++) {
      const defA = AIRCRAFT_HIT_SPHERES[i];
      if (criticalOnly && !defA.critical) continue;
      const rA = defA.r * scaleA * radiusFactor;
      const cA = this.worldCentersA[i];

      for (let j = 0; j < AIRCRAFT_HIT_SPHERES.length; j++) {
        const defB = AIRCRAFT_HIT_SPHERES[j];
        if (criticalOnly && !defB.critical) continue;
        const rB = defB.r * scaleB * radiusFactor;
        const sumR = rA + rB;
        const cB = this.worldCentersB[j];

        if (cA.distanceToSquared(cB) <= sumR * sumR) {
          const mid = new THREE.Vector3().addVectors(cA, cB).multiplyScalar(0.5);
          // If EITHER colliding part is a sensitive/critical zone -> fatal mid-air collision (both destroyed)
          if (defA.critical || defB.critical) {
            return { severity: 'critical', impactPoint: mid };
          }
          if (!grazePoint) {
            grazePoint = mid;
          }
        }
      }
    }

    if (grazePoint) {
      return { severity: 'graze', impactPoint: grazePoint };
    }
    return null;
  }
}
