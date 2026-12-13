import * as THREE from 'three';

const resolveAssetUrl = (path: string): string =>
  `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`;

export type AwacsVoiceKey =
  | 'awacs_m01_intro'
  | 'awacs_m01_fuel_depot'
  | 'awacs_m01_ground_clear'
  | 'awacs_m01_phase2_fighters'
  | 'awacs_m01_watch_six'
  | 'awacs_m01_fighters_down'
  | 'awacs_m01_phase3_bomber'
  | 'awacs_m01_victory'
  | 'l2_radio_01'
  | 'l2_radio_02'
  | 'l2_radio_03'
  | 'l2_radio_04'
  | 'l2_radio_05'
  | 'l2_radio_06'
  | 'l2_radio_07';

type CockpitVoiceKey =
  | 'pull_up'
  | 'missile_alert'
  | 'target_locked'
  | 'shoot'
  | 'aircraft_damaged'
  | 'target_destroyed'
  | 'mission_accomplished'
  | 'aircraft_lost';

export class AudioManager {
  public readonly listener = new THREE.AudioListener();

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private alertBusGain: GainNode | null = null;

  // Sampled engine loops: 2-layer real jet turbine (idle whine + afterburner roar) + legacy prop for enemies
  private engineBuffer: AudioBuffer | null = null;
  private jetIdleBuffer: AudioBuffer | null = null;
  private jetAfterburnerBuffer: AudioBuffer | null = null;
  private jetStartupBuffer: AudioBuffer | null = null;
  private engineSource: AudioBufferSourceNode | null = null;
  private jetIdleSource: AudioBufferSourceNode | null = null;
  private jetIdleGain: GainNode | null = null;
  private jetAfterburnerSource: AudioBufferSourceNode | null = null;
  private jetAfterburnerGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;

  // Fallback synth oscillator until engine_loop.ogg decodes
  private fallbackOsc: OscillatorNode | null = null;
  private fallbackGain: GainNode | null = null;

  // Weapon & loop SFX buffers
  private cannonBuffer: AudioBuffer | null = null;
  private cannonSource: AudioBufferSourceNode | null = null;
  private cannonGain: GainNode | null = null;
  private missileLaunchBuffer: AudioBuffer | null = null;
  private explosionBuffer: AudioBuffer | null = null;
  private stallAlertBuffer: AudioBuffer | null = null;
  private stallAlertSource: AudioBufferSourceNode | null = null;
  private stallAlertGain: GainNode | null = null;
  private lockToneBuffer: AudioBuffer | null = null;
  private lockToneSource: AudioBufferSourceNode | null = null;
  private lockToneGain: GainNode | null = null;

  // New cockpit radio voice buffers (8 processed OGG clips)
  private readonly voiceBuffers = new Map<CockpitVoiceKey, AudioBuffer>();
  // Dedicated AWACS Skywatch mission radio buffers & sequential queue
  private readonly awacsBuffers = new Map<AwacsVoiceKey, AudioBuffer>();
  private awacsQueue: Array<{ key: AwacsVoiceKey; onStart?: (durationMs: number) => void }> = [];
  private activeAwacsSource: AudioBufferSourceNode | null = null;
  private awacsQueueTimer: number | null = null;

  // Single-channel priority voice system (Ace Combat "Betty" avionics style)
  private activeVoiceSource: AudioBufferSourceNode | null = null;
  private activeVoicePriority = 0;
  private activeVoiceEndTime = 0;

  // 3D positional audio on enemy aircraft
  private readonly enemyPositionalAudios = new Map<THREE.Object3D, THREE.PositionalAudio>();
  private readonly pendingEnemyMeshes = new Set<THREE.Object3D>();

  // Background Music (streaming HTMLAudioElements routed through Web Audio lowpass filter + smooth crossfade)
  private readonly musicTracks = new Map<string, HTMLAudioElement>();
  private readonly connectedMusicElements = new WeakSet<HTMLAudioElement>();
  private musicFilter: BiquadFilterNode | null = null;
  private cloudMuffleActive = false;
  private activeMusicTrack: HTMLAudioElement | null = null;
  private activeMusicUrl = '';
  private outgoingMusicTrack: HTMLAudioElement | null = null;
  private crossfadeRafId: number | null = null;
  private crossfadeIncomingWeight = 1.0;
  private crossfadeOutgoingWeight = 0.0;
  private currentMusicMode: 'menu' | 'gameplay' | 'gameplay_l2' | 'none' = 'none';
  private musicVolume = 0.32;
  private musicMuted = false;
  private musicDuckFactor = 1.0;

  private buffersLoading = false;
  private isPausedState = true;
  private muted = false;
  private sortieFadeProgress = 1;
  private sortieFadeDuration = 2.4;

  // Per-event cooldowns so callouts never spam
  private readonly voiceCooldowns = new Map<CockpitVoiceKey, number>();
  private missileBeepCooldown = 0;
  private wasLocked = false;
  private lockedHoldTime = 0;
  private shootSpokenForLock = false;

  constructor() {
    // Pre-create core BGM elements
    this.getOrCreateMusicTrack('/audio/music/hangar_telemetry.mp3', 'auto');
    this.getOrCreateMusicTrack('/audio/music/aerial_lockdown.mp3', 'auto');
    this.getOrCreateMusicTrack('/audio/music/mission02_tension.ogg', 'metadata');
    this.getOrCreateMusicTrack('/audio/music/mission02_climax.ogg', 'metadata');

    try {
      const savedVol = localStorage.getItem('aceweb_bgm_vol');
      if (savedVol !== null) {
        const parsed = Number(savedVol);
        if (!Number.isNaN(parsed)) this.musicVolume = THREE.MathUtils.clamp(parsed, 0, 1);
      }
      this.musicMuted = localStorage.getItem('aceweb_bgm_muted') === '1';
    } catch {
      // ignore storage restrictions
    }

    // Unlock menu BGM on first user gesture anywhere in the window
    const unlockOnce = (): void => {
      if (this.currentMusicMode !== 'none') {
        this.applyMusicPlayback();
      }
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce, { passive: true });
  }

