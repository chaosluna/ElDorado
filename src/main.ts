import './styles/main.css';
import { GameStateMachine } from './core/gameState';
import { ShipLog } from './core/shipLog';
import { LAUNCH_CODE } from './core/types';
import { Astronaut } from './entities/astronaut';
import { SamplingGun } from './entities/samplingGun';
import { InputManager } from './input/inputManager';
import { PlanetInteractable } from './planet/homeworldBuilder';
import { PlanetWorld, VIEW_H, VIEW_W } from './planet/planetWorld';
import { SolarSystem } from './space/solarSystem';
import { SpaceShip } from './space/spaceShip';
import { HudUI } from './ui/hud';
import { KeypadModal } from './ui/keypadModal';
import { LogModal } from './ui/logModal';
import { TouchControlsUI } from './ui/touchControls';

const FIXED_DT = 1 / 60;

class ElDoradoGame {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly uiRoot: HTMLElement;

  private readonly log: ShipLog;
  private readonly state: GameStateMachine;
  private readonly planet: PlanetWorld;
  private readonly astronaut: Astronaut;
  private readonly gun: SamplingGun;
  private readonly solar: SolarSystem;
  private readonly ship: SpaceShip;

  private readonly input: InputManager;
  private readonly hud: HudUI;
  private readonly keypad: KeypadModal;
  private readonly logModal: LogModal;
  private readonly touchUI: TouchControlsUI;

  private currentInteractable: PlanetInteractable | null = null;
  private accumulator = 0;
  private lastTime = 0;
  private spaceCamX = 0;
  private spaceCamY = 0;

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
    const uiRoot = document.getElementById('ui-root');
    if (!canvas || !uiRoot) {
      throw new Error('Missing root DOM elements (#game-canvas / #ui-root)');
    }
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Unable to acquire 2D canvas context');
    ctx.imageSmoothingEnabled = false;
    this.ctx = ctx;

    // Core modules
    this.log = new ShipLog();
    this.planet = new PlanetWorld();
    this.astronaut = new Astronaut(this.planet.meta.spawnX, this.planet.meta.spawnY);
    this.gun = new SamplingGun();
    this.solar = new SolarSystem();
    this.ship = new SpaceShip();

    this.state = new GameStateMachine(
      this.log,
      () => this.handleWorldReset(),
      (target) => this.handleWorldSwap(target)
    );

    // Unified Input + UI
    this.input = new InputManager(this.canvas, {
      onTouchDetected: () => {
        document.body.classList.add('touch-active');
      },
      onToggleLog: () => {
        if (this.keypad.isOpen) return;
        this.logModal.toggle();
      },
      onEscape: () => {
        if (this.keypad.isOpen) this.keypad.close();
        else if (this.logModal.isOpen) this.logModal.close();
        else this.hud.hideDialogue();
      },
    });

    this.hud = new HudUI(this.uiRoot, {
      onToggleGunMode: () => this.input.toggleGunMode(),
      onOpenLog: () => {
        if (!this.keypad.isOpen) this.logModal.toggle();
      },
      onResetLoop: () => {
        if (this.keypad.isOpen) this.keypad.close();
        if (this.logModal.isOpen) this.logModal.close();
        this.state.triggerManualReset();
      },
      onInteractClick: () => this.input.triggerInteract(),
    });

    this.keypad = new KeypadModal(this.uiRoot, {
      onSuccess: () => {
        this.state.shipUnlocked = true;
        this.log.discover('launch_code');
        this.hud.showToast('✦ 飞船已解锁！再次按交互键即可登船起飞');
        this.hud.showDialogue({
          speaker: '飞船中控系统',
          text: '发射权限已认证。现在可随时登船升空进入太阳系！若尚未激活观测站密室的记忆雕像，强烈建议先激活雕像以绑定时间回溯。',
        });
      },
      onClose: () => {
        this.input.clearTransient();
      },
    });

    this.logModal = new LogModal(this.uiRoot, this.log, () => {
      this.state.hardResetAll();
      this.hud.showToast('存档已清空，重新开始母星引导阶段');
    });

