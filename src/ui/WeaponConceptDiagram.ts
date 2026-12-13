import * as THREE from 'three';
import type { MissileLoadoutKey } from '../systems/WeaponSystem';

const CYCLE_SEC = 3.1;
const DOME_RADIUS = 28;

interface TargetNode {
  markerMesh: THREE.Object3D;
  cross: THREE.Group;
  crossMats: THREE.MeshBasicMaterial[];
  hitTime: number;
}

interface MissilePath {
  curve: THREE.Curve<THREE.Vector3>;
  tube: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  arrowHead: THREE.Mesh;
  arrowMat: THREE.MeshBasicMaterial;
  totalIndices: number;
  startAt: number;
  arriveAt: number;
}

/**
 * Ace Combat 7 Weapon Concept 3D Visualizer with true low-angle dramatic perspective:
 * - PerspectiveCamera (FOV 40°, ~20° low elevation): small fighter high in back-right,
 *   large foreground target & '+' cross in front-left, trails naturally thickening as they approach viewer.
 * - Curved spherical dotted dome occupying the lower half.
 * - Authentic pylon-drop "knee" curve on every launch (missiles drop vertically under the aircraft
 *   before snapping forward toward air targets, or break ~80° straight down onto ground targets for 4AGM).
 */
export class WeaponConceptDiagram {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly dynamicGroup = new THREE.Group();

  private readonly jetMesh: THREE.Group;
  private readonly jetMats: THREE.MeshBasicMaterial[] = [];
  private jetCurve!: THREE.LineCurve3;
  private jetTrail: THREE.Mesh | null = null;
  private jetTrailMat: THREE.MeshBasicMaterial | null = null;
  private jetTrailIndices = 0;

  private targets: TargetNode[] = [];
  private paths: MissilePath[] = [];

