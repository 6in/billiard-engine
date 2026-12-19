import { Ball } from './ball';
import { ballInertia, PhysicsParams } from './params';
import { Vec3 } from './vec3';

/** ショット入力 */
export interface Shot {
  /** 狙い方向（水平、x 軸からの角度）[rad] */
  aim: number;
  /** キューのストローク速度 [m/s] */
  speed: number;
  /** 撞点 横（右 +）R 単位, -1..1 */
  tipX: number;
  /** 撞点 縦（上 +）R 単位, -1..1 */
  tipY: number;
  /** キューの仰角 [deg] */
  elevation: number;
}

export interface StrikeResult {
  v: Vec3;
  w: Vec3;
  /** スクワート角 [rad]（正: 左へ） */
  squirt: number;
  miscue: boolean;
}

/**
 * キュー撞球モデル。
 * 撞点 r（ボール表面）にキュー軸方向の撃力 F を与える（タップの接線摩擦は無視、ミスキュー限界内）。
 * F はキュー(質量 M, 速度 V0)と、撞点で評価したボールの有効質量との 1 次元衝突から求める:
 *   F = (1+e) V0 / (1/M + 1/m + |r×d|^2 / I)
 * 中心以外を撞くと有効質量が下がり、同じストロークでも球速は落ちる。
 * 仰角を付けると水平軸と縦軸が混ざった回転となり、ラシャ摩擦によりカーブ（スワーブ/マッセ）する。
 * スクワート: Alciatore TP A-31 の先端有効質量モデルで撃力方向を水平に回転。
 */
export function strike(shot: Shot, P: PhysicsParams): StrikeResult {
  const m = P.ballMass;
  const I = ballInertia(P);

  const { a, r, d, miscue } = cueGeometry(shot, P);
  const rxd = r.cross(d);
  const invMeff = 1 / m + rxd.lengthSq() / I;
  const F = ((1 + P.cueTipRestitution) * shot.speed) / (1 / P.cueMass + invMeff);

  // スクワート
  let squirt = 0;
  if (P.squirtEnabled && Math.abs(a) > 1e-6) {
    const x = Math.min(Math.abs(a), 0.95);
    const k = Math.sqrt(1 - x * x);
    squirt = Math.atan((2.5 * x * k) / (1 + m / P.cueEndMass + 2.5 * (1 - x * x)));
    squirt *= Math.sign(a); // 右ひねり → 左へ
  }
  const dir = d.rotateZ(squirt);
  const J = dir.scale(F);

  let v = J.scale(1 / m);
  const w = r.cross(J).scale(1 / I);
  // 下向き成分はスレートが受ける（ジャンプは扱わない）
  v = v.horizontal();
  return { v, w, squirt, miscue };
}

export interface CueGeometry {
  /** 撞点の横オフセット（クランプ後, R 単位） */
  a: number;
  b: number;
  /** ボール中心→撞点 */
  r: Vec3;
  /** キュー軸方向（前方へ向かう単位ベクトル） */
  d: Vec3;
  miscue: boolean;
}

/** 撞点とキュー軸の幾何（描画と撞球計算で共用） */
export function cueGeometry(shot: Shot, P: PhysicsParams): CueGeometry {
  const R = P.ballRadius;
  let a = shot.tipX;
  let b = shot.tipY;
  const off = Math.hypot(a, b);
  const miscue = off > P.miscueLimit;
  if (off > 0.95) {
    a *= 0.95 / off;
    b *= 0.95 / off;
  }
  const theta = (Math.max(0, Math.min(89, shot.elevation)) * Math.PI) / 180;
  const f = new Vec3(Math.cos(shot.aim), Math.sin(shot.aim), 0); // 前方（水平）
  const s = new Vec3(Math.sin(shot.aim), -Math.cos(shot.aim), 0); // 右方向
  // キュー軸方向（前方・下向き）
  const d = f.scale(Math.cos(theta)).add(Vec3.UP.scale(-Math.sin(theta)));
  // キューに垂直な面で撞点を定義: 横 a は s, 縦 b は d と s に直交する上向き方向
  const upPerp = s.cross(d);
  const aR = a * R;
  const bR = b * R;
  const c = Math.sqrt(Math.max(0, R * R - aR * aR - bR * bR));
  const r = s.scale(aR).add(upPerp.scale(bR)).add(d.scale(-c));
  return { a, b, r, d, miscue };
}

export function applyStrike(ball: Ball, res: StrikeResult): void {
  ball.v = res.v;
  ball.w = res.w;
  ball.motion = 'sliding';
}
