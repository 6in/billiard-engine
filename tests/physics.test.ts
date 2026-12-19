import { describe, expect, it } from 'vitest';
import { Ball } from '../src/physics/ball';
import { defaultParams } from '../src/physics/params';
import { Table, TABLE_SPECS } from '../src/physics/table';
import { Vec3 } from '../src/physics/vec3';
import { World } from '../src/physics/world';
import { strike } from '../src/physics/cue';
import { evolveOnCloth } from '../src/physics/cloth';
import { resolveBallBall } from '../src/physics/collisions';
import { createRack } from '../src/physics/racks';

const P = defaultParams();
const R = P.ballRadius;
const table = new Table(TABLE_SPECS['9ft']);
const deg = (r: number) => (r * 180) / Math.PI;

function world(balls: [number, number, number][]): World {
  const w = new World(table, P);
  w.balls = balls.map(([n, x, y]) => new Ball(n, new Vec3(x, y, R)));
  return w;
}

describe('cloth friction', () => {
  it('中心撞きの滑り球は 5/7 の速度で転がりへ移行', () => {
    const b = new Ball(0, new Vec3(0, 0, R));
    b.v = new Vec3(2, 0, 0);
    b.motion = 'sliding';
    for (let i = 0; i < 1000 && (b.motion as string) === 'sliding'; i++) evolveOnCloth(b, 0.001, P);
    expect(b.motion).toBe('rolling');
    expect(b.v.x).toBeCloseTo((2 * 5) / 7, 2);
    expect(b.w.y).toBeCloseTo(b.v.x / R, 6);
  });

  it('転がり球は μr g で減速して停止', () => {
    const b = new Ball(0, new Vec3(0, 0, R));
    b.v = new Vec3(1, 0, 0);
    b.w = new Vec3(0, 1 / R, 0);
    b.motion = 'rolling';
    let t = 0;
    while (b.motion as string !== 'stationary' && t < 30) {
      evolveOnCloth(b, 0.001, P);
      t += 0.001;
    }
    expect(t).toBeCloseTo(1 / (P.muRoll * P.g), 1);
  });
});

describe('cue strike', () => {
  it('上撞きは順回転、下撞きは逆回転', () => {
    const top = strike({ aim: 0, speed: 2, tipX: 0, tipY: 0.4, elevation: 0 }, P);
    const bot = strike({ aim: 0, speed: 2, tipX: 0, tipY: -0.4, elevation: 0 }, P);
    expect(top.w.y).toBeGreaterThan(0);
    expect(bot.w.y).toBeLessThan(0);
    // 撞点 2/5 R 上は即座に自然転がり
    expect(top.w.y * R).toBeCloseTo(top.v.x, 6);
  });

  it('右ひねりは反時計回り(上から)の縦軸回転で、左へスクワート', () => {
    const r = strike({ aim: 0, speed: 2, tipX: 0.5, tipY: 0, elevation: 0 }, P);
    expect(r.w.z).toBeGreaterThan(0);
    expect(r.v.y).toBeGreaterThan(0);
    expect(deg(r.squirt)).toBeGreaterThan(0.5);
    expect(deg(r.squirt)).toBeLessThan(5);
  });

  it('仰角＋右ひねりは右へカーブ（スワーブ）', () => {
    const w = world([[0, -0.8, 0]]);
    w.shoot({ aim: 0, speed: 2, tipX: 0.5, tipY: 0, elevation: 20 });
    const vy0 = w.cueBall!.v.y;
    w.runUntilRest(1.0);
    expect(w.cueBall!.v.y).toBeLessThan(vy0);
  });
});

