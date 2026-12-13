import * as THREE from 'three';
import { Entity } from '../entities/Entity';
import { GroundTarget } from '../entities/GroundTarget';
import { EnemyJet } from '../entities/EnemyJet';
import { PlayerJet } from '../entities/PlayerJet';
import { WeaponSystem } from '../systems/WeaponSystem';
import type { MissionStats } from '../systems/MissionManager';

interface MarkerDom {
  root: HTMLDivElement;
  box: HTMLDivElement;
  innerDiamond: HTMLDivElement;
  tgtTag: HTMLDivElement;
  info: HTMLDivElement;
  dist: HTMLDivElement;
  label: HTMLDivElement;
  multiLockRow: HTMLDivElement;
  offscreenArrow: HTMLDivElement;
  offscreenNext: HTMLDivElement;
}

export class HUDController {
  private readonly hudLayer: HTMLElement;
  private readonly visorRigEl: HTMLElement;
  private readonly headingEl: HTMLElement;
  private readonly timerEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly altitudeEl: HTMLElement;
  private readonly hpPctEl: HTMLElement;
  private readonly planeSilhouetteEl: HTMLElement;
  private readonly shootBadgeEl: HTMLElement;
  private readonly destroyedFlashEl: HTMLElement;
  private readonly priorityAlertEl: HTMLElement;
  private readonly alertTitleEl: HTMLElement;
  private readonly alertSubEl: HTMLElement;
  private readonly alertSecondaryEl: HTMLElement;
  private readonly statusBannerEl: HTMLElement;
  private readonly radioPanelEl: HTMLElement;
  private readonly radioSpeakerEl: HTMLElement;
  private readonly radioTextEl: HTMLElement;
  private readonly radioPortraitEl: HTMLElement;
  private readonly radioCallsignEl: HTMLElement;
  private readonly lowAltBadgeEl: HTMLElement;
  private readonly pitchLadderEl: HTMLElement;
  private readonly missileSeekerEl: HTMLElement;
  private readonly gunPipperEl: HTMLElement;
  private readonly lockCircleEl: HTMLElement;
  private readonly mslNameEl: HTMLElement;
  private readonly mslCountEl: HTMLElement;
  private readonly gunCountEl: HTMLElement;
  private readonly flrCountEl: HTMLElement;
  private readonly mslTube1El: HTMLElement;
  private readonly mslTube2El: HTMLElement;
  private readonly mslFill1El: HTMLElement;
  private readonly mslFill2El: HTMLElement;
  private readonly mslBar1El: HTMLElement;
  private readonly mslBar2El: HTMLElement;
  private readonly threatArcEl: HTMLElement;
  private readonly radarContainerEl: HTMLElement;
  private readonly weaponSwitchBadgeEl: HTMLElement;
  private readonly targetInfoEl: HTMLElement;
  private readonly targetFooterEl: HTMLElement;
  private readonly objAirEl: HTMLElement;
  private readonly objTgtEl: HTMLElement;
  private readonly killFeedEl: HTMLElement;
  private readonly markersLayer: HTMLElement;
  private readonly radarCanvas: HTMLCanvasElement;
  private readonly radarCtx: CanvasRenderingContext2D;

  private readonly markers = new Map<number, MarkerDom>();
  private readonly projVec = new THREE.Vector3();
  private bannerTimeout: number | null = null;
  private radioTimeout: number | null = null;
  private destroyedTimeout: number | null = null;
  private weaponSwitchTimeout: number | null = null;
  private swayX = 0;
  private swayY = 0;
  private seekerX = window.innerWidth / 2;
  private seekerY = window.innerHeight / 2;
  private seekerInitialized = false;
  private readonly leadPosVec = new THREE.Vector3();

