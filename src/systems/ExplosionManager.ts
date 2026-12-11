import * as THREE from 'three';

interface SpriteParticle {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  gravity: number;
  drag: number;
  spin: number;
  baseOpacity: number;
  kind: 'flash' | 'fire' | 'smoke' | 'splash';
  active: boolean;
}

interface DebrisPiece {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  smokeTimer: number;
  active: boolean;
}

interface ScheduledExplosion {
  position: THREE.Vector3;
  scale: number;
  delay: number;
  onTrigger?: () => void;
}

const COLOR_FIRE_HOT = new THREE.Color('#FFE680');
const COLOR_FIRE_MID = new THREE.Color('#FF5500');
const COLOR_FIRE_COOL = new THREE.Color('#3A0800');
const COLOR_SMOKE = new THREE.Color('#1C1C20');
const COLOR_SPLASH = new THREE.Color('#DCECF5');
const COLOR_FLASH = new THREE.Color('#FFF8D6');

export class ExplosionManager {
  private readonly scene: THREE.Scene;
  private readonly cloudTexture: THREE.CanvasTexture;
  private readonly sprites: SpriteParticle[] = [];
  private readonly debris: DebrisPiece[] = [];
  private readonly scheduled: ScheduledExplosion[] = [];
  private readonly flashLights: Array<{
    light: THREE.PointLight;
    life: number;
    maxLife: number;
    baseIntensity: number;
  }> = [];

