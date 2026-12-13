import type { MissionId } from '../systems/MissionManager';

export interface MissionBriefingMeta {
  code: string;
  operationName: string;
  subtitle: string;
  objective: string;
  skyConditions: string;
  areaCoords: string;
  airCount: number;
  groundCount: number;
  navalCount: number;
  terrainMode: 'valley' | 'ocean';
  targets: Array<{ x: number; z: number; label: string; kind: 'air' | 'ground' | 'naval' }>;
}

export const MISSION_BRIEFING_DATA: Record<MissionId, MissionBriefingMeta> = {
  mission_01: {
    code: 'MISSION 01',
    operationName: 'OPERATION FIRST LIGHT',
    subtitle: 'Operation First Light',
    objective: 'Neutralize valley airbase defenses, intercept inbound fighters, and destroy heavy bomber ALPHA-1.',
    skyConditions: 'CLEAR MORNING // VISIBILITY 18 KM // LIGHT CUMULUS',
    areaCoords: '34°18\'12"N  118°24\'05"W',
    airCount: 5,
    groundCount: 10,
    navalCount: 0,
    terrainMode: 'valley',
    targets: [
      { x: -0.25, z: -0.1, label: 'SAM-1', kind: 'ground' },
      { x: 0.22, z: -0.18, label: 'RADAR', kind: 'ground' },
      { x: 0.0, z: -0.35, label: 'AIRBASE', kind: 'ground' },
      { x: -0.4, z: -0.58, label: 'BANDITS', kind: 'air' },
      { x: 0.35, z: -0.68, label: 'ALPHA-1', kind: 'air' },
    ],
  },
  mission_02: {
    code: 'MISSION 02',
    operationName: 'OPERATION IRON TIDE',
    subtitle: 'Operation Iron Tide',
    objective: 'Sink enemy naval supply convoy, clear cloud-layer interceptors, and destroy flagship carrier CVN-01 LEVIATHAN.',
    skyConditions: 'LATE AFTERNOON // CLOUD DECK 900-1400M // SEA SKIM <60M',
    areaCoords: '12°42\'50"S  041°15\'22"W',
    airCount: 4,
    groundCount: 0,
    navalCount: 8,
    terrainMode: 'ocean',
    targets: [
      { x: -0.32, z: 0.12, label: 'CARGO CONVOY', kind: 'naval' },
      { x: 0.18, z: 0.08, label: 'FRIGATES', kind: 'naval' },
      { x: -0.22, z: -0.45, label: 'VIPER SQN', kind: 'air' },
      { x: 0.25, z: -0.62, label: 'CVN-01 LEVIATHAN', kind: 'naval' },
    ],
  },
  dev_sandbox: {
    code: 'DEV TEST',
    operationName: 'VALLEY SKIRMISH',
    subtitle: 'Valley Skirmish (Dev Sandbox)',
    objective: 'Open combat sandbox with simultaneous air and ground targets for flight and weapons testing.',
    skyConditions: 'CLEAR DAY // UNRESTRICTED AIRSPACE',
    areaCoords: '00°00\'00"N  000°00\'00"E',
    airCount: 4,
    groundCount: 6,
    navalCount: 0,
    terrainMode: 'valley',
    targets: [
      { x: -0.2, z: -0.2, label: 'GROUND TGT', kind: 'ground' },
      { x: 0.28, z: -0.35, label: 'CAP AIR', kind: 'air' },
    ],
  },
};

/**
 * Renders an Ace Combat 7-inspired 3D perspective topographic wireframe briefing map
 * onto a 2D canvas with cyan grid lines, elevation contour ridges, animated HORIZON route,
 * and pulsing red hostile target markers.
 */
