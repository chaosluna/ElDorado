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
  dozePressed: boolean;
  beaconPressed: boolean;
  brakeHeld: boolean;
  matchVelocityPressed: boolean;
  cycleTargetPressed: boolean;
  touchRightActive: boolean;
}

export class InputManager {
  public gunMode: GunMode = 'vacuum';
  public isTouchDevice: boolean;

  private keys = new Set<string>();
  private jumpEdgeQueued = false;
  private interactEdgeQueued = false;
  private dozeEdgeQueued = false;
  private beaconEdgeQueued = false;
  private matchVelocityEdgeQueued = false;
  private cycleTargetEdgeQueued = false;

  // Mouse state in client coords & cached canvas rect (refreshed only on resize)
  private mouseClientX = 0;
  private mouseClientY = 0;
  private mouseHasMoved = false;
  private mouseLeftDown = false;
  private mouseRightDown = false;
  private canvasRect: { left: number; top: number; width: number; height: number };

  // Dynamic input-source hot-switching guard against synthesized compatibility mouse events
  private lastTouchTimestamp = -10000;

  // Touch virtual joystick & button states
  private touchLeftX = 0;
  private touchLeftY = 0;
  private touchRightX = 0;
  private touchRightY = 0;
  private touchRightActive = false;
  private touchBrakeHeld = false;
  private touchJumpHeld = false;
  private touchJetPrev = false;
  private lastAimAngle = 0;

  private canvas: HTMLCanvasElement;
  private onInputModeChange: (isTouch: boolean) => void;
  private onToggleLog: () => void;
  private onEscape: () => void;
  private onCanvasClick: (canvasX: number, canvasY: number) => void;
  private onKeyDownIntercept?: (e: KeyboardEvent) => boolean;
  private isWheelBlocked?: () => boolean;

