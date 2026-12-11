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
  private level!: LevelData;
  private readonly hangarGroup = new THREE.Group();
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
    this.gradingPass = new ShaderPass(AC7ColorGradingShader);
    this.composer.addPass(this.gradingPass);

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
        this.audio.playMenuConfirm();
      },
      onMusicVolumeChange: (vol) => this.audio.setMusicVolume(vol),
      onMusicMuteToggle: () => this.audio.toggleMusicMute(),
      onMenuMove: () => this.audio.playMenuMove(),
      onMenuConfirm: () => this.audio.playMenuConfirm(),
      onMenuBack: () => this.audio.playMenuBack(),
      onMenuLaunch: () => this.audio.playMenuLaunch(),
      onMenuLocked: () => this.audio.playMenuLocked(),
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

    this.buildHangarEnvironment();
    this.scene.add(this.hangarGroup);

    this.spawnPlayerAircraft();
    this.loadLevel();
    this.mission.reset(false);
    this.enterHangarMode();
    this.hud.setVisible(false);
    this.menu.setLoadingState(false);
    this.menu.syncState(this.mission.state);
    this.audio.setMusicMode('menu');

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

    // Neutral, even hangar floodlighting (grey stage) so only the UI carries saturated blue
    const hemi = new THREE.HemisphereLight(0xc9ccd0, 0x26282a, 0.95);
    this.hangarGroup.add(hemi);

    // Broad overhead floodlight to reveal the concrete texture across the whole floor
    const flood = new THREE.DirectionalLight(0xeceae4, 0.9);
    flood.position.set(6, 30, 14);
    flood.target.position.set(0, 0, 0);
    this.hangarGroup.add(flood, flood.target);

    // Focused overhead-front SpotLight (penumbra 0.75) giving a soft pool on the aircraft, never blown-out
    const heroSpot = new THREE.SpotLight(0xf6f5f0, 210, 80, Math.PI / 5.0, 0.75, 1.45);
    heroSpot.position.set(4.5, 19.5, 11.5);
    heroSpot.target.position.set(0, 2.5, 0.2);
    this.hangarGroup.add(heroSpot, heroSpot.target);

    // Gentle neutral front accent for metallic aircraft/missile details
    const frontFill = new THREE.PointLight(0xf4f2ec, 22, 38, 1.55);
    frontFill.position.set(9.5, 4.8, 10.5);
    this.hangarGroup.add(frontFill);

    // Soft neutral rim light from behind-left to separate the silhouette from the floor
    const backRim = new THREE.PointLight(0xdfe3e8, 40, 52, 1.45);
    backRim.position.set(-12, 7.2, -11);
    this.hangarGroup.add(backRim);
  }

  private setColorGradingMode(mode: 'hangar' | 'flight'): void {
    const u = this.gradingPass.uniforms;
    if (mode === 'hangar') {
      // Strongly desaturated, neutral grey stage: the saturated blue UI becomes the only color accent
      u.uSaturation.value = 0.42;
      (u.uShadowTint.value as THREE.Color).set('#1a1c1e');
      (u.uHighlightTint.value as THREE.Color).set('#f4f6f8');
    } else {
      u.uSaturation.value = 0.88;
      (u.uShadowTint.value as THREE.Color).set('#101E2E');
      (u.uHighlightTint.value as THREE.Color).set('#FFF4E0');
    }
  }

  private enterHangarMode(): void {
    this.hangarGroup.visible = true;
    if (this.level) this.level.levelGroup.visible = false;
    this.scene.background = new THREE.Color(0x1c1e20);
    this.scene.fog = new THREE.FogExp2(0x1c1e20, 0.016);
    this.renderer.toneMappingExposure = 0.8;
    this.setColorGradingMode('hangar');
    this.player.reset(new THREE.Vector3(0, 2.55, 0));
    this.player.mesh.visible = true;
    this.audio.setPaused(true);
  }

  private enterFlightMode(): void {
    this.hangarGroup.visible = false;
    if (this.level) this.level.levelGroup.visible = true;
    this.scene.background = null;
    this.scene.fog = new THREE.FogExp2(0x7c9cb8, 0.000082);
    this.renderer.toneMappingExposure = 0.78;
    this.setColorGradingMode('flight');
    this.player.reset(this.level.playerStart);
    this.player.mesh.visible = true;
    this.player.updateChaseCamera(this.camera, 1);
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
    if (this.mission.state === 'briefing') {
      this.enterHangarMode();
    }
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
    this.enterFlightMode();
    this.audio.beginSortieFadeIn(2.4);
    this.audio.setPaused(false);
    this.audio.setMusicMode('gameplay');
    this.mission.startMission();
    this.hud.setVisible(true);
    this.menu.syncState(this.mission.state);
    this.hud.showBanner('OPERATION HORIZON // ENGAGE ALL TARGETS', 2400);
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
    this.enterFlightMode();
    this.audio.beginSortieFadeIn(2.0);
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
      // Elevated 3/4 front camera looking down so the grey concrete floor becomes the backdrop (AC7 style)
      const sway = Math.sin(now * 0.00024) * 0.22;
      const baseAngle = 0.58 + sway; // ~33 deg off the nose (+Z)
      const dist = 17.2;
      this.camera.position.set(
        Math.sin(baseAngle) * dist,
        6.8 + Math.sin(now * 0.00018) * 0.3,
        Math.cos(baseAngle) * dist
      );
      this.camera.up.set(0, 1, 0);
      // Look target offset to the camera's right & lower so the aircraft sits up-left, clear of the spec panels
      this.camera.lookAt(2.3, 1.7, -0.9);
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