  public getMusicSettings(): { volume: number; muted: boolean } {
    return { volume: this.musicVolume, muted: this.musicMuted };
  }

  public setMusicVolume(vol: number): void {
    this.musicVolume = THREE.MathUtils.clamp(vol, 0, 1);
    if (this.musicVolume > 0 && this.musicMuted) {
      this.musicMuted = false;
    }
    try {
      localStorage.setItem('aceweb_bgm_vol', String(this.musicVolume));
      localStorage.setItem('aceweb_bgm_muted', this.musicMuted ? '1' : '0');
    } catch {
      // ignore
    }
    this.applyMusicVolumes();
  }

  public setMusicMuted(muted: boolean): void {
    this.musicMuted = muted;
    try {
      localStorage.setItem('aceweb_bgm_muted', this.musicMuted ? '1' : '0');
    } catch {
      // ignore
    }
    this.applyMusicPlayback();
  }

  public toggleMusicMute(): boolean {
    this.setMusicMuted(!this.musicMuted);
    return this.musicMuted;
  }

  private getOrCreateMusicTrack(
    trackUrl: string,
    preload: 'none' | 'metadata' | 'auto' = 'auto'
  ): HTMLAudioElement {
    const resolved = resolveAssetUrl(trackUrl);
    let el = this.musicTracks.get(resolved);
    if (!el) {
      el = new Audio();
      el.crossOrigin = 'anonymous';
      el.loop = true;
      el.preload = preload;
      el.volume = 0;
      el.src = resolved;
      this.musicTracks.set(resolved, el);
    }
    this.connectMusicElementToFilter(el);
    return el;
  }

  private connectMusicElementToFilter(el: HTMLAudioElement): void {
    if (!this.ctx || !this.musicFilter || this.connectedMusicElements.has(el)) return;
    try {
      const srcNode = this.ctx.createMediaElementSource(el);
      srcNode.connect(this.musicFilter);
      this.connectedMusicElements.add(el);
    } catch {
      // Element already connected or unsupported; direct HTMLAudioElement output still plays
    }
  }

  /**
   * Acoustic cloud-immersion filter: muffles background music smoothly to 800Hz
   * when inside the cloud layer and opens back up to 20000Hz in clear air.
   */
  public setCloudMuffle(active: boolean): void {
    if (this.cloudMuffleActive === active) return;
    this.cloudMuffleActive = active;
    if (!this.ctx || !this.musicFilter) return;
    const now = this.ctx.currentTime;
    this.musicFilter.frequency.setTargetAtTime(active ? 800 : 20000, now, 0.25);
  }

  /**
   * Smoothly crossfades from the currently playing music track to `newTrackUrl` over `duration` seconds.
   * If `newTrackUrl` is already playing, the call is ignored so the loop never restarts.
   */
  public crossfadeMusic(newTrackUrl: string, duration = 2.5): void {
    const resolved = resolveAssetUrl(newTrackUrl);
    if (
      resolved === this.activeMusicUrl &&
      this.activeMusicTrack &&
      !this.activeMusicTrack.paused
    ) {
      return;
    }

    const incoming = this.getOrCreateMusicTrack(newTrackUrl, 'auto');
    const prevOutgoing = this.outgoingMusicTrack;
    if (prevOutgoing && prevOutgoing !== incoming && prevOutgoing !== this.activeMusicTrack) {
      prevOutgoing.volume = 0;
      prevOutgoing.pause();
    }

    if (this.crossfadeRafId !== null) {
      cancelAnimationFrame(this.crossfadeRafId);
      this.crossfadeRafId = null;
    }

    const outgoing = this.activeMusicTrack && this.activeMusicTrack !== incoming ? this.activeMusicTrack : null;
    this.outgoingMusicTrack = outgoing;
    this.activeMusicTrack = incoming;
    this.activeMusicUrl = resolved;

    incoming.currentTime = 0;
    incoming.volume = 0;
    this.crossfadeIncomingWeight = duration <= 0.05 ? 1.0 : 0.0;
    this.crossfadeOutgoingWeight = outgoing && duration > 0.05 ? 1.0 : 0.0;

    if (!this.musicMuted) {
      incoming.play().catch(() => {
        // Browser autoplay policy will resume on next user gesture
      });
    }

    if (duration <= 0.05 || !outgoing) {
      if (outgoing) {
        outgoing.volume = 0;
        outgoing.pause();
      }
      this.outgoingMusicTrack = null;
      this.crossfadeIncomingWeight = 1.0;
      this.crossfadeOutgoingWeight = 0.0;
      this.applyMusicVolumes();
      return;
    }

    const startTime = performance.now();
    const durationMs = duration * 1000;
    const step = (now: number): void => {
      const t = THREE.MathUtils.clamp((now - startTime) / durationMs, 0, 1);
      // Equal-power-like smoothstep crossfade
      const smooth = t * t * (3 - 2 * t);
      this.crossfadeIncomingWeight = smooth;
      this.crossfadeOutgoingWeight = 1 - smooth;
      this.applyMusicVolumes();

      if (t < 1) {
        this.crossfadeRafId = requestAnimationFrame(step);
      } else {
        this.crossfadeRafId = null;
        if (this.outgoingMusicTrack) {
          this.outgoingMusicTrack.volume = 0;
          this.outgoingMusicTrack.pause();
          this.outgoingMusicTrack = null;
        }
        this.crossfadeIncomingWeight = 1.0;
        this.crossfadeOutgoingWeight = 0.0;
        this.applyMusicVolumes();
      }
    };
    this.crossfadeRafId = requestAnimationFrame(step);
  }

