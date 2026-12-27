import { GunMode } from '../core/types';

export interface InputSnapshot {
  moveX: number; moveY: number; moveZ: number;
  jumpPressed: boolean; jumpHeld: boolean; jetpackHeld: boolean;
  aimAngle: number; gunFiring: boolean; effectiveGunMode: GunMode;
  interactPressed: boolean; dozePressed: boolean; beaconPressed: boolean;
  brakeHeld: boolean; matchVelocityPressed: boolean; cycleTargetPressed: boolean; touchRightActive: boolean;
}

const isCoarseNoHover = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches && window.matchMedia('(hover: none)').matches;

function detectInitialTouch(): boolean {
  const mm = typeof window.matchMedia === 'function';
  const coarse = mm && window.matchMedia('(pointer: coarse)').matches;
  const noHover = mm && window.matchMedia('(hover: none)').matches;
  const touch = (navigator.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window;
  const vw = window.visualViewport?.width ?? window.innerWidth, vh = window.visualViewport?.height ?? window.innerHeight;
  return coarse || (noHover && touch) || (vh > vw && vw <= 820 && touch) || (Math.min(vw, vh) <= 480 && Math.max(vw, vh) <= 960);
}

export function createInputManager(
  canvas: HTMLCanvasElement,
  cb: {
    onInputModeChange: (isTouch: boolean) => void;
    onToggleLog: () => void;
    onToggleMute?: () => void;
    onEscape: () => void;
    onCanvasClick: (canvasX: number, canvasY: number) => void;
    onKeyDownIntercept?: (e: KeyboardEvent) => boolean;
    isWheelBlocked?: () => boolean;
  }
) {
  let gunMode: GunMode = 'vacuum', isTouchDevice = detectInitialTouch();
  const keys = new Set<string>();
  let jumpQ = false, interactQ = false, dozeQ = false, beaconQ = false, matchQ = false, cycleQ = false;
  let mx = 0, my = 0, mouseMoved = false, mlDown = false, mrDown = false, lastTouchTs = -10000;
  let tlx = 0, tly = 0, trx = 0, try_ = 0, trAct = false, tBrake = false, tJump = false, lastAim = 0;
  let canvasRect = { left: 0, top: 0, width: Math.max(1, window.innerWidth), height: Math.max(1, window.innerHeight) };
  let viewRect = { x: 0, y: 0, w: 320, h: 180, internalW: 320, internalH: 180 };

  const snap: InputSnapshot = {
    moveX: 0, moveY: 0, moveZ: 0, jumpPressed: false, jumpHeld: false, jetpackHeld: false, aimAngle: 0,
    gunFiring: false, effectiveGunMode: 'vacuum', interactPressed: false, dozePressed: false, beaconPressed: false,
    brakeHeld: false, matchVelocityPressed: false, cycleTargetPressed: false, touchRightActive: false,
  };

  function refreshCanvasRect(): void {
    const r = canvas.getBoundingClientRect();
    canvasRect = { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
  }
  function clearTransient(): void {
    keys.clear();
    mlDown = mrDown = trAct = tBrake = tJump = jumpQ = interactQ = dozeQ = beaconQ = matchQ = cycleQ = false;
    tlx = tly = trx = try_ = 0;
  }
  function setTouchMode(isTouch: boolean): void {
    if ((!isTouch && isCoarseNoHover()) || isTouchDevice === isTouch) return;
    isTouchDevice = isTouch;
    if (isTouch) mlDown = mrDown = false;
    else { tlx = tly = trx = try_ = 0; trAct = tBrake = tJump = false; }
    cb.onInputModeChange(isTouch);
  }
  function emitClick(cx: number, cy: number): void {
    cb.onCanvasClick(((cx - canvasRect.left) / canvasRect.width) * canvas.width, ((cy - canvasRect.top) / canvasRect.height) * canvas.height);
  }
  function toggleGunMode(): GunMode { gunMode = gunMode === 'vacuum' ? 'spray' : 'vacuum'; return gunMode; }

  refreshCanvasRect();
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false } as AddEventListenerOptions);
  if (typeof window.matchMedia === 'function') {
    const q = window.matchMedia('(pointer: coarse)');
    q.addEventListener?.('change', () => { if (q.matches) setTouchMode(true); else if (!detectInitialTouch()) setTouchMode(false); });
  }
  window.addEventListener('touchstart', () => { lastTouchTs = performance.now(); setTouchMode(true); }, { passive: true });
  window.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.pointerType === 'touch') { lastTouchTs = performance.now(); setTouchMode(true); }
    else if (e.pointerType === 'mouse') setTouchMode(false);
  }, { passive: true });
  window.addEventListener('pointermove', (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && (Math.abs(e.movementX) > 1 || Math.abs(e.movementY) > 1)) setTouchMode(false);
  }, { passive: true });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Unidentified') setTouchMode(false);
    if (cb.onKeyDownIntercept?.(e)) return;
    const c = e.code;
    if (c === 'Escape') { cb.onEscape(); return; }
    if (c === 'Tab' || c === 'KeyL') { e.preventDefault(); cb.onToggleLog(); return; }
    if (c === 'KeyM' && !e.repeat) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
        cb.onToggleMute?.();
        return;
      }
    }
    if (c === 'KeyQ' || c === 'KeyR') { toggleGunMode(); return; }
    if (!e.repeat) {
      if (c === 'KeyE' || c === 'KeyF') interactQ = true;
      if (c === 'KeyC') dozeQ = true;
      if (c === 'KeyB') beaconQ = true;
      if (c === 'KeyT') cycleQ = true;
      if (c === 'KeyV') matchQ = true;
      if (c === 'Space') jumpQ = true;
    }
    if (c === 'Space' || c.startsWith('Arrow')) e.preventDefault();
    keys.add(c);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', clearTransient);
  canvas.addEventListener('mousemove', (e) => {
    if (performance.now() - lastTouchTs < 650) return;
    mx = e.clientX; my = e.clientY; mouseMoved = true; if (isTouchDevice) setTouchMode(false);
  });
  canvas.addEventListener('mousedown', (e) => {
    if (performance.now() - lastTouchTs < 650) return;
    mx = e.clientX; my = e.clientY; mouseMoved = true; setTouchMode(false);
    if (e.button === 0) { mlDown = true; emitClick(e.clientX, e.clientY); }
    if (e.button === 2) mrDown = true;
  });
  canvas.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; if (t) emitClick(t.clientX, t.clientY); }, { passive: true });
  window.addEventListener('mouseup', (e) => { if (e.button === 0) mlDown = false; if (e.button === 2) mrDown = false; });
  canvas.addEventListener('wheel', (e) => { if (!cb.isWheelBlocked?.()) { e.preventDefault(); toggleGunMode(); } }, { passive: false });

  function sample(psx: number, psy: number, modalOpen: boolean): InputSnapshot {
    const jp = jumpQ, ip = interactQ, dp = dozeQ, bp = beaconQ, mp = matchQ, cp = cycleQ;
    jumpQ = interactQ = dozeQ = beaconQ = matchQ = cycleQ = false;
    if (modalOpen) {
      snap.moveX = snap.moveY = snap.moveZ = 0;
      snap.jumpPressed = snap.jumpHeld = snap.jetpackHeld = snap.gunFiring = snap.interactPressed = snap.dozePressed = snap.beaconPressed = snap.brakeHeld = snap.matchVelocityPressed = snap.cycleTargetPressed = snap.touchRightActive = false;
      snap.aimAngle = lastAim; snap.effectiveGunMode = gunMode;
      return snap;
    }
    const kbU = keys.has('KeyW') || keys.has('ArrowUp'), kbD = keys.has('KeyS') || keys.has('ArrowDown');
    let moveX = ((keys.has('KeyD') || keys.has('ArrowRight')) ? 1 : 0) - ((keys.has('KeyA') || keys.has('ArrowLeft')) ? 1 : 0);
    let moveY = (kbD ? 1 : 0) - (kbU ? 1 : 0);
    let moveZ = (kbU ? 1 : 0) - (kbD ? 1 : 0);

    if (Math.abs(tlx) > 0.08 || Math.abs(tly) > 0.08) {
      moveX = tlx; moveY = tly;
      moveZ = Math.abs(tly) > 0.42 ? (tly < 0 ? 1 : -1) * ((Math.abs(tly) - 0.42) / 0.58) : 0;
    }
    const kbJump = keys.has('Space');
    let aim = lastAim, firing = false, effMode: GunMode = gunMode;
    if (trAct && Math.hypot(trx, try_) > 0.22) {
      aim = lastAim = Math.atan2(try_, trx); firing = true;
    } else if (!isTouchDevice && mouseMoved) {
      const cx = ((mx - canvasRect.left) / canvasRect.width) * canvas.width;
      const cy = ((my - canvasRect.top) / canvasRect.height) * canvas.height;
      aim = lastAim = Math.atan2(((cy - viewRect.y) / Math.max(1, viewRect.h)) * viewRect.internalH - psy, ((cx - viewRect.x) / Math.max(1, viewRect.w)) * viewRect.internalW - psx);
      if (mlDown) firing = true;
      else if (mrDown) { firing = true; effMode = gunMode === 'vacuum' ? 'spray' : 'vacuum'; }
    } else if (Math.abs(moveX) > 0.2) { aim = lastAim = moveX > 0 ? 0 : Math.PI; }

    snap.moveX = moveX; snap.moveY = moveY; snap.moveZ = moveZ;
    snap.jumpPressed = jp; snap.jumpHeld = snap.jetpackHeld = kbJump || tJump;
    snap.aimAngle = aim; snap.gunFiring = firing; snap.effectiveGunMode = effMode;
    snap.interactPressed = ip; snap.dozePressed = dp; snap.beaconPressed = bp;
    snap.brakeHeld = keys.has('ShiftLeft') || keys.has('ShiftRight') || kbJump || keys.has('KeyV') || tBrake;
    snap.matchVelocityPressed = mp; snap.cycleTargetPressed = cp; snap.touchRightActive = trAct;
    return snap;
  }

  return {
    get gunMode() { return gunMode; },
    set gunMode(v: GunMode) { gunMode = v; },
    get isTouchDevice() { return isTouchDevice; },
    refreshCanvasRect,
    setViewportRect(x: number, y: number, w: number, h: number, internalW: number, internalH: number) { viewRect = { x, y, w, h, internalW, internalH }; },
    setTouchLeftStick(x: number, y: number) { tlx = x; tly = y; },
    setTouchRightStick(x: number, y: number, active: boolean) { trx = x; try_ = y; trAct = active; if (active && Math.hypot(x, y) > 0.15) lastAim = Math.atan2(y, x); },
    setTouchBrake(held: boolean) { tBrake = held; },
    setTouchJump(held: boolean) { if (held && !tJump) jumpQ = true; tJump = held; },
    triggerInteract() { interactQ = true; },
    triggerDoze() { dozeQ = true; },
    triggerBeacon() { beaconQ = true; },
    triggerCycleTarget() { cycleQ = true; },
    toggleGunMode,
    getCurrentAimAngle: () => lastAim,
    getMouseScreenPos() {
      if (isTouchDevice || !mouseMoved) return null;
      const cx = ((mx - canvasRect.left) / canvasRect.width) * canvas.width;
      const cy = ((my - canvasRect.top) / canvasRect.height) * canvas.height;
      const sx = ((cx - viewRect.x) / Math.max(1, viewRect.w)) * viewRect.internalW;
      const sy = ((cy - viewRect.y) / Math.max(1, viewRect.h)) * viewRect.internalH;
      return sx < 0 || sx > viewRect.internalW || sy < 0 || sy > viewRect.internalH ? null : { sx, sy, clientX: mx, clientY: my };
    },
    internalToClient(sx: number, sy: number) {
      const cx = viewRect.x + (sx / Math.max(1, viewRect.internalW)) * viewRect.w;
      const cy = viewRect.y + (sy / Math.max(1, viewRect.internalH)) * viewRect.h;
      return { clientX: canvasRect.left + (cx / Math.max(1, canvas.width)) * canvasRect.width, clientY: canvasRect.top + (cy / Math.max(1, canvas.height)) * canvasRect.height };
    },
    clearTransient,
    sample,
  };
}
export type InputManager = ReturnType<typeof createInputManager>;
