import { Entity } from '../entities/Entity';
import { GroundTarget } from '../entities/GroundTarget';
import { EnemyJet } from '../entities/EnemyJet';

export type MissionId = 'mission_01' | 'mission_02' | 'dev_sandbox';
export type MissionState = 'briefing' | 'playing' | 'paused' | 'victory' | 'defeat';
export type MissionPhase =
  | 'GROUND_STRIKE'
  | 'AIR_INTERCEPT'
  | 'FINAL_TARGET'
  | 'NAVAL_ASSAULT'
  | 'CLOUD_DOGFIGHT'
  | 'CARRIER_STRIKE'
  | 'SANDBOX';

export interface MissionStats {
  missionId: MissionId;
  phase: MissionPhase;
  score: number;
  airKills: number;
  groundKills: number;
  elapsedSeconds: number;
  remainingAir: number;
  remainingGround: number;
  remainingPriority: number;
  lowAltitudeBonus: number;
  lowAltitudeActive: boolean;
}

export interface MissionUpdateResult {
  stats: MissionStats;
  phaseChangedTo: MissionPhase | null;
  victoryTriggered: boolean;
}

export class MissionManager {
  public missionId: MissionId = 'mission_01';
  public state: MissionState = 'briefing';
  public phase: MissionPhase = 'GROUND_STRIKE';
  public score = 0;
  public airKills = 0;
  public groundKills = 0;
  public elapsedSeconds = 0;
  public lowAltitudeBonus = 0;
  public lowAltitudeActive = false;
  public firstKillAnnounced = false;
  private lowAltAccumulator = 0;

  private unlockedMissions = new Set<MissionId>(['mission_01']);

