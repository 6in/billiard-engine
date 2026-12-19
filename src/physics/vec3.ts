/** 物理計算用の軽量 3D ベクトル（不変）。座標系は z 上向き、テーブル面 z=0。単位は SI。 */
export class Vec3 {
  constructor(
    public readonly x = 0,
    public readonly y = 0,
    public readonly z = 0,
  ) {}

  static readonly ZERO = new Vec3(0, 0, 0);
  static readonly UP = new Vec3(0, 0, 1);

  add(o: Vec3): Vec3 {
    return new Vec3(this.x + o.x, this.y + o.y, this.z + o.z);
  }
  sub(o: Vec3): Vec3 {
    return new Vec3(this.x - o.x, this.y - o.y, this.z - o.z);
  }
  scale(s: number): Vec3 {
    return new Vec3(this.x * s, this.y * s, this.z * s);
  }
  /** this + o * s */
  addScaled(o: Vec3, s: number): Vec3 {
    return new Vec3(this.x + o.x * s, this.y + o.y * s, this.z + o.z * s);
  }
  dot(o: Vec3): number {
    return this.x * o.x + this.y * o.y + this.z * o.z;
  }
  cross(o: Vec3): Vec3 {
    return new Vec3(
      this.y * o.z - this.z * o.y,
      this.z * o.x - this.x * o.z,
      this.x * o.y - this.y * o.x,
    );
  }
  length(): number {
    return Math.hypot(this.x, this.y, this.z);
  }
  lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }
  normalize(): Vec3 {
    const l = this.length();
    return l > 0 ? this.scale(1 / l) : Vec3.ZERO;
  }
  /** z 成分を 0 にしたもの */
  horizontal(): Vec3 {
    return new Vec3(this.x, this.y, 0);
  }
  withZ(z: number): Vec3 {
    return new Vec3(this.x, this.y, z);
  }
  /** z 軸周りに回転 */
  rotateZ(a: number): Vec3 {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return new Vec3(this.x * c - this.y * s, this.x * s + this.y * c, this.z);
  }
  distanceTo(o: Vec3): number {
    return Math.hypot(this.x - o.x, this.y - o.y, this.z - o.z);
  }
  toArray(): [number, number, number] {
    return [this.x, this.y, this.z];
  }
  static from(a: readonly number[]): Vec3 {
    return new Vec3(a[0], a[1], a[2]);
  }
}

/** 姿勢表示用クォータニオン [x, y, z, w] */
export type Quat = [number, number, number, number];

/** 角速度 w で dt 積分した姿勢を返す（q' = q + 0.5 * (w,0) * q * dt） */
export function integrateQuat(q: Quat, w: Vec3, dt: number): Quat {
  const [qx, qy, qz, qw] = q;
  const hx = 0.5 * w.x * dt;
  const hy = 0.5 * w.y * dt;
  const hz = 0.5 * w.z * dt;
  const nx = qx + hx * qw + hy * qz - hz * qy;
  const ny = qy + hy * qw + hz * qx - hx * qz;
  const nz = qz + hz * qw + hx * qy - hy * qx;
  const nw = qw - hx * qx - hy * qy - hz * qz;
  const l = Math.hypot(nx, ny, nz, nw);
  return [nx / l, ny / l, nz / l, nw / l];
}
