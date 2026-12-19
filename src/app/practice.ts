import GUI from 'lil-gui';
import { Ball, BallSnapshot, restoreBall, snapshotBall } from '../physics/ball';
import { cueGeometry, Shot, strike } from '../physics/cue';
import { defaultParams, PhysicsParams } from '../physics/params';
import { GuideMode, Prediction, predict } from '../physics/predict';
import { createRack, RACK_LABELS, RackType } from '../physics/racks';
import { Table, TABLE_SPECS } from '../physics/table';
import { Vec3 } from '../physics/vec3';
import { SimEvent, World } from '../physics/world';
import { BALL_COLORS } from '../render/textures';
import { TableView, ViewMode } from '../render/view';
import { describeTip, SpinPad } from '../ui/spinPad';
import { Sfx } from './audio';

type Mode = 'shoot' | 'place';
type Phase = 'aiming' | 'stroking' | 'running';

interface Snapshot {
  balls: BallSnapshot[];
  shot: Shot;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const deg = (r: number) => (r * 180) / Math.PI;
/** toFixed で "-0.0" を出さない */
const fmt = (x: number, d: number) => {
  const t = x.toFixed(d);
  return /^-0\.?0*$/.test(t) ? t.slice(1) : t;
};

const MOTION_LABEL: Record<string, string> = {
  sliding: 'スライド',
  rolling: '転がり',
  spinning: 'その場回転',
  stationary: '停止',
  pocketed: 'ポケット',
};

export class PracticeApp {
  params: PhysicsParams = defaultParams();
  table: Table;
  world: World;
  view: TableView;
  sfx = new Sfx();
  shot: Shot = { aim: 0, speed: 2.5, tipX: 0, tipY: 0, elevation: 5 };
  mode: Mode = 'shoot';
  phase: Phase = 'aiming';
  guideMode: GuideMode = 'aim';
  rack: RackType = 'nine';
  history: Snapshot[] = [];

  settings = {
    tableSize: '9ft',
    clothColor: '#245a92',
    simSpeed: 1,
    sound: true,
  };

  private spinPad: SpinPad;
  private _predDirty = true;
  private dirtyAt = 0;
  private get predDirty(): boolean {
    return this._predDirty;
  }
  private set predDirty(v: boolean) {
    this._predDirty = v;
    if (v) this.dirtyAt = performance.now();
  }
  private lastPredAt = 0;
  private strokeStart = 0;
  private accumulator = 0;
  private lastFrame = performance.now();
  private dragBall: Ball | null = null;
  private topAiming = false;
  private shotLog: SimEvent[] = [];
  private shotSummary = '';

  constructor(stage: HTMLElement) {
    this.table = new Table(TABLE_SPECS[this.settings.tableSize]);
    this.world = new World(this.table, this.params);
    this.world.onEvent = (e) => this.onSimEvent(e);
    this.view = new TableView(stage, this.params.ballRadius);
    this.view.buildTable(this.table, this.settings.clothColor);

    this.spinPad = new SpinPad($('spinpad'), () => this.params.miscueLimit);
    this.spinPad.onChange = (x, y) => {
      this.shot.tipX = x;
      this.shot.tipY = y;
      this.updateLabels();
    };

    this.loadRack('nine');
    this.bindUI();
    this.buildSettings();
    this.updateLabels();
    requestAnimationFrame((t) => this.frame(t));
  }

  // -------------------------------------------------------------------------
  // 状態操作

  loadRack(type: RackType): void {
    this.rack = type;
    const sel = document.getElementById('rack') as HTMLSelectElement | null;
    if (sel) sel.value = type;
    this.world.balls = createRack(type, this.table, this.params.ballRadius);
    // 自然に見えるよう姿勢をランダム化
    for (const b of this.world.balls) {
      const u = Math.random(), v = Math.random(), w = Math.random();
      const s1 = Math.sqrt(1 - u), s2 = Math.sqrt(u);
      b.q = [s1 * Math.sin(2 * Math.PI * v), s1 * Math.cos(2 * Math.PI * v), s2 * Math.sin(2 * Math.PI * w), s2 * Math.cos(2 * Math.PI * w)];
    }
    this.history = [];
    this.shot.aim = 0;
    this.phase = 'aiming';
    this.shotSummary = '';
    this.refreshAfterChange(false);
  }

