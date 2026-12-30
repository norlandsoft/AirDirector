import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import {
  Box,
  Camera,
  Check,
  Compass,
  Eye,
  EyeOff,
  ExternalLink,
  Film,
  Grid3X3,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sun,
  Trash2,
  Video,
} from 'lucide-react';
import type {
  Venue3DAssetMetadata,
  Venue3DCameraPreset,
  Venue3DCameraRole,
} from '@airdirector/shared';

type LightingPreset = 'studio' | 'dark' | 'warm' | 'clay';
type PlayMode = 'off' | 'tour' | 'orbit';

const LENS_OPTIONS = [18, 24, 28, 35, 50, 85] as const;

/**
 * View-space Screen-Space Ambient Occlusion (SSAO) shader pass.
 * Reconstructs view-space positions & normals from the depth buffer and adds soft,
 * Cycles-like architectural contact shading in room corners, under cushions, and beneath furniture.
 */
const ArchitecturalSsaoShader = {
  uniforms: {
    tColor: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.DepthTexture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uInvProjection: { value: new THREE.Matrix4() },
    uProjection: { value: new THREE.Matrix4() },
    uRadius: { value: 0.62 },
    uBias: { value: 0.025 },
    uIntensity: { value: 0.52 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tColor;
    uniform sampler2D tDepth;
    uniform vec2 uResolution;
    uniform mat4 uInvProjection;
    uniform mat4 uProjection;
    uniform float uRadius;
    uniform float uBias;
    uniform float uIntensity;
    varying vec2 vUv;

    vec3 getViewPos(vec2 uv, float depth) {
      vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      vec4 view = uInvProjection * clip;
      return view.xyz / view.w;
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec4 baseColor = texture2D(tColor, vUv);
      float depth = texture2D(tDepth, vUv).x;
      if (depth >= 0.9999 || uIntensity <= 0.001) {
        gl_FragColor = baseColor;
        return;
      }

      vec3 pos = getViewPos(vUv, depth);
      vec3 dpdx = dFdx(pos);
      vec3 dpdy = dFdy(pos);
      vec3 normal = normalize(cross(dpdx, dpdy));

      float randAngle = hash12(gl_FragCoord.xy) * 6.2831853;
      vec3 tangent = normalize(vec3(cos(randAngle), sin(randAngle), 0.0) - normal * dot(vec3(cos(randAngle), sin(randAngle), 0.0), normal));
      vec3 bitangent = cross(normal, tangent);

      float occ = 0.0;
      const int SAMPLES = 16;
      for (int i = 0; i < SAMPLES; i++) {
        float fi = float(i) + 0.5;
        float r = sqrt(fi / float(SAMPLES));
        float theta = fi * 2.3999632 + randAngle;
        float zDir = 0.18 + 0.82 * fract(fi * 0.6180339);
        vec3 hemiDir = normalize(vec3(cos(theta) * r, sin(theta) * r, zDir));
        float scale = mix(0.15, 1.0, (fi / float(SAMPLES)) * (fi / float(SAMPLES)));
        vec3 samplePos = pos + (tangent * hemiDir.x + bitangent * hemiDir.y + normal * hemiDir.z) * (uRadius * scale);

        vec4 offset = uProjection * vec4(samplePos, 1.0);
        vec2 sampleUv = (offset.xy / offset.w) * 0.5 + 0.5;
        if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) continue;

        float sampleDepth = texture2D(tDepth, sampleUv).x;
        if (sampleDepth >= 0.9999) continue;
        vec3 actualPos = getViewPos(sampleUv, sampleDepth);
        float dz = actualPos.z - samplePos.z;
        float rangeCheck = smoothstep(0.0, 1.0, uRadius / max(0.001, abs(pos.z - actualPos.z)));
        if (dz > uBias) {
          occ += rangeCheck;
        }
      }

      float ao = 1.0 - (occ / float(SAMPLES));
      ao = pow(clamp(ao, 0.0, 1.0), 1.35);
      // Warm architectural ambient occlusion tint (avoids muddy grey shadows)
      vec3 aoTint = mix(vec3(0.84, 0.81, 0.78), vec3(1.0), ao);
      vec3 finalRgb = mix(baseColor.rgb, baseColor.rgb * aoTint * mix(0.55, 1.0, ao), uIntensity);
      gl_FragColor = vec4(finalRgb, baseColor.a);
    }
  `,
};

/**
 * Subtle bilateral-guided denoise pass that smooths SSAO dither while keeping sharp architectural edges crisp.
 */
const SoftBilateralDenoiseShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.DepthTexture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform vec2 uResolution;
    varying vec2 vUv;

    void main() {
      vec4 centerCol = texture2D(tDiffuse, vUv);
      float centerDepth = texture2D(tDepth, vUv).x;
      if (centerDepth >= 0.9999) {
        gl_FragColor = centerCol;
        return;
      }
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec3 sum = centerCol.rgb * 2.0;
      float wSum = 2.0;
      for (int x = -1; x <= 1; x++) {
        for (int y = -1; y <= 1; y++) {
          if (x == 0 && y == 0) continue;
          vec2 offUv = vUv + vec2(float(x), float(y)) * texel * 1.15;
          float d = texture2D(tDepth, offUv).x;
          float depthDiff = abs(d - centerDepth);
          float w = exp(-depthDiff * 2400.0) * 0.45;
          sum += texture2D(tDiffuse, offUv).rgb * w;
          wSum += w;
        }
      }
      gl_FragColor = vec4(sum / wSum, centerCol.a);
    }
  `,
};

function lensMmToVerticalFov(lensMm: number): number {
  const clamped = Math.max(10, Math.min(250, lensMm || 35));
  // Matches Blender 36mm full-frame horizontal sensor width at 16:9 aspect (sensor height = 20.25mm)
  return (2 * Math.atan(10.125 / clamped) * 180) / Math.PI;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function buildCameraGizmo(cam: Venue3DCameraPreset, isActive: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = `AirDirectorGizmo_${cam.id}`;

  const pos = new THREE.Vector3(...cam.position);
  const tgt = new THREE.Vector3(...cam.target);
  group.position.copy(pos);
  group.lookAt(tgt);

  const color = isActive ? 0x38bdf8 : 0xf59e0b;
  const bodyMat = new THREE.MeshBasicMaterial({
    color,
    wireframe: true,
    transparent: true,
    opacity: isActive ? 0.85 : 0.6,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.10, 0.18), bodyMat);
  group.add(body);

  // Frustum pyramid pointing along +Z (Three.js lookAt aligns +Z toward target)
  const frustumLen = isActive ? 0.85 : 0.55;
  const fovRad = THREE.MathUtils.degToRad(lensMmToVerticalFov(cam.lensMm));
  const halfH = Math.tan(fovRad * 0.5) * frustumLen;
  const halfW = halfH * (16 / 9);
  const tip = new THREE.Vector3(0, 0, 0);
  const corners = [
    new THREE.Vector3(-halfW, halfH, frustumLen),
    new THREE.Vector3(halfW, halfH, frustumLen),
    new THREE.Vector3(halfW, -halfH, frustumLen),
    new THREE.Vector3(-halfW, -halfH, frustumLen),
  ];
  const linePoints: THREE.Vector3[] = [];
  for (const c of corners) {
    linePoints.push(tip, c);
  }
  for (let i = 0; i < 4; i++) {
    linePoints.push(corners[i]!, corners[(i + 1) % 4]!);
  }
  const lineGeo = new THREE.BufferGeometry().setFromPoints(linePoints);
  const lineMat = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: isActive ? 0.95 : 0.55,
  });
  group.add(new THREE.LineSegments(lineGeo, lineMat));
  return group;
}

