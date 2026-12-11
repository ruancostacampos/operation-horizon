import type { AircraftModelKey } from '../core/AssetManager';
import type { MissionState, MissionStats } from '../systems/MissionManager';
import type { MissileLoadoutKey } from '../systems/WeaponSystem';

export interface MenuCallbacks {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onSelectAircraft: (aircraft: AircraftModelKey) => void;
  onSelectLoadout: (loadout: MissileLoadoutKey) => void;
  onSecretUnlock?: () => void;
  onMusicVolumeChange?: (vol: number) => void;
  onMusicMuteToggle?: () => boolean;
  onMenuMove?: () => void;
  onMenuConfirm?: () => void;
  onMenuBack?: () => void;
  onMenuLaunch?: () => void;
  onMenuLocked?: () => void;
}

type StandbySubmenu = 'root' | 'aircraft' | 'weapon';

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
  private readonly openAircraftBtn: HTMLButtonElement;
  private readonly openWeaponBtn: HTMLButtonElement;
  private readonly backAircraftBtn: HTMLButtonElement;
  private readonly backWeaponBtn: HTMLButtonElement;
  private readonly planeA26Btn: HTMLButtonElement;
  private readonly planeSovietBtn: HTMLButtonElement;
  private readonly mslButtons: Record<MissileLoadoutKey, HTMLButtonElement>;

  private readonly sectionTitleEl: HTMLElement;
  private readonly amberMarkerEl: HTMLElement;
  private readonly vignetteEl: HTMLElement;
  private readonly levelRootEl: HTMLElement;
  private readonly levelAircraftEl: HTMLElement;
  private readonly levelWeaponEl: HTMLElement;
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

  private readonly bgmMuteBtns: HTMLButtonElement[];
  private readonly bgmSliders: HTMLInputElement[];
  private readonly bgmLabels: HTMLElement[];

  private secretUnlocked = false;
  private secretClickCount = 0;
  private secretClickTimer: number | null = null;
  private secretKeyBuffer = '';
  private currentState: MissionState = 'briefing';
  private submenu: StandbySubmenu = 'root';
  private focusIndex = 0;
  private selectedAircraft: AircraftModelKey = 'douglas_a26';
  private selectedLoadout: MissileLoadoutKey = 'MSL';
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
    this.openAircraftBtn = this.mustGet('btn-open-aircraft') as HTMLButtonElement;
    this.openWeaponBtn = this.mustGet('btn-open-weapon') as HTMLButtonElement;
    this.backAircraftBtn = this.mustGet('btn-back-aircraft') as HTMLButtonElement;
    this.backWeaponBtn = this.mustGet('btn-back-weapon') as HTMLButtonElement;
    this.planeA26Btn = this.mustGet('btn-plane-a26') as HTMLButtonElement;
    this.planeSovietBtn = this.mustGet('btn-plane-soviet') as HTMLButtonElement;

    this.sectionTitleEl = this.mustGet('standby-section-title');
    this.amberMarkerEl = this.mustGet('standby-amber-marker');
    this.vignetteEl = this.mustGet('hangar-color-vignette');
    this.levelRootEl = this.mustGet('menu-level-root');
    this.levelAircraftEl = this.mustGet('menu-level-aircraft');
    this.levelWeaponEl = this.mustGet('menu-level-weapon');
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

    this.onSelectLoadoutCb = callbacks.onSelectLoadout;

    // Standby navigation actions
    this.startBtn.addEventListener('click', () => {
      if (!this.startBtn.disabled) {
        callbacks.onMenuLaunch?.();
        callbacks.onStart();
      }
    });
    this.openAircraftBtn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSubmenu('aircraft');
    });
    this.openWeaponBtn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSubmenu('weapon');
    });
    this.backAircraftBtn.addEventListener('click', () => {
      callbacks.onMenuBack?.();
      this.setSubmenu('root');
    });
    this.backWeaponBtn.addEventListener('click', () => {
      callbacks.onMenuBack?.();
      this.setSubmenu('root');
    });

    this.mustGet('btn-resume').addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      callbacks.onResume();
    });
    this.mustGet('btn-restart-pause').addEventListener('click', () => {
      callbacks.onMenuLaunch?.();
      callbacks.onRestart();
    });
    this.mustGet('btn-restart-debrief').addEventListener('click', () => {
      callbacks.onMenuLaunch?.();
      callbacks.onRestart();
    });

    this.planeA26Btn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSelectedAircraft('douglas_a26');
      callbacks.onSelectAircraft('douglas_a26');
    });
    this.planeSovietBtn.addEventListener('click', () => {
      callbacks.onMenuConfirm?.();
      this.setSelectedAircraft('soviet_plane');
      callbacks.onSelectAircraft('soviet_plane');
    });

    for (const key of ['MSL', '2AAM', '4AAM'] as MissileLoadoutKey[]) {
      this.mslButtons[key].addEventListener('click', () => {
        if (this.mslButtons[key].disabled) {
          callbacks.onMenuLocked?.();
          return;
        }
        callbacks.onMenuConfirm?.();
        this.setSelectedLoadout(key);
        callbacks.onSelectLoadout(key);
      });
    }

    // Hover updates amber marker cleanly + plays tactile hover sound
    const allNavButtons = [
      this.startBtn,
      this.openAircraftBtn,
      this.openWeaponBtn,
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
    if (this.submenu === 'aircraft') {
      return [this.planeA26Btn, this.planeSovietBtn, this.backAircraftBtn];
    }
    if (this.submenu === 'weapon') {
      return [this.mslButtons.MSL, this.mslButtons['2AAM'], this.mslButtons['4AAM'], this.backWeaponBtn];
    }
    return [this.startBtn, this.openAircraftBtn, this.openWeaponBtn];
  }

  private setSubmenu(next: StandbySubmenu): void {
    this.submenu = next;
    this.levelRootEl.classList.toggle('hidden', next !== 'root');
    this.levelAircraftEl.classList.toggle('hidden', next !== 'aircraft');
    this.levelWeaponEl.classList.toggle('hidden', next !== 'weapon');

    this.sectionTitleEl.textContent =
      next === 'aircraft' ? 'SELECT AIRCRAFT' : next === 'weapon' ? 'SELECT SP WEAPON' : 'STANDBY';
    this.vignetteEl.classList.toggle('submenu-focus', next !== 'root');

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
    onSecretUnlock?.();
  }

  private syncWeaponAvailability(): void {
    const supports4AAM = this.selectedAircraft === 'douglas_a26';

    const btn2 = this.mslButtons['2AAM'];
    btn2.disabled = !this.secretUnlocked;
    btn2.classList.toggle('locked', !this.secretUnlocked);
    const badge2 = btn2.querySelector('.badge-locked, .badge-unlocked');
    if (badge2) {
      badge2.className = this.secretUnlocked ? 'badge-unlocked' : 'badge-locked';
      badge2.textContent = this.secretUnlocked ? 'DISPONÍVEL' : 'BLOQUEADO';
    }

    const btn4 = this.mslButtons['4AAM'];
    const canUse4 = this.secretUnlocked && supports4AAM;
    btn4.disabled = !canUse4;
    btn4.classList.toggle('locked', !canUse4);
    const badge4 = btn4.querySelector('.badge-locked, .badge-unlocked');
    if (badge4) {
      badge4.className = canUse4 ? 'badge-unlocked' : 'badge-locked';
      badge4.textContent = !supports4AAM
        ? 'APENAS PESADAS'
        : this.secretUnlocked
          ? 'DISPONÍVEL'
          : 'BLOQUEADO';
    }

    if (!canUse4 && this.selectedLoadout === '4AAM') {
      const fallback: MissileLoadoutKey = this.secretUnlocked ? '2AAM' : 'MSL';
      this.setSelectedLoadout(fallback);
      this.onSelectLoadoutCb(fallback);
    } else {
      this.setSelectedLoadout(this.selectedLoadout);
    }
  }

  public setSelectedLoadout(loadout: MissileLoadoutKey): void {
    this.selectedLoadout = loadout;
    this.ammoSpwEl.textContent = loadout;
    this.ammoMslEl.textContent = loadout === '4AAM' ? '40' : loadout === '2AAM' ? '32' : '24';
    this.summaryWeaponEl.textContent =
      loadout === '4AAM' ? '4AAM (4x)' : loadout === '2AAM' ? '2AAM (2x)' : 'MSL (1x)';

    if (loadout === '4AAM') {
      this.wpnTitleEl.textContent = 'AIM-120 // 4AAM';
      this.wpnRoleEl.textContent = '[ QUAD MULTI-LOCK AIR/GROUND ]';
      this.wspecPowEl.style.width = '88%';
      this.wspecHomEl.style.width = '92%';
      this.wspecRngEl.style.width = '94%';
      this.wspecMlkEl.style.width = '100%';
    } else if (loadout === '2AAM') {
      this.wpnTitleEl.textContent = 'AIM-120 // 2AAM';
      this.wpnRoleEl.textContent = '[ DUAL MULTI-LOCK MISSILE ]';
      this.wspecPowEl.style.width = '82%';
      this.wspecHomEl.style.width = '86%';
      this.wspecRngEl.style.width = '88%';
      this.wspecMlkEl.style.width = '55%';
    } else {
      this.wpnTitleEl.textContent = 'AIM-9 // MSL';
      this.wpnRoleEl.textContent = '[ STANDARD MULTI-PURPOSE ]';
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
          badge.textContent = isSelected ? 'EQUIPADO' : 'DISPONÍVEL';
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
      label.textContent = loading ? (progressText ?? 'CARREGANDO MODELOS 3D...') : 'SORTIE';
    }
    this.updateActiveFocus();
  }

  public setSelectedAircraft(aircraft: AircraftModelKey): void {
    this.selectedAircraft = aircraft;

    if (aircraft === 'douglas_a26') {
      this.summaryAircraftEl.textContent = 'A-26 INVADER';
      this.planeNameEl.textContent = 'DOUGLAS A-26 INVADER';
      this.planeRoleEl.textContent = '[ ATTACK / HEAVY • SKIN:01 ]';
      this.planeDescEl.textContent =
        'Bombardeiro leve bimotor de ataque ao solo com blindagem reforçada e suporte para até 4 mísseis sob as asas.';
      this.specSpdEl.style.width = '78%';
      this.specMobEl.style.width = '72%';
      this.specStbEl.style.width = '86%';
      this.specA2aEl.style.width = '74%';
      this.specA2gEl.style.width = '92%';
      this.specArmEl.style.width = '88%';
    } else {
      this.summaryAircraftEl.textContent = 'SOVIET WWII';
      this.planeNameEl.textContent = 'CAÇA SOVIÉTICO WWII';
      this.planeRoleEl.textContent = '[ AIR SUPERIORITY • SKIN:01 ]';
      this.planeDescEl.textContent =
        'Caça monomotor ágil para dogfights fechados e alta-G. Estrutura leve suporta até 2 mísseis sob as asas.';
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
      this.debriefTitle.textContent = isWin ? 'VITÓRIA TÁTICA' : 'MISSÃO FRACASSADA';
      this.debriefTitle.style.color = isWin ? '#D8F5FF' : '#FF5478';
      this.debriefSummary.textContent = isWin
        ? 'Todos os caças hostis e alvos terrestres estratégicos (TGT) foram neutralizados.'
        : 'Sua aeronave foi abatida ou colidiu com o terreno/estrutura. Reorganize a aproximação e tente novamente.';

      if (stats) {
        const mins = Math.floor(stats.elapsedSeconds / 60);
        const secs = Math.floor(stats.elapsedSeconds % 60);
        this.debriefStats.innerHTML = `
          <div><span>PONTUAÇÃO</span><strong>${stats.score}</strong></div>
          <div><span>ALVOS AÉREOS</span><strong>${stats.airKills} / 4</strong></div>
          <div><span>ALVOS TGT</span><strong>${stats.groundKills} / 6</strong></div>
          <div><span>TEMPO</span><strong>${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}</strong></div>
        `;
      }
    }
  }
}
