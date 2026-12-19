import { Quat, Vec3 } from './vec3';

export type BallMotion = 'stationary' | 'sliding' | 'rolling' | 'spinning' | 'pocketed';

/** ボール状態。p: 中心位置, v: 並進速度, w: 角速度（いずれも物理座標、z 上向き）。 */
export class Ball {
  p: Vec3;
  v = Vec3.ZERO;
  w = Vec3.ZERO;
  /** 表示用姿勢 */
  q: Quat = [0, 0, 0, 1];
  motion: BallMotion = 'stationary';
  pocketId = -1;

  constructor(
    /** 0 = 手球 */
    public readonly number: number,
    p: Vec3,
  ) {
    this.p = p;
  }

  get pocketed(): boolean {
    return this.motion === 'pocketed';
  }
  get moving(): boolean {
    return this.motion !== 'stationary' && this.motion !== 'pocketed';
  }

  clone(): Ball {
    const b = new Ball(this.number, this.p);
    b.v = this.v;
    b.w = this.w;
    b.q = [...this.q] as Quat;
    b.motion = this.motion;
    b.pocketId = this.pocketId;
    return b;
  }
}

export interface BallSnapshot {
  number: number;
  p: [number, number, number];
  q: Quat;
  pocketed: boolean;
  pocketId: number;
}

export function snapshotBall(b: Ball): BallSnapshot {
  return {
    number: b.number,
    p: b.p.toArray(),
    q: [...b.q] as Quat,
    pocketed: b.pocketed,
    pocketId: b.pocketId,
  };
}

export function restoreBall(s: BallSnapshot): Ball {
  const b = new Ball(s.number, Vec3.from(s.p));
  b.q = [...s.q] as Quat;
  if (s.pocketed) {
    b.motion = 'pocketed';
    b.pocketId = s.pocketId;
  }
  return b;
}
