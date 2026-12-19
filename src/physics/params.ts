/**
 * 物理パラメータ。値は主に以下の文献・実測値に基づく既定値。
 *  - D. Alciatore "Technical Proofs" (TP A-14 スロー, TP A-31 スクワート 等)
 *  - W. Leckie & M. Greenspan "An Event-Based Pool Physics Simulator"
 *  - WPA 用具規格（ボール径・クッション高さ）
 */
export interface PhysicsParams {
  /** 重力加速度 [m/s^2] */
  g: number;
  /** ボール半径 [m]（2 1/4 インチ径） */
  ballRadius: number;
  /** ボール質量 [kg] */
  ballMass: number;

  /** ラシャ滑り摩擦係数（スライド中） */
  muSlide: number;
  /** ラシャ転がり抵抗係数（転がり中） */
  muRoll: number;
  /** ラシャ上の縦軸スピン減衰係数（減速 = 5 μ g / 2R） */
  muSpin: number;

  /** ボール同士の反発係数 */
  ballRestitution: number;
  /** ボール間摩擦（スロー）を有効化 */
  throwEnabled: boolean;
  /** ボール間摩擦係数 μ(v) = a + b * exp(-c v)（v: 接点滑り速度 m/s） */
  throwA: number;
  throwB: number;
  throwC: number;

  /** クッション反発係数（水平法線方向の速度比） */
  cushionRestitution: number;
  /** クッション摩擦係数 */
  cushionFriction: number;
  /** クッション鼻先の高さ（テーブル面から）[m] */
  cushionNoseHeight: number;

  /** キュー質量 [kg] */
  cueMass: number;
  /** タップとボールの反発係数 */
  cueTipRestitution: number;
  /** スクワート計算用のキュー先端有効質量 [kg]（小さいほどロウディフレクション） */
  cueEndMass: number;
  /** スクワート（キュー撞点による手球の横ズレ）を有効化 */
  squirtEnabled: boolean;
  /** ミスキュー限界（撞点のボール中心からの距離 / R） */
  miscueLimit: number;

  /** 物理積分の時間刻み [s] */
  timeStep: number;
}

export const BALL_RADIUS = 0.05715 / 2;

export function defaultParams(): PhysicsParams {
  return {
    g: 9.81,
    ballRadius: BALL_RADIUS,
    ballMass: 0.17,

    muSlide: 0.2,
    muRoll: 0.01,
    muSpin: 0.0127,

    ballRestitution: 0.95,
    throwEnabled: true,
    throwA: 9.951e-3,
    throwB: 0.108,
    throwC: 1.088,

    cushionRestitution: 0.75,
    cushionFriction: 0.2,
    cushionNoseHeight: 0.0365,

    cueMass: 0.54,
    cueTipRestitution: 0.75,
    cueEndMass: 0.008,
    squirtEnabled: true,
    miscueLimit: 0.55,

    timeStep: 1 / 1000,
  };
}

/** ボール慣性モーメント I = 2/5 m R^2 */
export function ballInertia(p: PhysicsParams): number {
  return 0.4 * p.ballMass * p.ballRadius * p.ballRadius;
}

/** ボール間摩擦係数（Alciatore TP A-14 の実験式） */
export function ballBallFriction(p: PhysicsParams, slipSpeed: number): number {
  return p.throwA + p.throwB * Math.exp(-p.throwC * slipSpeed);
}
