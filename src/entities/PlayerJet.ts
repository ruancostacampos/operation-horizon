import * as THREE from 'three';
import { Entity } from './Entity';
import type { FlightInput } from '../core/InputManager';
import type { AircraftModelKey, AssetManager } from '../core/AssetManager';
import type { MissileLoadoutKey } from '../systems/WeaponSystem';
import { updateAfterburnerInstance } from '../effects/AfterburnerEffect';

const LOCAL_X = new THREE.Vector3(1, 0, 0);
const LOCAL_Y = new THREE.Vector3(0, 1, 0);
const LOCAL_Z = new THREE.Vector3(0, 0, 1);

/**
 * Under-wing missile hardpoint offsets in normalized aircraft local space (+Z = nose, +Y = up).
 * Heavy aircraft (Douglas A-26) support up to 4 pylons; light fighters (Soviet WWII) support up to 2.
 */
const AIRCRAFT_HARDPOINTS: Record<AircraftModelKey, { two: THREE.Vector3[]; four: THREE.Vector3[] | null; wingSpanHalf: number }> = {
  f16c: {
    two: [new THREE.Vector3(-2.55, -0.45, -1.65), new THREE.Vector3(2.55, -0.45, -1.65)],
    four: [
      new THREE.Vector3(-2.15, -0.48, -1.35),
      new THREE.Vector3(2.15, -0.48, -1.35),
      new THREE.Vector3(-3.35, -0.44, -2.15),
      new THREE.Vector3(3.35, -0.44, -2.15),
    ],
    wingSpanHalf: 4.9,
  },
  fa18f: {
    two: [new THREE.Vector3(-3.1, -0.48, -1.55), new THREE.Vector3(3.1, -0.48, -1.55)],
    four: [
      new THREE.Vector3(-2.55, -0.5, -1.25),
      new THREE.Vector3(2.55, -0.5, -1.25),
      new THREE.Vector3(-4.15, -0.46, -1.95),
      new THREE.Vector3(4.15, -0.46, -1.95),
    ],
    wingSpanHalf: 6.1,
  },
  su33: {
    two: [new THREE.Vector3(-3.35, -0.52, -1.85), new THREE.Vector3(3.35, -0.52, -1.85)],
    four: [
      new THREE.Vector3(-2.7, -0.54, -1.5),
      new THREE.Vector3(2.7, -0.54, -1.5),
      new THREE.Vector3(-4.5, -0.5, -2.35),
      new THREE.Vector3(4.5, -0.5, -2.35),
    ],
    wingSpanHalf: 6.7,
  },
  douglas_a26: {
    two: [new THREE.Vector3(-4.65, -0.34, 1.75), new THREE.Vector3(4.65, -0.34, 1.75)],
    four: [
      new THREE.Vector3(-4.25, -0.36, 1.82),
      new THREE.Vector3(4.25, -0.36, 1.82),
      new THREE.Vector3(-5.85, -0.22, 1.42),
      new THREE.Vector3(5.85, -0.22, 1.42),
    ],
    wingSpanHalf: 7.6,
  },
  soviet_plane: {
    two: [new THREE.Vector3(-3.1, -0.54, 1.35), new THREE.Vector3(3.1, -0.54, 1.35)],
    four: null, // Wing too small for 4 under-wing missiles
    wingSpanHalf: 6.2,
  },
};

export class PlayerJet extends Entity {
  public throttle = 0.55;
  public readonly minSpeed = 30;
  public readonly maxSpeed = 240;
  public maxArenaRadius = 5200;
  public readonly stallEnterSpeed = 66;
  public readonly stallRecoverSpeed = 78;
  public isStalling = false;

  private stallSinkVel = 0;
  private pitchVel = 0;
  private rollVel = 0;
  private yawVel = 0;

  private readonly qPitch = new THREE.Quaternion();
  private readonly qRoll = new THREE.Quaternion();
  private readonly qYaw = new THREE.Quaternion();
  private readonly forwardVec = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3(0, 1, 0);

  private afterburners: THREE.Object3D[] = [];
  private smoothedThrottle = 0.55;
  private smoothedAfterburner = 0;
  private exhaustTime = 0;
  private propellers: THREE.Object3D[] = [];
  private landingGearParts: THREE.Object3D[] = [];
  private landingGearClosedParts: THREE.Object3D[] = [];
  private readonly mountedWeaponsGroup = new THREE.Group();
  private activeHardpoints: THREE.Vector3[] = [];
  private cameraInitialized = false;