  constructor() {
    this.hudLayer = this.mustGet('hud-layer');
    this.visorRigEl = this.mustGet('hud-visor-rig');
    this.headingEl = this.mustGet('hud-heading-value');
    this.timerEl = this.mustGet('hud-mission-timer');
    this.scoreEl = this.mustGet('hud-score');
    this.speedEl = this.mustGet('hud-speed');
    this.altitudeEl = this.mustGet('hud-altitude');
    this.hpPctEl = this.mustGet('hud-hp-pct');
    this.planeSilhouetteEl = this.mustGet('hud-plane-silhouette');
    this.shootBadgeEl = this.mustGet('hud-shoot-badge');
    this.destroyedFlashEl = this.mustGet('hud-destroyed-flash');
    this.priorityAlertEl = this.mustGet('hud-priority-alert');
    this.alertTitleEl = this.mustGet('hud-alert-title');
    this.alertSubEl = this.mustGet('hud-alert-sub');
    this.alertSecondaryEl = this.mustGet('hud-alert-secondary');
    this.statusBannerEl = this.mustGet('hud-status-banner');
    this.radioPanelEl = this.mustGet('hud-radio-panel');
    this.radioSpeakerEl = this.mustGet('hud-radio-speaker');
    this.radioTextEl = this.mustGet('hud-radio-text');
    this.radioPortraitEl = this.mustGet('hud-radio-portrait');
    this.radioCallsignEl = this.mustGet('hud-radio-callsign');
    this.lowAltBadgeEl = this.mustGet('hud-low-alt-badge');
    this.pitchLadderEl = this.mustGet('pitch-ladder');
    this.missileSeekerEl = this.mustGet('hud-missile-seeker');
    this.gunPipperEl = this.mustGet('hud-gun-pipper');
    this.lockCircleEl = this.mustGet('lock-circle');
    this.mslNameEl = this.mustGet('hud-msl-name');
    this.mslCountEl = this.mustGet('hud-msl-count');
    this.gunCountEl = this.mustGet('hud-gun-count');
    this.flrCountEl = this.mustGet('hud-flr-count');
    this.mslTube1El = this.mustGet('hud-msl-tube-1');
    this.mslTube2El = this.mustGet('hud-msl-tube-2');
    this.mslFill1El = this.mustGet('hud-msl-fill-1');
    this.mslFill2El = this.mustGet('hud-msl-fill-2');
    this.mslBar1El = this.mustGet('hud-msl-bar-1');
    this.mslBar2El = this.mustGet('hud-msl-bar-2');
    this.threatArcEl = this.mustGet('hud-threat-arc');
    this.radarContainerEl = this.mustGet('hud-radar-container');
    this.weaponSwitchBadgeEl = this.mustGet('hud-weapon-switch-badge');
    this.targetInfoEl = this.mustGet('hud-target-info');
    this.targetFooterEl = this.mustGet('hud-selected-target-footer');
    this.objAirEl = this.mustGet('hud-obj-air');
    this.objTgtEl = this.mustGet('hud-obj-tgt');
    this.killFeedEl = this.mustGet('hud-kill-feed');
    this.markersLayer = this.mustGet('hud-markers-layer');
    this.radarCanvas = this.mustGet('hud-radar') as HTMLCanvasElement;
    const ctx = this.radarCanvas.getContext('2d');
    if (!ctx) throw new Error('Radar 2D context unavailable');
    this.radarCtx = ctx;

    this.buildPitchLadder();
  }

  private mustGet(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing HUD element #${id}`);
    return el;
  }

  private buildPitchLadder(): void {
    this.pitchLadderEl.innerHTML = '';
    for (let deg = 90; deg >= -90; deg -= 10) {
      const rung = document.createElement('div');
      rung.className = `pitch-rung ${deg === 0 ? 'horizon' : deg < 0 ? 'negative' : 'positive'}`;
      rung.style.top = `${-deg * 4.5}px`;

      const leftVal = document.createElement('span');
      leftVal.className = 'rung-num';
      leftVal.textContent = deg === 0 ? '0' : `${deg > 0 ? '+' : ''}${deg}`;

      const leftBar = document.createElement('span');
      leftBar.className = 'rung-bar';

      const gap = document.createElement('span');
      gap.className = 'rung-gap';

      const rightBar = document.createElement('span');
      rightBar.className = 'rung-bar';

      const rightVal = document.createElement('span');
      rightVal.className = 'rung-num';
      rightVal.textContent = leftVal.textContent;

      rung.append(leftVal, leftBar, gap, rightBar, rightVal);
      this.pitchLadderEl.appendChild(rung);
    }
  }

  public setVisible(visible: boolean): void {
    this.hudLayer.classList.toggle('hidden', !visible);
  }

  public clearMarkers(): void {
    for (const m of this.markers.values()) {
      m.root.remove();
    }
    this.markers.clear();
    this.killFeedEl.innerHTML = '';
  }

  public pushKillFeed(message: string): void {
    const item = document.createElement('div');
    item.className = 'kill-feed-item';
    item.textContent = message;
    this.killFeedEl.prepend(item);
    setTimeout(() => item.remove(), 4200);
  }

  public flashDestroyed(): void {
    this.destroyedFlashEl.classList.remove('hidden');
    if (this.destroyedTimeout !== null) {
      window.clearTimeout(this.destroyedTimeout);
    }
    this.destroyedTimeout = window.setTimeout(() => {
      this.destroyedFlashEl.classList.add('hidden');
      this.destroyedTimeout = null;
    }, 1150);
  }

