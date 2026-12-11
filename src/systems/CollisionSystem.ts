import * as THREE from 'three';
import { Entity } from '../entities/Entity';
import { PlayerJet } from '../entities/PlayerJet';
import { WeaponSystem } from './WeaponSystem';
import { ParticleSystem } from './ParticleSystem';
import { AudioManager } from '../core/AudioManager';

export interface TerrainCheckResult {
  agl: number;
  pullUpWarning: boolean;
  crashed: boolean;
}

export class CollisionSystem {
  private readonly raycaster = new THREE.Raycaster();
  private readonly downDir = new THREE.Vector3(0, -1, 0);
  private readonly rayOrigin = new THREE.Vector3();

  public checkTerrain(player: PlayerJet, terrainObjects: THREE.Object3D[]): TerrainCheckResult {
    this.rayOrigin.set(player.position.x, player.position.y + 40, player.position.z);
    this.raycaster.set(this.rayOrigin, this.downDir);
    this.raycaster.far = 4000;

    let groundY = 0;
    if (terrainObjects.length > 0) {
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
    onPlayerHit: (damage: number, killed: boolean) => void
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
            audio.playExplosion(killed ? 1.0 : 0.65);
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
          audio.playExplosion(killed ? 1.2 : 0.85);
          onPlayerHit(missile.damage, killed);
        }
      }

      // Check missile hitting military buildings
      if (!impacted) {
        for (const box of structureColliders) {
          if (box.distanceToPoint(missile.mesh.position) <= 2.5) {
            impacted = true;
            particles.spawnExplosion(missile.mesh.position, 1.0);
            audio.playExplosion(0.75);
            break;
          }
        }
      }

      // Check missile hitting ground
      if (!impacted && missile.mesh.position.y < 160 && terrainObjects.length > 0) {
        this.rayOrigin.set(missile.mesh.position.x, missile.mesh.position.y + 20, missile.mesh.position.z);
        this.raycaster.set(this.rayOrigin, this.downDir);
        this.raycaster.far = 30;
        const hits = this.raycaster.intersectObjects(terrainObjects, true);
        if (hits.length > 0 && missile.mesh.position.y <= hits[0].point.y + 2.5) {
          impacted = true;
          particles.spawnExplosion(missile.mesh.position, 0.9);
          audio.playExplosion(0.6);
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
            audio.playExplosion(0.95);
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
}