  public setMusicMode(mode: 'menu' | 'gameplay' | 'gameplay_l2' | 'none'): void {
    const changed = this.currentMusicMode !== mode;
    this.currentMusicMode = mode;

    if (mode === 'menu' || mode === 'none') {
      this.musicDuckFactor = 1.0;
      this.setCloudMuffle(false);
    }

    if (mode === 'none') {
      this.stopAllMusic();
      return;
    }

    const trackUrl =
      mode === 'menu'
        ? '/audio/music/hangar_telemetry.mp3'
        : mode === 'gameplay_l2'
          ? '/audio/music/mission02_tension.ogg'
          : '/audio/music/aerial_lockdown.mp3';

    const resolved = resolveAssetUrl(trackUrl);
    if (changed || this.activeMusicUrl !== resolved) {
      this.crossfadeMusic(trackUrl, mode === 'menu' ? 0.6 : 0.0);
    } else {
      this.applyMusicPlayback();
    }
  }

  private stopAllMusic(): void {
    if (this.crossfadeRafId !== null) {
      cancelAnimationFrame(this.crossfadeRafId);
      this.crossfadeRafId = null;
    }
    for (const track of this.musicTracks.values()) {
      track.volume = 0;
      if (!track.paused) track.pause();
    }
    this.activeMusicTrack = null;
    this.outgoingMusicTrack = null;
    this.activeMusicUrl = '';
  }

  private applyMusicPlayback(): void {
    const targetTrack = this.activeMusicTrack;
    for (const track of this.musicTracks.values()) {
      if (track !== targetTrack && track !== this.outgoingMusicTrack && !track.paused) {
        track.volume = 0;
        track.pause();
      }
    }

    if (!targetTrack || this.musicMuted) {
      if (targetTrack && !targetTrack.paused) targetTrack.pause();
      if (this.outgoingMusicTrack && !this.outgoingMusicTrack.paused) this.outgoingMusicTrack.pause();
      return;
    }

    this.applyMusicVolumes();
    if (targetTrack.paused) {
      targetTrack.play().catch(() => {
        // Browser autoplay policy will resume on next user gesture
      });
    }
  }

  private getSortieFadeFactor(): number {
    const x = THREE.MathUtils.clamp(this.sortieFadeProgress, 0, 1);
    // Smoothstep S-curve for an organic, click-free audio fade-in
    return x * x * (3 - 2 * x);
  }

