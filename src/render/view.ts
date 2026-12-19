import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { Ball } from '../physics/ball';
import { CueGeometry } from '../physics/cue';
import { Prediction } from '../physics/predict';
import { Table } from '../physics/table';
import { Vec3 } from '../physics/vec3';
import { createBallTexture, createClothTexture, createRailTopTexture } from './textures';

export type ViewMode = 'aim' | 'top';

/** 物理座標(z上) → three 座標(y上) */
export function p2t(v: Vec3): THREE.Vector3 {
  return new THREE.Vector3(v.x, v.z, -v.y);
}

const RAIL_TOP = 0.045; // クッション・レール上面の高さ
const RAIL_WIDTH = 0.13; // 木部レール幅
const POCKET_VIS = 0.008; // 落下判定円に対する見た目の穴の拡大量

interface PocketAnim {
  start: number;
  from: Vec3;
  to: Vec3;
}

export class TableView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  /** 物理座標系のルート（z 上向き） */
  readonly root = new THREE.Group();

  private tableGroup = new THREE.Group();
  private ballMeshes = new Map<number, THREE.Mesh>();
  private ballGeo = new THREE.SphereGeometry(1, 48, 32);
  private pocketAnims = new Map<number, PocketAnim>();
  private cue = new THREE.Group();
  private guide = new THREE.Group();
  private table!: Table;
  private R: number;
  private camTween: { from: THREE.Vector3; to: THREE.Vector3; camFrom: THREE.Vector3; camTo: THREE.Vector3; t0: number } | null = null;

  viewMode: ViewMode = 'aim';
  /** aim モードでカメラ回転を狙いに連動させるか */
  aimFollowsCamera = true;

  constructor(
    private container: HTMLElement,
    R: number,
  ) {
    this.R = R;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 50);
    this.camera.position.set(-2.2, 1.0, 0);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.15;
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 4.5;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.6;

    this.root.rotation.x = -Math.PI / 2;
    this.scene.add(this.root);
    this.root.add(this.tableGroup, this.guide, this.cue);

    this.scene.background = new THREE.Color('#14100d');
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.35;

    this.scene.add(new THREE.HemisphereLight('#fff6e8', '#2a1d14', 0.35));
    for (const x of [-0.85, 0, 0.85]) {
      const s = new THREE.SpotLight('#fff3df', 5, 4, Math.PI / 3.2, 0.7, 1.2);
      s.position.set(x, 1.05, 0);
      s.target.position.set(x, 0, 0);
      s.castShadow = true;
      s.shadow.mapSize.set(1024, 1024);
      s.shadow.bias = -0.0002;
      s.shadow.radius = 4;
      this.scene.add(s, s.target);
    }

    // 床
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 30),
      new THREE.MeshStandardMaterial({ color: '#2b211b', roughness: 0.9 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.78;
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.buildCue();

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.guide.traverse((o) => {
      if (o instanceof Line2) (o.material as LineMaterial).resolution.set(w, h);
    });
    if (this.viewMode === 'top') this.applyTopView();
  }

  // -------------------------------------------------------------------------
  // テーブル

  buildTable(table: Table, clothColor: string): void {
    this.table = table;
    const g = this.tableGroup;
    g.clear();
    const { halfL: hl, halfW: hw } = table;
    const cw = table.spec.cushionWidth;

    const clothTex = createClothTexture(clothColor, this.renderer);
    const clothMat = new THREE.MeshStandardMaterial({ map: clothTex, roughness: 0.95, metalness: 0 });

    // ベッド（ポケット穴あき）
    const ext = 0.16;
    const bed = new THREE.Shape();
    bed.moveTo(-hl - ext, -hw - ext);
    bed.lineTo(hl + ext, -hw - ext);
    bed.lineTo(hl + ext, hw + ext);
    bed.lineTo(-hl - ext, hw + ext);
    bed.closePath();
    for (const pk of table.pockets) {
      const h = new THREE.Path();
      h.absarc(pk.center.x, pk.center.y, pk.radius + POCKET_VIS, 0, Math.PI * 2, true);
      bed.holes.push(h);
    }
    const bedMesh = new THREE.Mesh(new THREE.ShapeGeometry(bed, 48), clothMat);
    bedMesh.receiveShadow = true;
    // UV を矩形に合わせる
    this.planarUV(bedMesh.geometry as THREE.BufferGeometry, hl + ext, hw + ext);
    g.add(bedMesh);

    // ポケット（黒い筒）
    const pocketMat = new THREE.MeshStandardMaterial({ color: '#050505', roughness: 1, side: THREE.DoubleSide });
    for (const pk of table.pockets) {
      const r = pk.radius + POCKET_VIS;
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r, pk.radius * 0.9, 0.14, 40, 1, true), pocketMat);
      cyl.rotation.x = Math.PI / 2;
      cyl.position.set(pk.center.x, pk.center.y, -0.07);
      g.add(cyl);
      // レール下の穴の壁（台の外側の半周のみ。開口側はボールが転がり込むので開けておく）
      const out = Math.atan2(pk.center.y - pk.mouth.y, pk.center.x - pk.mouth.x);
      const span = (pk.corner ? 250 : 220) * (Math.PI / 180);
      const wall = new THREE.Mesh(
        new THREE.CylinderGeometry(r, r, RAIL_TOP, 40, 1, true, out + Math.PI / 2 - span / 2, span),
        pocketMat,
      );
      wall.rotation.x = Math.PI / 2;
      wall.position.set(pk.center.x, pk.center.y, RAIL_TOP / 2);
      g.add(wall);
      const bottom = new THREE.Mesh(new THREE.CircleGeometry(r, 32), pocketMat);
      bottom.position.set(pk.center.x, pk.center.y, -0.13);
      g.add(bottom);
    }

    // クッションゴム
    const cushionMat = new THREE.MeshStandardMaterial({ map: clothTex, roughness: 0.9, color: '#d8d8d8' });
    for (const rail of table.rails) {
      const s = new THREE.Shape(rail.polygon.map((p) => new THREE.Vector2(p.x, p.y)));
      const geo = new THREE.ExtrudeGeometry(s, { depth: RAIL_TOP, bevelEnabled: false });
      this.planarUV(geo, hl + ext, hw + ext);
      const m = new THREE.Mesh(geo, cushionMat);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }

    // 木部レール上面
    const outerW = 2 * (hl + cw + RAIL_WIDTH);
    const outerH = 2 * (hw + cw + RAIL_WIDTH);
    const diamonds: { x: number; y: number }[] = [];
    const dOff = cw + RAIL_WIDTH * 0.45;
    for (let k = -3; k <= 3; k++) {
      if (k === 0) continue;
      diamonds.push({ x: (k * table.spec.length) / 8, y: hw + dOff }, { x: (k * table.spec.length) / 8, y: -hw - dOff });
    }
    for (let k = -1; k <= 1; k++) {
      diamonds.push({ x: hl + dOff, y: (k * table.spec.width) / 4 }, { x: -hl - dOff, y: (k * table.spec.width) / 4 });
    }
    const railTex = createRailTopTexture(
      { w: outerW, h: outerH },
      { w: 2 * (hl + cw), h: 2 * (hw + cw) },
      table.pockets.map((p) => ({ x: p.center.x, y: p.center.y, r: p.radius + POCKET_VIS })),
      diamonds,
    );
    const railTop = new THREE.Mesh(
      new THREE.PlaneGeometry(outerW, outerH),
      new THREE.MeshStandardMaterial({ map: railTex, transparent: false, alphaTest: 0.5, roughness: 0.45, metalness: 0.05 }),
    );
    railTop.position.z = RAIL_TOP;
    railTop.receiveShadow = true;
    g.add(railTop);

    // 外枠（側面）
    const woodMat = new THREE.MeshStandardMaterial({ color: '#3f1f10', roughness: 0.5 });
    const bodyH = 0.3;
    const sides: [number, number, number, number][] = [
      [0, outerH / 2, outerW, 0.02],
      [0, -outerH / 2, outerW, 0.02],
      [outerW / 2, 0, 0.02, outerH],
      [-outerW / 2, 0, 0.02, outerH],
    ];
    for (const [x, y, w, h] of sides) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, bodyH), woodMat);
      m.position.set(x, y, RAIL_TOP - bodyH / 2);
      m.castShadow = true;
      g.add(m);
    }
    // 脚
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.55), woodMat);
        leg.position.set(sx * (outerW / 2 - 0.15), sy * (outerH / 2 - 0.15), -0.25 - 0.275);
        g.add(leg);
      }
    // ポケット下の箱（暗所）
    const under = new THREE.Mesh(
      new THREE.BoxGeometry(outerW - 0.04, outerH - 0.04, 0.02),
      new THREE.MeshStandardMaterial({ color: '#1a120c' }),
    );
    under.position.z = -0.25;
    g.add(under);
  }

  private planarUV(geo: THREE.BufferGeometry, hx: number, hy: number): void {
    const pos = geo.attributes.position;
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      uv[i * 2] = (pos.getX(i) + hx) / (2 * hx);
      uv[i * 2 + 1] = (pos.getY(i) + hy) / (2 * hy);
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }

  // -------------------------------------------------------------------------
  // ボール

  syncBalls(balls: Ball[], now: number): void {
    const seen = new Set<number>();
    for (const b of balls) {
      seen.add(b.number);
      let mesh = this.ballMeshes.get(b.number);
      if (!mesh) {
        mesh = new THREE.Mesh(
          this.ballGeo,
          new THREE.MeshPhysicalMaterial({
            map: createBallTexture(b.number, this.renderer),
            roughness: 0.12,
            clearcoat: 1,
            clearcoatRoughness: 0.05,
          }),
        );
        mesh.scale.setScalar(this.R);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.root.add(mesh);
        this.ballMeshes.set(b.number, mesh);
      }
      mesh.quaternion.set(b.q[0], b.q[1], b.q[2], b.q[3]);
      if (!b.pocketed) {
        this.pocketAnims.delete(b.number);
        mesh.visible = true;
        mesh.position.set(b.p.x, b.p.y, b.p.z);
        continue;
      }
      // 落下アニメーション
      let anim = this.pocketAnims.get(b.number);
      if (!anim) {
        if (!mesh.visible) continue;
        const pk = this.table.pockets[b.pocketId];
        anim = { start: now, from: new Vec3(mesh.position.x, mesh.position.y, mesh.position.z), to: pk.center };
        this.pocketAnims.set(b.number, anim);
      }
      const t = (now - anim.start) / 450;
      if (t >= 1) {
        mesh.visible = false;
        continue;
      }
      const e = Math.min(1, t * 1.6);
      const x = anim.from.x + (anim.to.x - anim.from.x) * e;
      const y = anim.from.y + (anim.to.y - anim.from.y) * e;
      const z = anim.from.z - 0.12 * t * t;
      mesh.position.set(x, y, z);
    }
    for (const [n, m] of this.ballMeshes) {
      if (!seen.has(n)) {
        this.root.remove(m);
        (m.material as THREE.MeshPhysicalMaterial).map?.dispose();
        (m.material as THREE.Material).dispose();
        this.ballMeshes.delete(n);
      }
    }
  }

  // -------------------------------------------------------------------------
  // キュー

  private buildCue(): void {
    const parts: [number, number, number, string, number][] = [
      // [長さ, 先端側半径, 後端側半径, 色, roughness]
      [0.011, 0.0064, 0.0064, '#2c4f8a', 0.9], // タップ
      [0.022, 0.0064, 0.0064, '#f2efe6', 0.3], // 先角
      [0.7, 0.0064, 0.0105, '#e0c79a', 0.35], // シャフト
      [0.04, 0.0105, 0.0108, '#c0c0c0', 0.2], // ジョイント
      [0.4, 0.0108, 0.0135, '#3a1b0e', 0.3], // フォアアーム
      [0.25, 0.0135, 0.0145, '#151515', 0.6], // グリップ
      [0.047, 0.0145, 0.015, '#3a1b0e', 0.3], // バット
    ];
    let y = 0;
    for (const [len, r1, r2, color, rough] of parts) {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(r1, r2, len, 24),
        new THREE.MeshStandardMaterial({ color, roughness: rough }),
      );
      m.position.y = y - len / 2;
      m.castShadow = true;
      this.cue.add(m);
      y -= len;
    }
    this.cue.visible = false;
  }

  /** キュー表示。pull: 撞点からタップまでの距離 [m] */
  updateCue(visible: boolean, cueBall: Vec3 | null, geo: CueGeometry | null, pull: number): void {
    this.cue.visible = visible && !!cueBall && !!geo;
    if (!this.cue.visible || !cueBall || !geo) return;
    const tip = cueBall.add(geo.r).addScaled(geo.d, -pull);
    this.cue.position.set(tip.x, tip.y, tip.z);
    this.cue.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(geo.d.x, geo.d.y, geo.d.z));
  }

  // -------------------------------------------------------------------------
  // ガイド

  setGuide(pred: Prediction | null, R: number): void {
    for (const o of [...this.guide.children]) {
      this.guide.remove(o);
      o.traverse((x) => {
        if ((x as THREE.Mesh).geometry) (x as THREE.Mesh).geometry.dispose();
      });
    }
    if (!pred) return;
    const h = 0.003;
    const res = new THREE.Vector2(this.container.clientWidth, this.container.clientHeight);
    const addLine = (pts: Vec3[], color: number, width: number, dashed = false) => {
      if (pts.length < 2) return;
      const geo = new LineGeometry();
      const arr: number[] = [];
      for (const p of pts) arr.push(p.x, p.y, h);
      geo.setPositions(arr);
      const mat = new LineMaterial({
        color,
        linewidth: width,
        transparent: true,
        opacity: 0.85,
        dashed,
        dashSize: 0.02,
        gapSize: 0.015,
        resolution: res,
      });
      const line = new Line2(geo, mat);
      if (dashed) line.computeLineDistances();
      this.guide.add(line);
    };
    addLine(pred.cueBefore, 0xffffff, 2.2);
    addLine(pred.cueAfter, 0x7fe0ff, 2.0);
    addLine(pred.objectPath, 0xff8a5c, 2.2);
    if (pred.firstHit) {
      const ghost = new THREE.Mesh(
        new THREE.SphereGeometry(R, 24, 16),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false }),
      );
      const g = pred.firstHit.ghost;
      ghost.position.set(g.x, g.y, g.z);
      this.guide.add(ghost);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(R * 0.96, R * 1.04, 40),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
      );
      ring.position.set(g.x, g.y, 0.002);
      this.guide.add(ring);
    }
  }

  // -------------------------------------------------------------------------
  // カメラ

  /** aim モードで現在カメラが向いている水平角（物理座標） */
  cameraAim(): number {
    const t = this.controls.target;
    const c = this.camera.position;
    return Math.atan2(-(t.z - c.z), t.x - c.x);
  }

  /** カメラを aim 方向の背後に置く（距離・仰角は維持） */
  setCameraAim(aim: number): void {
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t);
    const horiz = Math.hypot(off.x, off.z);
    // 物理 (cos, sin) → three (x, -z)。カメラは逆方向に置く
    this.camera.position.set(t.x - Math.cos(aim) * horiz, this.camera.position.y, t.z + Math.sin(aim) * horiz);
    this.camera.lookAt(t);
  }

  /** ターゲットを cueBall に移動（aim 方向は保持）。animate で補間 */
  focusOn(p: Vec3, aim: number, animate: boolean): void {
    const to = p2t(p);
    const off = this.camera.position.clone().sub(this.controls.target);
    const horiz = Math.max(0.6, Math.min(2.0, Math.hypot(off.x, off.z)));
    const height = Math.max(0.15, off.y);
    const camTo = new THREE.Vector3(to.x - Math.cos(aim) * horiz, to.y + height, to.z + Math.sin(aim) * horiz);
    if (!animate) {
      this.controls.target.copy(to);
      this.camera.position.copy(camTo);
      this.camera.lookAt(to);
      this.camTween = null;
      return;
    }
    this.camTween = {
      from: this.controls.target.clone(),
      to,
      camFrom: this.camera.position.clone(),
      camTo,
      t0: performance.now(),
    };
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode = mode;
    if (mode === 'top') {
      this.controls.enabled = false;
      this.applyTopView();
    } else {
      this.camera.up.set(0, 1, 0);
      this.controls.enabled = true;
    }
  }

  private applyTopView(): void {
    if (!this.table) return;
    const aspect = this.camera.aspect;
    const portrait = aspect < 1;
    const L = 2 * (this.table.halfL + 0.2);
    const W = 2 * (this.table.halfW + 0.2);
    const across = portrait ? W : L; // 画面横方向に来る長さ
    const along = portrait ? L : W;
    const vfov = (this.camera.fov * Math.PI) / 180;
    const hNeedV = along / 2 / Math.tan(vfov / 2);
    const hNeedH = across / 2 / (Math.tan(vfov / 2) * aspect);
    const height = Math.max(hNeedV, hNeedH) + RAIL_TOP;
    this.camera.up.set(portrait ? 1 : 0, 0, portrait ? 0 : -1);
    this.camera.position.set(0, height, 0);
    this.camera.lookAt(0, 0, 0);
    this.camTween = null;
  }

  /** 画面座標 → テーブル面（ボール中心高さ）上の物理座標 */
  pick(clientX: number, clientY: number): Vec3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.R);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    return new Vec3(hit.x, -hit.z, hit.y);
  }

  render(now: number): void {
    if (this.camTween) {
      const k = Math.min(1, (now - this.camTween.t0) / 600);
      const e = k * k * (3 - 2 * k);
      this.controls.target.lerpVectors(this.camTween.from, this.camTween.to, e);
      this.camera.position.lerpVectors(this.camTween.camFrom, this.camTween.camTo, e);
      this.camera.lookAt(this.controls.target);
      if (k >= 1) this.camTween = null;
    } else if (this.viewMode === 'aim') {
      this.controls.update();
    }
    this.renderer.render(this.scene, this.camera);
  }

  get tweening(): boolean {
    return this.camTween !== null;
  }
}
