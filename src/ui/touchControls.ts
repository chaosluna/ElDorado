import { GameMode, GunMode } from '../core/types';
import { InputManager } from '../input/inputManager';

export interface TouchSyncData {
  mode: GameMode;
  gunMode: GunMode;
  interactTouchLabel: string | null;
  dozeTouchLabel: string | null;
  lockedTargetShortName: string | null;
  beaconActive: boolean;
  beaconCooldown: boolean;
}

export class TouchControlsUI {
  private readonly root: HTMLDivElement;
  private readonly leftZone: HTMLDivElement;
  private readonly leftKnob: HTMLDivElement;
  private readonly leftLabel: HTMLDivElement;
  private readonly rightZone: HTMLDivElement;
  private readonly rightKnob: HTMLDivElement;
  private readonly modeBtn: HTMLButtonElement;
  private readonly beaconBtn: HTMLButtonElement;
  private readonly jumpBtn: HTMLButtonElement;
  private readonly interactBtn: HTMLButtonElement;
  private readonly dozeBtn: HTMLButtonElement;
  private readonly lockBtn: HTMLButtonElement;
  private readonly brakeBtn: HTMLButtonElement;
  private readonly portraitHint: HTMLDivElement;

  private leftTouchId: number | null = null;
  private rightTouchId: number | null = null;
  private jumpTouchId: number | null = null;
  private brakeTouchId: number | null = null;
  private input: InputManager;

  // Dirty-checking cache to eliminate redundant 60Hz DOM updates
  private lastInSpace: boolean | null = null;
  private lastGunMode: GunMode | null = null;
  private lastInteractLabel: string | null | undefined = undefined;
  private lastDozeLabel: string | null | undefined = undefined;
  private lastLockedName: string | null | undefined = undefined;
  private lastBeaconState = '';

  constructor(container: HTMLElement, input: InputManager) {
    this.input = input;

    this.root = document.createElement('div');
    this.root.className = 'touch-overlay';

    // Left virtual joystick (Movement + deliberate Upward Jetpack / Space Thruster)
    this.leftZone = document.createElement('div');
    this.leftZone.className = 'joystick-zone left';
    this.leftLabel = document.createElement('div');
    this.leftLabel.className = 'joystick-jet-arc';
    this.leftLabel.textContent = '▲ 顶推喷气';
    this.leftKnob = document.createElement('div');
    this.leftKnob.className = 'joystick-knob';
    this.leftZone.append(this.leftLabel, this.leftKnob);

    // Right aim virtual joystick (Aim + Auto-fire sampling gun)
    this.rightZone = document.createElement('div');
    this.rightZone.className = 'joystick-zone right';
    const rightLabel = document.createElement('div');
    rightLabel.className = 'joystick-jet-arc';
    rightLabel.textContent = '瞄准 · 自动发射';
    this.rightKnob = document.createElement('div');
    this.rightKnob.className = 'joystick-knob';
    this.rightZone.append(rightLabel, this.rightKnob);

    // Right action button cluster
    const btnGroup = document.createElement('div');
    btnGroup.className = 'touch-right-buttons';

    this.interactBtn = document.createElement('button');
    this.interactBtn.type = 'button';
    this.interactBtn.className = 'touch-action-btn interact';
    this.interactBtn.textContent = '交互';

    this.dozeBtn = document.createElement('button');
    this.dozeBtn.type = 'button';
    this.dozeBtn.className = 'touch-action-btn doze';
    this.dozeBtn.textContent = '打盹 +30s';

    this.jumpBtn = document.createElement('button');
    this.jumpBtn.type = 'button';
    this.jumpBtn.className = 'touch-action-btn jump';
    this.jumpBtn.textContent = '跳跃 / 喷气';

    this.modeBtn = document.createElement('button');
    this.modeBtn.type = 'button';
    this.modeBtn.className = 'touch-action-btn mode-vacuum';
    this.modeBtn.textContent = '吸 / 融冰';

    this.beaconBtn = document.createElement('button');
    this.beaconBtn.type = 'button';
    this.beaconBtn.className = 'touch-action-btn beacon';
    this.beaconBtn.textContent = '信标';

    this.lockBtn = document.createElement('button');
    this.lockBtn.type = 'button';
    this.lockBtn.className = 'touch-action-btn lock';
    this.lockBtn.textContent = '锁定目标';

    this.brakeBtn = document.createElement('button');
    this.brakeBtn.type = 'button';
    this.brakeBtn.className = 'touch-action-btn brake';
    this.brakeBtn.textContent = '惯性减速';

    btnGroup.append(
      this.interactBtn,
      this.dozeBtn,
      this.beaconBtn,
      this.jumpBtn,
      this.modeBtn,
      this.lockBtn,
      this.brakeBtn
    );
    this.root.append(this.leftZone, this.rightZone, btnGroup);

    this.portraitHint = document.createElement('div');
    this.portraitHint.className = 'portrait-hint';
    this.portraitHint.textContent = '建议横屏游玩以获得更佳视野';

    container.append(this.root, this.portraitHint);
    this.bindTouchEvents();
  }

