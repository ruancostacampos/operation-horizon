import type { AircraftModelKey } from '../core/AssetManager';
import type { MissionId, MissionState, MissionStats } from '../systems/MissionManager';
import type { MissileLoadoutKey } from '../systems/WeaponSystem';

export interface MenuCallbacks {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onAbortToHangar: () => void;
  onNextMission?: () => void;
  onSelectAircraft: (aircraft: AircraftModelKey) => void;
  onSelectLoadout: (loadout: MissileLoadoutKey) => void;
  onSelectMission?: (missionId: MissionId) => void;
  onSecretUnlock?: () => void;
  onMusicVolumeChange?: (vol: number) => void;
  onMusicMuteToggle?: () => boolean;
  onMenuMove?: () => void;
  onMenuConfirm?: () => void;
  onMenuBack?: () => void;
  onMenuLaunch?: () => void;
  onMenuLocked?: () => void;
  onMenuTelemetry?: () => void;
  onToggleMouseSteer?: () => boolean;
  onToggleFullscreen?: () => void;
}

type StandbySubmenu = 'root' | 'mission' | 'aircraft' | 'weapon' | 'controls';

export class MenuController {
  private readonly overlay: HTMLElement;
  private readonly briefingCard: HTMLElement;
  private readonly pauseCard: HTMLElement;
  private readonly debriefCard: HTMLElement;
  private readonly debriefTag: HTMLElement;
  private readonly debriefTitle: HTMLElement;
  private readonly debriefSummary: HTMLElement;
  private readonly debriefStats: HTMLElement;

  private readonly startBtn: HTMLButtonElement;
  private readonly openMissionBtn: HTMLButtonElement;
  private readonly openAircraftBtn: HTMLButtonElement;
  private readonly openWeaponBtn: HTMLButtonElement;
  private readonly openControlsBtn: HTMLButtonElement;
  private readonly backMissionBtn: HTMLButtonElement;
  private readonly backAircraftBtn: HTMLButtonElement;
  private readonly backWeaponBtn: HTMLButtonElement;
  private readonly backControlsBtn: HTMLButtonElement;
  private readonly mission01Btn: HTMLButtonElement;
  private readonly mission02Btn: HTMLButtonElement;
  private readonly missionDevBtn: HTMLButtonElement;
  private readonly badgeMission01El: HTMLElement;
  private readonly badgeMission02El: HTMLElement;
  private readonly nextDebriefBtn: HTMLButtonElement;
  private readonly summaryMissionEl: HTMLElement;
  private readonly planeA26Btn: HTMLButtonElement;
  private readonly planeSovietBtn: HTMLButtonElement;
  private readonly mslButtons: Record<MissileLoadoutKey, HTMLButtonElement>;

  private readonly sectionTitleEl: HTMLElement;
  private readonly amberMarkerEl: HTMLElement;
  private readonly vignetteEl: HTMLElement;
  private readonly levelRootEl: HTMLElement;
  private readonly levelMissionEl: HTMLElement;
  private readonly levelAircraftEl: HTMLElement;
  private readonly levelWeaponEl: HTMLElement;
  private readonly levelControlsEl: HTMLElement;
  private readonly summaryAircraftEl: HTMLElement;
  private readonly summaryWeaponEl: HTMLElement;

  private readonly planeNameEl: HTMLElement;
  private readonly planeRoleEl: HTMLElement;
  private readonly planeDescEl: HTMLElement;
  private readonly specSpdEl: HTMLElement;
  private readonly specMobEl: HTMLElement;
  private readonly specStbEl: HTMLElement;
  private readonly specA2aEl: HTMLElement;
  private readonly specA2gEl: HTMLElement;
  private readonly specArmEl: HTMLElement;
  private readonly ammoMslEl: HTMLElement;
  private readonly ammoSpwEl: HTMLElement;

  private readonly wpnTitleEl: HTMLElement;
  private readonly wpnRoleEl: HTMLElement;
  private readonly wspecPowEl: HTMLElement;
  private readonly wspecHomEl: HTMLElement;
  private readonly wspecRngEl: HTMLElement;
  private readonly wspecMlkEl: HTMLElement;
  private readonly standbyRightEl: HTMLElement;
  private readonly aircraftSpecColEl: HTMLElement;
  private readonly weaponSpecColEl: HTMLElement;
  private readonly controlsSpecColEl: HTMLElement;
  private readonly ctrlTitleEl: HTMLElement;
  private readonly scrambleTimers = new Map<HTMLElement, number>();
  private readonly onMenuTelemetryCb?: () => void;

  private readonly bgmMuteBtns: HTMLButtonElement[];
  private readonly bgmSliders: HTMLInputElement[];
  private readonly bgmLabels: HTMLElement[];
  private readonly mouseSteerBtns: HTMLButtonElement[];
  private readonly fullscreenBtns: HTMLButtonElement[];

