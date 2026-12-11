import * as THREE from 'three';
import { Entity } from './Entity';
import { PlayerJet } from './PlayerJet';

type AIState = 'patrol' | 'intercept' | 'attack' | 'evade';

export class EnemyJet extends Entity {
  private readonly patrolCenter: THREE.Vector3;
  private readonly patrolRadius: number;
  private readonly patrolAltitude: number;
  private patrolAngle: number;
  private state: AIState = 'patrol';
  private evadeTimer = 0;
  private evadeSign = 1;
  private missileCooldown: number;

  private readonly propellers: THREE.Object3D[] = [];
  private readonly targetDir = new THREE.Vector3();
  private readonly desiredQuat = new THREE.Quaternion();
  private readonly bankQuat = new THREE.Quaternion();
  private readonly lookMatrix = new THREE.Matrix4();
  private readonly forwardVec = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly localZ = new THREE.Vector3(0, 0, 1);

  constructor(params: {
    name: string;
    mesh: THREE.Object3D;
    patrolCenter: THREE.Vector3;
    patrolRadius: number;
    patrolAltitude: number;
    initialAngle: number;
  }) {
    super({
      name: params.name,
      faction: 'enemy',
      category: 'air',
      mesh: params.mesh,
      maxHp: 65,
      hitRadius: 9.0,
      isTargetable: true,
      scoreValue: 500,
    });

    this.patrolCenter = params.patrolCenter.clone();
    this.patrolRadius = params.patrolRadius;
    this.patrolAltitude = params.patrolAltitude;
    this.patrolAngle = params.initialAngle;
    this.speed = 115 + Math.random() * 20;
    // Stagger initial missile cooldowns so enemies don't all fire simultaneously
    this.missileCooldown = 4.5 + Math.random() * 5.5;

    const startX = this.patrolCenter.x + Math.cos(this.patrolAngle) * this.patrolRadius;
    const startZ = this.patrolCenter.z + Math.sin(this.patrolAngle) * this.patrolRadius;
    this.mesh.position.set(startX, this.patrolAltitude, startZ);

    this.mesh.traverse((child) => {
      if (child.userData?.isPropeller) {
        this.propellers.push(child);
      }
    });
  }

  public updateAI(
    dt: number,
    player: PlayerJet,
    incomingThreatNear: boolean,
    onFireMissile: (shooter: EnemyJet) => void
  ): void {
    if (!this.isAlive) return;

    // Spin propellers
    for (const prop of this.propellers) {
      if (prop.userData?.propAxis === 'x') {
        prop.rotation.x += dt * 42;
      } else {
        prop.rotation.z += dt * 42;
      }
    }

    this.missileCooldown = Math.max(0, this.missileCooldown - dt);

    const playerPos = player.position;
    const distToPlayer = this.mesh.position.distanceTo(playerPos);

    // Threat reaction: jink hard if a player missile is closing in
    if (incomingThreatNear && this.evadeTimer <= 0) {
      this.evadeTimer = 2.8;
      this.evadeSign = Math.random() < 0.5 ? -1 : 1;
    }

    if (this.evadeTimer > 0) {
      this.evadeTimer -= dt;
      this.state = 'evade';
    } else if (distToPlayer < 1250) {
      this.state = 'attack';
    } else if (distToPlayer < 2100) {
      this.state = 'intercept';
    } else {
      this.state = 'patrol';
    }

    this.getForward(this.forwardVec);

    if (this.state === 'evade') {
      // High-G perpendicular break turn + climb
      const away = new THREE.Vector3().subVectors(this.mesh.position, playerPos).normalize();
      const perp = new THREE.Vector3(-away.z * this.evadeSign, 0.35, away.x * this.evadeSign).normalize();
      this.targetDir.copy(away).multiplyScalar(0.45).addScaledVector(perp, 0.55).normalize();
      this.speed = THREE.MathUtils.lerp(this.speed, 165, dt * 2.0);
    } else if (this.state === 'attack' || this.state === 'intercept') {
      // Lead pursuit toward player's predicted future position
      const leadTime = Math.min(1.6, distToPlayer / 240);
      const aimPoint = playerPos.clone().addScaledVector(player.velocity, leadTime * 0.65);
      aimPoint.y = Math.max(220, aimPoint.y + (this.state === 'intercept' ? 50 : 10));
      this.targetDir.subVectors(aimPoint, this.mesh.position).normalize();

      const desiredSpeed = this.state === 'intercept' ? 155 : 138;
      this.speed = THREE.MathUtils.lerp(this.speed, desiredSpeed, dt * 1.8);

      // Fire homing missile when in attack range and nose is lined up on player
      const toPlayerDir = new THREE.Vector3().subVectors(playerPos, this.mesh.position).normalize();
      const alignment = this.forwardVec.dot(toPlayerDir);
      if (
        this.state === 'attack' &&
        player.isAlive &&
        distToPlayer > 280 &&
        distToPlayer < 1250 &&
        alignment > 0.78 &&
        this.missileCooldown <= 0
      ) {
        onFireMissile(this);
        this.missileCooldown = 8.0 + Math.random() * 4.5;
      }

      if (distToPlayer < 230) {
        this.evadeTimer = 3.0;
        this.evadeSign = Math.random() < 0.5 ? -1 : 1;
      }
    } else {
      // Sweeping combat air patrol
      this.patrolAngle += (this.speed / Math.max(320, this.patrolRadius)) * dt;
      const wpX = this.patrolCenter.x + Math.cos(this.patrolAngle) * this.patrolRadius;
      const wpZ = this.patrolCenter.z + Math.sin(this.patrolAngle) * this.patrolRadius;
      const wpY = this.patrolAltitude + Math.sin(this.patrolAngle * 2) * 65;
      this.targetDir
        .set(wpX - this.mesh.position.x, wpY - this.mesh.position.y, wpZ - this.mesh.position.z)
        .normalize();
      this.speed = THREE.MathUtils.lerp(this.speed, 122, dt * 1.5);
    }

    // Terrain avoidance floor
    if (this.mesh.position.y < 230) {
      this.targetDir.y = Math.max(this.targetDir.y, 0.45);
      this.targetDir.normalize();
    }

    // Orient +Z toward targetDir with realistic banking into turns
    const eye = this.mesh.position;
    const lookAtPos = eye.clone().sub(this.targetDir);
    this.lookMatrix.lookAt(eye, lookAtPos, this.upVec);
    this.desiredQuat.setFromRotationMatrix(this.lookMatrix);

    // Compute lateral turn amount for wing bank
    const crossY = this.forwardVec.x * this.targetDir.z - this.forwardVec.z * this.targetDir.x;
    const bankAngle = THREE.MathUtils.clamp(crossY * 1.45, -1.05, 1.05);
    this.bankQuat.setFromAxisAngle(this.localZ, bankAngle);
    this.desiredQuat.multiply(this.bankQuat);

    const turnRate = this.state === 'evade' ? 2.8 : this.state === 'attack' ? 2.1 : 1.5;
    this.mesh.quaternion.slerp(this.desiredQuat, Math.min(1, dt * turnRate));

    this.getForward(this.forwardVec);
    this.velocity.copy(this.forwardVec).multiplyScalar(this.speed);
    this.mesh.position.addScaledVector(this.velocity, dt);
  }

  public override takeDamage(amount: number): boolean {
    const killed = super.takeDamage(amount);
    if (!killed) {
      this.evadeTimer = 2.6;
      this.evadeSign = Math.random() < 0.5 ? -1 : 1;
    }
    return killed;
  }

  public update(_dt: number): void {
    // Driven by updateAI
  }
}
