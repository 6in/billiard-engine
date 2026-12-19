import { Ball } from './ball';
import { classify, evolveOnCloth } from './cloth';
import {
  ballBallTOI,
  ballSegmentTOI,
  closestPointOnSegment,
  resolveBallBall,
  resolveBallCushion,
} from './collisions';
import { applyStrike, Shot, strike, StrikeResult } from './cue';
import { PhysicsParams } from './params';
import { Table } from './table';
import { integrateQuat, Vec3 } from './vec3';

export type SimEvent =
  | {
      type: 'ball';
      t: number;
      a: number;
      b: number;
      speed: number;
      pos: Vec3;
      throwDeg: number;
      cutDeg: number;
    }
  | { type: 'cushion'; t: number; a: number; speed: number; pos: Vec3 }
  | { type: 'pocket'; t: number; a: number; pocket: number; pos: Vec3 };

const CONTACT_TOL = 1e-7;
const MAX_ITER_PER_STEP = 200;

/**
 * シミュレーション本体。固定刻み h ごとに
 *   1. 刻み内の最早衝突時刻まで等速で進め、衝突を撃力で解決（連続衝突判定）
 *   2. ラシャ摩擦による速度・角速度の変化を解析的に適用
 * を行う。決定的なので予測線にも同じコードを使う。
 */
export class World {
  balls: Ball[] = [];
  time = 0;
  events: SimEvent[] = [];
  /** 衝突音などのためのフック */
  onEvent?: (e: SimEvent) => void;

  constructor(
    public table: Table,
    public params: PhysicsParams,
  ) {}

  clone(): World {
    const w = new World(this.table, this.params);
    w.balls = this.balls.map((b) => b.clone());
    w.time = this.time;
    return w;
  }

  ball(n: number): Ball | undefined {
    return this.balls.find((b) => b.number === n);
  }

  get cueBall(): Ball | undefined {
    return this.ball(0);
  }

  isMoving(): boolean {
    return this.balls.some((b) => b.moving);
  }

  shoot(shot: Shot): StrikeResult | null {
    const cb = this.cueBall;
    if (!cb || cb.pocketed) return null;
    const res = strike(shot, this.params);
    applyStrike(cb, res);
    this.events = [];
    return res;
  }

  private emit(e: SimEvent): void {
    this.events.push(e);
    this.onEvent?.(e);
  }

  /** h 秒進める */
  step(h = this.params.timeStep): void {
    const P = this.params;
    const R = P.ballRadius;
    const active = this.balls.filter((b) => !b.pocketed);
    let remaining = h;

    for (let iter = 0; iter < MAX_ITER_PER_STEP && remaining > 0; iter++) {
      // 最早衝突を探索
      let tMin = remaining;
      for (let i = 0; i < active.length; i++) {
        const bi = active[i];
        const iMoving = bi.v.lengthSq() > 0;
        if (iMoving) {
          for (const s of this.table.segments) {
            const t = ballSegmentTOI(bi, s, R);
            if (t < tMin) tMin = t;
          }
        }
        for (let j = i + 1; j < active.length; j++) {
          const bj = active[j];
          if (!iMoving && bj.v.lengthSq() === 0) continue;
          const t = ballBallTOI(bi, bj, 2 * R);
          if (t < tMin) tMin = t;
        }
      }

      const collided = tMin < remaining;
      // 位置と姿勢を進める
      if (tMin > 0) {
        for (const b of active) {
          if (b.v.lengthSq() > 0) b.p = b.p.addScaled(b.v, tMin);
          if (b.w.lengthSq() > 0) b.q = integrateQuat(b.q, b.w, tMin);
        }
      }
      remaining -= tMin;
      this.time += tMin;

      if (!collided) break;
      this.resolveContacts(active);
    }

    for (const b of active) {
      if (b.moving || b.w.lengthSq() > 0) evolveOnCloth(b, h, P);
    }
    this.checkPockets(active);
  }

  private resolveContacts(active: Ball[]): void {
    const P = this.params;
    const R = P.ballRadius;
    for (let i = 0; i < active.length; i++) {
      const bi = active[i];
      for (let j = i + 1; j < active.length; j++) {
        const bj = active[j];
        const d = bj.p.sub(bi.p).horizontal();
        const dist = d.length();
        if (dist > 2 * R + CONTACT_TOL) continue;
        const info = resolveBallBall(bi, bj, P);
        if (info) {
          bi.motion = classify(bi, R);
          bj.motion = classify(bj, R);
          this.emit({
            type: 'ball',
            t: this.time,
            a: bi.number,
            b: bj.number,
            speed: info.approachSpeed,
            pos: bi.p.add(d.scale(0.5)),
            throwDeg: info.throwDeg ?? 0,
            cutDeg: info.cutDeg ?? 0,
          });
        }
        // めり込み補正
        if (dist < 2 * R && dist > 0) {
          const push = d.scale((2 * R - dist) / dist / 2);
          bi.p = bi.p.sub(push);
          bj.p = bj.p.add(push);
        }
      }
      for (const s of this.table.segments) {
        const cp = closestPointOnSegment(bi.p.horizontal(), s.a, s.b);
        const d = bi.p.horizontal().sub(cp);
        const dist = d.length();
        if (dist > R + CONTACT_TOL) continue;
        const info = resolveBallCushion(bi, cp, P);
        if (info) {
          bi.motion = classify(bi, R);
          this.emit({ type: 'cushion', t: this.time, a: bi.number, speed: info.approachSpeed, pos: cp });
        }
        if (dist < R && dist > 0) bi.p = bi.p.add(d.scale((R - dist) / dist));
      }
    }
  }

  private checkPockets(active: Ball[]): void {
    const t = this.table;
    for (const b of active) {
      if (b.pocketed) continue;
      for (const pk of t.pockets) {
        if (b.p.horizontal().distanceTo(pk.center) < pk.radius) {
          this.pocket(b, pk.id);
          break;
        }
      }
      // 安全策: 台外へ出たら最寄りポケットへ
      if (!b.pocketed && (Math.abs(b.p.x) > t.halfL + 0.1 || Math.abs(b.p.y) > t.halfW + 0.1)) {
        let best = t.pockets[0];
        for (const pk of t.pockets)
          if (pk.center.distanceTo(b.p.horizontal()) < best.center.distanceTo(b.p.horizontal())) best = pk;
        this.pocket(b, best.id);
      }
    }
  }

  private pocket(b: Ball, id: number): void {
    b.motion = 'pocketed';
    b.pocketId = id;
    const pos = b.p;
    b.v = Vec3.ZERO;
    b.w = Vec3.ZERO;
    this.emit({ type: 'pocket', t: this.time, a: b.number, pocket: id, pos });
  }

  /** 全球停止まで（または maxTime まで）進める */
  runUntilRest(maxTime = 60): void {
    const end = this.time + maxTime;
    while (this.isMoving() && this.time < end) this.step();
  }
}
