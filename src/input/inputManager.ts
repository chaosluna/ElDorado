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

function isCoarseNoHover(): boolean {
  if (typeof window.matchMedia !== 'function') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches &&
    window.matchMedia('(hover: none)').matches
  );
}

function detectInitialTouch(): boolean {
  const hasMatchMedia = typeof window.matchMedia === 'function';
  const coarse = hasMatchMedia && window.matchMedia('(pointer: coarse)').matches;
  const noHover = hasMatchMedia && window.matchMedia('(hover: none)').matches;
  const touchCapable = (navigator.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window;
  const vw = window.visualViewport?.width ?? window.innerWidth;
  const vh = window.visualViewport?.height ?? window.innerHeight;
  const minDim = Math.min(vw, vh);
  const maxDim = Math.max(vw, vh);
  const isPortrait = vh > vw;
  const coarseCompact = vw <= 1024 && coarse;
  const narrowPortraitTouch = isPortrait && vw <= 820 && touchCapable;
  const mobileViewport = minDim <= 480 && maxDim <= 960;
  return coarse || coarseCompact || (noHover && touchCapable) || narrowPortraitTouch || mobileViewport;
}

export function createInputManager(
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
  let gunMode: GunMode = 'vacuum';
  let isTouchDevice = detectInitialTouch();

  const keys = new Set<string>();
  let jumpEdgeQueued = false;
  let interactEdgeQueued = false;
  let dozeEdgeQueued = false;
  let beaconEdgeQueued = false;
  let matchVelocityEdgeQueued = false;
  let cycleTargetEdgeQueued = false;

  let mouseClientX = 0;
  let mouseClientY = 0;
  let mouseHasMoved = false;
  let mouseLeftDown = false;
  let mouseRightDown = false;
  let canvasRect = { left: 0, top: 0, width: Math.max(1, window.innerWidth), height: Math.max(1, window.innerHeight) };

  let lastTouchTimestamp = -10000;

  let touchLeftX = 0;
  let touchLeftY = 0;
  let touchRightX = 0;
  let touchRightY = 0;
  let touchRightActive = false;
  let touchBrakeHeld = false;
  let touchJumpHeld = false;
  let touchJetPrev = false;
  let lastAimAngle = 0;

  const { onInputModeChange, onToggleLog, onEscape, onCanvasClick, onKeyDownIntercept, isWheelBlocked } = callbacks;

  let viewRect = { x: 0, y: 0, w: 320, h: 180, internalW: 320, internalH: 180 };
  const snapOut: InputSnapshot = {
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

  refreshCanvasRect();
  bindEvents();

  function refreshCanvasRect(): void {
    const r = canvas.getBoundingClientRect();
    canvasRect = {
      left: r.left,
      top: r.top,
      width: Math.max(1, r.width),
      height: Math.max(1, r.height),
    };
  }

  function setViewportRect(
    x: number,
    y: number,
    w: number,
    h: number,
    internalW: number,
    internalH: number
  ): void {
    viewRect = { x, y, w, h, internalW, internalH };
  }

  function setTouchLeftStick(x: number, y: number): void {
    touchLeftX = x;
    touchLeftY = y;
  }

  function setTouchRightStick(x: number, y: number, active: boolean): void {
    touchRightX = x;
    touchRightY = y;
    touchRightActive = active;
    if (active && Math.hypot(x, y) > 0.15) {
      lastAimAngle = Math.atan2(y, x);
    }
  }

  function setTouchBrake(held: boolean): void {
    touchBrakeHeld = held;
  }

  function setTouchJump(held: boolean): void {
    if (held && !touchJumpHeld) {
      jumpEdgeQueued = true;
    }
    touchJumpHeld = held;
  }

  function triggerInteract(): void {
    interactEdgeQueued = true;
  }

  function triggerDoze(): void {
    dozeEdgeQueued = true;
  }

  function triggerBeacon(): void {
    beaconEdgeQueued = true;
  }

  function triggerCycleTarget(): void {
    cycleTargetEdgeQueued = true;
  }

  function toggleGunMode(): GunMode {
    gunMode = gunMode === 'vacuum' ? 'spray' : 'vacuum';
    return gunMode;
  }

  function getCurrentAimAngle(): number {
    return lastAimAngle;
  }

  function getMouseScreenPos(): { sx: number; sy: number; clientX: number; clientY: number } | null {
    if (isTouchDevice || !mouseHasMoved) return null;
    const rect = canvasRect;
    const canvasX = ((mouseClientX - rect.left) / rect.width) * canvas.width;
    const canvasY = ((mouseClientY - rect.top) / rect.height) * canvas.height;
    const sx = ((canvasX - viewRect.x) / Math.max(1, viewRect.w)) * viewRect.internalW;
    const sy = ((canvasY - viewRect.y) / Math.max(1, viewRect.h)) * viewRect.internalH;
    if (sx < 0 || sx > viewRect.internalW || sy < 0 || sy > viewRect.internalH) {
      return null;
    }
    return { sx, sy, clientX: mouseClientX, clientY: mouseClientY };
  }

  function internalToClient(sx: number, sy: number): { clientX: number; clientY: number } {
    const canvasX = viewRect.x + (sx / Math.max(1, viewRect.internalW)) * viewRect.w;
    const canvasY = viewRect.y + (sy / Math.max(1, viewRect.internalH)) * viewRect.h;
    const cw = Math.max(1, canvas.width);
    const ch = Math.max(1, canvas.height);
    return {
      clientX: canvasRect.left + (canvasX / cw) * canvasRect.width,
      clientY: canvasRect.top + (canvasY / ch) * canvasRect.height,
    };
  }

  function clearTransient(): void {
    keys.clear();
    mouseLeftDown = false;
    mouseRightDown = false;
    touchLeftX = 0;
    touchLeftY = 0;
    touchRightX = 0;
    touchRightY = 0;
    touchRightActive = false;
    touchBrakeHeld = false;
    touchJumpHeld = false;
    touchJetPrev = false;
    jumpEdgeQueued = false;
    interactEdgeQueued = false;
    dozeEdgeQueued = false;
    beaconEdgeQueued = false;
    matchVelocityEdgeQueued = false;
    cycleTargetEdgeQueued = false;
  }

  function sample(playerScreenX: number, playerScreenY: number, modalOpen: boolean): InputSnapshot {
    if (modalOpen) {
      jumpEdgeQueued = false;
      interactEdgeQueued = false;
      dozeEdgeQueued = false;
      beaconEdgeQueued = false;
      matchVelocityEdgeQueued = false;
      cycleTargetEdgeQueued = false;
      const out = snapOut;
      out.moveX = 0;
      out.moveY = 0;
      out.jumpPressed = false;
      out.jumpHeld = false;
      out.jetpackHeld = false;
      out.aimAngle = lastAimAngle;
      out.gunFiring = false;
      out.effectiveGunMode = gunMode;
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
    const kbLeft = keys.has('KeyA') || keys.has('ArrowLeft');
    const kbRight = keys.has('KeyD') || keys.has('ArrowRight');
    const kbUp = keys.has('KeyW') || keys.has('ArrowUp');
    const kbDown = keys.has('KeyS') || keys.has('ArrowDown');

    let moveX = (kbRight ? 1 : 0) - (kbLeft ? 1 : 0);
    let moveY = (kbDown ? 1 : 0) - (kbUp ? 1 : 0);

    // Combine with touch left joystick
    if (Math.abs(touchLeftX) > 0.08 || Math.abs(touchLeftY) > 0.08) {
      moveX = touchLeftX;
      moveY = touchLeftY;
    }

    const kbJumpHeld = keys.has('Space') || kbUp;

    // Issue #4: Strict upward cone filter prevents accidental jetpack while walking left/right!
    // Requires deliberate upward push (ny < -0.74) AND predominantly vertical direction (|ny| > |nx| * 1.2)
    const touchStickJetpack =
      touchLeftY < -0.74 && Math.abs(touchLeftY) > Math.abs(touchLeftX) * 1.2;
    const touchJetpack = touchStickJetpack || touchJumpHeld;
    const touchJumpEdge = touchStickJetpack && !touchJetPrev;
    touchJetPrev = touchStickJetpack;
    const jetpackHeld = kbJumpHeld || touchJetpack;

    const jumpPressed = jumpEdgeQueued || touchJumpEdge;
    jumpEdgeQueued = false;

    const interactPressed = interactEdgeQueued;
    interactEdgeQueued = false;

    const dozePressed = dozeEdgeQueued;
    dozeEdgeQueued = false;

    const beaconPressed = beaconEdgeQueued;
    beaconEdgeQueued = false;

    const matchVelocityPressed = matchVelocityEdgeQueued;
    matchVelocityEdgeQueued = false;

    const cycleTargetPressed = cycleTargetEdgeQueued;
    cycleTargetEdgeQueued = false;

    // Aim & Sampling Gun fire resolution
    let aimAngle = lastAimAngle;
    let gunFiring = false;
    let effectiveGunMode: GunMode = gunMode;

    if (touchRightActive && Math.hypot(touchRightX, touchRightY) > 0.22) {
      aimAngle = Math.atan2(touchRightY, touchRightX);
      lastAimAngle = aimAngle;
      gunFiring = true;
      effectiveGunMode = gunMode;
    } else if (!isTouchDevice && mouseHasMoved) {
      const rect = canvasRect;
      const canvasX = ((mouseClientX - rect.left) / rect.width) * canvas.width;
      const canvasY = ((mouseClientY - rect.top) / rect.height) * canvas.height;
      const sx = ((canvasX - viewRect.x) / Math.max(1, viewRect.w)) * viewRect.internalW;
      const sy = ((canvasY - viewRect.y) / Math.max(1, viewRect.h)) * viewRect.internalH;
      aimAngle = Math.atan2(sy - playerScreenY, sx - playerScreenX);
      lastAimAngle = aimAngle;

      if (mouseLeftDown) {
        gunFiring = true;
        effectiveGunMode = gunMode;
      } else if (mouseRightDown) {
        gunFiring = true;
        effectiveGunMode = gunMode === 'vacuum' ? 'spray' : 'vacuum';
      }
    } else if (Math.abs(moveX) > 0.2) {
      aimAngle = moveX > 0 ? 0 : Math.PI;
      lastAimAngle = aimAngle;
    }

    const brakeHeld =
      keys.has('ShiftLeft') ||
      keys.has('ShiftRight') ||
      keys.has('Space') ||
      keys.has('KeyV') ||
      touchBrakeHeld;

    const out = snapOut;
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
    out.touchRightActive = touchRightActive;
    return out;
  }

  function setTouchMode(isTouch: boolean): void {
    // Keep touch controls active on primary coarse/no-hover devices (phones & mobile emulation)
    // even when synthetic mouse clicks or virtual/test keyboard events fire.
    if (!isTouch && isCoarseNoHover()) {
      return;
    }
    if (isTouchDevice === isTouch) return;
    isTouchDevice = isTouch;
    if (isTouch) {
      mouseLeftDown = false;
      mouseRightDown = false;
    } else {
      touchLeftX = 0;
      touchLeftY = 0;
      touchRightX = 0;
      touchRightY = 0;
      touchRightActive = false;
      touchBrakeHeld = false;
      touchJumpHeld = false;
      touchJetPrev = false;
    }
    onInputModeChange(isTouch);
  }

  function emitCanvasClickFromClient(clientX: number, clientY: number): void {
    const rect = canvasRect;
    const canvasX = ((clientX - rect.left) / rect.width) * canvas.width;
    const canvasY = ((clientY - rect.top) / rect.height) * canvas.height;
    onCanvasClick(canvasX, canvasY);
  }

  function bindEvents(): void {
    // Disable browser context menu & gesture zoom on canvas
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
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
          setTouchMode(true);
        } else if (!detectInitialTouch()) {
          setTouchMode(false);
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
        lastTouchTimestamp = performance.now();
        setTouchMode(true);
      },
      { passive: true }
    );

    // Authoritative PointerEvent detection distinguishes real mouse from touch-emulated mouse events!
    window.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        if (e.pointerType === 'touch') {
          lastTouchTimestamp = performance.now();
          setTouchMode(true);
        } else if (e.pointerType === 'mouse') {
          setTouchMode(false);
        }
      },
      { passive: true }
    );

    window.addEventListener(
      'pointermove',
      (e: PointerEvent) => {
        if (e.pointerType === 'mouse' && (Math.abs(e.movementX) > 1 || Math.abs(e.movementY) > 1)) {
          setTouchMode(false);
        }
      },
      { passive: true }
    );

    // Keyboard controls (real keyboard input immediately hot-switches back to PC mode!)
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Unidentified') {
        setTouchMode(false);
      }
      if (onKeyDownIntercept?.(e)) {
        return;
      }
      if (e.code === 'Escape') {
        onEscape();
        return;
      }
      if (e.code === 'Tab' || e.code === 'KeyL') {
        e.preventDefault();
        onToggleLog();
        return;
      }
      if (e.code === 'KeyQ' || e.code === 'KeyR') {
        toggleGunMode();
        return;
      }
      if ((e.code === 'KeyE' || e.code === 'KeyF') && !e.repeat) {
        interactEdgeQueued = true;
      }
      if (e.code === 'KeyC' && !e.repeat) {
        dozeEdgeQueued = true;
      }
      if (e.code === 'KeyB' && !e.repeat) {
        beaconEdgeQueued = true;
      }
      if (e.code === 'KeyT' && !e.repeat) {
        cycleTargetEdgeQueued = true;
      }
      if (e.code === 'KeyV' && !e.repeat) {
        matchVelocityEdgeQueued = true;
      }
      if ((e.code === 'Space' || e.code === 'KeyW' || e.code === 'ArrowUp') && !e.repeat) {
        jumpEdgeQueued = true;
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
      keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      clearTransient();
    });

    // Mouse aiming & sampling gun firing (guarded against post-touch synthetic mouse events)
    canvas.addEventListener('mousemove', (e) => {
      if (performance.now() - lastTouchTimestamp < 650) return;
      mouseClientX = e.clientX;
      mouseClientY = e.clientY;
      mouseHasMoved = true;
      if (isTouchDevice) {
        setTouchMode(false);
      }
    });

    canvas.addEventListener('mousedown', (e) => {
      if (performance.now() - lastTouchTimestamp < 650) return;
      mouseClientX = e.clientX;
      mouseClientY = e.clientY;
      mouseHasMoved = true;
      setTouchMode(false);
      if (e.button === 0) {
        mouseLeftDown = true;
        emitCanvasClickFromClient(e.clientX, e.clientY);
      }
      if (e.button === 2) mouseRightDown = true;
    });

    // Allow tapping directly on canvas (e.g. tapping a planet in SPACE mode on touch devices!)
    canvas.addEventListener(
      'touchstart',
      (e) => {
        const t = e.changedTouches[0];
        if (t) {
          emitCanvasClickFromClient(t.clientX, t.clientY);
        }
      },
      { passive: true }
    );

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) mouseLeftDown = false;
      if (e.button === 2) mouseRightDown = false;
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        if (isWheelBlocked?.()) return;
        e.preventDefault();
        toggleGunMode();
      },
      { passive: false }
    );
  }

  return {
    get gunMode() { return gunMode; },
    set gunMode(v: GunMode) { gunMode = v; },
    get isTouchDevice() { return isTouchDevice; },
    refreshCanvasRect,
    setViewportRect,
    setTouchLeftStick,
    setTouchRightStick,
    setTouchBrake,
    setTouchJump,
    triggerInteract,
    triggerDoze,
    triggerBeacon,
    triggerCycleTarget,
    toggleGunMode,
    getCurrentAimAngle,
    getMouseScreenPos,
    internalToClient,
    clearTransient,
    sample,
  };
}
export type InputManager = ReturnType<typeof createInputManager>;
