import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

import { AssetManager, type AircraftModelKey, type PlayerJetModelKey } from './AssetManager';
import { InputManager } from './InputManager';
import { AudioManager } from './AudioManager';
import { PlayerJet } from '../entities/PlayerJet';
import { EnemyJet } from '../entities/EnemyJet';
import { GroundTarget } from '../entities/GroundTarget';
import type { Entity } from '../entities/Entity';
import { Level01, type LevelData } from '../levels/Level01';
import {
  Level02,
  LEVEL02_MUSIC_CLIMAX,
  type CarrierStrikeHandle,
} from '../levels/Level02';
import { WeaponSystem } from '../systems/WeaponSystem';
import { CollisionSystem } from '../systems/CollisionSystem';
import { ParticleSystem } from '../systems/ParticleSystem';
import { MissionManager, type MissionId, type MissionStats } from '../systems/MissionManager';
import { HUDController } from '../ui/HUDController';
import { MenuController } from '../ui/MenuController';
import { MISSION_BRIEFING_DATA } from '../ui/BriefingRenderer';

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
  private readonly gradingPass: ShaderPass;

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
  private readonly playerJetCache = new Map<PlayerJetModelKey, PlayerJet>();
  private level!: LevelData;
  private readonly hangarGroup = new THREE.Group();
  private selectedPlayerAircraft: PlayerJetModelKey = 'f16c';
  private selectedMissionId: MissionId = 'mission_01';

  private readonly cinematicOverlay: HTMLElement | null;
  private readonly missionTitleCard: HTMLElement | null;
  private readonly titleCardCodeEl: HTMLElement | null;
  private readonly titleCardNameEl: HTMLElement | null;
  private readonly sortieLoadingOverlay: HTMLElement | null;
  private readonly sortieLoadingTitle: HTMLElement | null;
  private readonly sortieLoadingBar: HTMLElement | null;
  private readonly sortieLoadingStatus: HTMLElement | null;
  private isDeployingSortie = false;
  private victorySlowMoTimer = 0;
  private victoryTimer = 0;
  private victoryDebriefShown = false;
  private victoryStats: MissionStats | null = null;
  private readonly victoryStartCamOffset = new THREE.Vector3();
  private watchSixCooldown = 0;
  private fuelRadioCooldown = 0;
  // Level 02 ("Operation Iron Tide") mission event flags & carrier handle
  private l2CloudRadioPlayed = false;
  private l2FrigateRadioPlayed = false;
  private l2CargoClearedPlayed = false;
  private l2SeaSkimBannerCooldown = 0;
  private l2CarrierHandle: CarrierStrikeHandle | null = null;
  private l2EscortSpawnTimer = 18;
  private l2EscortCounter = 0;

  private lastTime = 0;
  private rafId = 0;
  private initialized = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.8, 26000);
    this.camera.add(this.audio.listener);
    this.scene.add(this.camera);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    // Cap DPR at 1.25 for silky 60 FPS across 4 full-screen post-processing passes
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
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
    this.gradingPass = new ShaderPass(AC7ColorGradingShader);
    this.composer.addPass(this.gradingPass);

    this.particles = new ParticleSystem(this.scene);
    this.particles.setCameraPositionRef(this.camera.position);
    this.weapons = new WeaponSystem(this.scene, this.audio, this.particles, this.assets);

    this.menu = new MenuController({
      onStart: () => this.startSortie(),
      onResume: () => this.resumeSortie(),
      onRestart: () => this.restartMission(),
      onAbortToHangar: () => this.returnToHangar(),
      onNextMission: () => {
        this.selectedMissionId = 'mission_02';
        this.menu.setSelectedMission('mission_02');
        void this.startSortie();
      },
      onSelectAircraft: (aircraft) => this.selectPlayerAircraft(aircraft),
      onSelectLoadout: (loadout) => {
        this.weapons.setLoadout(loadout);
        if (this.player) {
          this.player.mountUnderwingMissiles(this.assets, this.selectedPlayerAircraft, loadout);
        }
      },
      onSelectMission: (missionId) => this.selectMission(missionId),
      onSecretUnlock: () => {
        this.audio.init();
        this.audio.playMenuConfirm();
        this.mission.unlockMission('mission_02');
        this.mission.unlockMission('dev_sandbox');
      },
      onMusicVolumeChange: (vol) => this.audio.setMusicVolume(vol),
      onMusicMuteToggle: () => this.audio.toggleMusicMute(),
      onMenuMove: () => this.audio.playMenuMove(),
      onMenuConfirm: () => this.audio.playMenuConfirm(),
      onMenuBack: () => this.audio.playMenuBack(),
      onMenuLaunch: () => this.audio.playMenuLaunch(),
      onMenuLocked: () => this.audio.playMenuLocked(),
      onMenuTelemetry: () => this.audio.playMenuTelemetryScramble(),
      onToggleMouseSteer: () => {
        const next = !this.input.isMouseSteerEnabled();
        this.input.setMouseSteerEnabled(next);
        return next;
      },
      onToggleFullscreen: () => this.toggleFullscreen(),
    });

    const musicInit = this.audio.getMusicSettings();
    this.menu.syncMusicUI(musicInit.volume, musicInit.muted);
    this.menu.syncSettingsUI(this.input.isMouseSteerEnabled(), Boolean(document.fullscreenElement));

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
    this.missionTitleCard = document.getElementById('mission-title-card');
    this.titleCardCodeEl = document.getElementById('title-card-code');
    this.titleCardNameEl = document.getElementById('title-card-name');
    this.sortieLoadingOverlay = document.getElementById('sortie-loading-overlay');
    this.sortieLoadingTitle = document.getElementById('sortie-loading-title');
    this.sortieLoadingBar = document.getElementById('sortie-loading-bar');
    this.sortieLoadingStatus = document.getElementById('sortie-loading-status');

    window.addEventListener('resize', this.onResize);
  }

  public async start(): Promise<void> {
    this.menu.setLoadingState(true, 'LOADING 3D ASSETS (0%)...');
    await this.assets.preloadAll((loaded, total) => {
      const pct = Math.round((loaded / total) * 100);
      this.menu.setLoadingState(true, `LOADING 3D ASSETS (${pct}%)...`);
    });

    this.buildHangarEnvironment();
    this.scene.add(this.hangarGroup);

    // Pre-instantiate and cache both player aircraft so Hangar switching is 100% instant (0ms)
    this.prewarmPlayerAircraftCache();
    this.spawnPlayerAircraft();
    this.loadLevel();
    this.mission.reset(false);
    this.enterHangarMode();
    this.hud.setVisible(false);
    this.menu.setLoadingState(false);
    this.menu.refreshMissionBadges(
      this.mission.isMissionCleared('mission_01'),
      this.mission.isMissionCleared('mission_02')
    );
    this.menu.syncState(this.mission.state);
    this.audio.setMusicMode('menu');
    // Silently pre-fetch Level 02 naval models in the background while player is in Hangar
    void this.assets.preloadNavalModels();

    this.initialized = true;
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private createHangarFloorTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;
    const S = 1024;

    // Desaturated neutral mid-gray concrete (AC7 hangar: grey stage so the blue UI owns the color)
    ctx.fillStyle = '#5a5c5e';
    ctx.fillRect(0, 0, S, S);

    // Large soft damp / weathering blotches (wet concrete look)
    for (let i = 0; i < 70; i++) {
      const x = Math.random() * S;
      const y = Math.random() * S;
      const r = 40 + Math.random() * 170;
      const dark = Math.random() > 0.35;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const a = (0.06 + Math.random() * 0.14).toFixed(3);
      g.addColorStop(0, dark ? `rgba(20,22,24,${a})` : `rgba(150,152,154,${a})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    // Fine aggregate grain
    for (let i = 0; i < 26000; i++) {
      const x = Math.random() * S;
      const y = Math.random() * S;
      const r = 1 + Math.random() * 2.2;
      const v = Math.random() > 0.5 ? 200 : 25;
      ctx.fillStyle = `rgba(${v},${v},${v},${(Math.random() * 0.07).toFixed(3)})`;
      ctx.fillRect(x, y, r, r);
    }

    // Hairline cracks
    ctx.lineCap = 'round';
    for (let c = 0; c < 26; c++) {
      let x = Math.random() * S;
      let y = Math.random() * S;
      let ang = Math.random() * Math.PI * 2;
      ctx.strokeStyle = `rgba(18,19,20,${(0.25 + Math.random() * 0.3).toFixed(2)})`;
      ctx.lineWidth = 0.8 + Math.random() * 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      const segs = 6 + Math.floor(Math.random() * 10);
      for (let s = 0; s < segs; s++) {
        ang += (Math.random() - 0.5) * 1.1;
        x += Math.cos(ang) * (10 + Math.random() * 22);
        y += Math.sin(ang) * (10 + Math.random() * 22);
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Concrete slab expansion joints (dark groove + light lip)
    const slab = S / 2;
    for (let p = 0; p <= S; p += slab) {
      ctx.strokeStyle = 'rgba(14, 15, 16, 0.75)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, S);
      ctx.moveTo(0, p);
      ctx.lineTo(S, p);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(190, 192, 194, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(p + 3, 0);
      ctx.lineTo(p + 3, S);
      ctx.moveTo(0, p + 3);
      ctx.lineTo(S, p + 3);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(9, 9);
    tex.anisotropy = 8;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildHangarEnvironment(): void {
    this.hangarGroup.name = 'HangarEnvironment';

    // Weathered damp grey concrete floor (slight wet sheen like AC7 hangar apron)
    const floorTex = this.createHangarFloorTexture();
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      color: 0xffffff,
      roughness: 0.52,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(180, 180), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    this.hangarGroup.add(floor);

    // Faded white painted taxi/bay guide lines (neutral, never competes with the blue UI)
    const bayLineMat = new THREE.MeshStandardMaterial({
      color: 0xd8d8d4,
      roughness: 0.8,
      metalness: 0.0,
      transparent: true,
      opacity: 0.2,
    });
    const bayHalfW = 7.4;
    const bayHalfL = 6.8;
    const lines: Array<[number, number, number, number]> = [
      [0, -bayHalfL, bayHalfW * 2, 0.14],
      [0, bayHalfL, bayHalfW * 2, 0.14],
      [-bayHalfW, 0, 0.14, bayHalfL * 2],
      [bayHalfW, 0, 0.14, bayHalfL * 2],
    ];
    for (const [x, z, w, l] of lines) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(w, l), bayLineMat);
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(x, 0.015, z);
      this.hangarGroup.add(strip);
    }

    // Neutral desaturated gunmetal structure dissolving into a grey industrial haze
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3a3c3f,
      roughness: 0.74,
      metalness: 0.4,
    });
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x2a2c2e,
      roughness: 0.9,
      metalness: 0.15,
    });

    // Distant enclosing walls so extremities stay dark & cool
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(110, 38), wallMat);
    backWall.position.set(0, 19, -30);
    this.hangarGroup.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(90, 38), wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-34, 19, -4);
    this.hangarGroup.add(leftWall);

    // Steel columns & roof truss girders in background
    const colGeom = new THREE.BoxGeometry(0.9, 26, 0.9);
    const beamGeom = new THREE.BoxGeometry(68, 0.65, 0.7);
    const diagGeom = new THREE.BoxGeometry(0.28, 8.5, 0.28);
    for (const z of [-24, -12, 0]) {
      for (const x of [-24, 24]) {
        const col = new THREE.Mesh(colGeom, steelMat);
        col.position.set(x, 13, z);
        this.hangarGroup.add(col);
      }
      const girder = new THREE.Mesh(beamGeom, steelMat);
      girder.position.set(0, 18.5, z);
      this.hangarGroup.add(girder);

      const lowerChord = new THREE.Mesh(beamGeom, steelMat);
      lowerChord.position.set(0, 16.2, z);
      this.hangarGroup.add(lowerChord);

      // Subtle diagonal bracing along the roof truss
      for (let bx = -18; bx <= 18; bx += 6) {
        const brace = new THREE.Mesh(diagGeom, steelMat);
        brace.position.set(bx, 17.35, z);
        brace.rotation.z = bx % 12 === 0 ? 0.62 : -0.62;
        this.hangarGroup.add(brace);
      }
    }

    // Dim frosted industrial clerestory windows (neutral daylight haze)
    const windowMat = new THREE.MeshBasicMaterial({
      color: 0x8a8d90,
      transparent: true,
      opacity: 0.2,
    });
    for (let i = -3; i <= 3; i++) {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 3.6), windowMat);
      pane.position.set(i * 6.4, 12.2, -29.8);
      this.hangarGroup.add(pane);
    }
    for (let i = -2; i <= 2; i++) {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 3.6), windowMat);
      pane.rotation.y = Math.PI / 2;
      pane.position.set(-33.8, 12.2, -8 + i * 6.4);
      this.hangarGroup.add(pane);
    }

    // Subtle overhead industrial pendant lamps
    const shadeMat = new THREE.MeshStandardMaterial({ color: 0x2c2e30, roughness: 0.55, metalness: 0.65 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xf2f0ea });
    const lampPositions: Array<[number, number]> = [
      [-10, -14],
      [10, -14],
      [-10, -2],
      [10, -2],
    ];
    for (const [lx, lz] of lampPositions) {
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.7, 12, 1, true), shadeMat);
      shade.position.set(lx, 15.2, lz);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), bulbMat);
      bulb.position.set(lx, 14.95, lz);
      this.hangarGroup.add(shade, bulb);
    }

    // Cool steel-blue smoky hangar atmosphere (AC7 volumetric contrast between ceiling haze & concrete apron)
    const hemi = new THREE.HemisphereLight(0x6ba4d9, 0x1a2634, 0.9);
    this.hangarGroup.add(hemi);

    // Broad cool overhead fill to reveal weathered concrete slabs
    const flood = new THREE.DirectionalLight(0x9ecbff, 0.65);
    flood.position.set(6, 30, 14);
    flood.target.position.set(0, 0, 0);
    this.hangarGroup.add(flood, flood.target);

    // Dual light-blue overhead SpotLights (#8cc8ff) from upper hangar windows focusing on the central fighter
    const heroSpotLeft = new THREE.SpotLight(0x8cc8ff, 230, 85, Math.PI / 5.2, 0.78, 1.4);
    heroSpotLeft.position.set(-8.5, 19.5, 9.5);
    heroSpotLeft.target.position.set(0, 2.2, 0.0);
    this.hangarGroup.add(heroSpotLeft, heroSpotLeft.target);

    const heroSpotRight = new THREE.SpotLight(0x8cc8ff, 210, 85, Math.PI / 5.2, 0.78, 1.4);
    heroSpotRight.position.set(9.5, 19.5, 11.5);
    heroSpotRight.target.position.set(0, 2.2, 0.2);
    this.hangarGroup.add(heroSpotRight, heroSpotRight.target);

    // Crisp rim accent from behind-left to carve the jet silhouette out of the smoky steel-blue fog
    const backRim = new THREE.PointLight(0x7abaff, 48, 56, 1.45);
    backRim.position.set(-12, 7.2, -11);
    this.hangarGroup.add(backRim);
  }

  private setColorGradingMode(mode: 'hangar' | 'flight'): void {
    const u = this.gradingPass.uniforms;
    if (mode === 'hangar') {
      // Smoky steel-blue Hangar cinematography (AC7)
      u.uSaturation.value = 0.78;
      (u.uShadowTint.value as THREE.Color).set('#0d1926');
      (u.uHighlightTint.value as THREE.Color).set('#dceeff');
    } else {
      u.uSaturation.value = 0.88;
      (u.uShadowTint.value as THREE.Color).set('#101E2E');
      (u.uHighlightTint.value as THREE.Color).set('#FFF4E0');
    }
  }

  private enterHangarMode(): void {
    this.hangarGroup.visible = true;
    if (this.level) this.level.levelGroup.visible = false;
    this.scene.background = new THREE.Color(0x0d1926);
    this.scene.fog = new THREE.FogExp2(0x16283d, 0.018);
    this.renderer.toneMappingExposure = 0.82;
    this.setColorGradingMode('hangar');
    this.player.reset(new THREE.Vector3(0, 2.55, 0));
    this.player.setLandingGearDeployed(true);
    this.player.mesh.visible = true;
    this.camera.fov = 68;
    this.camera.updateProjectionMatrix();
    this.audio.setPaused(true);
  }

  private enterFlightMode(): void {
    this.hangarGroup.visible = false;
    if (this.level) this.level.levelGroup.visible = true;
    this.scene.background = null;
    if (this.selectedMissionId === 'mission_02') {
      this.scene.fog = new THREE.FogExp2(0x8a959c, 0.00011);
      this.renderer.toneMappingExposure = 0.84;
      this.particles.setOceanEnvironment(true);
      this.player.maxArenaRadius = 9000;
    } else {
      this.scene.fog = new THREE.FogExp2(0x7c9cb8, 0.000082);
      this.renderer.toneMappingExposure = 0.78;
      this.particles.setOceanEnvironment(false);
      this.player.maxArenaRadius = 5200;
    }
    this.setColorGradingMode('flight');
    this.player.reset(
      this.level.playerStart,
      this.level.playerStartYaw,
      this.level.playerInitialThrottle
    );
    this.player.setLandingGearDeployed(false);
    this.player.mesh.visible = true;
    this.player.updateChaseCamera(this.camera, 1);
  }

  private getEnemyAircraftKey(): AircraftModelKey {
    // Keep propeller aircraft as legacy enemies in Mission 01; modern jets in Mission 02
    if (this.selectedMissionId === 'mission_02') {
      return this.selectedPlayerAircraft === 'su33' ? 'fa18f' : 'su33';
    }
    return 'soviet_plane';
  }

  private prewarmPlayerAircraftCache(): void {
    const keys: PlayerJetModelKey[] = ['f16c', 'fa18f', 'su33'];
    for (const key of keys) {
      const mesh =
        this.assets.getModel(key) ??
        this.assets.getModel('player_jet') ??
        this.createFallbackPlayerJet();
      const jet = new PlayerJet(mesh);
      jet.mountUnderwingMissiles(this.assets, key, this.weapons.loadout);
      jet.reset(new THREE.Vector3(0, 2.55, 0));
      jet.mesh.visible = false;
      this.scene.add(jet.mesh);
      jet.attachTrailsToScene(this.scene);
      this.playerJetCache.set(key, jet);
    }
  }

  private spawnPlayerAircraft(): void {
    for (const jet of this.playerJetCache.values()) {
      jet.mesh.visible = false;
    }
    const cached = this.playerJetCache.get(this.selectedPlayerAircraft);
    if (cached) {
      this.player = cached;
      this.player.reset(new THREE.Vector3(0, 2.55, 0));
      this.player.mesh.visible = true;
      return;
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

  private selectPlayerAircraft(aircraft: PlayerJetModelKey): void {
    if (this.selectedPlayerAircraft === aircraft) return;
    this.selectedPlayerAircraft = aircraft;
    if (!this.initialized) return;
    // Instant O(1) swap using cached Hangar aircraft (no terrain/level rebuild while in Hangar!)
    this.spawnPlayerAircraft();
    if (this.mission.state === 'briefing') {
      this.player.reset(new THREE.Vector3(0, 2.55, 0));
      this.player.mesh.visible = true;
    } else {
      this.loadLevel();
    }
  }

  private selectMission(missionId: MissionId): void {
    if (this.selectedMissionId === missionId) return;
    this.selectedMissionId = missionId;
    // Level will be built fresh when SORTIE starts — zero stall in Hangar!
  }

  private loadLevel(): void {
    if (this.level) {
      this.audio.clearAllEnemyAudio();
      this.scene.remove(this.level.levelGroup);
    }
    this.l2CarrierHandle = null;
    if (this.selectedMissionId === 'mission_02') {
      this.level = Level02.build(this.scene, this.assets, this.renderer);
    } else {
      this.level = Level01.build(
        this.scene,
        this.assets,
        this.getEnemyAircraftKey(),
        this.renderer,
        this.selectedMissionId
      );
    }
    for (const jet of this.level.enemyJets) {
      this.audio.attachEnemyEngineAudio(jet.mesh);
    }
    this.player.reset(
      this.level.playerStart,
      this.level.playerStartYaw,
      this.level.playerInitialThrottle
    );
    this.player.setLandingGearDeployed(false);
    this.player.mesh.visible = true;
    this.player.updateChaseCamera(this.camera, 1);
  }

  private requestFullscreenSafe(): void {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {
        // Browser may block fullscreen if not directly inside a user gesture
      });
    }
  }

  private toggleFullscreen(): void {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      this.requestFullscreenSafe();
    }
  }

  private resetLevel02RuntimeState(): void {
    this.l2CloudRadioPlayed = false;
    this.l2FrigateRadioPlayed = false;
    this.l2CargoClearedPlayed = false;
    this.l2SeaSkimBannerCooldown = 0;
    this.l2CarrierHandle = null;
    this.l2EscortSpawnTimer = 18;
    this.l2EscortCounter = 0;
  }

  private waitFrames(count = 2): Promise<void> {
    return new Promise((resolve) => {
      let left = count;
      const tick = (): void => {
        if (--left <= 0) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  private showSortieLoading(title: string, status: string, pct: number): void {
    if (this.sortieLoadingTitle) this.sortieLoadingTitle.textContent = title;
    if (this.sortieLoadingStatus) this.sortieLoadingStatus.textContent = status;
    if (this.sortieLoadingBar) this.sortieLoadingBar.style.width = `${pct}%`;
    this.sortieLoadingOverlay?.classList.remove('hidden');
  }

  private hideSortieLoading(): void {
    this.sortieLoadingOverlay?.classList.add('hidden');
  }

  private async deploySortie(isRestart: boolean): Promise<void> {
    if (this.isDeployingSortie) return;
    this.isDeployingSortie = true;

    const missionTitle =
      this.selectedMissionId === 'mission_02'
        ? 'OPERATION IRON TIDE'
        : this.selectedMissionId === 'mission_01'
          ? 'OPERATION FIRST LIGHT'
          : 'DEV TEST // VALLEY SKIRMISH';

    try {
      this.requestFullscreenSafe();
      this.audio.init();
      this.audio.clearAwacsQueue();
      this.audio.setPaused(true);
      this.hud.setVisible(false);
      this.cinematicOverlay?.classList.add('hidden');

      // 1. Show AC7 Mission Title Card (2.5s blurred dotted grid + cyan flare) while loading & compiling GPU shaders
      const cardStart = performance.now();
      const briefMeta = MISSION_BRIEFING_DATA[this.selectedMissionId];
      if (!isRestart && this.missionTitleCard) {
        if (this.titleCardCodeEl) this.titleCardCodeEl.textContent = briefMeta.code;
        if (this.titleCardNameEl) this.titleCardNameEl.textContent = briefMeta.subtitle;
        this.missionTitleCard.classList.remove('hidden');
      } else {
        this.showSortieLoading(missionTitle, 'LOADING MISSION ASSETS...', 20);
      }
      await this.waitFrames(2);

      if (this.selectedMissionId === 'mission_02') {
        if (isRestart) this.showSortieLoading(missionTitle, 'DEPLOYING NAVAL FLEET MODELS...', 42);
        await this.assets.preloadNavalModels();
      }

      // 2. Build level & reset runtime state while still behind title card / loading overlay
      if (isRestart) this.showSortieLoading(missionTitle, 'BUILDING COMBAT SECTOR...', 68);
      await this.waitFrames(1);

      this.victorySlowMoTimer = 0;
      this.watchSixCooldown = 8;
      this.fuelRadioCooldown = 0;
      this.victoryTimer = 0;
      this.victoryDebriefShown = false;
      this.victoryStats = null;
      this.resetLevel02RuntimeState();
      this.weapons.reset();
      this.collision.clearCooldowns();
      this.particles.clear();
      this.hud.clearMarkers();
      this.loadLevel();
      this.enterFlightMode();

      // Snap flight camera & pre-populate HUD BEFORE compiling shaders and hiding the title card
      this.player.updateChaseCamera(this.camera, 1);
      this.weapons.updateTargeting(this.player, this.level.enemies);

      // 3. Pre-compile WebGL shaders & upload GPU textures from the actual flight camera at altitude
      if (isRestart) this.showSortieLoading(missionTitle, 'COMPILING SHADERS & AVIONICS...', 90);
      await this.waitFrames(1);
      this.renderer.compile(this.scene, this.camera);
      this.composer.render();
      await this.waitFrames(2);

      // Hold the AC7 Mission Title Card for a full 2.5s total presentation before entering flight
      if (!isRestart && this.missionTitleCard) {
        const elapsedMs = performance.now() - cardStart;
        const remainMs = Math.max(0, 2500 - elapsedMs);
        if (remainMs > 0) {
          await new Promise<void>((r) => window.setTimeout(r, remainMs));
        }
      }

      // 4. Everything is hot & rendered at spawn altitude — populate HUD, reveal flight, then start AWACS radio!
      if (isRestart) this.showSortieLoading(missionTitle, 'ALL SYSTEMS GREEN // LAUNCHING', 100);
      this.mission.reset(true, this.selectedMissionId);
      this.player.updateChaseCamera(this.camera, 1);
      const { stats: initialStats } = this.mission.update(
        0,
        this.level.enemies,
        1000,
        this.player.getTelemetry().speedKnots
      );
      this.hud.update({
        player: this.player,
        camera: this.camera,
        enemies: this.level.enemies,
        weapons: this.weapons,
        agl: 1000,
        pullUpWarning: false,
        missileIncoming: false,
        stats: initialStats,
      });
      this.composer.render();
      this.missionTitleCard?.classList.add('hidden');
      this.input.setFlightActive(true, this.canvas);
      this.hud.setVisible(true);
      this.menu.syncState(this.mission.state);
      this.lastTime = performance.now();
      this.hideSortieLoading();

      this.audio.beginSortieFadeIn(isRestart ? 2.0 : 2.4);
      this.audio.setPaused(false);
      this.audio.setMusicMode(this.selectedMissionId === 'mission_02' ? 'gameplay_l2' : 'gameplay');

      if (this.selectedMissionId === 'mission_01') {
        this.hud.showBanner(
          isRestart ? 'SORTIE RESTARTED // ENGAGE' : 'OPERATION FIRST LIGHT // GROUND STRIKE',
          2600
        );
        this.audio.queueAwacsRadio(
          'awacs_m01_intro',
          (dur) =>
            this.hud.showRadio(
              'AWACS SKYWATCH',
              'All aircraft, this is AWACS Skywatch. Ground targets confirmed in the valley ahead. Weapons free. Engage priority targets.',
              dur
            ),
          true
        );
      } else if (this.selectedMissionId === 'mission_02') {
        this.hud.showBanner(
          isRestart ? 'SORTIE RESTARTED // NAVAL ASSAULT' : 'OPERATION IRON TIDE // NAVAL ASSAULT',
          2800
        );
        this.audio.queueAwacsRadio(
          'l2_radio_01',
          (dur) =>
            this.hud.showRadio(
              'AWACS SKYWATCH',
              'AWACS Skywatch to all units. Enemy supply fleet spotted heading east. Sink all cargo vessels and escort frigates.',
              dur
            ),
          true
        );
      } else {
        this.hud.showBanner('DEV TEST // ENGAGE ALL TARGETS', 2200);
      }
    } finally {
      this.missionTitleCard?.classList.add('hidden');
      this.hideSortieLoading();
      this.isDeployingSortie = false;
    }
  }

  private async startSortie(): Promise<void> {
    await this.deploySortie(false);
  }

  private resumeSortie(): void {
    this.audio.init();
    this.mission.togglePause();
    this.audio.setPaused(false);
    this.input.setFlightActive(true, this.canvas);
    this.menu.syncState(this.mission.state);
  }

  private returnToHangar(): void {
    this.audio.clearAwacsQueue();
    this.audio.clearAllEnemyAudio();
    this.audio.setPaused(true);
    this.input.setFlightActive(false);
    this.weapons.reset();
    this.collision.clearCooldowns();
    this.particles.clear();
    this.hud.clearMarkers();
    this.hud.setVisible(false);
    this.cinematicOverlay?.classList.add('hidden');
    this.victorySlowMoTimer = 0;
    this.victoryTimer = 0;
    this.victoryDebriefShown = false;
    this.victoryStats = null;
    this.mission.reset(false, this.selectedMissionId);
    this.enterHangarMode();
    this.audio.setMusicMode('menu');
    this.menu.syncState('briefing');
  }

  private async restartMission(): Promise<void> {
    await this.deploySortie(true);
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
      this.input.setFlightActive(nextState === 'playing', this.canvas);
      this.menu.syncState(nextState);
    }

    if (this.mission.state === 'playing') {
      this.updatePlaying(dt, flightInput);
    } else if (this.mission.state === 'briefing' && !this.isDeployingSortie) {
      // Closer, lower AC7-style 3/4 front hero camera so the fighter fills the center frame with strong presence
      const sway = Math.sin(now * 0.00024) * 0.2;
      const baseAngle = 0.56 + sway; // ~32 deg off the nose (+Z)
      const dist = 13.8;
      this.camera.position.set(
        Math.sin(baseAngle) * dist,
        5.2 + Math.sin(now * 0.00018) * 0.25,
        Math.cos(baseAngle) * dist
      );
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(1.2, 1.4, -0.5);
    } else if (this.mission.state === 'victory') {
      if (this.victorySlowMoTimer > 0) {
        // Dramatic 1.5s slow-motion (0.35x) on final kill before MISSION ACCOMPLISHED banner
        this.victorySlowMoTimer = Math.max(0, this.victorySlowMoTimer - dt);
        const slowDt = dt * 0.35;
        this.player.applyFlightControls(flightInput, slowDt);
        this.player.updateChaseCamera(this.camera, slowDt);
        this.particles.applyCameraShake(this.camera, dt);
        this.particles.update(slowDt);
        this.weapons.update(slowDt);
        this.level.updateEnvironment?.(slowDt, this.mission.elapsedSeconds);
        this.updateCarrierSinking(slowDt);
        for (const jet of this.level.enemyJets) {
          if (!jet.isAlive && jet.deathSpiralActive) {
            jet.updateDeathSpiral(
              slowDt,
              (pos) => this.particles.spawnSmokePuff(pos, 0.95, 0.72),
              (pos) => {
                this.particles.spawnExplosion(pos, 1.9);
                this.audio.playExplosion(1.0, pos);
              }
            );
          }
        }
        for (const gt of this.level.groundTargets) {
          if (!gt.isAlive && gt.destroyState !== 'gone') {
            gt.updateDestruction(slowDt, (pos, s) => this.particles.spawnSmokePuff(pos, s, 0.62));
          }
        }
        if (this.victorySlowMoTimer <= 0) {
          this.audio.playVoice('mission_accomplished', 0.95);
          this.audio.setPaused(true);
          this.hud.setVisible(false);
          this.cinematicOverlay?.classList.remove('hidden');
          this.victoryTimer = 0;
          this.victoryDebriefShown = false;
          this.victoryStartCamOffset.subVectors(this.camera.position, this.player.position);
        }
      } else {
        this.updateVictoryCinematic(dt);
      }
    } else {
      this.particles.update(dt);
    }

    this.composer.render();
  };

  private updatePlaying(dt: number, flightInput: ReturnType<InputManager['poll']>): void {
    // Animate level environment (ocean waves, lighthouse beacons, etc.)
    this.level.updateEnvironment?.(dt, this.mission.elapsedSeconds);
    this.l2SeaSkimBannerCooldown = Math.max(0, this.l2SeaSkimBannerCooldown - dt);

    // Player flight & chase camera + explosion camera shake
    this.player.applyFlightControls(flightInput, dt);
    this.player.updateChaseCamera(this.camera, dt);
    this.particles.applyCameraShake(this.camera, dt);

    this.watchSixCooldown = Math.max(0, this.watchSixCooldown - dt);
    this.fuelRadioCooldown = Math.max(0, this.fuelRadioCooldown - dt);

    // Enemy AI (with missile firing & threat evasion) & ground target animations
    const playerFwd = this.player.getForward();
    for (const jet of this.level.enemyJets) {
      if (jet.isAlive) {
        const threatNear = this.weapons.hasPlayerMissileNear(jet, 380);
        jet.updateAI(dt, this.player, threatNear, (shooter) => {
          this.weapons.spawnEnemyMissile(shooter, this.player);
          this.hud.pushKillFeed(`[ALERT] ${shooter.name} FIRED A MISSILE!`);
          if (this.watchSixCooldown <= 0) {
            this.watchSixCooldown = 22;
            this.audio.queueAwacsRadio('awacs_m01_watch_six', (dur) =>
              this.hud.showRadio('AWACS SKYWATCH', 'Watch your six! Bandit on your tail!', dur)
            );
          }
        });

        // Also warn when an enemy fighter closes behind the player's tail (< 750m behind)
        if (this.watchSixCooldown <= 0 && jet.aiProfile !== 'bomber') {
          const toJet = jet.position.clone().sub(this.player.position);
          const dist = toJet.length();
          if (dist < 750 && dist > 60 && toJet.divideScalar(dist).dot(playerFwd) < -0.45) {
            this.watchSixCooldown = 24;
            this.audio.queueAwacsRadio('awacs_m01_watch_six', (dur) =>
              this.hud.showRadio('AWACS SKYWATCH', 'Watch your six! Bandit on your tail!', dur)
            );
          }
        }
      } else if (jet.deathSpiralActive) {
        jet.updateDeathSpiral(
          dt,
          (pos) => this.particles.spawnSmokePuff(pos, 0.95, 0.72),
          (pos) => {
            this.particles.spawnExplosion(pos, 1.9);
            this.audio.playExplosion(1.0);
          }
        );
      } else {
        jet.mesh.visible = false;
      }
    }
    for (const gt of this.level.groundTargets) {
      if (gt.isAlive) {
        gt.update(
          dt,
          this.player.position,
          (samSite) => {
            this.weapons.spawnSamMissile(samSite, this.player);
            this.hud.pushKillFeed(`[ALERT] ${samSite.name} LAUNCHED SAM!`);
            if (
              this.selectedMissionId === 'mission_02' &&
              !this.l2FrigateRadioPlayed &&
              (samSite.targetType === 'FRIGATE' || samSite.targetType === 'CARRIER_SAM')
            ) {
              this.l2FrigateRadioPlayed = true;
              this.audio.queueAwacsRadio('l2_radio_02', (dur) =>
                this.hud.showRadio(
                  'AWACS SKYWATCH',
                  'Warning. Frigate air defenses are active. Stay low to the water to evade their radar lock.',
                  dur
                )
              );
            }
          },
          (samSite) => {
            if (this.selectedMissionId === 'mission_02') {
              if (!this.l2FrigateRadioPlayed && samSite.targetType === 'FRIGATE') {
                this.l2FrigateRadioPlayed = true;
                this.audio.queueAwacsRadio('l2_radio_02', (dur) =>
                  this.hud.showRadio(
                    'AWACS SKYWATCH',
                    'Warning. Frigate air defenses are active. Stay low to the water to evade their radar lock.',
                    dur
                  )
                );
              }
              if (this.l2SeaSkimBannerCooldown <= 0) {
                this.l2SeaSkimBannerCooldown = 3.2;
                this.hud.showBanner('SEA SKIMMING - RADAR EVADED', 1800);
              }
            }
          }
        );
      } else if (gt.destroyState !== 'gone') {
        gt.updateDestruction(dt, (pos, s) => this.particles.spawnSmokePuff(pos, s, 0.62));
      }
    }

    // Level 02 special mechanics: Sea-Skimming radar lock break (< 60m) + Cloud-Layer lock range reduction (900-1400m)
    if (this.level.seaSkimAltitude !== undefined) {
      const brokeSamLock = this.weapons.breakEnemyLocksBySeaSkimming(
        this.player,
        this.level.seaSkimAltitude
      );
      if (brokeSamLock && this.l2SeaSkimBannerCooldown <= 0) {
        this.l2SeaSkimBannerCooldown = 3.2;
        this.hud.showBanner('SEA SKIMMING - RADAR EVADED', 1800);
      }
    }
    if (this.level.cloudLayerBand) {
      const y = this.player.position.y;
      const inClouds = y >= this.level.cloudLayerBand.minY && y <= this.level.cloudLayerBand.maxY;
      this.weapons.setLockRangeOverride(inClouds ? 1400 : null);
      this.audio.setCloudMuffle(inClouds);
      if (inClouds && !this.l2CloudRadioPlayed && this.mission.elapsedSeconds > 4) {
        this.l2CloudRadioPlayed = true;
        this.hud.showBanner('CLOUD LAYER // LOCK RANGE REDUCED (1400M)', 2400);
        this.audio.queueAwacsRadio('l2_radio_05', (dur) =>
          this.hud.showRadio(
            'AWACS SKYWATCH',
            'Watch your radar in the cloud layer. Visibility and lock-on range are severely reduced.',
            dur
          )
        );
      }
    } else {
      this.audio.setCloudMuffle(false);
    }

    // Level 02 Act 3: Move CVN-01 LEVIATHAN hull (keeping it well inside the central combat zone) & launch escorts every 30s
    if (this.l2CarrierHandle && !this.l2CarrierHandle.sinking) {
      if (this.l2CarrierHandle.hullGroup.position.x > 3200) {
        this.l2CarrierHandle.velocity.set(0, 0, 0);
        this.l2CarrierHandle.bridgeTarget.moveVelocity.set(0, 0, 0);
        this.l2CarrierHandle.samDeckTarget.moveVelocity.set(0, 0, 0);
        this.l2CarrierHandle.flightDeckTarget.moveVelocity.set(0, 0, 0);
      }
      this.l2CarrierHandle.hullGroup.position.addScaledVector(this.l2CarrierHandle.velocity, dt);
      if (this.l2CarrierHandle.flightDeckTarget.isAlive) {
        this.l2EscortSpawnTimer -= dt;
        if (this.l2EscortSpawnTimer <= 0) {
          this.l2EscortSpawnTimer = 30.0;
          const activeEscorts = this.level.enemyJets.filter(
            (j) => j.isAlive && j.name.startsWith('LEVIATHAN ESCORT')
          ).length;
          if (activeEscorts < 2) {
            this.l2EscortCounter++;
            const escort = Level02.spawnCarrierEscort(
              this.level,
              this.assets,
              this.getEnemyAircraftKey(),
              this.l2CarrierHandle.hullGroup.position,
              this.l2EscortCounter
            );
            this.audio.attachEnemyEngineAudio(escort.mesh);
            this.hud.pushKillFeed(`[ALERT] ${escort.name} LAUNCHED FROM CVN-01!`);
          }
        }
      }
    }

    // Weapons & targeting
    if (flightInput.switchWeapon !== 0) {
      const targetSlot = flightInput.switchWeapon === 3 ? undefined : flightInput.switchWeapon;
      const switched = this.weapons.switchWeapon(targetSlot);
      this.hud.showWeaponSwitch(`WEAPON${switched.slot} ${switched.name}`, 1200);
    }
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

    const handleEnemyDestroyed = (enemy: Entity, weaponName: string): void => {
      this.audio.detachEnemyEngineAudio(enemy.mesh);
      this.mission.registerKill(enemy);
      this.hud.flashDestroyed();
      this.hud.pushKillFeed(`[${weaponName}] ${enemy.name} DESTROYED (+${enemy.scoreValue})`);

      // Physical destruction sequence instead of instant disappearance
      if (enemy instanceof EnemyJet) {
        if (weaponName === 'MID-AIR') {
          enemy.mesh.visible = false;
        } else {
          enemy.startDeathSpiral();
        }
      } else if (enemy instanceof GroundTarget) {
        enemy.startDestruction((pos, scale, delaySec) => {
          this.particles.scheduleExplosion(pos, scale, delaySec, () => {
            this.audio.playExplosion(0.82, pos);
          });
        });
      } else {
        enemy.mesh.visible = false;
      }

      if (!this.mission.firstKillAnnounced) {
        this.mission.firstKillAnnounced = true;
      }

      // FUEL_TANK chain-reaction splash damage (150 DMG in 130m radius to nearby ground targets & adjacent fuel tanks!)
      // Also: if ANY ground target explodes within 75m of a FUEL_TANK, ignite that fuel tank too!
      if (enemy instanceof GroundTarget) {
        const isFuel = enemy.splashRadius > 0;
        const radius = isFuel ? Math.max(enemy.splashRadius, 130) : 75;
        const dmg = isFuel ? enemy.splashDamage : 90;
        if (isFuel) {
          this.particles.spawnExplosion(enemy.position, 2.3);
          this.audio.playExplosion(1.05, enemy.position);
        }
        for (const other of this.level.groundTargets) {
          if (!other.isAlive || other.id === enemy.id) continue;
          if (!isFuel && other.targetType !== 'FUEL_TANK') continue;
          if (other.position.distanceTo(enemy.position) <= radius) {
            const chainKilled = other.takeDamage(dmg);
            this.particles.spawnExplosion(other.position, chainKilled ? 1.85 : 1.1);
            this.audio.playExplosion(chainKilled ? 0.9 : 0.6, other.position);
            if (chainKilled) {
              handleEnemyDestroyed(other, 'CHAIN');
            }
          }
        }
        if (isFuel && this.fuelRadioCooldown <= 0) {
          this.fuelRadioCooldown = 14;
          this.audio.queueAwacsRadio('awacs_m01_fuel_depot', (dur) =>
            this.hud.showRadio(
              'AWACS SKYWATCH',
              'Good hit! Fuel depot detonated. Keep clearing the perimeter.',
              dur
            )
          );
        }
      }

      const stillAlive = this.level.enemies.some((e) => e.isAlive);
      if (stillAlive && weaponName !== 'CHAIN') {
        this.audio.playVoice('target_destroyed', 0.9);
      }

      // Level 02: Play radio_03 when all 3 CARGO_SHIP vessels are sunk
      if (
        this.selectedMissionId === 'mission_02' &&
        !this.l2CargoClearedPlayed &&
        enemy instanceof GroundTarget &&
        enemy.targetType === 'CARGO_SHIP'
      ) {
        const remainingCargo = this.level.groundTargets.filter(
          (g) => g.isAlive && g.targetType === 'CARGO_SHIP'
        ).length;
        if (remainingCargo === 0) {
          this.l2CargoClearedPlayed = true;
          this.audio.queueAwacsRadio('l2_radio_03', (dur) =>
            this.hud.showRadio(
              'AWACS SKYWATCH',
              'Cargo fleet neutralized. Good hunting, keep pressure on the escorts.',
              dur
            )
          );
        }
      }
    };

    // Collisions: projectiles, terrain & military structures
    this.collision.resolveProjectiles(
      this.weapons,
      this.player,
      this.level.enemies,
      this.level.terrainObjects,
      this.level.structureColliders,
      this.particles,
      this.audio,
      (enemy, weaponName) => handleEnemyDestroyed(enemy, weaponName),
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
      },
      this.level.getTerrainHeight
    );

    const terrainCheck = this.collision.checkTerrain(
      this.player,
      this.level.terrainObjects,
      this.level.getTerrainHeight
    );
    const hitBuilding = this.collision.checkStructureCollision(
      this.player,
      this.level.structureColliders,
      this.level.groundTargets
    );
    if ((terrainCheck.crashed || hitBuilding) && this.player.isAlive) {
      this.player.takeDamage(this.player.maxHp);
      this.player.mesh.visible = false;
      this.particles.spawnExplosion(this.player.position, 2.4);
      this.audio.playExplosion(1.2, this.player.position);
      this.audio.setPaused(true);
      this.audio.playVoice('aircraft_lost', 0.95);
      this.mission.triggerDefeat();
    }

    // Mid-air aircraft-to-aircraft collisions (sensitive parts destroy both; wingtip-only = scrape damage)
    const airHits = this.collision.checkAircraftCollisions(this.player, this.level.enemyJets, dt);
    for (const hit of airHits) {
      if (hit.a === this.player) {
        if (!this.player.isAlive || !hit.b.isAlive) continue;
        if (hit.severity === 'critical') {
          // Sensitive zone impact -> BOTH aircraft destroyed immediately
          hit.b.takeDamage(hit.b.maxHp);
          this.particles.spawnExplosion(hit.b.position, 2.2);
          this.particles.spawnExplosion(hit.impactPoint, 2.4);
          handleEnemyDestroyed(hit.b, 'MID-AIR');

          this.player.takeDamage(this.player.maxHp);
          this.player.mesh.visible = false;
          this.particles.spawnExplosion(this.player.position, 2.5);
          this.audio.playExplosion(1.25);
          this.hud.showBanner('MID-AIR COLLISION // AIRCRAFT DESTROYED', 2200);
          this.audio.setPaused(true);
          this.audio.playVoice('aircraft_lost', 0.95);
          this.mission.triggerDefeat();
        } else {
          // Glancing wingtip-to-wingtip collision -> heavy structural damage + bounce separation
          const sepDir = new THREE.Vector3().subVectors(this.player.position, hit.b.position);
          if (sepDir.lengthSq() < 0.001) sepDir.set(1, 0.3, 0);
          sepDir.normalize();
          this.player.position.addScaledVector(sepDir, 4.5);
          hit.b.position.addScaledVector(sepDir, -4.5);

          const grazeDamage = 35;
          this.particles.spawnHitSpark(hit.impactPoint);
          this.particles.spawnExplosion(hit.impactPoint, 0.95);
          this.audio.playExplosion(0.75);

          const enemyKilled = hit.b.takeDamage(grazeDamage);
          if (enemyKilled) {
            this.particles.spawnExplosion(hit.b.position, 1.8);
            handleEnemyDestroyed(hit.b, 'COLLISION');
          }

          const playerKilled = this.player.takeDamage(grazeDamage);
          if (playerKilled) {
            this.player.mesh.visible = false;
            this.particles.spawnExplosion(this.player.position, 2.4);
            this.audio.playExplosion(1.2);
            this.hud.showBanner('MID-AIR COLLISION // AIRCRAFT DESTROYED', 2200);
            this.audio.setPaused(true);
            this.audio.playVoice('aircraft_lost', 0.95);
            this.mission.triggerDefeat();
          } else {
            this.hud.showBanner(`WARNING // WINGTIP COLLISION -${grazeDamage}%`, 1500);
            this.audio.playVoice('aircraft_damaged', 0.92);
          }
        }
      } else {
        // Enemy vs Enemy critical mid-air collision -> both destroyed
        if (!hit.a.isAlive || !hit.b.isAlive) continue;
        this.particles.spawnExplosion(hit.impactPoint, 2.2);
        this.audio.playExplosion(0.9);
        hit.a.takeDamage(hit.a.maxHp);
        hit.b.takeDamage(hit.b.maxHp);
        handleEnemyDestroyed(hit.a, 'MID-AIR');
        handleEnemyDestroyed(hit.b, 'MID-AIR');
      }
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

    // Mission progression (3-phase state machine + low-altitude bonus) & HUD
    const tel = this.player.getTelemetry();
    const { stats, phaseChangedTo, victoryTriggered } = this.mission.update(
      dt,
      this.level.enemies,
      terrainCheck.agl,
      tel.speedKnots
    );

    if (phaseChangedTo === 'AIR_INTERCEPT') {
      const wave2 = Level01.spawnPhase2AirIntercept(
        this.level,
        this.assets,
        this.getEnemyAircraftKey(),
        this.player.position
      );
      for (const jet of wave2) {
        this.audio.attachEnemyEngineAudio(jet.mesh);
      }
      this.audio.playMenuConfirm();
      this.hud.showBanner('MISSION UPDATED // INTERCEPT BANDITS', 2800);
      this.audio.queueAwacsRadio('awacs_m01_ground_clear', (dur) =>
        this.hud.showRadio('AWACS SKYWATCH', 'Ground defenses neutralized. Nice work out there.', dur)
      );
      this.audio.queueAwacsRadio('awacs_m01_phase2_fighters', (dur) =>
        this.hud.showRadio(
          'AWACS SKYWATCH',
          'Attention! Mission update! Multiple enemy fighters inbound from the north. Intercept and destroy.',
          dur
        )
      );
    } else if (phaseChangedTo === 'FINAL_TARGET') {
      const wave3 = Level01.spawnPhase3FinalTarget(
        this.level,
        this.assets,
        this.getEnemyAircraftKey(),
        this.player.position
      );
      for (const jet of wave3) {
        this.audio.attachEnemyEngineAudio(jet.mesh);
      }
      this.audio.playMenuConfirm();
      this.hud.showBanner('MISSION UPDATED // DESTROY ALPHA-1', 2800);
      this.audio.queueAwacsRadio('awacs_m01_fighters_down', (dur) =>
        this.hud.showRadio('AWACS SKYWATCH', 'All enemy fighters down. Airspace is temporarily clear.', dur)
      );
      this.audio.queueAwacsRadio('awacs_m01_phase3_bomber', (dur) =>
        this.hud.showRadio(
          'AWACS SKYWATCH',
          'Warning! Heavy bomber detected entering the combat zone. Take it down before it escapes!',
          dur
        )
      );
    } else if (phaseChangedTo === 'CLOUD_DOGFIGHT') {
      const vipers = Level02.spawnAct2CloudDogfight(
        this.level,
        this.assets,
        this.getEnemyAircraftKey(),
        this.player.position
      );
      for (const jet of vipers) {
        this.audio.attachEnemyEngineAudio(jet.mesh);
      }
      this.audio.playMenuConfirm();
      this.hud.showBanner('<< MISSION UPDATED >>', 2800);
      this.audio.queueAwacsRadio('l2_radio_04', (dur) =>
        this.hud.showRadio(
          'AWACS SKYWATCH',
          'Attention! Mission update. Enemy carrier group detected ahead, and hostile fighters are scrambling through the clouds.',
          dur
        )
      );
    } else if (phaseChangedTo === 'CARRIER_STRIKE') {
      this.l2CarrierHandle = Level02.spawnAct3CarrierStrike(
        this.level,
        this.assets,
        this.player.position
      );
      this.l2EscortSpawnTimer = 14.0;
      this.l2EscortCounter = 0;
      this.audio.playMenuConfirm();
      this.audio.crossfadeMusic(LEVEL02_MUSIC_CLIMAX, 2.5);
      this.hud.showBanner('<< MISSION UPDATED >> // CVN-01 LEVIATHAN', 3000);
      this.audio.queueAwacsRadio('l2_radio_06', (dur) =>
        this.hud.showRadio(
          'AWACS SKYWATCH',
          'The flagship carrier Leviathan is launching reinforcements. Destroy its flight deck and command bridge!',
          dur
        )
      );
    }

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

    if (victoryTriggered) {
      this.victoryStats = stats;
      this.menu.refreshMissionBadges(
        this.mission.isMissionCleared('mission_01'),
        this.mission.isMissionCleared('mission_02')
      );
      if (this.selectedMissionId === 'mission_01') {
        // Trigger 1.5s dramatic slow-motion (0.35x) on final ALPHA-1 kill + AWACS Skywatch victory radio!
        this.victorySlowMoTimer = 1.5;
        this.audio.queueAwacsRadio(
          'awacs_m01_victory',
          (dur) =>
            this.hud.showRadio(
              'AWACS SKYWATCH',
              'Direct hit! Heavy bomber destroyed! All objectives complete. Return to base, pilot.',
              dur
            ),
          true
        );
      } else if (this.selectedMissionId === 'mission_02') {
        // Trigger 1.5s slow-motion (0.35x) + sequential deck explosions + sinking carrier + radio_07
        this.victorySlowMoTimer = 1.5;
        if (this.l2CarrierHandle) {
          this.l2CarrierHandle.sinking = true;
          this.l2CarrierHandle.sinkElapsed = 0;
          this.l2CarrierHandle.explosionTimer = 0;
        }
        this.hud.showBanner('MISSION ACCOMPLISHED', 3200);
        this.audio.queueAwacsRadio(
          'l2_radio_07',
          (dur) =>
            this.hud.showRadio(
              'AWACS SKYWATCH',
              'Enemy carrier is going down! All naval threats eliminated. Return to base.',
              dur
            ),
          true
        );
      } else {
        this.audio.playVoice('mission_accomplished', 0.95);
        this.audio.setPaused(true);
        this.hud.setVisible(false);
        this.cinematicOverlay?.classList.remove('hidden');
        this.victoryTimer = 0;
        this.victoryDebriefShown = false;
        this.victoryStartCamOffset.subVectors(this.camera.position, this.player.position);
      }
    } else if (this.mission.state === 'defeat') {
      this.audio.setPaused(true);
      this.input.setFlightActive(false);
      this.menu.syncState(this.mission.state, stats);
    }
  }

  private updateCarrierSinking(dt: number): void {
    const carrier = this.l2CarrierHandle;
    if (!carrier || !carrier.sinking) return;

    carrier.sinkElapsed += dt;
    carrier.explosionTimer -= dt;

    // Gradual list (roll + pitch) and sinking into the ocean
    carrier.hullGroup.rotation.x = Math.min(0.32, carrier.sinkElapsed * 0.045);
    carrier.hullGroup.rotation.z = Math.min(0.18, carrier.sinkElapsed * 0.028);
    carrier.hullGroup.position.y -= dt * 3.8;

    // Sequential explosions marching along the carrier flight deck
    if (carrier.explosionTimer <= 0 && carrier.sinkElapsed < 6.5) {
      carrier.explosionTimer = 0.32;
      const offsetX = (Math.random() - 0.5) * 230;
      const offsetZ = (Math.random() - 0.5) * 42;
      const boomPos = carrier.hullGroup.position
        .clone()
        .add(new THREE.Vector3(offsetX, 18 + Math.random() * 14, offsetZ));
      this.particles.spawnExplosion(boomPos, 2.2 + Math.random() * 0.9);
      this.audio.playExplosion(0.95, boomPos);
    }
  }

  private updateVictoryCinematic(dt: number): void {
    this.victoryTimer += dt;
    this.particles.update(dt);
    this.weapons.update(dt);
    this.level.updateEnvironment?.(dt, this.mission.elapsedSeconds + this.victoryTimer);
    this.updateCarrierSinking(dt);

    // Smooth autopilot victory cruise: gently level wings, slight heroic climb & live afterburner plume
    this.player.spinPropellers(dt, 0.86);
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
      this.input.setFlightActive(false);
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