export class BriefingRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private rafId: number | null = null;
  private active = false;
  private missionId: MissionId = 'mission_01';
  private startTime = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for BriefingRenderer');
    this.ctx = ctx;
  }

  public start(missionId: MissionId): void {
    this.missionId = missionId;
    this.active = true;
    this.startTime = performance.now();
    this.resize();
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

  public resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(240, this.canvas.clientHeight || window.innerHeight);
    if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private sampleElevation(nx: number, nz: number, mode: 'valley' | 'ocean'): number {
    if (mode === 'ocean') {
      // Flat ocean with 3 distinct volcanic rocky islets rising upward
      const i1 = Math.exp(-((nx + 0.52) ** 2 + (nz - 0.34) ** 2) * 26) * 0.22;
      const i2 = Math.exp(-((nx - 0.56) ** 2 + (nz + 0.04) ** 2) * 24) * 0.25;
      const i3 = Math.exp(-((nx + 0.4) ** 2 + (nz + 0.52) ** 2) * 28) * 0.2;
      return i1 + i2 + i3;
    }
    // Distinct convex mountain peaks framing the central valley (reads unambiguously right-side up!)
    const westPeak1 = Math.exp(-((nx + 0.72) ** 2 + (nz + 0.1) ** 2) * 8.5) * 0.34;
    const westPeak2 = Math.exp(-((nx + 0.65) ** 2 + (nz - 0.5) ** 2) * 10.0) * 0.26;
    const eastPeak1 = Math.exp(-((nx - 0.74) ** 2 + (nz + 0.18) ** 2) * 8.0) * 0.36;
    const eastPeak2 = Math.exp(-((nx - 0.62) ** 2 + (nz - 0.45) ** 2) * 11.0) * 0.24;
    const northRidge = Math.exp(-((nx * 0.55) ** 2 + (nz + 0.78) ** 2) * 7.5) * 0.32;
    return westPeak1 + westPeak2 + eastPeak1 + eastPeak2 + northRidge;
  }

  private project(
    x: number,
    y: number,
    z: number,
    yaw: number,
    w: number,
    h: number
  ): { sx: number; sy: number; scale: number } {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const rx = x * cosY - z * sinY;
    const rz = x * sinY + z * cosY;

    // Clean top-down 3/4 tactical map perspective:
    // South (rz > 0) is CLOSER to camera (smaller pz -> wider at bottom of screen)
    // North (rz < 0) is FARTHER from camera (larger pz -> converges toward horizon at top)
    const pitch = 0.72;
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const camDist = 3.1;
    const py = y * cosP - rz * sinP;
    const pz = -y * sinP - rz * cosP + camDist;

    const fov = Math.min(w, h) * 1.18;
    const scale = fov / Math.max(0.6, pz);
    return {
      sx: w * 0.5 + rx * scale,
      sy: h * 0.56 - py * scale,
      scale,
    };
  }

  private readonly loop = (now: number): void => {
    if (!this.active) return;
    this.rafId = requestAnimationFrame(this.loop);

    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const ctx = this.ctx;
    const t = (now - this.startTime) * 0.001;
    const meta = MISSION_BRIEFING_DATA[this.missionId];

    // Deep AC7 tactical navy background
    ctx.fillStyle = '#040B14';
    ctx.fillRect(0, 0, w, h);

    // Subtle radial cyan ambient glow behind the 3D topo map
    const rad = ctx.createRadialGradient(w * 0.5, h * 0.52, 20, w * 0.5, h * 0.52, Math.max(w, h) * 0.55);
    rad.addColorStop(0, 'rgba(18, 86, 128, 0.24)');
    rad.addColorStop(0.6, 'rgba(7, 30, 52, 0.12)');
    rad.addColorStop(1, 'rgba(4, 11, 20, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);

    const yaw = Math.sin(t * 0.16) * 0.28;
    const gridN = 26;

    // 1. Base ground grid (flat reference plane y = 0)
    ctx.strokeStyle = 'rgba(14, 72, 108, 0.42)';
    ctx.lineWidth = 1;
    for (let i = -gridN / 2; i <= gridN / 2; i += 2) {
      const f = i / (gridN / 2);
      const a = this.project(f * 1.15, 0, -1.15, yaw, w, h);
      const b = this.project(f * 1.15, 0, 1.15, yaw, w, h);
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();

      const c = this.project(-1.15, 0, f * 1.15, yaw, w, h);
      const d = this.project(1.15, 0, f * 1.15, yaw, w, h);
      ctx.beginPath();
      ctx.moveTo(c.sx, c.sy);
      ctx.lineTo(d.sx, d.sy);
      ctx.stroke();
    }

    // 2. 3D Topographic Wireframe Terrain / Contour Mesh
    for (let iz = 0; iz <= gridN; iz++) {
      const nz = (iz / gridN) * 2 - 1;
      ctx.beginPath();
      for (let ix = 0; ix <= gridN; ix++) {
        const nx = (ix / gridN) * 2 - 1;
        const elev = this.sampleElevation(nx, nz, meta.terrainMode);
        const p = this.project(nx * 1.05, elev, nz * 1.05, yaw, w, h);
        if (ix === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.strokeStyle =
        meta.terrainMode === 'ocean'
          ? 'rgba(56, 214, 255, 0.22)'
          : 'rgba(56, 214, 255, 0.34)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    for (let ix = 0; ix <= gridN; ix += 2) {
      const nx = (ix / gridN) * 2 - 1;
      ctx.beginPath();
      for (let iz = 0; iz <= gridN; iz++) {
        const nz = (iz / gridN) * 2 - 1;
        const elev = this.sampleElevation(nx, nz, meta.terrainMode);
        const p = this.project(nx * 1.05, elev, nz * 1.05, yaw, w, h);
        if (iz === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.strokeStyle = 'rgba(28, 130, 175, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 3. Player Ingress Vector Route (HORIZON -> Combat Sector)
    const routePts = [
      { x: 0.0, y: 0.16, z: 0.88 },
      { x: -0.06, y: 0.18, z: 0.35 },
      { x: 0.04, y: 0.2, z: -0.15 },
      { x: 0.0, y: 0.22, z: -0.58 },
    ];
    ctx.save();
    ctx.strokeStyle = '#38D6FF';
    ctx.lineWidth = 2.2;
    ctx.shadowColor = '#38D6FF';
    ctx.shadowBlur = 10;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -t * 36;
    ctx.beginPath();
    routePts.forEach((pt, idx) => {
      const p = this.project(pt.x, pt.y, pt.z, yaw, w, h);
      if (idx === 0) ctx.moveTo(p.sx, p.sy);
      else ctx.lineTo(p.sx, p.sy);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // Player HORIZON icon at ingress point
    const startP = this.project(routePts[0].x, routePts[0].y, routePts[0].z, yaw, w, h);
    ctx.fillStyle = '#E8F9FF';
    ctx.beginPath();
    ctx.moveTo(startP.sx, startP.sy - 10);
    ctx.lineTo(startP.sx + 7, startP.sy + 7);
    ctx.lineTo(startP.sx, startP.sy + 3);
    ctx.lineTo(startP.sx - 7, startP.sy + 7);
    ctx.closePath();
    ctx.fill();

    ctx.font = '600 11px "Share Tech Mono", monospace';
    ctx.fillStyle = '#7CE8FF';
    ctx.fillText('HORIZON 1', startP.sx + 12, startP.sy + 4);
    ctx.restore();

    // 4. Pulsing Red Hostile Target Markers
    const pulse = 0.65 + 0.35 * Math.sin(t * 4.2);
    for (const tgt of meta.targets) {
      const groundElev = this.sampleElevation(tgt.x, tgt.z, meta.terrainMode);
      const yPos = tgt.kind === 'air' ? groundElev + 0.26 : groundElev + 0.03;
      const p = this.project(tgt.x, yPos, tgt.z, yaw, w, h);
      const baseP = this.project(tgt.x, groundElev, tgt.z, yaw, w, h);

      // Vertical drop-stem for air targets
      if (tgt.kind === 'air') {
        ctx.strokeStyle = 'rgba(255, 62, 88, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(baseP.sx, baseP.sy);
        ctx.lineTo(p.sx, p.sy);
        ctx.stroke();
      }

      ctx.save();
      ctx.strokeStyle = `rgba(255, 58, 84, ${pulse})`;
      ctx.fillStyle = 'rgba(255, 46, 74, 0.22)';
      ctx.lineWidth = 1.6;
      ctx.shadowColor = '#FF2E4D';
      ctx.shadowBlur = 10;

      if (tgt.kind === 'air') {
        // Red square bracket
        ctx.strokeRect(p.sx - 7, p.sy - 7, 14, 14);
        ctx.fillRect(p.sx - 7, p.sy - 7, 14, 14);
      } else {
        // Red diamond for ground / naval targets
        ctx.beginPath();
        ctx.moveTo(p.sx, p.sy - 8);
        ctx.lineTo(p.sx + 8, p.sy);
        ctx.lineTo(p.sx, p.sy + 8);
        ctx.lineTo(p.sx - 8, p.sy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      ctx.shadowBlur = 4;
      ctx.font = '600 11px "Share Tech Mono", monospace';
      ctx.fillStyle = '#FF7A8C';
      ctx.fillText(tgt.label, p.sx + 12, p.sy + 4);
      ctx.restore();
    }
  };
}
