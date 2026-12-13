import * as THREE from 'three';

let sharedMachTex: THREE.CanvasTexture | null = null;
let sharedCoreTex: THREE.CanvasTexture | null = null;

/**
 * Generates a crisp incandescent radial glow texture for the hot turbine interior & Mach shock diamonds.
 */
function getCoreGlowTexture(): THREE.CanvasTexture {
  if (sharedCoreTex) return sharedCoreTex;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(64, 64, 1, 64, 64, 62);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.18, 'rgba(255, 244, 210, 0.92)');
  grad.addColorStop(0.42, 'rgba(255, 155, 45, 0.45)');
  grad.addColorStop(0.72, 'rgba(255, 75, 15, 0.12)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  sharedCoreTex = new THREE.CanvasTexture(canvas);
  sharedCoreTex.colorSpace = THREE.SRGBColorSpace;
  return sharedCoreTex;
}

/**
 * Generates a soft blue-violet shock-diamond ring glow texture (classic AC7 F-16 / F/A-18 afterburner aura).
 */
function getMachAuraTexture(): THREE.CanvasTexture {
  if (sharedMachTex) return sharedMachTex;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 60);
  grad.addColorStop(0.0, 'rgba(255, 250, 235, 0.95)');
  grad.addColorStop(0.26, 'rgba(255, 195, 110, 0.55)');
  grad.addColorStop(0.55, 'rgba(110, 150, 255, 0.28)');
  grad.addColorStop(0.82, 'rgba(70, 105, 255, 0.08)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  sharedMachTex = new THREE.CanvasTexture(canvas);
  sharedMachTex.colorSpace = THREE.SRGBColorSpace;
  return sharedMachTex;
}

const NOISE_GLSL = /* glsl */ `
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float noise3D(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
          mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
          mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise3D(p);
      p = p * 2.04 + vec3(11.3, 7.1, 4.7);
      a *= 0.5;
    }
    return v;
  }
`;

/**
 * Ace Combat 7 supersonic jet afterburner assembly (pure AdditiveBlending — ZERO muddy grey smoke blobs):
 * 1. Inner white-gold -> vivid orange deformable plasma plume with crisp Mach shock diamonds
 * 2. Outer translucent blue-violet -> amber ionized supersonic shock envelope
 * 3. Incandescent nozzle interior glow + 5 pulsing Mach diamond sprites along -Z (looks razor-sharp from BOTH rear & side!)
 */