  private secretUnlocked = false;
  private secretClickCount = 0;
  private secretClickTimer: number | null = null;
  private secretKeyBuffer = '';
  private currentState: MissionState = 'briefing';
  private submenu: StandbySubmenu = 'root';
  private focusIndex = 0;
  private selectedAircraft: AircraftModelKey = 'douglas_a26';
  private selectedLoadout: MissileLoadoutKey = 'MSL';
  private selectedMission: MissionId = 'mission_01';
  private readonly onSelectLoadoutCb: (loadout: MissileLoadoutKey) => void;

  constructor(callbacks: MenuCallbacks) {
    this.overlay = this.mustGet('menu-overlay');
    this.briefingCard = this.mustGet('menu-briefing');
    this.pauseCard = this.mustGet('menu-pause');
    this.debriefCard = this.mustGet('menu-debrief');
    this.debriefTag = this.mustGet('debrief-tag');
    this.debriefTitle = this.mustGet('debrief-title');
    this.debriefSummary = this.mustGet('debrief-summary');
    this.debriefStats = this.mustGet('debrief-stats');

    this.startBtn = this.mustGet('btn-start') as HTMLButtonElement;
    this.openMissionBtn = this.mustGet('btn-open-mission') as HTMLButtonElement;
    this.openAircraftBtn = this.mustGet('btn-open-aircraft') as HTMLButtonElement;
    this.openWeaponBtn = this.mustGet('btn-open-weapon') as HTMLButtonElement;
    this.openControlsBtn = this.mustGet('btn-open-controls') as HTMLButtonElement;
    this.backMissionBtn = this.mustGet('btn-back-mission') as HTMLButtonElement;
    this.backAircraftBtn = this.mustGet('btn-back-aircraft') as HTMLButtonElement;
    this.backWeaponBtn = this.mustGet('btn-back-weapon') as HTMLButtonElement;
    this.backControlsBtn = this.mustGet('btn-back-controls') as HTMLButtonElement;
    this.mission01Btn = this.mustGet('btn-mission-01') as HTMLButtonElement;
    this.mission02Btn = this.mustGet('btn-mission-02') as HTMLButtonElement;
    this.missionDevBtn = this.mustGet('btn-mission-dev') as HTMLButtonElement;
    this.badgeMission01El = this.mustGet('badge-mission-01');
    this.badgeMission02El = this.mustGet('badge-mission-02');
    this.nextDebriefBtn = this.mustGet('btn-next-debrief') as HTMLButtonElement;
    this.summaryMissionEl = this.mustGet('summary-mission');
    this.planeA26Btn = this.mustGet('btn-plane-a26') as HTMLButtonElement;
    this.planeSovietBtn = this.mustGet('btn-plane-soviet') as HTMLButtonElement;

    this.sectionTitleEl = this.mustGet('standby-section-title');
    this.amberMarkerEl = this.mustGet('standby-amber-marker');
    this.vignetteEl = this.mustGet('hangar-color-vignette');
    this.levelRootEl = this.mustGet('menu-level-root');
    this.levelMissionEl = this.mustGet('menu-level-mission');
    this.levelAircraftEl = this.mustGet('menu-level-aircraft');
    this.levelWeaponEl = this.mustGet('menu-level-weapon');
    this.levelControlsEl = this.mustGet('menu-level-controls');
    this.summaryAircraftEl = this.mustGet('summary-aircraft');
    this.summaryWeaponEl = this.mustGet('summary-weapon');

    this.planeNameEl = this.mustGet('hangar-plane-name');
    this.planeRoleEl = this.mustGet('hangar-plane-role');
    this.planeDescEl = this.mustGet('hangar-plane-desc');
    this.specSpdEl = this.mustGet('spec-spd');
    this.specMobEl = this.mustGet('spec-mob');
    this.specStbEl = this.mustGet('spec-stb');
    this.specA2aEl = this.mustGet('spec-a2a');
    this.specA2gEl = this.mustGet('spec-a2g');
    this.specArmEl = this.mustGet('spec-arm');
    this.ammoMslEl = this.mustGet('hangar-ammo-msl');
    this.ammoSpwEl = this.mustGet('hangar-ammo-spw');

    this.wpnTitleEl = this.mustGet('standby-wpn-title');
    this.wpnRoleEl = this.mustGet('standby-wpn-role');
    this.wspecPowEl = this.mustGet('wspec-pow');
    this.wspecHomEl = this.mustGet('wspec-hom');
    this.wspecRngEl = this.mustGet('wspec-rng');
    this.wspecMlkEl = this.mustGet('wspec-mlk');
    this.standbyRightEl = this.briefingCard.querySelector('.standby-right') as HTMLElement;
    const cols = this.standbyRightEl.querySelectorAll('.standby-spec-col');
    this.aircraftSpecColEl = cols[0] as HTMLElement;
    this.weaponSpecColEl = cols[1] as HTMLElement;
    this.controlsSpecColEl = this.mustGet('standby-controls-col');
    this.ctrlTitleEl = this.mustGet('standby-ctrl-title');
    this.onMenuTelemetryCb = callbacks.onMenuTelemetry;

    this.mslButtons = {
      MSL: this.mustGet('btn-msl-std') as HTMLButtonElement,
      '2AAM': this.mustGet('btn-msl-2aam') as HTMLButtonElement,
      '4AAM': this.mustGet('btn-msl-4aam') as HTMLButtonElement,
    };

    this.bgmMuteBtns = [
      this.mustGet('btn-bgm-mute') as HTMLButtonElement,
      this.mustGet('btn-bgm-mute-pause') as HTMLButtonElement,
    ];
    this.bgmSliders = [
      this.mustGet('slider-bgm-vol') as HTMLInputElement,
      this.mustGet('slider-bgm-vol-pause') as HTMLInputElement,
    ];
    this.bgmLabels = [this.mustGet('label-bgm-vol'), this.mustGet('label-bgm-vol-pause')];
    this.mouseSteerBtns = [
      this.mustGet('btn-mouse-steer') as HTMLButtonElement,
      this.mustGet('btn-mouse-steer-pause') as HTMLButtonElement,
    ];
    this.fullscreenBtns = [
      this.mustGet('btn-fullscreen') as HTMLButtonElement,
      this.mustGet('btn-fullscreen-pause') as HTMLButtonElement,
    ];

    this.onSelectLoadoutCb = callbacks.onSelectLoadout;

    // Standby navigation actions
    this.startBtn.addEventListener('click', () => {
      if (!this.startBtn.disabled) {
        callbacks.onMenuLaunch?.();
        callbacks.onStart();
      }
    });
    this.openMissionBtn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSubmenu('mission');
    });
    this.openAircraftBtn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSubmenu('aircraft');
    });
    this.openWeaponBtn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSubmenu('weapon');
    });
    this.openControlsBtn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSubmenu('controls');
    });
    this.backMissionBtn.addEventListener('click', () => {
      callbacks.onMenuBack?.();
      this.setSubmenu('root');
    });
    this.backAircraftBtn.addEventListener('click', () => {
      callbacks.onMenuBack?.();
      this.setSubmenu('root');
    });
    this.backWeaponBtn.addEventListener('click', () => {
      callbacks.onMenuBack?.();
      this.setSubmenu('root');
    });
    this.backControlsBtn.addEventListener('click', () => {
      callbacks.onMenuBack?.();
      this.setSubmenu('root');
    });

    this.mission01Btn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSelectedMission('mission_01');
      callbacks.onSelectMission?.('mission_01');
      this.setSubmenu('aircraft');
    });
    this.mission02Btn.addEventListener('click', () => {
      if (this.mission02Btn.disabled) {
        callbacks.onMenuLocked?.();
        return;
      }
      callbacks.onMenuConfirm?.();
      this.setSelectedMission('mission_02');
      callbacks.onSelectMission?.('mission_02');
      this.setSubmenu('aircraft');
    });
    this.missionDevBtn.addEventListener('click', () => {
      if (this.missionDevBtn.disabled) {
        callbacks.onMenuLocked?.();
        return;
      }
      callbacks.onMenuConfirm?.();
      this.setSelectedMission('dev_sandbox');
      callbacks.onSelectMission?.('dev_sandbox');
      this.setSubmenu('aircraft');
    });

    this.mustGet('btn-resume').addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      callbacks.onResume();
    });
    this.mustGet('btn-restart-pause').addEventListener('click', () => {
      callbacks.onMenuLaunch?.();
      callbacks.onRestart();
    });
    this.mustGet('btn-abort-pause').addEventListener('click', () => {
      callbacks.onMenuBack?.();
      this.setSubmenu('root');
      callbacks.onAbortToHangar();
    });
    this.nextDebriefBtn.addEventListener('click', () => {
      callbacks.onMenuLaunch?.();
      callbacks.onNextMission?.();
    });
    this.mustGet('btn-restart-debrief').addEventListener('click', () => {
      callbacks.onMenuLaunch?.();
      callbacks.onRestart();
    });
    this.mustGet('btn-hangar-debrief').addEventListener('click', () => {
      callbacks.onMenuBack?.();
      this.setSubmenu('root');
      callbacks.onAbortToHangar();
    });

    this.planeA26Btn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSelectedAircraft('douglas_a26', true);
      callbacks.onSelectAircraft('douglas_a26');
      this.setSubmenu('weapon');
    });
    this.planeSovietBtn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSelectedAircraft('soviet_plane', true);
      callbacks.onSelectAircraft('soviet_plane');
      this.setSubmenu('weapon');
    });

    for (const key of ['MSL', '2AAM', '4AAM'] as MissileLoadoutKey[]) {
      this.mslButtons[key].addEventListener('click', () => {
        if (this.mslButtons[key].disabled) {
          callbacks.onMenuLocked?.();
          return;
        }
        callbacks.onMenuConfirm?.();
        this.setSelectedLoadout(key, true);
        callbacks.onSelectLoadout(key);
        this.setSubmenu('root');
      });
    }

    // Hover updates amber marker cleanly + plays tactile hover sound
    const allNavButtons = [
      this.startBtn,
      this.openMissionBtn,
      this.openAircraftBtn,
      this.openWeaponBtn,
      this.openControlsBtn,
      this.backControlsBtn,
      this.mission01Btn,
      this.mission02Btn,
      this.missionDevBtn,
      this.backMissionBtn,
      this.planeA26Btn,
      this.planeSovietBtn,
      this.backAircraftBtn,
      this.mslButtons.MSL,
      this.mslButtons['2AAM'],
      this.mslButtons['4AAM'],
      this.backWeaponBtn,
    ];
    for (const btn of allNavButtons) {
      btn.addEventListener('mouseenter', () => {
        const list = this.getActiveListButtons();
        const idx = list.indexOf(btn);
        if (idx !== -1 && idx !== this.focusIndex) {
          this.focusIndex = idx;
          this.updateActiveFocus();
          callbacks.onMenuMove?.();
          if (btn === this.planeA26Btn) {
            this.setSelectedAircraft('douglas_a26', true);
            callbacks.onSelectAircraft('douglas_a26');
          } else if (btn === this.planeSovietBtn) {
            this.setSelectedAircraft('soviet_plane', true);
            callbacks.onSelectAircraft('soviet_plane');
          } else if (btn === this.mslButtons.MSL) {
            this.setSelectedLoadout('MSL', true);
          } else if (btn === this.mslButtons['2AAM']) {
            this.setSelectedLoadout('2AAM', true);
          } else if (btn === this.mslButtons['4AAM']) {
            this.setSelectedLoadout('4AAM', true);
          }
        }
      });
    }

    // BGM controls
    for (const btn of this.bgmMuteBtns) {
      btn.addEventListener('click', () => {
        const muted = callbacks.onMusicMuteToggle?.() ?? false;
        const currentVol = Number(this.bgmSliders[0].value) / 100;
        this.syncMusicUI(currentVol, muted);
      });
    }
    for (const slider of this.bgmSliders) {
      slider.addEventListener('input', () => {
        const vol = Number(slider.value) / 100;
        callbacks.onMusicVolumeChange?.(vol);
        this.syncMusicUI(vol, vol <= 0);
      });
    }

    // Mouse steering & fullscreen toggles (both Hangar footer and Pause menu)
    for (const btn of this.mouseSteerBtns) {
      btn.addEventListener('click', () => {
        callbacks.onMenuConfirm?.();
        const enabled = callbacks.onToggleMouseSteer?.() ?? false;
        this.syncSettingsUI(enabled, Boolean(document.fullscreenElement));
      });
    }
    for (const btn of this.fullscreenBtns) {
      btn.addEventListener('click', () => {
        callbacks.onMenuConfirm?.();
        callbacks.onToggleFullscreen?.();
      });
    }
    document.addEventListener('fullscreenchange', () => {
      const isMouseOn = this.mouseSteerBtns[0].classList.contains('active-opt');
      this.syncSettingsUI(isMouseOn, Boolean(document.fullscreenElement));
    });

    // Secret unlock #1: 5 quick clicks on "OPERATION HORIZON" title
    const secretTitle = document.getElementById('hangar-secret-title');
    secretTitle?.addEventListener('click', () => {
      if (this.currentState !== 'briefing') return;
      this.secretClickCount++;
      if (this.secretClickTimer !== null) window.clearTimeout(this.secretClickTimer);
      this.secretClickTimer = window.setTimeout(() => {
        this.secretClickCount = 0;
      }, 1500);
      if (this.secretClickCount >= 5) {
        this.secretClickCount = 0;
        this.unlockSpecialWeapons(callbacks.onSecretUnlock);
      }
    });

    // Keyboard navigation in STANDBY ([W/S], [Enter], [Esc/Backspace], [M] BGM + secret "ace")
    window.addEventListener('keydown', (e) => {
      if (this.currentState !== 'briefing') return;

      if (e.code === 'KeyM') {
        const muted = callbacks.onMusicMuteToggle?.() ?? false;
        const currentVol = Number(this.bgmSliders[0].value) / 100;
        this.syncMusicUI(currentVol, muted);
        return;
      }

      if (e.code === 'KeyW' || e.code === 'ArrowUp') {
        e.preventDefault();
        const list = this.getActiveListButtons();
        this.focusIndex = (this.focusIndex - 1 + list.length) % list.length;
        this.updateActiveFocus();
        callbacks.onMenuMove?.();
        return;
      }

      if (e.code === 'KeyS' || e.code === 'ArrowDown') {
        e.preventDefault();
        const list = this.getActiveListButtons();
        this.focusIndex = (this.focusIndex + 1) % list.length;
        this.updateActiveFocus();
        callbacks.onMenuMove?.();
        return;
      }

      if (e.code === 'Enter') {
        e.preventDefault();
        const list = this.getActiveListButtons();
        const target = list[this.focusIndex];
        if (target) {
          if (target.disabled) {
            callbacks.onMenuLocked?.();
          } else {
            target.click();
          }
        }
        return;
      }

      if ((e.code === 'Escape' || e.code === 'Backspace') && this.submenu !== 'root') {
        e.preventDefault();
        callbacks.onMenuBack?.();
        this.setSubmenu('root');
        return;
      }

      // Secret unlock #2: type "ace"
      if (e.key.length === 1) {
        this.secretKeyBuffer = (this.secretKeyBuffer + e.key.toLowerCase()).slice(-5);
        if (this.secretKeyBuffer.endsWith('ace')) {
          this.secretKeyBuffer = '';
          this.unlockSpecialWeapons(callbacks.onSecretUnlock);
        }
      }
    });

    this.setSubmenu('root');
  }

  private mustGet(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing menu element #${id}`);
    return el;
  }

  private getActiveListButtons(): HTMLButtonElement[] {
    if (this.submenu === 'mission') {
      const list = [this.mission01Btn, this.mission02Btn];
      if (!this.missionDevBtn.classList.contains('hidden')) {
        list.push(this.missionDevBtn);
      }
      list.push(this.backMissionBtn);
      return list;
    }
    if (this.submenu === 'aircraft') {
      return [this.planeA26Btn, this.planeSovietBtn, this.backAircraftBtn];
    }
    if (this.submenu === 'weapon') {
      return [this.mslButtons.MSL, this.mslButtons['2AAM'], this.mslButtons['4AAM'], this.backWeaponBtn];
    }
    if (this.submenu === 'controls') {
      return [this.backControlsBtn];
    }
    return [this.startBtn, this.openMissionBtn, this.openAircraftBtn, this.openWeaponBtn, this.openControlsBtn];
  }

  /**
   * Ace Combat 7 digital telemetry scramble animation:
   * rapidly cycles alphanumeric code glyphs and locks left-to-right into the final string.
   */
  private scrambleText(el: HTMLElement, finalText: string, durationMs = 300): void {
    const prev = this.scrambleTimers.get(el);
    if (prev !== undefined) window.clearInterval(prev);

    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/-#';
    const totalFrames = Math.max(8, Math.round(durationMs / 24));
    let frame = 0;

    const id = window.setInterval(() => {
      frame++;
      const revealCount = Math.floor((frame / totalFrames) * finalText.length);
      let out = '';
      for (let i = 0; i < finalText.length; i++) {
        const ch = finalText[i];
        if (i < revealCount || ch === ' ' || ch === '[' || ch === ']' || ch === '/') {
          out += ch;
        } else {
          out += chars[Math.floor(Math.random() * chars.length)];
        }
      }
      el.textContent = out;
      if (frame >= totalFrames) {
        el.textContent = finalText;
        window.clearInterval(id);
        this.scrambleTimers.delete(el);
      }
    }, 24);

    this.scrambleTimers.set(el, id);
  }

  private setSubmenu(next: StandbySubmenu): void {
    this.submenu = next;
    this.levelRootEl.classList.toggle('hidden', next !== 'root');
    this.levelMissionEl.classList.toggle('hidden', next !== 'mission');
    this.levelAircraftEl.classList.toggle('hidden', next !== 'aircraft');
    this.levelWeaponEl.classList.toggle('hidden', next !== 'weapon');
    this.levelControlsEl.classList.toggle('hidden', next !== 'controls');

    const title =
      next === 'mission'
        ? 'SELECT MISSION'
        : next === 'aircraft'
          ? 'SELECT AIRCRAFT'
          : next === 'weapon'
            ? 'SELECT SP WEAPON'
            : next === 'controls'
              ? 'CONTROLS'
              : 'STANDBY';
    this.scrambleText(this.sectionTitleEl, title, 220);
    this.vignetteEl.classList.toggle('submenu-focus', next !== 'root');

    const showRight = next === 'aircraft' || next === 'weapon' || next === 'controls';
    this.standbyRightEl.classList.toggle('panel-hidden', !showRight);
    this.aircraftSpecColEl.classList.toggle('col-hidden', next !== 'aircraft');
    this.weaponSpecColEl.classList.toggle('col-hidden', next !== 'weapon');
    this.controlsSpecColEl.classList.toggle('col-hidden', next !== 'controls');

    if (next === 'aircraft') {
      this.setSelectedAircraft(this.selectedAircraft, true);
    } else if (next === 'weapon') {
      this.setSelectedLoadout(this.selectedLoadout, true);
    } else if (next === 'controls') {
      this.onMenuTelemetryCb?.();
      this.scrambleText(this.ctrlTitleEl, 'FLIGHT CONTROLS', 280);
      this.planeDescEl.textContent =
        'Keyboard, Mouse (optional Mouse Steer toggle in footer/pause), and Gamepad are all supported during flight.';
    }

    this.focusIndex = 0;
    this.updateActiveFocus();
  }

  private updateActiveFocus(): void {
    const list = this.getActiveListButtons();
    list.forEach((btn, idx) => {
      btn.classList.toggle('active', idx === this.focusIndex);
    });

    const activeBtn = list[this.focusIndex];
    if (activeBtn) {
      requestAnimationFrame(() => {
        const rect = activeBtn.getBoundingClientRect();
        if (rect.height > 0) {
          this.amberMarkerEl.style.top = `${rect.top + rect.height / 2 - 14}px`;
        }
      });
    }
  }

  private unlockSpecialWeapons(onSecretUnlock?: () => void): void {
    if (this.secretUnlocked) return;
    this.secretUnlocked = true;
    this.syncWeaponAvailability();

    // Also reveal and unlock Mission 02 & the Dev Test sandbox level
    this.setMission02Unlocked(true, false);
    this.missionDevBtn.classList.remove('hidden');
    this.missionDevBtn.classList.remove('locked');
    this.missionDevBtn.disabled = false;
    const devBadge = this.missionDevBtn.querySelector('.badge-locked, .badge-unlocked');
    if (devBadge) {
      devBadge.className = 'badge-unlocked';
      devBadge.textContent = 'DEV MODE';
    }
    onSecretUnlock?.();
  }

  public syncSettingsUI(mouseSteer: boolean, isFullscreen: boolean): void {
    for (const btn of this.mouseSteerBtns) {
      btn.textContent = mouseSteer ? 'MOUSE STEER: ON' : 'MOUSE STEER: OFF';
      btn.classList.toggle('active-opt', mouseSteer);
    }
    for (const btn of this.fullscreenBtns) {
      btn.textContent = isFullscreen ? 'FULLSCREEN: ON' : 'FULLSCREEN';
      btn.classList.toggle('active-opt', isFullscreen);
    }
  }

  public setSelectedMission(missionId: MissionId): void {
    this.selectedMission = missionId;
    this.summaryMissionEl.textContent =
      missionId === 'mission_01'
        ? 'M01 FIRST LIGHT'
        : missionId === 'mission_02'
          ? 'M02 IRON TIDE'
          : 'DEV TEST';
    this.badgeMission01El.textContent = missionId === 'mission_01' ? 'SELECTED' : 'AVAILABLE';
    if (!this.mission02Btn.disabled) {
      this.badgeMission02El.textContent = missionId === 'mission_02' ? 'SELECTED' : 'AVAILABLE';
    }
    const devBadge = this.missionDevBtn.querySelector('.badge-unlocked');
    if (devBadge) {
      devBadge.textContent = missionId === 'dev_sandbox' ? 'SELECTED' : 'DEV MODE';
    }
    this.planeDescEl.textContent =
      missionId === 'mission_01'
        ? 'M01 — Operation First Light: 3 seamless phases (Ground Strike -> Air Intercept -> TU-95 ALPHA-1). Fuel tanks trigger chain explosions!'
        : missionId === 'mission_02'
          ? 'M02 — Operation Iron Tide: Oceanic assault against moving naval convoy, cloud-layer dogfight (900-1400m), and flagship carrier CVN-01 LEVIATHAN.'
          : 'DEV TEST — Open development combat sandbox with 4 enemy fighters and 6 ground targets active simultaneously.';
  }

  private setMission02Unlocked(unlocked: boolean, mission02Cleared: boolean): void {
    const canPlayM02 = unlocked || this.secretUnlocked;
    this.mission02Btn.disabled = !canPlayM02;
    this.mission02Btn.classList.toggle('locked', !canPlayM02);
    this.badgeMission02El.className = canPlayM02 ? 'badge-unlocked' : 'badge-locked';
    if (!canPlayM02) {
      this.badgeMission02El.textContent = 'CLEAR M01';
    } else if (this.selectedMission === 'mission_02') {
      this.badgeMission02El.textContent = 'SELECTED';
    } else {
      this.badgeMission02El.textContent = mission02Cleared ? 'CLEARED' : 'AVAILABLE';
    }
  }

  public refreshMissionBadges(mission01Cleared: boolean, mission02Cleared = false): void {
    if (mission01Cleared && this.selectedMission !== 'mission_01') {
      this.badgeMission01El.textContent = 'CLEARED';
    }
    this.setMission02Unlocked(mission01Cleared, mission02Cleared);
  }

  private syncWeaponAvailability(): void {
    const supports4AAM = this.selectedAircraft === 'douglas_a26';

    const btn2 = this.mslButtons['2AAM'];
    btn2.disabled = !this.secretUnlocked;
    btn2.classList.toggle('locked', !this.secretUnlocked);
    const badge2 = btn2.querySelector('.badge-locked, .badge-unlocked');
    if (badge2) {
      badge2.className = this.secretUnlocked ? 'badge-unlocked' : 'badge-locked';
      badge2.textContent = this.secretUnlocked ? 'AVAILABLE' : 'LOCKED';
    }

    const btn4 = this.mslButtons['4AAM'];
    const canUse4 = this.secretUnlocked && supports4AAM;
    btn4.disabled = !canUse4;
    btn4.classList.toggle('locked', !canUse4);
    const badge4 = btn4.querySelector('.badge-locked, .badge-unlocked');
    if (badge4) {
      badge4.className = canUse4 ? 'badge-unlocked' : 'badge-locked';
      badge4.textContent = !supports4AAM
        ? 'HEAVY ONLY'
        : this.secretUnlocked
          ? 'AVAILABLE'
          : 'LOCKED';
    }

    if (!canUse4 && this.selectedLoadout === '4AAM') {
      const fallback: MissileLoadoutKey = this.secretUnlocked ? '2AAM' : 'MSL';
      this.setSelectedLoadout(fallback);
      this.onSelectLoadoutCb(fallback);
    } else {
      this.setSelectedLoadout(this.selectedLoadout);
    }
  }

  public setSelectedLoadout(loadout: MissileLoadoutKey, animate = false): void {
    this.selectedLoadout = loadout;
    const ammoVal = loadout === '4AAM' ? '40' : loadout === '2AAM' ? '32' : '24';
    this.summaryWeaponEl.textContent =
      loadout === '4AAM' ? '4AAM (4x)' : loadout === '2AAM' ? '2AAM (2x)' : 'MSL (1x)';

    const wpnTitle =
      loadout === '4AAM'
        ? 'AIM-120 // 4AAM'
        : loadout === '2AAM'
          ? 'AIM-120 // 2AAM'
          : 'AIM-9 // MSL';
    const wpnRole =
      loadout === '4AAM'
        ? '[ QUAD MULTI-LOCK AIR/GROUND ]'
        : loadout === '2AAM'
          ? '[ DUAL MULTI-LOCK MISSILE ]'
          : '[ STANDARD MULTI-PURPOSE ]';

    if (animate) {
      this.onMenuTelemetryCb?.();
      this.scrambleText(this.ammoSpwEl, loadout, 240);
      this.scrambleText(this.ammoMslEl, ammoVal, 240);
      this.scrambleText(this.wpnTitleEl, wpnTitle, 320);
      this.scrambleText(this.wpnRoleEl, wpnRole, 340);
    } else {
      this.ammoSpwEl.textContent = loadout;
      this.ammoMslEl.textContent = ammoVal;
      this.wpnTitleEl.textContent = wpnTitle;
      this.wpnRoleEl.textContent = wpnRole;
    }

    if (loadout === '4AAM') {
      this.wspecPowEl.style.width = '88%';
      this.wspecHomEl.style.width = '92%';
      this.wspecRngEl.style.width = '94%';
      this.wspecMlkEl.style.width = '100%';
    } else if (loadout === '2AAM') {
      this.wspecPowEl.style.width = '82%';
      this.wspecHomEl.style.width = '86%';
      this.wspecRngEl.style.width = '88%';
      this.wspecMlkEl.style.width = '55%';
    } else {
      this.wspecPowEl.style.width = '72%';
      this.wspecHomEl.style.width = '76%';
      this.wspecRngEl.style.width = '70%';
      this.wspecMlkEl.style.width = '25%';
    }

    for (const key of ['MSL', '2AAM', '4AAM'] as MissileLoadoutKey[]) {
      const btn = this.mslButtons[key];
      const isSelected = key === loadout;
      if (!btn.disabled) {
        const badge = btn.querySelector('.badge-unlocked');
        if (badge) {
          badge.textContent = isSelected ? 'EQUIPPED' : 'AVAILABLE';
        }
      }
    }
  }

  public syncMusicUI(volume: number, muted: boolean): void {
    const pct = Math.round(volume * 100);
    for (const btn of this.bgmMuteBtns) {
      btn.textContent = muted ? 'BGM: MUTE' : 'BGM: ON';
      btn.classList.toggle('muted', muted);
    }
    for (const slider of this.bgmSliders) {
      slider.value = String(pct);
    }
    for (const label of this.bgmLabels) {
      label.textContent = muted ? '0%' : `${pct}%`;
    }
  }

  public setLoadingState(loading: boolean, progressText?: string): void {
    this.startBtn.disabled = loading;
    const label = this.startBtn.querySelector('.standby-item-label');
    if (label) {
      label.textContent = loading ? (progressText ?? 'LOADING 3D ASSETS...') : 'SORTIE';
    }
    this.updateActiveFocus();
  }

  public setSelectedAircraft(aircraft: AircraftModelKey, animate = false): void {
    this.selectedAircraft = aircraft;

    const isA26 = aircraft === 'douglas_a26';
    const name = isA26 ? 'DOUGLAS A-26 INVADER' : 'SOVIET WWII FIGHTER';
    const role = isA26 ? '[ ATTACK / HEAVY • SKIN:01 ]' : '[ AIR SUPERIORITY • SKIN:01 ]';
    this.summaryAircraftEl.textContent = isA26 ? 'A-26 INVADER' : 'SOVIET WWII';
    this.planeDescEl.textContent = isA26
      ? 'Twin-engine ground-attack light bomber with reinforced armor and underwing capacity for up to 4 missiles.'
      : 'Agile single-engine air superiority fighter built for high-G dogfights. Lightweight airframe supports up to 2 underwing missiles.';

    if (animate) {
      this.onMenuTelemetryCb?.();
      this.scrambleText(this.planeNameEl, name, 320);
      this.scrambleText(this.planeRoleEl, role, 340);
    } else {
      this.planeNameEl.textContent = name;
      this.planeRoleEl.textContent = role;
    }

    if (isA26) {
      this.specSpdEl.style.width = '78%';
      this.specMobEl.style.width = '72%';
      this.specStbEl.style.width = '86%';
      this.specA2aEl.style.width = '74%';
      this.specA2gEl.style.width = '92%';
      this.specArmEl.style.width = '88%';
    } else {
      this.specSpdEl.style.width = '84%';
      this.specMobEl.style.width = '92%';
      this.specStbEl.style.width = '76%';
      this.specA2aEl.style.width = '90%';
      this.specA2gEl.style.width = '70%';
      this.specArmEl.style.width = '68%';
    }

    this.syncWeaponAvailability();
  }

  public syncState(state: MissionState, stats?: MissionStats): void {
    this.currentState = state;
    this.briefingCard.classList.add('hidden');
    this.pauseCard.classList.add('hidden');
    this.debriefCard.classList.add('hidden');
    this.overlay.classList.toggle('hangar-mode', state === 'briefing');

    if (state === 'playing') {
      this.overlay.classList.add('hidden');
      return;
    }

    this.overlay.classList.remove('hidden');

    if (state === 'briefing') {
      this.briefingCard.classList.remove('hidden');
      this.updateActiveFocus();
    } else if (state === 'paused') {
      this.pauseCard.classList.remove('hidden');
    } else if (state === 'victory' || state === 'defeat') {
      this.debriefCard.classList.remove('hidden');
      const isWin = state === 'victory';
      this.debriefTag.textContent = isWin ? '[ MISSION ACCOMPLISHED ]' : '[ AIRCRAFT LOST ]';
      this.debriefTitle.textContent = isWin ? 'TACTICAL VICTORY' : 'MISSION FAILED';
      this.debriefTitle.style.color = isWin ? '#D8F5FF' : '#FF5478';
      this.debriefSummary.textContent = isWin
        ? stats?.missionId === 'mission_02'
          ? 'Enemy naval fleet and flagship carrier CVN-01 LEVIATHAN eliminated. Maritime sector secured.'
          : 'All hostile aircraft and priority ground targets have been neutralized. Airspace secured.'
        : 'Your aircraft was shot down or collided with terrain/structures. Reassess your approach and try again.';

      const showNextMission = isWin && stats?.missionId === 'mission_01';
      this.nextDebriefBtn.classList.toggle('hidden', !showNextMission);

      if (stats) {
        const mins = Math.floor(stats.elapsedSeconds / 60);
        const secs = Math.floor(stats.elapsedSeconds % 60);
        this.debriefStats.innerHTML = `
          <div><span>SCORE</span><strong>${stats.score}</strong></div>
          <div><span>AIR KILLS</span><strong>${stats.airKills}</strong></div>
          <div><span>GROUND KILLS</span><strong>${stats.groundKills}</strong></div>
          <div><span>LOW ALT BONUS</span><strong>+${stats.lowAltitudeBonus}</strong></div>
          <div><span>TIME</span><strong>${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}</strong></div>
        `;
      }
    }
  }
}
