import * as THREE from 'three';
import { Entity, type Faction } from './Entity';

export class Missile {
  public readonly mesh: THREE.Group;
  public readonly ownerFaction: Faction;
  public target: Entity | null;
  public readonly velocity = new THREE.Vector3();
  public readonly speed: number;
  public readonly damage: number;
  public readonly blastRadius = 15;
  public life: number;
  public isAlive = true;
  public lockBroken = false;

  private readonly turnRate: number;
  private smokeAccumulator = 0;
  private readonly desiredDir = new THREE.Vector3();
  private readonly currentDir = new THREE.Vector3();
  private readonly lookMatrix = new THREE.Matrix4();
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  constructor(
    origin: THREE.Vector3,
    initialQuat: THREE.Quaternion,
    target: Entity | null,
    ownerFaction: Faction = 'player',
    modelMesh?: THREE.Object3D | null
  ) {
    this.ownerFaction = ownerFaction;
    this.target = target;
    this.speed = ownerFaction === 'player' ? 385 : 265;
    this.damage = ownerFaction === 'player' ? 65 : 30;
    this.turnRate = ownerFaction === 'player' ? 6.2 : 2.15;
    this.life = ownerFaction === 'player' ? 7.5 : 8.0;

    this.mesh = new THREE.Group();

    const exhaustColor = ownerFaction === 'player' ? 0xffb347 : 0xff3b30;

    if (modelMesh) {
      this.mesh.add(modelMesh);
    } else {
      const bodyColor = ownerFaction === 'player' ? 0xe6eef5 : 0x30363d;
      const tipColor = ownerFaction === 'player' ? 0xff3b30 : 0xff1e00;
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.28, 3.8, 6),
        new THREE.MeshStandardMaterial({ color: bodyColor, metalness: 0.4, roughness: 0.35 })
      );
      body.rotation.x = Math.PI / 2;
      this.mesh.add(body);

      const tip = new THREE.Mesh(
        new THREE.ConeGeometry(0.24, 0.95, 6),
        new THREE.MeshStandardMaterial({ color: tipColor, roughness: 0.4 })
      );
      tip.rotation.x = Math.PI / 2;
      tip.position.z = 2.3;
      this.mesh.add(tip);
    }

    const exhaust = new THREE.Mesh(
      new THREE.SphereGeometry(ownerFaction === 'player' ? 0.36 : 0.52, 6, 6),
      new THREE.MeshBasicMaterial({ color: exhaustColor })
    );
    exhaust.position.z = -1.75;
    this.mesh.add(exhaust);

    this.mesh.position.copy(origin);
    this.mesh.quaternion.copy(initialQuat);
    this.currentDir.set(0, 0, 1).applyQuaternion(initialQuat).normalize();
    this.velocity.copy(this.currentDir).multiplyScalar(this.speed);
  }

  public breakLock(decoyPos?: THREE.Vector3): void {
    this.lockBroken = true;
    this.target = null;
    if (decoyPos) {
      // Veer slightly toward the flare decoy and lose tracking
      this.desiredDir.subVectors(decoyPos, this.mesh.position).normalize();
      this.currentDir.lerp(this.desiredDir, 0.35).normalize();
    }
    this.life = Math.min(this.life, 1.4);
  }

  public update(dt: number, spawnSmoke: (pos: THREE.Vector3) => void): void {
    if (!this.isAlive) return;

    this.life -= dt;
    if (this.life <= 0) {
      this.isAlive = false;
      return;
    }

    // 3D Proportional Navigation / Lead Pursuit
    if (!this.lockBroken && this.target && this.target.isAlive) {
      const dist = this.mesh.position.distanceTo(this.target.position);
      const timeToImpact = Math.min(2.0, dist / this.speed);
      const intercept = this.target.position
        .clone()
        .addScaledVector(this.target.velocity, timeToImpact * (this.ownerFaction === 'player' ? 0.75 : 0.38));
      this.desiredDir.subVectors(intercept, this.mesh.position).normalize();

      // Enemy missile seeker loses lock if player executes a sharp high-G turn near impact
      const forwardDot = this.currentDir.dot(this.desiredDir);
      if (this.ownerFaction === 'enemy' && ((forwardDot < 0.65 && dist < 260) || (forwardDot < 0.35 && dist < 500))) {
        this.breakLock();
      } else {
        const turnStrength = Math.min(1, dt * this.turnRate);
        this.currentDir.lerp(this.desiredDir, turnStrength).normalize();
      }

      const lookAtPos = this.mesh.position.clone().sub(this.currentDir);
      this.lookMatrix.lookAt(this.mesh.position, lookAtPos, this.upVec);
      this.mesh.quaternion.setFromRotationMatrix(this.lookMatrix);
    }

    this.velocity.copy(this.currentDir).multiplyScalar(this.speed);
    this.mesh.position.addScaledVector(this.velocity, dt);

    // Emit smoke trail
    this.smokeAccumulator += dt;
    if (this.smokeAccumulator >= 0.025) {
      this.smokeAccumulator = 0;
      const tailPos = this.mesh.position.clone().addScaledVector(this.currentDir, -2.2);
      spawnSmoke(tailPos);
    }
  }
}