  public showBanner(text: string, durationMs = 1800): void {
    this.statusBannerEl.textContent = text;
    this.statusBannerEl.classList.remove('hidden');
    if (this.bannerTimeout !== null) {
      window.clearTimeout(this.bannerTimeout);
    }
    this.bannerTimeout = window.setTimeout(() => {
      this.statusBannerEl.classList.add('hidden');
      this.bannerTimeout = null;
    }, durationMs);
  }

  public showWeaponSwitch(label: string, durationMs = 1200): void {
    this.weaponSwitchBadgeEl.textContent = label;
    this.weaponSwitchBadgeEl.classList.remove('hidden');
    // Restart animation cleanly
    this.weaponSwitchBadgeEl.classList.remove('pop');
    void this.weaponSwitchBadgeEl.offsetWidth;
    this.weaponSwitchBadgeEl.classList.add('pop');
    if (this.weaponSwitchTimeout !== null) {
      window.clearTimeout(this.weaponSwitchTimeout);
    }
    this.weaponSwitchTimeout = window.setTimeout(() => {
      this.weaponSwitchBadgeEl.classList.add('hidden');
      this.weaponSwitchBadgeEl.classList.remove('pop');
      this.weaponSwitchTimeout = null;
    }, durationMs);
  }

  /** Toggle flag for the top-right AWACS operator portrait (kept disabled for now to prevent text overlap) */
  public enableRadioPortrait = false;

  public showRadio(speaker: string, message: string, durationMs = 3200): void {
    this.radioSpeakerEl.textContent = speaker;
    this.radioTextEl.textContent = `<< ${message} >>`;
    this.radioPanelEl.classList.remove('hidden');

    if (this.enableRadioPortrait) {
      const shortCallsign = speaker.replace(/^AWACS\s+/i, '').trim() || 'SKYWATCH';
      this.radioCallsignEl.textContent = shortCallsign.toUpperCase();
      this.radioPortraitEl.classList.remove('hidden');
    } else {
      this.radioPortraitEl.classList.add('hidden');
    }

    if (this.radioTimeout !== null) {
      window.clearTimeout(this.radioTimeout);
    }
    this.radioTimeout = window.setTimeout(() => {
      this.radioPanelEl.classList.add('hidden');
      this.radioPortraitEl.classList.add('hidden');
      this.radioTimeout = null;
    }, durationMs);
  }

