import * as THREE from 'three';
import { ExplosionManager } from './ExplosionManager';

interface PooledParticle {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
  growRate: number;
  gravity: number;
  baseOpacity: number;
  active: boolean;
}

export class ParticleSystem {
  public readonly explosions: ExplosionManager;
  private readonly scene: THREE.Scene;
  private readonly smokePool: PooledParticle[] = [];
  private readonly sparkPool: PooledParticle[] = [];
  private cameraPosRef: THREE.Vector3 | undefined;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.explosions = new ExplosionManager(scene);
    this.initPools();
  }

  public setCameraPositionRef(pos: THREE.Vector3): void {
    this.cameraPosRef = pos;
  }

  public setOceanEnvironment(isOcean: boolean): void {
    this.explosions.setOceanEnvironment(isOcean);
  }

  private initPools(): void {
    // 1. Light missile trail smoke
    const smokeGeom = new THREE.DodecahedronGeometry(0.9, 0);
    for (let i = 0; i < 160; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xd9e4eb,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(smokeGeom, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.smokePool.push({
        mesh,
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        growRate: 3.5,
        gravity: 0,
        baseOpacity: 0.5,
        active: false,
      });
    }

    // 2. Incandescent sparks & decoy flares
    const sparkGeom = new THREE.BoxGeometry(0.65, 0.65, 2.6);
    for (let i = 0; i < 120; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd257,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(sparkGeom, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.sparkPool.push({
        mesh,
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 0.8,
        growRate: 0,
        gravity: 48,
        baseOpacity: 1,
        active: false,
      });
    }
  }

  public spawnSmoke(position: THREE.Vector3): void {
    const p = this.smokePool.find((item) => !item.active);
    if (!p) return;
    p.active = true;
    p.life = 0.75;
    p.maxLife = 0.75;
    p.growRate = 3.2;
    p.gravity = 0;
    p.baseOpacity = 0.5;
    p.mesh.position.copy(position);
    p.mesh.scale.setScalar(0.8);
    p.mesh.visible = true;
    p.velocity.set((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4);
    (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.5;
  }

  public spawnExplosion(position: THREE.Vector3, scale = 1): void {
    this.explosions.spawnExplosion(position, scale, this.cameraPosRef);
  }

  public spawnSmokePuff(position: THREE.Vector3, scale = 1.0, opacity = 0.65): void {
    this.explosions.spawnSmokePuff(position, scale, opacity);
  }

  public scheduleExplosion(
    position: THREE.Vector3,
    scale: number,
    delaySec: number,
    onTrigger?: () => void
  ): void {
    this.explosions.scheduleExplosion(position, scale, delaySec, onTrigger);
  }

  public applyCameraShake(camera: THREE.Camera, dt: number): void {
    this.explosions.applyCameraShake(camera, dt);
  }

  public spawnFlares(origin: THREE.Vector3, rightVec: THREE.Vector3, backVec: THREE.Vector3): void {
    for (let i = 0; i < 8; i++) {
      const s = this.sparkPool.find((item) => !item.active);
      if (!s) break;
      const side = i % 2 === 0 ? 1 : -1;
      s.active = true;
      s.life = 1.4 + Math.random() * 0.5;
      s.maxLife = s.life;
      s.growRate = 0;
      s.gravity = 18;
      s.baseOpacity = 1.0;
      s.mesh.position.copy(origin).addScaledVector(backVec, 3 + i * 0.6);
      s.mesh.scale.set(2.2, 2.2, 1.4);
      s.mesh.visible = true;
      s.velocity
        .copy(rightVec)
        .multiplyScalar(side * (28 + Math.random() * 34))
        .addScaledVector(backVec, 24 + Math.random() * 20);
      s.velocity.y -= 18 + Math.random() * 16;
      const mat = s.mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(i % 2 === 0 ? 0xfff0a8 : 0xffaa33);
      mat.opacity = 1;
      this.spawnSmoke(s.mesh.position);
    }
  }

  public spawnHitSpark(position: THREE.Vector3): void {
    for (let i = 0; i < 4; i++) {
      const s = this.sparkPool.find((item) => !item.active);
      if (!s) break;
      s.active = true;
      s.life = 0.25;
      s.maxLife = 0.25;
      s.growRate = 0;
      s.gravity = 25;
      s.baseOpacity = 1.0;
      s.mesh.position.copy(position);
      s.mesh.scale.setScalar(0.8);
      s.mesh.visible = true;
      s.velocity.set(
        (Math.random() - 0.5) * 70,
        (Math.random() - 0.5) * 70,
        (Math.random() - 0.5) * 70
      );
      (s.mesh.material as THREE.MeshBasicMaterial).color.setHex(0xffe07a);
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = 1;
    }
  }

  public update(dt: number): void {
    this.explosions.update(dt, this.cameraPosRef);
    this.updatePool(this.smokePool, dt);
    this.updatePool(this.sparkPool, dt);
  }

  private updatePool(pool: PooledParticle[], dt: number): void {
    for (const p of pool) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      if (p.gravity !== 0) {
        p.velocity.y -= p.gravity * dt;
      }
      p.mesh.position.addScaledVector(p.velocity, dt);
      if (p.growRate > 0) {
        p.mesh.scale.addScalar(p.growRate * dt);
      }
      const ratio = p.life / p.maxLife;
      const mat = p.mesh.material as THREE.Material & { opacity: number };
      mat.opacity = ratio * p.baseOpacity;
    }
  }

  public clear(): void {
    this.explosions.clear();
    for (const pool of [this.smokePool, this.sparkPool]) {
      for (const p of pool) {
        p.active = false;
        p.mesh.visible = false;
      }
    }
  }
}