  private isOceanEnvironment = false;
  private shakeStrength = 0;
  private readonly tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.cloudTexture = createOrganicCloudTexture();
    this.initPools();
  }

  public setOceanEnvironment(isOcean: boolean): void {
    this.isOceanEnvironment = isOcean;
  }

  private initPools(): void {
    // 3 reusable dynamic orange PointLights so simultaneous blasts illuminate nearby hulls/terrain
    for (let i = 0; i < 3; i++) {
      const light = new THREE.PointLight(0xff8428, 0, 620, 1.45);
      this.scene.add(light);
      this.flashLights.push({ light, life: 0, maxLife: 0.25, baseIntensity: 14 });
    }

    // Pooled textured sprites (flash + fire + volumetric smoke + water splash + wreck smoke)
    for (let i = 0; i < 260; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.cloudTexture,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.sprites.push({
        sprite,
        mat,
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        startScale: 1,
        endScale: 10,
        gravity: 0,
        drag: 1,
        spin: 0,
        baseOpacity: 1,
        kind: 'smoke',
        active: false,
      });
    }

    // Pooled metallic debris plates (thin dark BoxGeometry spinning on all 3 axes)
    const debrisGeom = new THREE.BoxGeometry(1.75, 0.22, 1.05);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x222428,
      roughness: 0.72,
      metalness: 0.55,
    });
    for (let i = 0; i < 90; i++) {
      const mesh = new THREE.Mesh(debrisGeom, debrisMat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.debris.push({
        mesh,
        velocity: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        life: 0,
        maxLife: 1.8,
        smokeTimer: 0,
        active: false,
      });
    }
  }

  private acquireSprite(): SpriteParticle | null {
    for (const p of this.sprites) {
      if (!p.active) return p;
    }
    // Recycle oldest smoke sprite if pool is saturated
    let oldest: SpriteParticle | null = null;
    for (const p of this.sprites) {
      if (!oldest || p.life / p.maxLife > oldest.life / oldest.maxLife) {
        oldest = p;
      }
    }
    return oldest;
  }

  private acquireDebris(): DebrisPiece | null {
    for (const d of this.debris) {
      if (!d.active) return d;
    }
    return null;
  }

  /**
   * Spawns a full multi-layer Ace Combat-style explosion:
   * - Additive flash (0.12s) + orange PointLight (0.25s)
   * - 8 expanding fragmented fire sprites (#FFE680 -> #FF5500 -> #3A0800 in 0.6s)
   * - 12 rising volumetric charcoal smoke sprites (#1C1C20 in 2.2s)
   * - 10 tumbling metallic debris plates with gravity & micro-smoke trails
   * - Vertical white water-splash plume when position.y < 25 over ocean
   */
  public spawnExplosion(
    position: THREE.Vector3,
    scale = 1.0,
    cameraPos?: THREE.Vector3
  ): void {
    // 1. Additive bright flash (0.12s)
    const flash = this.acquireSprite();
    if (flash) {
      flash.active = true;
      flash.kind = 'flash';
      flash.life = 0;
      flash.maxLife = 0.12;
      flash.startScale = 10 * scale;
      flash.endScale = 36 * scale;
      flash.gravity = 0;
      flash.drag = 0;
      flash.spin = 0;
      flash.baseOpacity = 0.98;
      flash.velocity.set(0, 0, 0);
      flash.mat.blending = THREE.AdditiveBlending;
      flash.mat.color.copy(COLOR_FLASH);
      flash.mat.opacity = flash.baseOpacity;
      flash.mat.rotation = Math.random() * Math.PI * 2;
      flash.sprite.position.copy(position);
      flash.sprite.scale.setScalar(flash.startScale);
      flash.sprite.visible = true;
    }

    // Dynamic orange PointLight (intensity: 14 * scale, decays in 0.25s)
    let chosenLight = this.flashLights[0];
    for (const fl of this.flashLights) {
      if (fl.life <= 0) {
        chosenLight = fl;
        break;
      }
      if (fl.life < chosenLight.life) chosenLight = fl;
    }
    chosenLight.light.position.copy(position);
    chosenLight.baseIntensity = 14 * scale;
    chosenLight.light.intensity = chosenLight.baseIntensity;
    chosenLight.light.distance = 520 * Math.max(0.8, scale);
    chosenLight.maxLife = 0.25;
    chosenLight.life = 0.25;

    // 2. Fragmented Fire (8 sprites: #FFE680 -> #FF5500 -> #3A0800 over 0.6s)
    for (let i = 0; i < 8; i++) {
      const p = this.acquireSprite();
      if (!p) break;
      p.active = true;
      p.kind = 'fire';
      p.life = 0;
      p.maxLife = 0.52 + Math.random() * 0.16;
      p.startScale = (7 + Math.random() * 5) * scale;
      p.endScale = (24 + Math.random() * 14) * scale;
      p.gravity = -6;
      p.drag = 2.6;
      p.spin = (Math.random() - 0.5) * 2.2;
      p.baseOpacity = 0.92;
      p.velocity
        .set(Math.random() - 0.5, (Math.random() - 0.35) * 0.9, Math.random() - 0.5)
        .normalize()
        .multiplyScalar((18 + Math.random() * 26) * scale);
      p.mat.blending = THREE.NormalBlending;
      p.mat.color.copy(COLOR_FIRE_HOT);
      p.mat.opacity = p.baseOpacity;
      p.mat.rotation = Math.random() * Math.PI * 2;
      p.sprite.position.copy(position).addScaledVector(p.velocity, 0.05);
      p.sprite.scale.setScalar(p.startScale);
      p.sprite.visible = true;
    }

    // 3. Volumetric Charcoal Smoke (12 sprites: #1C1C20 rising slowly & fading over 2.2s)
    for (let i = 0; i < 12; i++) {
      const p = this.acquireSprite();
      if (!p) break;
      p.active = true;
      p.kind = 'smoke';
      p.life = 0;
      p.maxLife = 1.9 + Math.random() * 0.55;
      p.startScale = (9 + Math.random() * 6) * scale;
      p.endScale = (34 + Math.random() * 22) * scale;
      p.gravity = -7.5; // buoyant upward drift
      p.drag = 1.45;
      p.spin = (Math.random() - 0.5) * 0.7;
      p.baseOpacity = 0.72;
      p.velocity
        .set(Math.random() - 0.5, 0.25 + Math.random() * 0.65, Math.random() - 0.5)
        .normalize()
        .multiplyScalar((10 + Math.random() * 18) * scale);
      p.mat.blending = THREE.NormalBlending;
      p.mat.color.copy(COLOR_SMOKE);
      p.mat.opacity = p.baseOpacity;
      p.mat.rotation = Math.random() * Math.PI * 2;
      p.sprite.position.set(
        position.x + (Math.random() - 0.5) * 7 * scale,
        position.y + (Math.random() - 0.3) * 5 * scale,
        position.z + (Math.random() - 0.5) * 7 * scale
      );
      p.sprite.scale.setScalar(p.startScale);
      p.sprite.visible = true;
    }

    // 4. Metallic Debris (10 thin dark plates tumbling on all 3 axes with gravity & micro-smoke)
    for (let i = 0; i < 10; i++) {
      const d = this.acquireDebris();
      if (!d) break;
      d.active = true;
      d.life = 0;
      d.maxLife = 1.3 + Math.random() * 0.9;
      d.smokeTimer = 0.04 + Math.random() * 0.06;
      d.velocity
        .set(Math.random() - 0.5, 0.35 + Math.random() * 0.9, Math.random() - 0.5)
        .normalize()
        .multiplyScalar((38 + Math.random() * 56) * Math.max(0.75, scale * 0.85));
      d.rotVel.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
      d.mesh.position.copy(position);
      d.mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      const s = (0.75 + Math.random() * 0.9) * Math.max(0.7, scale * 0.75);
      d.mesh.scale.set(s, s, s);
      d.mesh.visible = true;
    }

    // 5. Water Splash Plume (Mission 02 / low-altitude sea impacts: position.y < 25)
    if (position.y < 25 && this.isOceanEnvironment) {
      for (let i = 0; i < 8; i++) {
        const p = this.acquireSprite();
        if (!p) break;
        p.active = true;
        p.kind = 'splash';
        p.life = 0;
        p.maxLife = 1.25 + Math.random() * 0.55;
        p.startScale = (7 + Math.random() * 5) * scale;
        p.endScale = (26 + Math.random() * 14) * scale;
        p.gravity = 38; // rises fast then falls back into the sea
        p.drag = 0.55;
        p.spin = (Math.random() - 0.5) * 0.6;
        p.baseOpacity = 0.82;
        p.velocity.set(
          (Math.random() - 0.5) * 16 * scale,
          (34 + Math.random() * 44) * scale,
          (Math.random() - 0.5) * 16 * scale
        );
        p.mat.blending = THREE.NormalBlending;
        p.mat.color.copy(COLOR_SPLASH);
        p.mat.opacity = p.baseOpacity;
        p.mat.rotation = Math.random() * Math.PI * 2;
        p.sprite.position.set(
          position.x + (Math.random() - 0.5) * 8 * scale,
          Math.max(1.5, position.y),
          position.z + (Math.random() - 0.5) * 8 * scale
        );
        p.sprite.scale.setScalar(p.startScale);
        p.sprite.visible = true;
      }
    }

    // 6. Camera shake ONLY when flying close to the blast shockwave (< ~360-520m)
    if (cameraPos) {
      const dist = cameraPos.distanceTo(position);
      const maxRange = Math.min(520, 340 * Math.max(0.9, scale));
      if (dist < maxRange) {
        const falloff = 1 - dist / maxRange;
        const impulse = falloff * falloff * falloff * Math.min(1.8, 0.75 * scale);
        this.shakeStrength = Math.min(2.0, Math.max(this.shakeStrength, impulse));
      }
    }
  }

  /**
   * Emits a single organic dark smoke puff (used for death-spiral contrails, debris & burning wrecks).
   */
  public spawnSmokePuff(position: THREE.Vector3, scale = 1.0, opacity = 0.65): void {
    const p = this.acquireSprite();
    if (!p) return;
    p.active = true;
    p.kind = 'smoke';
    p.life = 0;
    p.maxLife = 1.45 + Math.random() * 0.65;
    p.startScale = 4.5 * scale;
    p.endScale = 18 * scale;
    p.gravity = -6.5;
    p.drag = 1.1;
    p.spin = (Math.random() - 0.5) * 0.8;
    p.baseOpacity = opacity;
    p.velocity.set(
      (Math.random() - 0.5) * 5,
      5 + Math.random() * 6,
      (Math.random() - 0.5) * 5
    );
    p.mat.blending = THREE.NormalBlending;
    p.mat.color.copy(COLOR_SMOKE);
    p.mat.opacity = opacity;
    p.mat.rotation = Math.random() * Math.PI * 2;
    p.sprite.position.copy(position);
    p.sprite.scale.setScalar(p.startScale);
    p.sprite.visible = true;
  }

  /**
   * Schedules a delayed secondary explosion (e.g. fuel tank / SAM cook-offs at 0.3s and 0.6s).
   */
  public scheduleExplosion(
    position: THREE.Vector3,
    scale: number,
    delaySec: number,
    onTrigger?: () => void
  ): void {
    this.scheduled.push({
      position: position.clone(),
      scale,
      delay: delaySec,
      onTrigger,
    });
  }

  /**
   * Applies and decays explosion camera shake on `camera.position`.
   */
  public applyCameraShake(camera: THREE.Camera, dt: number): void {
    if (this.shakeStrength <= 0.004) {
      this.shakeStrength = 0;
      return;
    }
    camera.position.x += (Math.random() - 0.5) * 2 * this.shakeStrength;
    camera.position.y += (Math.random() - 0.5) * 2 * this.shakeStrength;
    camera.position.z += (Math.random() - 0.5) * 1.4 * this.shakeStrength;
    this.shakeStrength = Math.max(0, this.shakeStrength - dt * 5.2);
  }

  public update(dt: number, cameraPos?: THREE.Vector3): void {
    // 1. Trigger delayed secondary explosions
    for (let i = this.scheduled.length - 1; i >= 0; i--) {
      const item = this.scheduled[i];
      item.delay -= dt;
      if (item.delay <= 0) {
        this.scheduled.splice(i, 1);
        this.spawnExplosion(item.position, item.scale, cameraPos);
        item.onTrigger?.();
      }
    }

    // 2. Decay PointLights
    for (const fl of this.flashLights) {
      if (fl.life > 0) {
        fl.life = Math.max(0, fl.life - dt);
        const t = fl.life / fl.maxLife;
        fl.light.intensity = fl.baseIntensity * t * t;
      }
    }

    // 3. Update textured sprites
    for (const p of this.sprites) {
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }

      const t = p.life / p.maxLife;
      if (p.drag > 0) {
        p.velocity.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      }
      if (p.gravity !== 0) {
        p.velocity.y -= p.gravity * dt;
      }
      p.sprite.position.addScaledVector(p.velocity, dt);
      p.mat.rotation += p.spin * dt;

      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.pow(t, 0.65));
      p.sprite.scale.setScalar(scale);

      if (p.kind === 'fire') {
        if (t < 0.45) {
          this.tmpColor.copy(COLOR_FIRE_HOT).lerp(COLOR_FIRE_MID, t / 0.45);
        } else {
          this.tmpColor.copy(COLOR_FIRE_MID).lerp(COLOR_FIRE_COOL, (t - 0.45) / 0.55);
        }
        p.mat.color.copy(this.tmpColor);
        p.mat.opacity = p.baseOpacity * (1 - t * t);
      } else if (p.kind === 'flash') {
        p.mat.opacity = p.baseOpacity * (1 - t);
      } else {
        // Volumetric smoke & water splash fade out smoothly
        const fadeIn = Math.min(1, t * 5.0);
        const fadeOut = 1 - Math.pow(t, 1.35);
        p.mat.opacity = p.baseOpacity * fadeIn * fadeOut;
      }
    }

    // 4. Update metallic debris + micro-smoke trails
    for (const d of this.debris) {
      if (!d.active) continue;
      d.life += dt;
      if (d.life >= d.maxLife || d.mesh.position.y < -5) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      d.velocity.y -= 42 * dt;
      d.mesh.position.addScaledVector(d.velocity, dt);
      d.mesh.rotation.x += d.rotVel.x * dt;
      d.mesh.rotation.y += d.rotVel.y * dt;
      d.mesh.rotation.z += d.rotVel.z * dt;

      d.smokeTimer -= dt;
      if (d.smokeTimer <= 0 && d.life < d.maxLife * 0.7) {
        d.smokeTimer = 0.14;
        this.spawnSmokePuff(d.mesh.position, 0.35, 0.42);
      }
    }
  }

  public clear(): void {
    this.scheduled.length = 0;
    this.shakeStrength = 0;
    for (const fl of this.flashLights) {
      fl.life = 0;
      fl.light.intensity = 0;
    }
    for (const p of this.sprites) {
      p.active = false;
      p.sprite.visible = false;
    }
    for (const d of this.debris) {
      d.active = false;
      d.mesh.visible = false;
    }
  }
}

