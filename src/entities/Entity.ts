import * as THREE from 'three';

export type Faction = 'player' | 'enemy';
export type TargetCategory = 'air' | 'ground';

let nextEntityId = 1;

export abstract class Entity {
  public readonly id: number;
  public readonly name: string;
  public readonly faction: Faction;
  public readonly category: TargetCategory;
  public readonly mesh: THREE.Object3D;

  public hp: number;
  public maxHp: number;
  public speed = 0;
  public velocity = new THREE.Vector3();
  public hitRadius: number;
  public isTargetable: boolean;
  public isAlive = true;
  public scoreValue: number;

  constructor(params: {
    name: string;
    faction: Faction;
    category: TargetCategory;
    mesh: THREE.Object3D;
    maxHp: number;
    hitRadius: number;
    isTargetable: boolean;
    scoreValue?: number;
  }) {
    this.id = nextEntityId++;
    this.name = params.name;
    this.faction = params.faction;
    this.category = params.category;
    this.mesh = params.mesh;
    this.maxHp = params.maxHp;
    this.hp = params.maxHp;
    this.hitRadius = params.hitRadius;
    this.isTargetable = params.isTargetable;
    this.scoreValue = params.scoreValue ?? 100;
  }

  public get position(): THREE.Vector3 {
    return this.mesh.position;
  }

  public get quaternion(): THREE.Quaternion {
    return this.mesh.quaternion;
  }

  public getForward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(0, 0, 1).applyQuaternion(this.mesh.quaternion).normalize();
  }

  public getUp(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(0, 1, 0).applyQuaternion(this.mesh.quaternion).normalize();
  }

  public takeDamage(amount: number): boolean {
    if (!this.isAlive) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.isAlive = false;
      this.isTargetable = false;
      return true;
    }
    return false;
  }

  public abstract update(dt: number): void;
}
