import './styles/main.css';
import { GameStateMachine } from './core/gameState';
import { ShipLog } from './core/shipLog';
import { LAUNCH_CODE, LOOP_DURATION_SECONDS, OxygenStatus } from './core/types';
import { Astronaut } from './entities/astronaut';
import { SamplingGun } from './entities/samplingGun';
import { InputManager } from './input/inputManager';
import { PlanetInteractable } from './planet/homeworldBuilder';
import { PlanetWorld, VIEW_H, VIEW_W } from './planet/planetWorld';
import { PlanetBody, SolarSystem } from './space/solarSystem';
import { SpaceShip } from './space/spaceShip';
import { HudUI } from './ui/hud';
import { KeypadModal } from './ui/keypadModal';
import { LogModal } from './ui/logModal';
import { TouchControlsUI } from './ui/touchControls';

const FIXED_DT = 1 / 60;
const TARGET_CYCLE_ORDER: Array<PlanetBody['id'] | null> = [
  'hourglass',
  'homeworld',
  'hollow',
  'comet',
  null,
];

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
  private lockedPlanetId: PlanetBody['id'] | null = null;
  private lastSpaceScale = 1;
  private lastVentId: string | null = null;
  private lowO2WarnCooldown = 0;
  private dozeOverlayTimer = 0;
  private dozeOverlayLabel = '';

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
      onInputModeChange: (isTouch) => {
        document.body.classList.toggle('touch-active', isTouch);
        if (!isTouch) {
          this.touchUI.resetTouches();
        }
      },
      onToggleLog: () => {
        if (this.keypad.isOpen) return;
        if (!this.logModal.isOpen) {
          this.resetInputAndTouches();
        }
        this.logModal.toggle();
      },
      onEscape: () => {
        if (this.keypad.isOpen) this.keypad.close();
        else if (this.logModal.isOpen) this.logModal.close();
        else if (this.state.mode === 'SPACE' && this.lockedPlanetId) {
          this.lockedPlanetId = null;
          this.hud.showToast('已取消天体目标锁定');
        } else {
          this.hud.hideDialogue();
        }
      },
      onCanvasClick: (canvasX, canvasY) => {
        this.handleCanvasClick(canvasX, canvasY);
      },
    });

    this.hud = new HudUI(this.uiRoot, {
      onToggleGunMode: () => this.input.toggleGunMode(),
      onOpenLog: () => {
        if (this.keypad.isOpen) return;
        if (!this.logModal.isOpen) {
          this.resetInputAndTouches();
        }
        this.logModal.toggle();
      },
      onResetLoop: () => {
        if (this.keypad.isOpen) this.keypad.close();
        if (this.logModal.isOpen) this.logModal.close();
        this.resetInputAndTouches();
        this.state.triggerManualReset();
      },
      onInteractClick: () => this.input.triggerInteract(),
      onSecondaryClick: () => this.input.triggerDoze(),
    });

    this.keypad = new KeypadModal(this.uiRoot, {
      onSuccess: () => {
        this.state.shipUnlocked = true;
        this.log.discover('launch_code');
        this.log.markShipUnlocked();
        if (this.log.hasLinkedStatue) {
          this.hud.showToast('✦ 飞船已解锁！再次按交互键即可登船起飞');
          this.hud.showDialogue({
            speaker: '飞船中控系统',
            text: '发射权限已认证，记忆雕像回溯场已同步。现在可随时登船升空探索微型太阳系！',
          });
        } else {
          this.hud.showToast('✦ 密码已认证，请先激活观测站记忆雕像后再起飞');
          this.hud.showDialogue({
            speaker: '飞船中控系统 · 安全起飞锁',
            text: '发射密码已通过验证！但首次启航前必须先前往东侧村庄观测站密室，融化薄冰门并激活「古代记忆雕像」绑定时间回溯场。',
          });
        }
      },
      onClose: () => {
        this.resetInputAndTouches();
      },
    });

    this.logModal = new LogModal(this.uiRoot, this.log, () => {
      this.resetInputAndTouches();
      this.state.hardResetAll();
      this.hud.showToast('存档已清空，重新开始母星引导阶段');
    });

    this.touchUI = new TouchControlsUI(this.uiRoot, this.input);

    // Issue #7: Apply detected initial touch mode immediately before first touch event!
    document.body.classList.toggle('touch-active', this.input.isTouchDevice);

    // Toast notification when a new Ship Log entry is recorded
    this.log.onChange((newClue) => {
      if (newClue) {
        this.hud.showToast(`✦ 飞船日志已更新：${newClue.title}`);
      }
    });

    this.handleResize();
    window.addEventListener('resize', () => this.handleResize());
    window.addEventListener('orientationchange', () => {
      window.setTimeout(() => this.handleResize(), 60);
    });
    window.visualViewport?.addEventListener('resize', () => this.handleResize());

    // Welcome intro dialogue on first wake-up
    if (!this.log.hasLinkedStatue) {
      const gunHint = this.input.isTouchDevice
        ? '右侧摇杆瞄准发射、点按按钮切换吸/喷'
        : '左键吸沙/融冰、右键喷沙';
      this.hud.showDialogue(
        {
          speaker: '营地提示 · 时间静止中',
          text: `你在壁炉星的篝火旁醒来（地表拥有可呼吸大气）。向右前行可查看上锁的飞船，再用便携式采样枪（${gunHint}）清理东侧村庄观测站西门的沙堆，寻找发射密码与记忆雕像！`,
        },
        9500
      );
    } else if (this.state.shipUnlocked) {
      this.hud.showToast(`循环 #${this.log.loopCount} 已开始 · 密码已记录，可直接登船起飞`);
    }

    this.syncUI();
    this.render();
    this.lastTime = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  private resetInputAndTouches(): void {
    this.input.clearTransient();
    this.touchUI.resetTouches();
  }

  private handleResize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    this.canvas.width = Math.max(320, Math.floor(vw * dpr));
    this.canvas.height = Math.max(180, Math.floor(vh * dpr));
    this.ctx.imageSmoothingEnabled = false;
    this.input.refreshCanvasRect();
  }

  private handleCanvasClick(canvasX: number, canvasY: number): void {
    if (this.state.mode !== 'SPACE' || this.keypad.isOpen || this.logModal.isOpen) return;
    const lx = canvasX / Math.max(0.1, this.lastSpaceScale);
    const ly = canvasY / Math.max(0.1, this.lastSpaceScale);
    const picked = this.solar.pickPlanetAtLogical(lx, ly);
    if (!picked) return;

    if (this.lockedPlanetId === picked.id) {
      this.lockedPlanetId = null;
      this.hud.showToast(`已取消锁定 ${picked.shortName}`);
    } else {
      this.lockedPlanetId = picked.id;
      this.hud.showToast(`◎ 已锁定目标：${picked.name}（按 Shift/Space/V 匹配相对速度）`);
    }
  }

  private cycleLockedTarget(): void {
    const idx = TARGET_CYCLE_ORDER.indexOf(this.lockedPlanetId);
    const nextId = TARGET_CYCLE_ORDER[(idx + 1) % TARGET_CYCLE_ORDER.length];
    this.lockedPlanetId = nextId;
    const nextPlanet = this.solar.getPlanetById(nextId);
    if (nextPlanet) {
      this.hud.showToast(`◎ 已锁定目标：${nextPlanet.name}`);
    } else {
      this.hud.showToast('已取消目标锁定（恢复恒星系惯性减速）');
    }
  }

  private handleWorldReset(): void {
    this.planet.reset();
    this.astronaut.reset(this.planet.meta.spawnX, this.planet.meta.spawnY);
    this.gun.reset();
    this.solar.reset();
    this.lockedPlanetId = null;
    this.lastVentId = null;
    this.lowO2WarnCooldown = 0;
    this.dozeOverlayTimer = 0;
    this.hud.hideDialogue();
    this.resetInputAndTouches();

    if (this.state.shipUnlocked && this.log.hasLinkedStatue) {
      this.hud.showToast(`记忆已回溯（循环 #${this.log.loopCount}）· 密码已保存，可直接登船`);
    } else if (this.log.hasLinkedStatue) {
      this.hud.showToast(`记忆已回溯（循环 #${this.log.loopCount}）· ${LOOP_DURATION_SECONDS} 秒倒计时重启`);
    }
  }

  private handleWorldSwap(target: 'PLANET' | 'SPACE'): void {
    this.hud.hideDialogue();
    this.resetInputAndTouches();
    if (target === 'SPACE') {
      const home = this.solar.getHomeworld();
      this.ship.launchFrom(home);
      this.spaceCamX = this.ship.x;
      this.spaceCamY = this.ship.y;
    } else {
      // Land back cleanly on Homeworld Launch Pad beside the ship with full atmospheric O2
      this.astronaut.x = this.planet.meta.shipX - 18;
      this.astronaut.y = this.planet.meta.shipY;
      this.astronaut.vx = 0;
      this.astronaut.vy = 0;
      this.astronaut.oxygen = 100;
      this.astronaut.oxygenStatus = 'surface';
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

    if (this.dozeOverlayTimer > 0) {
      this.dozeOverlayTimer = Math.max(0, this.dozeOverlayTimer - dt);
    }
    if (this.lowO2WarnCooldown > 0) {
      this.lowO2WarnCooldown = Math.max(0, this.lowO2WarnCooldown - dt);
    }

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
      // Fuel recharge near campfire or spaceship
      const dCamp = Math.hypot(
        this.planet.grid.shortestDeltaX(this.astronaut.x, this.planet.meta.campfireX),
        this.astronaut.y - this.planet.meta.campfireY
      );
      const dShip = Math.hypot(
        this.planet.grid.shortestDeltaX(this.astronaut.x, this.planet.meta.shipX),
        this.astronaut.y - this.planet.meta.shipY
      );
      const nearFuelSource = dCamp < 34 || dShip < 38;

      // Issue #6: Homeworld surface has breathable atmosphere; underground cavern consumes O2 except near glowing vents
      const activeVent = this.planet.findActiveOxygenVent(this.astronaut.x, this.astronaut.y);
      const hasSurfaceAtmo = this.astronaut.y <= 166;

      if (activeVent && this.lastVentId !== activeVent.id) {
        this.lastVentId = activeVent.id;
        if (this.astronaut.oxygen < 96) {
          this.hud.showToast(`✦ 靠近${activeVent.label} · 正在快速补充氧气`);
        }
      } else if (!activeVent) {
        this.lastVentId = null;
      }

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
        {
          hasSurfaceAtmo,
          nearOxygenVent: activeVent !== null,
          nearFuelSource,
        }
      );

      if (deathReason) {
        this.resetInputAndTouches();
        this.state.triggerSupernova(deathReason);
        return;
      }

      // Low O2 alert while draining underground or underwater
      if (
        (this.astronaut.oxygenStatus === 'underground' || this.astronaut.oxygenStatus === 'water') &&
        this.astronaut.oxygen < 28 &&
        this.lowO2WarnCooldown <= 0
      ) {
        this.lowO2WarnCooldown = 7;
        this.hud.showToast(
          this.astronaut.oxygenStatus === 'water'
            ? '⚠ 水下氧气不足！请尽快浮出水面呼吸'
            : '⚠ 氧气不足！请靠近地下发光通风口或沿东侧阶台返回地表'
        );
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

      if (snap.dozePressed && this.canDozeHere()) {
        const place = this.currentInteractable?.kind === 'ship' ? '飞船舱内' : '篝火旁';
        this.performDoze(place);
      } else if (snap.interactPressed && this.currentInteractable) {
        this.handlePlanetInteract(this.currentInteractable);
      }
    }
  }

  private updateSpaceMode(dt: number, modalOpen: boolean): void {
    const snap = this.input.sample(0, 0, modalOpen);
    if (modalOpen) return;

    if (snap.cycleTargetPressed) {
      this.cycleLockedTarget();
    }

    const lockedPlanet = this.solar.getPlanetById(this.lockedPlanetId);
    const hazard = this.ship.update(
      dt,
      {
        thrustX: snap.moveX,
        thrustY: snap.moveY,
        brakeHeld: snap.brakeHeld,
        matchVelocityPressed: snap.matchVelocityPressed,
      },
      this.solar,
      this.state.loop.progress,
      lockedPlanet
    );

    if (hazard) {
      this.resetInputAndTouches();
      this.state.triggerSupernova(hazard);
      return;
    }

    if (this.ship.oxygen < 25 && this.lowO2WarnCooldown <= 0) {
      this.lowO2WarnCooldown = 8;
      this.hud.showToast('⚠ 飞船维生氧气偏低！请返航壁炉星再入大气层补氧');
    }

    // Smooth space camera follows ship
    const lerp = Math.min(1, dt * 6);
    this.spaceCamX += (this.ship.x - this.spaceCamX) * lerp;
    this.spaceCamY += (this.ship.y - this.spaceCamY) * lerp;

    if (snap.interactPressed && this.ship.nearestPlanet) {
      const target = this.ship.nearestPlanet;
      if (target.landable) {
        this.resetInputAndTouches();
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

  private canDozeHere(): boolean {
    if (this.state.mode !== 'PLANET' || !this.currentInteractable) return false;
    if (this.currentInteractable.kind === 'campfire') return true;
    if (
      this.currentInteractable.kind === 'ship' &&
      this.state.shipUnlocked &&
      this.log.hasLinkedStatue
    ) {
      return true;
    }
    return false;
  }

  private performDoze(placeLabel: string): void {
    if (this.state.loop.phase !== 'ACTIVE') {
      this.hud.showToast('时间静止中，激活观测站记忆雕像开启时间循环后可打盹快进');
      return;
    }
    if (this.state.loop.remaining < 15) {
      this.hud.showToast('⚠ 距离超新星爆发不足 15 秒，无法继续打盹快进！');
      return;
    }

    const advanced = this.state.loop.fastForward(30);
    if (advanced <= 0) {
      this.hud.showToast('⚠ 距离超新星爆发过近，无法继续打盹快进！');
      return;
    }

    // Synchronize solar system planetary orbits & top off suit vitals
    this.solar.update(advanced);
    this.astronaut.oxygen = 100;
    this.astronaut.fuel = 100;

    const secs = Math.round(advanced);
    this.dozeOverlayTimer = 0.85;
    this.dozeOverlayLabel = `✦ 在${placeLabel}打盹 · 时间快进 +${secs} 秒...`;
    this.hud.showToast(
      `✦ 已快进 +${secs} 秒（剩余 ${this.state.loop.formatRemaining()}）· 太阳系轨道同步推进`
    );
  }

  private handlePlanetInteract(item: PlanetInteractable): void {
    switch (item.kind) {
      case 'campfire':
        this.astronaut.oxygen = 100;
        this.astronaut.fuel = 100;
        if (this.state.loop.phase === 'ACTIVE') {
          this.performDoze('篝火旁');
        } else {
          this.hud.showDialogue({
            speaker: '篝火营地',
            text: '温暖的火光补满了你的喷气燃料。壁炉星地表自带可呼吸大气；一旦激活观测站记忆雕像开启时间循环，还可在此打盹快进时间（+30 秒）！',
          });
        }
        break;

      case 'npc_ela':
        if (this.log.launchCodeKnown && this.log.hasLinkedStatue) {
          this.hud.showDialogue({
            speaker: '领航员 艾拉',
            text: `你拿到发射密码 ${LAUNCH_CODE} 并且唤醒了古代雕像？快去发射台登船起飞吧！在太空中点击天体或按 T 可锁定目标，按 Shift/Space/V 可一键匹配相对速度！`,
          });
        } else if (this.log.launchCodeKnown) {
          this.hud.showDialogue({
            speaker: '领航员 艾拉',
            text: `太棒了，密码就是 ${LAUNCH_CODE}！别忘了用采样枪融化观测站里面的薄冰门，先激活那尊古代记忆雕像，飞船安全锁才会放行起飞！`,
          });
        } else {
          this.hud.showDialogue({
            speaker: '领航员 艾拉',
            text: '早安，探险家！飞船的发射密码锁在东边山坡的村庄观测站里，但西门入口被滑沙堵住了。用你的采样枪（吸沙/融冰）一口气清出通道吧——放心，它绝不会损伤古代遗迹基岩。',
          });
        }
        break;

      case 'ship':
        this.log.discover('ship_locked');
        if (this.state.shipUnlocked) {
          if (!this.log.hasLinkedStatue) {
            this.hud.showDialogue({
              speaker: '飞船中控系统 · 首次启航安全锁',
              text: '检测到尚未与东侧村庄观测站密室中的「古代记忆雕像」建立同步链接！请先清理西门沙堆进入观测站，融化薄冰激活记忆雕像后再登船起飞。',
            });
            this.hud.showToast('请先激活观测站内的古代记忆雕像，再登船起飞');
            return;
          }
          this.resetInputAndTouches();
          this.state.beginTransition('SPACE', '主引擎点火 — 正在脱离壁炉星大气层...');
        } else {
          this.resetInputAndTouches();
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
          text: '“薄冰遇温热则化为流水，流水遇熔岩则凝为玄武岩并腾起蒸汽。唯有先民铸造的遗迹基岩，在时间与采样束面前永恒不毁。”注意洞内发光通风口可随时补充氧气！',
        });
        break;

      case 'ruin_chronicle':
        this.log.discover('ruin_chronicle');
        this.hud.showDialogue({
          speaker: '太阳系星图残碑',
          text: `“恒星赫利俄斯每 ${LOOP_DURATION_SECONDS} 秒走向寂灭。其周遭环绕三处奇观：沙漏星落沙吞没神殿、冰彗星近星融出核心、碎空星熔岩蚀断岩桥。”继续向右前行，即可环绕星球回到篝火营地！`,
        });
        break;
    }
  }

  private activateMemoryStatue(): void {
    const activated = this.state.triggerMemoryLink();
    const gateOpened = this.planet.openObservatoryEastGate();
    if (activated) {
      this.hud.showToast(`✦ 记忆雕像已激活！${LOOP_DURATION_SECONDS} 秒时间循环启动 · 东侧暗门已开启`);
      this.hud.showDialogue({
        speaker: '古代记忆雕像 · 记忆同步完成',
        text: `雕像的三只眼睛骤然亮起青紫色光芒，观测站东侧遗迹暗门随之开启！太阳系 ${LOOP_DURATION_SECONDS} 秒时间循环正式启动——现在可从东侧绕行星球，或返回发射台登船升空！`,
      });
    } else if (gateOpened) {
      this.hud.showToast('✦ 观测站东侧遗迹暗门已从内侧开启！');
      this.hud.showDialogue({
        speaker: '古代记忆雕像',
        text: '雕像再次与你共鸣，观测站东侧遗迹暗门已缓缓开启。你可以从东门直通星图残碑与环星步道。',
      });
    } else {
      this.hud.showDialogue({
        speaker: '古代记忆雕像',
        text: '雕像正与你的飞船日志保持共振。无论超新星重置世界多少次，你发现的密码与线索都将伴随你归来。',
      });
    }
  }

  private getInteractLabels(): {
    desktop: string | null;
    secondary: string | null;
    touch: string | null;
    touchDoze: string | null;
  } {
    if (this.state.mode === 'SPACE') {
      const p = this.ship.nearestPlanet;
      if (!p) return { desktop: null, secondary: null, touch: null, touchDoze: null };
      if (p.landable) {
        return { desktop: `着陆 · ${p.name}`, secondary: null, touch: '着陆', touchDoze: null };
      }
      return { desktop: `轨道扫描 · ${p.name}`, secondary: null, touch: '扫描', touchDoze: null };
    }

    if (this.state.mode !== 'PLANET' || !this.currentInteractable) {
      return { desktop: null, secondary: null, touch: null, touchDoze: null };
    }

    const activeLoop = this.state.loop.phase === 'ACTIVE';

    switch (this.currentInteractable.kind) {
      case 'ship': {
        const canLaunch = this.state.shipUnlocked && this.log.hasLinkedStatue;
        const secondary = canLaunch && activeLoop ? '船舱打盹（快进 30s）' : null;
        const touchDoze = canLaunch && activeLoop ? '打盹 +30s' : null;
        if (canLaunch) {
          return {
            desktop: '登船起飞（进入太阳系）',
            secondary,
            touch: '登船',
            touchDoze,
          };
        }
        if (this.state.shipUnlocked && !this.log.hasLinkedStatue) {
          return {
            desktop: '查看飞船（需先激活记忆雕像）',
            secondary: null,
            touch: '查看飞船',
            touchDoze: null,
          };
        }
        return {
          desktop: '输入飞船发射密码',
          secondary: null,
          touch: '输入密码',
          touchDoze: null,
        };
      }
      case 'campfire':
        return activeLoop
          ? {
              desktop: '篝火打盹（快进 30s）',
              secondary: null,
              touch: '打盹 +30s',
              touchDoze: null,
            }
          : {
              desktop: '靠近篝火（补满燃料）',
              secondary: null,
              touch: '篝火',
              touchDoze: null,
            };
      case 'npc_ela':
        return { desktop: '与 领航员艾拉 对话', secondary: null, touch: '对话', touchDoze: null };
      case 'code_terminal':
        return { desktop: '扫描 发射密码终端', secondary: null, touch: '扫描', touchDoze: null };
      case 'memory_statue':
        return {
          desktop: this.log.hasLinkedStatue ? '观察 古代记忆雕像' : '激活 古代记忆雕像',
          secondary: null,
          touch: this.log.hasLinkedStatue ? '扫描' : '激活雕像',
          touchDoze: null,
        };
      case 'geothermal_stele':
        return { desktop: '扫描 古代相变石碑', secondary: null, touch: '扫描', touchDoze: null };
      case 'ruin_chronicle':
        return { desktop: '扫描 太阳系星图残碑', secondary: null, touch: '扫描', touchDoze: null };
    }
  }

  private getSpaceTelemetry(): string | null {
    if (this.state.mode !== 'SPACE') return null;
    const locked = this.solar.getPlanetById(this.lockedPlanetId);
    if (locked) {
      const dist = Math.round(Math.hypot(locked.x - this.ship.x, locked.y - this.ship.y));
      const relV = Math.hypot(this.ship.vx - locked.vx, this.ship.vy - locked.vy).toFixed(1);
      const matchTag = this.ship.isMatchingVelocity ? ' · 匹配速度中' : '';
      return `◎ 锁定：${locked.shortName} | 距离 ${dist}m | 相对速度 ${relV} m/s${matchTag}`;
    }
    const absV = Math.hypot(this.ship.vx, this.ship.vy).toFixed(1);
    const hint = this.input.isTouchDevice ? '点按天体或[锁定目标]' : '点击天体或按 [T] 锁定';
    return `未锁定目标（${hint}）| 航速 ${absV} m/s`;
  }

  private syncUI(): void {
    const labels = this.getInteractLabels();
    const inSpace = this.state.mode === 'SPACE';
    const lockedPlanet = inSpace ? this.solar.getPlanetById(this.lockedPlanetId) : null;
    const oxygenStatus: OxygenStatus = inSpace ? 'space' : this.astronaut.oxygenStatus;

    this.hud.update({
      mode: this.state.mode,
      oxygen: inSpace ? this.ship.oxygen : this.astronaut.oxygen,
      oxygenStatus,
      fuel: inSpace ? this.ship.fuel : this.astronaut.fuel,
      sand: this.gun.sandStored,
      maxSand: this.gun.maxSand,
      gunMode: this.input.gunMode,
      loopPhase: this.state.loop.phase,
      loopRemainingText: this.state.loop.formatRemaining(),
      loopCritical: this.state.loop.isCritical,
      loopCount: this.log.loopCount,
      hasUnreadLog: this.log.hasUnread,
      interactPrompt: labels.desktop,
      secondaryPrompt: labels.secondary,
      spaceTelemetry: this.getSpaceTelemetry(),
      spaceMatching: inSpace && this.ship.isMatchingVelocity,
    });

    this.touchUI.sync({
      mode: this.state.mode,
      gunMode: this.input.gunMode,
      interactTouchLabel: labels.touch,
      dozeTouchLabel: labels.touchDoze,
      lockedTargetShortName: lockedPlanet ? lockedPlanet.shortName : null,
    });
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

    // Smooth Doze / Time Fast-Forward Overlay
    if (this.dozeOverlayTimer > 0) {
      const p = 1 - this.dozeOverlayTimer / 0.85; // 0 -> 1
      const alpha = Math.sin(p * Math.PI) * 0.78;
      ctx.fillStyle = `rgba(6, 10, 24, ${alpha.toFixed(3)})`;
      ctx.fillRect(0, 0, cw, ch);
      if (alpha > 0.25) {
        ctx.fillStyle = `rgba(235, 224, 255, ${Math.min(1, alpha * 1.3).toFixed(3)})`;
        ctx.font = `bold ${Math.max(14, Math.floor(cw * 0.018))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(this.dozeOverlayLabel, cw * 0.5, ch * 0.48);
      }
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
    this.lastSpaceScale = scale;
    const logicalW = cw / scale;
    const logicalH = ch / scale;

    const lockedPlanet = this.solar.getPlanetById(this.lockedPlanetId);

    ctx.save();
    ctx.scale(scale, scale);
    this.solar.render(
      ctx,
      logicalW,
      logicalH,
      this.spaceCamX,
      this.spaceCamY,
      this.state.loop.progress,
      this.ship.nearestPlanet ? this.ship.nearestPlanet.id : null,
      this.lockedPlanetId,
      this.ship.x,
      this.ship.y,
      this.ship.vx,
      this.ship.vy
    );
    this.ship.render(ctx, logicalW, logicalH, this.spaceCamX, this.spaceCamY, lockedPlanet);
    ctx.restore();
  }
}

new ElDoradoGame();
