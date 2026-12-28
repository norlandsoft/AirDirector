import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { SceneBlenderCameraRole } from '@airdirector/shared';

const execFileAsync = promisify(execFile);

export interface RenderedBlenderCamera {
  id: string;
  label: string;
  lensMm: string;
  role: SceneBlenderCameraRole;
  fileName: string;
  pngBuffer: Buffer;
}

export interface RunBlenderMultiCamResult {
  blendBuffer: Buffer | null;
  cameras: RenderedBlenderCamera[];
  stdout: string;
  stderr: string;
}

const VALID_ROLES = new Set<SceneBlenderCameraRole>([
  'master_wide',
  'ots',
  'closeup',
  'reverse',
  'detail',
  'custom',
]);

function normalizeCameraRole(raw: unknown): SceneBlenderCameraRole {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (VALID_ROLES.has(s as SceneBlenderCameraRole)) {
    return s as SceneBlenderCameraRole;
  }
  return 'custom';
}

/**
 * Generates a fast, deterministic, Blender 3.x / 4.x compatible headless `bpy` script
 * that builds a 3D white-box interior stage with 6 standard cinematic camera rigs and
 * renders 1920x1080 matte-clay camera plates into `AIRDIRECTOR_OUT_DIR`.
 */
export function buildDefaultSceneMultiCamBpyScript(options: {
  sceneTitle: string;
  sceneDescription?: string;
}): string {
  const safeTitle = (options.sceneTitle || 'Scene')
    .replace(/["'\\\r\n]+/g, ' ')
    .trim()
    .slice(0, 80);
  const safeDesc = (options.sceneDescription || '')
    .replace(/["'\\\r\n]+/g, ' ')
    .trim()
    .slice(0, 240);

  return `# AirDirector Multi-Camera 3D White-Box Stage (${safeTitle})
# ${safeDesc || 'Parametric 6-camera architectural white-box clay blocking stage'}
import bpy
import json
import math
import os
from mathutils import Vector

OUT_DIR = os.environ.get("AIRDIRECTOR_OUT_DIR", os.getcwd())
os.makedirs(OUT_DIR, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# Fast matte-clay workbench render (works identically across Blender 3.x and 4.x on CPU/Metal)
scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_shadows = True
scene.display.shading.show_cavity = True
scene.display.shading.cavity_type = "BOTH"
scene.render.resolution_x = 1920
scene.render.resolution_y = 1080
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"

world = bpy.data.worlds.new("ClayWorld")
scene.world = world
world.color = (0.78, 0.79, 0.81)

def make_clay_mat(name, rgba):
    mat = bpy.data.materials.new(name=name)
    mat.diffuse_color = rgba
    mat.roughness = 0.85
    return mat

mat_wall = make_clay_mat("ClayWall", (0.82, 0.82, 0.84, 1.0))
mat_floor = make_clay_mat("ClayFloor", (0.68, 0.69, 0.71, 1.0))
mat_prop = make_clay_mat("ClayProp", (0.60, 0.62, 0.65, 1.0))
mat_actor_a = make_clay_mat("ClayActorA", (0.50, 0.56, 0.64, 1.0))
mat_actor_b = make_clay_mat("ClayActorB", (0.64, 0.54, 0.50, 1.0))

def add_box(name, loc, scale, mat):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    obj.data.materials.append(mat)
    return obj

def add_actor_proxy(name, x, y, yaw_deg, mat, seated=False):
    # Stylized neutral clay mannequin (1.72m standing / 1.25m seated) for exact sightline & scale lock
    z_base = 0.0
    torso_z = 0.92 if seated else 1.12
    head_z = 1.30 if seated else 1.58
    if not seated:
        add_box(f"{name}_Legs", (x, y, 0.45), (0.34, 0.22, 0.90), mat)
    else:
        add_box(f"{name}_Seat", (x, y, 0.24), (0.48, 0.48, 0.48), mat_prop)
        add_box(f"{name}_Legs", (x, y, 0.52), (0.38, 0.36, 0.44), mat)
    torso = add_box(f"{name}_Torso", (x, y, torso_z), (0.42, 0.22, 0.52), mat)
    torso.rotation_euler = (0.0, 0.0, math.radians(yaw_deg))
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.115, location=(x, y, head_z))
    head = bpy.context.active_object
    head.name = f"{name}_Head"
    head.scale = (0.92, 1.05, 1.18)
    head.rotation_euler = (0.0, 0.0, math.radians(yaw_deg))
    head.data.materials.append(mat)
    return Vector((x, y, head_z))

# Architectural room shell (8m wide x 7m deep x 3.2m tall)
add_box("Floor", (0.0, 0.0, -0.05), (8.4, 7.4, 0.10), mat_floor)
add_box("Ceiling", (0.0, 0.0, 3.25), (8.4, 7.4, 0.10), mat_wall)
# Back wall with recessed window frame
add_box("Wall_Back_L", (-2.6, 3.5, 1.6), (3.0, 0.2, 3.2), mat_wall)
add_box("Wall_Back_R", (2.6, 3.5, 1.6), (3.0, 0.2, 3.2), mat_wall)
add_box("Wall_Back_Top", (0.0, 3.5, 2.85), (2.4, 0.2, 0.7), mat_wall)
add_box("Wall_Back_Sill", (0.0, 3.5, 0.45), (2.4, 0.2, 0.9), mat_wall)
add_box("Window_Mullion", (0.0, 3.55, 1.65), (0.08, 0.12, 1.6), mat_prop)
# Left wall with doorway frame
add_box("Wall_Left_Front", (-4.0, -1.6, 1.6), (0.2, 3.8, 3.2), mat_wall)
add_box("Wall_Left_Back", (-4.0, 2.4, 1.6), (0.2, 2.2, 3.2), mat_wall)
add_box("Wall_Left_Header", (-4.0, 0.8, 2.7), (0.2, 1.2, 1.0), mat_wall)
# Right wall with shelving / wall relief
add_box("Wall_Right", (4.0, 0.0, 1.6), (0.2, 7.2, 3.2), mat_wall)
add_box("Side_Credenza", (3.55, 0.8, 0.42), (0.6, 2.4, 0.84), mat_prop)
add_box("Wall_Frame", (3.86, 0.8, 1.75), (0.05, 1.5, 1.0), mat_prop)

# Central table & foreground depth cue
add_box("Center_Table_Top", (0.0, 0.4, 0.74), (1.9, 0.95, 0.06), mat_prop)
for lx in (-0.85, 0.85):
    for ly in (0.0, 0.8):
        add_box(f"Table_Leg_{lx}_{ly}", (lx, ly, 0.36), (0.06, 0.06, 0.72), mat_prop)

# Two scale/sightline reference proxies facing each other across the table
head_a = add_actor_proxy("ActorA", -0.85, 0.45, -90.0, mat_actor_a, seated=True)
head_b = add_actor_proxy("ActorB", 0.85, 0.45, 90.0, mat_actor_b, seated=True)
mid_target = Vector((0.0, 0.5, 1.15))

def create_camera(cam_id, label, role, loc, target, lens_mm):
    cam_data = bpy.data.cameras.new(cam_id)
    cam_data.lens = float(lens_mm)
    cam_data.sensor_width = 36.0
    cam_obj = bpy.data.objects.new(cam_id, cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = Vector(loc)
    direction = Vector(target) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return {
        "id": cam_id,
        "label": label,
        "role": role,
        "lensMm": f"{int(lens_mm)}mm",
        "fileName": f"{cam_id}.png",
        "obj": cam_obj,
    }

cameras = [
    create_camera("CAM_01_WIDE", "主全景机位 (28mm)", "master_wide", (0.0, -3.1, 1.48), (0.0, 1.2, 1.25), 28),
    create_camera("CAM_02_MED_TWO", "中景双人机位 (35mm)", "ots", (0.15, -2.05, 1.38), mid_target, 35),
    create_camera("CAM_03_OTS_A", "角色A过肩机位 (50mm)", "ots", (-1.55, -0.35, 1.42), head_b, 50),
    create_camera("CAM_04_OTS_B", "角色B过肩机位 (50mm)", "reverse", (1.55, -0.35, 1.42), head_a, 50),
    create_camera("CAM_05_CU_A", "角色A近景特写 (85mm)", "closeup", (0.45, -0.45, 1.34), head_a, 85),
    create_camera("CAM_06_CU_B", "角色B近景特写 (85mm)", "closeup", (-0.45, -0.45, 1.34), head_b, 85),
]

# Save reusable .blend stage
blend_path = os.path.join(OUT_DIR, "scene.blend")
bpy.ops.wm.save_as_mainfile(filepath=blend_path)

manifest = []
for c in cameras:
    scene.camera = c["obj"]
    out_png = os.path.join(OUT_DIR, c["fileName"])
    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)
    manifest.append({
        "id": c["id"],
        "label": c["label"],
        "role": c["role"],
        "lensMm": c["lensMm"],
        "fileName": c["fileName"],
    })

with open(os.path.join(OUT_DIR, "cameras.json"), "w", encoding="utf-8") as fp:
    json.dump({"sceneTitle": "${safeTitle}", "cameras": manifest}, fp, ensure_ascii=False, indent=2)

print("AIRDIRECTOR_MULTICAM_DONE", len(manifest))
`;
}

/**
 * Builds an Agent CLI prompt instructing the LLM/coding agent to author a custom
 * scene-specific Blender `bpy` script matching AirDirector's multi-camera output contract.
 */
export function buildSceneMultiCamAgentPrompt(options: {
  sceneTitle: string;
  sceneDescription: string;
  continuityNote?: string;
  isZh?: boolean;
}): string {
  const desc = options.sceneDescription.trim() || options.sceneTitle;
  const cont = options.continuityNote?.trim();
  return [
    options.isZh !== false
      ? `请为影视场景「${options.sceneTitle}」编写一段可直接由无头 Blender（3.x/4.x 通用）执行的 Python (bpy) 多机位 3D 白模脚本。`
      : `Write a standalone headless Blender (3.x/4.x compatible) Python (bpy) multi-camera 3D white-box script for scene "${options.sceneTitle}".`,
    '',
    `场景剧情与空间描述：${desc}`,
    cont ? `场景连戏说明：${cont}` : '',
    '',
    '严格输出要求（仅输出一个 ```python ... ``` 代码块，不要解释废话）：',
    '1. 从 `os.environ.get("AIRDIRECTOR_OUT_DIR", os.getcwd())` 读取输出目录。',
    '2. 使用 `bpy.ops.wm.read_factory_settings(use_empty=True)` 与 `scene.render.engine = "BLENDER_WORKBENCH"`（哑光中性灰白模，分辨率 1920x1080 PNG），确保在无 GPU 的 macOS CPU 上 10 秒内渲染完毕。',
    '3. 根据剧情真实搭建该场景的空间壳体、门窗、核心家具/陈设与人物比例占位体块（真实米制尺度，人物身高约 1.72m）。',
    '4. 在同一 3D 场景内架设 6 台命名机位：`CAM_01_WIDE`（主全景 24–28mm, role=`master_wide`）、`CAM_02_MED_TWO`（中景 35mm, role=`ots`）、`CAM_03_OTS_A`（过肩A 50mm, role=`ots`）、`CAM_04_OTS_B`（过肩反打B 50mm, role=`reverse`）、`CAM_05_CU_A`（近景A 85mm, role=`closeup`）、`CAM_06_CU_B`（近景B 85mm, role=`closeup`）。确保所有机位视线无墙体遮挡。',
    '5. 依次保存 `os.path.join(OUT_DIR, "scene.blend")`，渲染全部 6 张 `<cam_id>.png`，并写入 `os.path.join(OUT_DIR, "cameras.json")`，格式为 `{"cameras":[{"id":"CAM_01_WIDE","label":"主全景 (28mm)","role":"master_wide","lensMm":"28mm","fileName":"CAM_01_WIDE.png"}, ...]}`。',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Executes a Blender multi-camera white-box script in headless mode using a parameter array
 * (zero shell interpolation) and reads back the `.blend` file plus all rendered camera PNGs.
 */
export async function runBlenderMultiCamStage(options: {
  blenderBin: string;
  pythonCode: string;
  timeoutMs?: number;
}): Promise<RunBlenderMultiCamResult> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-blender-multicam-'));
  try {
    const scriptPath = path.join(tmpDir, 'stage_multicam.py');
    const outDir = path.join(tmpDir, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(scriptPath, options.pythonCode, 'utf8');

    const { stdout, stderr } = await execFileAsync(
      options.blenderBin,
      ['--background', '--factory-startup', '--python-exit-code', '1', '--python', scriptPath],
      {
        cwd: tmpDir,
        timeout: options.timeoutMs ?? 120_000,
        maxBuffer: 16 * 1024 * 1024,
        env: {
          ...process.env,
          AIRDIRECTOR_OUT_DIR: outDir,
        },
      }
    );

    const blendPath = path.join(outDir, 'scene.blend');
    const blendBuffer = fs.existsSync(blendPath) ? fs.readFileSync(blendPath) : null;

    const manifestPath = path.join(outDir, 'cameras.json');
    const cameras: RenderedBlenderCamera[] = [];

    if (fs.existsSync(manifestPath)) {
      const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
        cameras?: Array<Record<string, unknown>>;
      };
      for (const entry of raw.cameras ?? []) {
        const id = String(entry.id ?? '').trim();
        const fileName = path.basename(String(entry.fileName ?? `${id}.png`).trim());
        if (!id || !fileName || fileName.includes('..')) continue;
        const absImg = path.resolve(outDir, fileName);
        if (!absImg.startsWith(path.resolve(outDir) + path.sep) || !fs.existsSync(absImg)) {
          continue;
        }
        cameras.push({
          id,
          label: String(entry.label ?? id).trim() || id,
          lensMm: String(entry.lensMm ?? '35mm').trim() || '35mm',
          role: normalizeCameraRole(entry.role),
          fileName,
          pngBuffer: fs.readFileSync(absImg),
        });
      }
    }

    // Fallback: discover any CAM_*.png files if cameras.json was omitted by a custom script
    if (cameras.length === 0) {
      const pngs = fs
        .readdirSync(outDir)
        .filter((f) => /\.png$/i.test(f))
        .sort();
      for (let i = 0; i < pngs.length; i++) {
        const fileName = pngs[i]!;
        const id = path.basename(fileName, path.extname(fileName));
        cameras.push({
          id,
          label: id,
          lensMm: i === 0 ? '28mm' : '50mm',
          role: i === 0 ? 'master_wide' : 'custom',
          fileName,
          pngBuffer: fs.readFileSync(path.join(outDir, fileName)),
        });
      }
    }

    return {
      blendBuffer,
      cameras,
      stdout: String(stdout ?? ''),
      stderr: String(stderr ?? ''),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