export function createAfterburnerNozzle(nozzleRadius: number): THREE.Group {
  const root = new THREE.Group();
  root.name = 'afterburner_core';
  root.userData.nozzleRadius = nozzleRadius;

  const makePlumeMaterial = (isOuter: boolean): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uThrottle: { value: 0 },
        uAfterburner: { value: 0 },
        uLayer: { value: isOuter ? 1.0 : 0.0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uThrottle;
        uniform float uAfterburner;
        uniform float uLayer;

        varying vec2 vUv;
        varying float vAlong;
        varying vec3 vNormalView;
        varying vec3 vViewDir;

        ${NOISE_GLSL}

        void main() {
          vUv = uv;
          float along = 1.0 - uv.y;
          vAlong = along;

          // Tight, intense, compact jet flame tucked cleanly into the nozzle (never a long white balloon)
          float lenScale = mix(0.28, 0.56, uThrottle) + uAfterburner * 0.62;
          float speed = mix(24.0, 48.0, uAfterburner);

          float flutter = (fbm3(vec3(position.x * 3.5, position.y * 3.5, along * 8.0 + uTime * speed)) - 0.5);
          float shockSqueeze = 1.0 - 0.12 * sin(along * 24.0 - uTime * 42.0) * uAfterburner * smoothstep(0.0, 0.25, along);

          vec3 p = position;
          float taper = 1.0 - pow(along, mix(1.3, 1.15, uLayer)) * 0.96;
          float amp = along * (0.04 + uAfterburner * 0.09);

          p.x = position.x * taper * shockSqueeze + flutter * amp;
          p.y = position.y * taper * shockSqueeze + flutter * amp * 0.85;
          p.z *= lenScale * (1.0 + sin(uTime * 52.0) * 0.035 * (0.3 + uAfterburner));

          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uThrottle;
        uniform float uAfterburner;
        uniform float uLayer;

        varying vec2 vUv;
        varying float vAlong;
        varying vec3 vNormalView;
        varying vec3 vViewDir;

        ${NOISE_GLSL}

        void main() {
          float speed = mix(24.0, 48.0, uAfterburner);
          float n1 = fbm3(vec3(vUv.x * 8.0, vAlong * 7.0 - uTime * speed * 0.5, uTime * 2.5));
          float n2 = fbm3(vec3(vUv.x * 16.0 + 2.0, vAlong * 14.0 - uTime * speed * 0.8, uLayer * 3.0));
          float turb = n1 * 0.65 + n2 * 0.35;

          // Smooth Fresnel edge fade so the plume never shows hard cylinder borders
          float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
          float edgeSoft = pow(clamp(ndotv, 0.0, 1.0), mix(1.5, 2.2, uLayer));

          float eroded = clamp(vAlong + (turb - 0.5) * 0.24 * (0.25 + vAlong), 0.0, 1.0);
          float baseFade = smoothstep(0.0, 0.07, vAlong);
          float tipFade = pow(clamp(1.0 - eroded, 0.0, 1.0), mix(1.65, 2.25, uLayer));

          // Crisp standing Mach shock diamonds inside supersonic exhaust
          float machWave = sin(vAlong * 26.0 - uTime * 34.0) * 0.5 + 0.5;
          float mach = pow(machWave, 4.0) * smoothstep(0.82, 0.04, vAlong) * (0.25 + uAfterburner * 0.95);

          vec3 cWhite  = vec3(2.8, 2.65, 2.35);
          vec3 cGold   = vec3(2.2, 1.35, 0.28);
          vec3 cOrange = vec3(1.65, 0.48, 0.06);
          vec3 cBlue   = vec3(0.32, 0.58, 1.65);
          vec3 cViolet = vec3(0.48, 0.32, 1.25);

          float power = smoothstep(0.18, 0.68, uThrottle) * 0.28 + uAfterburner * 0.98;
          vec3 col;
          float alpha;

          if (uLayer < 0.5) {
            // Inner plasma core: incandescent white -> gold -> hot orange + bright Mach diamonds
            col = mix(cWhite, cGold, smoothstep(0.05, 0.42, eroded));
            col = mix(col, cOrange, smoothstep(0.38, 0.85, eroded));
            col += cWhite * mach * 1.15;
            alpha = edgeSoft * baseFade * tipFade * (0.68 + turb * 0.42) * power;
          } else {
            // Outer ionized shock envelope: subtle supersonic blue-violet -> warm amber tip
            col = mix(cBlue, cViolet, smoothstep(0.05, 0.42, eroded));
            col = mix(col, cOrange, smoothstep(0.45, 0.92, eroded));
            col *= (0.75 + turb * 0.55);
            alpha = edgeSoft * baseFade * tipFade * (0.45 + turb * 0.5) * 0.52 * (0.18 + uAfterburner * 0.95);
          }

          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
        }
      `,
    });

  // 1. Short, intense hot plasma cone (compact & fierce)
  const innerLen = 2.4;
  const innerGeom = new THREE.CylinderGeometry(nozzleRadius * 0.72, nozzleRadius * 0.04, innerLen, 22, 24, true);
  innerGeom.rotateX(-Math.PI / 2);
  innerGeom.translate(0, 0, -innerLen * 0.5);
  const innerMesh = new THREE.Mesh(innerGeom, makePlumeMaterial(false));
  innerMesh.userData.isAfterburnerShader = true;
  root.add(innerMesh);

  // 2. Compact outer blue-violet ionized shock envelope
  const outerLen = 3.2;
  const outerGeom = new THREE.CylinderGeometry(nozzleRadius * 0.9, nozzleRadius * 0.08, outerLen, 22, 24, true);
  outerGeom.rotateX(-Math.PI / 2);
  outerGeom.translate(0, 0, -outerLen * 0.5);
  const outerMesh = new THREE.Mesh(outerGeom, makePlumeMaterial(true));
  outerMesh.userData.isAfterburnerShader = true;
  root.add(outerMesh);

  // 3. Subtle translucent thermal heat-shimmer waves (pure AdditiveBlending -> shimmer ripple, ZERO grey smudge)
  const shimmerMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uThrottle: { value: 0 },
      uAfterburner: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uAfterburner;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      ${NOISE_GLSL}
      void main() {
        vUv = uv;
        float along = 1.0 - uv.y;
        vec3 p = position;
        float w = sin(along * 26.0 - uTime * 46.0) * 0.06 * along;
        p.x += w;
        p.y += cos(along * 22.0 - uTime * 40.0) * 0.06 * along;
        p.z *= (0.7 + uAfterburner * 0.45);
        vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uThrottle;
      uniform float uAfterburner;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      ${NOISE_GLSL}
      void main() {
        float along = 1.0 - vUv.y;
        float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float ripple = sin(along * 42.0 - uTime * 54.0 + vUv.x * 10.0) * 0.5 + 0.5;
        float n = fbm3(vec3(vUv.x * 9.0, along * 10.0 - uTime * 26.0, uTime * 3.0));
        float shimmer = smoothstep(0.55, 0.95, ripple * 0.5 + n * 0.5);
        float axial = smoothstep(0.05, 0.25, along) * pow(clamp(1.0 - along, 0.0, 1.0), 1.8);
        float alpha = pow(clamp(ndotv, 0.0, 1.0), 1.6) * axial * shimmer * (0.06 + uAfterburner * 0.09);
        if (alpha < 0.002) discard;
        vec3 col = mix(vec3(1.0, 0.78, 0.45), vec3(0.55, 0.75, 1.0), along);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const shimmerLen = 4.6;
  const shimmerGeom = new THREE.CylinderGeometry(nozzleRadius * 0.95, nozzleRadius * 1.45, shimmerLen, 16, 18, true);
  shimmerGeom.rotateX(-Math.PI / 2);
  shimmerGeom.translate(0, 0, -shimmerLen * 0.5);
  const shimmerMesh = new THREE.Mesh(shimmerGeom, shimmerMat);
  shimmerMesh.userData.isAfterburnerShader = true;
  root.add(shimmerMesh);

  // 4. Compact incandescent throat glow + 2 tight Mach diamonds (never wider than the nozzle)
  const coreTex = getCoreGlowTexture();
  const machTex = getMachAuraTexture();
  const diamondSpecs = [
    { tex: coreTex, color: 0xffd28a }, // 0: hot turbine throat interior
    { tex: machTex, color: 0xffdf99 }, // 1: tight inner Mach shock diamond
    { tex: machTex, color: 0xff8c38 }, // 2: trailing amber spark
  ];

  for (let i = 0; i < diamondSpecs.length; i++) {
    const mat = new THREE.SpriteMaterial({
      map: diamondSpecs[i].tex,
      color: diamondSpecs[i].color,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.userData.flameSpriteIndex = i;
    sprite.userData.flameSpriteCount = diamondSpecs.length;
    sprite.userData.nozzleRadius = nozzleRadius;
    root.add(sprite);
  }

  root.visible = false;
  return root;
}

/**
 * Updates a cloned afterburner's live shader uniforms and animates the incandescent nozzle throat
 * + supersonic Mach shock diamonds along -Z.
 */
export function updateAfterburnerInstance(
  abRoot: THREE.Object3D,
  timeSec: number,
  throttle: number,
  afterburner: number
): void {
  const show = throttle > 0.08;
  abRoot.visible = show;
  if (!show) return;

  const baseR = (abRoot.userData?.nozzleRadius as number) ?? 0.44;
  const flameLen = (0.35 + throttle * 0.55) + afterburner * 1.45;
  const cruiseGlow = THREE.MathUtils.clamp((throttle - 0.08) / 0.55, 0, 1);

  abRoot.traverse((child) => {
    if (
      child instanceof THREE.Mesh &&
      child.userData?.isAfterburnerShader &&
      child.material instanceof THREE.ShaderMaterial
    ) {
      const u = child.material.uniforms;
      if (u.uTime) u.uTime.value = timeSec;
      if (u.uThrottle) u.uThrottle.value = throttle;
      if (u.uAfterburner) u.uAfterburner.value = afterburner;
    } else if (child instanceof THREE.Sprite && typeof child.userData?.flameSpriteIndex === 'number') {
      const idx = child.userData.flameSpriteIndex as number;
      const count = (child.userData.flameSpriteCount as number) || 5;
      const frac = idx / Math.max(1, count - 1);

      const phase = timeSec * (34 + afterburner * 24) - idx * 1.5;
      const pulse = 0.88 + 0.12 * Math.sin(phase) + 0.06 * Math.cos(phase * 1.9 + idx);
      const mat = child.material as THREE.SpriteMaterial;

      if (idx === 0) {
        // Hot incandescent turbine throat inside the nozzle
        child.position.set(0, 0, -0.05);
        const s = baseR * (1.28 + afterburner * 0.25) * pulse;
        child.scale.set(s, s, 1);
        mat.opacity = THREE.MathUtils.clamp((0.42 + cruiseGlow * 0.36 + afterburner * 0.35) * pulse, 0, 0.95);
      } else {
        // Compact Mach diamonds tucked tightly inside the cone (never wider than the nozzle)
        const zPos = -(frac * flameLen) * (0.96 + 0.04 * Math.sin(timeSec * 42 + idx));
        const jitter = frac * 0.03 * afterburner;
        child.position.set(
          Math.sin(timeSec * 37 + idx * 2.3) * jitter,
          Math.cos(timeSec * 33 + idx * 1.9) * jitter,
          zPos
        );
        const s = baseR * (0.92 - frac * 0.48) * (0.65 + afterburner * 0.35) * pulse;
        child.scale.set(s, s, 1);
        const abVis = afterburner > 0.02 ? afterburner : cruiseGlow * 0.14 * (1 - frac);
        mat.opacity = THREE.MathUtils.clamp(abVis * (1 - frac * 0.45) * pulse * 0.72, 0, 0.85);
      }
    }
  });
}
