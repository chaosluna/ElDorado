import { GunMode } from '../core/types';

export interface InputSnapshot {
  moveX: number;
  moveY: number;
  jumpPressed: boolean;
  jumpHeld: boolean;
  jetpackHeld: boolean;
  aimAngle: number;
  gunFiring: boolean;
  effectiveGunMode: GunMode;
  interactPressed: boolean;
  brakeHeld: boolean;
}

export class InputManager {
  public gunMode: GunMode = 'vacuum';
  public isTouchDevice = false;

  private keys = new Set<string>();
  private jumpEdgeQueued = false;
  private interactEdgeQueued = false;

  // Mouse state in viewport pixel coords (320x180)
  private mouseClientX = 0;
  private mouseClientY = 0;
  private mouseHasMoved = false;
  private mouseLeftDown = false;
  private mouseRightDown = false;

  // Touch virtual joystick states
  private touchLeftX = 0;
  private touchLeftY = 0;
  private touchRightX = 0;
  private touchRightY = 0;
  private touchRightActive = false;
  private touchBrakeHeld = false;
  private touchJetPrev = false;
  private lastAimAngle = 0;

  private canvas: HTMLCanvasElement;
  private onTouchDetected: () => void;
  private onToggleLog: () => void;
  private onEscape: () => void;

