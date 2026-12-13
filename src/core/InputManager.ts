export interface FlightInput {
  pitch: number; // -1..1 (W = nose down / dive, S = pull up)
  roll: number; // -1..1 (A = roll left, D = roll right)
  yaw: number; // -1..1 (Q = yaw left, E = yaw right)
  throttleDelta: number; // -1..1 (Shift / Wheel Up = +, Ctrl / Wheel Down = -)
  fireGun: boolean; // Space or Left Mouse held
  fireMissile: boolean; // F, Right Mouse, or Enter (edge-triggered)
  cycleTarget: boolean; // R, C, Tab, or Middle Mouse (edge-triggered)
  deployFlares: boolean; // X or G (edge-triggered)
  switchWeapon: 0 | 1 | 2 | 3; // 0 = none, 1 = WEAPON1 (Digit1), 2 = WEAPON2 (Digit2), 3 = toggle (V)
  togglePause: boolean; // Escape (edge-triggered)
}

export class InputManager {
  private readonly keys = new Set<string>();
  private mouseLeftHeld = false;
  private missileQueued = false;
  private cycleTargetQueued = false;
  private flareQueued = false;
  private switchWeaponQueued: 0 | 1 | 2 | 3 = 0;
  private pauseQueued = false;
  private wheelThrottleDelta = 0;
  private prevGamepadButtons = new Set<number>();
  private mouseSteerEnabled = false;
  private flightActive = false;
  private mousePitch = 0;
  private mouseRoll = 0;
  private lockCanvas: HTMLCanvasElement | null = null;

  constructor() {
    try {
      this.mouseSteerEnabled = localStorage.getItem('op_horizon_mouse_steer') === '1';
    } catch {
      // ignore storage restrictions
    }
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('blur', this.onBlur);
  }

  public isMouseSteerEnabled(): boolean {
    return this.mouseSteerEnabled;
  }

  public setMouseSteerEnabled(enabled: boolean): void {
    this.mouseSteerEnabled = enabled;
    this.mousePitch = 0;
    this.mouseRoll = 0;
    try {
      localStorage.setItem('op_horizon_mouse_steer', enabled ? '1' : '0');
    } catch {
      // ignore
    }
    if (!enabled && document.pointerLockElement) {
      document.exitPointerLock?.();
    } else if (enabled && this.flightActive && this.lockCanvas) {
      this.lockCanvas.requestPointerLock?.();
    }
  }

  public setFlightActive(active: boolean, canvas?: HTMLCanvasElement): void {
    this.flightActive = active;
    if (canvas) this.lockCanvas = canvas;
    this.mousePitch = 0;
    this.mouseRoll = 0;
    document.body.classList.toggle('in-flight', active);

    if (active) {
      if (this.mouseSteerEnabled && this.lockCanvas) {
        this.lockCanvas.requestPointerLock?.();
      }
    } else if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
  }