  // Wingtip contrail ribbons (visible during pitch/roll turns)
  private readonly trailPointsCount = 26;
  private readonly leftTrailPositions: Float32Array;
  private readonly rightTrailPositions: Float32Array;
  private readonly leftTrailLine: THREE.Line;
  private readonly rightTrailLine: THREE.Line;
  private readonly trailMat: THREE.LineBasicMaterial;
  private readonly leftTipLocal = new THREE.Vector3(7.6, -0.1, -0.6);
  private readonly rightTipLocal = new THREE.Vector3(-7.6, -0.1, -0.6);
  private readonly tmpTipWorld = new THREE.Vector3();
  private trailInitialized = false;

  constructor(mesh: THREE.Object3D) {
    super({
      name: 'MOBIUS-1',
      faction: 'player',
      category: 'air',
      mesh,
      maxHp: 100,
      hitRadius: 6.0,
      isTargetable: false,
      scoreValue: 0,
    });

    this.speed = THREE.MathUtils.lerp(this.minSpeed, this.maxSpeed, this.throttle);
    this.mesh.traverse((child) => {
      if (child.name === 'afterburner_core') {
        this.afterburners.push(child);
      }
      if (child.userData?.isPropeller) {
        this.propellers.push(child);
      }
      if (child.userData?.isLandingGear) {
        this.landingGearParts.push(child);
      }
      if (child.userData?.isLandingGearClosed) {
        this.landingGearClosedParts.push(child);
      }
    });

    this.leftTrailPositions = new Float32Array(this.trailPointsCount * 3);
    this.rightTrailPositions = new Float32Array(this.trailPointsCount * 3);

    const leftGeom = new THREE.BufferGeometry();
    leftGeom.setAttribute('position', new THREE.BufferAttribute(this.leftTrailPositions, 3));
    const rightGeom = new THREE.BufferGeometry();
    rightGeom.setAttribute('position', new THREE.BufferAttribute(this.rightTrailPositions, 3));

    this.trailMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });

    this.leftTrailLine = new THREE.Line(leftGeom, this.trailMat);
    this.rightTrailLine = new THREE.Line(rightGeom, this.trailMat);
    this.leftTrailLine.frustumCulled = false;
    this.rightTrailLine.frustumCulled = false;

    this.mountedWeaponsGroup.name = 'mounted_underwing_missiles';
    this.mesh.add(this.mountedWeaponsGroup);
  }

  /**
   * Mounts real 3D missile GLB models + pylons directly under the aircraft's wings
   * using an upward Raycaster probe at each hardpoint (x, z) to find the exact
   * underside surface of the wing (zero floating gap, zero top-of-wing clipping).
   */
  public mountUnderwingMissiles(
    assets: AssetManager,
    aircraftKey: AircraftModelKey,
    loadout: MissileLoadoutKey
  ): void {
    this.mountedWeaponsGroup.clear();
    this.mesh.updateMatrixWorld(true);
    const cfg = AIRCRAFT_HARDPOINTS[aircraftKey];

    // Only raycast against solid airframe meshes (skip Sprites, landing gear, afterburner & mounted missiles)
    const airframeMeshes: THREE.Mesh[] = [];
    this.mesh.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      if (child.userData?.isLandingGear || child.userData?.isLandingGearClosed) return;
      let cur: THREE.Object3D | null = child;
      while (cur) {
        if (cur.name === 'afterburner_core' || cur.name === 'mounted_underwing_missiles') return;
        cur = cur.parent;
      }
      airframeMeshes.push(child);
    });

    // Measure exact physical wingtip coordinates directly from the normalized airframe vertices
    // so wingtip condensation trails attach flush to the wingtips with zero floating gap!
    const invRoot = this.mesh.matrixWorld.clone().invert();
    const tmpVert = new THREE.Vector3();
    let maxAbsX = 0;
    let tipY = -0.08;
    let tipZ = -1.6;
    for (const m of airframeMeshes) {
      const posAttr = m.geometry?.attributes?.position;
      if (!posAttr) continue;
      m.updateMatrixWorld();
      const localMat = invRoot.clone().multiply(m.matrixWorld);
      const step = Math.max(1, Math.floor(posAttr.count / 1200));
      for (let i = 0; i < posAttr.count; i += step) {
        tmpVert.fromBufferAttribute(posAttr, i).applyMatrix4(localMat);
        const ax = Math.abs(tmpVert.x);
        if (ax > maxAbsX) {
          maxAbsX = ax;
          tipY = tmpVert.y;
          tipZ = tmpVert.z;
        }
      }
    }

    const measuredHalfSpan = maxAbsX > 1.5 ? maxAbsX : cfg.wingSpanHalf;
    const trailX = Math.max(1.2, measuredHalfSpan - 0.08);
    this.leftTipLocal.set(trailX, tipY, tipZ - 0.12);
    this.rightTipLocal.set(-trailX, tipY, tipZ - 0.12);

    // Scale hardpoint X offsets proportionally if the actual normalized model wingspan differs from nominal
    const spanScale = THREE.MathUtils.clamp(measuredHalfSpan / Math.max(1, cfg.wingSpanHalf), 0.72, 1.15);

    const useFour = (loadout === '4AAM' || loadout === '4AGM') && cfg.four !== null;
    const rawPoints = useFour && cfg.four ? cfg.four : cfg.two;
    const basePoints = rawPoints.map((p) => new THREE.Vector3(p.x * spanScale, p.y, p.z));
    const snappedHardpoints: THREE.Vector3[] = [];

    const modelKey = loadout === 'MSL' ? 'aim9_missile' : 'aim120_missile';
    const pylonHeight = 0.22;
    const pylonMat = new THREE.MeshStandardMaterial({ color: 0x3b4248, metalness: 0.55, roughness: 0.45 });
    const pylonGeom = new THREE.BoxGeometry(0.11, pylonHeight, 1.05);

    const raycaster = new THREE.Raycaster();
    const rayOriginWorld = new THREE.Vector3();
    const rayDirWorld = new THREE.Vector3();
    const hitLocal = new THREE.Vector3();
    const mslBox = new THREE.Box3();

    for (const pt of basePoints) {
      // Probe straight upward (+Y in aircraft local space) from below the wing to find exact wing underside
      rayOriginWorld.set(pt.x, -4.0, pt.z).applyMatrix4(this.mesh.matrixWorld);
      rayDirWorld.set(0, 1, 0).transformDirection(this.mesh.matrixWorld).normalize();
      raycaster.set(rayOriginWorld, rayDirWorld);
      raycaster.far = 8.0;

      const hits = raycaster.intersectObjects(airframeMeshes, false);
      let wingBottomY: number | null = null;
      if (hits.length > 0) {
        hitLocal.copy(hits[0].point);
        this.mesh.worldToLocal(hitLocal);
        wingBottomY = hitLocal.y;
      }

      const mslMesh = assets.getModel(modelKey);
      let mslTopOffset = 0.24;
      if (mslMesh) {
        mslBox.setFromObject(mslMesh);
        if (Number.isFinite(mslBox.max.y)) {
          mslTopOffset = Math.max(0.12, mslBox.max.y);
        }
      }

      const pylonCenterY = wingBottomY !== null ? wingBottomY - pylonHeight * 0.42 : pt.y + 0.18;
      const missileY =
        wingBottomY !== null ? wingBottomY - pylonHeight * 0.78 - mslTopOffset * 0.72 : pt.y;

      const pylon = new THREE.Mesh(pylonGeom, pylonMat);
      pylon.position.set(pt.x, pylonCenterY, pt.z);
      this.mountedWeaponsGroup.add(pylon);

      const snappedPt = new THREE.Vector3(pt.x, missileY, pt.z);
      snappedHardpoints.push(snappedPt);

      if (mslMesh) {
        mslMesh.position.copy(snappedPt);
        this.mountedWeaponsGroup.add(mslMesh);
      }
    }

    this.activeHardpoints = snappedHardpoints;
  }

  public getHardpointWorldPosition(slotIndex: number, out = new THREE.Vector3()): THREE.Vector3 {
    this.mesh.updateMatrixWorld();
    const pts = this.activeHardpoints;
    if (pts.length === 0) {
      return out.copy(this.mesh.position);
    }
    const localPt = pts[slotIndex % pts.length];
    return out.copy(localPt).applyMatrix4(this.mesh.matrixWorld);
  }

  public attachTrailsToScene(scene: THREE.Scene): void {
    scene.add(this.leftTrailLine, this.rightTrailLine);
  }

  public detachTrailsFromScene(scene: THREE.Scene): void {
    scene.remove(this.leftTrailLine, this.rightTrailLine);
  }

  public setLandingGearDeployed(deployed: boolean): void {
    for (const p of this.landingGearParts) p.visible = deployed;
    for (const p of this.landingGearClosedParts) p.visible = !deployed;
  }

  public reset(position: THREE.Vector3, yawRad = 0, initialThrottle = 0.55): void {
    this.mesh.position.copy(position);
    this.mesh.quaternion.setFromAxisAngle(LOCAL_Y, yawRad);
    this.hp = this.maxHp;
    this.isAlive = true;
    this.throttle = initialThrottle;
    this.speed = THREE.MathUtils.lerp(this.minSpeed, this.maxSpeed, this.throttle);
    this.isStalling = false;
    this.stallSinkVel = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.yawVel = 0;
    this.cameraInitialized = false;
    this.trailInitialized = false;
    this.trailMat.opacity = 0;
    this.smoothedThrottle = initialThrottle;
    this.smoothedAfterburner = 0;
    for (const ab of this.afterburners) {
      updateAfterburnerInstance(ab, 0, 0, 0);
    }
  }

  public applyFlightControls(input: FlightInput, dt: number): void {
    if (!this.isAlive) return;

    // Throttle control (0%..100%) + gravity effect on climb/dive
    this.throttle = THREE.MathUtils.clamp(this.throttle + input.throttleDelta * 0.65 * dt, 0.0, 1.0);
    this.getForward(this.forwardVec);

    const engineTargetSpeed = THREE.MathUtils.lerp(this.minSpeed, this.maxSpeed, this.throttle);
    // Climbing bleeds speed, diving builds speed
    const gravityAccel = -this.forwardVec.y * 48;
    const thrustAccel = (engineTargetSpeed - this.speed) * 1.45;
    this.speed = THREE.MathUtils.clamp(this.speed + (thrustAccel + gravityAccel) * dt, 22, this.maxSpeed + 30);

    // Stall state machine with hysteresis
    if (!this.isStalling && this.speed < this.stallEnterSpeed) {
      this.isStalling = true;
    } else if (this.isStalling && this.speed >= this.stallRecoverSpeed) {
      this.isStalling = false;
    }

    // Reduced control authority & buffet during stall
    const authority = this.isStalling ? 0.35 : 1.0;
    const targetPitchVel = -input.pitch * 1.65 * authority;
    const targetRollVel = input.roll * 2.55 * authority;
    const targetYawVel = input.yaw * 0.85 * authority;

    const damp = Math.min(1, dt * (this.isStalling ? 4.5 : 8.5));
    this.pitchVel = THREE.MathUtils.lerp(this.pitchVel, targetPitchVel, damp);
    this.rollVel = THREE.MathUtils.lerp(this.rollVel, targetRollVel, damp);
    this.yawVel = THREE.MathUtils.lerp(this.yawVel, targetYawVel, damp);

    // During stall, aerodynamic nose-drop + slight wing rock
    let stallPitchDrop = 0;
    let stallBuffetRoll = 0;
    if (this.isStalling) {
      // Gently pitch nose toward ground to help natural dive recovery
      if (this.forwardVec.y > -0.65) {
        stallPitchDrop = 0.55 * dt;
      }
      stallBuffetRoll = Math.sin(performance.now() * 0.018) * 0.65 * dt;
      this.stallSinkVel = THREE.MathUtils.lerp(this.stallSinkVel, 58, dt * 1.8);
    } else {
      this.stallSinkVel = THREE.MathUtils.lerp(this.stallSinkVel, 0, dt * 3.5);
    }

    // Quaternion-based local-axis rotations (no gimbal lock)
    this.qPitch.setFromAxisAngle(LOCAL_X, this.pitchVel * dt + stallPitchDrop);
    this.qRoll.setFromAxisAngle(LOCAL_Z, this.rollVel * dt + stallBuffetRoll);
    this.qYaw.setFromAxisAngle(LOCAL_Y, this.yawVel * dt);

    this.mesh.quaternion.multiply(this.qYaw);
    this.mesh.quaternion.multiply(this.qPitch);
    this.mesh.quaternion.multiply(this.qRoll);
    this.mesh.quaternion.normalize();

    // Forward motion + vertical sink when stalled
    this.getForward(this.forwardVec);
    this.velocity.copy(this.forwardVec).multiplyScalar(this.speed);
    this.velocity.y -= this.stallSinkVel;
    this.mesh.position.addScaledVector(this.velocity, dt);

    // Soft world ceiling & horizontal arena clamp
    if (this.mesh.position.y > 2600) {
      this.mesh.position.y = 2600;
    }
    const maxRadius = this.maxArenaRadius;
    const distSq = this.mesh.position.x * this.mesh.position.x + this.mesh.position.z * this.mesh.position.z;
    if (distSq > maxRadius * maxRadius) {
      const dist = Math.sqrt(distSq);
      this.mesh.position.x = (this.mesh.position.x / dist) * maxRadius;
      this.mesh.position.z = (this.mesh.position.z / dist) * maxRadius;
    }

    // Smoothly drive volumetric GLSL afterburner, flame sprite chain & heat-haze directly on each cloned nozzle
    this.exhaustTime += dt;
    const smoothRate = 1 - Math.exp(-5.5 * dt);
    const targetAb = THREE.MathUtils.clamp((this.throttle - 0.68) / 0.32, 0, 1);
    this.smoothedThrottle = THREE.MathUtils.lerp(this.smoothedThrottle, this.throttle, smoothRate);
    this.smoothedAfterburner = THREE.MathUtils.lerp(this.smoothedAfterburner, targetAb, smoothRate);

    for (const ab of this.afterburners) {
      updateAfterburnerInstance(ab, this.exhaustTime, this.smoothedThrottle, this.smoothedAfterburner);
    }
    const propSpeed = 24 + this.throttle * 34;
    for (const prop of this.propellers) {
      if (prop.userData?.propAxis === 'x') {
        prop.rotation.x += propSpeed * dt;
      } else {
        prop.rotation.z += propSpeed * dt;
      }
    }

    // Update wingtip vapor trails (visible whenever pitch or roll turning input is active)
    const isTurning = Math.abs(input.pitch) > 0.08 || Math.abs(input.roll) > 0.08;
    const targetOpacity = isTurning && !this.isStalling ? 0.35 : 0.0;
    this.trailMat.opacity = THREE.MathUtils.lerp(this.trailMat.opacity, targetOpacity, Math.min(1, dt * 7));
    this.updateWingtipTrails();
  }

  private updateWingtipTrails(): void {
    this.mesh.updateMatrixWorld();
    const updateOne = (localTip: THREE.Vector3, arr: Float32Array, line: THREE.Line): void => {
      this.tmpTipWorld.copy(localTip).applyMatrix4(this.mesh.matrixWorld);
      if (!this.trailInitialized) {
        for (let i = 0; i < this.trailPointsCount; i++) {
          arr[i * 3] = this.tmpTipWorld.x;
          arr[i * 3 + 1] = this.tmpTipWorld.y;
          arr[i * 3 + 2] = this.tmpTipWorld.z;
        }
      } else {
        // Shift trail points backward by 1 slot and insert newest wingtip position at index 0
        for (let i = this.trailPointsCount - 1; i > 0; i--) {
          arr[i * 3] = arr[(i - 1) * 3];
          arr[i * 3 + 1] = arr[(i - 1) * 3 + 1];
          arr[i * 3 + 2] = arr[(i - 1) * 3 + 2];
        }
        arr[0] = this.tmpTipWorld.x;
        arr[1] = this.tmpTipWorld.y;
        arr[2] = this.tmpTipWorld.z;
      }
      (line.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    };

    updateOne(this.leftTipLocal, this.leftTrailPositions, this.leftTrailLine);
    updateOne(this.rightTipLocal, this.rightTrailPositions, this.rightTrailLine);
    this.trailInitialized = true;
  }

  public updateChaseCamera(camera: THREE.PerspectiveCamera, dt: number): void {
    this.getForward(this.forwardVec);
    this.getUp(this.upVec);

    // Closer, slightly higher Ace Combat 6/7 chase camera giving strong fighter presence in lower frame
    const chaseDist = 8.4 + this.throttle * 2.1;
    const chaseHeight = 3.65;

    this.desiredCamPos
      .copy(this.mesh.position)
      .addScaledVector(this.forwardVec, -chaseDist)
      .addScaledVector(this.upVec, chaseHeight);

    this.lookTarget
      .copy(this.mesh.position)
      .addScaledVector(this.forwardVec, 36)
      .addScaledVector(this.upVec, 0.55);

    if (!this.cameraInitialized) {
      camera.position.copy(this.desiredCamPos);
      this.camUp.copy(this.upVec);
      this.cameraInitialized = true;
    } else {
      const followLerp = 1 - Math.exp(-9.5 * dt);
      camera.position.lerp(this.desiredCamPos, followLerp);
      this.camUp.lerp(this.upVec, 1 - Math.exp(-6.0 * dt)).normalize();
    }

    camera.up.copy(this.camUp);
    camera.lookAt(this.lookTarget);

    // Subtle cockpit/airframe buffet shake during stall
    if (this.isStalling) {
      camera.position.x += (Math.random() - 0.5) * 0.35;
      camera.position.y += (Math.random() - 0.5) * 0.35;
    }

    // Dynamic FOV sensation of speed
    const targetFov = 64 + this.throttle * 14;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 4));
      camera.updateProjectionMatrix();
    }
  }

  public getTelemetry(): {
    speedKnots: number;
    altitudeFt: number;
    headingDeg: number;
    pitchDeg: number;
    rollDeg: number;
    pitchVel: number;
    rollVel: number;
  } {
    this.getForward(this.forwardVec);
    this.getUp(this.upVec);

    const speedKnots = Math.round(this.speed * 2.45);
    const altitudeFt = Math.max(0, Math.round(this.mesh.position.y * 3.28084));

    let headingDeg = Math.round((Math.atan2(this.forwardVec.x, this.forwardVec.z) * 180) / Math.PI);
    headingDeg = ((headingDeg % 360) + 360) % 360;

    const pitchDeg = Math.asin(THREE.MathUtils.clamp(this.forwardVec.y, -1, 1)) * (180 / Math.PI);

    // Compute roll relative to world up projected onto aircraft YZ/XY plane
    const worldUp = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(this.upVec, this.forwardVec).normalize();
    const flatRight = new THREE.Vector3().crossVectors(worldUp, this.forwardVec);
    let rollDeg = 0;
    if (flatRight.lengthSq() > 0.0001) {
      flatRight.normalize();
      const flatUp = new THREE.Vector3().crossVectors(this.forwardVec, flatRight).normalize();
      rollDeg = Math.atan2(right.dot(flatUp), right.dot(flatRight)) * (180 / Math.PI);
    }

    return { speedKnots, altitudeFt, headingDeg, pitchDeg, rollDeg, pitchVel: this.pitchVel, rollVel: this.rollVel };
  }

  public spinPropellers(dt: number, throttleOverride = 0.5): void {
    const propSpeed = 24 + throttleOverride * 34;
    for (const prop of this.propellers) {
      if (prop.userData?.propAxis === 'x') {
        prop.rotation.x += propSpeed * dt;
      } else {
        prop.rotation.z += propSpeed * dt;
      }
    }

    // Keep jet afterburner smoothly animated during victory / cinematic flyby
    this.exhaustTime += dt;
    const smoothRate = 1 - Math.exp(-dt * 5.0);
    this.smoothedThrottle = THREE.MathUtils.lerp(this.smoothedThrottle, throttleOverride, smoothRate);
    const targetAb = THREE.MathUtils.clamp((throttleOverride - 0.65) / 0.35, 0, 1);
    this.smoothedAfterburner = THREE.MathUtils.lerp(this.smoothedAfterburner, targetAb, smoothRate);
    for (const ab of this.afterburners) {
      updateAfterburnerInstance(ab, this.exhaustTime, this.smoothedThrottle, this.smoothedAfterburner);
    }
  }

  public update(_dt: number): void {
    // Driven by applyFlightControls in GameEngine
  }
}
