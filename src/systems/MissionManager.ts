import { Entity } from '../entities/Entity';

export type MissionState = 'briefing' | 'playing' | 'paused' | 'victory' | 'defeat';

export interface MissionStats {
  score: number;
  airKills: number;
  groundKills: number;
  elapsedSeconds: number;
  remainingAir: number;
  remainingGround: number;
}

export class MissionManager {
  public state: MissionState = 'briefing';
  public score = 0;
  public airKills = 0;
  public groundKills = 0;
  public elapsedSeconds = 0;

  public reset(startPlaying = false): void {
    this.state = startPlaying ? 'playing' : 'briefing';
    this.score = 0;
    this.airKills = 0;
    this.groundKills = 0;
    this.elapsedSeconds = 0;
  }

  public startMission(): void {
    this.state = 'playing';
  }

  public togglePause(): MissionState {
    if (this.state === 'playing') {
      this.state = 'paused';
    } else if (this.state === 'paused') {
      this.state = 'playing';
    }
    return this.state;
  }

  public registerKill(enemy: Entity): void {
    this.score += enemy.scoreValue;
    if (enemy.category === 'air') {
      this.airKills++;
    } else {
      this.groundKills++;
    }
  }

  public update(dt: number, enemies: Entity[]): MissionStats {
    if (this.state === 'playing') {
      this.elapsedSeconds += dt;
    }

    let remainingAir = 0;
    let remainingGround = 0;
    for (const e of enemies) {
      if (!e.isAlive) continue;
      if (e.category === 'air') remainingAir++;
      else remainingGround++;
    }

    if (this.state === 'playing' && remainingAir === 0 && remainingGround === 0) {
      this.state = 'victory';
    }

    return {
      score: this.score,
      airKills: this.airKills,
      groundKills: this.groundKills,
      elapsedSeconds: this.elapsedSeconds,
      remainingAir,
      remainingGround,
    };
  }

  public triggerDefeat(): void {
    if (this.state === 'playing') {
      this.state = 'defeat';
    }
  }
}