  constructor() {
    try {
      const cleared = localStorage.getItem('op_horizon_cleared_missions');
      if (cleared) {
        const list = JSON.parse(cleared) as string[];
        for (const id of list) {
          if (id === 'mission_01') {
            this.unlockedMissions.add('mission_01');
            this.unlockedMissions.add('mission_02');
          } else if (id === 'mission_02' || id === 'dev_sandbox') {
            this.unlockedMissions.add(id);
          }
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  public isMissionUnlocked(id: MissionId): boolean {
    return this.unlockedMissions.has(id);
  }

  public unlockMission(id: MissionId): void {
    this.unlockedMissions.add(id);
  }

  public markMissionCleared(id: MissionId): void {
    if (id === 'mission_01') {
      this.unlockedMissions.add('mission_02');
    }
    try {
      const existing = new Set<string>(JSON.parse(localStorage.getItem('op_horizon_cleared_missions') || '[]'));
      existing.add(id);
      localStorage.setItem('op_horizon_cleared_missions', JSON.stringify([...existing]));
    } catch {
      // ignore
    }
  }

  public isMissionCleared(id: MissionId): boolean {
    try {
      const existing = JSON.parse(localStorage.getItem('op_horizon_cleared_missions') || '[]') as string[];
      return existing.includes(id);
    } catch {
      return false;
    }
  }

  public reset(startPlaying = false, missionId: MissionId = this.missionId): void {
    this.missionId = missionId;
    this.state = startPlaying ? 'playing' : 'briefing';
    this.phase =
      missionId === 'mission_01'
        ? 'GROUND_STRIKE'
        : missionId === 'mission_02'
          ? 'NAVAL_ASSAULT'
          : 'SANDBOX';
    this.score = 0;
    this.airKills = 0;
    this.groundKills = 0;
    this.elapsedSeconds = 0;
    this.lowAltitudeBonus = 0;
    this.lowAltitudeActive = false;
    this.firstKillAnnounced = false;
    this.lowAltAccumulator = 0;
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

  public update(
    dt: number,
    enemies: Entity[],
    agl = 999,
    speedKnots = 0
  ): MissionUpdateResult {
    let phaseChangedTo: MissionPhase | null = null;
    let victoryTriggered = false;

    if (this.state === 'playing') {
      this.elapsedSeconds += dt;

      // Low-altitude high-speed bonus (RALT < 80m & SPEED > 500 -> +10 PTS/s)
      if (this.missionId === 'mission_01' && agl < 80 && speedKnots > 500) {
        this.lowAltitudeActive = true;
        this.lowAltAccumulator += dt * 10;
        if (this.lowAltAccumulator >= 1) {
          const pts = Math.floor(this.lowAltAccumulator);
          this.lowAltAccumulator -= pts;
          this.score += pts;
          this.lowAltitudeBonus += pts;
        }
      } else {
        this.lowAltitudeActive = false;
      }
    }

    let remainingAir = 0;
    let remainingGround = 0;
    let remainingPriority = 0;
    let alphaOneAlive = false;

    for (const e of enemies) {
      if (!e.isAlive) continue;
      if (e.category === 'air') {
        remainingAir++;
        if (e instanceof EnemyJet) {
          if (e.isPriorityTarget) remainingPriority++;
          if (e.name.includes('ALPHA-1')) alphaOneAlive = true;
        }
      } else {
        remainingGround++;
        if (e instanceof GroundTarget && e.isPriorityTarget) {
          remainingPriority++;
        }
      }
    }

    if (this.state === 'playing') {
      if (this.missionId === 'dev_sandbox') {
        if (remainingAir === 0 && remainingGround === 0) {
          this.state = 'victory';
          victoryTriggered = true;
        }
      } else if (this.missionId === 'mission_02') {
        // 3-Act Campaign State Machine for Mission 02 ("Operation Iron Tide")
        if (this.phase === 'NAVAL_ASSAULT') {
          let remainingShips = 0;
          for (const e of enemies) {
            if (
              e.isAlive &&
              e instanceof GroundTarget &&
              (e.targetType === 'CARGO_SHIP' || e.targetType === 'FRIGATE')
            ) {
              remainingShips++;
            }
          }
          if (remainingShips === 0) {
            this.phase = 'CLOUD_DOGFIGHT';
            phaseChangedTo = 'CLOUD_DOGFIGHT';
          }
        } else if (this.phase === 'CLOUD_DOGFIGHT') {
          if (remainingAir === 0) {
            this.phase = 'CARRIER_STRIKE';
            phaseChangedTo = 'CARRIER_STRIKE';
          }
        } else if (this.phase === 'CARRIER_STRIKE') {
          let remainingCarrierModules = 0;
          for (const e of enemies) {
            if (
              e.isAlive &&
              e instanceof GroundTarget &&
              (e.targetType === 'CARRIER_BRIDGE' ||
                e.targetType === 'CARRIER_SAM' ||
                e.targetType === 'CARRIER_DECK')
            ) {
              remainingCarrierModules++;
            }
          }
          if (remainingCarrierModules === 0) {
            this.state = 'victory';
            victoryTriggered = true;
            this.markMissionCleared('mission_02');
          }
        }
      } else {
        // 3-Phase Campaign State Machine for Mission 01 ("Operation First Light")
        if (this.phase === 'GROUND_STRIKE') {
          let remainingGroundTgt = 0;
          for (const e of enemies) {
            if (e.isAlive && e instanceof GroundTarget && e.isPriorityTarget) {
              remainingGroundTgt++;
            }
          }
          if (remainingGroundTgt === 0) {
            this.phase = 'AIR_INTERCEPT';
            phaseChangedTo = 'AIR_INTERCEPT';
          }
        } else if (this.phase === 'AIR_INTERCEPT') {
          if (remainingAir === 0) {
            this.phase = 'FINAL_TARGET';
            phaseChangedTo = 'FINAL_TARGET';
          }
        } else if (this.phase === 'FINAL_TARGET') {
          if (!alphaOneAlive) {
            this.state = 'victory';
            victoryTriggered = true;
            this.markMissionCleared('mission_01');
          }
        }
      }
    }

    return {
      stats: {
        missionId: this.missionId,
        phase: this.phase,
        score: this.score,
        airKills: this.airKills,
        groundKills: this.groundKills,
        elapsedSeconds: this.elapsedSeconds,
        remainingAir,
        remainingGround,
        remainingPriority,
        lowAltitudeBonus: this.lowAltitudeBonus,
        lowAltitudeActive: this.lowAltitudeActive,
      },
      phaseChangedTo,
      victoryTriggered,
    };
  }

  public triggerDefeat(): void {
    if (this.state === 'playing') {
      this.state = 'defeat';
    }
  }
}
