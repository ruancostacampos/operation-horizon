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
}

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
  private readonly planeA26Btn: HTMLButtonElement;
  private readonly planeSovietBtn: HTMLButtonElement;
  private readonly aircraftRail: HTMLElement;
  private readonly weaponRail: HTMLElement;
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
  private readonly tabHangarBtn: HTMLButtonElement;
  private readonly tabBriefingBtn: HTMLButtonElement;
  private readonly viewHangarLeft: HTMLElement;
  private readonly viewBriefingLeft: HTMLElement;
  private readonly viewHangarRight: HTMLElement;
  private readonly viewBriefingRight: HTMLElement;
  private readonly mslButtons: Record<MissileLoadoutKey, HTMLButtonElement>;
  private readonly bgmMuteBtns: HTMLButtonElement[];
  private readonly bgmSliders: HTMLInputElement[];
  private readonly bgmLabels: HTMLElement[];

  private secretUnlocked = false;
  private secretClickCount = 0;
  private secretClickTimer: number | null = null;
  private secretKeyBuffer = '';
  private currentState: MissionState = 'briefing';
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
    this.planeA26Btn = this.mustGet('btn-plane-a26') as HTMLButtonElement;
    this.planeSovietBtn = this.mustGet('btn-plane-soviet') as HTMLButtonElement;
    this.aircraftRail = this.mustGet('aircraft-rail');
    this.weaponRail = this.mustGet('weapon-rail');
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
    this.tabHangarBtn = this.mustGet('tab-hangar') as HTMLButtonElement;
    this.tabBriefingBtn = this.mustGet('tab-briefing') as HTMLButtonElement;
    this.viewHangarLeft = this.mustGet('view-hangar-left');
    this.viewBriefingLeft = this.mustGet('view-briefing-left');
    this.viewHangarRight = this.mustGet('view-hangar-right');
    this.viewBriefingRight = this.mustGet('view-briefing-right');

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
    this.bgmLabels = [
      this.mustGet('label-bgm-vol'),
      this.mustGet('label-bgm-vol-pause'),
    ];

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

    this.onSelectLoadoutCb = callbacks.onSelectLoadout;
    this.startBtn.addEventListener('click', callbacks.onStart);
    this.mustGet('btn-resume').addEventListener('click', callbacks.onResume);
    this.mustGet('btn-restart-pause').addEventListener('click', callbacks.onRestart);
    this.mustGet('btn-restart-debrief').addEventListener('click', callbacks.onRestart);

    this.tabHangarBtn.addEventListener('click', () => this.setPreMissionTab('hangar'));
    this.tabBriefingBtn.addEventListener('click', () => this.setPreMissionTab('briefing'));

    this.planeA26Btn.addEventListener('click', () => {
      this.setSelectedAircraft('douglas_a26');
      callbacks.onSelectAircraft('douglas_a26');
    });
    this.planeSovietBtn.addEventListener('click', () => {
      this.setSelectedAircraft('soviet_plane');
      callbacks.onSelectAircraft('soviet_plane');
    });

    for (const key of ['MSL', '2AAM', '4AAM'] as MissileLoadoutKey[]) {
      this.mslButtons[key].addEventListener('click', () => {
        if (this.mslButtons[key].disabled) return;
        this.setSelectedLoadout(key);
        callbacks.onSelectLoadout(key);
      });
    }

    // Secret unlock #1: 5 quick clicks on "ACE WEB 3D" title in Hangar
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

    // Secret unlock #2: type "ace" on keyboard while in Hangar
    window.addEventListener('keydown', (e) => {
      if (this.currentState !== 'briefing') return;
      if (e.key.length === 1) {
        this.secretKeyBuffer = (this.secretKeyBuffer + e.key.toLowerCase()).slice(-5);
        if (this.secretKeyBuffer.endsWith('ace')) {
          this.secretKeyBuffer = '';
          this.unlockSpecialWeapons(callbacks.onSecretUnlock);
        }
      }
    });
  }

  private mustGet(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing menu element #${id}`);
    return el;
  }

  private setPreMissionTab(tab: 'hangar' | 'briefing'): void {
    const isHangar = tab === 'hangar';
    this.tabHangarBtn.classList.toggle('active', isHangar);
    this.tabBriefingBtn.classList.toggle('active', !isHangar);
    this.viewHangarLeft.classList.toggle('hidden', !isHangar);
    this.viewHangarRight.classList.toggle('hidden', !isHangar);
    this.viewBriefingLeft.classList.toggle('hidden', isHangar);
    this.viewBriefingRight.classList.toggle('hidden', isHangar);
  }

  private unlockSpecialWeapons(onSecretUnlock?: () => void): void {
    if (this.secretUnlocked) return;
    this.secretUnlocked = true;
    this.syncWeaponAvailability();
    onSecretUnlock?.();
  }

  private syncWeaponAvailability(): void {
    const supports4AAM = this.selectedAircraft === 'douglas_a26';

    // 2AAM available on all aircraft once unlocked
    const btn2 = this.mslButtons['2AAM'];
    btn2.disabled = !this.secretUnlocked;
    btn2.classList.toggle('locked', !this.secretUnlocked);
    const badge2 = btn2.querySelector('.badge-locked, .badge-unlocked');
    if (badge2) {
      badge2.className = this.secretUnlocked ? 'badge-unlocked' : 'badge-locked';
      badge2.textContent = this.secretUnlocked ? 'DISPONÍVEL' : 'BLOQUEADO';
    }

    // 4AAM requires BOTH secret unlock AND a heavy aircraft (Douglas A-26 Invader)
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

    // If player switched to a light fighter while 4AAM was equipped, fall back cleanly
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
    const cursorPos: Record<MissileLoadoutKey, string> = {
      MSL: '8%',
      '2AAM': '42%',
      '4AAM': '76%',
    };
    this.weaponRail.style.setProperty('--rail-cursor-y', cursorPos[loadout]);
    this.ammoSpwEl.textContent = loadout;
    this.ammoMslEl.textContent = loadout === '4AAM' ? '40' : loadout === '2AAM' ? '32' : '24';

    for (const key of ['MSL', '2AAM', '4AAM'] as MissileLoadoutKey[]) {
      const btn = this.mslButtons[key];
      const isSelected = key === loadout;
      btn.classList.toggle('active', isSelected);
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
    this.startBtn.textContent = loading ? (progressText ?? 'CARREGANDO MODELOS 3D...') : 'DECOLAR (SORTIE)';
  }

  public setSelectedAircraft(aircraft: AircraftModelKey): void {
    this.selectedAircraft = aircraft;
    this.planeA26Btn.classList.toggle('active', aircraft === 'douglas_a26');
    this.planeSovietBtn.classList.toggle('active', aircraft === 'soviet_plane');
    this.aircraftRail.style.setProperty('--rail-cursor-y', aircraft === 'douglas_a26' ? '12%' : '62%');

    if (aircraft === 'douglas_a26') {
      this.planeNameEl.textContent = 'DOUGLAS A-26 INVADER';
      this.planeRoleEl.textContent = '[ ATTACK / HEAVY FIGHTER • SKIN:01 ]';
      this.planeDescEl.textContent =
        'Bombardeiro leve bimotor de ataque ao solo com blindagem reforçada e suporte para até 4 mísseis sob as asas.';
      this.specSpdEl.style.width = '78%';
      this.specMobEl.style.width = '72%';
      this.specStbEl.style.width = '86%';
      this.specA2aEl.style.width = '74%';
      this.specA2gEl.style.width = '92%';
      this.specArmEl.style.width = '88%';
    } else {
      this.planeNameEl.textContent = 'CAÇA SOVIÉTICO WWII';
      this.planeRoleEl.textContent = '[ AIR SUPERIORITY FIGHTER • SKIN:01 ]';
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
    } else if (state === 'paused') {
      this.pauseCard.classList.remove('hidden');
    } else if (state === 'victory' || state === 'defeat') {
      this.debriefCard.classList.remove('hidden');
      const isWin = state === 'victory';
      this.debriefTag.textContent = isWin ? '[ MISSION ACCOMPLISHED ]' : '[ AIRCRAFT LOST ]';
      this.debriefTitle.textContent = isWin ? 'VITÓRIA TÁTICA' : 'MISSÃO FRACASSADA';
      this.debriefTitle.style.color = isWin ? '#E8F9FF' : '#FFD6D6';
      this.debriefSummary.textContent = isWin
        ? 'Todos os caças hostis e alvos terrestres estratégicos (TGT) foram neutralizados.'
        : 'Sua aeronave foi abatida ou colidiu com o terreno. Reorganize a aproximação e tente novamente.';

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
