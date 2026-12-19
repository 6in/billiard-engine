import { Vec3 } from './vec3';

/** クッション（鼻先ライン）を表す線分。端点は丸いナックルとして扱う。 */
export interface CushionSegment {
  a: Vec3;
  b: Vec3;
  /** 'rail' | 'jaw' */
  kind: 'rail' | 'jaw';
}

export interface Pocket {
  id: number;
  name: string;
  /** 落下判定円の中心（ボール中心がこの円内に入ると落下） */
  center: Vec3;
  radius: number;
  /** 開口部中心（描画・ガイド用） */
  mouth: Vec3;
  corner: boolean;
}

export interface TableSpec {
  name: string;
  /** プレイングエリア（クッション鼻先間）長辺 [m] */
  length: number;
  /** 短辺 [m] */
  width: number;
  /** コーナーポケット開口（ポイント間）[m] */
  cornerMouth: number;
  /** サイドポケット開口 [m] */
  sideMouth: number;
  /** ジョー（フェーシング）角度 [deg]（クッション鼻先ラインとの角度） */
  cornerJawAngle: number;
  sideJawAngle: number;
  /** クッションゴム幅（鼻先からレール木部まで）[m] */
  cushionWidth: number;
}

const IN = 0.0254;

export const TABLE_SPECS: Record<string, TableSpec> = {
  '9ft': {
    name: '9ft',
    length: 100 * IN,
    width: 50 * IN,
    cornerMouth: 4.5 * IN,
    sideMouth: 5.0 * IN,
    cornerJawAngle: 142,
    sideJawAngle: 104,
    cushionWidth: 0.05,
  },
  '8ft': {
    name: '8ft',
    length: 92 * IN,
    width: 46 * IN,
    cornerMouth: 4.625 * IN,
    sideMouth: 5.125 * IN,
    cornerJawAngle: 142,
    sideJawAngle: 104,
    cushionWidth: 0.05,
  },
  '7ft': {
    name: '7ft',
    length: 78 * IN,
    width: 39 * IN,
    cornerMouth: 4.75 * IN,
    sideMouth: 5.25 * IN,
    cornerJawAngle: 142,
    sideJawAngle: 104,
    cushionWidth: 0.05,
  },
};

export interface RailShape {
  /** 上面視のクッションゴム外形（描画用、反時計回りでなくてもよい） */
  polygon: Vec3[];
}

/**
 * テーブル幾何。原点はテーブル中心、x 長辺方向、y 短辺方向。
 * プレイングエリアは |x| <= L/2, |y| <= W/2。
 */
export class Table {
  readonly spec: TableSpec;
  readonly halfL: number;
  readonly halfW: number;
  readonly segments: CushionSegment[] = [];
  readonly pockets: Pocket[] = [];
  readonly rails: RailShape[] = [];

  constructor(spec: TableSpec) {
    this.spec = spec;
    this.halfL = spec.length / 2;
    this.halfW = spec.width / 2;
    this.build();
  }

  /** フットスポット（ラック頂点位置） */
  get footSpot(): Vec3 {
    return new Vec3(this.halfL / 2, 0, 0);
  }
  /** ヘッドスポット */
  get headSpot(): Vec3 {
    return new Vec3(-this.halfL / 2, 0, 0);
  }

