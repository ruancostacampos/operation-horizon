import * as THREE from 'three';
import { Entity } from './Entity';
import { PlayerJet } from './PlayerJet';

type AIState = 'patrol' | 'intercept' | 'attack' | 'evade';
export type EnemyAIProfile = 'beginner' | 'standard' | 'bomber';

export class EnemyJet extends Entity {
  public readonly aiProfile: EnemyAIProfile;
  public readonly isPriorityTarget: boolean;
  private readonly patrolCenter: THREE.Vector3;
  private readonly patrolRadius: number;
  private readonly patrolAltitude: number;
  private patrolAngle: number;
  private state: AIState = 'patrol';
  private evadeTimer = 0;
  private evadeSign = 1;
  private missileCooldown: number;
  // Beginner AI alternates pursuit turns with 4s straight cruise segments
  private straightCruiseTimer = 0;
  private turnCycleTimer = 3.5;

  // Physical death-spiral state (1.5s smoking tumble before final explosion)
  public deathSpiralActive = false;
  private deathSpiralTimer = 0;
  private deathSmokeTimer = 0;
  private deathRollDir = 1;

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
    aiProfile?: EnemyAIProfile;
    maxHp?: number;
    scoreValue?: number;
    isPriorityTarget?: boolean;
    startPosition?: THREE.Vector3;
  }) {
    const profile = params.aiProfile ?? 'standard';
    super({
      name: params.name,
      faction: 'enemy',
      category: 'air',
      mesh: params.mesh,
      maxHp: params.maxHp ?? (profile === 'bomber' ? 300 : profile === 'beginner' ? 55 : 65),
      hitRadius: profile === 'bomber' ? 14.0 : 9.5,
      isTargetable: true,
      scoreValue: params.scoreValue ?? (profile === 'bomber' ? 1500 : 500),
    });

    this.aiProfile = profile;
    this.isPriorityTarget = params.isPriorityTarget ?? true;
    this.patrolCenter = params.patrolCenter.clone();
    this.patrolRadius = params.patrolRadius;
    this.patrolAltitude = params.patrolAltitude;
    this.patrolAngle = params.initialAngle;
    this.speed =
      profile === 'bomber'
        ? 98
        : profile === 'beginner'
          ? 105 + Math.random() * 14
          : 115 + Math.random() * 20;
    // Stagger initial missile cooldowns so enemies don't all fire simultaneously
    this.missileCooldown = profile === 'beginner' ? 9.5 + Math.random() * 6 : 4.5 + Math.random() * 5.5;

    if (params.startPosition) {
      this.mesh.position.copy(params.startPosition);
    } else {
      const startX = this.patrolCenter.x + Math.cos(this.patrolAngle) * this.patrolRadius;
      const startZ = this.patrolCenter.z + Math.sin(this.patrolAngle) * this.patrolRadius;
      this.mesh.position.set(startX, this.patrolAltitude, startZ);
    }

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

    if (this.aiProfile === 'bomber') {
      // Heavy bomber leader (ALPHA-1): steady sweeping patrol with gentle evasive weave
      this.patrolAngle += (this.speed / Math.max(520, this.patrolRadius)) * dt;
      const wpX = this.patrolCenter.x + Math.cos(this.patrolAngle) * this.patrolRadius;
      const wpZ = this.patrolCenter.z + Math.sin(this.patrolAngle) * this.patrolRadius;
      const wpY = this.patrolAltitude + Math.sin(this.patrolAngle * 1.5) * 45;
      this.targetDir
        .set(wpX - this.mesh.position.x, wpY - this.mesh.position.y, wpZ - this.mesh.position.z)
        .normalize();
      this.speed = THREE.MathUtils.lerp(this.speed, 102, dt * 1.2);
    } else if (this.aiProfile === 'beginner') {
      // Beginner AI (Mission 01 Phase 2): moderate speed (380-460 km/h), gentle turns, 4s straight cruise after turning
      if (this.straightCruiseTimer > 0) {
        this.straightCruiseTimer -= dt;
        this.targetDir.copy(this.forwardVec);
        this.targetDir.y = THREE.MathUtils.clamp((this.patrolAltitude - this.mesh.position.y) * 0.0015, -0.15, 0.15);
        this.targetDir.normalize();
        this.speed = THREE.MathUtils.lerp(this.speed, 112, dt * 1.2);
      } else {
        this.turnCycleTimer -= dt;
        if (this.turnCycleTimer <= 0) {
          this.straightCruiseTimer = 4.0;
          this.turnCycleTimer = 4.5 + Math.random() * 2.5;
        }
        const aimPoint = playerPos.clone().addScaledVector(player.velocity, 0.45);
        aimPoint.y = Math.max(280, aimPoint.y + 35);
        this.targetDir.subVectors(aimPoint, this.mesh.position).normalize();
        this.speed = THREE.MathUtils.lerp(this.speed, distToPlayer > 1400 ? 124 : 108, dt * 1.3);

        const toPlayerDir = new THREE.Vector3().subVectors(playerPos, this.mesh.position).normalize();
        if (
          player.isAlive &&
          distToPlayer > 380 &&
          distToPlayer < 1350 &&
          this.forwardVec.dot(toPlayerDir) > 0.85 &&
          this.missileCooldown <= 0
        ) {
          onFireMissile(this);
          this.missileCooldown = 13.0 + Math.random() * 5.0;
        }
      }
    } else if (this.state === 'evade') {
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

    const turnRate =
      this.aiProfile === 'bomber'
        ? 0.85
        : this.aiProfile === 'beginner'
          ? 1.15
          : this.state === 'evade'
            ? 2.8
            : this.state === 'attack'
              ? 2.1
              : 1.5;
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

  public startDeathSpiral(): void {
    if (this.deathSpiralActive) return;
    this.deathSpiralActive = true;
    this.deathSpiralTimer = 1.5;
    this.deathSmokeTimer = 0;
    this.deathRollDir = Math.random() < 0.5 ? -1 : 1;
    // Keep existing forward velocity as initial tumble momentum
    if (this.velocity.lengthSq() < 10) {
      this.getForward(this.forwardVec);
      this.velocity.copy(this.forwardVec).multiplyScalar(Math.max(70, this.speed));
    }
  }

  public updateDeathSpiral(
    dt: number,
    onSmoke: (pos: THREE.Vector3) => void,
    onFinalExplode: (pos: THREE.Vector3) => void
  ): void {
    if (!this.deathSpiralActive) return;

    this.deathSpiralTimer -= dt;
    this.deathSmokeTimer -= dt;

    // Spin propellers slower while tumbling
    for (const prop of this.propellers) {
      if (prop.userData?.propAxis === 'x') {
        prop.rotation.x += dt * 16;
      } else {
        prop.rotation.z += dt * 16;
      }
    }

    // Violent uncontrolled roll + nose-down dive losing altitude
    this.mesh.rotateZ(this.deathRollDir * 4.2 * dt);
    this.mesh.rotateX(0.75 * dt);
    this.velocity.y -= 58 * dt;
    this.velocity.multiplyScalar(Math.max(0.75, 1 - 0.18 * dt));
    this.mesh.position.addScaledVector(this.velocity, dt);

    // Continuous thick black smoke trail
    if (this.deathSmokeTimer <= 0) {
      this.deathSmokeTimer = 0.055;
      onSmoke(this.mesh.position);
    }

    if (this.deathSpiralTimer <= 0 || this.mesh.position.y <= 8) {
      this.deathSpiralActive = false;
      this.mesh.visible = false;
      onFinalExplode(this.mesh.position);
    }
  }

  public update(_dt: number): void {
    // Driven by updateAI
  }
}
