import { Ball } from './ball';
import { Table } from './table';
import { Vec3 } from './vec3';

export type RackType = 'nine' | 'eight' | 'ten' | 'practice' | 'empty';

export const RACK_LABELS: Record<RackType, string> = {
  nine: '9ボール',
  eight: '8ボール',
  ten: '10ボール',
  practice: '的球1個',
  empty: '手球のみ',
};

/** 隙間 0.1mm のラック（完全接触だと衝突順序が不定になるため） */
const GAP = 0.0001;

function rowPositions(table: Table, R: number, rows: number[][]): { n: number; p: Vec3 }[] {
  const dx = (2 * R + GAP) * Math.cos(Math.PI / 6);
  const dy = 2 * R + GAP;
  const out: { n: number; p: Vec3 }[] = [];
  rows.forEach((row, i) => {
    row.forEach((n, j) => {
      const y = (j - (row.length - 1) / 2) * dy;
      out.push({ n, p: new Vec3(table.footSpot.x + i * dx, y, R) });
    });
  });
  return out;
}

export function createRack(type: RackType, table: Table, R: number): Ball[] {
  const balls: Ball[] = [new Ball(0, new Vec3(table.headSpot.x, 0, R))];
  let layout: { n: number; p: Vec3 }[] = [];
  switch (type) {
    case 'nine':
      layout = rowPositions(table, R, [[1], [2, 3], [4, 9, 5], [6, 7], [8]]);
      break;
    case 'eight':
      layout = rowPositions(table, R, [
        [1],
        [9, 2],
        [10, 8, 3],
        [11, 7, 14, 4],
        [5, 13, 15, 6, 12],
      ]);
      break;
    case 'ten':
      layout = rowPositions(table, R, [[1], [2, 3], [4, 10, 5], [6, 7, 8, 9]]);
      break;
    case 'practice':
      layout = [{ n: 1, p: new Vec3(table.footSpot.x, 0, R) }];
      break;
    case 'empty':
      break;
  }
  for (const { n, p } of layout) balls.push(new Ball(n, p));
  return balls;
}