/**
 * Generates a 128x128 organic cloud/smoke puff texture on an offscreen canvas
 * with layered radial gradients and soft turbulent noise (zero hard edges).
 */
function createOrganicCloudTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const puffs = [
    { x: 64, y: 64, r: 52, a: 0.68 },
    { x: 46, y: 62, r: 36, a: 0.48 },
    { x: 82, y: 66, r: 38, a: 0.46 },
    { x: 62, y: 44, r: 34, a: 0.44 },
    { x: 66, y: 82, r: 34, a: 0.42 },
    { x: 50, y: 50, r: 28, a: 0.32 },
    { x: 78, y: 52, r: 28, a: 0.32 },
  ];

  for (const p of puffs) {
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
    grad.addColorStop(0.0, `rgba(255, 255, 255, ${p.a})`);
    grad.addColorStop(0.45, `rgba(255, 255, 255, ${p.a * 0.55})`);
    grad.addColorStop(0.82, `rgba(255, 255, 255, ${p.a * 0.14})`);
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  // Subtle organic alpha noise modulation so puffs look billowy rather than uniform circles
  const img = ctx.getImageData(0, 0, size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const a = data[idx + 3];
      if (a === 0) continue;
      const dx = (x - 64) / 64;
      const dy = (y - 64) / 64;
      const r = Math.sqrt(dx * dx + dy * dy);
      const edgeMask = Math.max(0, 1 - Math.pow(r, 2.2));
      const n =
        0.82 +
        0.18 *
          (Math.sin(x * 0.24 + y * 0.17) * Math.cos(y * 0.29 - x * 0.13) * 0.5 + 0.5);
      data[idx + 3] = Math.round(Math.min(255, a * n * edgeMask * 1.15));
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