  public resetTouches(): void {
    this.leftTouchId = null;
    this.rightTouchId = null;
    this.jumpTouchId = null;
    this.brakeTouchId = null;
    this.leftKnob.style.transform = 'translate(0px, 0px)';
    this.rightKnob.style.transform = 'translate(0px, 0px)';
    this.jumpBtn.classList.remove('active');
    this.brakeBtn.classList.remove('active');
    this.input.setTouchLeftStick(0, 0);
    this.input.setTouchRightStick(0, 0, false);
    this.input.setTouchJump(false);
    this.input.setTouchBrake(false);
  }

  public sync(data: TouchSyncData): void {
    const inSpace = data.mode === 'SPACE';
    if (inSpace !== this.lastInSpace) {
      this.lastInSpace = inSpace;
      this.leftLabel.textContent = inSpace ? '360° 惯性推进' : '▲ 顶推喷气';
      this.rightZone.style.display = inSpace ? 'none' : 'flex';
      this.modeBtn.style.display = inSpace ? 'none' : 'block';
      this.beaconBtn.style.display = inSpace ? 'none' : 'block';
      this.jumpBtn.style.display = inSpace ? 'none' : 'block';
      this.lockBtn.classList.toggle('visible', inSpace);
      this.brakeBtn.classList.toggle('visible', inSpace);
      this.root.classList.toggle('space-mode', inSpace);
    }

    if (data.gunMode !== this.lastGunMode) {
      this.lastGunMode = data.gunMode;
      if (data.gunMode === 'vacuum') {
        this.modeBtn.className = 'touch-action-btn mode-vacuum';
        this.modeBtn.textContent = '吸 / 融冰';
      } else {
        this.modeBtn.className = 'touch-action-btn mode-spray';
        this.modeBtn.textContent = '喷射沙粒';
      }
    }

    if (data.interactTouchLabel !== this.lastInteractLabel) {
      this.lastInteractLabel = data.interactTouchLabel;
      if (data.interactTouchLabel) {
        this.interactBtn.textContent = data.interactTouchLabel;
        this.interactBtn.classList.add('visible');
      } else {
        this.interactBtn.classList.remove('visible');
      }
    }

    const effectiveDoze = inSpace ? null : data.dozeTouchLabel;
    if (effectiveDoze !== this.lastDozeLabel) {
      this.lastDozeLabel = effectiveDoze;
      if (effectiveDoze) {
        this.dozeBtn.textContent = effectiveDoze;
        this.dozeBtn.classList.add('visible');
      } else {
        this.dozeBtn.classList.remove('visible');
      }
    }

    if (data.lockedTargetShortName !== this.lastLockedName) {
      this.lastLockedName = data.lockedTargetShortName;
      if (data.lockedTargetShortName) {
        this.lockBtn.textContent = `锁定：${data.lockedTargetShortName}`;
        this.lockBtn.classList.add('locked');
        this.brakeBtn.textContent = '匹配速度';
      } else {
        this.lockBtn.textContent = '锁定目标';
        this.lockBtn.classList.remove('locked');
        this.brakeBtn.textContent = '惯性减速';
      }
    }

    const beaconKey = `${data.beaconActive ? 1 : 0}:${data.beaconCooldown ? 1 : 0}`;
    if (beaconKey !== this.lastBeaconState) {
      this.lastBeaconState = beaconKey;
      this.beaconBtn.classList.toggle('deployed', data.beaconActive);
      this.beaconBtn.classList.toggle('cooling', !data.beaconActive && data.beaconCooldown);
      this.beaconBtn.textContent = data.beaconActive
        ? '收回信标'
        : data.beaconCooldown
          ? '冷却中'
          : '信标';
    }
  }

