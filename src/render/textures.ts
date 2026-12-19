import * as THREE from 'three';

export const BALL_COLORS: Record<number, string> = {
  1: '#f2c400',
  2: '#1546b8',
  3: '#d4231b',
  4: '#4b1f7a',
  5: '#ef6a12',
  6: '#127a3a',
  7: '#7d1c1c',
  8: '#111111',
};

function colorOf(n: number): string {
  if (n === 0) return '#f7f4ea';
  return BALL_COLORS[n > 8 ? n - 8 : n];
}

/**
 * ボールの正距円筒テクスチャ。赤道上では u/v が等倍なので円がほぼ歪まない。
 * 手球は回転が見やすいよう赤ドット（メジャーキューボール風）。
 */
export function createBallTexture(n: number, renderer: THREE.WebGLRenderer): THREE.Texture {
  const W = 1024;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const ivory = '#f7f4ea';

  if (n === 0) {
    g.fillStyle = ivory;
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#c8191e';
    const dot = 34;
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      g.beginPath();
      g.arc(u * W, H / 2, dot, 0, Math.PI * 2);
      g.fill();
    }
    // 極
    g.fillRect(0, 0, W, dot * 0.9);
    g.fillRect(0, H - dot * 0.9, W, dot * 0.9);
  } else {
    const stripe = n > 8;
    g.fillStyle = stripe ? ivory : colorOf(n);
    g.fillRect(0, 0, W, H);
    if (stripe) {
      g.fillStyle = colorOf(n);
      g.fillRect(0, H * 0.27, W, H * 0.46);
    }
    for (const u of [0.25, 0.75]) {
      const cx = u * W;
      const cy = H / 2;
      g.fillStyle = ivory;
      g.beginPath();
      g.arc(cx, cy, 62, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#111';
      g.font = `bold ${n >= 10 ? 70 : 82}px "Helvetica Neue", Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(n), cx, cy + 4);
      if (n === 6 || n === 9) {
        g.fillRect(cx - 18, cy + 40, 36, 5);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

/** ラシャの微細なノイズテクスチャ（タイル） */
export function createClothTexture(color: string, renderer: THREE.WebGLRenderer): THREE.Texture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = color;
  g.fillRect(0, 0, S, S);
  const img = g.getImageData(0, 0, S, S);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < img.data.length; i += 4) {
    const k = (rnd() - 0.5) * 18;
    img.data[i] = Math.max(0, Math.min(255, img.data[i] + k));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + k));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + k));
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(24, 12);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

/** 木部レール上面: ポケット穴を透明にくり抜いたテクスチャ */
export function createRailTopTexture(
  size: { w: number; h: number },
  inner: { w: number; h: number },
  holes: { x: number; y: number; r: number }[],
  diamonds: { x: number; y: number }[],
): THREE.Texture {
  const PX = 1200; // 1m あたりの px
  const W = Math.round(size.w * PX);
  const H = Math.round(size.h * PX);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const toX = (x: number) => W / 2 + x * PX;
  const toY = (y: number) => H / 2 - y * PX;

  // 木目
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#4a2412');
  grad.addColorStop(0.5, '#5a2d16');
  grad.addColorStop(1, '#4a2412');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  g.globalAlpha = 0.08;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < 400; i++) {
    g.strokeStyle = rnd() > 0.5 ? '#000' : '#a0603a';
    g.lineWidth = 1 + rnd() * 3;
    const y = rnd() * H;
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(W * 0.3, y + (rnd() - 0.5) * 20, W * 0.7, y + (rnd() - 0.5) * 20, W, y);
    g.stroke();
  }
  g.globalAlpha = 1;

  // ダイヤモンド（ポイント）
  g.fillStyle = '#e8e2cf';
  for (const d of diamonds) {
    const x = toX(d.x);
    const y = toY(d.y);
    g.beginPath();
    g.moveTo(x, y - 9);
    g.lineTo(x + 5, y);
    g.lineTo(x, y + 9);
    g.lineTo(x - 5, y);
    g.closePath();
    g.fill();
  }

  // 内側とポケット穴をくり抜く
  g.globalCompositeOperation = 'destination-out';
  g.fillRect(toX(-inner.w / 2), toY(inner.h / 2), inner.w * PX, inner.h * PX);
  for (const h of holes) {
    g.beginPath();
    g.arc(toX(h.x), toY(h.y), h.r * PX, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  // ポケット縁の革
  g.strokeStyle = '#151515';
  g.lineWidth = 0.012 * PX;
  for (const h of holes) {
    g.beginPath();
    g.arc(toX(h.x), toY(h.y), h.r * PX + g.lineWidth / 2, 0, Math.PI * 2);
    g.stroke();
  }
  // 革の外に穴を再度くり抜き直す（内側を確実に透明に）
  g.globalCompositeOperation = 'destination-out';
  g.fillRect(toX(-inner.w / 2), toY(inner.h / 2), inner.w * PX, inner.h * PX);
  g.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
