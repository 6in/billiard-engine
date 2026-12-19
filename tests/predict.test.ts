import { expect, it } from 'vitest';
import { Ball } from '../src/physics/ball';
import { defaultParams } from '../src/physics/params';
import { predict } from '../src/physics/predict';
import { Table, TABLE_SPECS } from '../src/physics/table';
import { Vec3 } from '../src/physics/vec3';
import { World } from '../src/physics/world';

it('予測は手球の接触前後と的球の軌跡を返し、元の World を変更しない', () => {
  const P = defaultParams();
  const R = P.ballRadius;
  const w = new World(new Table(TABLE_SPECS['9ft']), P);
  w.balls = [new Ball(0, new Vec3(-0.635, 0, R)), new Ball(1, new Vec3(0.4, 0.25, R))];
  const aim = Math.atan2(0.25 - 0.02, 0.4 + 0.635);
  const pr = predict(w, { aim, speed: 2.5, tipX: 0.3, tipY: -0.3, elevation: 5 }, 'full');
  expect(pr.firstHit?.ball).toBe(1);
  expect(pr.cueBefore.length).toBeGreaterThan(2);
  expect(pr.cueAfter.length).toBeGreaterThan(2);
  expect(pr.objectPath.length).toBeGreaterThan(2);
  expect(w.cueBall!.p.x).toBeCloseTo(-0.635, 9);
  expect(w.cueBall!.moving).toBe(false);
});
