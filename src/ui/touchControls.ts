import { GameMode, GunMode } from '../core/types';
import { InputManager } from '../input/inputManager';

export class TouchControlsUI {
  private readonly root: HTMLDivElement;
  private readonly leftZone: HTMLDivElement;
  private readonly leftKnob: HTMLDivElement;
  private readonly leftLabel: HTMLDivElement;
  private readonly rightZone: HTMLDivElement;
  private readonly rightKnob: HTMLDivElement;
  private readonly modeBtn: HTMLButtonElement;
  private readonly interactBtn: HTMLButtonElement;
  private readonly brakeBtn: HTMLButtonElement;
  private readonly portraitHint: HTMLDivElement;

  private leftTouchId: number | null = null;
  private rightTouchId: number | null = null;
  private input: InputManager;

  constructor(container: HTMLElement, input: InputManager) {
    this.input = input;

    this.root = document.createElement('div');
    this.root.className = 'touch-overlay';

    // Left virtual joystick (Movement + Upward Jetpack / Space Thruster)
    this.leftZone = document.createElement('div');
    this.leftZone.className = 'joystick-zone left';
    this.leftLabel = document.createElement('div');
    this.leftLabel.className = 'joystick-jet-arc';
    this.leftLabel.textContent = '▲ 上推喷气';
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

    // Right action button cluster: Smart Interact + [吸/喷] Toggle + Space Brake
    const btnGroup = document.createElement('div');
    btnGroup.className = 'touch-right-buttons';

    this.interactBtn = document.createElement('button');
    this.interactBtn.type = 'button';
    this.interactBtn.className = 'touch-action-btn interact';
    this.interactBtn.textContent = '交互';

    this.modeBtn = document.createElement('button');
    this.modeBtn.type = 'button';
    this.modeBtn.className = 'touch-action-btn mode-vacuum';
    this.modeBtn.textContent = '吸 / 融冰';

    this.brakeBtn = document.createElement('button');
    this.brakeBtn.type = 'button';
    this.brakeBtn.className = 'touch-action-btn brake';
    this.brakeBtn.textContent = '惯性减速';

    btnGroup.append(this.interactBtn, this.modeBtn, this.brakeBtn);
    this.root.append(this.leftZone, this.rightZone, btnGroup);

    this.portraitHint = document.createElement('div');
    this.portraitHint.className = 'portrait-hint';
    this.portraitHint.textContent = '建议横屏游玩以获得更佳视野';

    container.append(this.root, this.portraitHint);
    this.bindTouchEvents();
  }

  public sync(
    mode: GameMode,
    gunMode: GunMode,
    interactTouchLabel: string | null
  ): void {
    const inSpace = mode === 'SPACE';
    this.leftLabel.textContent = inSpace ? '360° 惯性推进' : '▲ 上推喷气';
    this.rightZone.style.display = inSpace ? 'none' : 'flex';
    this.modeBtn.style.display = inSpace ? 'none' : 'block';
    this.brakeBtn.classList.toggle('visible', inSpace);

    if (gunMode === 'vacuum') {
      this.modeBtn.className = 'touch-action-btn mode-vacuum';
      this.modeBtn.textContent = '吸 / 融冰';
    } else {
      this.modeBtn.className = 'touch-action-btn mode-spray';
      this.modeBtn.textContent = '喷射沙粒';
    }

    if (interactTouchLabel) {
      this.interactBtn.textContent = interactTouchLabel;
      this.interactBtn.classList.add('visible');
    } else {
      this.interactBtn.classList.remove('visible');
    }
  }

  private bindTouchEvents(): void {
    // Left joystick multi-touch handling
    this.leftZone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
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
      }
    };
    window.addEventListener('touchend', endTouch, { passive: true });
    window.addEventListener('touchcancel', endTouch, { passive: true });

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

    // Space Brake Button
    this.brakeBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.input.setTouchBrake(true);
      },
      { passive: false }
    );
    const releaseBrake = () => this.input.setTouchBrake(false);
    this.brakeBtn.addEventListener('touchend', releaseBrake, { passive: true });
    this.brakeBtn.addEventListener('touchcancel', releaseBrake, { passive: true });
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
    const maxR = rect.width * 0.36;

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
