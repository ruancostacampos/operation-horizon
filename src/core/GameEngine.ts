import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

import { AssetManager, type AircraftModelKey } from './AssetManager';
import { InputManager } from './InputManager';
import { AudioManager } from './AudioManager';
import { PlayerJet } from '../entities/PlayerJet';
import { Level01, type LevelData } from '../levels/Level01';
import { WeaponSystem } from '../systems/WeaponSystem';
import { CollisionSystem } from '../systems/CollisionSystem';
import { ParticleSystem } from '../systems/ParticleSystem';
import { MissionManager, type MissionStats } from '../systems/MissionManager';
import { HUDController } from '../ui/HUDController';
import { MenuController } from '../ui/MenuController';

const AC7ColorGradingShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSaturation: { value: 0.88 },
    uShadowTint: { value: new THREE.Color('#101E2E') },
    uHighlightTint: { value: new THREE.Color('#FFF4E0') },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uSaturation;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;

      // 1. Subtle desaturation (~12%) for gritty military cinematography
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lum), col, uSaturation);

      // 2. Pull shadows toward cool steel-blue (#101E2E)
      float shadowWeight = pow(clamp(1.0 - lum, 0.0, 1.0), 2.2) * 0.28;
      col = mix(col, col * 0.75 + uShadowTint * 0.45, shadowWeight);

      // 3. Warm up sunlit highlights (#FFF4E0)
      float hiWeight = pow(clamp(lum, 0.0, 1.0), 2.0) * 0.18;
      col = mix(col, col * uHighlightTint, hiWeight);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), tex.a);
    }
  `,
};

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;

  private readonly assets = new AssetManager();
  private readonly input = new InputManager();
  private readonly audio = new AudioManager();
  private readonly collision = new CollisionSystem();
  private readonly mission = new MissionManager();
  private readonly hud = new HUDController();
  private readonly menu: MenuController;

  private readonly particles: ParticleSystem;
  private readonly weapons: WeaponSystem;

  private player!: PlayerJet;
  private level!: LevelData;
  private selectedPlayerAircraft: AircraftModelKey = 'douglas_a26';

  private readonly cinematicOverlay: HTMLElement | null;
  private victoryTimer = 0;
  private victoryDebriefShown = false;
  private victoryStats: MissionStats | null = null;
  private readonly victoryStartCamOffset = new THREE.Vector3();

  private lastTime = 0;
  private rafId = 0;
  private initialized = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.8, 12000);
    this.camera.add(this.audio.listener);
    this.scene.add(this.camera);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.56;

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.24,
      0.45,
      1.15
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(new ShaderPass(AC7ColorGradingShader));

    this.particles = new ParticleSystem(this.scene);
    this.weapons = new WeaponSystem(this.scene, this.audio, this.particles, this.assets);

    this.menu = new MenuController({
      onStart: () => this.startSortie(),
      onResume: () => this.resumeSortie(),
      onRestart: () => this.restartMission(),
      onSelectAircraft: (aircraft) => this.selectPlayerAircraft(aircraft),
      onSelectLoadout: (loadout) => {
        this.weapons.setLoadout(loadout);
        if (this.player) {
          this.player.mountUnderwingMissiles(this.assets, this.selectedPlayerAircraft, loadout);
        }
      },
      onSecretUnlock: () => {
        this.audio.init();
        this.audio.playTargetSwitch();
      },
      onMusicVolumeChange: (vol) => this.audio.setMusicVolume(vol),
      onMusicMuteToggle: () => this.audio.toggleMusicMute(),
    });

    const musicInit = this.audio.getMusicSettings();
    this.menu.syncMusicUI(musicInit.volume, musicInit.muted);

    // Quick keyboard shortcut 'M' to toggle BGM mute during gameplay
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyM' && this.mission.state !== 'briefing') {
        const muted = this.audio.toggleMusicMute();
        const s = this.audio.getMusicSettings();
        this.menu.syncMusicUI(s.volume, muted);
        this.hud.showBanner(muted ? 'BGM MUTED [M]' : `BGM ON (${Math.round(s.volume * 100)}%)`, 1200);
      }
    });

    this.cinematicOverlay = document.getElementById('cinematic-overlay');

    window.addEventListener('resize', this.onResize);
  }

  public async start(): Promise<void> {
    this.menu.setLoadingState(true, 'CARREGANDO MODELOS 3D (0%)...');
    await this.assets.preloadAll((loaded, total) => {
      const pct = Math.round((loaded / total) * 100);
      this.menu.setLoadingState(true, `CARREGANDO MODELOS 3D (${pct}%)...`);
    });

    this.spawnPlayerAircraft();
    this.loadLevel();
    this.mission.reset(false);
    this.hud.setVisible(false);
    this.menu.setLoadingState(false);
    this.menu.syncState(this.mission.state);
    this.audio.setMusicMode('menu');

    this.initialized = true;
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private getEnemyAircraftKey(): AircraftModelKey {
    return this.selectedPlayerAircraft === 'douglas_a26' ? 'soviet_plane' : 'douglas_a26';
  }

  private spawnPlayerAircraft(): void {
    if (this.player) {
      this.player.detachTrailsFromScene(this.scene);
      this.scene.remove(this.player.mesh);
    }
    const playerMesh =
      this.assets.getModel(this.selectedPlayerAircraft) ??
      this.assets.getModel('player_jet') ??
      this.createFallbackPlayerJet();
    this.player = new PlayerJet(playerMesh);
    this.player.mountUnderwingMissiles(this.assets, this.selectedPlayerAircraft, this.weapons.loadout);
    this.scene.add(this.player.mesh);
    this.player.attachTrailsToScene(this.scene);
  }

  private selectPlayerAircraft(aircraft: AircraftModelKey): void {
    if (this.selectedPlayerAircraft === aircraft) return;
    this.selectedPlayerAircraft = aircraft;
    if (!this.initialized) return;
    this.spawnPlayerAircraft();
    this.loadLevel();
  }

  private loadLevel(): void {
    if (this.level) {
      this.audio.clearAllEnemyAudio();
      this.scene.remove(this.level.levelGroup);
    }
    this.level = Level01.build(this.scene, this.assets, this.getEnemyAircraftKey(), this.renderer);
    for (const jet of this.level.enemyJets) {
      this.audio.attachEnemyEngineAudio(jet.mesh);
    }
    this.player.reset(this.level.playerStart);
    this.player.mesh.visible = true;
    this.player.updateChaseCamera(this.camera, 1);
  }

  private startSortie(): void {
    this.audio.init();
    this.audio.setPaused(false);
    this.audio.setMusicMode('gameplay');
    this.mission.startMission();
    this.hud.setVisible(true);
    this.menu.syncState(this.mission.state);
    this.hud.showBanner('ENGAGE ALL TARGETS // AIR & TGT', 2400);
  }

  private resumeSortie(): void {
    this.audio.init();
    this.mission.togglePause();
    this.audio.setPaused(false);
    this.menu.syncState(this.mission.state);
  }

  private restartMission(): void {
    this.audio.init();
    this.weapons.reset();
    this.particles.clear();
    this.hud.clearMarkers();
    this.cinematicOverlay?.classList.add('hidden');
    this.victoryTimer = 0;
    this.victoryDebriefShown = false;
    this.victoryStats = null;
    this.loadLevel();
    this.audio.setPaused(false);
    this.audio.setMusicMode('gameplay');
    this.mission.reset(true);
    this.hud.setVisible(true);
    this.menu.syncState(this.mission.state);
    this.hud.showBanner('SORTIE RESTARTED // ENGAGE', 2000);
  }

  private readonly loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (!this.initialized) return;

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    const flightInput = this.input.poll();

    if (flightInput.togglePause && (this.mission.state === 'playing' || this.mission.state === 'paused')) {
      const nextState = this.mission.togglePause();
      this.audio.setPaused(nextState === 'paused');
      this.menu.syncState(nextState);
    }

    if (this.mission.state === 'playing') {
      this.updatePlaying(dt, flightInput);
    } else if (this.mission.state === 'briefing') {
      // Hangar / Briefing showcase orbit: frame the 3D aircraft cleanly in the center between the side columns
      this.player.spinPropellers(dt, 0.45);
      const t = now * 0.00032;
      const orbitDist = 17.0;
      this.camera.position.set(
        this.player.position.x + Math.sin(t) * orbitDist,
        this.player.position.y + 4.0 + Math.sin(t * 0.7) * 1.1,
        this.player.position.z + Math.cos(t) * orbitDist
      );
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.player.position);
    } else if (this.mission.state === 'victory') {
      this.updateVictoryCinematic(dt);
    } else {
      this.particles.update(dt);
    }

    this.composer.render();
  };

  private updatePlaying(dt: number, flightInput: ReturnType<InputManager['poll']>): void {
    // Player flight & chase camera
    this.player.applyFlightControls(flightInput, dt);
    this.player.updateChaseCamera(this.camera, dt);

    // Enemy AI (with missile firing & threat evasion) & ground target animations
    for (const jet of this.level.enemyJets) {
      if (jet.isAlive) {
        const threatNear = this.weapons.hasPlayerMissileNear(jet, 380);
        jet.updateAI(dt, this.player, threatNear, (shooter) => {
          this.weapons.spawnEnemyMissile(shooter, this.player);
          this.hud.pushKillFeed(`[ALERT] ${shooter.name} FIRED A MISSILE!`);
        });
      } else {
        jet.mesh.visible = false;
      }
    }
    for (const gt of this.level.groundTargets) {
      if (gt.isAlive) {
        gt.update(dt);
      } else {
        gt.mesh.visible = false;
      }
    }

    // Weapons & targeting
    if (flightInput.cycleTarget) {
      this.weapons.cycleTarget(this.player, this.level.enemies);
    }
    this.weapons.updateTargeting(this.player, this.level.enemies);

    if (flightInput.fireGun) {
      this.weapons.tryFireGun(this.player);
    }
    this.audio.setCannonFiring(flightInput.fireGun && this.weapons.gunAmmo > 0 && this.player.isAlive);
    if (flightInput.fireMissile) {
      const firedCount = this.weapons.tryFireMissile(this.player);
      if (firedCount > 0) {
        const banner =
          firedCount > 1
            ? `FOX-2 // ${firedCount}x ${this.weapons.loadout} VOLLEY`
            : this.weapons.isLocked
              ? 'FOX-2 // MISSILE LOCKED'
              : 'MISSILE LAUNCHED';
        this.hud.showBanner(banner, 1000);
      }
    }
    if (flightInput.deployFlares) {
      const deployed = this.weapons.tryDeployFlares(this.player);
      if (deployed) {
        this.hud.showBanner('FLARES DEPLOYED // LOCK BROKEN', 1200);
      }
    }

    this.weapons.update(dt);
    this.particles.update(dt);

    // Collisions: projectiles, terrain & military structures
    this.collision.resolveProjectiles(
      this.weapons,
      this.player,
      this.level.enemies,
      this.level.terrainObjects,
      this.level.structureColliders,
      this.particles,
      this.audio,
      (enemy, weaponName) => {
        enemy.mesh.visible = false;
        this.audio.detachEnemyEngineAudio(enemy.mesh);
        this.mission.registerKill(enemy);
        this.hud.flashDestroyed();
        this.hud.pushKillFeed(`[${weaponName}] ${enemy.name} DESTROYED (+${enemy.scoreValue})`);
        const stillAlive = this.level.enemies.some((e) => e.isAlive);
        if (stillAlive) {
          this.audio.playVoice('target_destroyed', 0.9);
        }
      },
      (damage, killed) => {
        this.hud.showBanner(`WARNING // HULL HIT -${damage}%`, 1200);
        if (killed) {
          this.player.mesh.visible = false;
          this.audio.setPaused(true);
          this.audio.playVoice('aircraft_lost', 0.95);
          this.mission.triggerDefeat();
        } else {
          this.audio.playVoice('aircraft_damaged', 0.92);
        }
      }
    );

    const terrainCheck = this.collision.checkTerrain(this.player, this.level.terrainObjects);
    const hitBuilding = this.collision.checkStructureCollision(
      this.player,
      this.level.structureColliders,
      this.level.groundTargets
    );
    if ((terrainCheck.crashed || hitBuilding) && this.player.isAlive) {
      this.player.takeDamage(this.player.maxHp);
      this.player.mesh.visible = false;
      this.particles.spawnExplosion(this.player.position, 2.4);
      this.audio.playExplosion(1.2);
      this.audio.setPaused(true);
      this.audio.playVoice('aircraft_lost', 0.95);
      this.mission.triggerDefeat();
    }

    const nearestMissileDist = this.weapons.getNearestEnemyMissileDistance(this.player);
    const missileIncoming = nearestMissileDist !== null;

    // Audio telemetry
    this.audio.updateEngine(
      this.player.throttle,
      dt,
      this.weapons.isLocked,
      terrainCheck.pullUpWarning,
      nearestMissileDist,
      this.player.isStalling
    );

    // Mission progression & HUD
    const stats = this.mission.update(dt, this.level.enemies);
    this.hud.update({
      player: this.player,
      camera: this.camera,
      enemies: this.level.enemies,
      weapons: this.weapons,
      agl: terrainCheck.agl,
      pullUpWarning: terrainCheck.pullUpWarning,
      missileIncoming,
      stats,
    });

    if (this.mission.state === 'victory') {
      this.audio.setPaused(true);
      this.audio.playVoice('mission_accomplished', 0.95);
      this.hud.setVisible(false);
      this.cinematicOverlay?.classList.remove('hidden');
      this.victoryTimer = 0;
      this.victoryDebriefShown = false;
      this.victoryStats = stats;
      this.victoryStartCamOffset.subVectors(this.camera.position, this.player.position);
    } else if (this.mission.state === 'defeat') {
      this.audio.setPaused(true);
      this.menu.syncState(this.mission.state, stats);
    }
  }

  private updateVictoryCinematic(dt: number): void {
    this.victoryTimer += dt;
    this.particles.update(dt);
    this.weapons.update(dt);

    // Smooth autopilot victory cruise: gently level wings, slight heroic climb & fly forward
    this.player.spinPropellers(dt, 0.72);
    const fwd = this.player.getForward();
    const targetForward = new THREE.Vector3(fwd.x, Math.max(0.08, Math.min(0.22, fwd.y + 0.05)), fwd.z).normalize();
    const lookMatrix = new THREE.Matrix4().lookAt(
      this.player.position,
      this.player.position.clone().sub(targetForward),
      new THREE.Vector3(0, 1, 0)
    );
    const levelQuat = new THREE.Quaternion().setFromRotationMatrix(lookMatrix);
    // Subtle celebratory wing bank
    const bankQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      Math.sin(this.victoryTimer * 0.85) * 0.28
    );
    levelQuat.multiply(bankQuat);
    this.player.mesh.quaternion.slerp(levelQuat, Math.min(1, dt * 1.8));

    this.player.getForward(fwd);
    this.player.speed = THREE.MathUtils.lerp(this.player.speed, 135, dt * 1.2);
    this.player.position.addScaledVector(fwd, this.player.speed * dt);
    if (this.player.position.y < 320) {
      this.player.position.y += 35 * dt;
    }

    // Sweeping heroic camera orbit around the aircraft (from rear -> wingtip -> heroic front 3/4 view)
    const up = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(up, fwd).normalize();
    const sweepAngle = Math.PI + this.victoryTimer * 0.62; // starts behind (-fwd), sweeps to front (+fwd)
    const radius = 15.5 + Math.sin(this.victoryTimer * 0.5) * 3.0;
    const camHeight = 2.6 + Math.sin(this.victoryTimer * 0.7) * 2.2;

    const desiredOffset = new THREE.Vector3()
      .addScaledVector(fwd, Math.cos(sweepAngle) * radius)
      .addScaledVector(right, Math.sin(sweepAngle) * radius)
      .addScaledVector(up, camHeight);

    const blend = Math.min(1, this.victoryTimer / 1.4);
    const currentOffset = this.victoryStartCamOffset.clone().lerp(desiredOffset, blend);

    this.camera.position.copy(this.player.position).add(currentOffset);
    this.camera.up.lerp(up, Math.min(1, dt * 3.0)).normalize();
    this.camera.lookAt(this.player.position);

    // Reveal the Debriefing card after 4.5s of pure cinematic showcase
    if (!this.victoryDebriefShown && this.victoryTimer >= 4.5) {
      this.victoryDebriefShown = true;
      this.cinematicOverlay?.classList.add('hidden');
      this.menu.syncState('victory', this.victoryStats ?? undefined);
    }
  }

  private createFallbackPlayerJet(): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(1.7, 0.9, 8.5),
      new THREE.MeshStandardMaterial({ color: 0x708294, metalness: 0.45, roughness: 0.4 })
    );
    const wing = new THREE.Mesh(
      new THREE.BoxGeometry(11, 0.2, 3),
      new THREE.MeshStandardMaterial({ color: 0x2a8cff, metalness: 0.4, roughness: 0.45 })
    );
    g.add(body, wing);
    return g;
  }

  private readonly onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.renderer.dispose();
  }
}