  private build(): void {
    const { halfL: hl, halfW: hw, spec } = this;
    const d = spec.cornerMouth / Math.SQRT2; // コーナーポイントの角からの距離
    const sm = spec.sideMouth / 2;
    const cw = spec.cushionWidth;
    const cj = ((180 - spec.cornerJawAngle) * Math.PI) / 180; // レール延長方向から外側へ曲がる角
    const sj = ((180 - spec.sideJawAngle) * Math.PI) / 180;

    /**
     * 1 本のレール（クッション）を生成。
     * p0→p1 が鼻先ライン、outward は台の外側方向（単位ベクトル）。
     * p0 側・p1 側それぞれのジョー角を与える。
     */
    const addRail = (p0: Vec3, p1: Vec3, outward: Vec3, jaw0: number, jaw1: number) => {
      const t = p1.sub(p0).normalize();
      // p0 側ジョー：レール延長方向(-t) から outward 側へ jaw0 回転
      const dir0 = t.scale(-Math.cos(jaw0)).add(outward.scale(Math.sin(jaw0)));
      const dir1 = t.scale(Math.cos(jaw1)).add(outward.scale(Math.sin(jaw1)));
      const len0 = cw / Math.sin(jaw0);
      const len1 = cw / Math.sin(jaw1);
      const j0 = p0.addScaled(dir0, len0);
      const j1 = p1.addScaled(dir1, len1);
      this.segments.push({ a: p0, b: p1, kind: 'rail' });
      this.segments.push({ a: p0, b: j0, kind: 'jaw' });
      this.segments.push({ a: p1, b: j1, kind: 'jaw' });
      this.rails.push({ polygon: [j0, p0, p1, j1] });
    };

    const up = new Vec3(0, 1, 0);
    const down = new Vec3(0, -1, 0);
    const right = new Vec3(1, 0, 0);
    const left = new Vec3(-1, 0, 0);

    // 長辺（上下）各 2 本
    addRail(new Vec3(-hl + d, hw, 0), new Vec3(-sm, hw, 0), up, cj, sj);
    addRail(new Vec3(sm, hw, 0), new Vec3(hl - d, hw, 0), up, sj, cj);
    addRail(new Vec3(-hl + d, -hw, 0), new Vec3(-sm, -hw, 0), down, cj, sj);
    addRail(new Vec3(sm, -hw, 0), new Vec3(hl - d, -hw, 0), down, sj, cj);
    // 短辺（左右）
    addRail(new Vec3(-hl, -hw + d, 0), new Vec3(-hl, hw - d, 0), left, cj, cj);
    addRail(new Vec3(hl, -hw + d, 0), new Vec3(hl, hw - d, 0), right, cj, cj);

    // ポケット
    const cornerR = 0.058;
    const cornerDepth = 0.012; // 開口ラインから落下穴の縁までの距離
    const corners: [number, number, string][] = [
      [-1, 1, '左上'],
      [1, 1, '右上'],
      [1, -1, '右下'],
      [-1, -1, '左下'],
    ];
    let id = 0;
    for (const [sx, sy, name] of corners) {
      const mouth = new Vec3(sx * (hl - d / 2), sy * (hw - d / 2), 0);
      const diag = new Vec3(sx, sy, 0).normalize();
      this.pockets.push({
        id: id++,
        name: `${name}コーナー`,
        center: mouth.addScaled(diag, cornerDepth + cornerR),
        radius: cornerR,
        mouth,
        corner: true,
      });
    }
    const sideR = 0.062;
    const sideDepth = 0.02;
    for (const [sy, name] of [
      [1, '上サイド'],
      [-1, '下サイド'],
    ] as [number, string][]) {
      const mouth = new Vec3(0, sy * hw, 0);
      this.pockets.push({
        id: id++,
        name,
        center: mouth.add(new Vec3(0, sy * (sideDepth + sideR), 0)),
        radius: sideR,
        mouth,
        corner: false,
      });
    }
  }

  /** 点がプレイングエリア内（クッションから r 以上内側）か */
  isInsidePlayArea(p: Vec3, r: number): boolean {
    return Math.abs(p.x) <= this.halfL - r && Math.abs(p.y) <= this.halfW - r;
  }

  /** プレイングエリア内に収まるよう座標をクランプ */
  clampToPlayArea(p: Vec3, r: number): Vec3 {
    const x = Math.max(-this.halfL + r, Math.min(this.halfL - r, p.x));
    const y = Math.max(-this.halfW + r, Math.min(this.halfW - r, p.y));
    return new Vec3(x, y, p.z);
  }
}