  private bindTouchEvents(): void {
    // Left joystick multi-touch handling
    this.leftZone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.leftTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        this.leftTouchId = t.identifier;
        this.updateStick(this.leftZone, this.leftKnob, t.clientX, t.clientY, (nx, ny) => {
          this.input.setTouchLeftStick(nx, ny);
        });
      },
      { passive: false }
    );

    // Right aim joystick multi-touch handling
    this.rightZone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.rightTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        this.rightTouchId = t.identifier;
        this.updateStick(this.rightZone, this.rightKnob, t.clientX, t.clientY, (nx, ny) => {
          this.input.setTouchRightStick(nx, ny, true);
        });
      },
      { passive: false }
    );

    window.addEventListener(
      'touchmove',
      (e) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.leftTouchId) {
            e.preventDefault();
            this.updateStick(this.leftZone, this.leftKnob, t.clientX, t.clientY, (nx, ny) => {
              this.input.setTouchLeftStick(nx, ny);
            });
          } else if (t.identifier === this.rightTouchId) {
            e.preventDefault();
            this.updateStick(this.rightZone, this.rightKnob, t.clientX, t.clientY, (nx, ny) => {
              this.input.setTouchRightStick(nx, ny, true);
            });
          }
        }
      },
      { passive: false }
    );

    const endTouch = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.leftTouchId) {
          this.leftTouchId = null;
          this.leftKnob.style.transform = 'translate(0px, 0px)';
          this.input.setTouchLeftStick(0, 0);
        }
        if (t.identifier === this.rightTouchId) {
          this.rightTouchId = null;
          this.rightKnob.style.transform = 'translate(0px, 0px)';
          this.input.setTouchRightStick(0, 0, false);
        }
        if (t.identifier === this.jumpTouchId) {
          this.jumpTouchId = null;
          this.jumpBtn.classList.remove('active');
          this.input.setTouchJump(false);
        }
        if (t.identifier === this.brakeTouchId) {
          this.brakeTouchId = null;
          this.brakeBtn.classList.remove('active');
          this.input.setTouchBrake(false);
        }
      }
    };
    window.addEventListener('touchend', endTouch, { passive: true });
    window.addEventListener('touchcancel', endTouch, { passive: true });
    window.addEventListener('blur', () => this.resetTouches());

    // Dedicated Jump / Jetpack button (zero accidental trigger while moving left/right!)
    this.jumpBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const t = e.changedTouches[0];
        if (t) this.jumpTouchId = t.identifier;
        this.jumpBtn.classList.add('active');
        this.input.setTouchJump(true);
      },
      { passive: false }
    );

    // [吸/喷] Toggle Button
    this.modeBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.input.toggleGunMode();
      },
      { passive: false }
    );

    // Scout Beacon Toggle Button
    this.beaconBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.input.triggerBeacon();
      },
      { passive: false }
    );

    // Smart Interact Button
    this.interactBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.input.triggerInteract();
      },
      { passive: false }
    );

    // Secondary Doze Button
    this.dozeBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.input.triggerDoze();
      },
      { passive: false }
    );

    // Space Lock Target Cycle Button
    this.lockBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.input.triggerCycleTarget();
      },
      { passive: false }
    );

    // Space Match Velocity / Brake Button
    this.brakeBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const t = e.changedTouches[0];
        if (t) this.brakeTouchId = t.identifier;
        this.brakeBtn.classList.add('active');
        this.input.setTouchBrake(true);
      },
      { passive: false }
    );
  }

  private updateStick(
    zone: HTMLDivElement,
    knob: HTMLDivElement,
    clientX: number,
    clientY: number,
    apply: (nx: number, ny: number) => void
  ): void {
    const rect = zone.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const maxR = Math.max(1, rect.width * 0.36);

    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }

    knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    apply(dx / maxR, dy / maxR);
  }
}