  private weaponType: MissileLoadoutKey = 'MSL';
  private rafId: number | null = null;
  private active = false;
  private startTime = 0;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpTan = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pixelRatio);
    const w = canvas.width || 360;
    const h = canvas.height || 175;
    this.renderer.setSize(w, h, false);

    this.scene = new THREE.Scene();

    // Low-angle dramatic perspective camera with comfortable headroom for the top-right fighter icon
    const aspect = w / Math.max(1, h);
    this.camera = new THREE.PerspectiveCamera(40, aspect, 0.5, 300);
    this.camera.position.set(14, 22, 48);
    this.camera.lookAt(-1.5, 8.2, 0);

    // Curved spherical dotted dome in lower half
    this.scene.add(createCurvedDottedDome(pixelRatio));

    // Crisp white outlined fighter icon
    this.jetMesh = createOutlinedJet(this.jetMats);
    this.scene.add(this.jetMesh);

    this.scene.add(this.dynamicGroup);
    this.rebuildScenario();
  }

  public setWeaponType(weaponType: MissileLoadoutKey): void {
    if (this.weaponType !== weaponType) {
      this.weaponType = weaponType;
      this.startTime = performance.now();
      this.rebuildScenario();
    }
  }

  public start(weaponType?: MissileLoadoutKey): void {
    if (weaponType && weaponType !== this.weaponType) {
      this.weaponType = weaponType;
      this.rebuildScenario();
    }
    this.active = true;
    this.startTime = performance.now();
    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  public stop(): void {
    this.active = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private clearDynamic(): void {
    this.dynamicGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
    this.dynamicGroup.clear();
    this.targets = [];
    this.paths = [];
    this.jetTrail = null;
    this.jetTrailMat = null;
  }

  private rebuildScenario(): void {
    this.clearDynamic();

    const isSurface = this.weaponType === '4AGM';

    if (isSurface) {
      // 4AGM (Reference image 2): High fighter flies right -> left leaving a crisp straight vector line
      this.jetCurve = new THREE.LineCurve3(
        new THREE.Vector3(20, 19.5, -13),
        new THREE.Vector3(-21, 15.0, 4)
      );
      const trailGeom = new THREE.TubeGeometry(this.jetCurve, 40, 0.26, 4, false);
      this.jetTrailIndices = trailGeom.index ? trailGeom.index.count : 0;
      trailGeom.setDrawRange(0, 0);
      this.jetTrailMat = createGlowMat(0.95);
      this.jetTrail = new THREE.Mesh(trailGeom, this.jetTrailMat);
      this.dynamicGroup.add(this.jetTrail);
    } else {
      // MSL / 2AAM / 4AAM (Reference images 3 & 4): Crisp fighter high in back-right with subtle drift
      // (stays anchored above the launch point so the missile line never pokes behind/above the tail)
      this.jetCurve = new THREE.LineCurve3(
        new THREE.Vector3(18.5, 18.6, -15.5),
        new THREE.Vector3(16.8, 18.3, -14.8)
      );
    }

    const arrowGeomTemplate = new THREE.ConeGeometry(1.15, 3.2, 3);
    arrowGeomTemplate.rotateX(Math.PI / 2);

    // Target world positions tuned for dramatic foreground perspective over the dotted dome
    const specs: THREE.Vector3[] =
      this.weaponType === 'MSL'
        ? [new THREE.Vector3(-12, 4.5, 13)]
        : this.weaponType === '2AAM'
          ? [
              new THREE.Vector3(-15, 7.0, 4),
              new THREE.Vector3(-6, 3.8, 15),
            ]
          : this.weaponType === '4AAM'
            ? [
                new THREE.Vector3(-17, 8.5, -2),
                new THREE.Vector3(-14, 5.5, 7),
                new THREE.Vector3(-6, 3.8, 14),
                new THREE.Vector3(4, 3.5, 14),
              ]
            : [
                // 4AGM: 4 staggered ground targets across the curved dome (matching Reference image 2)
                new THREE.Vector3(-12, 0.9, 1),
                new THREE.Vector3(-6, 1.3, 6),
                new THREE.Vector3(2, 1.1, 10),
                new THREE.Vector3(12, 0.2, 12),
              ];

    specs.forEach((targetPt, idx) => {
      // Pre-impact target marker
      let markerMesh: THREE.Object3D;
      if (isSurface) {
        const box = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.BoxGeometry(3.8, 2.0, 2.8)),
          new THREE.LineBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.92,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        box.position.set(targetPt.x, targetPt.y + 1.1, targetPt.z);
        box.rotation.y = 0.35;
        markerMesh = box;
      } else {
        const delta = new THREE.Mesh(createDeltaArrowGeometry(), createGlowMat(0.98));
        delta.position.copy(targetPt);
        delta.scale.setScalar(this.weaponType === 'MSL' ? 1.35 : 0.92);
        delta.rotation.y = -Math.PI * 0.68;
        markerMesh = delta;
      }
      this.dynamicGroup.add(markerMesh);

      // Large crisp white '+' cross on impact
      const crossMats: THREE.MeshBasicMaterial[] = [];
      const cross = createCross(crossMats, this.weaponType === 'MSL' ? 1.35 : 0.95);
      cross.position.copy(targetPt);
      cross.visible = isSurface;
      this.dynamicGroup.add(cross);

      const launchAt = isSurface ? 0.12 + idx * 0.04 : 0.12;
      const arriveAt = launchAt + 0.44;
      this.targets.push({ markerMesh, cross, crossMats, hitTime: arriveAt });

      const launchPt = this.jetCurve.getPointAt(isSurface ? 0.06 : 0.14).clone();
      if (!isSurface) {
        // Originate cleanly underneath the aircraft belly so the white trail never pokes above the tail
        launchPt.y -= 0.75;
      }

      let curve: THREE.Curve<THREE.Vector3>;

      if (this.weaponType === 'MSL') {
        // Exact Reference images 3 & 4: single smooth concave sweep (pylon drop -> direct glide into target)
        // Convex CubicBezier control polygon guarantees ZERO S-bend / double-movement hump
        const p1 = new THREE.Vector3(launchPt.x - 0.9, launchPt.y - 7.0, launchPt.z + 1.8);
        const p2 = new THREE.Vector3().lerpVectors(p1, targetPt, 0.36);
        curve = new THREE.CubicBezierCurve3(launchPt, p1, p2, targetPt);
      } else if (isSurface) {
        // Exact Reference image 2: straight fan outward from upper-right launch point -> crisp ~80° vertical dive onto each '+'
        const breakPt = new THREE.Vector3(targetPt.x, 12.2 + (3 - idx) * 1.2, targetPt.z - 1.6);
        const midApproach = new THREE.Vector3().lerpVectors(launchPt, breakPt, 0.52);
        const divePt = new THREE.Vector3(targetPt.x, 5.2, targetPt.z - 0.4);
        curve = new THREE.CatmullRomCurve3(
          [launchPt, midApproach, breakPt, divePt, targetPt],
          false,
          'centripetal',
          0.35
        );
      } else {
        // 2AAM / 4AAM: single smooth monotonic drop & fan directly into each air target (zero S-wave!)
        const spread = idx - (specs.length - 1) / 2;
        const p1 = new THREE.Vector3(
          launchPt.x - 1.2,
          THREE.MathUtils.lerp(launchPt.y, targetPt.y, 0.56),
          launchPt.z + 2.2 + spread * 1.4
        );
        const p2 = new THREE.Vector3().lerpVectors(p1, targetPt, 0.42);
        p2.z += spread * 1.2;
        curve = new THREE.CubicBezierCurve3(launchPt, p1, p2, targetPt);
      }

      const tubeGeom = new THREE.TubeGeometry(curve, 56, 0.34, 6, false);
      const totalIndices = tubeGeom.index ? tubeGeom.index.count : 0;
      tubeGeom.setDrawRange(0, 0);
      const mat = createGlowMat(0.98);
      const tube = new THREE.Mesh(tubeGeom, mat);
      this.dynamicGroup.add(tube);

      const arrowMat = createGlowMat(0.98);
      const arrowHead = new THREE.Mesh(arrowGeomTemplate.clone(), arrowMat);
      arrowHead.visible = false;
      this.dynamicGroup.add(arrowHead);

      this.paths.push({ curve, tube, mat, arrowHead, arrowMat, totalIndices, startAt: launchAt, arriveAt });
    });

    arrowGeomTemplate.dispose();
  }

  private readonly loop = (now: number): void => {
    if (!this.active) return;
    this.rafId = requestAnimationFrame(this.loop);

    const elapsed = (now - this.startTime) * 0.001;
    const cycle = (elapsed % CYCLE_SEC) / CYCLE_SEC;
    const fade = cycle > 0.85 ? Math.max(0, 1 - (cycle - 0.85) / 0.15) : 1.0;

    // 1. Jet motion (slight bank toward viewer so the white fighter silhouette reads crisply)
    const jetT = Math.min(1, cycle / 0.84);
    this.jetCurve.getPointAt(jetT, this.tmpPos);
    this.jetCurve.getTangentAt(jetT, this.tmpTan);
    this.jetMesh.position.copy(this.tmpPos);
    this.tmpLook.copy(this.tmpPos).add(this.tmpTan);
    this.jetMesh.lookAt(this.tmpLook);
    this.jetMesh.rotateZ(-0.34);
    for (const m of this.jetMats) m.opacity = fade;

    if (this.jetTrail && this.jetTrailMat) {
      (this.jetTrail.geometry as THREE.TubeGeometry).setDrawRange(0, Math.floor(this.jetTrailIndices * jetT));
      this.jetTrailMat.opacity = 0.94 * fade;
    }

    // 2. Grow missile trajectories & leading arrowheads
    for (const p of this.paths) {
      const g = p.tube.geometry as THREE.TubeGeometry;
      if (cycle < p.startAt) {
        g.setDrawRange(0, 0);
        p.arrowHead.visible = false;
        continue;
      }
      const u = THREE.MathUtils.clamp((cycle - p.startAt) / (p.arriveAt - p.startAt), 0, 1);
      g.setDrawRange(0, Math.floor(p.totalIndices * u));
      p.mat.opacity = 0.98 * fade;

      const headU = Math.max(0.03, Math.min(0.96, u));
      p.curve.getPointAt(headU, this.tmpPos);
      p.curve.getTangentAt(headU, this.tmpTan);
      p.arrowHead.position.copy(this.tmpPos);
      this.tmpLook.copy(this.tmpPos).add(this.tmpTan);
      p.arrowHead.lookAt(this.tmpLook);
      p.arrowHead.visible = u > 0.06;
      p.arrowMat.opacity = 0.98 * fade;
    }

    // 3. Targets snap cleanly into bright '+' crosses on impact
    const isSurface = this.weaponType === '4AGM';
    for (const t of this.targets) {
      const hit = cycle >= t.hitTime;
      if (hit) {
        const since = (cycle - t.hitTime) / Math.max(0.01, 1 - t.hitTime);
        t.markerMesh.visible = false;
        t.cross.visible = true;
        t.cross.scale.setScalar(Math.min(1.15, 0.72 + since * 2.2));
        for (const m of t.crossMats) m.opacity = fade;
      } else {
        t.markerMesh.visible = true;
        t.cross.visible = isSurface;
        if (isSurface) {
          t.cross.scale.setScalar(0.8);
          for (const m of t.crossMats) m.opacity = 0.35 * fade;
        }
      }
    }

    this.renderer.render(this.scene, this.camera);
  };
}

