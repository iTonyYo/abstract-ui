/**
 * Custom WebGL2 `ShaderMaterial` for dense point clouds supporting:
 * - Color modes: `rgb` / `intensity` / `elevation` (Turbo & Viridis ramps) / `classification`
 * - Point size slider & distance attenuation toggle
 * - Clipping plane integration (section plane slicing)
 * - Optional lightweight EDL (Eye-Dome Lighting) screen-space shading shader
 */

import * as THREE from 'three';

export type PointColorMode = 'rgb' | 'intensity' | 'elevation' | 'classification';
export type ElevationRamp = 'turbo' | 'viridis';

export interface PointCloudMaterialOptions {
  pointSize: number;
  attenuation: boolean;
  colorMode: PointColorMode;
  ramp: ElevationRamp;
  zMin: number;
  zMax: number;
  hasRgb: boolean;
  hasIntensity: boolean;
  hasClassification: boolean;
  clipPlane?: THREE.Plane | null;
}

const MODE_INDEX: Record<PointColorMode, number> = {
  rgb: 0,
  intensity: 1,
  elevation: 2,
  classification: 3,
};

const VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aIntensity;
attribute float aClass;

uniform float uPointSize;
uniform float uAttenuation;
uniform float uPixelRatio;
uniform float uColorMode;
uniform float uRamp;
uniform float uZMin;
uniform float uZMax;
uniform vec4 uClipPlane;
uniform float uClipEnabled;
uniform vec3 uFallbackColor;

varying vec3 vColor;
varying float vClipDist;

vec3 rampTurbo(float t) {
  t = clamp(t, 0.0, 1.0);
  const vec4 kRedVec4 = vec4(0.13572138, 4.61539260, -42.66032258, 132.13108234);
  const vec4 kGreenVec4 = vec4(0.09140261, 2.19418839, 4.84296658, -14.18503333);
  const vec4 kBlueVec4 = vec4(0.10667330, 12.64194608, -60.58204836, 110.36276771);
  const vec2 kRedVec2 = vec2(-152.94239396, 59.28637943);
  const vec2 kGreenVec2 = vec2(4.27729857, 2.82956604);
  const vec2 kBlueVec2 = vec2(-89.90310912, 27.34824973);
  vec4 v4 = vec4(1.0, t, t * t, t * t * t);
  vec2 v2 = v4.zw * v4.z;
  return clamp(vec3(
    dot(v4, kRedVec4) + dot(v2, kRedVec2),
    dot(v4, kGreenVec4) + dot(v2, kGreenVec2),
    dot(v4, kBlueVec4) + dot(v2, kBlueVec2)
  ), 0.0, 1.0);
}

vec3 rampViridis(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.267, 0.005, 0.329);
  vec3 c1 = vec3(0.191, 0.407, 0.556);
  vec3 c2 = vec3(0.208, 0.719, 0.473);
  vec3 c3 = vec3(0.993, 0.906, 0.144);
  if (t < 0.33) return mix(c0, c1, t / 0.33);
  if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
  return mix(c2, c3, (t - 0.66) / 0.34);
}

vec3 classColor(float cls) {
  int c = int(floor(cls + 0.5));
  if (c == 2) return vec3(0.68, 0.53, 0.36); // ground
  if (c == 3 || c == 4 || c == 5) return vec3(0.28, 0.76, 0.45); // vegetation
  if (c == 6) return vec3(0.92, 0.42, 0.38); // building
  if (c == 9) return vec3(0.28, 0.64, 0.96); // water
  if (c == 11) return vec3(0.56, 0.58, 0.62); // road
  return uFallbackColor;
}

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vClipDist = uClipEnabled > 0.5 ? dot(worldPos.xyz, uClipPlane.xyz) + uClipPlane.w : 1.0;

  if (uColorMode < 0.5) {
    vColor = aColor;
  } else if (uColorMode < 1.5) {
    float g = clamp(aIntensity, 0.08, 1.0);
    vColor = vec3(g);
  } else if (uColorMode < 2.5) {
    float t = (worldPos.y - uZMin) / max(0.0001, uZMax - uZMin);
    vColor = uRamp < 0.5 ? rampTurbo(t) : rampViridis(t);
  } else {
    vColor = classColor(aClass);
  }

  vec4 mvPos = viewMatrix * worldPos;
  gl_Position = projectionMatrix * mvPos;
  float base = uPointSize * uPixelRatio;
  gl_PointSize = uAttenuation > 0.5
    ? clamp(base * (42.0 / max(1.0, -mvPos.z)), 1.5, 24.0)
    : base;
}
`;

const FRAG = /* glsl */ `
varying vec3 vColor;
varying float vClipDist;