  // Viewport transform info provided by renderer so mouse coords map accurately to 320x180
  private viewRect = { x: 0, y: 0, w: 320, h: 180, internalW: 320, internalH: 180 };
  private readonly snapOut: InputSnapshot = {
    moveX: 0,
    moveY: 0,
    jumpPressed: false,
    jumpHeld: false,
    jetpackHeld: false,
    aimAngle: 0,
    gunFiring: false,
    effectiveGunMode: 'vacuum',
    interactPressed: false,
    dozePressed: false,
    beaconPressed: false,
    brakeHeld: false,
    matchVelocityPressed: false,
    cycleTargetPressed: false,
    touchRightActive: false,
  };

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: {
      onInputModeChange: (isTouch: boolean) => void;
      onToggleLog: () => void;
      onEscape: () => void;
      onCanvasClick: (canvasX: number, canvasY: number) => void;
      onKeyDownIntercept?: (e: KeyboardEvent) => boolean;
      isWheelBlocked?: () => boolean;
    }
  ) {
    this.canvas = canvas;
    this.onInputModeChange = callbacks.onInputModeChange;
    this.onToggleLog = callbacks.onToggleLog;
    this.onEscape = callbacks.onEscape;
    this.onCanvasClick = callbacks.onCanvasClick;
    this.onKeyDownIntercept = callbacks.onKeyDownIntercept;
    this.isWheelBlocked = callbacks.isWheelBlocked;

    this.isTouchDevice = InputManager.detectInitialTouch();
    this.canvasRect = { left: 0, top: 0, width: Math.max(1, window.innerWidth), height: Math.max(1, window.innerHeight) };
    this.refreshCanvasRect();
    this.bindEvents();
  }

  public static isCoarseNoHover(): boolean {
    if (typeof window.matchMedia !== 'function') return false;
    return (
      window.matchMedia('(pointer: coarse)').matches &&
      window.matchMedia('(hover: none)').matches
    );
  }

  public static detectInitialTouch(): boolean {
    const hasMatchMedia = typeof window.matchMedia === 'function';
    const coarse = hasMatchMedia && window.matchMedia('(pointer: coarse)').matches;
    const noHover = hasMatchMedia && window.matchMedia('(hover: none)').matches;
    const touchCapable = (navigator.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window;
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const minDim = Math.min(vw, vh);
    const maxDim = Math.max(vw, vh);
    const isPortrait = vh > vw;
    // Treat coarse-pointer phones/tablets (<=1024px), narrow portrait touch devices,
    // and phone-sized viewports (e.g. 844x390 landscape / 390x844 & 360x800 portrait) as touch-first.
    // Real mouse/keyboard input dynamically hot-switches back to PC mode on fine-pointer devices.
    const coarseCompact = vw <= 1024 && coarse;
    const narrowPortraitTouch = isPortrait && vw <= 820 && touchCapable;
    const mobileViewport = minDim <= 480 && maxDim <= 960;
    return coarse || coarseCompact || (noHover && touchCapable) || narrowPortraitTouch || mobileViewport;
  }

  public refreshCanvasRect(): void {
    const r = this.canvas.getBoundingClientRect();
    this.canvasRect = {
      left: r.left,
      top: r.top,
      width: Math.max(1, r.width),
      height: Math.max(1, r.height),
    };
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

  public setTouchJump(held: boolean): void {
    if (held && !this.touchJumpHeld) {
      this.jumpEdgeQueued = true;
    }
    this.touchJumpHeld = held;
  }

  public triggerInteract(): void {
    this.interactEdgeQueued = true;
  }

  public triggerDoze(): void {
    this.dozeEdgeQueued = true;
  }

  public triggerBeacon(): void {
    this.beaconEdgeQueued = true;
  }

  public triggerCycleTarget(): void {
    this.cycleTargetEdgeQueued = true;
  }

  public toggleGunMode(): GunMode {
    this.gunMode = this.gunMode === 'vacuum' ? 'spray' : 'vacuum';
    return this.gunMode;
  }

  public getCurrentAimAngle(): number {
    return this.lastAimAngle;
  }

  public getMouseScreenPos(): { sx: number; sy: number; clientX: number; clientY: number } | null {
    if (this.isTouchDevice || !this.mouseHasMoved) return null;
    const rect = this.canvasRect;
    const canvasX = ((this.mouseClientX - rect.left) / rect.width) * this.canvas.width;
    const canvasY = ((this.mouseClientY - rect.top) / rect.height) * this.canvas.height;
    const sx = ((canvasX - this.viewRect.x) / Math.max(1, this.viewRect.w)) * this.viewRect.internalW;
    const sy = ((canvasY - this.viewRect.y) / Math.max(1, this.viewRect.h)) * this.viewRect.internalH;
    if (sx < 0 || sx > this.viewRect.internalW || sy < 0 || sy > this.viewRect.internalH) {
      return null;
    }
    return { sx, sy, clientX: this.mouseClientX, clientY: this.mouseClientY };
  }

  public internalToClient(sx: number, sy: number): { clientX: number; clientY: number } {
    const canvasX = this.viewRect.x + (sx / Math.max(1, this.viewRect.internalW)) * this.viewRect.w;
    const canvasY = this.viewRect.y + (sy / Math.max(1, this.viewRect.internalH)) * this.viewRect.h;
    const cw = Math.max(1, this.canvas.width);
    const ch = Math.max(1, this.canvas.height);
    return {
      clientX: this.canvasRect.left + (canvasX / cw) * this.canvasRect.width,
      clientY: this.canvasRect.top + (canvasY / ch) * this.canvasRect.height,
    };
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
    this.touchJumpHeld = false;
    this.touchJetPrev = false;
    this.jumpEdgeQueued = false;
    this.interactEdgeQueued = false;
    this.dozeEdgeQueued = false;
    this.beaconEdgeQueued = false;
    this.matchVelocityEdgeQueued = false;
    this.cycleTargetEdgeQueued = false;
  }

  public sample(playerScreenX: number, playerScreenY: number, modalOpen: boolean): InputSnapshot {
    if (modalOpen) {
      this.jumpEdgeQueued = false;
      this.interactEdgeQueued = false;
      this.dozeEdgeQueued = false;
      this.beaconEdgeQueued = false;
      this.matchVelocityEdgeQueued = false;
      this.cycleTargetEdgeQueued = false;
      const out = this.snapOut;
      out.moveX = 0;
      out.moveY = 0;
      out.jumpPressed = false;
      out.jumpHeld = false;
      out.jetpackHeld = false;
      out.aimAngle = this.lastAimAngle;
      out.gunFiring = false;
      out.effectiveGunMode = this.gunMode;
      out.interactPressed = false;
      out.dozePressed = false;
      out.beaconPressed = false;
      out.brakeHeld = false;
      out.matchVelocityPressed = false;
      out.cycleTargetPressed = false;
      out.touchRightActive = false;
      return out;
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

    // Issue #4: Strict upward cone filter prevents accidental jetpack while walking left/right!
    // Requires deliberate upward push (ny < -0.74) AND predominantly vertical direction (|ny| > |nx| * 1.2)
    const touchStickJetpack =
      this.touchLeftY < -0.74 && Math.abs(this.touchLeftY) > Math.abs(this.touchLeftX) * 1.2;
    const touchJetpack = touchStickJetpack || this.touchJumpHeld;
    const touchJumpEdge = touchStickJetpack && !this.touchJetPrev;
    this.touchJetPrev = touchStickJetpack;
    const jetpackHeld = kbJumpHeld || touchJetpack;

    const jumpPressed = this.jumpEdgeQueued || touchJumpEdge;
    this.jumpEdgeQueued = false;

    const interactPressed = this.interactEdgeQueued;
    this.interactEdgeQueued = false;

    const dozePressed = this.dozeEdgeQueued;
    this.dozeEdgeQueued = false;

    const beaconPressed = this.beaconEdgeQueued;
    this.beaconEdgeQueued = false;

    const matchVelocityPressed = this.matchVelocityEdgeQueued;
    this.matchVelocityEdgeQueued = false;

    const cycleTargetPressed = this.cycleTargetEdgeQueued;
    this.cycleTargetEdgeQueued = false;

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
      const rect = this.canvasRect;
      const canvasX = ((this.mouseClientX - rect.left) / rect.width) * this.canvas.width;
      const canvasY = ((this.mouseClientY - rect.top) / rect.height) * this.canvas.height;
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
      this.keys.has('KeyV') ||
      this.touchBrakeHeld;

    const out = this.snapOut;
    out.moveX = moveX;
    out.moveY = moveY;
    out.jumpPressed = jumpPressed;
    out.jumpHeld = kbJumpHeld || touchJetpack;
    out.jetpackHeld = jetpackHeld;
    out.aimAngle = aimAngle;
    out.gunFiring = gunFiring;
    out.effectiveGunMode = effectiveGunMode;
    out.interactPressed = interactPressed;
    out.dozePressed = dozePressed;
    out.beaconPressed = beaconPressed;
    out.brakeHeld = brakeHeld;
    out.matchVelocityPressed = matchVelocityPressed;
    out.cycleTargetPressed = cycleTargetPressed;
    out.touchRightActive = this.touchRightActive;
    return out;
  }

  private setTouchMode(isTouch: boolean): void {
    // Keep touch controls active on primary coarse/no-hover devices (phones & mobile emulation)
    // even when synthetic mouse clicks or virtual/test keyboard events fire.
    if (!isTouch && InputManager.isCoarseNoHover()) {
      return;
    }
    if (this.isTouchDevice === isTouch) return;
    this.isTouchDevice = isTouch;
    if (isTouch) {
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
    } else {
      this.touchLeftX = 0;
      this.touchLeftY = 0;
      this.touchRightX = 0;
      this.touchRightY = 0;
      this.touchRightActive = false;
      this.touchBrakeHeld = false;
      this.touchJumpHeld = false;
      this.touchJetPrev = false;
    }
    this.onInputModeChange(isTouch);
  }

  private emitCanvasClickFromClient(clientX: number, clientY: number): void {
    const rect = this.canvasRect;
    const canvasX = ((clientX - rect.left) / rect.width) * this.canvas.width;
    const canvasY = ((clientY - rect.top) / rect.height) * this.canvas.height;
    this.onCanvasClick(canvasX, canvasY);
  }

  private bindEvents(): void {
    // Disable browser context menu & gesture zoom on canvas
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener(
      'gesturestart',
      (e) => e.preventDefault(),
      { passive: false } as AddEventListenerOptions
    );

    // Dynamic pointer-coarse media query listener (e.g. toggling mobile emulation or detachable keyboard)
    if (typeof window.matchMedia === 'function') {
      const coarseQuery = window.matchMedia('(pointer: coarse)');
      const onMediaChange = () => {
        if (coarseQuery.matches) {
          this.setTouchMode(true);
        } else if (!InputManager.detectInitialTouch()) {
          this.setTouchMode(false);
        }
      };
      if (typeof coarseQuery.addEventListener === 'function') {
        coarseQuery.addEventListener('change', onMediaChange);
      }
    }

    // Dynamic input-source hot-switching: Touch -> Touch mode
    window.addEventListener(
      'touchstart',
      () => {
        this.lastTouchTimestamp = performance.now();
        this.setTouchMode(true);
      },
      { passive: true }
    );

    // Authoritative PointerEvent detection distinguishes real mouse from touch-emulated mouse events!
    window.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        if (e.pointerType === 'touch') {
          this.lastTouchTimestamp = performance.now();
          this.setTouchMode(true);
        } else if (e.pointerType === 'mouse') {
          this.setTouchMode(false);
        }
      },
      { passive: true }
    );

    window.addEventListener(
      'pointermove',
      (e: PointerEvent) => {
        if (e.pointerType === 'mouse' && (Math.abs(e.movementX) > 1 || Math.abs(e.movementY) > 1)) {
          this.setTouchMode(false);
        }
      },
      { passive: true }
    );

    // Keyboard controls (real keyboard input immediately hot-switches back to PC mode!)
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Unidentified') {
        this.setTouchMode(false);
      }
      if (this.onKeyDownIntercept?.(e)) {
        return;
      }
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
      if (e.code === 'KeyC' && !e.repeat) {
        this.dozeEdgeQueued = true;
      }
      if (e.code === 'KeyB' && !e.repeat) {
        this.beaconEdgeQueued = true;
      }
      if (e.code === 'KeyT' && !e.repeat) {
        this.cycleTargetEdgeQueued = true;
      }
      if (e.code === 'KeyV' && !e.repeat) {
        this.matchVelocityEdgeQueued = true;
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

    // Mouse aiming & sampling gun firing (guarded against post-touch synthetic mouse events)
    this.canvas.addEventListener('mousemove', (e) => {
      if (performance.now() - this.lastTouchTimestamp < 650) return;
      this.mouseClientX = e.clientX;
      this.mouseClientY = e.clientY;
      this.mouseHasMoved = true;
      if (this.isTouchDevice) {
        this.setTouchMode(false);
      }
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (performance.now() - this.lastTouchTimestamp < 650) return;
      this.mouseClientX = e.clientX;
      this.mouseClientY = e.clientY;
      this.mouseHasMoved = true;
      this.setTouchMode(false);
      if (e.button === 0) {
        this.mouseLeftDown = true;
        this.emitCanvasClickFromClient(e.clientX, e.clientY);
      }
      if (e.button === 2) this.mouseRightDown = true;
    });

    // Allow tapping directly on canvas (e.g. tapping a planet in SPACE mode on touch devices!)
    this.canvas.addEventListener(
      'touchstart',
      (e) => {
        const t = e.changedTouches[0];
        if (t) {
          this.emitCanvasClickFromClient(t.clientX, t.clientY);
        }
      },
      { passive: true }
    );

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseLeftDown = false;
      if (e.button === 2) this.mouseRightDown = false;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.isWheelBlocked?.()) return;
        e.preventDefault();
        this.toggleGunMode();
      },
      { passive: false }
    );
  }
}
