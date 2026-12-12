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
  private readonly btnGroup: HTMLDivElement;
  private readonly portraitTopBar: HTMLDivElement;
  private readonly portraitThumbRow: HTMLDivElement;
  private readonly portraitCenterSlot: HTMLDivElement;
  private readonly portraitSpaceCol: HTMLDivElement;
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

  private leftTouchId: number | null = null;
  private rightTouchId: number | null = null;
  private jumpTouchId: number | null = null;
  private brakeTouchId: number | null = null;
  private mouseStick: 'left' | 'right' | null = null;
  private mouseHoldBtn: 'jump' | 'brake' | null = null;
  private leftStickRect: { cx: number; cy: number; maxR: number } | null = null;
  private rightStickRect: { cx: number; cy: number; maxR: number } | null = null;
  private lastTouchMs = -10000;
  private input: InputManager;
  private isPortrait = false;
  private appliedPortrait: boolean | null = null;
  private appliedSpace: boolean | null = null;

  // Dirty-checking cache to eliminate redundant 60Hz DOM updates
  private lastInSpace: boolean | null = null;
  private lastGunMode: GunMode | null = null;
  private lastInteractLabel: string | null | undefined = undefined;
  private lastDozeLabel: string | null | undefined = undefined;
  private lastLockedName: string | null | undefined = undefined;
  private lastBeaconMask = -1;
  private lastLeftKnobX = 0;
  private lastLeftKnobY = 0;
  private lastRightKnobX = 0;
  private lastRightKnobY = 0;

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

    // Right action button cluster (landscape) + Portrait deck slots
    this.btnGroup = document.createElement('div');
    this.btnGroup.className = 'touch-right-buttons';

    this.portraitTopBar = document.createElement('div');
    this.portraitTopBar.className = 'touch-portrait-bar';

    this.portraitThumbRow = document.createElement('div');
    this.portraitThumbRow.className = 'touch-portrait-thumbs';

    this.portraitCenterSlot = document.createElement('div');
    this.portraitCenterSlot.className = 'touch-portrait-center';

    this.portraitSpaceCol = document.createElement('div');
    this.portraitSpaceCol.className = 'touch-portrait-space-col';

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

    this.btnGroup.append(
      this.interactBtn,
      this.dozeBtn,
      this.beaconBtn,
      this.jumpBtn,
      this.modeBtn,
      this.lockBtn,
      this.brakeBtn
    );
    this.root.append(this.leftZone, this.rightZone, this.btnGroup);
    this.appliedPortrait = false;
    this.appliedSpace = false;

    container.append(this.root);
    this.bindTouchEvents();
  }

  public setPortraitLayout(isPortrait: boolean): void {
    this.isPortrait = isPortrait;
    this.leftStickRect = null;
    this.rightStickRect = null;
    this.applyLayout();
  }

  private applyLayout(): void {
    const inSpace = Boolean(this.lastInSpace);
    if (this.appliedPortrait === this.isPortrait && this.appliedSpace === inSpace) {
      return;
    }
    this.appliedPortrait = this.isPortrait;
    this.appliedSpace = inSpace;

    if (!this.isPortrait) {
      this.btnGroup.replaceChildren(
        this.interactBtn,
        this.dozeBtn,
        this.beaconBtn,
        this.jumpBtn,
        this.modeBtn,
        this.lockBtn,
        this.brakeBtn
      );
      this.root.replaceChildren(this.leftZone, this.rightZone, this.btnGroup);
      return;
    }

    if (inSpace) {
      this.portraitTopBar.replaceChildren();
      this.portraitSpaceCol.replaceChildren(this.interactBtn, this.lockBtn, this.brakeBtn);
      this.portraitThumbRow.replaceChildren(this.leftZone, this.portraitSpaceCol);
      this.root.replaceChildren(this.portraitThumbRow);
    } else {
      this.portraitTopBar.replaceChildren(
        this.modeBtn,
        this.beaconBtn,
        this.dozeBtn,
        this.interactBtn
      );
      this.portraitCenterSlot.replaceChildren(this.jumpBtn);
      this.portraitThumbRow.replaceChildren(
        this.leftZone,
        this.portraitCenterSlot,
        this.rightZone
      );
      this.root.replaceChildren(this.portraitTopBar, this.portraitThumbRow);
    }
  }

  public resetTouches(): void {
    this.leftTouchId = null;
    this.rightTouchId = null;
    this.jumpTouchId = null;
    this.brakeTouchId = null;
    this.mouseStick = null;
    this.mouseHoldBtn = null;
    this.leftStickRect = null;
    this.rightStickRect = null;
    this.lastLeftKnobX = 0;
    this.lastLeftKnobY = 0;
    this.lastRightKnobX = 0;
    this.lastRightKnobY = 0;
    this.leftKnob.style.transform = 'translate3d(0px, 0px, 0px)';
    this.rightKnob.style.transform = 'translate3d(0px, 0px, 0px)';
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
      this.applyLayout();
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

    const beaconMask = (data.beaconActive ? 1 : 0) | (data.beaconCooldown ? 2 : 0);
    if (beaconMask !== this.lastBeaconMask) {
      this.lastBeaconMask = beaconMask;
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
    const isFreshMouse = (e: MouseEvent): boolean =>
      e.button === 0 && performance.now() - this.lastTouchMs > 650;

    // Prevent dead-space taps inside portrait bottom console deck from triggering canvas clicks
    this.root.addEventListener(
      'touchstart',
      (e) => {
        if (this.isPortrait) {
          e.stopPropagation();
        }
      },
      { passive: true }
    );
    this.root.addEventListener('mousedown', (e) => {
      if (this.isPortrait) {
        e.stopPropagation();
      }
    });

    // Left joystick multi-touch handling
    this.leftZone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.lastTouchMs = performance.now();
        if (this.leftTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        this.leftTouchId = t.identifier;
        this.leftStickRect = this.measureStickRect(this.leftZone);
        this.updateStick('left', this.leftZone, this.leftKnob, t.clientX, t.clientY);
      },
      { passive: false }
    );

    this.leftZone.addEventListener('mousedown', (e) => {
      if (!isFreshMouse(e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.mouseStick = 'left';
      this.leftStickRect = this.measureStickRect(this.leftZone);
      this.updateStick('left', this.leftZone, this.leftKnob, e.clientX, e.clientY);
    });

    // Right aim joystick multi-touch handling
    this.rightZone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.lastTouchMs = performance.now();
        if (this.rightTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        this.rightTouchId = t.identifier;
        this.rightStickRect = this.measureStickRect(this.rightZone);
        this.updateStick('right', this.rightZone, this.rightKnob, t.clientX, t.clientY);
      },
      { passive: false }
    );

    this.rightZone.addEventListener('mousedown', (e) => {
      if (!isFreshMouse(e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.mouseStick = 'right';
      this.rightStickRect = this.measureStickRect(this.rightZone);
      this.updateStick('right', this.rightZone, this.rightKnob, e.clientX, e.clientY);
    });

    window.addEventListener(
      'touchmove',
      (e) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.leftTouchId) {
            e.preventDefault();
            this.updateStick('left', this.leftZone, this.leftKnob, t.clientX, t.clientY);
          } else if (t.identifier === this.rightTouchId) {
            e.preventDefault();
            this.updateStick('right', this.rightZone, this.rightKnob, t.clientX, t.clientY);
          }
        }
      },
      { passive: false }
    );

    window.addEventListener('mousemove', (e) => {
      if (this.mouseStick === 'left') {
        this.updateStick('left', this.leftZone, this.leftKnob, e.clientX, e.clientY);
      } else if (this.mouseStick === 'right') {
        this.updateStick('right', this.rightZone, this.rightKnob, e.clientX, e.clientY);
      }
    });

    const endTouch = (e: TouchEvent) => {
      this.lastTouchMs = performance.now();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.leftTouchId) {
          this.leftTouchId = null;
          this.leftStickRect = null;
          this.lastLeftKnobX = 0;
          this.lastLeftKnobY = 0;
          this.leftKnob.style.transform = 'translate3d(0px, 0px, 0px)';
          this.input.setTouchLeftStick(0, 0);
        }
        if (t.identifier === this.rightTouchId) {
          this.rightTouchId = null;
          this.rightStickRect = null;
          this.lastRightKnobX = 0;
          this.lastRightKnobY = 0;
          this.rightKnob.style.transform = 'translate3d(0px, 0px, 0px)';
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
    window.addEventListener('mouseup', () => {
      if (this.mouseStick === 'left') {
        this.mouseStick = null;
        this.leftStickRect = null;
        this.lastLeftKnobX = 0;
        this.lastLeftKnobY = 0;
        this.leftKnob.style.transform = 'translate3d(0px, 0px, 0px)';
        this.input.setTouchLeftStick(0, 0);
      } else if (this.mouseStick === 'right') {
        this.mouseStick = null;
        this.rightStickRect = null;
        this.lastRightKnobX = 0;
        this.lastRightKnobY = 0;
        this.rightKnob.style.transform = 'translate3d(0px, 0px, 0px)';
        this.input.setTouchRightStick(0, 0, false);
      }
      if (this.mouseHoldBtn === 'jump') {
        this.mouseHoldBtn = null;
        this.jumpBtn.classList.remove('active');
        this.input.setTouchJump(false);
      } else if (this.mouseHoldBtn === 'brake') {
        this.mouseHoldBtn = null;
        this.brakeBtn.classList.remove('active');
        this.input.setTouchBrake(false);
      }
    });
    window.addEventListener('blur', () => this.resetTouches());

    const bindTapBtn = (btn: HTMLButtonElement, fn: () => void) => {
      btn.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.lastTouchMs = performance.now();
          fn();
        },
        { passive: false }
      );
      btn.addEventListener('mousedown', (e) => {
        if (!isFreshMouse(e)) return;
        e.preventDefault();
        e.stopPropagation();
        fn();
      });
    };

    // Dedicated Jump / Jetpack button (zero accidental trigger while moving left/right!)
    this.jumpBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.lastTouchMs = performance.now();
        const t = e.changedTouches[0];
        if (t) this.jumpTouchId = t.identifier;
        this.jumpBtn.classList.add('active');
        this.input.setTouchJump(true);
      },
      { passive: false }
    );
    this.jumpBtn.addEventListener('mousedown', (e) => {
      if (!isFreshMouse(e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.mouseHoldBtn = 'jump';
      this.jumpBtn.classList.add('active');
      this.input.setTouchJump(true);
    });

    // [吸/喷] Toggle Button, Scout Beacon, Smart Interact, Secondary Doze, Space Lock Target
    bindTapBtn(this.modeBtn, () => this.input.toggleGunMode());
    bindTapBtn(this.beaconBtn, () => this.input.triggerBeacon());
    bindTapBtn(this.interactBtn, () => this.input.triggerInteract());
    bindTapBtn(this.dozeBtn, () => this.input.triggerDoze());
    bindTapBtn(this.lockBtn, () => this.input.triggerCycleTarget());

    // Space Match Velocity / Brake Button
    this.brakeBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.lastTouchMs = performance.now();
        const t = e.changedTouches[0];
        if (t) this.brakeTouchId = t.identifier;
        this.brakeBtn.classList.add('active');
        this.input.setTouchBrake(true);
      },
      { passive: false }
    );
    this.brakeBtn.addEventListener('mousedown', (e) => {
      if (!isFreshMouse(e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.mouseHoldBtn = 'brake';
      this.brakeBtn.classList.add('active');
      this.input.setTouchBrake(true);
    });
  }

  private measureStickRect(zone: HTMLDivElement): { cx: number; cy: number; maxR: number } {
    const rect = zone.getBoundingClientRect();
    return {
      cx: rect.left + rect.width * 0.5,
      cy: rect.top + rect.height * 0.5,
      maxR: Math.max(1, rect.width * 0.36),
    };
  }

  private updateStick(
    side: 'left' | 'right',
    zone: HTMLDivElement,
    knob: HTMLDivElement,
    clientX: number,
    clientY: number
  ): void {
    let cached = side === 'left' ? this.leftStickRect : this.rightStickRect;
    if (!cached) {
      cached = this.measureStickRect(zone);
      if (side === 'left') this.leftStickRect = cached;
      else this.rightStickRect = cached;
    }
    const { cx, cy, maxR } = cached;

    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }

    if (side === 'left') {
      if (Math.abs(dx - this.lastLeftKnobX) >= 0.5 || Math.abs(dy - this.lastLeftKnobY) >= 0.5) {
        this.lastLeftKnobX = dx;
        this.lastLeftKnobY = dy;
        knob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px)`;
      }
      this.input.setTouchLeftStick(dx / maxR, dy / maxR);
    } else {
      if (Math.abs(dx - this.lastRightKnobX) >= 0.5 || Math.abs(dy - this.lastRightKnobY) >= 0.5) {
        this.lastRightKnobX = dx;
        this.lastRightKnobY = dy;
        knob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px)`;
      }
      this.input.setTouchRightStick(dx / maxR, dy / maxR, true);
    }
  }
}