void main() {
  if (vClipDist < 0.0) discard;
  vec2 c = gl_PointCoord - vec2(0.5);
  float d2 = dot(c, c);
  if (d2 > 0.25) discard;
  float shade = 1.0 - d2 * 0.65;
  gl_FragColor = vec4(vColor * shade, 1.0);
}
`;

export function createPointCloudMaterial(opts: PointCloudMaterialOptions): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uPointSize: { value: opts.pointSize },
      uAttenuation: { value: opts.attenuation ? 1 : 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uColorMode: { value: MODE_INDEX[opts.colorMode] },
      uRamp: { value: opts.ramp === 'viridis' ? 1 : 0 },
      uZMin: { value: opts.zMin },
      uZMax: { value: opts.zMax },
      uClipPlane: {
        value: opts.clipPlane
          ? new THREE.Vector4(
              opts.clipPlane.normal.x,
              opts.clipPlane.normal.y,
              opts.clipPlane.normal.z,
              opts.clipPlane.constant,
            )
          : new THREE.Vector4(0, 1, 0, 0),
      },
      uClipEnabled: { value: opts.clipPlane ? 1 : 0 },
      uFallbackColor: { value: new THREE.Color('#6aa8f8') },
    },
  });
  return mat;
}

export function updatePointCloudMaterial(
  mat: THREE.ShaderMaterial,
  patch: Partial<PointCloudMaterialOptions>,
): void {
  if (patch.pointSize !== undefined) mat.uniforms.uPointSize!.value = patch.pointSize;
  if (patch.attenuation !== undefined) mat.uniforms.uAttenuation!.value = patch.attenuation ? 1 : 0;
  if (patch.colorMode !== undefined) mat.uniforms.uColorMode!.value = MODE_INDEX[patch.colorMode];
  if (patch.ramp !== undefined) mat.uniforms.uRamp!.value = patch.ramp === 'viridis' ? 1 : 0;
  if (patch.zMin !== undefined) mat.uniforms.uZMin!.value = patch.zMin;
  if (patch.zMax !== undefined) mat.uniforms.uZMax!.value = patch.zMax;
  if (patch.clipPlane !== undefined) {
    if (patch.clipPlane) {
      mat.uniforms.uClipEnabled!.value = 1;
      (mat.uniforms.uClipPlane!.value as THREE.Vector4).set(
        patch.clipPlane.normal.x,
        patch.clipPlane.normal.y,
        patch.clipPlane.normal.z,
        patch.clipPlane.constant,
      );
    } else {
      mat.uniforms.uClipEnabled!.value = 0;
    }
  }
}

/** Lightweight EDL screen-space contour enhancement shader applied over a depth+color RenderTarget. */
export function createEdlPostMaterial(width: number, height: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: null },
      tDepth: { value: null },
      uResolution: { value: new THREE.Vector2(Math.max(1, width), Math.max(1, height)) },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
      uStrength: { value: 1.4 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tColor;
      uniform sampler2D tDepth;
      uniform vec2 uResolution;
      uniform float uNear;
      uniform float uFar;
      uniform float uStrength;
      varying vec2 vUv;

      float linearDepth(vec2 uv) {
        float d = texture2D(tDepth, uv).x;
        float z = d * 2.0 - 1.0;
        return (2.0 * uNear * uFar) / max(0.0001, (uFar + uNear - z * (uFar - uNear)));
      }

      void main() {
        vec4 col = texture2D(tColor, vUv);
        float cDepth = texture2D(tDepth, vUv).x;
        if (cDepth >= 0.9999) {
          gl_FragColor = col;
          return;
        }
        float z0 = log2(max(0.001, linearDepth(vUv)));
        vec2 texel = vec2(1.5) / uResolution;
        float sum = 0.0;
        sum += max(0.0, z0 - log2(max(0.001, linearDepth(vUv + vec2(texel.x, 0.0)))));
        sum += max(0.0, z0 - log2(max(0.001, linearDepth(vUv - vec2(texel.x, 0.0)))));
        sum += max(0.0, z0 - log2(max(0.001, linearDepth(vUv + vec2(0.0, texel.y)))));
        sum += max(0.0, z0 - log2(max(0.001, linearDepth(vUv - vec2(0.0, texel.y)))));
        float shade = exp(-sum * uStrength * 2.4);
        gl_FragColor = vec4(col.rgb * shade, col.a);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
}