  private snapshot(): Snapshot {
    return { balls: this.world.balls.map(snapshotBall), shot: { ...this.shot } };
  }

  private restore(s: Snapshot): void {
    this.world.balls = s.balls.map(restoreBall);
    this.shot = { ...s.shot };
    this.spinPad.set(this.shot.tipX, this.shot.tipY);
    ($('power') as HTMLInputElement).value = String(this.shot.speed);
    ($('elev') as HTMLInputElement).value = String(this.shot.elevation);
    this.phase = 'aiming';
    this.shotSummary = '';
    this.refreshAfterChange(false);
  }

  undo(): void {
    const s = this.history.pop();
    if (!s) return;
    this.restore(s);
  }

  shoot(): void {
    if (this.phase !== 'aiming' || this.mode !== 'shoot') return;
    const cb = this.world.cueBall;
    if (!cb || cb.pocketed) return;
    this.sfx.unlock();
    this.history.push(this.snapshot());
    if (this.history.length > 100) this.history.shift();
    this.phase = 'stroking';
    this.strokeStart = performance.now();
    this.view.setGuide(null, this.params.ballRadius);
  }

  private launch(): void {
    const res = this.world.shoot(this.shot);
    this.sfx.cue(this.shot.speed);
    this.phase = 'running';
    this.accumulator = 0;
    this.shotLog = [];
    if (res) {
      const parts = [
        `<span class="k">手球初速</span> ${res.v.length().toFixed(2)} m/s`,
        `<span class="k">回転</span> 横 ${fmt(res.w.z / (2 * Math.PI), 1)} rps / 縦 ${fmt(
          (res.w.horizontal().length() / (2 * Math.PI)) *
            Math.sign(res.w.x * -Math.sin(this.shot.aim) + res.w.y * Math.cos(this.shot.aim)),
          1,
        )} rps`,
      ];
      if (Math.abs(res.squirt) > 1e-4) parts.push(`<span class="k">スクワート</span> ${deg(res.squirt).toFixed(2)}°`);
      if (res.miscue) parts.push('<span class="warn">ミスキュー域の撞点です</span>');
      this.shotSummary = parts.join('<br>');
    }
  }

  private onSimEvent(e: SimEvent): void {
    if (this.phase !== 'running') return;
    this.shotLog.push(e);
    if (e.type === 'ball') this.sfx.ball(e.speed);
    else if (e.type === 'cushion') this.sfx.cushion(e.speed);
    else this.sfx.pocket();
  }

  private onRest(): void {
    this.phase = 'aiming';
    const cb = this.world.cueBall;
    let msg = '';
    if (cb && cb.pocketed) {
      // スクラッチ: ヘッドスポット付近に戻し、配置可能に
      cb.motion = 'stationary';
      cb.pocketId = -1;
      cb.v = Vec3.ZERO;
      cb.w = Vec3.ZERO;
      cb.p = this.freeSpot(new Vec3(this.table.headSpot.x, 0, this.params.ballRadius), 0);
      msg = 'スクラッチ: 手球を戻しました（配置モードで移動可）';
    }
    const first = this.shotLog.find((e) => e.type === 'ball' && (e.a === 0 || e.b === 0));
    const lines: string[] = [];
    if (first && first.type === 'ball') {
      const ob = first.a === 0 ? first.b : first.a;
      lines.push(
        `<span class="k">最初の接触</span> ${ob}番 / カット角 ${first.cutDeg.toFixed(1)}° / スロー ${Math.abs(first.throwDeg).toFixed(2)}°`,
      );
    }
    const pocketed = this.shotLog.filter((e) => e.type === 'pocket').map((e) => (e.a === 0 ? '手球' : `${e.a}番`));
    if (pocketed.length) lines.push(`<span class="k">ポケット</span> ${pocketed.join(', ')}`);
    if (lines.length) this.shotSummary += '<br>' + lines.join('<br>');
    this.setStatus(msg);
    this.refreshAfterChange(true);
  }

