import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import gsap from 'gsap';
import type { OfficeRoomId } from '../../types';

interface CameraPreset {
  pos: [number, number, number];
  target: [number, number, number];
}

const CAMERA_PRESETS: Record<OfficeRoomId, CameraPreset> = {
  lobby: { pos: [0, 2.35, 16.4], target: [0, 1.55, 8.2] },
  corridor: { pos: [0, 3.2, 8.8], target: [0, 1.4, -4.5] },
  upload: { pos: [-2.1, 2.15, 5.4], target: [-6.0, 1.2, 2.2] },
  analysis: { pos: [2.1, 2.15, 5.4], target: [6.0, 1.2, 2.2] },
  improvement: { pos: [-2.1, 2.15, -2.5], target: [-6.0, 1.2, -5.8] },
  write: { pos: [2.1, 2.15, -2.5], target: [6.0, 1.2, -5.8] },
  code: { pos: [2.2, 2.55, -2.1], target: [6.0, 1.25, -5.8] },
  intelligence: { pos: [0, 2.6, -4.8], target: [0, 1.55, -12.0] },
  media: { pos: [-2.2, 2.55, -2.1], target: [-6.0, 1.25, -5.8] },
  admin: { pos: [0, 2.3, -6.4], target: [0, 1.45, -12.0] },
};