  public update(params: {
    player: PlayerJet;
    camera: THREE.PerspectiveCamera;
    enemies: Entity[];
    weapons: WeaponSystem;
    agl: number;
    pullUpWarning: boolean;
    missileIncoming: boolean;
    stats: MissionStats;
  }): void {
    const { player, camera, enemies, weapons, pullUpWarning, missileIncoming, stats } = params;
    const tel = player.getTelemetry();

    // Organic G-Force HUD Sway (inversely proportional to Roll & Pitch angular velocity, max ±12px / ±8px)
    const targetSwayX = THREE.MathUtils.clamp(-tel.rollVel * 4.8, -12, 12);
    const targetSwayY = THREE.MathUtils.clamp(-tel.pitchVel * 4.8, -8, 8);
    this.swayX = THREE.MathUtils.lerp(this.swayX, targetSwayX, 0.12);
    this.swayY = THREE.MathUtils.lerp(this.swayY, targetSwayY, 0.12);
    this.visorRigEl.style.transform = `translate3d(${this.swayX.toFixed(2)}px, ${this.swayY.toFixed(2)}px, 0)`;

    // Top bar & Unified AC7 Top-Left Telemetry
    this.headingEl.textContent = String(tel.headingDeg).padStart(3, '0');
    const mins = Math.floor(stats.elapsedSeconds / 60);
    const secs = Math.floor(stats.elapsedSeconds % 60);
    const cs = Math.floor((stats.elapsedSeconds % 1) * 100);
    this.timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(cs).padStart(2, '0')}`;
    this.scoreEl.textContent = String(stats.score).padStart(6, '0');

    // Left gauge: SPEED
    this.speedEl.textContent = String(tel.speedKnots);
    this.speedEl.classList.toggle('stalling', player.isStalling);

    // Right gauge: ALT & AC7 SVG Aircraft Damage Silhouette (overrides to #FF3838 during missile threat alert)
    this.altitudeEl.textContent = String(tel.altitudeFt);
    const dmgPct = Math.round(((player.maxHp - player.hp) / player.maxHp) * 100);
    this.hpPctEl.textContent = `${dmgPct}%`;
    this.radarContainerEl.classList.toggle('threat-alert', missileIncoming);
    this.planeSilhouetteEl.classList.toggle('threat-alert', missileIncoming);
    if (missileIncoming) {
      this.planeSilhouetteEl.style.stroke = '#FF3838';
      this.planeSilhouetteEl.style.fill = 'rgba(255, 56, 56, 0.28)';
    } else {
      const dmgColor = dmgPct >= 75 ? '#FF3838' : dmgPct >= 45 ? '#F3C66A' : '#AEFFBC';
      this.planeSilhouetteEl.style.stroke = dmgColor;
      this.planeSilhouetteEl.style.fill = dmgPct >= 45 ? `${dmgColor}28` : 'rgba(120, 255, 145, 0.16)';
    }

    // Pitch ladder rotation around reticle center & vertical pitch translation
    const offsetY = tel.pitchDeg * 4.5;
    this.pitchLadderEl.style.transform = `rotate(${-tel.rollDeg}deg) translateY(${offsetY}px)`;

    // Unified Priority Warning Display (Ace Combat 7 style: 1st MISSILE -> 2nd PULL UP -> 3rd STALL)
    const activeAlerts: Array<{ title: string; sub: string; caution: boolean }> = [];
    if (missileIncoming) {
      // Compute directional cue (LEFT / RIGHT / FRONT / REAR) of nearest incoming enemy missile
      let dirCue = 'HIGH-G TURN';
      let nearestDist = Infinity;
      let nearestMslPos: THREE.Vector3 | null = null;
      for (const m of weapons.activeMissiles) {
        if (m.isAlive && m.ownerFaction === 'enemy' && !m.lockBroken && m.target === player) {
          const d = m.mesh.position.distanceTo(player.position);
          if (d < nearestDist) {
            nearestDist = d;
            nearestMslPos = m.mesh.position;
          }
        }
      }
      if (nearestMslPos) {
        const fwd = player.getForward();
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(player.quaternion);
        const toMsl = nearestMslPos.clone().sub(player.position).normalize();
        const fDot = fwd.dot(toMsl);
        const rDot = right.dot(toMsl);
        const distM = Math.round(nearestDist);
        if (Math.abs(rDot) > 0.35) {
          dirCue = rDot > 0 ? `◄ INCOMING LEFT (${distM}M)` : `INCOMING RIGHT (${distM}M) ►`;
        } else if (fDot < 0) {
          dirCue = `▼ INCOMING SIX (${distM}M) ▼`;
        } else {
          dirCue = `▲ INCOMING FRONT (${distM}M) ▲`;
        }

        // AC7 Curved Red Gradient Directional Threat Arc around center reticle
        // +screenRight = -rDot (since +X in jet local space is port/left when nose is +Z)
        const arcAngleDeg = Math.atan2(-rDot, fDot) * (180 / Math.PI);
        const closeness = THREE.MathUtils.clamp(1 - (nearestDist - 150) / 1450, 0, 1);
        const blinkHz = 2.6 + closeness * 9.0; // faster blink as missile closes in
        const pulse = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(performance.now() * 0.001 * blinkHz * Math.PI * 2));
        this.threatArcEl.classList.remove('hidden');
        this.threatArcEl.style.transform = `translate(-50%, -50%) rotate(${arcAngleDeg.toFixed(1)}deg)`;
        this.threatArcEl.style.opacity = pulse.toFixed(2);
      } else {
        this.threatArcEl.classList.add('hidden');
      }

      activeAlerts.push({
        title: '<< MISSILE ALERT >>',
        sub: `${dirCue} // [X] FLARES`,
        caution: false,
      });
    } else {
      this.threatArcEl.classList.add('hidden');
    }
    if (pullUpWarning) {
      activeAlerts.push({
        title: '<< PULL UP >>',
        sub: 'TERRAIN AHEAD',
        caution: false,
      });
    }
    if (player.isStalling) {
      activeAlerts.push({
        title: '<< STALL WARNING >>',
        sub: 'INCREASE THROTTLE // PITCH DOWN',
        caution: true,
      });
    }

    if (activeAlerts.length === 0) {
      this.priorityAlertEl.classList.add('hidden');
    } else {
      const top = activeAlerts[0];
      this.priorityAlertEl.classList.remove('hidden');
      this.priorityAlertEl.classList.toggle('caution', top.caution);
      this.alertTitleEl.textContent = top.title;
      this.alertSubEl.textContent = top.sub;

      if (activeAlerts.length > 1) {
        this.alertSecondaryEl.classList.remove('hidden');
        this.alertSecondaryEl.textContent = activeAlerts
          .slice(1)
          .map((a) => a.title)
          .join(' • ');
      } else {
        this.alertSecondaryEl.classList.add('hidden');
      }
    }

    // Lock circle & AC7 SHOOT badge
    this.lockCircleEl.classList.toggle('locked', weapons.isLocked);
    this.shootBadgeEl.classList.toggle('hidden', !weapons.isLocked);

    // Weapons panel
    this.mslNameEl.textContent = weapons.loadout;
    this.mslCountEl.textContent = String(weapons.missileAmmo).padStart(2, '0');
    this.gunCountEl.textContent = String(weapons.gunAmmo).padStart(3, '0');
    this.flrCountEl.textContent =
      weapons.flareCooldown > 0
        ? `${String(weapons.flareAmmo).padStart(2, '0')} (${weapons.flareCooldown.toFixed(0)}s)`
        : String(weapons.flareAmmo).padStart(2, '0');
    // Wing hardpoint missile charge bars (empty on launch, gradually refill during reload cooldown)
    const charge1 = weapons.getTubeChargeRatio(0);
    const charge2 = weapons.getTubeChargeRatio(1);
    const fillH1 = (charge1 * 60).toFixed(1);
    const fillY1 = (60 - charge1 * 60).toFixed(1);
    const fillH2 = (charge2 * 60).toFixed(1);
    const fillY2 = (60 - charge2 * 60).toFixed(1);
    this.mslFill1El.setAttribute('y', fillY1);
    this.mslFill1El.setAttribute('height', fillH1);
    this.mslFill2El.setAttribute('y', fillY2);
    this.mslFill2El.setAttribute('height', fillH2);
    this.mslBar1El.style.height = `${Math.round(charge1 * 100)}%`;
    this.mslBar2El.style.height = `${Math.round(charge2 * 100)}%`;
    this.mslTube1El.classList.toggle('ready', charge1 >= 0.999);
    this.mslTube2El.classList.toggle('ready', charge2 >= 0.999);
    this.mslBar1El.classList.toggle('ready', charge1 >= 0.999);
    this.mslBar2El.classList.toggle('ready', charge2 >= 0.999);

    if (weapons.selectedTarget && weapons.selectedTarget.isAlive) {
      const tgt = weapons.selectedTarget;
      this.targetInfoEl.textContent = `TARGET ${tgt.name} +${tgt.scoreValue}`;
      this.targetInfoEl.classList.toggle('locked', weapons.isLocked);
      this.targetFooterEl.textContent = `${tgt.name} ►`;
    } else {
      this.targetInfoEl.textContent = 'TARGET ---';
      this.targetInfoEl.classList.remove('locked');
      this.targetFooterEl.textContent = 'NO TARGET ►';
    }

    // Mission objectives & low-altitude bonus indicator
    this.objAirEl.textContent = `AIR ${String(stats.remainingAir).padStart(2, '0')}`;
    this.objTgtEl.textContent = `TGT ${String(stats.remainingPriority).padStart(2, '0')}`;
    this.lowAltBadgeEl.classList.toggle('hidden', !stats.lowAltitudeActive);

    // 2D Projected Markers + Dynamic AC7 Missile Seeker & Gun Lead Pipper
    this.updateMarkers(player, camera, enemies, weapons);
    this.updateMissileSeekerAndGunPipper(player, camera, weapons);

    // Circular Radar
    this.drawRadar(player, enemies, weapons);
  }

  /**
   * Ace Combat 7 dual-reticle logic:
   * - Center -o- stays fixed on the aircraft nose / gun boresight.
   * - Circular missile seeker smoothly glides from center onto the selected target
   *   when inside missile acquisition cone & range (and sweeps smoothly between targets
   *   when cycling with R / Tab), turning red + SHOOT when locked.
   * - Ballistic Gun Lead Pipper appears ahead of the target when inside gun range (<= 1250m).
   */
  private updateMissileSeekerAndGunPipper(
    player: PlayerJet,
    camera: THREE.PerspectiveCamera,
    weapons: WeaponSystem
  ): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const centerX = width / 2;
    const centerY = height / 2;

    if (!this.seekerInitialized) {
      this.seekerX = centerX;
      this.seekerY = centerY;
      this.seekerInitialized = true;
    }

    let destX = centerX;
    let destY = centerY;
    let isTracking = false;
    let isLockedOnPrimary = false;

    const tgt = weapons.selectedTarget;
    if (tgt && tgt.isAlive) {
      const inCone = weapons.isInSeekerAcquisitionCone(player, tgt);
      const locked = weapons.lockedTargets.includes(tgt);

      if (inCone || locked) {
        this.projVec.copy(tgt.position);
        if (tgt.category === 'ground') {
          this.projVec.y += 6.0;
        }
        this.projVec.project(camera);
        const isBehind = this.projVec.z > 1;
        const sx = (this.projVec.x * 0.5 + 0.5) * width;
        const sy = (-this.projVec.y * 0.5 + 0.5) * height;
        const onScreen = !isBehind && sx >= 24 && sx <= width - 24 && sy >= 24 && sy <= height - 24;

        if (onScreen) {
          destX = sx;
          destY = sy;
          isTracking = true;
          isLockedOnPrimary = locked;
        }
      }

      // Ballistic Gun Lead Pipper when inside machine-gun range (<= 1250m)
      const dist = player.position.distanceTo(tgt.position);
      if (dist <= 1250 && dist > 20) {
        const bulletSpeed = player.speed + 680;
        const timeToHit = dist / bulletSpeed;
        this.leadPosVec.copy(tgt.position);
        if (tgt.category === 'ground') {
          this.leadPosVec.y += 6.0;
        } else {
          this.leadPosVec.addScaledVector(tgt.velocity, timeToHit);
        }
        this.leadPosVec.project(camera);
        const leadBehind = this.leadPosVec.z > 1;
        const lx = (this.leadPosVec.x * 0.5 + 0.5) * width;
        const ly = (-this.leadPosVec.y * 0.5 + 0.5) * height;
        const leadVisible = !leadBehind && lx >= 24 && lx <= width - 24 && ly >= 24 && ly <= height - 24;
        if (leadVisible) {
          this.gunPipperEl.classList.remove('hidden');
          this.gunPipperEl.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`;
        } else {
          this.gunPipperEl.classList.add('hidden');
        }
      } else {
        this.gunPipperEl.classList.add('hidden');
      }
    } else {
      this.gunPipperEl.classList.add('hidden');
    }

    // Smooth organic AC7 glide (faster snap when locked, silky sweep when acquiring or switching targets)
    const glideAlpha = isLockedOnPrimary ? 0.24 : isTracking ? 0.16 : 0.14;
    this.seekerX = THREE.MathUtils.lerp(this.seekerX, destX, glideAlpha);
    this.seekerY = THREE.MathUtils.lerp(this.seekerY, destY, glideAlpha);

    this.missileSeekerEl.style.transform = `translate3d(${this.seekerX.toFixed(1)}px, ${this.seekerY.toFixed(1)}px, 0)`;
    this.missileSeekerEl.classList.toggle('tracking', isTracking && !isLockedOnPrimary);
    this.missileSeekerEl.classList.toggle('locked', isLockedOnPrimary);
  }

  private updateMarkers(
    player: PlayerJet,
    camera: THREE.PerspectiveCamera,
    enemies: Entity[],
    weapons: WeaponSystem
  ): void {
    camera.updateMatrixWorld();
    const width = window.innerWidth;
    const height = window.innerHeight;
    const seenIds = new Set<number>();

    for (const enemy of enemies) {
      if (!enemy.isAlive || !enemy.isTargetable) continue;
      seenIds.add(enemy.id);

      let dom = this.markers.get(enemy.id);
      if (!dom) {
        dom = this.createMarkerDom(enemy);
        this.markers.set(enemy.id, dom);
        this.markersLayer.appendChild(dom.root);
      }

      this.projVec.copy(enemy.position);
      // Center marker on the body of ground structures instead of the terrain floor
      if (enemy.category === 'ground') {
        this.projVec.y += 6.0;
      }
      this.projVec.project(camera);

      const isBehind = this.projVec.z > 1;
      let screenX = (this.projVec.x * 0.5 + 0.5) * width;
      let screenY = (-this.projVec.y * 0.5 + 0.5) * height;

      const isSelected = weapons.selectedTarget?.id === enemy.id;
      const lockIdx = weapons.lockedTargets.indexOf(enemy);
      const isLocked = lockIdx !== -1;
      const distM = Math.round(player.position.distanceTo(enemy.position));
      const inRadarRange = distM <= 4200;
      const onScreen = !isBehind && screenX >= 24 && screenX <= width - 24 && screenY >= 24 && screenY <= height - 24;

      if (!onScreen) {
        if (!isSelected && !inRadarRange) {
          dom.root.style.display = 'none';
          continue;
        }
        // Clamp off-screen target indicator to screen edge with rotated triangular arrow
        let edgeX = screenX;
        let edgeY = screenY;
        if (isBehind) {
          edgeX = width - edgeX;
          edgeY = height - edgeY;
        }
        const cx = width / 2;
        const cy = height / 2;
        const angle = Math.atan2(edgeY - cy, edgeX - cx);
        const rx = width / 2 - 36;
        const ry = height / 2 - 36;
        screenX = cx + Math.cos(angle) * rx;
        screenY = cy + Math.sin(angle) * ry;
        const deg = (angle * 180) / Math.PI + 90;
        dom.offscreenArrow.style.transform = `translate(-50%, -50%) rotate(${deg.toFixed(1)}deg)`;
        dom.offscreenNext.textContent = isSelected ? 'NEXT' : '';
      }

      dom.root.style.display = 'flex';
      dom.root.style.transform = `translate(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px)`;
      dom.root.classList.toggle('selected', isSelected);
      dom.root.classList.toggle('locked', isLocked);
      dom.root.classList.toggle('offscreen', !onScreen);
      dom.root.classList.toggle('in-radar', inRadarRange);

      dom.dist.textContent = `${distM}M`;
      const isPriority =
        enemy instanceof GroundTarget
          ? enemy.isPriorityTarget
          : enemy instanceof EnemyJet
            ? enemy.isPriorityTarget
            : false;
      dom.label.textContent = enemy.name;
      dom.tgtTag.textContent = isLocked || isPriority ? 'TGT' : '';
      dom.tgtTag.style.display = isLocked || (isPriority && isSelected) ? 'block' : 'none';

      // Multi-lock solid green diamonds (◆) below target box for 2AAM / 4AAM / 4AGM
      const multiCount = isLocked && weapons.getMaxLocks() > 1 ? weapons.getLockCountForTarget(enemy) : 0;
      if (multiCount > 0 && onScreen) {
        dom.multiLockRow.style.display = 'flex';
        const expected = '◆'.repeat(multiCount);
        if (dom.multiLockRow.dataset.count !== String(multiCount)) {
          dom.multiLockRow.dataset.count = String(multiCount);
          dom.multiLockRow.innerHTML = '';
          for (let k = 0; k < multiCount; k++) {
            const d = document.createElement('span');
            d.className = 'multilock-diamond';
            d.textContent = '◆';
            dom.multiLockRow.appendChild(d);
          }
        }
        void expected;
      } else {
        dom.multiLockRow.style.display = 'none';
      }
    }

    // Remove stale markers for dead entities
    for (const [id, dom] of this.markers.entries()) {
      if (!seenIds.has(id)) {
        dom.root.remove();
        this.markers.delete(id);
      }
    }
  }

  private createMarkerDom(enemy: Entity): MarkerDom {
    const root = document.createElement('div');
    root.className = `hud-marker ${enemy.category === 'ground' ? 'ground' : 'air'}`;

    const box = document.createElement('div');
    box.className = 'marker-shape';

    const innerDiamond = document.createElement('div');
    innerDiamond.className = 'marker-lock-diamond';
    box.appendChild(innerDiamond);

    const tgtTag = document.createElement('div');
    tgtTag.className = 'marker-tgt-tag';

    const info = document.createElement('div');
    info.className = 'marker-info';

    const dist = document.createElement('div');
    dist.className = 'marker-dist';

    const label = document.createElement('div');
    label.className = 'marker-label';

    info.append(dist, label);

    const multiLockRow = document.createElement('div');
    multiLockRow.className = 'marker-multilock-row';

    const offscreenArrow = document.createElement('div');
    offscreenArrow.className = 'marker-offscreen-arrow';
    offscreenArrow.innerHTML =
      '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><polygon points="8,1 14,14 8,11 2,14" /></svg>';

    const offscreenNext = document.createElement('div');
    offscreenNext.className = 'marker-offscreen-next';

    root.append(box, tgtTag, info, multiLockRow, offscreenArrow, offscreenNext);
    return {
      root,
      box,
      innerDiamond,
      tgtTag,
      info,
      dist,
      label,
      multiLockRow,
      offscreenArrow,
      offscreenNext,
    };
  }

  private drawRadar(player: PlayerJet, enemies: Entity[], weapons: WeaponSystem): void {
    const ctx = this.radarCtx;
    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const half = w / 2 - 4;
    const radarRange = 4000;

    ctx.clearRect(0, 0, w, h);

    // Player heading vector on XZ plane (used by topographic contours, cardinals & blips)
    const fwd = player.getForward();
    const headingAngle = Math.atan2(fwd.x, fwd.z);
    const cosH = Math.cos(headingAngle);
    const sinH = Math.sin(headingAngle);

    // Subtle procedural topographic contour curves in the radar background (AC7 terrain radar feel)
    ctx.save();
    ctx.strokeStyle = 'rgba(72, 255, 118, 0.14)';
    ctx.lineWidth = 1;
    const topoSeeds: Array<{ wx: number; wz: number; r: number }> = [
      { wx: -750, wz: 620, r: 950 },
      { wx: 820, wz: -420, r: 820 },
      { wx: -180, wz: -950, r: 700 },
      { wx: 640, wz: 1100, r: 900 },
    ];
    for (const s of topoSeeds) {
      const dx = s.wx - player.position.x;
      const dz = s.wz - player.position.z;
      const lf = dx * sinH + dz * cosH;
      const lr = -dx * cosH + dz * sinH;
      const sx = cx + (lr / radarRange) * half;
      const sy = cy + (-lf / radarRange) * half;
      const baseR = (s.r / radarRange) * half;
      for (let ring = 1; ring <= 3; ring++) {
        const rr = baseR * (0.45 + ring * 0.34);
        ctx.beginPath();
        for (let a = 0; a <= 24; a++) {
          const theta = (a / 24) * Math.PI * 2;
          const wobble = 1 + Math.sin(theta * 3 + ring) * 0.14 + Math.cos(theta * 2 - s.wx) * 0.1;
          const vx = sx + Math.cos(theta) * rr * wobble;
          const vy = sy + Math.sin(theta) * rr * wobble;
          if (a === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.restore();

    // Thin inner red/orange operational area boundary (combat zone perimeter like AC7)
    const inset = 18;
    ctx.strokeStyle = 'rgba(255, 98, 56, 0.62)';
    ctx.lineWidth = 1;
    ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);

    // Classic AC7 phosphor green radar: crosshairs + forward V cone
    ctx.strokeStyle = 'rgba(94, 255, 110, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(w, cy);
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, h);
    ctx.stroke();

    // Forward V view cone
    ctx.fillStyle = 'rgba(94, 255, 110, 0.13)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx - half * 0.8, 0);
    ctx.lineTo(cx + half * 0.8, 0);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(180, 255, 188, 0.42)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx - half * 0.8, 0);
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + half * 0.8, 0);
    ctx.stroke();

    // Cardinal compass markers (N / E / S / W) rotating around radar perimeter
    ctx.font = '600 10px ACES07, Rajdhani, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cardinals: Array<{ label: string; wx: number; wz: number }> = [
      { label: 'N', wx: 0, wz: 1 },
      { label: 'E', wx: -1, wz: 0 },
      { label: 'S', wx: 0, wz: -1 },
      { label: 'W', wx: 1, wz: 0 },
    ];
    for (const c of cardinals) {
      const lf = c.wx * sinH + c.wz * cosH;
      const lr = -c.wx * cosH + c.wz * sinH;
      const maxC = Math.max(Math.abs(lr), Math.abs(lf), 0.001);
      const px = cx + (lr / maxC) * (half - 7);
      const py = cy + (-lf / maxC) * (half - 7);
      ctx.fillStyle = c.label === 'N' ? '#7AFF88' : 'rgba(180, 255, 188, 0.72)';
      ctx.fillText(c.label, px, py);
    }

    // Draw enemies relative to player heading (up on radar = forward)
    for (const enemy of enemies) {
      if (!enemy.isAlive || !enemy.isTargetable) continue;
      const dx = enemy.position.x - player.position.x;
      const dz = enemy.position.z - player.position.z;

      const localForward = dx * sinH + dz * cosH;
      const localRight = -dx * cosH + dz * sinH;

      const px = THREE.MathUtils.clamp(cx + (localRight / radarRange) * half, 8, w - 8);
      const py = THREE.MathUtils.clamp(cy + (-localForward / radarRange) * half, 8, h - 8);

      const isSelected = weapons.selectedTarget?.id === enemy.id;
      const isLocked = weapons.lockedTargets.includes(enemy);
      ctx.fillStyle = isLocked ? '#FF5478' : isSelected ? '#F3C66A' : enemy.category === 'ground' ? '#7AFF88' : '#CCFFD1';
      ctx.strokeStyle = ctx.fillStyle;

      if (enemy.category === 'ground') {
        ctx.beginPath();
        ctx.moveTo(px, py - 4.5);
        ctx.lineTo(px + 4.5, py);
        ctx.lineTo(px, py + 4.5);
        ctx.lineTo(px - 4.5, py);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(px, py - 5);
        ctx.lineTo(px + 4.5, py + 4);
        ctx.lineTo(px - 4.5, py + 4);
        ctx.closePath();
        ctx.fill();
      }

      if (isSelected || isLocked) {
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(px, py, 7.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Draw incoming enemy missiles on radar as bright red dots
    for (const m of weapons.activeMissiles) {
      if (!m.isAlive || m.ownerFaction !== 'enemy') continue;
      const dx = m.mesh.position.x - player.position.x;
      const dz = m.mesh.position.z - player.position.z;
      const localForward = dx * sinH + dz * cosH;
      const localRight = -dx * cosH + dz * sinH;
      const px = THREE.MathUtils.clamp(cx + (localRight / radarRange) * half, 6, w - 6);
      const py = THREE.MathUtils.clamp(cy + (-localForward / radarRange) * half, 6, h - 6);

      ctx.fillStyle = '#FF5478';
      ctx.beginPath();
      ctx.arc(px, py, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center player arrow
    ctx.fillStyle = '#B8FFBF';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx + 4.5, cy + 5);
    ctx.lineTo(cx, cy + 2);
    ctx.lineTo(cx - 4.5, cy + 5);
    ctx.closePath();
    ctx.fill();
  }
}