  /** 配置などでボール状況が変わった後 */
  private refreshAfterChange(animateCam: boolean): void {
    this.predDirty = true;
    const cb = this.world.cueBall;
    if (cb && !cb.pocketed && this.view.viewMode === 'aim') this.view.focusOn(cb.p, this.shot.aim, animateCam);
    this.updatePalette();
    this.updateLabels();
  }

  /** p 付近で他球と重ならない位置 */
  private freeSpot(p: Vec3, ignore: number): Vec3 {
    const R = this.params.ballRadius;
    const ok = (q: Vec3) =>
      this.table.isInsidePlayArea(q, R) &&
      this.world.balls.every((b) => b.number === ignore || b.pocketed || b.p.horizontal().distanceTo(q.horizontal()) >= 2 * R + 1e-4);
    if (ok(p)) return p;
    for (let ring = 1; ring < 60; ring++) {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const q = new Vec3(p.x + Math.cos(a) * ring * R * 0.7, p.y + Math.sin(a) * ring * R * 0.7, R);
        if (ok(q)) return q;
      }
    }
    return p;
  }

  // -------------------------------------------------------------------------
  // メインループ

  private frame(now: number): void {
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const P = this.params;
    const cb = this.world.cueBall;

    if (this.phase === 'aiming' && this.mode === 'shoot' && this.view.viewMode === 'aim' && !this.view.tweening) {
      const a = this.view.cameraAim();
      if (Math.abs(a - this.shot.aim) > 1e-7) {
        this.shot.aim = a;
        this.predDirty = true;
        this.updateLabels();
      }
    }

    // キュー表示とストローク
    let pull = 0.03;
    if (this.phase === 'stroking') {
      const t = (now - this.strokeStart) / 1000;
      const back = 0.12 + this.shot.speed * 0.015;
      const T1 = 0.28; // テイクバック
      const T2 = Math.max(0.05, 0.16 - this.shot.speed * 0.012); // 前進
      if (t < T1) pull = 0.03 + back * Math.sin(((t / T1) * Math.PI) / 2);
      else if (t < T1 + T2) pull = 0.03 + back - (back + 0.03) * ((t - T1) / T2);
      else {
        pull = 0;
        this.launch();
      }
    }
    const showCue = this.mode === 'shoot' && this.phase !== 'running' && !!cb && !cb.pocketed;
    this.view.updateCue(showCue, cb?.p ?? null, showCue ? cueGeometry(this.shot, P) : null, pull);

    // 物理
    if (this.phase === 'running') {
      this.accumulator += dt * this.settings.simSpeed;
      const h = P.timeStep;
      let n = 0;
      while (this.accumulator >= h && n < 4000) {
        this.world.step(h);
        this.accumulator -= h;
        n++;
      }
      this.updateLive();
      if (!this.world.isMoving()) this.onRest();
    }

    // 予測
    const settle = this.guideMode === 'full' ? 120 : 0;
    if (this.phase === 'aiming' && this.mode === 'shoot' && this.predDirty && now - this.lastPredAt > 40 && now - this.dirtyAt >= settle) {
      this.predDirty = false;
      this.lastPredAt = now;
      const pred = this.guideMode === 'off' || !cb || cb.pocketed ? null : predict(this.world, this.shot, this.guideMode);
      this.view.setGuide(pred, P.ballRadius);
      this.showPrediction(pred);
    }

    this.view.syncBalls(this.world.balls, now);
    this.view.render(now);
    requestAnimationFrame((t) => this.frame(t));
  }

  private showPrediction(pred: Prediction | null): void {
    if (this.phase !== 'aiming') return;
    const el = $('live');
    if (!pred || !pred.firstHit) {
      el.innerHTML = '';
      return;
    }
    const f = pred.firstHit;
    el.innerHTML = `<span class="k">予測</span> ${f.ball}番 カット ${f.cutDeg.toFixed(1)}° / スロー ${Math.abs(f.throwDeg).toFixed(2)}°` +
      (pred.pocketed.length && this.guideMode === 'full'
        ? `<br><span class="k">予測ポケット</span> ${pred.pocketed.map((n) => (n === 0 ? '手球' : n + '番')).join(', ')}`
        : '');
  }

