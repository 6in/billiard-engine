import { Shot } from './cue';
import { Vec3 } from './vec3';
import { World } from './world';

export type GuideMode = 'off' | 'aim' | 'full';

export interface Prediction {
  /** 手球の軌跡（最初の的球接触まで） */
  cueBefore: Vec3[];
  /** 手球の軌跡（接触後） */
  cueAfter: Vec3[];
  /** 最初に当たる的球の番号と、そのときの手球位置（ゴーストボール） */
  firstHit?: { ball: number; ghost: Vec3; objectPos: Vec3; throwDeg: number; cutDeg: number };
  /** 最初に当たった的球の軌跡 */
  objectPath: Vec3[];
  /** 予測中にポケットされた球 */
  pocketed: number[];
}

/**
 * 実際と同じ物理でショットを先読みする。
 *  aim : 最初の的球接触（またはクッション 3 回）まで
 *  full: 全球停止まで（最大 maxTime 秒）
 */
export function predict(world: World, shot: Shot, mode: GuideMode, maxTime = 8): Prediction {
  const w = world.clone();
  w.onEvent = undefined;
  const res: Prediction = { cueBefore: [], cueAfter: [], objectPath: [], pocketed: [] };
  if (mode === 'off') return res;
  w.shoot(shot);
  const cb = w.cueBall;
  if (!cb) return res;
  res.cueBefore.push(cb.p);
  let objectNo = -1;
  let cushions = 0;
  let k = 0;
  const end = w.time + maxTime;
  let evIdx = 0;
  while (w.isMoving() && w.time < end) {
    w.step();
    for (; evIdx < w.events.length; evIdx++) {
      const e = w.events[evIdx];
      if (e.type === 'ball' && objectNo < 0 && (e.a === 0 || e.b === 0)) {
        objectNo = e.a === 0 ? e.b : e.a;
        const ob = w.ball(objectNo)!;
        res.firstHit = { ball: objectNo, ghost: cb.p, objectPos: ob.p, throwDeg: e.throwDeg, cutDeg: e.cutDeg };
        res.cueBefore.push(cb.p);
        res.cueAfter.push(cb.p);
        res.objectPath.push(ob.p);
      } else if (e.type === 'cushion' && e.a === 0 && objectNo < 0) {
        cushions++;
      } else if (e.type === 'pocket') {
        res.pocketed.push(e.a);
      }
    }
    if (mode === 'aim' && (objectNo >= 0 || cushions >= 3 || cb.pocketed)) break;
    if (++k % 4 === 0) {
      if (!cb.pocketed && cb.moving) (objectNo < 0 ? res.cueBefore : res.cueAfter).push(cb.p);
      if (objectNo >= 0) {
        const ob = w.ball(objectNo)!;
        if (!ob.pocketed && ob.moving) res.objectPath.push(ob.p);
      }
    }
  }
  if (!cb.pocketed) (objectNo < 0 ? res.cueBefore : res.cueAfter).push(cb.p);
  if (objectNo >= 0) {
    const ob = w.ball(objectNo)!;
    res.objectPath.push(ob.p);
  }
  return res;
}