  private isMenuTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(target.closest('#menu-overlay') || target.closest('button'));
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (
      e.code === 'Tab' ||
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (!this.keys.has(e.code)) {
      if (e.code === 'KeyF' || e.code === 'Enter') this.missileQueued = true;
      if (e.code === 'KeyR' || e.code === 'KeyC' || e.code === 'Tab') this.cycleTargetQueued = true;
      if (e.code === 'KeyX' || e.code === 'KeyG') this.flareQueued = true;
      if (e.code === 'KeyV') this.switchWeaponQueued = 3;
      if (e.code === 'Digit1') this.switchWeaponQueued = 1;
      if (e.code === 'Digit2') this.switchWeaponQueued = 2;
      if (e.code === 'Escape' || e.code === 'KeyP') this.pauseQueued = true;
    }
    this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (this.isMenuTarget(e.target)) return;
    if (this.flightActive && this.mouseSteerEnabled && !document.pointerLockElement && this.lockCanvas) {
      this.lockCanvas.requestPointerLock?.();
    }
    if (e.button === 0) {
      this.mouseLeftHeld = true;
    } else if (e.button === 2) {
      this.missileQueued = true;
    } else if (e.button === 1) {
      e.preventDefault();
      this.cycleTargetQueued = true;
    }
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.flightActive || !this.mouseSteerEnabled) return;
    if (document.pointerLockElement) {
      this.mouseRoll = clamp(this.mouseRoll + e.movementX * 0.0055, -1, 1);
      this.mousePitch = clamp(this.mousePitch + e.movementY * 0.0055, -1, 1);
    } else {
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      this.mouseRoll = Math.abs(nx) < 0.06 ? 0 : clamp(nx * 1.15, -1, 1);
      this.mousePitch = Math.abs(ny) < 0.06 ? 0 : clamp(ny * 1.15, -1, 1);
    }
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.mouseLeftHeld = false;
    }
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    if (!this.isMenuTarget(e.target)) {
      e.preventDefault();
    }
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.isMenuTarget(e.target)) return;
    // Scroll up = throttle up, scroll down = throttle down
    this.wheelThrottleDelta += e.deltaY < 0 ? 1 : -1;
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.mouseLeftHeld = false;
    this.wheelThrottleDelta = 0;
  };

  public triggerCycleTarget(): void {
    this.cycleTargetQueued = true;
  }

  public poll(): FlightInput {
    let pitch = 0;
    let roll = 0;
    let yaw = 0;
    let throttleDelta = 0;

    // Ace Combat style: W pitches nose down (dive), S pulls nose up (climb)
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) pitch -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) pitch += 1;

    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) roll -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) roll += 1;

    if (this.keys.has('KeyQ')) yaw += 1;
    if (this.keys.has('KeyE')) yaw -= 1;

    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) throttleDelta += 1;
    // Z = browser-safe Airbrake / Decelerate (avoids Ctrl+W / Ctrl+S browser shortcuts!)
    if (this.keys.has('KeyZ')) throttleDelta -= 1;

    if (this.mouseSteerEnabled && this.flightActive) {
      roll = clamp(roll + this.mouseRoll, -1, 1);
      pitch = clamp(pitch + this.mousePitch, -1, 1);
      if (document.pointerLockElement) {
        // Gentle self-centering decay in pointer-lock mode
        this.mouseRoll *= 0.88;
        this.mousePitch *= 0.88;
        if (Math.abs(this.mouseRoll) < 0.01) this.mouseRoll = 0;
        if (Math.abs(this.mousePitch) < 0.01) this.mousePitch = 0;
      }
    }

    if (this.wheelThrottleDelta !== 0) {
      throttleDelta += clamp(this.wheelThrottleDelta * 3, -2, 2);
      this.wheelThrottleDelta = 0;
    }

    let fireGun = this.keys.has('Space') || this.mouseLeftHeld;
    let fireMissile = this.missileQueued;
    let cycleTarget = this.cycleTargetQueued;
    const deployFlares = this.flareQueued;
    const switchWeapon = this.switchWeaponQueued;
    let togglePause = this.pauseQueued;

    this.missileQueued = false;
    this.cycleTargetQueued = false;
    this.flareQueued = false;
    this.switchWeaponQueued = 0;
    this.pauseQueued = false;

    // Gamepad API support
    const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = gamepads[0];
    if (gp) {
      const deadzone = 0.15;
      const lx = Math.abs(gp.axes[0] ?? 0) > deadzone ? gp.axes[0] : 0;
      const ly = Math.abs(gp.axes[1] ?? 0) > deadzone ? gp.axes[1] : 0;
      roll = clamp(roll + lx, -1, 1);
      pitch = clamp(pitch + ly, -1, 1);

      const rt = gp.buttons[7]?.value ?? 0;
      const lt = gp.buttons[6]?.value ?? 0;
      if (rt > 0.1) throttleDelta = Math.max(throttleDelta, rt);
      if (lt > 0.1) throttleDelta = Math.min(throttleDelta, -lt);

      if (gp.buttons[4]?.pressed) yaw += 1;
      if (gp.buttons[5]?.pressed) yaw -= 1;
      if (gp.buttons[0]?.pressed) fireGun = true;

      const checkEdge = (idx: number): boolean => {
        const pressed = Boolean(gp.buttons[idx]?.pressed);
        const was = this.prevGamepadButtons.has(idx);
        if (pressed) this.prevGamepadButtons.add(idx);
        else this.prevGamepadButtons.delete(idx);
        return pressed && !was;
      };

      if (checkEdge(1)) fireMissile = true;
      if (checkEdge(3)) cycleTarget = true;
      if (checkEdge(9)) togglePause = true;
    }

    return {
      pitch: clamp(pitch, -1, 1),
      roll: clamp(roll, -1, 1),
      yaw: clamp(yaw, -1, 1),
      throttleDelta: clamp(throttleDelta, -2, 2),
      fireGun,
      fireMissile,
      cycleTarget,
      deployFlares,
      switchWeapon,
      togglePause,
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('blur', this.onBlur);
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