  public beginSortieFadeIn(durationSec = 2.4): void {
    this.sortieFadeProgress = 0;
    this.sortieFadeDuration = Math.max(0.2, durationSec);
    if (this.ctx && this.engineGain) {
      const now = this.ctx.currentTime;
      this.engineGain.gain.cancelScheduledValues(now);
      this.engineGain.gain.setValueAtTime(0, now);
    }
    // Play subtle jet turbine spool-up on sortie launch
    if (this.ctx && this.masterGain && this.jetStartupBuffer && !this.muted) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.jetStartupBuffer;
      const g = this.ctx.createGain();
      g.gain.value = 0.24;
      src.connect(g);
      g.connect(this.masterGain);
      src.start(this.ctx.currentTime);
    }
    for (const posAudio of this.enemyPositionalAudios.values()) {
      posAudio.setVolume(0);
    }
    this.applyMusicVolumes();
  }

  private applyMusicVolumes(): void {
    const effective = this.musicMuted ? 0 : this.musicVolume * this.musicDuckFactor;
    const modeEff =
      this.currentMusicMode === 'menu' ? effective : effective * this.getSortieFadeFactor();
    if (this.activeMusicTrack) {
      this.activeMusicTrack.volume = THREE.MathUtils.clamp(
        modeEff * this.crossfadeIncomingWeight,
        0,
        1
      );
    }
    if (this.outgoingMusicTrack) {
      this.outgoingMusicTrack.volume = THREE.MathUtils.clamp(
        modeEff * this.crossfadeOutgoingWeight,
        0,
        1
      );
    }
  }

  public init(): void {
    this.ctx = this.listener.context as AudioContext;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    if (!this.musicFilter) {
      this.musicFilter = this.ctx.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = this.cloudMuffleActive ? 800 : 20000;
      this.musicFilter.Q.value = 0.7;
      this.musicFilter.connect(this.ctx.destination);
      for (const track of this.musicTracks.values()) {
        this.connectMusicElementToFilter(track);
      }
    }

    if (!this.masterGain) {
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.42;
      this.masterGain.connect(this.ctx.destination);

      // Dedicated loud alert bus so missile RWR beeps & critical warnings cut cleanly over engine/music
      this.alertBusGain = this.ctx.createGain();
      this.alertBusGain.gain.value = 0.85;
      this.alertBusGain.connect(this.ctx.destination);

      this.setupEngineChain();
    }

    if (!this.buffersLoading && (!this.engineBuffer || !this.lockToneBuffer)) {
      void this.loadAudioBuffers();
    }
  }

  private setupEngineChain(): void {
    if (!this.ctx || !this.masterGain) return;

    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 800;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0;

    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);

    this.fallbackGain = this.ctx.createGain();
    this.fallbackGain.gain.value = 0.14;
    this.fallbackOsc = this.ctx.createOscillator();
    this.fallbackOsc.type = 'sawtooth';
    this.fallbackOsc.frequency.value = 68;
    this.fallbackOsc.connect(this.fallbackGain);
    this.fallbackGain.connect(this.engineFilter);
    this.fallbackOsc.start();
  }

  private startSampledEngineLoop(): void {
    if (!this.ctx || !this.engineFilter) return;

    const hasJetLayers = Boolean(this.jetIdleBuffer && this.jetAfterburnerBuffer);
    if (!hasJetLayers && !this.engineBuffer) return;

    if (this.fallbackOsc) {
      try {
        this.fallbackOsc.stop();
        this.fallbackOsc.disconnect();
      } catch {
        // ignore
      }
      this.fallbackOsc = null;
    }
    if (this.fallbackGain) {
      this.fallbackGain.disconnect();
      this.fallbackGain = null;
    }

    // Prefer the 2-layer real fighter jet turbine (idle compressor whine + full-thrust afterburner roar)
    if (hasJetLayers) {
      if (this.jetIdleSource && this.jetAfterburnerSource) return;

      const idleGain = this.ctx.createGain();
      idleGain.gain.value = 0.5;
      const idleSrc = this.ctx.createBufferSource();
      idleSrc.buffer = this.jetIdleBuffer;
      idleSrc.loop = true;
      idleSrc.playbackRate.value = 1.0;
      idleSrc.connect(idleGain);
      idleGain.connect(this.engineFilter);
      idleSrc.start();
      this.jetIdleSource = idleSrc;
      this.jetIdleGain = idleGain;

      const abGain = this.ctx.createGain();
      abGain.gain.value = 0.18;
      const abSrc = this.ctx.createBufferSource();
      abSrc.buffer = this.jetAfterburnerBuffer;
      abSrc.loop = true;
      abSrc.playbackRate.value = 1.0;
      abSrc.connect(abGain);
      abGain.connect(this.engineFilter);
      abSrc.start();
      this.jetAfterburnerSource = abSrc;
      this.jetAfterburnerGain = abGain;
      return;
    }

    if (this.engineSource) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.engineBuffer;
    src.loop = true;
    src.playbackRate.value = 1.0;
    src.connect(this.engineFilter);
    src.start();
    this.engineSource = src;
  }

  private async loadAudioBuffers(): Promise<void> {
    if (!this.ctx || this.buffersLoading) return;
    this.buffersLoading = true;

    const loadOne = async (url: string): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(resolveAssetUrl(url));
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        return await this.ctx!.decodeAudioData(arr);
      } catch (err) {
        console.warn(`[AudioManager] Could not load ${url}:`, err);
        return null;
      }
    };

    const voiceKeys: CockpitVoiceKey[] = [
      'pull_up',
      'missile_alert',
      'target_locked',
      'shoot',
      'aircraft_damaged',
      'target_destroyed',
      'mission_accomplished',
      'aircraft_lost',
    ];

    const awacsKeys: AwacsVoiceKey[] = [
      'awacs_m01_intro',
      'awacs_m01_fuel_depot',
      'awacs_m01_ground_clear',
      'awacs_m01_phase2_fighters',
      'awacs_m01_watch_six',
      'awacs_m01_fighters_down',
      'awacs_m01_phase3_bomber',
      'awacs_m01_victory',
    ];
    const awacsL2Entries: Array<{ key: AwacsVoiceKey; url: string }> = [
      { key: 'l2_radio_01', url: '/audio/levels/level02/radio_01.ogg' },
      { key: 'l2_radio_02', url: '/audio/levels/level02/radio_02.ogg' },
      { key: 'l2_radio_03', url: '/audio/levels/level02/radio_03.ogg' },
      { key: 'l2_radio_04', url: '/audio/levels/level02/radio_04.ogg' },
      { key: 'l2_radio_05', url: '/audio/levels/level02/radio_05.ogg' },
      { key: 'l2_radio_06', url: '/audio/levels/level02/radio_06.ogg' },
      { key: 'l2_radio_07', url: '/audio/levels/level02/radio_07.ogg' },
    ];

    const [
      engineBuf,
      jetIdleBuf,
      jetAbBuf,
      jetStartupBuf,
      cannonBuf,
      launchBuf,
      explosionBuf,
      stallBuf,
      lockToneBuf,
      ...restVoices
    ] = await Promise.all([
      loadOne('/audio/engine_loop.ogg'),
      loadOne('/audio/jet_idle_loop.ogg'),
      loadOne('/audio/jet_afterburner_loop.ogg'),
      loadOne('/audio/jet_startup.ogg'),
      loadOne('/audio/cannon_fire.ogg'),
      loadOne('/audio/missile_fire.ogg'),
      loadOne('/audio/explosion.ogg'),
      loadOne('/audio/stall-alert.mp3'),
      loadOne('/audio/lock_tone.ogg'),
      ...voiceKeys.map((k) => loadOne(`/audio/${k}.ogg`)),
      ...awacsKeys.map((k) => loadOne(`/audio/awacs/${k}.ogg`)),
      ...awacsL2Entries.map((e) => loadOne(e.url)),
    ]);

    this.engineBuffer = engineBuf;
    this.jetIdleBuffer = jetIdleBuf;
    this.jetAfterburnerBuffer = jetAbBuf;
    this.jetStartupBuffer = jetStartupBuf;
    this.cannonBuffer = cannonBuf;
    this.missileLaunchBuffer = launchBuf;
    this.explosionBuffer = explosionBuf;
    this.stallAlertBuffer = stallBuf;
    this.lockToneBuffer = lockToneBuf;

    voiceKeys.forEach((key, idx) => {
      const buf = restVoices[idx];
      if (buf) this.voiceBuffers.set(key, buf);
    });
    awacsKeys.forEach((key, idx) => {
      const buf = restVoices[voiceKeys.length + idx];
      if (buf) this.awacsBuffers.set(key, buf);
    });
    awacsL2Entries.forEach((entry, idx) => {
      const buf = restVoices[voiceKeys.length + awacsKeys.length + idx];
      if (buf) this.awacsBuffers.set(entry.key, buf);
    });

    this.buffersLoading = false;
    if (this.awacsQueue.length > 0 && !this.activeAwacsSource) {
      this.pumpAwacsQueue();
    }

    if (this.jetIdleBuffer || this.engineBuffer) {
      this.startSampledEngineLoop();
      for (const mesh of this.pendingEnemyMeshes) {
        this.attachEnemyEngineAudio(mesh);
      }
      this.pendingEnemyMeshes.clear();
    }
  }

  public attachEnemyEngineAudio(enemyMesh: THREE.Object3D): void {
    if (this.enemyPositionalAudios.has(enemyMesh)) return;
    if (!this.engineBuffer) {
      this.pendingEnemyMeshes.add(enemyMesh);
      return;
    }

    const positional = new THREE.PositionalAudio(this.listener);
    positional.setBuffer(this.engineBuffer);
    positional.setLoop(true);
    positional.setRefDistance(45);
    positional.setRolloffFactor(1.8);
    positional.setMaxDistance(1400);
    positional.setVolume(0.48 * this.getSortieFadeFactor());
    positional.setPlaybackRate(1.08 + Math.random() * 0.14);

    enemyMesh.add(positional);
    if (!this.isPausedState && !this.muted) {
      positional.play();
    }
    this.enemyPositionalAudios.set(enemyMesh, positional);
  }

  public detachEnemyEngineAudio(enemyMesh: THREE.Object3D): void {
    this.pendingEnemyMeshes.delete(enemyMesh);
    const positional = this.enemyPositionalAudios.get(enemyMesh);
    if (!positional) return;
    if (positional.isPlaying) {
      positional.stop();
    }
    enemyMesh.remove(positional);
    positional.disconnect();
    this.enemyPositionalAudios.delete(enemyMesh);
  }

  public clearAllEnemyAudio(): void {
    for (const [mesh] of this.enemyPositionalAudios) {
      this.detachEnemyEngineAudio(mesh);
    }
    this.pendingEnemyMeshes.clear();
  }

  public setPaused(paused: boolean): void {
    this.isPausedState = paused;
    this.musicDuckFactor = paused ? 0.45 : 1.0;
    this.applyMusicVolumes();
    if (!this.ctx || !this.engineGain) return;
    const now = this.ctx.currentTime;

    if (paused) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.setStallAlert(false);
      this.setCannonFiring(false);
      this.setLockToneLoop(false);
      for (const posAudio of this.enemyPositionalAudios.values()) {
        if (posAudio.isPlaying) posAudio.pause();
      }
    } else if (!this.muted) {
      for (const posAudio of this.enemyPositionalAudios.values()) {
        if (!posAudio.isPlaying) posAudio.play();
      }
    }
  }

  private getVoicePriority(key: CockpitVoiceKey): number {
    switch (key) {
      case 'mission_accomplished':
      case 'aircraft_lost':
        return 10;
      case 'missile_alert':
        return 9;
      case 'pull_up':
        return 8;
      case 'aircraft_damaged':
        return 6;
      case 'target_destroyed':
        return 5;
      case 'target_locked':
        return 4;
      case 'shoot':
        return 3;
    }
  }

  private getVoiceCooldownSeconds(key: CockpitVoiceKey): number {
    switch (key) {
      case 'missile_alert':
        return 3.8;
      case 'pull_up':
        return 4.2;
      case 'aircraft_damaged':
        return 4.0;
      case 'target_destroyed':
        return 2.4;
      case 'target_locked':
        return 4.5;
      case 'shoot':
        return 5.0;
      default:
        return 0;
    }
  }

  /**
   * Plays a cockpit voice callout through a single prioritized avionics channel
   * so callouts never talk over each other (Ace Combat style).
   */
  public playVoice(key: CockpitVoiceKey, volume = 0.88): boolean {
    if (!this.ctx || !this.masterGain || this.muted) return false;
    const buf = this.voiceBuffers.get(key);
    if (!buf) return false;

    const now = this.ctx.currentTime;
    const priority = this.getVoicePriority(key);
    const cdLeft = this.voiceCooldowns.get(key) ?? 0;
    if (cdLeft > 0 && priority < 10) return false;

    const isVoiceBusy = this.activeVoiceSource !== null && now < this.activeVoiceEndTime;
    if (isVoiceBusy) {
      // Only interrupt currently playing voice if the new alert has strictly higher priority
      if (priority <= this.activeVoicePriority) {
        return false;
      }
      this.stopActiveVoice();
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain);
    // Route high-priority cockpit warnings through the loud alert bus
    const bus = priority >= 8 && this.alertBusGain ? this.alertBusGain : this.masterGain;
    gain.connect(bus);
    src.start(now);

    this.activeVoiceSource = src;
    this.activeVoicePriority = priority;
    this.activeVoiceEndTime = now + buf.duration + 0.12;
    this.voiceCooldowns.set(key, this.getVoiceCooldownSeconds(key));

    src.onended = () => {
      if (this.activeVoiceSource === src) {
        this.activeVoiceSource = null;
        this.activeVoicePriority = 0;
        this.activeVoiceEndTime = 0;
      }
    };
    return true;
  }

  public queueAwacsRadio(
    key: AwacsVoiceKey,
    onStart?: (durationMs: number) => void,
    interrupt = false
  ): void {
    this.init();
    if (interrupt) {
      this.clearAwacsQueue();
    }
    this.awacsQueue.push({ key, onStart });
    if (!this.activeAwacsSource && this.awacsQueueTimer === null) {
      this.pumpAwacsQueue();
    }
  }

  public clearAwacsQueue(): void {
    this.awacsQueue = [];
    if (this.awacsQueueTimer !== null) {
      window.clearTimeout(this.awacsQueueTimer);
      this.awacsQueueTimer = null;
    }
    if (this.activeAwacsSource) {
      try {
        this.activeAwacsSource.stop();
        this.activeAwacsSource.disconnect();
      } catch {
        // ignore
      }
      this.activeAwacsSource = null;
    }
  }

  private pumpAwacsQueue(): void {
    if (this.activeAwacsSource || this.awacsQueue.length === 0) return;
    if (!this.ctx || !this.alertBusGain || this.muted) {
      this.awacsQueue = [];
      return;
    }

    const next = this.awacsQueue[0];
    const buf = this.awacsBuffers.get(next.key);
    if (!buf) {
      // Wait for buffers if still loading; otherwise show subtitle immediately & skip
      if (this.buffersLoading) return;
      this.awacsQueue.shift();
      next.onStart?.(3500);
      this.awacsQueueTimer = window.setTimeout(() => {
        this.awacsQueueTimer = null;
        this.pumpAwacsQueue();
      }, 3600);
      return;
    }

    this.awacsQueue.shift();
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.86;
    src.connect(gain);
    gain.connect(this.alertBusGain);

    this.activeAwacsSource = src;
    next.onStart?.(Math.ceil(buf.duration * 1000) + 350);
    src.start();

    src.onended = () => {
      if (this.activeAwacsSource === src) {
        this.activeAwacsSource = null;
        this.awacsQueueTimer = window.setTimeout(() => {
          this.awacsQueueTimer = null;
          this.pumpAwacsQueue();
        }, 320);
      }
    };
  }

  private stopActiveVoice(): void {
    if (!this.activeVoiceSource) return;
    try {
      this.activeVoiceSource.stop();
      this.activeVoiceSource.disconnect();
    } catch {
      // ignore
    }
    this.activeVoiceSource = null;
    this.activeVoicePriority = 0;
    this.activeVoiceEndTime = 0;
  }

  private setLockToneLoop(active: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) {
      this.stopLockToneSource();
      return;
    }

    if (active) {
      if (this.lockToneSource) return;
      if (this.lockToneBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.lockToneBuffer;
        src.loop = true;

        const gain = this.ctx.createGain();
        gain.gain.value = 0.24;

        src.connect(gain);
        gain.connect(this.masterGain);
        src.start();

        this.lockToneSource = src;
        this.lockToneGain = gain;
      }
    } else {
      this.stopLockToneSource();
    }
  }

  private stopLockToneSource(): void {
    if (this.lockToneSource) {
      try {
        this.lockToneSource.stop();
        this.lockToneSource.disconnect();
      } catch {
        // ignore
      }
      this.lockToneSource = null;
    }
    if (this.lockToneGain) {
      this.lockToneGain.disconnect();
      this.lockToneGain = null;
    }
  }

  public setStallAlert(active: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) {
      this.stopStallAlertSource();
      return;
    }

    if (active) {
      if (this.stallAlertSource) return;
      if (this.stallAlertBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.stallAlertBuffer;
        src.loop = true;

        const gain = this.ctx.createGain();
        gain.gain.value = 0.72;

        src.connect(gain);
        gain.connect(this.masterGain);
        src.start();

        this.stallAlertSource = src;
        this.stallAlertGain = gain;
      }
    } else {
      this.stopStallAlertSource();
    }
  }

  private stopStallAlertSource(): void {
    if (this.stallAlertSource) {
      try {
        this.stallAlertSource.stop();
        this.stallAlertSource.disconnect();
      } catch {
        // ignore
      }
      this.stallAlertSource = null;
    }
    if (this.stallAlertGain) {
      this.stallAlertGain.disconnect();
      this.stallAlertGain = null;
    }
  }

  public updateEngine(
    throttle: number,
    dt: number,
    isLocked: boolean,
    isPullUp: boolean,
    nearestMissileDist: number | null,
    isStalling: boolean
  ): void {
    if (!this.ctx || !this.engineGain || !this.engineFilter || this.muted) {
      return;
    }

    const now = this.ctx.currentTime;
    const t = THREE.MathUtils.clamp(throttle, 0, 1);
    const isMissileIncoming = nearestMissileDist !== null;

    // Smooth sortie fade-in so engines, enemy positional audio & BGM ramp in organically
    if (this.sortieFadeProgress < 1) {
      this.sortieFadeProgress = Math.min(1, this.sortieFadeProgress + dt / this.sortieFadeDuration);
      const fade = this.getSortieFadeFactor();
      for (const posAudio of this.enemyPositionalAudios.values()) {
        posAudio.setVolume(0.48 * fade);
      }
      this.applyMusicVolumes();
    }
    const fade = this.getSortieFadeFactor();

    // 2-Layer Real Fighter Jet Turbine modulation (present AC7 turbine hum/whine even at low speed + roaring afterburner)
    if (this.jetIdleSource && this.jetIdleGain && this.jetAfterburnerSource && this.jetAfterburnerGain) {
      const abBoost = THREE.MathUtils.clamp((t - 0.65) / 0.35, 0, 1);
      // Idle/cruise turbine compressor whine stays clearly audible at low speeds and rises in pitch with throttle
      this.jetIdleSource.playbackRate.setTargetAtTime(0.9 + t * 0.42, now, 0.09);
      this.jetIdleGain.gain.setTargetAtTime(0.88 - abBoost * 0.26, now, 0.1);

      // Jet exhaust roar body is present even at low throttle (0.28) and surges powerfully into full afterburner
      this.jetAfterburnerSource.playbackRate.setTargetAtTime(0.84 + t * 0.36 + abBoost * 0.12, now, 0.09);
      const abLayerGain = 0.28 + Math.pow(t, 1.2) * 0.44 + abBoost * abBoost * 0.42;
      this.jetAfterburnerGain.gain.setTargetAtTime(abLayerGain, now, 0.09);

      // Keep filter open enough at low speed (1850 Hz) so the turbine whine & exhaust body are always clear
      const filterFreq = 1200 + (650 + Math.pow(t, 1.25) * 6200 + abBoost * 4000) * fade;
      this.engineFilter.frequency.setTargetAtTime(filterFreq, now, 0.1);
      this.engineGain.gain.setTargetAtTime((0.42 + t * 0.24 + abBoost * 0.1) * fade, now, 0.1);
    } else {
      // Legacy fallback single-layer pitch & filter
      const dynamicPitch = 0.75 + t * 0.7;
      if (this.engineSource) {
        this.engineSource.playbackRate.setTargetAtTime(dynamicPitch, now, 0.08);
      } else if (this.fallbackOsc) {
        this.fallbackOsc.frequency.setTargetAtTime(58 + t * 95, now, 0.08);
      }

      const filterFreq = 450 + (350 + Math.pow(t, 1.5) * 3200) * fade;
      this.engineFilter.frequency.setTargetAtTime(filterFreq, now, 0.1);
      this.engineGain.gain.setTargetAtTime((0.16 + t * 0.22) * fade, now, 0.1);
    }

    // Tick down per-voice cooldowns
    for (const [k, v] of this.voiceCooldowns.entries()) {
      if (v > 0) this.voiceCooldowns.set(k, Math.max(0, v - dt));
    }
    this.missileBeepCooldown = Math.max(0, this.missileBeepCooldown - dt);

    // Duck lock tone gently while a high-priority cockpit voice is speaking
    const emergencySpeaking =
      this.activeVoiceSource !== null && now < this.activeVoiceEndTime && this.activeVoicePriority >= 8;
    this.setLockToneLoop(isLocked);
    if (this.lockToneGain) {
      this.lockToneGain.gain.setTargetAtTime(emergencySpeaking ? 0.14 : 0.36, now, 0.05);
    }

    // Priority order for continuous hazard alerts:
    // 1. MISSILE ALERT (P9) + loud, unmistakable RWR bi-tone alert accelerating with proximity
    if (isMissileIncoming && nearestMissileDist !== null) {
      this.playVoice('missile_alert', 0.95);
      this.setStallAlert(false);

      // Proximity factor: 0 (1500m away) -> 1 (< 180m imminent impact)
      const closeness = THREE.MathUtils.clamp(1 - (nearestMissileDist - 180) / 1320, 0, 1);
      // Accelerates smoothly from 0.42s (far) down to 0.13s (imminent impact)
      const beepInterval = THREE.MathUtils.lerp(0.42, 0.13, Math.pow(closeness, 1.15));
      if (this.missileBeepCooldown <= 0) {
        this.playMissileRwrBeep(closeness);
        this.missileBeepCooldown = beepInterval;
      }
    } else if (isPullUp) {
      this.missileBeepCooldown = 0;
      this.playVoice('pull_up', 0.92);
      this.setStallAlert(false);
    } else {
      // Stop pull_up warning immediately once the pilot climbs back out of danger
      if (this.activeVoicePriority === 8) {
        this.stopActiveVoice();
      }
      this.missileBeepCooldown = 0;
      this.setStallAlert(isStalling);
    }

    // Lock-on & Shoot voice callouts only fire when no hazard alert is active
    if (isLocked && !isMissileIncoming && !isPullUp && !isStalling) {
      if (!this.wasLocked) {
        this.playVoice('target_locked', 0.82);
        this.lockedHoldTime = 0;
        this.shootSpokenForLock = false;
      }
      this.lockedHoldTime += dt;
      if (!this.shootSpokenForLock && this.lockedHoldTime >= 1.25) {
        if (this.playVoice('shoot', 0.82)) {
          this.shootSpokenForLock = true;
        }
      }
    } else if (!isLocked) {
      this.lockedHoldTime = 0;
      this.shootSpokenForLock = false;
    }
    this.wasLocked = isLocked;
  }

  public setCannonFiring(active: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) {
      this.stopCannonSource();
      return;
    }

    if (active) {
      if (this.cannonSource) return;
      if (this.cannonBuffer) {
        const now = this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = this.cannonBuffer;
        src.loop = true;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.01, now);
        gain.gain.linearRampToValueAtTime(0.62, now + 0.018);

        src.connect(gain);
        gain.connect(this.masterGain);
        src.start();

        this.cannonSource = src;
        this.cannonGain = gain;
      }
    } else {
      this.stopCannonSource();
    }
  }

  private stopCannonSource(): void {
    if (!this.cannonSource) return;
    const src = this.cannonSource;
    const gain = this.cannonGain;
    this.cannonSource = null;
    this.cannonGain = null;

    if (this.ctx && gain) {
      const now = this.ctx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0.001, now + 0.045);
      setTimeout(() => {
        try {
          src.stop();
          src.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      }, 60);
    } else {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
  }

  public playMissileFire(volumeScale = 1.0, speedFactor = 0.5): void {
    if (!this.ctx || !this.masterGain || this.muted) return;

    const sf = THREE.MathUtils.clamp(speedFactor, 0, 1);

    if (this.missileLaunchBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.missileLaunchBuffer;
      // Modulate missile ignition pitch with aircraft speed (0.88 at slow -> 1.32 at max speed)
      src.playbackRate.value = 0.88 + sf * 0.44 + (Math.random() - 0.5) * 0.04;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1800 + sf * 3800;

      const gain = this.ctx.createGain();
      gain.gain.value = (0.78 + sf * 0.18) * volumeScale;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      src.start();
      return;
    }

    const now = this.ctx.currentTime;
    const bufferSize = Math.floor(this.ctx.sampleRate * 0.45);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.45));
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900, now);
    filter.frequency.exponentialRampToValueAtTime(240, now + 0.45);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.42 * volumeScale, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.45);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
  }

  private readonly tmpListenerPos = new THREE.Vector3();

  public playExplosion(intensity = 1, worldPos?: THREE.Vector3): void {
    if (!this.ctx || !this.masterGain || this.muted) return;

    let distGain = 1.0;
    let cutoffHz = 18000;
    if (worldPos) {
      this.listener.getWorldPosition(this.tmpListenerPos);
      const dist = worldPos.distanceTo(this.tmpListenerPos);
      if (dist > 4400) return;
      // Realistic inverse-distance rolloff + atmospheric low-pass thunder filter over long range
      distGain = 1 / (1 + Math.pow(dist / 360, 1.55));
      const farFactor = THREE.MathUtils.clamp((dist - 180) / 2400, 0, 1);
      cutoffHz = THREE.MathUtils.lerp(18000, 380, Math.pow(farFactor, 0.72));
    }

    const finalGain = Math.min(0.95, 0.82 * intensity * distGain);
    if (finalGain < 0.015) return;

    if (this.explosionBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.explosionBuffer;
      src.playbackRate.value = 0.9 + Math.random() * 0.16;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = cutoffHz;

      const gain = this.ctx.createGain();
      gain.gain.value = finalGain;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      src.start();
      return;
    }

    const now = this.ctx.currentTime;
    const duration = 0.75;
    const bufferSize = Math.floor(this.ctx.sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufferSize, 1.6);
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(cutoffHz, 340), now);
    filter.frequency.exponentialRampToValueAtTime(48, now + duration);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.55 * intensity * distGain, now);
    gain.gain.exponentialRampToValueAtTime(0.005, now + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
  }

  public playFlarePop(): void {
    this.playTone(520, 0.06, 'sawtooth', 0.18);
    setTimeout(() => this.playTone(420, 0.06, 'sawtooth', 0.16), 65);
    setTimeout(() => this.playTone(360, 0.08, 'sawtooth', 0.14), 130);
  }

  /**
   * Clean, modern cockpit RWR missile warning pulse:
   * pure sine core + subtle warm fifth harmonic through a smooth lowpass filter —
   * clearly audible and urgent without harsh buzzing overtones.
   */
  private playMissileRwrBeep(closeness: number): void {
    if (!this.ctx || !this.alertBusGain || this.muted) return;
    const now = this.ctx.currentTime;
    const dur = THREE.MathUtils.lerp(0.095, 0.06, closeness);
    const baseFreq = 980 + closeness * 280;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc2.frequency.setValueAtTime(baseFreq * 1.5, now);

    const g1 = this.ctx.createGain();
    const g2 = this.ctx.createGain();
    const peak = 0.25 + closeness * 0.11;

    g1.gain.setValueAtTime(0.001, now);
    g1.gain.linearRampToValueAtTime(peak, now + 0.008);
    g1.gain.setValueAtTime(peak, now + dur * 0.62);
    g1.gain.exponentialRampToValueAtTime(0.001, now + dur);

    g2.gain.setValueAtTime(0.001, now);
    g2.gain.linearRampToValueAtTime(peak * 0.22, now + 0.008);
    g2.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.85);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2200;
    filter.Q.value = 0.7;

    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(filter);
    g2.connect(filter);
    filter.connect(this.alertBusGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + dur + 0.015);
    osc2.stop(now + dur + 0.015);
  }

  private lastMenuMoveMs = 0;
  private lastTelemetryMs = 0;

  /**
   * Subtle high-tech digital telemetry decode burst (AC7 MFD data-scramble sound):
   * 5 ultra-short, soft sine micro-pulses sweeping upward over ~160ms.
   */
  public playMenuTelemetryScramble(): void {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastTelemetryMs < 140) return;
    this.lastTelemetryMs = nowMs;

    const now = this.ctx.currentTime;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1850;
    filter.Q.value = 1.2;
    filter.connect(this.masterGain);

    const freqs = [1180, 1480, 1320, 1760, 2040];
    for (let i = 0; i < freqs.length; i++) {
      const t0 = now + i * 0.032;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], t0);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.055, t0 + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.026);
      osc.connect(gain);
      gain.connect(filter);
      osc.start(t0);
      osc.stop(t0 + 0.03);
    }
  }

  public playMenuMove(): void {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastMenuMoveMs < 35) return;
    this.lastMenuMoveMs = nowMs;

    const now = this.ctx.currentTime;

    // Silky dual-harmonic avionics hover/navigate tick
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(760, now);
    osc1.frequency.exponentialRampToValueAtTime(980, now + 0.022);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(1520, now);
    osc2.frequency.exponentialRampToValueAtTime(1960, now + 0.02);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2600;
    filter.Q.value = 0.8;

    const g1 = this.ctx.createGain();
    g1.gain.setValueAtTime(0.001, now);
    g1.gain.linearRampToValueAtTime(0.11, now + 0.004);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.068);

    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(0.001, now);
    g2.gain.linearRampToValueAtTime(0.032, now + 0.003);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(filter);
    g2.connect(filter);
    filter.connect(this.masterGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.075);
    osc2.stop(now + 0.05);
  }

  public playMenuConfirm(): void {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 3400;
    filter.connect(this.masterGain);

    // Pleasant ascending musical fifth chime (AC7 avionics confirm)
    const notes: Array<[number, number, number, number]> = [
      [660, 0, 0.085, 0.12],
      [990, 0.045, 0.14, 0.13],
      [1320, 0.045, 0.11, 0.035],
    ];
    for (const [freq, delay, dur, vol] of notes) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + delay);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now + delay);
      gain.gain.linearRampToValueAtTime(vol, now + delay + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
      osc.connect(gain);
      gain.connect(filter);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.01);
    }
  }

  public playMenuBack(): void {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const notes: Array<[number, number, number, number]> = [
      [740, 0, 0.06, 0.095],
      [520, 0.042, 0.105, 0.1],
    ];
    for (const [freq, delay, dur, vol] of notes) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + delay);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now + delay);
      gain.gain.linearRampToValueAtTime(vol, now + delay + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.01);
    }
  }

  public playMenuLaunch(): void {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2800, now);
    filter.frequency.exponentialRampToValueAtTime(900, now + 0.35);
    filter.connect(this.masterGain);

    // Resonant avionics sortie-engage chord
    const freqs = [440, 660, 880];
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], now + i * 0.025);
      const gain = this.ctx.createGain();
      const vol = i === 0 ? 0.11 : 0.085;
      gain.gain.setValueAtTime(0.001, now + i * 0.025);
      gain.gain.linearRampToValueAtTime(vol, now + i * 0.025 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc.connect(gain);
      gain.connect(filter);
      osc.start(now + i * 0.025);
      osc.stop(now + 0.38);
    }
  }

  public playMenuLocked(): void {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes: Array<[number, number]> = [
      [220, 0],
      [175, 0.055],
    ];
    for (const [freq, delay] of notes) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + delay);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now + delay);
      gain.gain.linearRampToValueAtTime(0.09, now + delay + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.065);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + delay);
      osc.stop(now + delay + 0.075);
    }
  }

  public playTargetSwitch(): void {
    this.playTone(980, 0.045, 'sine', 0.12);
  }

  public playHitMarker(): void {
    this.playTone(1320, 0.035, 'triangle', 0.15);
  }

  private playTone(freq: number, duration: number, type: OscillatorType, volume: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }
}
