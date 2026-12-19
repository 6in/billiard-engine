import { Ball } from './ball';
import { ballBallFriction, ballInertia, PhysicsParams } from './params';
import { CushionSegment } from './table';
import { Vec3 } from './vec3';

export interface ImpactInfo {
  /** 法線方向撃力 [N·s] */
  normalImpulse: number;
  /** 法線方向の接近速度 [m/s] */
  approachSpeed: number;
  /** ボール衝突のみ: 的球（b2）が受けた撃力方向と中心線のずれ（スロー角）[deg]、符号は n×z 基準 */
  throwDeg?: number;
  /** ボール衝突のみ: カット角 [deg]（b1 の衝突前速度と中心線の角度） */
  cutDeg?: number;
}

/**
 * ボール同士の衝突（撃力モデル）。
 * 法線: 反発係数 e。接線: 接点の相対滑り速度に対しクーロン摩擦（μ は滑り速度依存）。
 * 摩擦撃力は「接点の滑りを止める撃力（= m|u_t|/7）」で頭打ち（ギアリング）。
 * これによりカット角によるスロー（CIT）、サイドスピンによるスロー（SIT）、
 * 押し・引きによるスロー減少、的球への回転伝達が再現される。
 */
export function resolveBallBall(b1: Ball, b2: Ball, P: PhysicsParams): ImpactInfo | null {
  const R = P.ballRadius;
  const m = P.ballMass;
  const I = ballInertia(P);
  const n = b2.p.sub(b1.p).horizontal().normalize();
  const vrel = b1.v.sub(b2.v);
  const vn = vrel.dot(n);
  if (vn <= 0) return null; // 離れつつある

  const cutDeg = (Math.acos(Math.min(1, vn / Math.max(1e-12, vrel.horizontal().length()))) * 180) / Math.PI;
  const Jn = ((1 + P.ballRestitution) * m * vn) / 2;
  let J1 = n.scale(-Jn); // ボール1 に加わる撃力
  let dw1 = Vec3.ZERO;
  let dw2 = Vec3.ZERO;

  if (P.throwEnabled) {
    const r1 = n.scale(R);
    const r2 = n.scale(-R);
    const u = b1.v.add(b1.w.cross(r1)).sub(b2.v.add(b2.w.cross(r2)));
    const ut = u.sub(n.scale(u.dot(n)));
    const slip = ut.length();
    if (slip > 1e-9) {
      const mu = ballBallFriction(P, slip);
      const Jt = Math.min(mu * Jn, (m * slip) / 7);
      const t = ut.scale(1 / slip);
      const F1 = t.scale(-Jt); // ボール1 への摩擦撃力
      J1 = J1.add(F1);
      dw1 = r1.cross(F1).scale(1 / I);
      dw2 = r2.cross(F1.scale(-1)).scale(1 / I);
    }
  }

  b1.v = b1.v.addScaled(J1, 1 / m).horizontal();
  b2.v = b2.v.addScaled(J1, -1 / m).horizontal();
  b1.w = b1.w.add(dw1);
  b2.w = b2.w.add(dw2);
  const side = new Vec3(-n.y, n.x, 0);
  const throwDeg = (Math.atan2(-J1.dot(side), -J1.dot(n)) * 180) / Math.PI;
  return { normalImpulse: Jn, approachSpeed: vn, throwDeg, cutDeg };
}

/** 線分上でボール中心に最も近い点 */
export function closestPointOnSegment(p: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ab = b.sub(a);
  const t = Math.max(0, Math.min(1, p.sub(a).dot(ab) / ab.lengthSq()));
  return a.addScaled(ab, t);
}

/**
 * ボールとクッションの衝突。
 * クッション鼻先はボール中心より高い位置（h > R）にあるため、接触法線は水平から θ 傾き
 * ボールを下方へ押し付ける。接点で反発（水平法線速度比 = e）とクーロン摩擦を撃力で解く。
 * 鉛直方向の撃力はスレートが受け止めるとして vz は 0 にする。
 * これによりクッションでの回転の変化（ランニング/逆ひねりでの反射角変化、押し・引きの影響）が出る。
 */
export function resolveBallCushion(b: Ball, contact: Vec3, P: PhysicsParams): ImpactInfo | null {
  const R = P.ballRadius;
  const m = P.ballMass;
  const I = ballInertia(P);
  const nh = b.p.sub(contact).horizontal().normalize(); // クッション→ボール
  const vn = b.v.dot(nh);
  if (vn >= 0) return null;

  const sinT = Math.max(-0.9, Math.min(0.9, (P.cushionNoseHeight - R) / R));
  const cosT = Math.sqrt(1 - sinT * sinT);
  const N = nh.scale(cosT).add(Vec3.UP.scale(-sinT)); // ボールに作用する法線方向
  const r = N.scale(-R); // 中心→接点

  const Jn = ((1 + P.cushionRestitution) * m * -vn) / cosT;
  let J = N.scale(Jn);

  const u = b.v.add(b.w.cross(r));
  const ut = u.sub(N.scale(u.dot(N)));
  const slip = ut.length();
  if (slip > 1e-9) {
    const Jt = Math.min(P.cushionFriction * Jn, (m * slip) / 3.5);
    J = J.add(ut.scale(-Jt / slip));
  }

  b.v = b.v.addScaled(J, 1 / m).horizontal();
  b.w = b.w.add(r.cross(J).scale(1 / I));
  return { normalImpulse: Jn, approachSpeed: -vn };
}

// ---------------------------------------------------------------------------
// 衝突時刻（TOI）計算。刻み内は等速直線運動とみなす。

/** 2 球が距離 dist になる最初の時刻（接近時のみ）。無ければ Infinity。 */
export function ballBallTOI(b1: Ball, b2: Ball, dist: number): number {
  const d = b2.p.sub(b1.p).horizontal();
  const w = b2.v.sub(b1.v).horizontal();
  const dw = d.dot(w);
  if (dw >= 0) return Infinity;
  const c = d.lengthSq() - dist * dist;
  if (c <= 0) return 0;
  const a = w.lengthSq();
  const disc = dw * dw - a * c;
  if (disc < 0) return Infinity;
  return (-dw - Math.sqrt(disc)) / a;
}

function pointTOI(p: Vec3, v: Vec3, q: Vec3, r: number): number {
  const d = p.sub(q);
  const dv = d.dot(v);
  if (dv >= 0) return Infinity;
  const c = d.lengthSq() - r * r;
  if (c <= 0) return 0;
  const a = v.lengthSq();
  const disc = dv * dv - a * c;
  if (disc < 0) return Infinity;
  return (-dv - Math.sqrt(disc)) / a;
}

/** ボールとクッション線分の衝突時刻 */
export function ballSegmentTOI(b: Ball, s: CushionSegment, R: number): number {
  const p = b.p.horizontal();
  const v = b.v.horizontal();
  const ab = s.b.sub(s.a);
  const len = ab.length();
  const t = ab.scale(1 / len);
  let n = new Vec3(-t.y, t.x, 0);
  let s0 = p.sub(s.a).dot(n);
  if (s0 < 0) {
    n = n.scale(-1);
    s0 = -s0;
  }
  let best = Infinity;
  const vn = v.dot(n);
  if (vn < 0) {
    const toi = s0 <= R ? 0 : (s0 - R) / -vn;
    const hit = p.addScaled(v, toi);
    const proj = hit.sub(s.a).dot(t);
    if (proj >= 0 && proj <= len) best = toi;
  }
  best = Math.min(best, pointTOI(p, v, s.a, R), pointTOI(p, v, s.b, R));
  return best;
}