describe('ball-ball collision', () => {
  it('ストップショット: 真正面・滑り球は手球が止まり的球へ移る', () => {
    const w = world([
      [0, -0.3, 0],
      [1, 0, 0],
    ]);
    // 撞点を少し下げて、到達時にちょうど無回転になるようにする代わりに直接速度を与える
    w.cueBall!.v = new Vec3(2, 0, 0);
    w.cueBall!.motion = 'sliding';
    w.cueBall!.p = new Vec3(-2 * R - 0.0005, 0, R);
    w.step();
    expect(Math.abs(w.cueBall!.v.x)).toBeLessThan(0.1);
    expect(w.ball(1)!.v.x).toBeGreaterThan(1.8);
  });

  it('転がり球の真正面衝突は手球が前に出る（フォロー）', () => {
    const w = world([
      [0, -2 * R - 0.0005, 0],
      [1, 0, 0],
    ]);
    const cb = w.cueBall!;
    cb.v = new Vec3(1, 0, 0);
    cb.w = new Vec3(0, 1 / R, 0);
    cb.motion = 'rolling';
    w.runUntilRest(10);
    expect(cb.p.x).toBeGreaterThan(0.1);
  });

  it('90°ルール: 滑り球のハーフボールでは手球と的球はほぼ直角に分かれる', () => {
    const P2 = { ...P, throwEnabled: false };
    const a = new Ball(0, new Vec3(0, 0, R));
    const b = new Ball(1, new Vec3(2 * R * Math.cos(Math.PI / 6), 2 * R * Math.sin(Math.PI / 6), R));
    a.v = new Vec3(1, 0, 0);
    resolveBallBall(a, b, P2);
    const ang = deg(Math.acos(a.v.normalize().dot(b.v.normalize())));
    expect(ang).toBeGreaterThan(85);
    expect(ang).toBeLessThan(95);
  });

  it('カットによるスロー（CIT）: 低速ハーフボールで数度、的球は手球進行側へずれる', () => {
    const cut = Math.PI / 6;
    const mk = (throwOn: boolean, speed: number) => {
      const a = new Ball(0, new Vec3(0, 0, R));
      const b = new Ball(1, new Vec3(2 * R * Math.cos(cut), 2 * R * Math.sin(cut), R));
      a.v = new Vec3(speed, 0, 0); // 無回転（ストップ状態）
      resolveBallBall(a, b, { ...P, throwEnabled: throwOn });
      return Math.atan2(b.v.y, b.v.x);
    };
    const slowThrow = deg(mk(false, 0.5) - mk(true, 0.5));
    const fastThrow = deg(mk(false, 3) - mk(true, 3));
    // 的球の方向角が小さく（手球の進行方向側へ）なる
    expect(slowThrow).toBeGreaterThan(2);
    expect(slowThrow).toBeLessThan(6);
    // 速い方がスローは小さい
    expect(fastThrow).toBeLessThan(slowThrow);
  });

  it('ひねりによるスロー（SIT）: 正面衝突で右ひねりは的球を左へ投げる', () => {
    const a = new Ball(0, new Vec3(0, 0, R));
    const b = new Ball(1, new Vec3(2 * R, 0, R));
    a.v = new Vec3(1, 0, 0);
    a.w = new Vec3(0, 0, 20); // 右ひねり
    resolveBallBall(a, b, P);
    expect(b.v.y).toBeGreaterThan(0);
    expect(b.w.z).toBeLessThan(0); // 的球には逆回転が伝わる
  });

  it('ボール衝突でエネルギーは増えない', () => {
    const a = new Ball(0, new Vec3(0, 0, R));
    const b = new Ball(1, new Vec3(2 * R * 0.8, 2 * R * 0.6, R));
    a.v = new Vec3(2, 0.3, 0);
    a.w = new Vec3(10, -30, 25);
    const I = 0.4 * P.ballMass * R * R;
    const E = (x: Ball) => 0.5 * P.ballMass * x.v.lengthSq() + 0.5 * I * x.w.lengthSq();
    const e0 = E(a) + E(b);
    resolveBallBall(a, b, P);
    expect(E(a) + E(b)).toBeLessThanOrEqual(e0 + 1e-9);
  });
});

describe('cushion', () => {
  it('垂直入射で反射し、速度比はほぼ反発係数', () => {
    const w = world([[0, 0, 0]]);
    const cb = w.cueBall!;
    cb.p = new Vec3(0.5, table.halfW - R - 0.01, R);
    cb.v = new Vec3(0, 1, 0);
    cb.w = new Vec3(-1 / R, 0, 0);
    cb.motion = 'rolling';
    let vy = 0;
    for (let i = 0; i < 100; i++) {
      w.step();
      if (cb.v.y < 0) {
        vy = cb.v.y;
        break;
      }
    }
    expect(vy).toBeLessThan(0);
    expect(-vy).toBeGreaterThan(0.6);
    expect(-vy).toBeLessThan(0.92);
  });

  it('ランニングひねりは反射角を広げる', () => {
    const run = (wz: number) => {
      const w = world([[0, 0, 0]]);
      const cb = w.cueBall!;
      cb.p = new Vec3(-0.6, table.halfW - R - 0.005, R);
      cb.v = new Vec3(0.7, 0.7, 0);
      cb.w = new Vec3(-0.7 / R, 0.7 / R, wz);
      cb.motion = 'rolling';
      for (let i = 0; i < 100 && cb.v.y > 0; i++) w.step();
      return Math.atan2(-cb.v.y, cb.v.x);
    };
    // +x 方向に進みつつ上クッションへ。右ひねり(上から見て反時計回り, wz>0)がランニング
    // 反射角（レールからの角度）はランニングで小さく、逆ひねりで大きくなる
    expect(run(30)).toBeLessThan(run(0));
    expect(run(-30)).toBeGreaterThan(run(0));
  });
});

describe('pockets', () => {
  it('コーナーへ真っ直ぐ向かう球は落ちる', () => {
    const w = world([[0, 0, 0]]);
    const cb = w.cueBall!;
    cb.p = new Vec3(table.halfL - 0.3, table.halfW - 0.3, R);
    cb.v = new Vec3(1, 1, 0).normalize().scale(1);
    cb.motion = 'sliding';
    w.runUntilRest(5);
    expect(cb.pocketed).toBe(true);
    expect(table.pockets[cb.pocketId].corner).toBe(true);
  });

  it('サイドへ真っ直ぐ向かう球は落ちる', () => {
    const w = world([[0, 0, 0]]);
    const cb = w.cueBall!;
    cb.v = new Vec3(0, 1, 0);
    cb.motion = 'sliding';
    w.runUntilRest(5);
    expect(cb.pocketed).toBe(true);
  });

  it('ブレイクで全球が台内に留まるかポケットされ、最終的に停止する', () => {
    const w = new World(table, P);
    w.balls = createRack('nine', table, R);
    w.shoot({ aim: 0, speed: 7, tipX: 0, tipY: -0.1, elevation: 0 });
    w.runUntilRest(60);
    expect(w.isMoving()).toBe(false);
    for (const b of w.balls) {
      if (!b.pocketed) expect(table.isInsidePlayArea(b.p, R - 2e-3)).toBe(true);
    }
  });
});