export interface Venue3DViewerProps {
  modelUrl: string;
  scope: 'global' | 'project';
  assetSha256: string;
  assetId?: string;
  assetTitle: string;
  metadata: Venue3DAssetMetadata | null;
  canEditCameras: boolean;
  isZh: boolean;
  onCamerasSaved?: (updated: Venue3DAssetMetadata) => void;
  onSnapshotSaved?: (info: { title: string; count: number }) => void;
}

export function Venue3DViewer({
  modelUrl,
  scope,
  assetSha256,
  assetId,
  assetTitle,
  metadata,
  canEditCameras,
  isZh,
  onCamerasSaved,
  onSnapshotSaved,
}: Venue3DViewerProps): React.JSX.Element {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const renderPipelineRef = useRef<{
    renderFrame: () => void;
    resize: (w: number, h: number) => void;
    setAoIntensity: (v: number) => void;
  } | null>(null);
  const modelRootRef = useRef<THREE.Object3D | null>(null);
  const gizmoGroupRef = useRef<THREE.Group | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const lightsRef = useRef<{
    hemi: THREE.HemisphereLight;
    key: THREE.DirectionalLight;
    fill: THREE.DirectionalLight;
    rim: THREE.DirectionalLight;
    ambient: THREE.AmbientLight;
  } | null>(null);
  const originalMaterialsRef = useRef<Map<THREE.Mesh, THREE.Material | THREE.Material[]>>(new Map());
  const clayMaterialRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const modelBoundsRef = useRef<{ center: THREE.Vector3; radius: number }>({
    center: new THREE.Vector3(0, 1, 0),
    radius: 8,
  });

  // Smooth fly-to animation state
  const animRef = useRef<{
    active: boolean;
    startMs: number;
    durationMs: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    fromFov: number;
    toFov: number;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<Venue3DCameraPreset[]>(() => metadata?.cameras ?? []);
  const [activeCameraId, setActiveCameraId] = useState<string | null>(
    () => metadata?.cameras?.[0]?.id ?? null
  );
  const [lensMm, setLensMm] = useState<number>(() => metadata?.cameras?.[0]?.lensMm ?? 35);
  const [lighting, setLighting] = useState<LightingPreset>('studio');
  const [playMode, setPlayMode] = useState<PlayMode>('off');
  const [showGizmos, setShowGizmos] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [showViewfinder, setShowViewfinder] = useState(true);

  const [newCamName, setNewCamName] = useState('');
  const [savingCameras, setSavingCameras] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const playModeRef = useRef<PlayMode>('off');
  playModeRef.current = playMode;
  const camerasRef = useRef<Venue3DCameraPreset[]>(cameras);
  camerasRef.current = cameras;
  const tourStateRef = useRef<{ index: number; nextSwitchAt: number }>({
    index: 0,
    nextSwitchAt: 0,
  });

  useEffect(() => {
    setCameras(metadata?.cameras ?? []);
    setActiveCameraId(metadata?.cameras?.[0]?.id ?? null);
    setLensMm(metadata?.cameras?.[0]?.lensMm ?? 35);
  }, [assetSha256, metadata]);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), 3200);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  const applyLightingPreset = useCallback((mode: LightingPreset) => {
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    const lights = lightsRef.current;
    const model = modelRootRef.current;
    if (!scene || !lights) return;

    const { radius } = modelBoundsRef.current;
    if (mode === 'studio') {
      const bg = 0xe8e5e0;
      scene.background = new THREE.Color(bg);
      scene.fog = new THREE.Fog(bg, Math.max(radius * 2.8, 28), Math.max(radius * 7.8, 85));
      scene.environmentIntensity = 0.62;
      if (renderer) renderer.toneMappingExposure = 0.96;
      renderPipelineRef.current?.setAoIntensity(0.56);
      lights.ambient.intensity = 0.14;
      lights.hemi.color.setHex(0xfffefb);
      lights.hemi.groundColor.setHex(0xcbc2b5);
      lights.hemi.intensity = 0.68;
      lights.key.color.setHex(0xfff6ea);
      lights.key.intensity = 1.42;
      lights.fill.color.setHex(0xd6e4f7);
      lights.fill.intensity = 0.42;
      lights.rim.color.setHex(0xfff4e6);
      lights.rim.intensity = 0.28;
    } else if (mode === 'dark') {
      const bg = 0x11151e;
      scene.background = new THREE.Color(bg);
      scene.fog = new THREE.Fog(bg, Math.max(radius * 3.0, 30), Math.max(radius * 8.5, 95));
      scene.environmentIntensity = 0.45;
      if (renderer) renderer.toneMappingExposure = 0.98;
      renderPipelineRef.current?.setAoIntensity(0.46);
      lights.ambient.intensity = 0.10;
      lights.hemi.color.setHex(0xd4e0f2);
      lights.hemi.groundColor.setHex(0x283040);
      lights.hemi.intensity = 0.48;
      lights.key.color.setHex(0xfff1dc);
      lights.key.intensity = 1.48;
      lights.fill.color.setHex(0x7aa2f7);
      lights.fill.intensity = 0.44;
      lights.rim.color.setHex(0x9ec5ff);
      lights.rim.intensity = 0.34;
    } else if (mode === 'warm') {
      const bg = 0x1e1814;
      scene.background = new THREE.Color(bg);
      scene.fog = new THREE.Fog(bg, Math.max(radius * 3.0, 30), Math.max(radius * 8.5, 95));
      scene.environmentIntensity = 0.42;
      if (renderer) renderer.toneMappingExposure = 0.98;
      renderPipelineRef.current?.setAoIntensity(0.50);
      lights.ambient.intensity = 0.08;
      lights.hemi.color.setHex(0xffd7a8);
      lights.hemi.groundColor.setHex(0x3a2a20);
      lights.hemi.intensity = 0.46;
      lights.key.color.setHex(0xffc380);
      lights.key.intensity = 1.65;
      lights.fill.color.setHex(0x637db0);
      lights.fill.intensity = 0.34;
      lights.rim.color.setHex(0xffd8a8);
      lights.rim.intensity = 0.36;
    } else {
      // clay white-box
      const bg = 0xd8dce2;
      scene.background = new THREE.Color(bg);
      scene.fog = new THREE.Fog(bg, Math.max(radius * 2.8, 28), Math.max(radius * 7.8, 85));
      scene.environmentIntensity = 0.44;
      if (renderer) renderer.toneMappingExposure = 0.94;
      renderPipelineRef.current?.setAoIntensity(0.64);
      lights.ambient.intensity = 0.14;
      lights.hemi.color.setHex(0xffffff);
      lights.hemi.groundColor.setHex(0x919aa8);
      lights.hemi.intensity = 0.60;
      lights.key.color.setHex(0xfffdf9);
      lights.key.intensity = 1.36;
      lights.fill.color.setHex(0xcbd5e1);
      lights.fill.intensity = 0.38;
      lights.rim.color.setHex(0xffffff);
      lights.rim.intensity = 0.24;
    }

    if (model) {
      if (!clayMaterialRef.current) {
        clayMaterialRef.current = new THREE.MeshStandardMaterial({
          color: 0xc8cdd6,
          roughness: 0.88,
          metalness: 0.02,
          envMapIntensity: 0.46,
        });
      }
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (mode === 'clay') {
            mesh.material = clayMaterialRef.current!;
          } else {
            const orig = originalMaterialsRef.current.get(mesh);
            if (orig) mesh.material = orig;
          }
        }
      });
    }
  }, []);

  const flyToCamera = useCallback((preset: Venue3DCameraPreset, durationMs = 750) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    setActiveCameraId(preset.id);
    setLensMm(preset.lensMm);
    animRef.current = {
      active: true,
      startMs: performance.now(),
      durationMs,
      fromPos: cam.position.clone(),
      toPos: new THREE.Vector3(...preset.position),
      fromTarget: ctrl.target.clone(),
      toTarget: new THREE.Vector3(...preset.target),
      fromFov: cam.fov,
      toFov: lensMmToVerticalFov(preset.lensMm),
    };
  }, []);

  const rebuildGizmos = useCallback(
    (camList: Venue3DCameraPreset[], currentActiveId: string | null, visible: boolean) => {
      const group = gizmoGroupRef.current;
      if (!group) return;
      while (group.children.length > 0) {
        const child = group.children[0]!;
        group.remove(child);
        child.traverse((node) => {
          if ((node as THREE.Mesh).geometry) (node as THREE.Mesh).geometry.dispose();
          const mat = (node as THREE.Mesh).material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else if (mat) mat.dispose();
        });
      }
      group.visible = visible;
      if (!visible) return;
      for (const cam of camList) {
        // Hide the gizmo of the exact camera we're looking from so it doesn't obstruct the lens
        if (cam.id === currentActiveId) continue;
        group.add(buildCameraGizmo(cam, false));
      }
    },
    []
  );

  useEffect(() => {
    rebuildGizmos(cameras, activeCameraId, showGizmos);
  }, [cameras, activeCameraId, showGizmos, rebuildGizmos]);

  useEffect(() => {
    if (gridRef.current) {
      gridRef.current.visible = showGrid;
    }
  }, [showGrid]);

  useEffect(() => {
    applyLightingPreset(lighting);
  }, [lighting, applyLightingPreset]);

  useEffect(() => {
    const cam = cameraRef.current;
    if (!cam) return;
    cam.fov = lensMmToVerticalFov(lensMm);
    cam.updateProjectionMatrix();
  }, [lensMm]);

  // Initialize Three.js scene, renderer, OrbitControls, and load GLB
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xe8e5e0);
    scene.fog = new THREE.Fog(0xe8e5e0, 28, 85);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      lensMmToVerticalFov(metadata?.cameras?.[0]?.lensMm ?? 35),
      width / height,
      0.08,
      280
    );
    camera.position.set(0, 10, 12);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Realistic studio RoomEnvironment IBL for natural architectural reflections & soft indirect bounce
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.62;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // Post-processing pipeline: HDR Scene + DepthTexture -> Architectural SSAO -> Bilateral Denoise -> ACES Filmic Output -> SMAA
    const initRtW = Math.max(1, Math.floor(width * dpr));
    const initRtH = Math.max(1, Math.floor(height * dpr));
    const depthTex = new THREE.DepthTexture(initRtW, initRtH, THREE.UnsignedIntType);
    const sceneRT = new THREE.WebGLRenderTarget(initRtW, initRtH, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      depthTexture: depthTex,
    });

    const composerRT = new THREE.WebGLRenderTarget(initRtW, initRtH, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    const composer = new EffectComposer(renderer, composerRT);
    composer.setPixelRatio(dpr);
    composer.setSize(width, height);

    const ssaoPass = new ShaderPass(ArchitecturalSsaoShader, 'tUnused');
    ssaoPass.uniforms.tColor.value = sceneRT.texture;
    ssaoPass.uniforms.tDepth.value = depthTex;
    ssaoPass.uniforms.uResolution.value.set(initRtW, initRtH);

    const blurPass = new ShaderPass(SoftBilateralDenoiseShader);
    blurPass.uniforms.tDepth.value = depthTex;
    blurPass.uniforms.uResolution.value.set(initRtW, initRtH);

    const outputPass = new OutputPass();
    const smaaPass = new SMAAPass();

    composer.addPass(ssaoPass);
    composer.addPass(blurPass);
    composer.addPass(outputPass);
    composer.addPass(smaaPass);

    const renderPipeline = {
      renderFrame: (): void => {
        // Pass 1: Render scene into HDR color + depth target
        renderer.setRenderTarget(sceneRT);
        renderer.clear();
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);

        // Pass 2: Run SSAO + bilateral denoise + ACES Output + SMAA
        ssaoPass.uniforms.tColor.value = sceneRT.texture;
        ssaoPass.uniforms.uInvProjection.value.copy(camera.projectionMatrixInverse);
        ssaoPass.uniforms.uProjection.value.copy(camera.projectionMatrix);
        composer.render();
      },
      resize: (w: number, h: number): void => {
        const curDpr = renderer.getPixelRatio();
        const rtW = Math.max(1, Math.floor(w * curDpr));
        const rtH = Math.max(1, Math.floor(h * curDpr));
        renderer.setSize(w, h, false);
        sceneRT.setSize(rtW, rtH);
        composer.setPixelRatio(curDpr);
        composer.setSize(w, h);
        ssaoPass.uniforms.uResolution.value.set(rtW, rtH);
        blurPass.uniforms.uResolution.value.set(rtW, rtH);
      },
      setAoIntensity: (v: number): void => {
        ssaoPass.uniforms.uIntensity.value = v;
      },
    };
    renderPipelineRef.current = renderPipeline;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.screenSpacePanning = true;
    controls.maxDistance = 140;
    controls.minDistance = 0.2;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.addEventListener('start', () => {
      // User manual drag cancels active fly animation and auto playback
      animRef.current = null;
      if (playModeRef.current !== 'off') {
        setPlayMode('off');
      }
    });
    controlsRef.current = controls;

    // Calibrated architectural key/fill/rim/hemisphere studio rig
    const ambient = new THREE.AmbientLight(0xffffff, 0.14);
    const hemi = new THREE.HemisphereLight(0xfffefb, 0xcbc2b5, 0.68);
    const key = new THREE.DirectionalLight(0xfff6ea, 1.42);
    key.position.set(14, 22, 12);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 85;
    key.shadow.camera.left = -20;
    key.shadow.camera.right = 20;
    key.shadow.camera.top = 20;
    key.shadow.camera.bottom = -20;
    key.shadow.bias = -0.00035;
    key.shadow.normalBias = 0.025;
    key.shadow.radius = 4.5;

    const fill = new THREE.DirectionalLight(0xd6e4f7, 0.42);
    fill.position.set(-14, 12, -12);

    const rim = new THREE.DirectionalLight(0xfff4e6, 0.28);
    rim.position.set(-10, 16, 16);

    scene.add(ambient, hemi, key, key.target, fill, rim);
    lightsRef.current = { hemi, key, fill, rim, ambient };

    // Seamless warm studio infinity sweep floor catching ultra-soft architectural contact shadows
    const shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(180, 180),
      new THREE.ShadowMaterial({ opacity: 0.17 })
    );
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.position.y = -0.27;
    shadowFloor.receiveShadow = true;
    scene.add(shadowFloor);

    const grid = new THREE.GridHelper(40, 40, 0x94a3b8, 0xb8c2cf);
    grid.position.y = -0.26;
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.22;
    grid.visible = showGrid;
    scene.add(grid);
    gridRef.current = grid;

    const gizmos = new THREE.Group();
    scene.add(gizmos);
    gizmoGroupRef.current = gizmos;

    // Load .glb model via fetch + GLTFLoader.parse (compatible with custom airmedia:// protocol)
    setLoading(true);
    setLoadError(null);
    originalMaterialsRef.current.clear();

    fetch(modelUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buffer) => {
        if (disposed) return;
        const loader = new GLTFLoader();
        loader.parse(
          buffer,
          '',
          (gltf) => {
            if (disposed) return;
            const root = gltf.scene;
            const embeddedLights: THREE.Object3D[] = [];
            root.traverse((obj) => {
              // Strip uncalibrated Blender KHR_lights_punctual lights that blow out WebGL exposure
              if ((obj as THREE.Light).isLight) {
                embeddedLights.push(obj);
                return;
              }
              if ((obj as THREE.Mesh).isMesh) {
                const mesh = obj as THREE.Mesh;
                mesh.castShadow = true;
                mesh.receiveShadow = true;
                const tuneMat = (m: THREE.Material): void => {
                  if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
                    m.envMapIntensity = 0.62;
                    // Pure solid-color architectural aesthetic: clamp pure-white surfaces so SSAO & shadows stay creamy and readable
                    if (!m.map && m.color.r > 0.88 && m.color.g > 0.88 && m.color.b > 0.88) {
                      m.color.setRGB(0.86, 0.85, 0.83);
                    }
                    if (m.transparent && m.opacity < 0.95) {
                      m.depthWrite = false;
                      m.roughness = Math.min(m.roughness, 0.08);
                    }
                    m.needsUpdate = true;
                  }
                };
                if (Array.isArray(mesh.material)) {
                  mesh.material.forEach(tuneMat);
                } else if (mesh.material) {
                  tuneMat(mesh.material);
                }
                originalMaterialsRef.current.set(mesh, mesh.material);
              }
            });
            for (const lightObj of embeddedLights) {
              lightObj.parent?.remove(lightObj);
            }
            scene.add(root);
            modelRootRef.current = root;

            const box = new THREE.Box3().setFromObject(root);
            const center = new THREE.Vector3(0, 1, 0);
            const size = new THREE.Vector3(10, 3, 10);
            if (!box.isEmpty()) {
              box.getCenter(center);
              box.getSize(size);
            }
            const radius = Math.max(size.length() * 0.5, 3);
            modelBoundsRef.current = { center, radius };
            const floorY = box.isEmpty() ? -0.02 : box.min.y - 0.015;
            grid.position.y = floorY;
            shadowFloor.position.y = floorY - 0.005;

            // Dynamically fit shadow camera frustum to actual venue bounds for crisp architectural shadows
            const shadowHalf = Math.max(radius * 1.35, 8);
            key.position.set(
              center.x + radius * 1.15,
              center.y + radius * 1.65,
              center.z + radius * 0.95
            );
            key.target.position.copy(center);
            key.target.updateMatrixWorld();
            key.shadow.camera.left = -shadowHalf;
            key.shadow.camera.right = shadowHalf;
            key.shadow.camera.top = shadowHalf;
            key.shadow.camera.bottom = -shadowHalf;
            key.shadow.camera.near = 0.5;
            key.shadow.camera.far = Math.max(radius * 5.0, 45);
            key.shadow.camera.updateProjectionMatrix();

            // If GLB had embedded cameras and metadata had none, extract them
            const initialCams = camerasRef.current;
            if (initialCams.length > 0) {
              const first = initialCams[0]!;
              camera.position.set(...first.position);
              controls.target.set(...first.target);
              camera.fov = lensMmToVerticalFov(first.lensMm);
              camera.updateProjectionMatrix();
              controls.update();
            } else {
              const dist = radius * 1.85;
              const overviewPos: [number, number, number] = [
                Number((center.x + dist * 0.15).toFixed(3)),
                Number((center.y + dist * 0.85).toFixed(3)),
                Number((center.z + dist * 0.95).toFixed(3)),
              ];
              const overviewTarget: [number, number, number] = [
                Number(center.x.toFixed(3)),
                Number(center.y.toFixed(3)),
                Number(center.z.toFixed(3)),
              ];
              camera.position.set(...overviewPos);
              controls.target.set(...overviewTarget);
              controls.update();
              const autoCam: Venue3DCameraPreset = {
                id: 'CAM_01_OVERVIEW',
                name: isZh ? '鸟瞰总览 (35mm)' : 'Overview (35mm)',
                role: 'overview',
                lensMm: 35,
                position: overviewPos,
                target: overviewTarget,
              };
              setCameras([autoCam]);
              setActiveCameraId(autoCam.id);
            }

            applyLightingPreset(lighting);
            rebuildGizmos(camerasRef.current, activeCameraId, showGizmos);
            setLoading(false);
          },
          (err) => {
            if (disposed) return;
            setLoadError(err instanceof Error ? err.message : String(err));
            setLoading(false);
          }
        );
      })
      .catch((err) => {
        if (disposed) return;
        setLoadError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    // ResizeObserver
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || disposed) return;
      const w = Math.max(Math.floor(entry.contentRect.width), 100);
      const h = Math.max(Math.floor(entry.contentRect.height), 100);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderPipeline.resize(w, h);
    });
    ro.observe(container);

    // Animation loop
    let lastTime = performance.now();
    const tick = (now: number): void => {
      if (disposed) return;
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      // Fly-to interpolation
      const anim = animRef.current;
      if (anim && anim.active) {
        const rawT = Math.min(1, (now - anim.startMs) / Math.max(1, anim.durationMs));
        const t = easeInOutCubic(rawT);
        camera.position.lerpVectors(anim.fromPos, anim.toPos, t);
        controls.target.lerpVectors(anim.fromTarget, anim.toTarget, t);
        camera.fov = THREE.MathUtils.lerp(anim.fromFov, anim.toFov, t);
        camera.updateProjectionMatrix();
        if (rawT >= 1) {
          animRef.current = null;
        }
      } else if (playModeRef.current === 'orbit') {
        const { center } = modelBoundsRef.current;
        const offset = camera.position.clone().sub(center);
        const angle = dt * 0.42;
        offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
        camera.position.copy(center).add(offset);
        controls.target.lerp(center, Math.min(1, dt * 4));
      } else if (playModeRef.current === 'tour') {
        const list = camerasRef.current;
        if (list.length > 0 && now >= tourStateRef.current.nextSwitchAt) {
          const idx = tourStateRef.current.index % list.length;
          const nextCam = list[idx]!;
          tourStateRef.current.index = (idx + 1) % list.length;
          tourStateRef.current.nextSwitchAt = now + 3200;
          setActiveCameraId(nextCam.id);
          setLensMm(nextCam.lensMm);
          animRef.current = {
            active: true,
            startMs: now,
            durationMs: 1450,
            fromPos: camera.position.clone(),
            toPos: new THREE.Vector3(...nextCam.position),
            fromTarget: controls.target.clone(),
            toTarget: new THREE.Vector3(...nextCam.target),
            fromFov: camera.fov,
            toFov: lensMmToVerticalFov(nextCam.lensMm),
          };
        }
      }

      controls.update();
      renderPipeline.renderFrame();
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      composer.dispose();
      composerRT.dispose();
      sceneRT.dispose();
      depthTex.dispose();
      envRT.dispose();
      renderPipelineRef.current = null;
      if (clayMaterialRef.current) {
        clayMaterialRef.current.dispose();
        clayMaterialRef.current = null;
      }
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
          else mesh.material.dispose();
        }
      });
      renderer.dispose();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      modelRootRef.current = null;
      gizmoGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelUrl]);

  const persistCameras = useCallback(
    async (nextCameras: Venue3DCameraPreset[], successMsg: string) => {
      setCameras(nextCameras);
      if (!canEditCameras || !window.airDirector) {
        setToastMsg(successMsg);
        return;
      }
      setSavingCameras(true);
      try {
        const updated = await window.airDirector.saveVenue3dCameras({
          scope,
          sha256: assetSha256,
          assetId,
          cameras: nextCameras,
        });
        if (updated) {
          onCamerasSaved?.(updated);
        }
        setToastMsg(successMsg);
      } catch (err) {
        setToastMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setSavingCameras(false);
      }
    },
    [assetId, assetSha256, canEditCameras, onCamerasSaved, scope]
  );

  const handleAddCurrentCamera = async (): Promise<void> => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const idx = cameras.length + 1;
    const id = `CAM_${String(idx).padStart(2, '0')}_${Date.now().toString(36).slice(-3).toUpperCase()}`;
    const trimmedName = newCamName.trim();
    const role: Venue3DCameraRole =
      cam.position.y > 4.5 ? 'overview' : lensMm <= 28 ? 'wide' : lensMm >= 50 ? 'closeup' : 'medium';
    const nextCam: Venue3DCameraPreset = {
      id,
      name:
        trimmedName ||
        (isZh ? `自定义机位 ${idx} (${lensMm}mm)` : `Camera ${idx} (${lensMm}mm)`),
      role,
      lensMm,
      position: [
        Number(cam.position.x.toFixed(3)),
        Number(cam.position.y.toFixed(3)),
        Number(cam.position.z.toFixed(3)),
      ],
      target: [
        Number(ctrl.target.x.toFixed(3)),
        Number(ctrl.target.y.toFixed(3)),
        Number(ctrl.target.z.toFixed(3)),
      ],
    };
    const nextList = [...cameras, nextCam];
    setActiveCameraId(nextCam.id);
    setNewCamName('');
    await persistCameras(
      nextList,
      isZh ? `已布置新机位「${nextCam.name}」` : `Added camera "${nextCam.name}"`
    );
  };

  const handleUpdateActiveCamera = async (): Promise<void> => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl || !activeCameraId) return;
    const nextList = cameras.map((c) =>
      c.id === activeCameraId
        ? {
            ...c,
            lensMm,
            position: [
              Number(cam.position.x.toFixed(3)),
              Number(cam.position.y.toFixed(3)),
              Number(cam.position.z.toFixed(3)),
            ] as [number, number, number],
            target: [
              Number(ctrl.target.x.toFixed(3)),
              Number(ctrl.target.y.toFixed(3)),
              Number(ctrl.target.z.toFixed(3)),
            ] as [number, number, number],
          }
        : c
    );
    await persistCameras(
      nextList,
      isZh ? '已更新当前机位坐标与焦段' : 'Updated active camera transform'
    );
  };

  const handleDeleteCamera = async (camId: string): Promise<void> => {
    const nextList = cameras.filter((c) => c.id !== camId);
    if (activeCameraId === camId) {
      setActiveCameraId(nextList[0]?.id ?? null);
    }
    await persistCameras(nextList, isZh ? '已移除机位' : 'Removed camera');
  };

  const handleEyeLevelJump = (): void => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    setPlayMode('off');
    const { center } = modelBoundsRef.current;
    const dir = new THREE.Vector3().subVectors(ctrl.target, cam.position);
    dir.y = 0;
    if (dir.lengthSq() < 0.01) dir.set(0, 0, -1);
    dir.normalize();
    const eyePos = new THREE.Vector3(
      THREE.MathUtils.lerp(cam.position.x, center.x, 0.45),
      1.55,
      THREE.MathUtils.lerp(cam.position.z, center.z, 0.45)
    );
    const eyeTarget = eyePos.clone().add(dir.multiplyScalar(3.0));
    eyeTarget.y = 1.25;
    animRef.current = {
      active: true,
      startMs: performance.now(),
      durationMs: 650,
      fromPos: cam.position.clone(),
      toPos: eyePos,
      fromTarget: ctrl.target.clone(),
      toTarget: eyeTarget,
      fromFov: cam.fov,
      toFov: lensMmToVerticalFov(28),
    };
    setLensMm(28);
  };

  const captureCameraToPngDataUrl = useCallback(
    (camPreset?: Venue3DCameraPreset): string | null => {
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (!renderer || !scene || !camera || !controls) return null;

      const prevPos = camera.position.clone();
      const prevTarget = controls.target.clone();
      const prevFov = camera.fov;
      const prevAspect = camera.aspect;
      const prevSize = new THREE.Vector2();
      renderer.getSize(prevSize);
      const prevPixelRatio = renderer.getPixelRatio();
      const prevGizmoVis = gizmoGroupRef.current?.visible ?? false;
      const prevGridVis = gridRef.current?.visible ?? false;

      try {
        if (gizmoGroupRef.current) gizmoGroupRef.current.visible = false;
        if (gridRef.current) gridRef.current.visible = false;

        if (camPreset) {
          camera.position.set(...camPreset.position);
          camera.fov = lensMmToVerticalFov(camPreset.lensMm);
          camera.lookAt(...camPreset.target);
        }

        // Render clean 1920x1080 16:9 cinema plate with full SSAO + soft studio lighting + SMAA
        renderer.setPixelRatio(1);
        camera.aspect = 16 / 9;
        camera.updateProjectionMatrix();
        if (renderPipelineRef.current) {
          renderPipelineRef.current.resize(1920, 1080);
          renderPipelineRef.current.renderFrame();
        } else {
          renderer.setSize(1920, 1080, false);
          renderer.render(scene, camera);
        }
        return renderer.domElement.toDataURL('image/png');
      } finally {
        renderer.setPixelRatio(prevPixelRatio);
        camera.position.copy(prevPos);
        camera.fov = prevFov;
        camera.aspect = prevAspect;
        camera.lookAt(prevTarget);
        camera.updateProjectionMatrix();
        controls.target.copy(prevTarget);
        controls.update();
        if (gizmoGroupRef.current) gizmoGroupRef.current.visible = prevGizmoVis;
        if (gridRef.current) gridRef.current.visible = prevGridVis;
        if (renderPipelineRef.current) {
          renderPipelineRef.current.resize(prevSize.x, prevSize.y);
          renderPipelineRef.current.renderFrame();
        } else {
          renderer.setSize(prevSize.x, prevSize.y, false);
          renderer.render(scene, camera);
        }
      }
    },
    []
  );

  const activeCamera = useMemo(
    () => cameras.find((c) => c.id === activeCameraId) ?? null,
    [cameras, activeCameraId]
  );

  const handleCaptureCurrentPlate = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || capturing) return;
    setCapturing(true);
    try {
      const dataUrl = captureCameraToPngDataUrl();
      if (!dataUrl) throw new Error('WebGL 视口尚未就绪');
      const camLabel = activeCamera?.name ?? `${lensMm}mm 视角`;
      const targetCategory = scope === 'global' ? 'locations' : 'blank_scenes';
      const safeStem = `${assetTitle}_${camLabel}`.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 64);
      await bridge.saveVenue3dSnapshot({
        scope,
        category: targetCategory,
        dataUrl,
        title: `${assetTitle} · ${camLabel}`,
        fileName: `${safeStem}.png`,
        cameraName: camLabel,
        lensMm,
        venueSha256: assetSha256,
        venueTitle: assetTitle,
        tags: ['3d机位图', '一致场地'],
      });
      setToastMsg(
        isZh
          ? `已拍摄「${camLabel}」16:9 场景参考图并入库！`
          : `Saved 16:9 reference plate for "${camLabel}"!`
      );
      onSnapshotSaved?.({ title: `${assetTitle} · ${camLabel}`, count: 1 });
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCapturing(false);
    }
  };

  const handleBatchCaptureAllPlates = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || capturing || cameras.length === 0) return;
    setCapturing(true);
    setPlayMode('off');
    try {
      const targetCategory = scope === 'global' ? 'locations' : 'blank_scenes';
      let count = 0;
      for (const cam of cameras) {
        const dataUrl = captureCameraToPngDataUrl(cam);
        if (!dataUrl) continue;
        const safeStem = `${assetTitle}_${cam.id}_${cam.name}`
          .replace(/[\\/:*?"<>|\s]+/g, '_')
          .slice(0, 72);
        await bridge.saveVenue3dSnapshot({
          scope,
          category: targetCategory,
          dataUrl,
          title: `${assetTitle} · ${cam.name}`,
          fileName: `${safeStem}.png`,
          cameraName: cam.name,
          lensMm: cam.lensMm,
          venueSha256: assetSha256,
          venueTitle: assetTitle,
          tags: ['3d机位图', '多机位一致', cam.role ?? 'custom'],
        });
        count += 1;
      }
      setToastMsg(
        isZh
          ? `已批量拍出 ${count} 张一致机位参考图并写入资产库！`
          : `Captured ${count} spatially consistent camera plates to Asset Library!`
      );
      onSnapshotSaved?.({ title: assetTitle, count });
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCapturing(false);
    }
  };

  const handleOpenInBlender = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !metadata?.blendRelPath) return;
    const res = await bridge.openVenue3dInBlender({
      scope,
      blendRelPath: metadata.blendRelPath,
    });
    if (!res.ok) {
      setToastMsg(res.error || (isZh ? '无法打开 Blender 工程' : 'Failed to open .blend'));
    }
  };

  const togglePlayTour = (): void => {
    if (playMode === 'tour') {
      setPlayMode('off');
    } else {
      tourStateRef.current = { index: 0, nextSwitchAt: performance.now() };
      setPlayMode('tour');
    }
  };

  const togglePlayOrbit = (): void => {
    setPlayMode((prev) => (prev === 'orbit' ? 'off' : 'orbit'));
  };

  return (
    <div
      className="flex h-full w-full min-h-0 flex-col lg:flex-row overflow-hidden rounded-lg border border-white/12 bg-[#0d111a] shadow-2xl"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Left: Interactive WebGL 3D Viewport */}
      <div className="relative flex flex-1 min-w-0 min-h-[320px] flex-col overflow-hidden bg-[#141821]">
        {/* Top Floating Viewport Controls */}
        <div className="pointer-events-auto absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2">
          {/* Play / Playback Mode Controls */}
          <div className="flex items-center gap-1 rounded-lg border border-white/12 bg-black/70 p-1 backdrop-blur-md">
            <button
              type="button"
              onClick={togglePlayTour}
              disabled={cameras.length === 0}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                playMode === 'tour'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-200 hover:bg-white/10 disabled:opacity-40'
              }`}
            >
              {playMode === 'tour' ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{isZh ? '机位巡游播放' : 'Camera Tour'}</span>
            </button>
            <button
              type="button"
              onClick={togglePlayOrbit}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                playMode === 'orbit'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <RefreshCw className={`h-3 w-3 ${playMode === 'orbit' ? 'animate-spin' : ''}`} />
              <span>{isZh ? '360° 环绕' : '360° Orbit'}</span>
            </button>
            <button
              type="button"
              onClick={handleEyeLevelJump}
              title={isZh ? '切换到室内 1.55m 人眼平视机位' : 'Jump to 1.55m eye-level view'}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-200 transition hover:bg-white/10"
            >
              <Compass className="h-3.5 w-3.5 text-emerald-400" />
              <span>{isZh ? '人眼视角' : 'Eye Level'}</span>
            </button>
            {cameras[0] && (
              <button
                type="button"
                onClick={() => {
                  setPlayMode('off');
                  flyToCamera(cameras[0]!);
                }}
                title={isZh ? '重置到鸟瞰总览视角' : 'Reset to overview'}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-200 transition hover:bg-white/10"
              >
                <RotateCcw className="h-3 w-3 text-slate-300" />
                <span>{isZh ? '总览' : 'Overview'}</span>
              </button>
            )}
          </div>

          {/* Shading & Overlays */}
          <div className="flex items-center gap-1 rounded-lg border border-white/12 bg-black/70 p-1 backdrop-blur-md">
            {(
              [
                { id: 'studio', zh: '日光沙盘', en: 'Studio' },
                { id: 'dark', zh: '暗室', en: 'Dark' },
                { id: 'warm', zh: '暖光', en: 'Warm' },
                { id: 'clay', zh: '白模', en: 'Clay' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setLighting(m.id)}
                className={`rounded-md px-2 py-1 text-[10px] font-medium transition ${
                  lighting === m.id
                    ? 'bg-white/20 text-white'
                    : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                {isZh ? m.zh : m.en}
              </button>
            ))}
            <div className="mx-0.5 h-4 w-px bg-white/15" />
            <button
              type="button"
              onClick={() => setShowGizmos((v) => !v)}
              title={isZh ? '显示/隐藏 3D 机位锥体' : 'Toggle 3D camera gizmos'}
              className={`rounded-md p-1 transition ${
                showGizmos ? 'bg-amber-500/25 text-amber-300' : 'text-slate-400 hover:bg-white/10'
              }`}
            >
              <Video className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowGrid((v) => !v)}
              title={isZh ? '显示/隐藏地面网格' : 'Toggle ground grid'}
              className={`rounded-md p-1 transition ${
                showGrid ? 'bg-blue-500/25 text-blue-300' : 'text-slate-400 hover:bg-white/10'
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowViewfinder((v) => !v)}
              title={isZh ? '显示/隐藏 16:9 取景框安全线' : 'Toggle 16:9 viewfinder guides'}
              className={`rounded-md p-1 transition ${
                showViewfinder ? 'bg-emerald-500/25 text-emerald-300' : 'text-slate-400 hover:bg-white/10'
              }`}
            >
              {showViewfinder ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* WebGL Canvas Container */}
        <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />

        {/* Subtle 16:9 Cinema Viewfinder Overlay */}
        {showViewfinder && !loading && !loadError && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-12">
            <div className="relative aspect-video max-h-full max-w-full w-full border border-white/25 shadow-[0_0_0_9999px_rgba(0,0,0,0.08)]">
              <span className="absolute -top-0.5 -left-0.5 h-3.5 w-3.5 border-t-2 border-l-2 border-cyan-400/80" />
              <span className="absolute -top-0.5 -right-0.5 h-3.5 w-3.5 border-t-2 border-r-2 border-cyan-400/80" />
              <span className="absolute -bottom-0.5 -left-0.5 h-3.5 w-3.5 border-b-2 border-l-2 border-cyan-400/80" />
              <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 border-b-2 border-r-2 border-cyan-400/80" />
              <div className="mono absolute bottom-2 left-2.5 rounded bg-black/65 px-2 py-0.5 text-[10px] text-cyan-200 backdrop-blur">
                {activeCamera ? activeCamera.name : isZh ? '自由机位' : 'Free Cam'} · {lensMm}mm · 16:9
              </div>
            </div>
          </div>
        )}

        {/* Loading / Error Overlay */}
        {loading && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5 bg-black/75 backdrop-blur-sm">
            <Loader2 className="h-7 w-7 animate-spin text-blue-400" />
            <div className="text-xs font-medium text-slate-200">
              {isZh ? '正在加载 3D 场地模型 (.glb)…' : 'Loading 3D Venue Model (.glb)…'}
            </div>
          </div>
        )}

        {loadError && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/85 p-6 text-center">
            <Box className="h-8 w-8 text-rose-400" />
            <div className="text-sm font-medium text-rose-200">
              {isZh ? '3D 模型加载失败' : 'Failed to load 3D model'}
            </div>
            <div className="max-w-md text-xs text-slate-400">{loadError}</div>
          </div>
        )}

        {/* Bottom Interaction Hint + Toast */}
        <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-20 flex items-center justify-between gap-2">
          <div className="rounded-md bg-black/60 px-2.5 py-1 text-[10px] text-slate-300 backdrop-blur">
            {isZh
              ? '左键旋转 · 右键平移 · 滚轮缩放 · 点击右侧机位快速切镜'
              : 'Left-drag Orbit · Right-drag Pan · Scroll Zoom · Click cameras to cut'}
          </div>
          {toastMsg && (
            <div className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-950/90 px-3 py-1.5 text-[11px] font-medium text-emerald-200 shadow-lg backdrop-blur">
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span>{toastMsg}</span>
            </div>
          )}
        </div>
      </div>

      {/* Right: Cinema Camera Rig & Consistency Plate Capture Panel */}
      <aside className="flex w-full lg:w-[320px] xl:w-[340px] shrink-0 flex-col border-t lg:border-t-0 lg:border-l border-white/10 bg-[#10141d]">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-cyan-400" />
            <span className="text-xs font-semibold text-slate-100">
              {isZh ? '机位布置与一致拍图' : 'Camera Rig & Plates'}
            </span>
          </div>
          <span className="mono rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-300">
            {cameras.length} {isZh ? '机位' : 'Cams'}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
          {/* Lens Selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-300">
                {isZh ? '电影镜头焦段 (36mm 全画幅)' : 'Cinema Focal Length (36mm FF)'}
              </span>
              <span className="mono text-cyan-300">{lensMm}mm</span>
            </div>
            <div className="grid grid-cols-6 gap-1">
              {LENS_OPTIONS.map((mm) => (
                <button
                  key={mm}
                  type="button"
                  onClick={() => setLensMm(mm)}
                  className={`mono rounded-md border py-1 text-[10px] font-medium transition ${
                    lensMm === mm
                      ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                      : 'border-white/10 bg-[#171c28] text-slate-300 hover:bg-white/8'
                  }`}
                >
                  {mm}
                </button>
              ))}
            </div>
          </div>

          {/* Add New Camera at Current Viewport Pose */}
          <div className="space-y-2 rounded-lg border border-white/10 bg-[#151a25] p-2.5">
            <div className="text-[11px] font-medium text-slate-200">
              {isZh ? '将当前视角布置为新机位' : 'Place Camera at Current View'}
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newCamName}
                onChange={(e) => setNewCamName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddCurrentCamera();
                  }
                }}
                placeholder={isZh ? '例如：吧台反打、落地窗特写…' : 'e.g. Bar Reverse, Window CU...'}
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0d111a] px-2.5 py-1.5 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
              />
              <button
                type="button"
                disabled={savingCameras}
                onClick={() => void handleAddCurrentCamera()}
                className="flex shrink-0 items-center gap-1 rounded-lg bg-cyan-600 px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-cyan-500 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isZh ? '布置' : 'Add'}</span>
              </button>
            </div>
            {activeCamera && canEditCameras && (
              <button
                type="button"
                disabled={savingCameras}
                onClick={() => void handleUpdateActiveCamera()}
                className="w-full rounded-lg border border-white/10 bg-[#1d2332] py-1 text-[10px] text-slate-300 transition hover:bg-white/10"
              >
                {isZh
                  ? `用当前视角更新「${activeCamera.name}」`
                  : `Update "${activeCamera.name}" to current view`}
              </button>
            )}
          </div>

          {/* Placed Camera List */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-300">
                {isZh ? '已布置机位清单' : 'Placed Cameras'}
              </span>
              {savingCameras && (
                <span className="flex items-center gap-1 text-[10px] text-cyan-300">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {isZh ? '保存中' : 'Saving'}
                </span>
              )}
            </div>
            {cameras.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-500">
                {isZh ? '调整视角后点击上方「布置」添加机位' : 'Move viewport and click Add to place cameras'}
              </div>
            ) : (
              <div className="space-y-1.5">
                {cameras.map((cam, idx) => {
                  const isActive = cam.id === activeCameraId;
                  return (
                    <div
                      key={cam.id}
                      onClick={() => {
                        setPlayMode('off');
                        flyToCamera(cam);
                      }}
                      className={`group flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition ${
                        isActive
                          ? 'border-cyan-500/60 bg-cyan-500/15 text-white'
                          : 'border-white/8 bg-[#151a25] text-slate-300 hover:border-white/20 hover:bg-[#1a2030]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="mono rounded bg-white/10 px-1 py-0.25 text-[9px] text-slate-300">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className="truncate text-[11px] font-medium">{cam.name}</span>
                        </div>
                        <div className="mono mt-0.5 flex items-center gap-2 text-[9px] text-slate-400">
                          <span>{Math.round(cam.lensMm)}mm</span>
                          {cam.role && <span className="uppercase">{cam.role}</span>}
                          <span>
                            H:{cam.position[1].toFixed(1)}m
                          </span>
                        </div>
                      </div>
                      {canEditCameras && cameras.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteCamera(cam.id);
                          }}
                          title={isZh ? '删除机位' : 'Delete camera'}
                          className="rounded p-1 text-slate-500 opacity-0 transition hover:bg-rose-500/20 hover:text-rose-300 group-hover:opacity-100"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Venue Dimensions & Metadata Info */}
          {metadata && (
            <div className="space-y-1 rounded-lg border border-white/8 bg-[#141924] p-2.5 text-[10px] text-slate-400">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-slate-300">
                  <Layers className="h-3 w-3 text-blue-400" />
                  <span>{isZh ? '3D 场地信息' : 'Venue Info'}</span>
                </span>
                <span className="mono text-slate-400">
                  {metadata.generatedBy === 'ai_blender' ? 'AI + Blender' : 'Blender 3D'}
                </span>
              </div>
              {metadata.dimensionsMeters && (
                <div className="mono text-slate-400">
                  {isZh ? '空间尺寸：' : 'Size: '}
                  {metadata.dimensionsMeters[0]}m × {metadata.dimensionsMeters[1]}m ×{' '}
                  {metadata.dimensionsMeters[2]}m
                </div>
              )}
              {metadata.blendRelPath && (
                <button
                  type="button"
                  onClick={() => void handleOpenInBlender()}
                  className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-orange-500/35 bg-orange-500/12 py-1.5 text-[11px] font-medium text-orange-200 transition hover:bg-orange-500/22"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>{isZh ? '在本地 Blender 中精修 (.blend)' : 'Open in Blender (.blend)'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Bottom Sticky Capture Actions */}
        <div className="shrink-0 space-y-2 border-t border-white/10 bg-[#0d111a] p-3.5">
          <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
            <Sun className="h-3 w-3 shrink-0 text-amber-400" />
            <span>
              {isZh
                ? '拍摄的机位图将自动入库为场景参考，确保各镜头空间 100% 一致。'
                : 'Captured plates save directly to Assets as spatially consistent references.'}
            </span>
          </div>
          <button
            type="button"
            disabled={loading || capturing}
            onClick={() => void handleCaptureCurrentPlate()}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-45"
          >
            {capturing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Camera className="h-3.5 w-3.5" />
            )}
            <span>
              {isZh ? '拍摄当前机位参考图 (16:9)' : 'Capture Current Plate (16:9)'}
            </span>
          </button>
          {cameras.length > 1 && (
            <button
              type="button"
              disabled={loading || capturing}
              onClick={() => void handleBatchCaptureAllPlates()}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#1a2030] px-3 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-[#232b40] disabled:opacity-45"
            >
              <Film className="h-3.5 w-3.5 text-cyan-400" />
              <span>
                {isZh
                  ? `一键批量拍全 ${cameras.length} 个机位参考图`
                  : `Batch Capture All ${cameras.length} Cameras`}
              </span>
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
