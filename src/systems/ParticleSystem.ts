import * as THREE from 'three';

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

interface FlashLight {
  light: THREE.PointLight;
  life: number;
  maxLife: number;
}

export class ParticleSystem {
  private readonly scene: THREE.Scene;
  private readonly smokePool: PooledParticle[] = [];
  private readonly darkSmokePool: PooledParticle[] = [];
  private readonly explosionPool: PooledParticle[] = [];
  private readonly shockwavePool: PooledParticle[] = [];
  private readonly sparkPool: PooledParticle[] = [];
  private readonly flashLight: FlashLight;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const pl = new THREE.PointLight(0xff9438, 0, 420, 1.6);
    this.scene.add(pl);
    this.flashLight = { light: pl, life: 0, maxLife: 0.4 };
    this.initPools();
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

    // 2. Dense dark rising explosion smoke plumes (Ace Combat 7 style)
    const darkSmokeGeom = new THREE.IcosahedronGeometry(3.2, 1);
    for (let i = 0; i < 64; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x1c1e22,
        roughness: 1.0,
        metalness: 0.0,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(darkSmokeGeom, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.darkSmokePool.push({
        mesh,
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 2.2,
        growRate: 8,
        gravity: -4,
        baseOpacity: 0.8,
        active: false,
      });
    }

    // 3. Multi-layered fireballs (bright white-gold core -> orange -> crimson)
    const expGeom = new THREE.IcosahedronGeometry(2.6, 1);
    for (let i = 0; i < 72; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff7b29,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(expGeom, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.explosionPool.push({
        mesh,
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 0.8,
        growRate: 14,
        gravity: 0,
        baseOpacity: 0.95,
        active: false,
      });
    }

    // 4. Expanding shockwave rings
    const ringGeom = new THREE.RingGeometry(1.4, 2.2, 24);
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffdf9e,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeom, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.shockwavePool.push({
        mesh,
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 0.45,
        growRate: 70,
        gravity: 0,
        baseOpacity: 0.72,
        active: false,
      });
    }

    // 5. Incandescent sparks & burning debris
    const sparkGeom = new THREE.BoxGeometry(0.65, 0.65, 2.6);
    for (let i = 0; i < 140; i++) {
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
    // 1. Dynamic warm explosion flash light (illuminates nearby terrain/aircraft + triggers bloom)
    this.flashLight.light.position.copy(position);
    this.flashLight.light.intensity = 18 * scale;
    this.flashLight.life = 0.42;
    this.flashLight.maxLife = 0.42;

    // 2. Shockwave ring expanding outward
    const sw = this.shockwavePool.find((item) => !item.active);
    if (sw) {
      sw.active = true;
      sw.life = 0.42;
      sw.maxLife = 0.42;
      sw.growRate = 55 * scale;
      sw.baseOpacity = 0.78;
      sw.mesh.position.copy(position);
      sw.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
      sw.mesh.scale.setScalar(1.2 * scale);
      sw.mesh.visible = true;
      sw.velocity.set(0, 0, 0);
      (sw.mesh.material as THREE.MeshBasicMaterial).opacity = 0.78;
    }

    // 3. Blinding white-gold inner core + fiery orange/crimson outer fireballs
    const firePalette = [0xfff4c2, 0xffd252, 0xff7a1a, 0xff4512, 0xd9260a];
    for (let i = 0; i < 9; i++) {
      const p = this.explosionPool.find((item) => !item.active);
      if (!p) break;
      const isCore = i < 2;
      p.active = true;
      p.life = (isCore ? 0.28 : 0.65) + Math.random() * 0.35;
      p.maxLife = p.life;
      p.growRate = (isCore ? 22 : 13 + Math.random() * 9) * scale;
      p.gravity = 0;
      p.baseOpacity = isCore ? 1.0 : 0.92;
      p.mesh.position.copy(position).add(
        new THREE.Vector3(
          (Math.random() - 0.5) * 9 * scale,
          (Math.random() - 0.5) * 9 * scale,
          (Math.random() - 0.5) * 9 * scale
        )
      );
      p.mesh.scale.setScalar((isCore ? 1.6 : 1.2) * scale);
      p.mesh.visible = true;
      p.velocity.set(
        (Math.random() - 0.5) * 32 * scale,
        (Math.random() * 26 + 6) * scale,
        (Math.random() - 0.5) * 32 * scale
      );
      const mat = p.mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(firePalette[i % firePalette.length]);
      mat.opacity = p.baseOpacity;
    }

    // 4. Dense dark billowing smoke cloud rising above the blast
    for (let i = 0; i < 8; i++) {
      const ds = this.darkSmokePool.find((item) => !item.active);
      if (!ds) break;
      ds.active = true;
      ds.life = 1.6 + Math.random() * 1.1;
      ds.maxLife = ds.life;
      ds.growRate = (7 + Math.random() * 5) * scale;
      ds.gravity = -6; // gently rises upward
      ds.baseOpacity = 0.76;
      ds.mesh.position.copy(position).add(
        new THREE.Vector3(
          (Math.random() - 0.5) * 14 * scale,
          Math.random() * 8 * scale,
          (Math.random() - 0.5) * 14 * scale
        )
      );
      ds.mesh.scale.setScalar(1.5 * scale);
      ds.mesh.visible = true;
      ds.velocity.set(
        (Math.random() - 0.5) * 20 * scale,
        (12 + Math.random() * 18) * scale,
        (Math.random() - 0.5) * 20 * scale
      );
      (ds.mesh.material as THREE.MeshStandardMaterial).opacity = ds.baseOpacity;
    }

    // 5. Incandescent sparks & dark debris streaks arcing with gravity
    for (let i = 0; i < 20; i++) {
      const s = this.sparkPool.find((item) => !item.active);
      if (!s) break;
      s.active = true;
      s.life = 0.65 + Math.random() * 0.65;
      s.maxLife = s.life;
      s.growRate = 0;
      s.gravity = 55;
      s.baseOpacity = 1.0;
      s.mesh.position.copy(position);
      s.mesh.scale.setScalar((0.75 + Math.random() * 0.65) * scale);
      s.mesh.visible = true;
      s.velocity.set(
        (Math.random() - 0.5) * 175 * scale,
        (Math.random() * 135 + 25) * scale,
        (Math.random() - 0.5) * 175 * scale
      );
      s.mesh.lookAt(position.clone().add(s.velocity));
      const mat = s.mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(i % 4 === 0 ? 0x2a2420 : i % 2 === 0 ? 0xffe07a : 0xff7b29);
      mat.opacity = 1;
    }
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
    if (this.flashLight.life > 0) {
      this.flashLight.life = Math.max(0, this.flashLight.life - dt);
      const ratio = this.flashLight.life / this.flashLight.maxLife;
      this.flashLight.light.intensity = ratio * ratio * 18;
    }

    this.updatePool(this.smokePool, dt);
    this.updatePool(this.darkSmokePool, dt);
    this.updatePool(this.explosionPool, dt);
    this.updatePool(this.shockwavePool, dt);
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
    this.flashLight.life = 0;
    this.flashLight.light.intensity = 0;
    for (const pool of [
      this.smokePool,
      this.darkSmokePool,
      this.explosionPool,
      this.shockwavePool,
      this.sparkPool,
    ]) {
      for (const p of pool) {
        p.active = false;
        p.mesh.visible = false;
      }
    }
  }
}