  private updateLive(): void {
    const cb = this.world.cueBall;
    if (!cb) return;
    const side = cb.w.z / (2 * Math.PI);
    $('live').innerHTML =
      `<span class="k">手球</span> ${MOTION_LABEL[cb.motion]} ${cb.v.length().toFixed(2)} m/s / 横回転 ${fmt(side, 1)} rps`;
  }

  private setStatus(s: string): void {
    $('status').textContent = s;
  }

  private updateLabels(): void {
    $('power-val').textContent = `${this.shot.speed.toFixed(2)} m/s（手球 ${strike(this.shot, this.params).v.length().toFixed(2)} m/s）`;
    $('elev-val').textContent = `${this.shot.elevation.toFixed(1)}°`;
    $('spin-label').textContent = `撞点: ${describeTip(this.shot.tipX, this.shot.tipY)}`;
    let a = deg(this.shot.aim) % 360;
    if (a < 0) a += 360;
    $('aim-val').textContent = `${a.toFixed(1)}°`;
    $('report').innerHTML = this.shotSummary;
    ($('undo') as HTMLButtonElement).disabled = this.history.length === 0;
    this.predDirty = true;
  }

  // -------------------------------------------------------------------------
  // UI

  private bindUI(): void {
    const power = $('power') as HTMLInputElement;
    power.addEventListener('input', () => {
      this.shot.speed = parseFloat(power.value);
      this.updateLabels();
    });
    const elev = $('elev') as HTMLInputElement;
    elev.addEventListener('input', () => {
      this.shot.elevation = parseFloat(elev.value);
      this.updateLabels();
    });
    $('shoot').addEventListener('click', () => this.shoot());
    $('undo').addEventListener('click', () => this.undo());
    document.querySelectorAll<HTMLButtonElement>('[data-fine]').forEach((b) =>
      b.addEventListener('click', () => this.fineAim(parseFloat(b.dataset.fine!))),
    );

    document.querySelectorAll<HTMLButtonElement>('#mode-seg button').forEach((b) =>
      b.addEventListener('click', () => this.setMode(b.dataset.mode as Mode)),
    );
    document.querySelectorAll<HTMLButtonElement>('#view-seg button').forEach((b) =>
      b.addEventListener('click', () => this.setView(b.dataset.view as ViewMode)),
    );

    const rack = $('rack') as HTMLSelectElement;
    for (const [k, v] of Object.entries(RACK_LABELS)) rack.add(new Option(v, k, k === this.rack, k === this.rack));
    rack.addEventListener('change', () => this.loadRack(rack.value as RackType));
    const guide = $('guide') as HTMLSelectElement;
    guide.addEventListener('change', () => {
      this.guideMode = guide.value as GuideMode;
      this.predDirty = true;
    });

    $('settings-btn').addEventListener('click', () => $('gui').classList.toggle('hidden'));

    // テーブル上のポインタ操作（俯瞰での狙い・配置）
    const canvas = this.view.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    const up = () => {
      this.dragBall = null;
      this.topAiming = false;
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);

    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.shoot();
      } else if (e.key === 'ArrowLeft') this.fineAim(e.shiftKey ? -1 : -0.1);
      else if (e.key === 'ArrowRight') this.fineAim(e.shiftKey ? 1 : 0.1);
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const d = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 0.5 : 0.1);
        this.shot.speed = Math.max(0.3, Math.min(8, this.shot.speed + d));
        power.value = String(this.shot.speed);
        this.updateLabels();
      } else if (e.key === 'z' || e.key === 'Z') this.undo();
    });
  }

  /** 右回り(時計回り)が + となるよう度数で微調整 */
  private fineAim(degDelta: number): void {
    if (this.phase !== 'aiming') return;
    this.shot.aim -= (degDelta * Math.PI) / 180;
    if (this.view.viewMode === 'aim') this.view.setCameraAim(this.shot.aim);
    this.updateLabels();
  }

  private setMode(m: Mode): void {
    this.mode = m;
    document.querySelectorAll<HTMLButtonElement>('#mode-seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    $('palette').classList.toggle('hidden', m !== 'place');
    $('controls').classList.toggle('hidden', m === 'place');
    this.view.setGuide(null, this.params.ballRadius);
    $('live').innerHTML = '';
    if (m === 'place') this.setView('top');
    this.predDirty = true;
    this.updatePalette();
  }

  private setView(v: ViewMode): void {
    if (v === 'aim' && this.mode === 'place') return;
    document.querySelectorAll<HTMLButtonElement>('#view-seg button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    this.view.setViewMode(v);
    if (v === 'aim') {
      const cb = this.world.cueBall;
      if (cb && !cb.pocketed) {
        this.view.controls.target.set(cb.p.x, cb.p.z, -cb.p.y);
        this.view.camera.position.set(cb.p.x - 1, 0.5, -cb.p.y);
        this.view.focusOn(cb.p, this.shot.aim, false);
      }
    }
  }

  private onPointerDown(e: PointerEvent): void {
    if (this.phase !== 'aiming') return;
    const p = this.view.pick(e.clientX, e.clientY);
    if (!p) return;
    if (this.mode === 'place') {
      const R = this.params.ballRadius;
      let best: Ball | null = null;
      let bd = R * 2.2;
      for (const b of this.world.balls) {
        if (b.pocketed) continue;
        const d = b.p.horizontal().distanceTo(p.horizontal());
        if (d < bd) {
          bd = d;
          best = b;
        }
      }
      this.dragBall = best;
      if (best) this.view.renderer.domElement.setPointerCapture(e.pointerId);
    } else if (this.view.viewMode === 'top') {
      this.topAiming = true;
      this.aimAt(p);
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.dragBall && !this.topAiming) return;
    const p = this.view.pick(e.clientX, e.clientY);
    if (!p) return;
    if (this.topAiming) {
      this.aimAt(p);
      return;
    }
    const b = this.dragBall!;
    const R = this.params.ballRadius;
    const target = this.table.clampToPlayArea(new Vec3(p.x, p.y, R), R);
    const blocked = this.world.balls.some(
      (o) => o !== b && !o.pocketed && o.p.horizontal().distanceTo(target.horizontal()) < 2 * R,
    );
    if (!blocked) {
      b.p = target;
      this.predDirty = true;
    }
  }

  private aimAt(p: Vec3): void {
    const cb = this.world.cueBall;
    if (!cb || cb.pocketed) return;
    this.shot.aim = Math.atan2(p.y - cb.p.y, p.x - cb.p.x);
    this.updateLabels();
  }

  private updatePalette(): void {
    const wrap = $('palette-balls');
    wrap.innerHTML = '';
    for (let n = 0; n <= 15; n++) {
      const b = this.world.ball(n);
      const onTable = !!b && !b.pocketed;
      const btn = document.createElement('button');
      btn.className = `pball ${onTable ? 'on' : 'off'}`;
      const color = n === 0 ? '#f7f4ea' : BALL_COLORS[n > 8 ? n - 8 : n];
      btn.style.background = n > 8 ? `linear-gradient(#f7f4ea 22%, ${color} 22%, ${color} 78%, #f7f4ea 78%)` : color;
      btn.innerHTML = n === 0 ? '' : `<span class="num">${n}</span>`;
      btn.title = n === 0 ? '手球' : `${n}番`;
      btn.addEventListener('click', () => this.toggleBall(n));
      wrap.appendChild(btn);
    }
  }

  private toggleBall(n: number): void {
    const R = this.params.ballRadius;
    const b = this.world.ball(n);
    if (b && !b.pocketed) {
      if (n === 0) return; // 手球は常に台上
      this.world.balls = this.world.balls.filter((x) => x !== b);
    } else {
      const spot = n === 0 ? this.table.headSpot : this.table.footSpot;
      const p = this.freeSpot(new Vec3(spot.x, spot.y, R), n);
      if (b) {
        b.motion = 'stationary';
        b.pocketId = -1;
        b.p = p;
        b.v = Vec3.ZERO;
        b.w = Vec3.ZERO;
      } else {
        this.world.balls.push(new Ball(n, p));
        this.world.balls.sort((a, c) => a.number - c.number);
      }
    }
    this.refreshAfterChange(false);
  }

  // -------------------------------------------------------------------------
  // 設定パネル

  private buildSettings(): void {
    const gui = new GUI({ container: $('gui'), title: '設定' });
    $('gui').classList.add('hidden');
    const P = this.params;
    const onPhys = () => {
      this.predDirty = true;
      this.spinPad.draw();
      this.updateLabels();
    };

    const fc = gui.addFolder('ラシャ');
    fc.add(P, 'muSlide', 0.05, 0.4, 0.005).name('滑り摩擦 μs').onChange(onPhys);
    fc.add(P, 'muRoll', 0.003, 0.03, 0.0005).name('転がり抵抗 μr').onChange(onPhys);
    fc.add(P, 'muSpin', 0.002, 0.05, 0.0005).name('スピン減衰 μsp').onChange(onPhys);

    const fb = gui.addFolder('ボール衝突');
    fb.add(P, 'ballRestitution', 0.8, 1, 0.005).name('反発係数').onChange(onPhys);
    fb.add(P, 'throwEnabled').name('ボール間摩擦（スロー）').onChange(onPhys);
    fb.add(P, 'throwA', 0, 0.05, 0.0005).name('μ(v): a').onChange(onPhys);
    fb.add(P, 'throwB', 0, 0.3, 0.002).name('μ(v): b').onChange(onPhys);
    fb.add(P, 'throwC', 0, 3, 0.01).name('μ(v): c').onChange(onPhys);
    fb.close();

    const fk = gui.addFolder('クッション');
    fk.add(P, 'cushionRestitution', 0.4, 0.95, 0.01).name('反発係数').onChange(onPhys);
    fk.add(P, 'cushionFriction', 0, 0.5, 0.01).name('摩擦係数').onChange(onPhys);
    const nose = { mm: P.cushionNoseHeight * 1000 };
    fk.add(nose, 'mm', 30, 42, 0.1)
      .name('鼻先高さ mm')
      .onChange((v: number) => {
        P.cushionNoseHeight = v / 1000;
        onPhys();
      });
    fk.close();

    const fq = gui.addFolder('キュー');
    fq.add(P, 'squirtEnabled').name('スクワート').onChange(onPhys);
    const em = { g: P.cueEndMass * 1000 };
    fq.add(em, 'g', 3, 20, 0.5)
      .name('先端有効質量 g')
      .onChange((v: number) => {
        P.cueEndMass = v / 1000;
        onPhys();
      });
    const cm = { g: P.cueMass * 1000 };
    fq.add(cm, 'g', 450, 600, 5)
      .name('キュー質量 g')
      .onChange((v: number) => {
        P.cueMass = v / 1000;
        onPhys();
      });
    fq.add(P, 'cueTipRestitution', 0.5, 0.95, 0.01).name('タップ反発').onChange(onPhys);
    fq.add(P, 'miscueLimit', 0.4, 0.7, 0.01).name('ミスキュー限界 (R)').onChange(onPhys);
    fq.close();

    const fv = gui.addFolder('表示・その他');
    fv.add(this.settings, 'tableSize', Object.keys(TABLE_SPECS))
      .name('台サイズ')
      .onChange(() => this.rebuildTable());
    fv.addColor(this.settings, 'clothColor')
      .name('ラシャ色')
      .onFinishChange(() => this.view.buildTable(this.table, this.settings.clothColor));
    fv.add(this.settings, 'simSpeed', 0.05, 2, 0.05).name('再生速度');
    fv.add(this.settings, 'sound')
      .name('効果音')
      .onChange((v: boolean) => (this.sfx.enabled = v));
    gui.add(
      {
        reset: () => {
          Object.assign(P, defaultParams());
          nose.mm = P.cushionNoseHeight * 1000;
          em.g = P.cueEndMass * 1000;
          cm.g = P.cueMass * 1000;
          gui.controllersRecursive().forEach((c) => c.updateDisplay());
          onPhys();
        },
      },
      'reset',
    ).name('物理パラメータを既定値に戻す');
  }

  private rebuildTable(): void {
    this.table = new Table(TABLE_SPECS[this.settings.tableSize]);
    this.world.table = this.table;
    this.view.buildTable(this.table, this.settings.clothColor);
    this.loadRack(this.rack);
    if (this.view.viewMode === 'top') this.view.setViewMode('top');
  }
}