    this.touchUI = new TouchControlsUI(this.uiRoot, this.input);

    // Toast notification when a new Ship Log entry is recorded
    this.log.onChange((newClue) => {
      if (newClue) {
        this.hud.showToast(`✦ 飞船日志已更新：${newClue.title}`);
      }
    });

    this.handleResize();
    window.addEventListener('resize', () => this.handleResize());

    // Welcome intro dialogue on first wake-up
    if (!this.log.hasLinkedStatue) {
      this.hud.showDialogue(
        {
          speaker: '营地提示 · 时间静止中',
          text: '你在壁炉星的篝火旁醒来。向右前行可查看上锁的飞船，再用便携式采样枪（左键吸沙/融冰、右键喷沙）清理东侧村庄观测站的沙堆，寻找发射密码与记忆雕像！',
        },
        9500
      );
    } else if (this.state.shipUnlocked) {
      this.hud.showToast(`循环 #${this.log.loopCount} 已开始 · 密码已记录，可直接登船起飞`);
    }

    this.lastTime = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  private handleResize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(320, Math.floor(window.innerWidth * dpr));
    this.canvas.height = Math.max(180, Math.floor(window.innerHeight * dpr));
    this.ctx.imageSmoothingEnabled = false;
  }

  private handleWorldReset(): void {
    this.planet.reset();
    this.astronaut.reset(this.planet.meta.spawnX, this.planet.meta.spawnY);
    this.gun.reset();
    this.solar.reset();
    this.hud.hideDialogue();
    this.input.clearTransient();

    if (this.state.shipUnlocked) {
      this.hud.showToast(`记忆已回溯（循环 #${this.log.loopCount}）· 密码已保存，可直接登船`);
    } else if (this.log.hasLinkedStatue) {
      this.hud.showToast(`记忆已回溯（循环 #${this.log.loopCount}）· 150 秒倒计时重启`);
    }
  }

  private handleWorldSwap(target: 'PLANET' | 'SPACE'): void {
    this.hud.hideDialogue();
    if (target === 'SPACE') {
      const home = this.solar.getHomeworld();
      this.ship.launchFrom(home);
      this.spaceCamX = this.ship.x;
      this.spaceCamY = this.ship.y;
      // Ensure loop starts if player somehow took off before statue link
      if (!this.log.hasLinkedStatue) {
        this.state.triggerMemoryLink();
      }
    } else {
      // Land back cleanly on Homeworld Launch Pad beside the ship
      this.astronaut.x = this.planet.meta.shipX - 18;
      this.astronaut.y = this.planet.meta.shipY;
      this.astronaut.vx = 0;
      this.astronaut.vy = 0;
      this.astronaut.oxygen = 100;
      this.astronaut.fuel = 100;
      this.planet.snapCameraTo(this.astronaut.x, this.astronaut.y);
    }
  }

  private loop(now: number): void {
    const dt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.accumulator += dt;

    while (this.accumulator >= FIXED_DT) {
      this.fixedUpdate(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }

    this.render();
    requestAnimationFrame((t) => this.loop(t));
  }

  private fixedUpdate(dt: number): void {
    const modalOpen = this.keypad.isOpen || this.logModal.isOpen;
    this.state.update(dt, modalOpen);

    // Keep solar system orbiting continuously during active loop (even while on planet!)
    if (!modalOpen && this.state.loop.phase === 'ACTIVE' && this.state.mode !== 'SUPERNOVA') {
      this.solar.update(dt);
    }

    if (this.state.mode === 'PLANET') {
      this.updatePlanetMode(dt, modalOpen);
    } else if (this.state.mode === 'SPACE') {
      this.updateSpaceMode(dt, modalOpen);
    }

    this.syncUI();
  }

  private updatePlanetMode(dt: number, modalOpen: boolean): void {
    const shoulder = this.astronaut.getShoulderPos();
    const shoulderScreen = this.planet.worldToScreen(shoulder.x, shoulder.y);
    const snap = this.input.sample(shoulderScreen.sx, shoulderScreen.sy, modalOpen);

    if (!modalOpen) {
      // Oxygen refill near campfire or spaceship
      const dCamp = Math.hypot(
        this.planet.grid.shortestDeltaX(this.astronaut.x, this.planet.meta.campfireX),
        this.astronaut.y - this.planet.meta.campfireY
      );
      const dShip = Math.hypot(
        this.planet.grid.shortestDeltaX(this.astronaut.x, this.planet.meta.shipX),
        this.astronaut.y - this.planet.meta.shipY
      );
      const nearOxygen = dCamp < 34 || dShip < 38;

      const deathReason = this.astronaut.update(
        dt,
        this.planet.grid,
        {
          moveX: snap.moveX,
          jumpPressed: snap.jumpPressed,
          jumpHeld: snap.jumpHeld,
          jetpackHeld: snap.jetpackHeld,
          aimAngle: snap.aimAngle,
        },
        nearOxygen,
        this.state.loop.phase === 'ACTIVE'
      );

      if (deathReason) {
        this.state.triggerSupernova(deathReason);
        return;
      }

      const updatedShoulder = this.astronaut.getShoulderPos();
      const gunMsg = this.gun.update(
        dt,
        this.planet.grid,
        updatedShoulder.x,
        updatedShoulder.y,
        snap.aimAngle,
        snap.gunFiring,
        snap.effectiveGunMode
      );
      if (gunMsg) {
        this.hud.showToast(gunMsg);
      }

      // Step cellular automata simulation
      this.planet.update(this.state.loop.phase === 'ACTIVE');

      // Camera smooth wrap-around follow
      this.planet.followCamera(this.astronaut.x, this.astronaut.y - 10, dt);

      // Check nearby interactables
      this.currentInteractable = this.planet.findNearestInteractable(
        this.astronaut.x,
        this.astronaut.y
      );

      // Outer-Wilds-style auto-resonance if player has read the code & walks right up to the unlinked Memory Statue!
      if (
        this.currentInteractable?.kind === 'memory_statue' &&
        this.log.launchCodeKnown &&
        !this.log.hasLinkedStatue
      ) {
        this.activateMemoryStatue();
      }

      if (snap.interactPressed && this.currentInteractable) {
        this.handlePlanetInteract(this.currentInteractable);
      }
    }
  }

  private updateSpaceMode(dt: number, modalOpen: boolean): void {
    const snap = this.input.sample(0, 0, modalOpen);
    if (modalOpen) return;

    const hazard = this.ship.update(
      dt,
      {
        thrustX: snap.moveX,
        thrustY: snap.moveY,
        brakeHeld: snap.brakeHeld,
      },
      this.solar,
      this.state.loop.progress
    );

    if (hazard) {
      this.state.triggerSupernova(hazard);
      return;
    }

    // Smooth space camera follows ship
    const lerp = Math.min(1, dt * 6);
    this.spaceCamX += (this.ship.x - this.spaceCamX) * lerp;
    this.spaceCamY += (this.ship.y - this.spaceCamY) * lerp;

    if (snap.interactPressed && this.ship.nearestPlanet) {
      const target = this.ship.nearestPlanet;
      if (target.landable) {
        this.state.beginTransition('PLANET', `正在再入 ${target.name} 大气层...`);
      } else {
        if (target.scanClue) {
          this.log.discover(target.scanClue);
        }
        this.hud.showDialogue({
          speaker: `飞船轨道扫描仪 · ${target.name}`,
          text: `${target.subtitle}。轨道遥测数据已同步至飞船推理日志！该星球的完整像素地表与时间奇观将在下一阶段开放着陆。`,
        });
      }
    }
  }

  private handlePlanetInteract(item: PlanetInteractable): void {
    switch (item.kind) {
      case 'campfire':
        this.astronaut.oxygen = 100;
        this.astronaut.fuel = 100;
        this.hud.showDialogue({
          speaker: '篝火营地',
          text: '温暖的火光补满了你的氧气与喷气燃料。如果一直向右走完整个星球，你会无缝绕回到这堆篝火旁！',
        });
        break;

      case 'npc_ela':
        if (this.log.launchCodeKnown && this.log.hasLinkedStatue) {
          this.hud.showDialogue({
            speaker: '领航员 艾拉',
            text: `你拿到发射密码 ${LAUNCH_CODE} 并且唤醒了古代雕像？快去发射台登船起飞吧！记住，恒星倒计时归零时世界会重置，但飞船日志里的知识永远不会丢失。`,
          });
        } else if (this.log.launchCodeKnown) {
          this.hud.showDialogue({
            speaker: '领航员 艾拉',
            text: `太棒了，密码就是 ${LAUNCH_CODE}！别忘了用采样枪融化观测站里面的薄冰门，去看看那尊古代记忆雕像！`,
          });
        } else {
          this.hud.showDialogue({
            speaker: '领航员 艾拉',
            text: '早安，探险家！飞船的发射密码锁在东边山坡的村庄观测站里，但入口被山体滑沙彻底堵住了。用你的采样枪（吸沙/融冰）清出一条路吧——放心，它绝不会损伤古代遗迹基岩。',
          });
        }
        break;

      case 'ship':
        this.log.discover('ship_locked');
        if (this.state.shipUnlocked) {
          this.state.beginTransition('SPACE', '主引擎点火 — 正在脱离壁炉星大气层...');
        } else {
          this.keypad.open(this.log.launchCodeKnown);
        }
        break;

      case 'code_terminal': {
        const isNew = this.log.discover('launch_code');
        this.hud.showDialogue({
          speaker: '村庄观测站 · 发射密码终端',
          text: `【发射授权码：${LAUNCH_CODE}】已写入飞船推理日志！东侧隔间的薄冰后方供奉着「古代记忆雕像」，用采样枪的吸取/热流光束即可融化薄冰进入。`,
        });
        if (!isNew) {
          this.hud.showToast(`发射密码：${LAUNCH_CODE}（已记入日志）`);
        }
        break;
      }

      case 'memory_statue':
        this.activateMemoryStatue();
        break;

      case 'geothermal_stele':
        this.log.discover('geothermal_stele');
        this.hud.showDialogue({
          speaker: '古代相变石碑',
          text: '“薄冰遇温热则化为流水，流水遇熔岩则凝为玄武岩并腾起蒸汽。唯有先民铸造的遗迹基岩，在时间与采样束面前永恒不毁。”试试融化上方溪底的薄冰吧！',
        });
        break;

      case 'ruin_chronicle':
        this.log.discover('ruin_chronicle');
        this.hud.showDialogue({
          speaker: '太阳系星图残碑',
          text: '“恒星赫利俄斯每 150 秒走向寂灭。其周遭环绕三处奇观：沙漏星落沙吞没神殿、冰彗星近星融出核心、碎空星熔岩蚀断岩桥。”继续向右前行，即可环绕星球回到篝火营地！',
        });
        break;
    }
  }

  private activateMemoryStatue(): void {
    const activated = this.state.triggerMemoryLink();
    if (activated) {
      this.hud.showToast('✦ 记忆雕像已激活！150 秒时间循环正式启动');
      this.hud.showDialogue({
        speaker: '古代记忆雕像 · 记忆同步完成',
        text: '雕像的三只眼睛骤然亮起青紫色光芒，你过往的探索记忆被刻录进时间回溯场！太阳系 150 秒倒计时正式启动——现在返回飞船输入密码升空，或继续向右绕行星球吧！',
      });
    } else {
      this.hud.showDialogue({
        speaker: '古代记忆雕像',
        text: '雕像正与你的飞船日志保持共振。无论超新星重置世界多少次，你发现的密码与线索都将伴随你归来。',
      });
    }
  }

  private getInteractLabels(): { desktop: string | null; touch: string | null } {
    if (this.state.mode === 'SPACE') {
      const p = this.ship.nearestPlanet;
      if (!p) return { desktop: null, touch: null };
      if (p.landable) {
        return { desktop: `着陆 · ${p.name}`, touch: '着陆' };
      }
      return { desktop: `轨道扫描 · ${p.name}`, touch: '扫描' };
    }

    if (this.state.mode !== 'PLANET' || !this.currentInteractable) {
      return { desktop: null, touch: null };
    }

    switch (this.currentInteractable.kind) {
      case 'ship':
        return this.state.shipUnlocked
          ? { desktop: '登船起飞（进入太阳系）', touch: '登船' }
          : { desktop: '输入飞船发射密码', touch: '输入密码' };
      case 'campfire':
        return { desktop: '靠近篝火（补满氧气与燃料）', touch: '篝火' };
      case 'npc_ela':
        return { desktop: '与 领航员艾拉 对话', touch: '对话' };
      case 'code_terminal':
        return { desktop: '扫描 发射密码终端', touch: '扫描' };
      case 'memory_statue':
        return {
          desktop: this.log.hasLinkedStatue ? '观察 古代记忆雕像' : '激活 古代记忆雕像',
          touch: this.log.hasLinkedStatue ? '扫描' : '激活雕像',
        };
      case 'geothermal_stele':
        return { desktop: '扫描 古代相变石碑', touch: '扫描' };
      case 'ruin_chronicle':
        return { desktop: '扫描 太阳系星图残碑', touch: '扫描' };
    }
  }

  private syncUI(): void {
    const labels = this.getInteractLabels();
    this.hud.update({
      mode: this.state.mode,
      oxygen: this.state.mode === 'SPACE' ? 100 : this.astronaut.oxygen,
      fuel: this.state.mode === 'SPACE' ? this.ship.fuel : this.astronaut.fuel,
      sand: this.gun.sandStored,
      maxSand: this.gun.maxSand,
      gunMode: this.input.gunMode,
      loopPhase: this.state.loop.phase,
      loopRemainingText: this.state.loop.formatRemaining(),
      loopCritical: this.state.loop.isCritical,
      loopCount: this.log.loopCount,
      hasUnreadLog: this.log.hasUnread,
      interactPrompt: labels.desktop,
    });
    this.touchUI.sync(this.state.mode, this.input.gunMode, labels.touch);
  }

  private render(): void {
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;

    const renderSpace =
      this.state.mode === 'SPACE' ||
      (this.state.mode === 'TRANSITION' &&
        this.state.transition &&
        ((this.state.transition.swapped && this.state.transition.to === 'SPACE') ||
          (!this.state.transition.swapped && this.state.transition.from === 'SPACE')));

    if (renderSpace) {
      this.renderSpaceView(ctx, cw, ch);
    } else {
      this.renderPlanetView(ctx, cw, ch);
    }

    // Atmosphere Transition Overlay
    if (this.state.mode === 'TRANSITION' && this.state.transition) {
      const p = this.state.transition.progress;
      const alpha = p < 0.5 ? p * 2 : (1 - p) * 2;
      ctx.fillStyle = `rgba(5, 10, 22, ${Math.min(1, alpha)})`;
      ctx.fillRect(0, 0, cw, ch);
      if (alpha > 0.35) {
        ctx.fillStyle = `rgba(225, 245, 255, ${alpha})`;
        ctx.font = `bold ${Math.max(14, Math.floor(cw * 0.018))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(this.state.transition.label, cw * 0.5, ch * 0.5);
      }
    }

    // Supernova Shockwave & Memory Rewind Overlay
    if (this.state.mode === 'SUPERNOVA' && this.state.supernova) {
      const p = this.state.supernova.progress;
      const maxR = Math.hypot(cw, ch) * 0.85;
      const r = Math.min(maxR, p * maxR * 1.45);

      const grad = ctx.createRadialGradient(cw * 0.5, ch * 0.5, r * 0.1, cw * 0.5, ch * 0.5, Math.max(1, r));
      grad.addColorStop(0, `rgba(235, 252, 255, ${Math.min(1, p * 1.6)})`);
      grad.addColorStop(0.55, `rgba(110, 200, 255, ${Math.min(0.95, p * 1.4)})`);
      grad.addColorStop(1, 'rgba(30, 60, 140, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cw, ch);

      if (p > 0.45) {
        const fadeWhite = Math.min(1, (p - 0.45) / 0.4);
        ctx.fillStyle = `rgba(240, 250, 255, ${fadeWhite})`;
        ctx.fillRect(0, 0, cw, ch);

        ctx.fillStyle = `rgba(14, 24, 48, ${fadeWhite})`;
        ctx.font = `bold ${Math.max(15, Math.floor(cw * 0.02))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(this.state.supernova.reason, cw * 0.5, ch * 0.5);
      }
    }
  }

  private renderPlanetView(ctx: CanvasRenderingContext2D, cw: number, ch: number): void {
    const shoulder = this.astronaut.getShoulderPos();
    const aimAngle = this.input.getCurrentAimAngle();

    // Draw pixel grid + entities onto crisp 320x180 offscreen canvas
    const offscreen = this.planet.renderToOffscreen(
      this.state.loop.progress,
      this.state.shipUnlocked,
      this.log.hasLinkedStatue,
      this.state.memoryPulseTimer,
      (offCtx) => {
        this.astronaut.render(
          offCtx,
          (wx, wy) => this.planet.worldToScreen(wx, wy),
          aimAngle
        );
        this.gun.render(
          offCtx,
          (wx, wy) => this.planet.worldToScreen(wx, wy),
          shoulder.x,
          shoulder.y,
          aimAngle
        );
      }
    );

    // Scale crisp pixel viewport cleanly to fill display while preserving exact 16:9 aspect
    ctx.fillStyle = '#050811';
    ctx.fillRect(0, 0, cw, ch);

    const scale = Math.min(cw / VIEW_W, ch / VIEW_H);
    const drawW = Math.floor(VIEW_W * scale);
    const drawH = Math.floor(VIEW_H * scale);
    const offsetX = Math.floor((cw - drawW) * 0.5);
    const offsetY = Math.floor((ch - drawH) * 0.5);

    this.input.setViewportRect(offsetX, offsetY, drawW, drawH, VIEW_W, VIEW_H);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(offscreen, 0, 0, VIEW_W, VIEW_H, offsetX, offsetY, drawW, drawH);
  }

  private renderSpaceView(ctx: CanvasRenderingContext2D, cw: number, ch: number): void {
    // Crisp scaled logical coordinate frame for top-down solar system
    const scale = Math.max(1, Math.min(cw / 560, ch / 330));
    const logicalW = cw / scale;
    const logicalH = ch / scale;

    ctx.save();
    ctx.scale(scale, scale);
    this.solar.render(
      ctx,
      logicalW,
      logicalH,
      this.spaceCamX,
      this.spaceCamY,
      this.state.loop.progress,
      this.ship.nearestPlanet ? this.ship.nearestPlanet.id : null
    );
    this.ship.render(ctx, logicalW, logicalH, this.spaceCamX, this.spaceCamY);

    // Subtle navigation indicator pointing toward Homeworld if off-screen
    const home = this.solar.getHomeworld();
    const hsx = logicalW * 0.5 + (home.x - this.spaceCamX);
    const hsy = logicalH * 0.5 + (home.y - this.spaceCamY);
    if (hsx < 20 || hsx > logicalW - 20 || hsy < 20 || hsy > logicalH - 20) {
      const ang = Math.atan2(hsy - logicalH * 0.5, hsx - logicalW * 0.5);
      const ix = logicalW * 0.5 + Math.cos(ang) * (Math.min(logicalW, logicalH) * 0.42);
      const iy = logicalH * 0.5 + Math.sin(ang) * (Math.min(logicalW, logicalH) * 0.42);
      ctx.fillStyle = '#69e29c';
      ctx.beginPath();
      ctx.arc(ix, iy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('壁炉星', ix, iy - 7);
    }

    ctx.restore();
  }
}

new ElDoradoGame();