function createGlowMat(opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Curved spherical dotted dome (Perspective-scaled points fading smoothly at the rim).
 */
function createCurvedDottedDome(pixelRatio: number): THREE.Points {
  const positions: number[] = [];
  const step = 2.4;
  for (let x = -DOME_RADIUS; x <= DOME_RADIUS; x += step) {
    for (let z = -DOME_RADIUS; z <= DOME_RADIUS; z += step) {
      const r = Math.hypot(x, z);
      if (r <= DOME_RADIUS) {
        const y = 1.6 - ((r * r) / (DOME_RADIUS * DOME_RADIUS)) * 6.2;
        positions.push(x, y, z);
      }
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uScale: { value: 95.0 * pixelRatio },
      uRadius: { value: DOME_RADIUS },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uScale;
      uniform float uRadius;
      varying float vAlpha;
      void main() {
        float r = length(position.xz);
        vAlpha = (1.0 - smoothstep(uRadius * 0.42, uRadius, r)) * 0.72;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(uScale / max(10.0, -mvPos.z), 1.2, 3.6);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        gl_FragColor = vec4(1.0, 1.0, 1.0, vAlpha * (1.0 - d * 1.3));
      }
    `,
  });
  return new THREE.Points(geom, mat);
}

function createDeltaArrowGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 4.4);
  shape.lineTo(-3.0, -2.8);
  shape.lineTo(0, -1.2);
  shape.lineTo(3.0, -2.8);
  shape.closePath();
  const geom = new THREE.ShapeGeometry(shape);
  geom.rotateX(-Math.PI / 2);
  return geom;
}

function createOutlinedJet(matsOut: THREE.MeshBasicMaterial[]): THREE.Group {
  const outer = new THREE.Shape();
  outer.moveTo(0, 5.2);
  outer.lineTo(-3.6, -3.1);
  outer.lineTo(0, -1.4);
  outer.lineTo(3.6, -3.1);
  outer.closePath();

  const hole = new THREE.Path();
  hole.moveTo(0, 2.5);
  hole.lineTo(1.75, -1.6);
  hole.lineTo(0, -0.45);
  hole.lineTo(-1.75, -1.6);
  hole.closePath();
  outer.holes.push(hole);

  const geom = new THREE.ShapeGeometry(outer);
  geom.rotateX(Math.PI / 2);
  const mat = createGlowMat(1);
  matsOut.push(mat);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geom, mat));
  return group;
}

function createCross(matsOut: THREE.MeshBasicMaterial[], scale = 1.0): THREE.Group {
  const group = new THREE.Group();
  const armLen = 6.2 * scale;
  const armW = 1.15 * scale;
  const m1 = createGlowMat(0.98);
  const m2 = createGlowMat(0.98);
  matsOut.push(m1, m2);
  const barH = new THREE.Mesh(new THREE.PlaneGeometry(armLen, armW).rotateX(-Math.PI / 2), m1);
  const barV = new THREE.Mesh(new THREE.PlaneGeometry(armW, armLen).rotateX(-Math.PI / 2), m2);
  group.add(barH, barV);
  group.rotation.y = 0.25;
  return group;
}