  // Viewport transform info provided by renderer so mouse coords map accurately to 320x180
  private viewRect = { x: 0, y: 0, w: 320, h: 180, internalW: 320, internalH: 180 };

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: {
      onTouchDetected: () => void;
      onToggleLog: () => void;
      onEscape: () => void;
    }
  ) {
    this.canvas = canvas;
    this.onTouchDetected = callbacks.onTouchDetected;
    this.onToggleLog = callbacks.onToggleLog;
    this.onEscape = callbacks.onEscape;
    this.bindEvents();
  }

  public setViewportRect(
    x: number,
    y: number,
    w: number,
    h: number,
    internalW: number,
    internalH: number
  ): void {
    this.viewRect = { x, y, w, h, internalW, internalH };
  }

  public setTouchLeftStick(x: number, y: number): void {
    this.touchLeftX = x;
    this.touchLeftY = y;
  }

  public setTouchRightStick(x: number, y: number, active: boolean): void {
    this.touchRightX = x;
    this.touchRightY = y;
    this.touchRightActive = active;
    if (active && Math.hypot(x, y) > 0.15) {
      this.lastAimAngle = Math.atan2(y, x);
    }
  }

  public setTouchBrake(held: boolean): void {
    this.touchBrakeHeld = held;
  }

  public triggerInteract(): void {
    this.interactEdgeQueued = true;
  }

  public toggleGunMode(): GunMode {
    this.gunMode = this.gunMode === 'vacuum' ? 'spray' : 'vacuum';
    return this.gunMode;
  }

  public getCurrentAimAngle(): number {
    return this.lastAimAngle;
  }

  public clearTransient(): void {
    this.keys.clear();
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
    this.touchLeftX = 0;
    this.touchLeftY = 0;
    this.touchRightX = 0;
    this.touchRightY = 0;
    this.touchRightActive = false;
    this.touchBrakeHeld = false;
    this.touchJetPrev = false;
    this.jumpEdgeQueued = false;
    this.interactEdgeQueued = false;
  }

  public sample(playerScreenX: number, playerScreenY: number, modalOpen: boolean): InputSnapshot {
    if (modalOpen) {
      this.jumpEdgeQueued = false;
      this.interactEdgeQueued = false;
      return {
        moveX: 0,
        moveY: 0,
        jumpPressed: false,
        jumpHeld: false,
        jetpackHeld: false,
        aimAngle: this.lastAimAngle,
        gunFiring: false,
        effectiveGunMode: this.gunMode,
        interactPressed: false,
        brakeHeld: false,
      };
    }

    // Keyboard axes
    const kbLeft = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const kbRight = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const kbUp = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const kbDown = this.keys.has('KeyS') || this.keys.has('ArrowDown');

    let moveX = (kbRight ? 1 : 0) - (kbLeft ? 1 : 0);
    let moveY = (kbDown ? 1 : 0) - (kbUp ? 1 : 0);

    // Combine with touch left joystick
    if (Math.abs(this.touchLeftX) > 0.08 || Math.abs(this.touchLeftY) > 0.08) {
      moveX = this.touchLeftX;
      moveY = this.touchLeftY;
    }

    const kbJumpHeld = this.keys.has('Space') || kbUp;
    // Left joystick pushed upward past threshold automatically triggers jetpack!
    const touchJetpack = this.touchLeftY < -0.52;
    const touchJumpEdge = touchJetpack && !this.touchJetPrev;
    this.touchJetPrev = touchJetpack;
    const jetpackHeld = kbJumpHeld || touchJetpack;

    const jumpPressed = this.jumpEdgeQueued || touchJumpEdge;
    this.jumpEdgeQueued = false;

    const interactPressed = this.interactEdgeQueued;
    this.interactEdgeQueued = false;

    // Aim & Sampling Gun fire resolution
    let aimAngle = this.lastAimAngle;
    let gunFiring = false;
    let effectiveGunMode: GunMode = this.gunMode;

    if (this.touchRightActive && Math.hypot(this.touchRightX, this.touchRightY) > 0.22) {
      aimAngle = Math.atan2(this.touchRightY, this.touchRightX);
      this.lastAimAngle = aimAngle;
      gunFiring = true;
      effectiveGunMode = this.gunMode;
    } else if (!this.isTouchDevice && this.mouseHasMoved) {
      const rect = this.canvas.getBoundingClientRect();
      const canvasX = ((this.mouseClientX - rect.left) / Math.max(1, rect.width)) * this.canvas.width;
      const canvasY = ((this.mouseClientY - rect.top) / Math.max(1, rect.height)) * this.canvas.height;
      const sx = ((canvasX - this.viewRect.x) / Math.max(1, this.viewRect.w)) * this.viewRect.internalW;
      const sy = ((canvasY - this.viewRect.y) / Math.max(1, this.viewRect.h)) * this.viewRect.internalH;
      aimAngle = Math.atan2(sy - playerScreenY, sx - playerScreenX);
      this.lastAimAngle = aimAngle;

      if (this.mouseLeftDown) {
        gunFiring = true;
        effectiveGunMode = this.gunMode;
      } else if (this.mouseRightDown) {
        gunFiring = true;
        effectiveGunMode = this.gunMode === 'vacuum' ? 'spray' : 'vacuum';
      }
    } else if (Math.abs(moveX) > 0.2) {
      aimAngle = moveX > 0 ? 0 : Math.PI;
      this.lastAimAngle = aimAngle;
    }

    const brakeHeld =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.keys.has('Space') ||
      this.touchBrakeHeld;

    return {
      moveX,
      moveY,
      jumpPressed,
      jumpHeld: kbJumpHeld || touchJetpack,
      jetpackHeld,
      aimAngle,
      gunFiring,
      effectiveGunMode,
      interactPressed,
      brakeHeld,
    };
  }

  private bindEvents(): void {
    // Disable browser context menu & gesture zoom on canvas
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener(
      'gesturestart',
      (e) => e.preventDefault(),
      { passive: false } as AddEventListenerOptions
    );

    // Auto-detect touch devices on first touchstart
    const markTouch = () => {
      if (!this.isTouchDevice) {
        this.isTouchDevice = true;
        this.onTouchDetected();
      }
    };
    window.addEventListener('touchstart', markTouch, { passive: true });

    // Keyboard controls
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        this.onEscape();
        return;
      }
      if (e.code === 'Tab' || e.code === 'KeyL') {
        e.preventDefault();
        this.onToggleLog();
        return;
      }
      if (e.code === 'KeyQ' || e.code === 'KeyR') {
        this.toggleGunMode();
        return;
      }
      if ((e.code === 'KeyE' || e.code === 'KeyF') && !e.repeat) {
        this.interactEdgeQueued = true;
      }
      if ((e.code === 'Space' || e.code === 'KeyW' || e.code === 'ArrowUp') && !e.repeat) {
        this.jumpEdgeQueued = true;
      }
      if (
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.clearTransient();
    });

    // Mouse aiming & sampling gun firing
    this.canvas.addEventListener('mousemove', (e) => {
      this.mouseClientX = e.clientX;
      this.mouseClientY = e.clientY;
      this.mouseHasMoved = true;
    });

    this.canvas.addEventListener('mousedown', (e) => {
      this.mouseClientX = e.clientX;
      this.mouseClientY = e.clientY;
      this.mouseHasMoved = true;
      if (e.button === 0) this.mouseLeftDown = true;
      if (e.button === 2) this.mouseRightDown = true;
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseLeftDown = false;
      if (e.button === 2) this.mouseRightDown = false;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.toggleGunMode();
      },
      { passive: false }
    );
  }
}
