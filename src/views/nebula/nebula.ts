// 星云导航器 · three.js 场景（T302~T304 / FR-015 / AC-8.1、AC-8.3、AC-8.4；T502 / FR-021）
//
// 懒加载边界：本模块是 `NebulaHost` 里 `import('./nebula')` 的目标，
// 与它依赖的 three.js 一起被打进独立 chunk，不进入首屏主包（FR-016 / AC-8.2）。
//
// 数据来源：直接复用热力图的聚合结果（service × time bucket），
// 保证星云与 2D 面板口径一致（spec §5.6），也不新增第二条数据链路。
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { HeatmapData, ServiceTimeCell } from '../../data/aggregate';
import { formatBucketLabel } from '../format';

export type NebulaPreset = 'time' | 'service' | 'severity' | 'reset';

/** 交互模式：orbit = 拖拽旋转（默认）；box = 拖拽框选（AC-8.4） */
export type NebulaMode = 'orbit' | 'box';

/** 一次框选/点选换算出的过滤条件；写回 filterState 的唯一路径（FR-014 / AC-8.4） */
export interface NebulaPick {
  service: string;
  from: number;
  to: number;
}

export interface NebulaHandle {
  setData(heatmap: HeatmapData): void;
  setPreset(preset: NebulaPreset): void;
  setMode(mode: NebulaMode): void;
  dispose(): void;
}

/** 世界坐标半边长；相机距离与包围盒都按它定 */
const WORLD = 60;
const CAMERA_DISTANCE = 210;
/** 点像素尺寸系数（乘上像素比后写进 uniform） */
const POINT_SCALE = 780;
/** 拖拽超过该像素数才算「框选」，否则算「点选」 */
const DRAG_THRESHOLD_PX = 4;

const RAMP = ['#1d2735', '#2d6cdf', '#f2b544', '#ff6b6b'].map((hex) => new THREE.Color(hex));

/** 错误率比例 0..1 → 颜色；四段渐变与热力图 visualMap 对齐 */
function rampColor(ratio: number, out: THREE.Color): void {
  const clamped = ratio < 0 ? 0 : ratio > 1 ? 1 : ratio;
  const scaled = clamped * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(scaled));
  out.copy(RAMP[i]).lerp(RAMP[i + 1], scaled - i);
}

/** 下标 [0, size-1] → [-1, 1]；size ≤ 1 时居中于 0，避免除零 */
function normalize(index: number, size: number): number {
  if (size <= 1) return 0;
  return (index / (size - 1)) * 2 - 1;
}

/** 比例 0..1 → [-1, 1] */
function toSigned(ratio: number): number {
  return ratio * 2 - 1;
}

/** 软圆点精灵：让点云呈「发光」而非方块（配合加色混合出星云质感） */
function makeSpriteTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.25, 'rgba(255,255,255,0.82)');
    gradient.addColorStop(0.6, 'rgba(255,255,255,0.22)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function makeLabel(text: string, className: string): CSS2DObject {
  const el = document.createElement('div');
  el.className = `nebula-label ${className}`;
  el.textContent = text;
  return new CSS2DObject(el);
}