const _vec3 = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createObsidianFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const bgGrad = ctx.createLinearGradient(0, 0, 512, 512);
  bgGrad.addColorStop(0, '#eae4d8');
  bgGrad.addColorStop(0.5, '#f2ede4');
  bgGrad.addColorStop(1, '#dfd8cc');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle natural pearl marble veining
  for (let i = 0; i < 24; i += 1) {
    ctx.strokeStyle = `rgba(180, 152, 108, ${0.06 + (i % 3) * 0.03})`;
    ctx.lineWidth = 1 + (i % 2);
    ctx.beginPath();
    const y0 = (i * 29) % 512;
    ctx.moveTo(0, y0);
    ctx.bezierCurveTo(170, y0 + 28, 340, y0 - 24, 512, y0 + 12);
    ctx.stroke();
  }

  // Champagne-gold architectural marble tile joints
  ctx.strokeStyle = 'rgba(204, 165, 92, 0.24)';
  ctx.lineWidth = 2;
  for (let p = 0; p <= 512; p += 128) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createFrostedGlassBandTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  // Clear sapphire-tinted architectural glass with warm pearl-gold frosting band
  ctx.fillStyle = 'rgba(220, 232, 248, 0.14)';
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = 'rgba(252, 246, 234, 0.36)';
  ctx.fillRect(0, 98, 256, 62);
  ctx.fillStyle = 'rgba(245, 199, 104, 0.35)';
  ctx.fillRect(0, 94, 256, 4);
  ctx.fillRect(0, 160, 256, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createScreenDisplayTexture(
  title: string,
  accentHex: string,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 288;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 512, 288);
  grad.addColorStop(0, '#091836');
  grad.addColorStop(1, '#102652');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 288);

  // Champagne-gold glowing architectural bezel
  ctx.strokeStyle = '#f5c768';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, 492, 268);

  ctx.fillStyle = '#f5c768';
  ctx.fillRect(26, 28, 130, 5);

  ctx.fillStyle = '#fdf9f0';
  ctx.font = 'bold 23px sans-serif';
  ctx.fillText(title, 26, 68);

  // Left analytics line indicators
  for (let i = 0; i < 6; i += 1) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(248, 245, 238, 0.25)' : 'rgba(245, 199, 104, 0.35)';
    const w = 150 + ((i * 53) % 120);
    ctx.fillRect(26, 98 + i * 24, w, 9);
  }

  // Right gold/rose/accent vertical bar chart matching the wall displays in the reference image
  const bars = [0.36, 0.54, 0.72, 0.64, 0.92, 0.84];
  const barColors = ['#f5c768', '#fbbf24', '#e879f9', accentHex, '#f5c768', '#fde68a'];
  bars.forEach((h, idx) => {
    ctx.fillStyle = barColors[idx % barColors.length];
    ctx.fillRect(306 + idx * 30, 244 - h * 124, 18, h * 124);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.72)');
  grad.addColorStop(0.6, 'rgba(0,0,0,0.28)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function OfficeScene3D({
  activeRoom,
  enteredOffice,
  onSelectRoom,
}: {
  activeRoom: OfficeRoomId;
  enteredOffice: boolean;
  onSelectRoom: (room: OfficeRoomId) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const onSelectRoomRef = useRef(onSelectRoom);
  onSelectRoomRef.current = onSelectRoom;

  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const leftDoorRef = useRef<THREE.Group | null>(null);
  const rightDoorRef = useRef<THREE.Group | null>(null);
  const activeTweenRef = useRef<gsap.core.Tween | null>(null);
  const targetTweenRef = useRef<gsap.core.Tween | null>(null);
  const requestRenderRef = useRef<() => void>(() => {});
  const [contextLost, setContextLost] = useState(false);

  // Initialize Three.js Scene Once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1c3d);
    scene.fog = new THREE.FogExp2(0x0d1f42, 0.017);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 120);
    const initialPreset = CAMERA_PRESETS[activeRoom] || CAMERA_PRESETS.lobby;
    camera.position.set(...initialPreset.pos);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...initialPreset.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minPolarAngle = Math.PI * 0.18;
    controls.minDistance = 2.5;
    controls.maxDistance = 24;
    controls.enablePan = false;
    controlsRef.current = controls;

    // Textures
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const floorTex = createObsidianFloorTexture(maxAniso);
    const glassTex = createFrostedGlassBandTexture(maxAniso);
    const shadowTex = createContactShadowTexture();

    // Shared PBR Materials (Pearl Marble, Deep Royal Sapphire, Warm Champagne Gold)
    const obsidianFloorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.14,
      metalness: 0.25,
    });
    const darkMetalMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1f44,
      metalness: 0.78,
      roughness: 0.24,
      anisotropy: 0.6,
    });
    const titaniumMat = new THREE.MeshPhysicalMaterial({
      color: 0xf6f2e9,
      metalness: 0.35,
      roughness: 0.22,
      clearcoat: 0.5,
    });
    const champagneGoldMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4c462,
      emissive: 0x9b6d1e,
      emissiveIntensity: 0.28,
      metalness: 0.9,
      roughness: 0.18,
    });
    const tableObsidianMat = new THREE.MeshPhysicalMaterial({
      color: 0x0a1c3c,
      roughness: 0.14,
      metalness: 0.24,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
    });
    const leatherChairMat = new THREE.MeshStandardMaterial({
      color: 0xf3efe6,
      roughness: 0.6,
      metalness: 0.06,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xe6effc,
      map: glassTex,
      transparent: true,
      opacity: isSoftwareGl ? 0.36 : 0.4,
      roughness: 0.1,
      metalness: 0.08,
      transmission: isSoftwareGl ? 0 : 0.58,
      ior: 1.5,
      thickness: 0.2,
      depthWrite: false,
    });
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.42,
    });

    // Track disposable resources
    const texturesToDispose: THREE.Texture[] = [floorTex, glassTex, shadowTex, envTex];
    const geometriesToDispose: THREE.BufferGeometry[] = [];
    const materialsToDispose: THREE.Material[] = [
      obsidianFloorMat,
      darkMetalMat,
      titaniumMat,
      champagneGoldMat,
      tableObsidianMat,
      leatherChairMat,
      glassMat,
      contactShadowMat,
    ];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometriesToDispose.push(g);
      return g;
    };

    // Lighting Rig (Luminous Pearl Skylight + Warm Champagne Gold Key + Royal Sapphire Fill)
    const hemiLight = new THREE.HemisphereLight(0xfff4dd, 0x102650, 1.35);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1d2, 1.85);
    keyLight.position.set(8, 16, 12);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 45;
    keyLight.shadow.camera.left = -16;
    keyLight.shadow.camera.right = 16;
    keyLight.shadow.camera.top = 16;
    keyLight.shadow.camera.bottom = -16;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x5b8def, 0.85);
    rimLight.position.set(-10, 8, -14);
    scene.add(rimLight);

    // Architectural Pearl-Marble Hallway Floor
    const floor = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(54, 58)), obsidianFloorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Corridor Champagne Gold Floor Trim Strips
    const guideMat = new THREE.MeshStandardMaterial({
      color: 0xf7cc6c,
      emissive: 0xe6ac3c,
      emissiveIntensity: 0.95,
      roughness: 0.25,
    });
    materialsToDispose.push(guideMat);
    const guideGeo = trackGeo(new THREE.BoxGeometry(0.06, 0.02, 24));
    [-2.05, 2.05].forEach((x) => {
      const strip = new THREE.Mesh(guideGeo, guideMat);
      strip.position.set(x, 0.02, 0);
      scene.add(strip);
    });

    // Overhead Illuminated Champagne-Gold & Pearl Skylight Ceiling Coffer
    const ceilingGroup = new THREE.Group();
    const beamGeo = trackGeo(new THREE.BoxGeometry(6.8, 0.22, 0.26));
    const goldRibGeo = trackGeo(new THREE.BoxGeometry(6.8, 0.06, 0.08));
    const skyLightPanelMat = new THREE.MeshStandardMaterial({
      color: 0xfff8eb,
      emissive: 0xf9d88b,
      emissiveIntensity: 1.35,
      roughness: 0.2,
    });
    materialsToDispose.push(skyLightPanelMat);
    const skylightGeo = trackGeo(new THREE.BoxGeometry(3.4, 0.08, 24));
    const skylightStrip = new THREE.Mesh(skylightGeo, skyLightPanelMat);
    skylightStrip.position.set(0, 4.7, -0.5);
    ceilingGroup.add(skylightStrip);

    // Ceiling Sapphire Side Soffits
    const soffitGeo = trackGeo(new THREE.BoxGeometry(10, 0.35, 28));
    [-6.8, 6.8].forEach((x) => {
      const soffit = new THREE.Mesh(soffitGeo, darkMetalMat);
      soffit.position.set(x, 4.6, -1);
      ceilingGroup.add(soffit);
    });

    for (let z = -10; z <= 10; z += 2.5) {
      const beam = new THREE.Mesh(beamGeo, darkMetalMat);
      beam.position.set(0, 4.5, z);
      const goldRib = new THREE.Mesh(goldRibGeo, guideMat);
      goldRib.position.set(0, 4.38, z);
      ceilingGroup.add(beam, goldRib);
    }
    scene.add(ceilingGroup);

    // Corridor Pearl-White Columns with Champagne Gold Trim + Glass Partitions
    const mullionGeo = trackGeo(new THREE.BoxGeometry(0.24, 4.5, 0.24));
    const pillarGoldTrimGeo = trackGeo(new THREE.BoxGeometry(0.05, 4.5, 0.26));
    const corridorGlassGeo = trackGeo(new THREE.BoxGeometry(0.05, 4.1, 3.6));
    [-2.6, 2.6].forEach((x) => {
      [-9, -5.2, -1.4, 2.4, 6.2, 9.8].forEach((z) => {
        const mullion = new THREE.Mesh(mullionGeo, titaniumMat);
        mullion.position.set(x, 2.25, z);
        mullion.castShadow = true;
        const goldEdge = new THREE.Mesh(pillarGoldTrimGeo, champagneGoldMat);
        goldEdge.position.set(x > 0 ? x - 0.11 : x + 0.11, 2.25, z);
        scene.add(mullion, goldEdge);
      });
      [-7.1, -3.3, 4.3, 8.0].forEach((z) => {
        const panel = new THREE.Mesh(corridorGlassGeo, glassMat);
        panel.position.set(x, 2.1, z);
        panel.renderOrder = 2;
        scene.add(panel);
      });
    });

    // Architectural Potted Greenery along Corridor Pillars
    const potMat = new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.45 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x2d6a4f, roughness: 0.58 });
    materialsToDispose.push(potMat, leafMat);
    const potGeo = trackGeo(new THREE.CylinderGeometry(0.26, 0.2, 0.55, 14));
    const canopyGeo = trackGeo(new THREE.DodecahedronGeometry(0.42, 1));
    [
      [-3.15, 0.3],
      [3.15, 0.3],
      [-3.15, -7.2],
      [3.15, -7.2],
    ].forEach(([px, pz]) => {
      const plant = new THREE.Group();
      const pot = new THREE.Mesh(potGeo, potMat);
      pot.position.y = 0.28;
      const leaves1 = new THREE.Mesh(canopyGeo, leafMat);
      leaves1.position.set(0, 0.88, 0);
      const leaves2 = new THREE.Mesh(canopyGeo, leafMat);
      leaves2.scale.set(0.75, 0.85, 0.75);
      leaves2.position.set(0.12, 1.15, -0.06);
      plant.add(pot, leaves1, leaves2);
      plant.position.set(px, 0, pz);
      scene.add(plant);
    });

    // Lobby Sliding Glass Doors (z = 10.2)
    const doorPortalGroup = new THREE.Group();
    doorPortalGroup.position.set(0, 0, 10.2);

    const doorHeader = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(5.6, 0.35, 0.35)),
      darkMetalMat,
    );
    doorHeader.position.set(0, 4.15, 0);
    doorPortalGroup.add(doorHeader);

    const buildDoorLeaf = (side: -1 | 1): THREE.Group => {
      const leaf = new THREE.Group();
      const glassLeaf = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(2.3, 3.85, 0.06)),
        glassMat,
      );
      glassLeaf.position.set(0, 1.95, 0);
      glassLeaf.renderOrder = 3;
      leaf.add(glassLeaf);

      const railTop = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(2.34, 0.12, 0.1)),
        champagneGoldMat,
      );
      railTop.position.set(0, 3.9, 0);
      leaf.add(railTop);

      const handle = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 1.1, 12)),
        champagneGoldMat,
      );
      handle.position.set(side === -1 ? 0.92 : -0.92, 1.45, 0.08);
      leaf.add(handle);

      leaf.position.set(side * 1.16, 0, 0);
      return leaf;
    };

    const leftDoor = buildDoorLeaf(-1);
    const rightDoor = buildDoorLeaf(1);
    leftDoorRef.current = leftDoor;
    rightDoorRef.current = rightDoor;
    doorPortalGroup.add(leftDoor, rightDoor);

    // Security Badge Reader Pedestal in Lobby (Champagne Gold glow)
    const scannerBase = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.28, 1.15, 0.28)),
      darkMetalMat,
    );
    scannerBase.position.set(2.85, 0.58, 0.65);
    const scannerPadMat = new THREE.MeshStandardMaterial({
      color: 0xf5c768,
      emissive: 0xf5c768,
      emissiveIntensity: 1.3,
    });
    materialsToDispose.push(scannerPadMat);
    const scannerPad = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.18, 0.14, 0.04)),
      scannerPadMat,
    );
    scannerPad.position.set(2.85, 1.05, 0.8);
    doorPortalGroup.add(scannerBase, scannerPad);
    scene.add(doorPortalGroup);

    // Helper: Composite Office Chair (4 parts)
    function createExecutiveChair(): THREE.Group {
      const chair = new THREE.Group();
      const base = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.32, 0.34, 0.05, 16)),
        titaniumMat,
      );
      base.position.y = 0.03;
      const stem = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 0.42, 12)),
        titaniumMat,
      );
      stem.position.y = 0.24;
      const seat = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.54, 0.09, 0.52)),
        leatherChairMat,
      );
      seat.position.y = 0.48;
      seat.castShadow = true;
      const back = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.5, 0.64, 0.09)),
        leatherChairMat,
      );
      back.position.set(0, 0.82, -0.22);
      back.castShadow = true;
      chair.add(base, stem, seat, back);
      return chair;
    }

    // Helper: Build Department Room Pod (6-10 distinct parts + invisible raycast collider on Layer 1)
    const clickableMeshes: THREE.Object3D[] = [];

    function createDepartmentPod(params: {
      room: OfficeRoomId;
      x: number;
      z: number;
      facing: 1 | -1;
      title: string;
      accentHex: string;
      accentNum: number;
      isBoardroom?: boolean;
    }) {
      const pod = new THREE.Group();
      pod.position.set(params.x, 0, params.z);

      // Contact shadow grounded at Y = 0.015
      const shadowPlane = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(5.6, 4.8)),
        contactShadowMat,
      );
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = 0.015;
      pod.add(shadowPlane);

      // Raised obsidian dais platform (bottom-center grounded)
      const dais = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(5.2, 0.08, 4.4)),
        darkMetalMat,
      );
      dais.position.y = 0.04;
      dais.receiveShadow = true;
      pod.add(dais);

      // Glass enclosure back wall + accent strip
      const backWall = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.08, 3.7, 4.4)),
        glassMat,
      );
      backWall.position.set(-params.facing * 2.55, 1.9, 0);
      backWall.renderOrder = 2;
      pod.add(backWall);

      const accentMat = new THREE.MeshStandardMaterial({
        color: params.accentNum,
        emissive: params.accentNum,
        emissiveIntensity: 1.1,
        roughness: 0.25,
      });
      materialsToDispose.push(accentMat);

      const trimStrip = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.1, 0.06, 4.2)),
        accentMat,
      );
      trimStrip.position.set(params.facing * 2.52, 0.09, 0);
      pod.add(trimStrip);

      // Executive Conference / Workstation Table (Multi-part)
      const tableTop = new THREE.Mesh(
        params.isBoardroom
          ? trackGeo(new THREE.CylinderGeometry(1.35, 1.35, 0.08, 28))
          : trackGeo(new THREE.BoxGeometry(1.5, 0.08, 2.5)),
        tableObsidianMat,
      );
      tableTop.position.set(0, 0.78, 0);
      tableTop.castShadow = true;
      tableTop.receiveShadow = true;
      pod.add(tableTop);

      const tablePedestal = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.16, 0.26, 0.72, 16)),
        titaniumMat,
      );
      tablePedestal.position.set(0, 0.38, 0);
      pod.add(tablePedestal);

      // Wall-mounted / Desk Telemetry Monitor
      const screenTex = createScreenDisplayTexture(params.title, params.accentHex, maxAniso);
      texturesToDispose.push(screenTex);
      const screenMat = new THREE.MeshStandardMaterial({
        map: screenTex,
        emissive: 0xffffff,
        emissiveMap: screenTex,
        emissiveIntensity: 0.72,
        roughness: 0.25,
      });
      materialsToDispose.push(screenMat);

      const monitorBezel = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.08, 1.35, 2.35)),
        darkMetalMat,
      );
      monitorBezel.position.set(-params.facing * 2.35, 2.15, 0);
      const monitorFace = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(2.2, 1.2)),
        screenMat,
      );
      monitorFace.position.set(-params.facing * 2.3, 2.15, 0);
      monitorFace.rotation.y = params.facing === -1 ? -Math.PI / 2 : Math.PI / 2;
      pod.add(monitorBezel, monitorFace);

      // Executive Chairs
      const chair1 = createExecutiveChair();
      chair1.position.set(params.facing * 1.15, 0.08, -0.55);
      chair1.rotation.y = params.facing === -1 ? Math.PI / 2 : -Math.PI / 2;
      pod.add(chair1);

      const chair2 = createExecutiveChair();
      chair2.position.set(params.facing * 1.15, 0.08, 0.55);
      chair2.rotation.y = params.facing === -1 ? Math.PI / 2 : -Math.PI / 2;
      pod.add(chair2);

      // Room Point Light for architectural warmth/coolness
      const roomLight = new THREE.PointLight(params.accentNum, 2.2, 9, 2);
      roomLight.position.set(0, 3.2, 0);
      pod.add(roomLight);

      // Dedicated Invisible Proxy Collider on Layer 1 for fast raycasting
      const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
      materialsToDispose.push(proxyMat);
      const hitProxy = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(5.2, 3.8, 4.4)),
        proxyMat,
      );
      hitProxy.position.set(0, 1.9, 0);
      hitProxy.layers.set(1);
      hitProxy.userData.room = params.room;
      pod.add(hitProxy);
      clickableMeshes.push(hitProxy);

      scene.add(pod);
    }

    // Build Department Rooms along the Glass Corridor matching the 3 signature jewel tones + Gold
    createDepartmentPod({
      room: 'upload',
      x: -5.6,
      z: 2.4,
      facing: 1,
      title: 'DEPT 01 · UPLOAD INTAKE',
      accentHex: '#10b981',
      accentNum: 0x10b981,
    });
    createDepartmentPod({
      room: 'analysis',
      x: 5.6,
      z: 2.4,
      facing: -1,
      title: 'DEPT 02 · SENTENCE ANALYSIS',
      accentHex: '#e11d48',
      accentNum: 0xe11d48,
      isBoardroom: true,
    });
    createDepartmentPod({
      room: 'improvement',
      x: -5.6,
      z: -5.6,
      facing: 1,
      title: 'DEPT 03 · IMPROVEMENT LAB',
      accentHex: '#2563eb',
      accentNum: 0x2563eb,
    });
    createDepartmentPod({
      room: 'write',
      x: 5.6,
      z: -5.6,
      facing: -1,
      title: 'EXECUTIVE STUDIO & CODE WING',
      accentHex: '#f5c768',
      accentNum: 0xf5c768,
    });

    // End-of-Corridor Deep Sapphire Feature Wall & Executive Analytics Command (z = -12)
    const adminSuite = new THREE.Group();
    adminSuite.position.set(0, 0, -12);
    const adminDais = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(7.6, 0.14, 3.8)),
      darkMetalMat,
    );
    adminDais.position.y = 0.07;
    const adminWall = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(7.2, 4.4, 0.16)),
      tableObsidianMat,
    );
    adminWall.position.set(0, 2.2, -1.4);
    const adminGoldFrame = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(4.75, 2.38, 0.06)),
      champagneGoldMat,
    );
    adminGoldFrame.position.set(0, 2.25, -1.34);
    const adminScreenTex = createScreenDisplayTexture(
      'CORPORATE INTELLIGENCE · LIVE ANALYTICS',
      '#f5c768',
      maxAniso,
    );
    texturesToDispose.push(adminScreenTex);
    const adminScreenMat = new THREE.MeshStandardMaterial({
      map: adminScreenTex,
      emissive: 0xffffff,
      emissiveMap: adminScreenTex,
      emissiveIntensity: 0.85,
    });
    materialsToDispose.push(adminScreenMat);
    const adminDisplay = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(4.55, 2.2)),
      adminScreenMat,
    );
    adminDisplay.position.set(0, 2.25, -1.3);
    const adminProxyMat = new THREE.MeshBasicMaterial({ visible: false });
    materialsToDispose.push(adminProxyMat);
    const adminProxy = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(6.8, 3.9, 3.5)),
      adminProxyMat,
    );
    adminProxy.position.set(0, 1.9, 0);
    adminProxy.layers.set(1);
    adminProxy.userData.room = 'admin';
    clickableMeshes.push(adminProxy);
    adminSuite.add(adminDais, adminWall, adminGoldFrame, adminDisplay, adminProxy);
    scene.add(adminSuite);

    // Pre-warm shaders once on GPU
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Raycaster & Pointer Interaction
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let lastHoverCheck = 0;

    function updatePointer(e: PointerEvent) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }

    function onPointerMove(e: PointerEvent) {
      const now = performance.now();
      if (now - lastHoverCheck < 70) return;
      lastHoverCheck = now;
      updatePointer(e);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableMeshes, false);
      renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
    }

    let downPos = { x: 0, y: 0 };
    function onPointerDown(e: PointerEvent) {
      downPos = { x: e.clientX, y: e.clientY };
    }
    function onPointerUp(e: PointerEvent) {
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (dist > 6) return; // was a drag/orbit, not a click
      updatePointer(e);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableMeshes, false);
      if (hits.length > 0) {
        const room = hits[0].object.userData.room as OfficeRoomId | undefined;
        if (room) {
          onSelectRoomRef.current(room);
        }
      }
    }

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // Cancel scripted camera fly-through if user starts dragging
    const onControlStart = () => {
      activeTweenRef.current?.kill();
      targetTweenRef.current?.kill();
    };
    controls.addEventListener('start', onControlStart);

    // Paced On-Demand / Transition Render Loop
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    function afterDraw(cb: () => void) {
      if (disposed) return;
      try {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } catch {
        frameId = window.setTimeout(cb, 80);
      }
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    requestRenderRef.current = requestRender;
    controls.addEventListener('change', requestRender);
    requestRender();

    // Subtle ambient idle breathing only on GPU (or low-cadence gentle drift)
    let idleInterval = 0;
    if (!isSoftwareGl) {
      idleInterval = window.setInterval(() => {
        if (disposed) return;
        const t = performance.now() * 0.0005;
        skylightStrip.position.y = 4.65;
        _vec3.set(Math.sin(t) * 0.05, 0, 0);
        requestRender();
      }, 64);
    }

    function onResize() {
      if (!container || disposed) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    }
    window.addEventListener('resize', onResize);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      window.clearInterval(idleInterval);
      activeTweenRef.current?.kill();
      targetTweenRef.current?.kill();
      window.removeEventListener('resize', onResize);
      controls.removeEventListener('change', requestRender);
      controls.removeEventListener('start', onControlStart);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      geometriesToDispose.forEach((g) => g.dispose());
      materialsToDispose.forEach((m) => m.dispose());
      texturesToDispose.forEach((t) => t.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // GSAP Camera & Sliding Glass Door Choreography
  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;

    const preset = CAMERA_PRESETS[activeRoom] || CAMERA_PRESETS.corridor;

    activeTweenRef.current?.kill();
    targetTweenRef.current?.kill();

    activeTweenRef.current = gsap.to(camera.position, {
      x: preset.pos[0],
      y: preset.pos[1],
      z: preset.pos[2],
      duration: 1.25,
      ease: 'power3.inOut',
      onUpdate: () => requestRenderRef.current(),
    });

    targetTweenRef.current = gsap.to(controls.target, {
      x: preset.target[0],
      y: preset.target[1],
      z: preset.target[2],
      duration: 1.25,
      ease: 'power3.inOut',
      onUpdate: () => {
        controls.update();
        requestRenderRef.current();
      },
    });
  }, [activeRoom]);

  useEffect(() => {
    const left = leftDoorRef.current;
    const right = rightDoorRef.current;
    if (!left || !right) return;
    gsap.to(left.position, {
      x: enteredOffice ? -2.25 : -1.12,
      duration: 1.0,
      ease: 'power2.inOut',
      onUpdate: () => requestRenderRef.current(),
    });
    gsap.to(right.position, {
      x: enteredOffice ? 2.25 : 1.12,
      duration: 1.0,
      ease: 'power2.inOut',
      onUpdate: () => requestRenderRef.current(),
    });
  }, [enteredOffice]);

  return (
    <div className="fixed inset-0 z-0 overflow-hidden bg-[#07142b]">
      <div ref={mountRef} className="h-full w-full" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#07142b]/95 text-center">
          <div className="obsidian-surface max-w-md rounded-2xl p-6">
            <p className="font-heading text-lg font-semibold text-[#fffaf0]">
              3D Architectural Viewport Paused
            </p>
            <p className="mt-2 text-sm text-[#d4dce9]">
              Your browser temporarily paused WebGL graphics context. All corporate document workflows remain active.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
