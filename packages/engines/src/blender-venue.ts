import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  VENUE_3D_PRESETS,
  Venue3DCameraPresetSchema,
  buildVenue3DAgentPrompt,
  type Venue3DCameraPreset,
  type Venue3DPresetDescriptor,
  type Venue3DPresetType,
  type Venue3DStyleMode,
} from '@airdirector/shared';

export { VENUE_3D_PRESETS, buildVenue3DAgentPrompt, type Venue3DPresetDescriptor };

const execFileAsync = promisify(execFile);

export interface RunBlenderVenueResult {
  glbBuffer: Buffer;
  blendBuffer: Buffer | null;
  previewPngBuffer: Buffer | null;
  cameras: Venue3DCameraPreset[];
  dimensionsMeters?: [number, number, number];
  blenderVersion: string | null;
  stdout: string;
  stderr: string;
}

function sanitizePyComment(raw: string | undefined, maxLen: number): string {
  return (raw ?? '')
    .replace(/[\r\n"\\]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Shared Blender Python preamble & export helpers compatible with Blender 3.x / 4.x / 5.x.
 * Converts Blender Z-up coordinates (x, y, z) to glTF/Three.js Y-up coordinates (x, z, -y)
 * so cameras in the browser 3D player match Blender cameras identically.
 */
function buildVenueBpyHeader(title: string, styleMode: Venue3DStyleMode): string {
  const safeTitle = sanitizePyComment(title, 80) || 'AirDirector 3D Venue';
  return `# AirDirector 3D Architectural Venue Generator (${safeTitle})
import bpy
import json
import math
import os
from mathutils import Vector

OUT_DIR = os.environ.get("AIRDIRECTOR_OUT_DIR", os.getcwd())
os.makedirs(OUT_DIR, exist_ok=True)
STYLE_MODE = "${styleMode}"

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# Fast studio architectural workbench render for crisp preview thumbnail
scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_shadows = True
scene.display.shading.show_cavity = True
scene.display.shading.cavity_type = "BOTH"
scene.render.resolution_x = 1280
scene.render.resolution_y = 720
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"

world = bpy.data.worlds.new("StudioWorld")
scene.world = world
world.color = (0.91, 0.90, 0.88) if STYLE_MODE != "exterior" else (0.82, 0.87, 0.93)

_MAT_CACHE = {}

def make_mat(name, rgba, roughness=0.72, metallic=0.0):
    if name in _MAT_CACHE:
        return _MAT_CACHE[name]
    mat = bpy.data.materials.new(name=name)
    r, g, b = float(rgba[0]), float(rgba[1]), float(rgba[2])
    a = float(rgba[3]) if len(rgba) > 3 else 1.0
    mat.diffuse_color = (r, g, b, a)
    mat.roughness = float(roughness)
    mat.metallic = float(metallic)
    try:
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf is not None:
            bsdf.inputs["Base Color"].default_value = (r, g, b, 1.0)
            bsdf.inputs["Roughness"].default_value = float(roughness)
            bsdf.inputs["Metallic"].default_value = float(metallic)
            if a < 0.99 and "Alpha" in bsdf.inputs:
                bsdf.inputs["Alpha"].default_value = a
    except Exception:
        pass
    _MAT_CACHE[name] = mat
    return mat

def add_box(name, loc, size, mat, rot_z_deg=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (float(size[0]), float(size[1]), float(size[2]))
    if rot_z_deg:
        obj.rotation_euler = (0.0, 0.0, math.radians(rot_z_deg))
    obj.data.materials.append(mat)
    return obj

def add_cyl(name, loc, radius, depth, mat, vertices=20, rot_euler=(0.0, 0.0, 0.0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=float(radius), depth=float(depth), location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.rotation_euler = rot_euler
    obj.data.materials.append(mat)
    return obj

def add_sphere(name, loc, radius, mat, scale=(1.0, 1.0, 1.0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=float(radius), location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    obj.data.materials.append(mat)
    return obj

def add_plant(prefix, x, y, z=0.0, height=1.15, mat_pot=None, mat_leaf=None):
    mp = mat_pot or make_mat("PlantPot", (0.76, 0.72, 0.67, 1.0), 0.78)
    ml = mat_leaf or make_mat("PlantLeaf", (0.38, 0.52, 0.36, 1.0), 0.72)
    add_cyl(f"{prefix}_Pot", (x, y, z + 0.18), 0.18, 0.36, mp, 16)
    add_cyl(f"{prefix}_Stem", (x, y, z + height * 0.45), 0.03, height * 0.55, make_mat("Stem", (0.36, 0.28, 0.20, 1.0), 0.85), 10)
    offsets = [(0.0, 0.0, height * 0.78, 0.28), (0.16, 0.12, height * 0.68, 0.22), (-0.15, 0.14, height * 0.66, 0.22), (0.12, -0.15, height * 0.64, 0.20), (-0.14, -0.12, height * 0.70, 0.21)]
    for i, (ox, oy, oz, rad) in enumerate(offsets):
        add_sphere(f"{prefix}_Foliage_{i}", (x + ox, y + oy, z + oz), rad, ml, (1.15, 1.0, 0.65))

def add_table_with_legs(prefix, x, y, w, d, h, top_mat, leg_mat, z=0.0):
    add_box(f"{prefix}_Top", (x, y, z + h - 0.025), (w, d, 0.05), top_mat)
    inset_x = max(0.06, w * 0.5 - 0.08)
    inset_y = max(0.06, d * 0.5 - 0.08)
    for ix, sx in enumerate((-inset_x, inset_x)):
        for iy, sy in enumerate((-inset_y, inset_y)):
            add_box(f"{prefix}_Leg_{ix}_{iy}", (x + sx, y + sy, z + (h - 0.05) * 0.5), (0.05, 0.05, h - 0.05), leg_mat)

def add_chair(prefix, x, y, yaw_deg, seat_mat, frame_mat, z=0.0):
    rad = math.radians(yaw_deg)
    ca, sa = math.cos(rad), math.sin(rad)
    add_box(f"{prefix}_Seat", (x, y, z + 0.45), (0.46, 0.46, 0.05), seat_mat, yaw_deg)
    bx = x - sa * (-0.21)
    by = y + ca * (-0.21)
    add_box(f"{prefix}_Back", (bx, by, z + 0.69), (0.44, 0.05, 0.44), seat_mat, yaw_deg)
    for i, (lx, ly) in enumerate(((-0.19, -0.19), (0.19, -0.19), (-0.19, 0.19), (0.19, 0.19))):
        rx = x + lx * ca - ly * sa
        ry = y + lx * sa + ly * ca
        add_box(f"{prefix}_Leg_{i}", (rx, ry, z + 0.22), (0.04, 0.04, 0.44), frame_mat, yaw_deg)

def add_window_frame(prefix, loc, size, frame_mat, glass_mat):
    w, d, h = size
    t = 0.05
    if w >= d:
        add_box(f"{prefix}_Top", (loc[0], loc[1], loc[2] + h * 0.5 - t * 0.5), (w, d, t), frame_mat)
        add_box(f"{prefix}_Bot", (loc[0], loc[1], loc[2] - h * 0.5 + t * 0.5), (w, d, t), frame_mat)
        add_box(f"{prefix}_L", (loc[0] - w * 0.5 + t * 0.5, loc[1], loc[2]), (t, d, h), frame_mat)
        add_box(f"{prefix}_R", (loc[0] + w * 0.5 - t * 0.5, loc[1], loc[2]), (t, d, h), frame_mat)
        add_box(f"{prefix}_Mid", (loc[0], loc[1], loc[2]), (t * 0.8, d * 0.9, h), frame_mat)
        add_box(f"{prefix}_Glass", loc, (w - t * 2, max(0.02, d * 0.2), h - t * 2), glass_mat)
    else:
        add_box(f"{prefix}_Top", (loc[0], loc[1], loc[2] + h * 0.5 - t * 0.5), (w, d, t), frame_mat)
        add_box(f"{prefix}_Bot", (loc[0], loc[1], loc[2] - h * 0.5 + t * 0.5), (w, d, t), frame_mat)
        add_box(f"{prefix}_L", (loc[0], loc[1] - d * 0.5 + t * 0.5, loc[2]), (w, t, h), frame_mat)
        add_box(f"{prefix}_R", (loc[0], loc[1] + d * 0.5 - t * 0.5, loc[2]), (w, t, h), frame_mat)
        add_box(f"{prefix}_Mid", (loc[0], loc[1], loc[2]), (w * 0.9, t * 0.8, h), frame_mat)
        add_box(f"{prefix}_Glass", loc, (max(0.02, w * 0.2), d - t * 2, h - t * 2), glass_mat)

def add_light(name, kind, loc, energy, color=(1.0, 0.98, 0.95)):
    ldata = bpy.data.lights.new(name=name, type=kind)
    ldata.energy = float(energy)
    ldata.color = color
    lobj = bpy.data.objects.new(name=name, object_data=ldata)
    scene.collection.objects.link(lobj)
    lobj.location = Vector(loc)
    return lobj

CAMERAS_MANIFEST = []
CAMERA_OBJECTS = {}

def add_cinema_camera(cam_id, name, role, loc, target, lens_mm=35.0, note=""):
    cam_data = bpy.data.cameras.new(cam_id)
    cam_data.lens = float(lens_mm)
    cam_data.sensor_width = 36.0
    cam_data.clip_start = 0.05
    cam_data.clip_end = 500.0
    cam_obj = bpy.data.objects.new(cam_id, cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = Vector(loc)
    direction = Vector(target) - cam_obj.location
    if direction.length < 1e-4:
        direction = Vector((0.0, 1.0, 0.0))
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    CAMERA_OBJECTS[cam_id] = cam_obj
    # Convert Blender Z-up (x, y, z) -> glTF / Three.js Y-up (x, z, -y)
    CAMERAS_MANIFEST.append({
        "id": cam_id,
        "name": name,
        "role": role,
        "lensMm": float(lens_mm),
        "position": [round(float(loc[0]), 3), round(float(loc[2]), 3), round(float(-loc[1]), 3)],
        "target": [round(float(target[0]), 3), round(float(target[2]), 3), round(float(-target[1]), 3)],
        "note": note,
    })
    return cam_obj

# Common architectural palette
MAT_WALL = make_mat("ArchWall", (0.91, 0.90, 0.88, 1.0), 0.82)
MAT_WALL_EXT = make_mat("ArchWallExt", (0.84, 0.83, 0.80, 1.0), 0.85)
MAT_OAK = make_mat("WarmOak", (0.80, 0.67, 0.52, 1.0), 0.62)
MAT_OAK_DARK = make_mat("DarkOak", (0.52, 0.39, 0.27, 1.0), 0.58)
MAT_TILE = make_mat("StoneTile", (0.86, 0.85, 0.83, 1.0), 0.48)
MAT_CONCRETE = make_mat("ArchConcrete", (0.64, 0.65, 0.66, 1.0), 0.86)
MAT_DARK_METAL = make_mat("DarkMetal", (0.16, 0.17, 0.19, 1.0), 0.35, 0.75)
MAT_BRASS = make_mat("BrushedBrass", (0.76, 0.64, 0.38, 1.0), 0.32, 0.82)
MAT_GLASS = make_mat("ArchGlass", (0.68, 0.80, 0.86, 0.32), 0.08, 0.05)
MAT_SOFA_BLUE = make_mat("SofaSlateBlue", (0.46, 0.59, 0.68, 1.0), 0.88)
MAT_SAGE = make_mat("SageGreen", (0.54, 0.64, 0.56, 1.0), 0.78)
MAT_CORAL = make_mat("AccentCoral", (0.86, 0.60, 0.53, 1.0), 0.84)
MAT_CREAM = make_mat("SoftCream", (0.93, 0.90, 0.85, 1.0), 0.85)
MAT_BLUSH = make_mat("SoftBlush", (0.89, 0.75, 0.70, 1.0), 0.86)
MAT_CHROME = make_mat("ChromeSteel", (0.78, 0.80, 0.82, 1.0), 0.22, 0.88)
`;
}

function buildVenueBpyFooter(dimensionsMeters: [number, number, number]): string {
  const [dx, dy, dz] = dimensionsMeters;
  return `
# Studio fill lights for glTF / Three.js & Blender viewport
add_light("KeySun", "SUN", (8.0, -8.0, 14.0), 2.8, (1.0, 0.97, 0.92))
add_light("FillPoint", "POINT", (-6.0, 6.0, 7.0), 180.0, (0.90, 0.94, 1.0))

# Save reusable .blend project
blend_path = os.path.join(OUT_DIR, "venue.blend")
bpy.ops.wm.save_as_mainfile(filepath=blend_path)

# Export self-contained glTF 2.0 binary (.glb) for browser WebGL playback
glb_path = os.path.join(OUT_DIR, "venue.glb")
bpy.ops.export_scene.gltf(
    filepath=glb_path,
    export_format="GLB",
    export_cameras=True,
    export_lights=True,
    export_apply=True,
    export_yup=True,
)

# Render crisp 3/4 isometric studio thumbnail from the overview camera
preview_cam = CAMERA_OBJECTS.get("CAM_01_OVERVIEW") or (next(iter(CAMERA_OBJECTS.values())) if CAMERA_OBJECTS else None)
if preview_cam is not None:
    scene.camera = preview_cam
    scene.render.filepath = os.path.join(OUT_DIR, "preview.png")
    bpy.ops.render.render(write_still=True)

meta_path = os.path.join(OUT_DIR, "venue_meta.json")
with open(meta_path, "w", encoding="utf-8") as fp:
    json.dump({
        "blenderVersion": bpy.app.version_string,
        "dimensionsMeters": [${dx}, ${dy}, ${dz}],
        "cameras": CAMERAS_MANIFEST,
    }, fp, ensure_ascii=False, indent=2)

print("AIRDIRECTOR_VENUE_3D_DONE", len(CAMERAS_MANIFEST))
`;
}

function buildApartmentBody(styleMode: Venue3DStyleMode): string {
  const wallH = styleMode === 'enclosed' ? 2.9 : 2.15;
  const wallZ = wallH * 0.5;
  return `
# === MODERN CUTAWAY APARTMENT FLOORPLAN (11.6m x 8.6m) ===
W, D, WH, WZ = 11.6, 8.6, ${wallH}, ${wallZ}

# Base plinth & oak plank flooring
add_box("Base_Plinth", (0.0, 0.0, -0.14), (W + 0.3, D + 0.3, 0.24), MAT_OAK)
add_box("Floor_Main_Oak", (-0.4, 0.0, -0.01), (W - 0.8, D - 0.2, 0.04), MAT_OAK)
# Decorative wood plank accent strips
for i, px in enumerate((-3.8, -1.6, 0.4, 2.1, -0.4)):
    add_box(f"Floor_Plank_{i}", (px, -0.5 + (i % 3) * 1.1, 0.012), (0.32, 1.9, 0.008), MAT_OAK_DARK)
# Kitchen & bath light stone tile zones
add_box("Floor_Kitchen_Tile", (3.2, 2.75, 0.005), (4.6, 2.9, 0.03), MAT_TILE)
add_box("Floor_Bath_Tile", (3.4, -0.25, 0.005), (3.8, 2.4, 0.03), MAT_TILE)

# Perimeter walls (clean architectural cutaway height)
# Front wall (y = -4.3) with two wide windows
add_box("Wall_Front_L", (-4.8, -4.2, WZ), (2.0, 0.22, WH), MAT_WALL)
add_box("Wall_Front_Mid", (0.0, -4.2, WZ), (3.6, 0.22, WH), MAT_WALL)
add_box("Wall_Front_R", (4.8, -4.2, WZ), (2.0, 0.22, WH), MAT_WALL)
add_box("Wall_Front_Sill_L", (-2.8, -4.2, 0.45), (2.0, 0.22, 0.90), MAT_WALL)
add_box("Wall_Front_Sill_R", (2.8, -4.2, 0.45), (2.0, 0.22, 0.90), MAT_WALL)
add_window_frame("Win_Front_L", (-2.8, -4.2, 1.48), (2.0, 0.16, 1.16), MAT_DARK_METAL, MAT_GLASS)
add_window_frame("Win_Front_R", (2.8, -4.2, 1.48), (2.0, 0.16, 1.16), MAT_DARK_METAL, MAT_GLASS)

# Back wall (y = 4.3)
add_box("Wall_Back_L", (-3.9, 4.2, WZ), (3.8, 0.22, WH), MAT_WALL)
add_box("Wall_Back_Mid", (1.2, 4.2, WZ), (3.2, 0.22, WH), MAT_WALL)
add_box("Wall_Back_R", (4.9, 4.2, WZ), (1.8, 0.22, WH), MAT_WALL)
add_box("Wall_Back_Sill_L", (-1.1, 4.2, 0.48), (1.8, 0.22, 0.96), MAT_WALL)
add_window_frame("Win_Back_L", (-1.1, 4.2, 1.50), (1.8, 0.16, 1.08), MAT_DARK_METAL, MAT_GLASS)

# Left & Right exterior walls
add_box("Wall_Left_Front", (-5.7, -2.5, WZ), (0.22, 3.4, WH), MAT_WALL)
add_box("Wall_Left_Mid_Sill", (-5.7, 0.4, 0.45), (0.22, 2.4, 0.90), MAT_WALL)
add_window_frame("Win_Left_Balcony", (-5.7, 0.4, 1.48), (0.16, 2.4, 1.16), MAT_DARK_METAL, MAT_GLASS)
add_box("Wall_Left_Back", (-5.7, 2.9, WZ), (0.22, 2.6, WH), MAT_WALL)

add_box("Wall_Right_Front", (5.7, -2.4, WZ), (0.22, 3.6, WH), MAT_WALL)
add_box("Wall_Right_Back", (5.7, 2.2, WZ), (0.22, 4.2, WH), MAT_WALL)
add_box("Wall_Right_Sill", (5.7, -0.2, 0.55), (0.22, 1.0, 1.10), MAT_WALL)
add_window_frame("Win_Right_Bath", (5.7, -0.2, 1.55), (0.16, 1.0, 0.90), MAT_DARK_METAL, MAT_GLASS)

# Interior room partition walls
# Hallway central spine & bedroom partitions
add_box("Part_Hall_Left", (-1.1, -2.3, WZ), (0.16, 3.8, WH), MAT_WALL)
add_box("Part_Hall_Right", (0.7, -2.3, WZ), (0.16, 3.8, WH), MAT_WALL)
add_box("Part_Bed1_Top", (-3.8, -0.5, WZ), (3.8, 0.16, WH), MAT_WALL)
add_box("Part_Study_Top", (3.6, -1.1, WZ), (4.2, 0.16, WH), MAT_WALL)
# Living / Back-bedroom partition
add_box("Part_Living_Back", (-2.2, 2.15, WZ), (4.2, 0.16, WH), MAT_WALL)
add_box("Part_Kitchen_Left", (1.2, 2.9, WZ), (0.16, 2.6, WH), MAT_WALL)
add_box("Part_Kitchen_Laundry", (4.3, 3.0, WZ), (0.16, 2.4, WH), MAT_WALL)
add_box("Part_Bath_Top", (3.6, 1.0, WZ), (4.2, 0.16, WH), MAT_WALL)

# === 1. LIVING ROOM (x: -4.2..0.0, y: -0.3..2.0) ===
add_box("Living_Rug", (-2.1, 0.85, 0.015), (3.1, 2.1, 0.02), MAT_CREAM)
# Blue 3-seat sofa against back partition
add_box("Sofa_Base", (-2.1, 1.65, 0.22), (2.25, 0.86, 0.36), MAT_SOFA_BLUE)
add_box("Sofa_Back", (-2.1, 1.98, 0.56), (2.25, 0.20, 0.56), MAT_SOFA_BLUE)
add_box("Sofa_Arm_L", (-3.14, 1.65, 0.42), (0.18, 0.86, 0.44), MAT_SOFA_BLUE)
add_box("Sofa_Arm_R", (-1.06, 1.65, 0.42), (0.18, 0.86, 0.44), MAT_SOFA_BLUE)
add_box("Sofa_Cushion_L", (-2.80, 1.72, 0.52), (0.36, 0.16, 0.34), MAT_CREAM, 10)
add_box("Sofa_Cushion_R", (-1.40, 1.72, 0.52), (0.36, 0.16, 0.34), MAT_CORAL, -12)
# Sage armchair
add_box("Armchair_Base", (-3.55, 0.80, 0.22), (0.85, 0.85, 0.36), MAT_SAGE, 82)
add_box("Armchair_Back", (-3.88, 0.82, 0.56), (0.20, 0.85, 0.56), MAT_SAGE, 82)
add_box("Armchair_Pillow", (-3.65, 0.82, 0.50), (0.18, 0.34, 0.30), MAT_CORAL, 75)
# Coffee table & decor
add_table_with_legs("CoffeeTable", -2.05, 0.65, 1.15, 0.60, 0.42, MAT_OAK_DARK, MAT_OAK_DARK)
add_box("CoffeeTable_Book", (-2.25, 0.65, 0.44), (0.28, 0.20, 0.03), MAT_CREAM, 8)
# TV console & flat screen
add_box("TV_Console", (-2.05, -0.22, 0.22), (1.95, 0.42, 0.44), MAT_OAK)
add_box("TV_Screen", (-2.05, -0.22, 0.86), (1.55, 0.06, 0.86), MAT_DARK_METAL)
# Brass standing floor lamp
add_cyl("FloorLamp_Base", (-0.15, 2.05, 0.02), 0.18, 0.04, MAT_BRASS, 18)
add_cyl("FloorLamp_Pole", (-0.15, 2.05, 0.82), 0.02, 1.60, MAT_BRASS, 12)
add_cyl("FloorLamp_Shade", (-0.15, 2.05, 1.62), 0.22, 0.34, MAT_CREAM, 20)
# Balcony nook & lush indoor plants
add_plant("Living_Plant_Big", -4.85, -0.05, 0.0, 1.45)
add_plant("Living_Plant_Small", -5.20, 0.45, 0.0, 0.95)
add_table_with_legs("Balcony_Table", -4.95, 1.20, 0.55, 0.55, 0.68, MAT_OAK_DARK, MAT_OAK_DARK)
add_chair("Balcony_Chair_1", -4.95, 1.85, 180, MAT_CREAM, MAT_OAK)
add_chair("Balcony_Chair_2", -4.95, 2.55, 180, MAT_CREAM, MAT_OAK)

# === 2. DINING & KITCHEN (x: 1.4..5.5, y: 1.1..4.1) ===
add_table_with_legs("DiningTable", 1.95, 1.45, 1.35, 0.85, 0.75, MAT_OAK, MAT_OAK)
add_chair("DiningChair_L1", 1.55, 1.95, 180, MAT_CREAM, MAT_OAK)
add_chair("DiningChair_L2", 2.35, 1.95, 180, MAT_CREAM, MAT_OAK)
add_chair("DiningChair_R1", 1.55, 0.95, 0, MAT_CREAM, MAT_OAK)
add_chair("DiningChair_R2", 2.35, 0.95, 0, MAT_CREAM, MAT_OAK)
add_box("Dining_Sideboard", (3.25, 1.40, 0.92), (0.55, 1.30, 1.84), MAT_OAK)
# Sage green L-kitchen cabinetry
add_box("Kitchen_Cab_Back", (2.85, 3.72, 0.44), (2.45, 0.65, 0.88), MAT_SAGE)
add_box("Kitchen_Counter_Back", (2.85, 3.72, 0.90), (2.50, 0.68, 0.05), MAT_CREAM)
add_box("Kitchen_Stove", (2.45, 3.72, 0.935), (0.72, 0.50, 0.03), MAT_DARK_METAL)
add_box("Kitchen_Sink", (3.55, 3.72, 0.93), (0.56, 0.44, 0.04), MAT_CHROME)
add_box("Kitchen_Hood_Flue", (2.45, 3.88, 1.95), (0.34, 0.28, 0.85), MAT_CHROME)
add_box("Kitchen_Hood_Base", (2.45, 3.76, 1.56), (0.84, 0.52, 0.16), MAT_CHROME)
add_box("Kitchen_Upper_L", (1.65, 3.85, 1.85), (0.62, 0.36, 0.72), MAT_CREAM)
add_box("Kitchen_Upper_R", (3.45, 3.85, 1.85), (0.62, 0.36, 0.72), MAT_CREAM)
add_box("Kitchen_Fridge", (1.58, 2.72, 0.96), (0.68, 0.70, 1.92), MAT_CREAM)
# Laundry alcove
add_box("Laundry_Washer", (4.95, 3.65, 0.44), (0.64, 0.64, 0.88), MAT_CREAM)
add_cyl("Laundry_Drum", (4.95, 3.31, 0.48), 0.20, 0.06, MAT_DARK_METAL, 20, (math.radians(90), 0.0, 0.0))

# === 3. BATHROOM (x: 1.8..5.5, y: -1.0..0.9) ===
add_box("Bath_Vanity", (2.75, -0.58, 0.42), (0.95, 0.52, 0.84), MAT_CREAM)
add_cyl("Bath_Basin", (2.75, -0.56, 0.87), 0.22, 0.10, MAT_WALL, 20)
add_box("Bath_Mirror", (2.75, -0.82, 1.45), (0.72, 0.04, 0.78), MAT_BRASS)
add_box("Bath_Shower_Glass", (4.35, -0.15, 1.05), (0.06, 1.45, 2.00), MAT_GLASS)
add_box("Bath_Shower_Wall", (4.95, 0.20, 1.05), (1.15, 1.20, 2.00), MAT_CONCRETE)

# === 4. MASTER BEDROOM (Front-Left x: -5.5..-1.2, y: -4.0..-0.6) ===
add_box("Bed1_Frame", (-2.75, -3.15, 0.20), (1.85, 2.05, 0.34), MAT_OAK)
add_box("Bed1_Mattress", (-2.75, -3.15, 0.44), (1.76, 1.96, 0.22), MAT_CREAM)
add_box("Bed1_Duvet", (-2.75, -3.35, 0.52), (1.78, 1.38, 0.14), MAT_BLUSH)
add_box("Bed1_Pillow_L", (-3.15, -2.35, 0.60), (0.62, 0.38, 0.14), MAT_WALL)
add_box("Bed1_Pillow_R", (-2.35, -2.35, 0.60), (0.62, 0.38, 0.14), MAT_WALL)
add_box("Bed1_Wardrobe", (-2.45, -1.05, 1.08), (2.15, 0.64, 2.16), MAT_OAK)
add_table_with_legs("Bed1_Desk", -4.75, -1.95, 0.75, 1.50, 0.75, MAT_OAK, MAT_OAK)
add_chair("Bed1_Chair", -4.10, -2.10, 90, MAT_SAGE, MAT_OAK)

# === 5. STUDY / SECOND ROOM (Front-Right x: 0.9..5.5, y: -4.0..-1.2) ===
add_box("Hall_Storage_Wall", (-0.20, -2.15, 1.05), (0.62, 3.65, 2.10), MAT_OAK)
add_box("Study_Sofa", (1.65, -2.55, 0.36), (0.85, 1.90, 0.72), MAT_SOFA_BLUE)
add_box("Study_Divider", (2.65, -3.35, 0.95), (1.95, 0.52, 1.90), MAT_OAK)
add_table_with_legs("Study_Desk", 4.65, -2.45, 0.78, 1.75, 0.75, MAT_OAK, MAT_OAK)
add_box("Study_Monitor", (4.85, -2.45, 1.06), (0.06, 0.68, 0.42), MAT_DARK_METAL)
add_chair("Study_Chair", 3.92, -2.45, -90, MAT_CREAM, MAT_OAK)

# === 6. BACK BEDROOM (x: -4.2..0.9, y: 2.3..4.0) ===
add_box("BackBed_Wardrobe", (-2.85, 3.15, 1.05), (2.15, 0.72, 2.10), MAT_OAK)
add_box("BackBed_Bed", (-0.75, 3.20, 0.35), (1.65, 1.85, 0.52), MAT_CREAM)

if STYLE_MODE == "enclosed":
    add_box("Ceiling_Slab", (0.0, 0.0, WH + 0.08), (W + 0.2, D + 0.2, 0.16), MAT_WALL)

# === CINEMA CAMERA RIG ===
add_cinema_camera("CAM_01_OVERVIEW", "剖面鸟瞰总览 (35mm)", "overview", (0.2, -13.2, 11.2), (0.0, 0.2, 0.7), 35, "经典 3/4 建筑剖面总览机位")
add_cinema_camera("CAM_02_LIVING_WIDE", "客厅全景机位 (24mm)", "wide", (0.5, -0.35, 1.48), (-2.5, 1.35, 0.95), 24, "客厅主景建立镜头")
add_cinema_camera("CAM_03_SOFA_MED", "沙发会客中景 (35mm)", "medium", (-2.0, -0.05, 1.38), (-2.1, 1.75, 0.85), 35, "沙发对话主角度")
add_cinema_camera("CAM_04_DINING_KITCHEN", "餐厨空间全景 (28mm)", "ots", (0.1, 0.2, 1.52), (2.8, 3.2, 1.05), 28, "餐厅向开放式厨房纵深")
add_cinema_camera("CAM_05_MASTER_BED", "主卧空间机位 (28mm)", "reverse", (-4.8, -3.55, 1.45), (-2.4, -1.8, 0.90), 28, "主卧窗边向床与衣柜")
add_cinema_camera("CAM_06_STUDY_CLOSE", "书房工作台特写 (50mm)", "closeup", (2.8, -1.65, 1.35), (4.7, -2.55, 0.95), 50, "书房桌面近景")
`;
}

function buildOfficeBody(styleMode: Venue3DStyleMode): string {
  const wallH = styleMode === 'enclosed' ? 3.2 : 2.35;
  const wallZ = wallH * 0.5;
  return `
# === MODERN CREATIVE OFFICE CUTAWAY (13.0m x 9.0m) ===
W, D, WH, WZ = 13.0, 9.0, ${wallH}, ${wallZ}

add_box("Base_Plinth", (0.0, 0.0, -0.14), (W + 0.3, D + 0.3, 0.24), MAT_CONCRETE)
add_box("Floor_Work", (-1.5, 0.0, -0.01), (9.6, D - 0.2, 0.04), MAT_OAK)
add_box("Floor_Conf_Lounge", (4.5, 0.0, -0.01), (3.8, D - 0.2, 0.04), MAT_TILE)

# Exterior walls + curtain wall glazing
add_box("Wall_Back", (0.0, 4.4, WZ), (W, 0.22, WH), MAT_WALL)
add_box("Wall_Left", (-6.4, 0.0, WZ), (0.22, D, WH), MAT_WALL)
add_box("Wall_Front_L", (-4.2, -4.4, WZ), (4.4, 0.22, WH), MAT_WALL)
add_box("Wall_Front_Sill", (1.2, -4.4, 0.35), (6.4, 0.22, 0.70), MAT_WALL)
add_window_frame("CurtainWall_Front_1", (-0.4, -4.4, 1.48), (3.1, 0.16, 1.56), MAT_DARK_METAL, MAT_GLASS)
add_window_frame("CurtainWall_Front_2", (2.8, -4.4, 1.48), (3.1, 0.16, 1.56), MAT_DARK_METAL, MAT_GLASS)
add_box("Wall_Front_R", (5.4, -4.4, WZ), (2.2, 0.22, WH), MAT_WALL)
add_box("Wall_Right", (6.4, 0.0, WZ), (0.22, D, WH), MAT_WALL)

# Glass-walled Conference Room (Back-Right x: 1.6..6.2, y: 0.4..4.2)
add_box("Conf_Glass_Front", (4.1, 0.4, WZ), (4.4, 0.08, WH), MAT_GLASS)
add_box("Conf_Frame_Top", (4.1, 0.4, WH - 0.05), (4.6, 0.12, 0.10), MAT_DARK_METAL)
add_box("Conf_Glass_Left", (1.8, 2.3, WZ), (0.08, 3.8, WH), MAT_GLASS)
add_box("Conf_Frame_LTop", (1.8, 2.3, WH - 0.05), (0.12, 3.8, 0.10), MAT_DARK_METAL)
add_table_with_legs("Conf_Table", 4.1, 2.35, 3.1, 1.30, 0.75, MAT_OAK_DARK, MAT_DARK_METAL)
for i, cx in enumerate((3.1, 4.1, 5.1)):
    add_chair(f"Conf_Chair_N_{i}", cx, 3.25, 180, MAT_SOFA_BLUE, MAT_DARK_METAL)
    add_chair(f"Conf_Chair_S_{i}", cx, 1.45, 0, MAT_SOFA_BLUE, MAT_DARK_METAL)
add_box("Conf_Screen", (6.24, 2.35, 1.35), (0.06, 2.1, 1.15), MAT_DARK_METAL)

# Open-Plan 6-Desk Workstation Pods (Left-Center x: -5.4..0.8, y: -1.4..3.2)
for row_i, ry in enumerate((2.1, -0.4)):
    add_box(f"Pod_Divider_{row_i}", (-2.5, ry, 0.96), (4.8, 0.06, 0.45), MAT_SAGE)
    for col_i, rx in enumerate((-4.1, -2.5, -0.9)):
        add_table_with_legs(f"Desk_{row_i}_{col_i}", rx, ry - 0.42, 1.48, 0.76, 0.74, MAT_OAK, MAT_DARK_METAL)
        add_box(f"Monitor_{row_i}_{col_i}", (rx, ry - 0.18, 1.02), (0.62, 0.05, 0.36), MAT_DARK_METAL)
        add_chair(f"WorkChair_{row_i}_{col_i}", rx, ry - 1.02, 0, MAT_DARK_METAL, MAT_CHROME)

# Coffee Pantry & Bar Counter (Back-Left x: -5.8..-2.8, y: 3.65)
add_box("Pantry_Counter", (-4.4, 3.85, 0.46), (2.8, 0.72, 0.92), MAT_SAGE)
add_box("Pantry_Top", (-4.4, 3.85, 0.94), (2.86, 0.76, 0.05), MAT_CREAM)
add_box("Pantry_Espresso", (-4.8, 3.85, 1.16), (0.52, 0.40, 0.38), MAT_CHROME)

# Reception Counter & Window Lounge (Front-Right x: 2.2..5.8, y: -3.6..-0.6)
add_box("Lounge_Rug", (4.0, -2.2, 0.015), (3.4, 2.6, 0.02), MAT_CREAM)
add_box("Lounge_Sofa", (4.9, -2.2, 0.34), (0.90, 2.25, 0.68), MAT_SOFA_BLUE)
add_box("Lounge_Sofa_Back", (5.28, -2.2, 0.60), (0.20, 2.25, 0.56), MAT_SOFA_BLUE)
add_table_with_legs("Lounge_CoffeeTable", 3.7, -2.2, 0.85, 1.25, 0.42, MAT_OAK, MAT_DARK_METAL)
add_box("Reception_Desk", (-4.2, -3.2, 0.52), (2.4, 0.75, 1.04), MAT_OAK_DARK)
add_box("Bookshelf_Left", (-6.05, 0.8, 1.05), (0.42, 2.8, 2.10), MAT_OAK_DARK)
add_plant("Office_Plant_1", 1.2, -3.6, 0.0, 1.55)
add_plant("Office_Plant_2", -5.8, 3.6, 0.0, 1.35)
add_plant("Office_Plant_3", 5.6, -3.6, 0.0, 1.40)

if STYLE_MODE == "enclosed":
    add_box("Ceiling_Slab", (0.0, 0.0, WH + 0.08), (W + 0.2, D + 0.2, 0.16), MAT_WALL)

add_cinema_camera("CAM_01_OVERVIEW", "办公室剖面鸟瞰 (35mm)", "overview", (0.5, -14.2, 11.8), (0.0, 0.2, 0.8), 35, "整体办公动线鸟瞰")
add_cinema_camera("CAM_02_OPEN_WIDE", "开放工位全景 (24mm)", "wide", (-5.6, -3.6, 1.62), (0.5, 1.5, 1.05), 24, "工位区建立主景")
add_cinema_camera("CAM_03_CONF_WIDE", "玻璃会议室机位 (28mm)", "medium", (2.15, 0.85, 1.48), (4.6, 2.55, 1.05), 28, "会议室玻璃内全景")
add_cinema_camera("CAM_04_DESK_OTS", "工位对话过肩 (50mm)", "ots", (-5.1, -1.65, 1.42), (-2.2, -0.35, 1.02), 50, "办公桌过肩镜头")
add_cinema_camera("CAM_05_LOUNGE_REV", "休闲会客区反打 (35mm)", "reverse", (2.0, -3.4, 1.42), (4.8, -2.0, 0.92), 35, "落地窗沙发角")
add_cinema_camera("CAM_06_PANTRY_CU", "茶水吧台近景 (50mm)", "closeup", (-2.2, 2.2, 1.45), (-4.5, 3.85, 1.12), 50, "茶水区交互细节")
`;
}

function buildVillaBody(styleMode: Venue3DStyleMode): string {
  const wallH = styleMode === 'enclosed' ? 3.2 : 2.55;
  const wallZ = wallH * 0.5;
  return `
# === MODERN COURTYARD VILLA (15.0m x 12.0m) ===
W, D, WH, WZ = 15.0, 12.0, ${wallH}, ${wallZ}
MAT_WATER = make_mat("PoolWater", (0.28, 0.72, 0.78, 0.82), 0.08)
MAT_LAWN = make_mat("GardenLawn", (0.42, 0.58, 0.36, 1.0), 0.90)

# Courtyard ground & lawn
add_box("Ground_Base", (0.0, 0.0, -0.18), (W + 0.6, D + 0.6, 0.30), MAT_CONCRETE)
add_box("Lawn_East", (4.5, -2.8, -0.01), (5.8, 6.2, 0.05), MAT_LAWN)
add_box("Timber_Deck", (-2.0, -3.2, 0.04), (8.2, 5.2, 0.10), MAT_OAK_DARK)

# Turquoise swimming pool & loungers
add_box("Pool_Rim", (-2.0, -3.5, 0.08), (6.4, 3.4, 0.12), MAT_TILE)
add_box("Pool_Water", (-2.0, -3.5, 0.11), (5.8, 2.8, 0.08), MAT_WATER)
for i, lx in enumerate((2.6, 4.1)):
    add_box(f"Lounger_{i}", (lx, -3.5, 0.28), (0.78, 1.95, 0.22), MAT_CREAM)
    add_box(f"Lounger_Back_{i}", (lx, -4.25, 0.48), (0.78, 0.52, 0.22), MAT_CREAM)

# Main Villa Interior Slab (y: 0.0..5.6)
add_box("Villa_Floor", (0.0, 2.8, 0.06), (13.6, 5.8, 0.14), MAT_TILE)
add_box("Villa_Wall_Back", (0.0, 5.6, WZ + 0.12), (13.6, 0.26, WH), MAT_WALL)
add_box("Villa_Wall_Left", (-6.7, 2.8, WZ + 0.12), (0.26, 5.8, WH), MAT_WALL)
add_box("Villa_Wall_Right", (6.7, 2.8, WZ + 0.12), (0.26, 5.8, WH), MAT_WALL)
# Glass sliding doors facing the pool
add_window_frame("Villa_Glazing_1", (-3.5, -0.05, 1.35), (4.6, 0.16, 2.40), MAT_DARK_METAL, MAT_GLASS)
add_window_frame("Villa_Glazing_2", (2.2, -0.05, 1.35), (4.6, 0.16, 2.40), MAT_DARK_METAL, MAT_GLASS)
add_box("Villa_Beam_Front", (0.0, -0.05, WH + 0.05), (13.8, 0.35, 0.26), MAT_WALL_EXT)

# Living Hall Sectional & Feature Wall
add_box("Villa_Rug", (-3.2, 2.6, 0.14), (4.2, 3.0, 0.02), MAT_CREAM)
add_box("Villa_Sofa_A", (-3.2, 3.6, 0.36), (3.1, 0.96, 0.44), MAT_CREAM)
add_box("Villa_Sofa_B", (-4.3, 2.5, 0.36), (0.96, 2.4, 0.44), MAT_CREAM)
add_box("Villa_Sofa_BackA", (-3.2, 4.02, 0.68), (3.1, 0.20, 0.56), MAT_CREAM)
add_table_with_legs("Villa_CoffeeTable", -2.9, 2.35, 1.45, 0.85, 0.42, MAT_OAK_DARK, MAT_DARK_METAL, 0.12)
add_box("Fireplace_Wall", (-6.35, 2.6, 1.42), (0.45, 2.4, 2.50), MAT_CONCRETE)

# Open Kitchen Island & Dining (Right Wing)
add_box("Kitchen_Island", (2.8, 2.6, 0.58), (2.8, 1.05, 0.92), MAT_CREAM)
add_box("Kitchen_Island_Top", (2.8, 2.6, 1.06), (2.9, 1.12, 0.06), MAT_OAK)
add_box("Kitchen_BackWall", (3.2, 5.1, 1.18), (4.6, 0.65, 2.10), MAT_OAK_DARK)
for i, sx in enumerate((1.9, 2.8, 3.7)):
    add_chair(f"Island_Stool_{i}", sx, 1.75, 0, MAT_SAGE, MAT_DARK_METAL, 0.12)

# Architectural Staircase & Cantilevered Upper Balcony Deck (Right-Back)
for step in range(9):
    add_box(f"Stair_{step}", (5.7, 0.8 + step * 0.38, 0.28 + step * 0.28), (1.35, 0.36, 0.08), MAT_OAK)
if STYLE_MODE != "cutaway":
    add_box("Upper_Cantilever_Roof", (0.0, 2.6, WH + 0.26), (14.4, 6.8, 0.26), MAT_WALL)

# Courtyard low walls & landscaping
add_box("Garden_Wall_L", (-7.4, -2.8, 0.72), (0.24, 6.4, 1.44), MAT_WALL_EXT)
add_box("Garden_Wall_R", (7.4, -2.8, 0.72), (0.24, 6.4, 1.44), MAT_WALL_EXT)
for i, (px, py) in enumerate(((-6.4, -5.0), (5.8, -5.0), (6.2, -1.2), (-6.2, -1.0))):
    add_plant(f"Villa_Tree_{i}", px, py, 0.0, 1.85)

add_cinema_camera("CAM_01_OVERVIEW", "别墅庭院鸟瞰 (35mm)", "overview", (1.2, -16.8, 12.6), (0.0, 0.6, 1.0), 35, "独栋别墅建筑与泳池鸟瞰")
add_cinema_camera("CAM_02_POOL_WIDE", "泳池望客厅全景 (24mm)", "wide", (-4.8, -5.4, 1.65), (0.4, 2.5, 1.25), 24, "户外泳池建立全景")
add_cinema_camera("CAM_03_LIVING_MED", "客厅落地窗中景 (35mm)", "medium", (-0.6, 0.6, 1.50), (-3.5, 3.2, 1.00), 35, "客厅沙发与壁炉")
add_cinema_camera("CAM_04_ISLAND_OTS", "中岛厨房机位 (35mm)", "ots", (0.2, 1.2, 1.52), (3.4, 3.4, 1.15), 35, "开放式厨房中岛")
add_cinema_camera("CAM_05_TERRACE_REV", "室内望泳池反打 (28mm)", "reverse", (-2.6, 3.2, 1.55), (-1.2, -3.4, 0.85), 28, "透玻璃望向户外泳池")
add_cinema_camera("CAM_06_LOUNGE_DETAIL", "泳池躺椅特写 (50mm)", "closeup", (0.8, -5.2, 1.35), (3.3, -3.4, 0.55), 50, "庭院休闲细节")
`;
}

function buildStreetBody(): string {
  return `
# === CINEMATIC URBAN STREET BLOCK (24.0m long x 15.0m wide) ===
MAT_ASPHALT = make_mat("Asphalt", (0.22, 0.23, 0.25, 1.0), 0.90)
MAT_SIDEWALK = make_mat("SidewalkStone", (0.72, 0.71, 0.68, 1.0), 0.84)
MAT_BRICK = make_mat("WarmBrick", (0.66, 0.43, 0.35, 1.0), 0.85)
MAT_PLASTER_WARM = make_mat("PlasterWarm", (0.86, 0.80, 0.72, 1.0), 0.84)
MAT_PLASTER_SAGE = make_mat("PlasterSage", (0.58, 0.65, 0.60, 1.0), 0.82)
MAT_PLASTER_BLUE = make_mat("PlasterBlue", (0.48, 0.55, 0.64, 1.0), 0.82)
MAT_SIGN_GLOW = make_mat("ShopGlow", (0.98, 0.88, 0.66, 1.0), 0.30)

# Roadway, markings & sidewalks
add_box("Road_Asphalt", (0.0, 0.0, -0.05), (24.0, 7.4, 0.10), MAT_ASPHALT)
for i in range(-4, 5):
    add_box(f"Lane_Dash_{i}", (i * 2.4, 0.0, 0.006), (1.2, 0.14, 0.012), MAT_CREAM)
# Zebra crosswalk
for i in range(-4, 5):
    add_box(f"Crosswalk_{i}", (-3.5, i * 0.72, 0.008), (2.2, 0.38, 0.014), MAT_CREAM)

add_box("Sidewalk_North", (0.0, 5.6, 0.06), (24.0, 3.8, 0.22), MAT_SIDEWALK)
add_box("Sidewalk_South", (0.0, -5.6, 0.06), (24.0, 3.8, 0.22), MAT_SIDEWALK)

# North side multi-story storefront buildings
north_buildings = [
    ("Bldg_N1", -8.2, 6.2, 7.2, 4.4, MAT_BRICK, MAT_CORAL),
    ("Bldg_N2", -1.8, 5.8, 8.8, 4.4, MAT_PLASTER_WARM, MAT_SAGE),
    ("Bldg_N3", 4.2, 5.6, 6.6, 4.4, MAT_PLASTER_SAGE, MAT_SOFA_BLUE),
    ("Bldg_N4", 9.6, 4.8, 8.0, 4.4, MAT_PLASTER_BLUE, MAT_BRASS),
]
for name, bx, bw, bh, bd, bmat, awning_mat in north_buildings:
    by = 7.4 + bd * 0.5 - 1.2
    add_box(name, (bx, by, bh * 0.5), (bw, bd, bh), bmat)
    # Ground floor storefront window & awning
    add_box(f"{name}_ShopWin", (bx, by - bd * 0.5 - 0.02, 1.55), (bw * 0.72, 0.10, 2.30), MAT_SIGN_GLOW)
    add_box(f"{name}_Awning", (bx, by - bd * 0.5 - 0.55, 2.90), (bw * 0.78, 1.15, 0.12), awning_mat)
    # Upper floor windows
    for floor in range(1, max(2, int(bh // 2.8))):
        fz = 1.6 + floor * 2.5
        if fz + 0.8 < bh:
            for wx in (-bw * 0.26, 0.0, bw * 0.26):
                add_window_frame(f"{name}_W_{floor}_{wx:.1f}", (bx + wx, by - bd * 0.5 - 0.02, fz), (1.0, 0.12, 1.35), MAT_DARK_METAL, MAT_GLASS)
    # Vertical signage board
    add_box(f"{name}_Sign", (bx + bw * 0.36, by - bd * 0.5 - 0.45, 4.2), (0.14, 0.75, 1.95), awning_mat)

# South side lower facades (cutaway height for clear aerial & street sightlines)
south_buildings = [
    ("Bldg_S1", -7.5, 6.8, 5.4, 4.0, MAT_PLASTER_WARM, MAT_SOFA_BLUE),
    ("Bldg_S2", 0.5, 7.2, 6.2, 4.0, MAT_BRICK, MAT_CORAL),
    ("Bldg_S3", 8.2, 6.8, 5.2, 4.0, MAT_PLASTER_SAGE, MAT_OAK_DARK),
]
for name, bx, bw, bh, bd, bmat, awning_mat in south_buildings:
    by = -(7.4 + bd * 0.5 - 1.2)
    add_box(name, (bx, by, bh * 0.5), (bw, bd, bh), bmat)
    add_box(f"{name}_ShopWin", (bx, by + bd * 0.5 + 0.02, 1.55), (bw * 0.70, 0.10, 2.25), MAT_SIGN_GLOW)
    add_box(f"{name}_Awning", (bx, by + bd * 0.5 + 0.52, 2.85), (bw * 0.76, 1.08, 0.12), awning_mat)

# Streetlamps, benches, street trees & stylized parked car
for i, lx in enumerate((-9.0, -2.5, 4.0, 9.5)):
    for side, ly in (("N", 4.15), ("S", -4.15)):
        add_cyl(f"LampPole_{side}_{i}", (lx, ly, 2.1), 0.07, 4.2, MAT_DARK_METAL, 10)
        add_box(f"LampArm_{side}_{i}", (lx, ly + (-0.45 if side == "N" else 0.45), 4.15), (0.12, 0.95, 0.10), MAT_DARK_METAL)
        add_box(f"LampHead_{side}_{i}", (lx, ly + (-0.82 if side == "N" else 0.82), 4.06), (0.36, 0.24, 0.10), MAT_SIGN_GLOW)

for i, tx in enumerate((-6.0, 1.2, 7.2)):
    add_plant(f"StreetTree_N_{i}", tx, 4.35, 0.15, 2.55)
    add_plant(f"StreetTree_S_{i}", tx - 1.5, -4.35, 0.15, 2.40)

add_box("Bench_N1", (-0.4, 4.65, 0.44), (1.65, 0.52, 0.12), MAT_OAK_DARK)
add_box("Bench_S1", (3.2, -4.65, 0.44), (1.65, 0.52, 0.12), MAT_OAK_DARK)

# Stylized parked vehicle on south curb
add_box("Car_Body", (4.8, -2.4, 0.58), (4.1, 1.75, 0.68), MAT_SOFA_BLUE)
add_box("Car_Cabin", (4.5, -2.4, 1.15), (2.2, 1.55, 0.58), MAT_GLASS)
for ix, wx in enumerate((3.5, 6.1)):
    for iy, wy in enumerate((-3.25, -1.55)):
        add_cyl(f"Car_Wheel_{ix}_{iy}", (wx, wy, 0.34), 0.34, 0.24, MAT_DARK_METAL, 16, (math.radians(90), 0.0, 0.0))

add_cinema_camera("CAM_01_OVERVIEW", "街区鸟瞰总览 (35mm)", "overview", (-16.5, -15.5, 13.5), (0.5, 1.2, 2.2), 35, "整条街区建筑群与动线鸟瞰")
add_cinema_camera("CAM_02_STREET_WIDE", "街道纵深主全景 (24mm)", "wide", (-10.8, 0.0, 1.68), (8.0, 0.6, 2.1), 24, "沿街道中轴线建立全景")
add_cinema_camera("CAM_03_SIDEWALK_MED", "人行道橱窗中景 (35mm)", "medium", (-7.5, 4.6, 1.58), (2.5, 5.4, 1.65), 35, "沿北侧商铺橱窗跟拍")
add_cinema_camera("CAM_04_CROSSWALK", "斑马线低角度 (28mm)", "ots", (-6.2, -2.8, 1.15), (-1.8, 3.8, 1.9), 28, "斑马线与咖啡馆门头")
add_cinema_camera("CAM_05_REVERSE", "街尾反打机位 (35mm)", "reverse", (10.5, 1.2, 1.65), (-6.0, 0.4, 1.8), 35, "街尾180度反打全景")
add_cinema_camera("CAM_06_SHOP_DETAIL", "临街店面近景 (50mm)", "closeup", (-1.8, -1.6, 1.52), (-1.8, 5.8, 1.75), 50, "商铺橱窗与遮阳棚特写")
`;
}

function buildCafeBody(styleMode: Venue3DStyleMode): string {
  const wallH = styleMode === 'enclosed' ? 3.2 : 2.35;
  const wallZ = wallH * 0.5;
  return `
# === BOUTIQUE CORNER CAFE CUTAWAY (10.6m x 8.4m) ===
W, D, WH, WZ = 10.6, 8.4, ${wallH}, ${wallZ}
MAT_ESPRESSO_WOOD = make_mat("WalnutWood", (0.42, 0.29, 0.20, 1.0), 0.56)
MAT_BRICK_CAFE = make_mat("CafeBrick", (0.68, 0.45, 0.36, 1.0), 0.85)
MAT_LEATHER = make_mat("TanLeather", (0.62, 0.40, 0.25, 1.0), 0.65)
MAT_CHALK = make_mat("Chalkboard", (0.14, 0.16, 0.17, 1.0), 0.88)

# Sidewalk terrace & warm oak interior floor
add_box("Base_Plinth", (0.0, 0.0, -0.14), (W + 0.4, D + 2.4, 0.24), MAT_CONCRETE)
add_box("Cafe_Floor_Oak", (0.0, 0.8, -0.01), (W, D - 1.6, 0.04), MAT_OAK)
add_box("Cafe_Sidewalk", (0.0, -3.9, 0.0), (W + 0.2, 2.6, 0.06), MAT_TILE)

# Walls (Back brick wall, Left bookshelf wall, Right window wall, Front storefront glazing)
add_box("Wall_Back", (0.0, 4.1, WZ), (W, 0.22, WH), MAT_BRICK_CAFE)
add_box("Wall_Left", (-5.2, 0.8, WZ), (0.22, 6.8, WH), MAT_WALL)
add_box("Wall_Right_Back", (5.2, 2.6, WZ), (0.22, 3.2, WH), MAT_WALL)
add_box("Wall_Right_Sill", (5.2, -0.7, 0.42), (0.22, 3.4, 0.84), MAT_WALL)
add_window_frame("Win_Right", (5.2, -0.7, 1.50), (0.16, 3.4, 1.32), MAT_DARK_METAL, MAT_GLASS)
# Front storefront window & door opening
add_box("Storefront_Sill_L", (-3.1, -2.5, 0.40), (3.8, 0.20, 0.80), MAT_WALL)
add_window_frame("Storefront_Win_L", (-3.1, -2.5, 1.48), (3.8, 0.16, 1.36), MAT_DARK_METAL, MAT_GLASS)
add_box("Storefront_Sill_R", (3.1, -2.5, 0.40), (3.8, 0.20, 0.80), MAT_WALL)
add_window_frame("Storefront_Win_R", (3.1, -2.5, 1.48), (3.8, 0.16, 1.36), MAT_DARK_METAL, MAT_GLASS)
add_box("Storefront_Awning", (0.0, -3.15, WH - 0.10), (W - 0.4, 1.25, 0.12), MAT_SAGE)

# Long Espresso Bar Counter (Back-Right x: 0.4..4.6, y: 1.8..2.6)
add_box("Bar_Counter", (2.5, 2.15, 0.50), (4.2, 0.85, 1.00), MAT_ESPRESSO_WOOD)
add_box("Bar_Top", (2.5, 2.15, 1.03), (4.3, 0.92, 0.06), MAT_CREAM)
add_box("Bar_BackCounter", (2.5, 3.65, 0.46), (4.2, 0.65, 0.92), MAT_ESPRESSO_WOOD)
add_box("Espresso_Machine", (3.3, 2.20, 1.28), (0.76, 0.48, 0.44), MAT_CHROME)
add_box("Pastry_Showcase", (1.25, 2.15, 1.32), (1.15, 0.62, 0.52), MAT_GLASS)
add_box("Menu_Chalkboard", (2.5, 3.96, 1.65), (2.6, 0.06, 0.95), MAT_CHALK)
# Pendant lamps over counter
for i, px in enumerate((1.3, 2.5, 3.7)):
    add_cyl(f"Pendant_{i}", (px, 2.15, 2.05), 0.16, 0.22, MAT_BRASS, 16)
# Bar stools
for i, sx in enumerate((1.1, 2.0, 2.9, 3.8)):
    add_cyl(f"BarStool_Seat_{i}", (sx, 1.32, 0.70), 0.18, 0.06, MAT_LEATHER, 16)
    add_cyl(f"BarStool_Leg_{i}", (sx, 1.32, 0.35), 0.03, 0.68, MAT_DARK_METAL, 10)

# Leather Booth Seating & Bookshelf Wall (Left x: -4.9..-1.6)
add_box("Bookshelf_Cafe", (-4.88, 1.2, 1.10), (0.40, 4.4, 2.20), MAT_ESPRESSO_WOOD)
for i, by in enumerate((-0.4, 2.2)):
    add_box(f"Booth_Bench_{i}", (-3.95, by, 0.38), (0.72, 1.75, 0.76), MAT_LEATHER)
    add_table_with_legs(f"Booth_Table_{i}", -2.85, by, 0.95, 1.15, 0.74, MAT_OAK, MAT_DARK_METAL)
    add_chair(f"Booth_ChairA_{i}", -1.95, by - 0.32, 90, MAT_OAK_DARK, MAT_DARK_METAL)
    add_chair(f"Booth_ChairB_{i}", -1.95, by + 0.32, 90, MAT_OAK_DARK, MAT_DARK_METAL)

# Window Bistro Round Tables & Outdoor Sidewalk Seating
for i, (tx, ty) in enumerate(((2.2, -1.1), (3.8, -1.1), (-2.6, -3.9), (2.6, -3.9))):
    add_cyl(f"BistroTop_{i}", (tx, ty, 0.74), 0.42, 0.04, MAT_CREAM, 22)
    add_cyl(f"BistroLeg_{i}", (tx, ty, 0.37), 0.04, 0.72, MAT_DARK_METAL, 12)
    add_chair(f"BistroChL_{i}", tx - 0.68, ty, -90, MAT_SAGE, MAT_DARK_METAL)
    add_chair(f"BistroChR_{i}", tx + 0.68, ty, 90, MAT_SAGE, MAT_DARK_METAL)

add_plant("Cafe_Plant_1", -4.5, -1.8, 0.0, 1.45)
add_plant("Cafe_Plant_2", 4.5, 0.5, 0.0, 1.35)
add_plant("Cafe_Plant_Out", -4.6, -3.8, 0.0, 1.15)

if STYLE_MODE == "enclosed":
    add_box("Ceiling_Slab", (0.0, 0.8, WH + 0.08), (W + 0.2, 7.0, 0.16), MAT_WALL)

add_cinema_camera("CAM_01_OVERVIEW", "咖啡馆剖面鸟瞰 (35mm)", "overview", (0.0, -12.8, 10.6), (0.0, 0.4, 0.8), 35, "咖啡馆内外空间剖面总览")
add_cinema_camera("CAM_02_INTERIOR_WIDE", "咖啡馆主景全景 (24mm)", "wide", (-4.4, -2.0, 1.55), (2.2, 2.2, 1.15), 24, "从入口窗边望向吧台主景")
add_cinema_camera("CAM_03_BAR_MED", "意式吧台中景 (35mm)", "medium", (1.2, -0.4, 1.48), (2.7, 2.3, 1.18), 35, "咖啡师吧台交互机位")
add_cinema_camera("CAM_04_BOOTH_OTS", "卡座对谈过肩 (50mm)", "ots", (-1.5, -1.4, 1.35), (-3.5, 0.2, 0.98), 50, "卡座对话主角度")
add_cinema_camera("CAM_05_WINDOW_REV", "吧台望临街窗反打 (28mm)", "reverse", (3.2, 3.1, 1.52), (-1.2, -2.4, 1.05), 28, "吧台内视角反打外景")
add_cinema_camera("CAM_06_PATIO_EXT", "户外外摆区机位 (35mm)", "closeup", (-4.8, -5.2, 1.42), (1.8, -3.0, 1.05), 35, "临街外摆与橱窗氛围")
`;
}

function buildCustomStudioBody(styleMode: Venue3DStyleMode): string {
  const wallH = styleMode === 'enclosed' ? 3.2 : 2.35;
  const wallZ = wallH * 0.5;
  return `
# === VERSATILE ARCHITECTURAL STUDIO SET (10.0m x 8.0m) ===
W, D, WH, WZ = 10.0, 8.0, ${wallH}, ${wallZ}
add_box("Base_Plinth", (0.0, 0.0, -0.12), (W + 0.3, D + 0.3, 0.20), MAT_CONCRETE)
add_box("Studio_Floor", (0.0, 0.0, -0.01), (W, D, 0.04), MAT_OAK)
add_box("Wall_Back_L", (-3.1, 3.9, WZ), (3.8, 0.22, WH), MAT_WALL)
add_box("Wall_Back_R", (3.1, 3.9, WZ), (3.8, 0.22, WH), MAT_WALL)
add_box("Wall_Back_Sill", (0.0, 3.9, 0.48), (2.4, 0.22, 0.96), MAT_WALL)
add_window_frame("Studio_Win", (0.0, 3.9, 1.55), (2.4, 0.16, 1.18), MAT_DARK_METAL, MAT_GLASS)
add_box("Wall_Left", (-4.9, 0.0, WZ), (0.22, D, WH), MAT_WALL)
add_box("Wall_Right", (4.9, 0.0, WZ), (0.22, D, WH), MAT_WALL)

add_box("Main_Rug", (0.0, 0.6, 0.015), (4.2, 3.0, 0.02), MAT_CREAM)
add_table_with_legs("Center_Table", 0.0, 0.6, 2.0, 1.0, 0.75, MAT_OAK_DARK, MAT_DARK_METAL)
add_chair("Chair_A", -1.35, 0.6, -90, MAT_SOFA_BLUE, MAT_OAK)
add_chair("Chair_B", 1.35, 0.6, 90, MAT_SAGE, MAT_OAK)
add_box("Side_Credenza", (4.35, 1.0, 0.45), (0.65, 2.6, 0.90), MAT_OAK)
add_box("Lounge_Sofa", (-3.8, -1.6, 0.36), (0.90, 2.2, 0.72), MAT_SOFA_BLUE)
add_plant("Studio_Plant_L", -4.2, 3.1, 0.0, 1.45)
add_plant("Studio_Plant_R", 4.2, 3.1, 0.0, 1.30)

if STYLE_MODE == "enclosed":
    add_box("Ceiling_Slab", (0.0, 0.0, WH + 0.08), (W + 0.2, D + 0.2, 0.16), MAT_WALL)

add_cinema_camera("CAM_01_OVERVIEW", "场地剖面鸟瞰 (35mm)", "overview", (0.0, -11.5, 9.8), (0.0, 0.4, 0.8), 35, "场地空间总览")
add_cinema_camera("CAM_02_WIDE", "主景全景机位 (24mm)", "wide", (0.0, -3.5, 1.52), (0.0, 1.6, 1.10), 24, "主全景建立机位")
add_cinema_camera("CAM_03_MED_L", "左侧中景机位 (35mm)", "medium", (-3.2, -2.4, 1.42), (0.6, 0.9, 1.05), 35, "斜侧中景")
add_cinema_camera("CAM_04_OTS_A", "机位A过肩 (50mm)", "ots", (-2.2, -0.4, 1.38), (1.2, 0.8, 1.02), 50, "过肩对拍")
add_cinema_camera("CAM_05_REV_B", "机位B反打 (50mm)", "reverse", (2.2, -0.4, 1.38), (-1.2, 0.8, 1.02), 50, "反打机位")
add_cinema_camera("CAM_06_DETAIL", "桌面近景特写 (85mm)", "closeup", (0.8, -1.2, 1.32), (0.0, 0.6, 0.85), 85, "前景桌面特写")
`;
}

/**
 * Generates a self-contained, deterministic Blender Python (`bpy`) architectural venue script
 * that builds the requested venue preset, exports `.glb` + `.blend` + studio preview `.png`,
 * and writes glTF Y-up aligned cinema camera metadata into `venue_meta.json`.
 */
export function buildParametricVenueBpyScript(options: {
  preset: Venue3DPresetType;
  styleMode: Venue3DStyleMode;
  title?: string;
  prompt?: string;
}): string {
  const effectiveStyle: Venue3DStyleMode =
    options.preset === 'street' ? 'exterior' : options.styleMode;
  const header = buildVenueBpyHeader(
    options.title || options.preset,
    effectiveStyle
  );

  let body: string;
  let dims: [number, number, number];
  switch (options.preset) {
    case 'apartment':
      body = buildApartmentBody(effectiveStyle);
      dims = [11.6, 8.6, effectiveStyle === 'enclosed' ? 2.9 : 2.15];
      break;
    case 'office':
      body = buildOfficeBody(effectiveStyle);
      dims = [13.0, 9.0, effectiveStyle === 'enclosed' ? 3.2 : 2.35];
      break;
    case 'villa':
      body = buildVillaBody(effectiveStyle);
      dims = [15.0, 12.0, effectiveStyle === 'enclosed' ? 3.2 : 2.55];
      break;
    case 'street':
      body = buildStreetBody();
      dims = [24.0, 15.0, 8.8];
      break;
    case 'cafe':
      body = buildCafeBody(effectiveStyle);
      dims = [10.6, 8.4, effectiveStyle === 'enclosed' ? 3.2 : 2.35];
      break;
    default:
      body = buildCustomStudioBody(effectiveStyle);
      dims = [10.0, 8.0, effectiveStyle === 'enclosed' ? 3.2 : 2.35];
      break;
  }

  return `${header}\n${body}\n${buildVenueBpyFooter(dims)}`;
}

/**
 * Builds a concise error-repair prompt when an AI-authored bpy script fails in headless Blender.
 */
export function buildVenue3DRepairPrompt(options: {
  previousCode: string;
  blenderError: string;
  isZh?: boolean;
}): string {
  return [
    options.isZh !== false
      ? '你刚才编写的 Blender Python (bpy) 3D 场地脚本在无头 Blender 5.x 中运行报错，请直接修复并输出完整可运行的 ```python ... ``` 代码块（保留全部建模细节与 venue.glb / preview.png / venue_meta.json 输出契约）。'
      : 'Your previous Blender Python (bpy) venue script failed in headless Blender. Fix it and output the complete runnable ```python ... ``` block preserving venue.glb / preview.png / venue_meta.json exports.',
    '',
    '【Blender 报错信息】',
    options.blenderError.slice(0, 1800),
    '',
    '【原脚本】',
    '```python',
    options.previousCode.slice(0, 18000),
    '```',
  ].join('\n');
}

function normalizeVenueCameras(raw: unknown): Venue3DCameraPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: Venue3DCameraPreset[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const parsed = Venue3DCameraPresetSchema.safeParse({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `CAM_${String(i + 1).padStart(2, '0')}`,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `机位 ${i + 1}`,
      role: typeof obj.role === 'string' ? obj.role.trim().toLowerCase() : 'custom',
      lensMm: typeof obj.lensMm === 'number' ? obj.lensMm : Number(obj.lensMm) || 35,
      position: obj.position,
      target: obj.target,
      note: typeof obj.note === 'string' ? obj.note.trim().slice(0, 400) : undefined,
    });
    if (parsed.success) {
      out.push(parsed.data);
    }
  }
  return out;
}

/**
 * Executes a Blender 3D venue script in headless mode using a parameter array (zero shell interpolation),
 * returning the self-contained `.glb` binary, optional `.blend`, studio preview PNG, and camera presets.
 */
export async function runBlenderVenueStage(options: {
  blenderBin: string;
  pythonCode: string;
  timeoutMs?: number;
}): Promise<RunBlenderVenueResult> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-blender-venue3d-'));
  try {
    const scriptPath = path.join(tmpDir, 'venue_stage.py');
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

    const glbPath = path.join(outDir, 'venue.glb');
    if (!fs.existsSync(glbPath) || fs.statSync(glbPath).size === 0) {
      const snippet = `${stderr ?? ''}\n${stdout ?? ''}`.trim().slice(-800);
      throw new Error(
        `Blender 未成功导出 venue.glb 模型文件。${snippet ? `\n${snippet}` : ''}`
      );
    }
    const glbBuffer = fs.readFileSync(glbPath);

    const blendPath = path.join(outDir, 'venue.blend');
    const blendBuffer =
      fs.existsSync(blendPath) && fs.statSync(blendPath).size > 0
        ? fs.readFileSync(blendPath)
        : null;

    const previewPath = path.join(outDir, 'preview.png');
    const previewPngBuffer =
      fs.existsSync(previewPath) && fs.statSync(previewPath).size > 0
        ? fs.readFileSync(previewPath)
        : null;

    let cameras: Venue3DCameraPreset[] = [];
    let dimensionsMeters: [number, number, number] | undefined;
    let blenderVersion: string | null = null;

    const metaPath = path.join(outDir, 'venue_meta.json');
    if (fs.existsSync(metaPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
        cameras = normalizeVenueCameras(parsed.cameras);
        if (typeof parsed.blenderVersion === 'string' && parsed.blenderVersion.trim()) {
          blenderVersion = parsed.blenderVersion.trim();
        }
        if (
          Array.isArray(parsed.dimensionsMeters) &&
          parsed.dimensionsMeters.length === 3 &&
          parsed.dimensionsMeters.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
        ) {
          dimensionsMeters = [
            parsed.dimensionsMeters[0] as number,
            parsed.dimensionsMeters[1] as number,
            parsed.dimensionsMeters[2] as number,
          ];
        }
      } catch {
        // Ignore malformed metadata JSON and fall back to default overview camera
      }
    }

    if (cameras.length === 0) {
      cameras = [
        {
          id: 'CAM_01_OVERVIEW',
          name: '鸟瞰总览 (35mm)',
          role: 'overview',
          lensMm: 35,
          position: [0, 10, 12],
          target: [0, 0.8, 0],
        },
      ];
    }

    return {
      glbBuffer,
      blendBuffer,
      previewPngBuffer,
      cameras,
      dimensionsMeters,
      blenderVersion,
      stdout: String(stdout ?? ''),
      stderr: String(stderr ?? ''),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