const POINT_VERTEX = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  uniform float uScale;
  varying vec3 vColor;
  void main() {
    vColor = aColor;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(1.0, -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const POINT_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor;
  void main() {
    vec4 tex = texture2D(uMap, gl_PointCoord);
    if (tex.a < 0.03) discard;
    gl_FragColor = vec4(vColor, 1.0) * tex;
  }
`;

export function createNebula(container: HTMLElement, onPick: (pick: NebulaPick) => void): NebulaHandle {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.domElement.className = 'nebula-canvas';
  container.appendChild(renderer.domElement);

  // 文字标签用独立的 CSS2D 层，保证清晰（FR-015 的「看得懂方向」）
  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.className = 'nebula-labels';
  container.appendChild(labelRenderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);

  let geometry = new THREE.BufferGeometry();
  const sprite = makeSpriteTexture();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: sprite },
      uScale: { value: POINT_SCALE * renderer.getPixelRatio() },
    },
    vertexShader: POINT_VERTEX,
    fragmentShader: POINT_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const cloud = new THREE.Points(geometry, material);
  scene.add(cloud);

  // 方向参照轴：X(时间) / Y(严重度) / Z(服务)
  const axisGeometry = new THREE.BufferGeometry();
  axisGeometry.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([
        -WORLD, 0, 0, WORLD, 0, 0,
        0, -WORLD, 0, 0, WORLD, 0,
        0, 0, -WORLD, 0, 0, WORLD,
      ]),
      3,
    ),
  );
  const axisColors = new Float32Array(18);
  ['#2d6cdf', '#2d6cdf', '#ff6b6b', '#ff6b6b', '#8b93a1', '#8b93a1'].forEach((hex, i) => {
    const c = new THREE.Color(hex);
    axisColors[i * 3] = c.r;
    axisColors[i * 3 + 1] = c.g;
    axisColors[i * 3 + 2] = c.b;
  });
  axisGeometry.setAttribute('color', new THREE.BufferAttribute(axisColors, 3));
  const axisMaterial = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75 });
  scene.add(new THREE.LineSegments(axisGeometry, axisMaterial));

  // 包围盒：提供空间参照，强化 3D 纵深感
  const boxGeometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(WORLD * 2, WORLD * 2, WORLD * 2));
  const boxMaterial = new THREE.LineBasicMaterial({ color: 0x2a3546, transparent: true, opacity: 0.7 });
  scene.add(new THREE.LineSegments(boxGeometry, boxMaterial));

  const labelGroup = new THREE.Group();
  scene.add(labelGroup);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.75;
  controls.zoomSpeed = 0.85;
  controls.minDistance = 55;
  controls.maxDistance = 720;
  controls.target.set(0, 0, 0);

  const raycaster = new THREE.Raycaster();
  raycaster.params.Points = { threshold: 4 };

  const marquee = document.createElement('div');
  marquee.className = 'nebula-marquee';
  marquee.style.display = 'none';
  container.appendChild(marquee);

  // hover 拾取提示（T502 / FR-021）：直接操作 DOM，不走 React，
  // 免得 pointermove（可达 60+ Hz）触发组件重渲染。
  // 用 textContent + white-space:pre-line 而不是 innerHTML：内容来自日志，不做拼接注入。
  const tooltip = document.createElement('div');
  tooltip.className = 'nebula-tooltip';
  tooltip.style.display = 'none';
  container.appendChild(tooltip);

  let cells: HeatmapData['cells'] = [];
  let services: string[] = [];
  let layout: HeatmapData['layout'] = { start: 0, width: 1, count: 1 };
  let positions = new Float32Array(0);
  let mode: NebulaMode = 'orbit';

  const projected = new THREE.Vector3();

  function clearLabels(): void {
    for (const child of [...labelGroup.children]) labelGroup.remove(child);
  }

  function buildLabels(heatmap: HeatmapData): void {
    clearLabels();
    const end = layout.start + layout.width * layout.count;
    const maxRate = heatmap.maxErrorRate > 0 ? heatmap.maxErrorRate : 1;

    const add = (label: CSS2DObject, x: number, y: number, z: number) => {
      label.position.set(x, y, z);
      labelGroup.add(label);
    };

    add(makeLabel('时间', 'nebula-label-axis'), WORLD * 1.18, 0, 0);
    add(makeLabel('严重度', 'nebula-label-axis'), 0, WORLD * 1.18, 0);
    add(makeLabel('服务', 'nebula-label-axis'), 0, 0, WORLD * 1.18);

    add(makeLabel(formatBucketLabel(layout.start), 'nebula-label-tick'), -WORLD, -6, 0);
    add(makeLabel(formatBucketLabel(end), 'nebula-label-tick'), WORLD, -6, 0);
    add(makeLabel('错误率 0%', 'nebula-label-tick'), 0, -WORLD, 0);
    add(makeLabel(`错误率 ${Math.round(maxRate * 100)}%`, 'nebula-label-tick'), 0, WORLD, 0);

    services.forEach((name, i) => {
      add(makeLabel(name, 'nebula-label-tick'), -WORLD * 1.2, 0, normalize(i, services.length) * WORLD);
    });
  }

  function updatePointScale(): void {
    material.uniforms.uScale.value = POINT_SCALE * renderer.getPixelRatio();
  }

  function resize(): void {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;
    // 尺寸交给 CSS 控制显隐，这里只调后备缓冲与投影矩阵
    renderer.setSize(w, h, false);
    labelRenderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    updatePointScale();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  function setData(heatmap: HeatmapData): void {
    cells = heatmap.cells;
    services = heatmap.services;
    layout = heatmap.layout;

    const n = cells.length;
    positions = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const sizes = new Float32Array(n);
    const maxRate = heatmap.maxErrorRate > 0 ? heatmap.maxErrorRate : 1;

    let maxCount = 1;
    for (let i = 0; i < n; i++) if (cells[i].count > maxCount) maxCount = cells[i].count;
    const logMax = Math.log1p(maxCount);

    const color = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const cell = cells[i];
      const ratio = cell.errorRate / maxRate;
      positions[i * 3] = normalize(cell.bucketIndex, layout.count) * WORLD; // X：时间
      positions[i * 3 + 1] = toSigned(ratio) * WORLD; // Y：严重度（错误率）
      positions[i * 3 + 2] = normalize(cell.serviceIndex, services.length) * WORLD; // Z：服务
      // 点大小按日志量取对数，避免个别大桶压盖其余点
      sizes[i] = 1.5 + 2.0 * (Math.log1p(cell.count) / logMax);
      rampColor(ratio, color);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }

    // 整块替换几何体，避免旧属性在 GPU 侧泄漏
    geometry.dispose();
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.computeBoundingSphere();
    cloud.geometry = geometry;

    buildLabels(heatmap);
    hideTooltip(); // 数据换了，旧提示里的格子可能已不存在
  }

  function setPreset(preset: NebulaPreset): void {
    const d = CAMERA_DISTANCE;
    switch (preset) {
      case 'time': // 沿 +Z 看向原点：横轴=时间(X)，纵轴=严重度(Y)
        camera.position.set(0, 0, d);
        break;
      case 'service': // 俯视角：横轴=时间(X)，纵深=服务(Z)
        camera.position.set(0, d * 0.95, d * 0.32);
        break;
      case 'severity': // 沿 +X：横轴=服务(Z)，纵轴=严重度(Y)
        camera.position.set(d, 0, 0);
        break;
      case 'reset':
      default:
        camera.position.set(d * 0.75, d * 0.6, d * 0.85);
        break;
    }
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    controls.update();
  }

  function setMode(next: NebulaMode): void {
    mode = next;
    // 旋转/平移只在 orbit 模式开放，把左键拖拽让给框选；
    // 滚轮缩放两种模式都保留，全屏时也能拉近拉远（AC-8.4）
    const orbit = next === 'orbit';
    controls.enableRotate = orbit;
    controls.enablePan = orbit;
    controls.enableZoom = true;
    marquee.style.display = 'none';
    hideTooltip();
  }

  function localPoint(event: PointerEvent): { x: number; y: number } {
    const rect = renderer.domElement.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  /** 光标位置 → 命中的聚合点；框选、点选、hover 共用同一套拾取（阈值同上） */
  function hitAt(x: number, y: number): ServiceTimeCell | null {
    const el = renderer.domElement;
    const ndc = new THREE.Vector2((x / el.clientWidth) * 2 - 1, -(y / el.clientHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObject(cloud, false)[0];
    if (!hit || hit.index === undefined) return null;
    return cells[hit.index] ?? null;
  }

  function pick(x: number, y: number): void {
    const cell = hitAt(x, y);
    if (!cell) return;
    // 点选：该聚合点所属「服务 + 时间桶」（AC-8.4）
    onPick({ service: cell.service, from: cell.bucketStart, to: cell.bucketStart + layout.width });
  }

  function hideTooltip(): void {
    tooltip.style.display = 'none';
    renderer.domElement.style.cursor = '';
  }

  /** 悬停：把光标下的聚合点信息贴在容器内（FR-021 / T502） */
  function updateHover(x: number, y: number): void {
    const cell = hitAt(x, y);
    if (!cell) {
      hideTooltip();
      return;
    }
    tooltip.textContent =
      `${cell.service}\n${formatBucketLabel(cell.bucketStart)}\n` +
      `命中 ${cell.count} 条 · 错误率 ${(cell.errorRate * 100).toFixed(1)}%`;
    tooltip.style.display = 'block';
    // 默认跟在光标右下，贴到边缘时往回收，避免被容器裁掉
    const maxLeft = Math.max(0, container.clientWidth - tooltip.offsetWidth - 4);
    const maxTop = Math.max(0, container.clientHeight - tooltip.offsetHeight - 4);
    tooltip.style.left = `${Math.min(x + 12, maxLeft)}px`;
    tooltip.style.top = `${Math.min(y + 12, maxTop)}px`;
    renderer.domElement.style.cursor = 'pointer';
  }

  function boxSelect(x0: number, y0: number, x1: number, y1: number): void {
    const el = renderer.domElement;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);

    let minBucket = Infinity;
    let maxBucket = -Infinity;
    let serviceSum = 0;
    let count = 0;

    for (let i = 0; i < cells.length; i++) {
      projected.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]).project(camera);
      const sx = (projected.x * 0.5 + 0.5) * w;
      const sy = (-projected.y * 0.5 + 0.5) * h;
      if (sx < minX || sx > maxX || sy < minY || sy > maxY) continue;
      const cell = cells[i];
      if (cell.bucketIndex < minBucket) minBucket = cell.bucketIndex;
      if (cell.bucketIndex > maxBucket) maxBucket = cell.bucketIndex;
      serviceSum += cell.serviceIndex;
      count++;
    }
    if (count === 0) return;

    // 服务是单值（spec §5.2），取框内点位的服务中心行，与热力图刷选口径一致
    const serviceIndex = Math.round(serviceSum / count);
    const service = services[serviceIndex];
    if (service === undefined) return;

    onPick({
      service,
      from: layout.start + minBucket * layout.width,
      to: layout.start + (maxBucket + 1) * layout.width,
    });
  }

  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let dragging = false;

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || pointerId !== null) return;
    pointerId = event.pointerId;
    hideTooltip(); // 按下即收起提示，旋转/框选时不残留
    const p = localPoint(event);
    startX = p.x;
    startY = p.y;
    dragging = false;
    if (mode === 'box') renderer.domElement.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent): void {
    // 没按下 = 悬停态：只做 hover 拾取（触屏没有悬停，直接跳过）
    if (pointerId !== event.pointerId) {
      if (event.pointerType === 'touch') return;
      const p = localPoint(event);
      updateHover(p.x, p.y);
      return;
    }
    const p = localPoint(event);
    if (!dragging && Math.hypot(p.x - startX, p.y - startY) > DRAG_THRESHOLD_PX) dragging = true;
    if (!dragging || mode !== 'box') return;
    hideTooltip();
    marquee.style.display = 'block';
    marquee.style.left = `${Math.min(startX, p.x)}px`;
    marquee.style.top = `${Math.min(startY, p.y)}px`;
    marquee.style.width = `${Math.abs(p.x - startX)}px`;
    marquee.style.height = `${Math.abs(p.y - startY)}px`;
  }

  function onPointerLeave(): void {
    hideTooltip();
  }

  function finishPointer(event: PointerEvent): void {
    if (pointerId !== event.pointerId) return;
    pointerId = null;
    const p = localPoint(event);
    const wasDragging = dragging;
    dragging = false;
    marquee.style.display = 'none';
    if (wasDragging && mode === 'box') {
      boxSelect(startX, startY, p.x, p.y);
    } else if (!wasDragging) {
      pick(p.x, p.y);
    }
  }

  function onPointerCancel(event: PointerEvent): void {
    if (pointerId !== event.pointerId) return;
    pointerId = null;
    dragging = false;
    marquee.style.display = 'none';
  }

  const el = renderer.domElement;
  el.addEventListener('pointerdown', onPointerDown);
  el.addEventListener('pointermove', onPointerMove);
  el.addEventListener('pointerup', finishPointer);
  el.addEventListener('pointercancel', onPointerCancel);
  el.addEventListener('pointerleave', onPointerLeave);

  resize();
  setPreset('reset');

  let rafId = requestAnimationFrame(function animate(): void {
    rafId = requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
    labelRenderer.render(scene, camera);
  });

  function dispose(): void {
    cancelAnimationFrame(rafId);
    observer.disconnect();
    el.removeEventListener('pointerdown', onPointerDown);
    el.removeEventListener('pointermove', onPointerMove);
    el.removeEventListener('pointerup', finishPointer);
    el.removeEventListener('pointercancel', onPointerCancel);
    el.removeEventListener('pointerleave', onPointerLeave);
    controls.dispose();
    clearLabels();
    geometry.dispose();
    material.dispose();
    sprite.dispose();
    axisGeometry.dispose();
    axisMaterial.dispose();
    boxGeometry.dispose();
    boxMaterial.dispose();
    renderer.dispose();
    el.remove();
    labelRenderer.domElement.remove();
    marquee.remove();
    tooltip.remove();
  }

  return { setData, setPreset, setMode, dispose };
}
