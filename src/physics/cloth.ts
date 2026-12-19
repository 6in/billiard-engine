import { Ball } from './ball';
import { PhysicsParams } from './params';
import { Vec3 } from './vec3';

const SLIP_EPS = 1e-5;
const SPEED_EPS = 1e-5;
const SPIN_EPS = 1e-3;

/** ラシャとの接点速度（水平成分）u = v + w × (-R z) */
export function contactVelocity(b: Ball, R: number): Vec3 {
  return new Vec3(b.v.x - R * b.w.y, b.v.y + R * b.w.x, 0);
}

function decaySpin(wz: number, decel: number, dt: number): number {
  const m = Math.abs(wz) - decel * dt;
  return m > 0 ? Math.sign(wz) * m : 0;
}

/**
 * ラシャ上の運動を h 秒進める（速度・角速度のみ。位置は World 側で積分）。
 *  - 滑り: 接点滑り方向と逆向きに μs m g の摩擦。接点速度は (7/2) μs g で減少し、方向は一定。
 *  - 転がり: 転がり抵抗 μr g で減速、v = R w を維持。
 *  - 縦軸スピン: 5 μsp g / 2R で減衰。
 * 状態遷移の時刻を解析的に求めて区間を分割するので、刻み幅に依存しない。
 */
export function evolveOnCloth(b: Ball, h: number, P: PhysicsParams): void {
  if (b.pocketed) return;
  const R = P.ballRadius;
  const g = P.g;
  const spinDecel = (5 * P.muSpin * g) / (2 * R);
  let v = b.v.horizontal();
  let wx = b.w.x;
  let wy = b.w.y;
  let wz = b.w.z;
  let remaining = h;

  for (let iter = 0; iter < 4 && remaining > 0; iter++) {
    const ux = v.x - R * wy;
    const uy = v.y + R * wx;
    const uLen = Math.hypot(ux, uy);
    if (uLen > SLIP_EPS) {
      const uhx = ux / uLen;
      const uhy = uy / uLen;
      const tStop = uLen / (3.5 * P.muSlide * g);
      const dt = Math.min(remaining, tStop);
      const dv = P.muSlide * g * dt;
      v = new Vec3(v.x - uhx * dv, v.y - uhy * dv, 0);
      const dw = ((5 * P.muSlide * g) / (2 * R)) * dt;
      wx += -uhy * dw;
      wy += uhx * dw;
      wz = decaySpin(wz, spinDecel, dt);
      remaining -= dt;
      if (dt >= tStop) {
        // 転がりへ遷移（数値誤差を除去）
        wx = -v.y / R;
        wy = v.x / R;
      }
      continue;
    }
    const speed = v.length();
    if (speed > SPEED_EPS) {
      const decel = P.muRoll * g;
      const tStop = speed / decel;
      const dt = Math.min(remaining, tStop);
      v = dt >= tStop ? Vec3.ZERO : v.scale((speed - decel * dt) / speed);
      wx = -v.y / R;
      wy = v.x / R;
      wz = decaySpin(wz, spinDecel, dt);
      remaining -= dt;
      continue;
    }
    v = Vec3.ZERO;
    wx = 0;
    wy = 0;
    wz = decaySpin(wz, spinDecel, remaining);
    remaining = 0;
  }

  b.v = v;
  b.w = new Vec3(wx, wy, wz);
  b.motion = classify(b, R);
}

export function classify(b: Ball, R: number): Ball['motion'] {
  if (b.pocketed) return 'pocketed';
  const u = contactVelocity(b, R);
  if (u.length() > SLIP_EPS) return 'sliding';
  if (b.v.length() > SPEED_EPS) return 'rolling';
  if (Math.abs(b.w.z) > SPIN_EPS) return 'spinning';
  return 'stationary';
}
