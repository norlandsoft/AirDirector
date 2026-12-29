/**
 * AirDirector Architectural PBR & Beveled Modeling Kit (`ad_arch_kit.py`).
 * Written alongside every Blender venue script in the temporary execution directory
 * so AI-authored scripts can simply `from ad_arch_kit import *` to build photorealistic,
 * box-UV textured, smoothly beveled, spacious film-set 3D venues in seconds.
 */
export const AD_ARCH_KIT_PY = `# AirDirector Photorealistic Architectural PBR & Beveled Modeling Kit
import bpy
import bmesh
import json
import math
import os
import numpy as np
from mathutils import Vector

OUT_DIR = os.environ.get("AIRDIRECTOR_OUT_DIR", os.getcwd())
os.makedirs(OUT_DIR, exist_ok=True)

_MAT_CACHE = {}
_IMG_CACHE = {}
CAMERAS_MANIFEST = []
CAMERA_OBJECTS = {}


def reset_scene(style_mode="cutaway"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _MAT_CACHE.clear()
    _IMG_CACHE.clear()
    CAMERAS_MANIFEST.clear()
    CAMERA_OBJECTS.clear()
    scene = bpy.context.scene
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
    world.color = (0.86, 0.84, 0.81) if style_mode != "exterior" else (0.76, 0.83, 0.91)
    return scene


def _pack_image(name, rgb_arr):
    if name in _IMG_CACHE:
        return _IMG_CACHE[name]
    h, w, _ = rgb_arr.shape
    a = np.ones((h, w, 1), dtype=np.float32)
    rgba = np.concatenate([np.clip(rgb_arr, 0.0, 1.0).astype(np.float32), a], axis=-1)
    img = bpy.data.images.new(name, width=w, height=h)
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    _IMG_CACHE[name] = img
    return img


def _make_pbr_mat(name, diffuse_rgba, img=None, roughness=0.65, metallic=0.0, alpha=1.0, emission=None):
    if name in _MAT_CACHE:
        return _MAT_CACHE[name]
    mat = bpy.data.materials.new(name=name)
    r, g, b = float(diffuse_rgba[0]), float(diffuse_rgba[1]), float(diffuse_rgba[2])
    a = float(alpha)
    mat.diffuse_color = (r, g, b, a)
    mat.roughness = float(roughness)
    mat.metallic = float(metallic)
    try:
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        if bsdf is not None:
            if img is not None:
                tex = nt.nodes.new("ShaderNodeTexImage")
                tex.image = img
                nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
            else:
                bsdf.inputs["Base Color"].default_value = (r, g, b, 1.0)
            bsdf.inputs["Roughness"].default_value = float(roughness)
            bsdf.inputs["Metallic"].default_value = float(metallic)
            if a < 0.99 and "Alpha" in bsdf.inputs:
                bsdf.inputs["Alpha"].default_value = a
            if emission is not None and "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (emission[0], emission[1], emission[2], 1.0)
                if "Emission Strength" in bsdf.inputs:
                    bsdf.inputs["Emission Strength"].default_value = float(emission[3])
    except Exception:
        pass
    _MAT_CACHE[name] = mat
    return mat


def mat_wood_oak(tint=(0.74, 0.58, 0.42), name="PBR_OakWood"):
    key = f"{name}_{tint[0]:.2f}_{tint[1]:.2f}_{tint[2]:.2f}"
    if key in _MAT_CACHE:
        return _MAT_CACHE[key]
    w, h = 256, 256
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    plank_id = np.floor(x / 64.0)
    rng = np.sin(plank_id * 12.9898) * 43758.5453
    plank_var = (rng - np.floor(rng)) * 0.10 - 0.05
    grain = (
        0.55 * np.sin(y * 0.24 + np.sin(x * 0.09 + plank_id) * 2.4)
        + 0.30 * np.sin(y * 0.72 + x * 0.04)
        + 0.15 * np.sin(x * 0.35 + y * 0.08)
    ) * 0.045
    seam_x = ((x % 64.0) < 2.0).astype(np.float32)
    stagger = ((y + (plank_id % 2) * 128.0) % 256.0 < 2.0).astype(np.float32)
    seam = np.maximum(seam_x, stagger) * 0.18
    rgb = np.zeros((h, w, 3), dtype=np.float32)
    for c in range(3):
        rgb[:, :, c] = np.clip(tint[c] + plank_var + grain - seam, 0.04, 0.92)
    img = _pack_image(f"Img_{key}", rgb)
    return _make_pbr_mat(key, (*tint, 1.0), img=img, roughness=0.52, metallic=0.0)


def mat_wood_walnut(tint=(0.36, 0.24, 0.16), name="PBR_Walnut"):
    return mat_wood_oak(tint=tint, name=name)


def mat_plaster(rgba=(0.86, 0.84, 0.80, 1.0), name="PBR_Plaster"):
    key = f"{name}_{rgba[0]:.2f}_{rgba[1]:.2f}_{rgba[2]:.2f}"
    if key in _MAT_CACHE:
        return _MAT_CACHE[key]
    w, h = 128, 128
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    noise = (
        np.sin(x * 0.37 + y * 0.21) * np.cos(x * 0.19 - y * 0.43) * 0.018
        + np.sin(x * 1.13 + y * 0.97) * 0.010
    )
    rgb = np.zeros((h, w, 3), dtype=np.float32)
    for c in range(3):
        rgb[:, :, c] = np.clip(rgba[c] + noise, 0.05, 0.89)
    img = _pack_image(f"Img_{key}", rgb)
    return _make_pbr_mat(key, rgba, img=img, roughness=0.86, metallic=0.0)


def mat_fabric(rgba=(0.46, 0.56, 0.64, 1.0), name="PBR_Fabric"):
    key = f"{name}_{rgba[0]:.2f}_{rgba[1]:.2f}_{rgba[2]:.2f}"
    if key in _MAT_CACHE:
        return _MAT_CACHE[key]
    w, h = 128, 128
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    weave = (np.sin(x * 1.57) * 0.5 + np.sin(y * 1.57) * 0.5) * 0.032
    mottle = np.sin(x * 0.12 + y * 0.17) * 0.018
    rgb = np.zeros((h, w, 3), dtype=np.float32)
    for c in range(3):
        rgb[:, :, c] = np.clip(rgba[c] + weave + mottle, 0.04, 0.88)
    img = _pack_image(f"Img_{key}", rgb)
    return _make_pbr_mat(key, rgba, img=img, roughness=0.90, metallic=0.0)


def mat_leather(rgba=(0.48, 0.31, 0.20, 1.0), name="PBR_Leather"):
    key = f"{name}_{rgba[0]:.2f}_{rgba[1]:.2f}_{rgba[2]:.2f}"
    if key in _MAT_CACHE:
        return _MAT_CACHE[key]
    w, h = 128, 128
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    pebble = np.sin(x * 0.9) * np.sin(y * 0.9) * 0.022 + np.sin(x * 0.15 + y * 0.2) * 0.018
    rgb = np.zeros((h, w, 3), dtype=np.float32)
    for c in range(3):
        rgb[:, :, c] = np.clip(rgba[c] + pebble, 0.04, 0.85)
    img = _pack_image(f"Img_{key}", rgb)
    return _make_pbr_mat(key, rgba, img=img, roughness=0.45, metallic=0.0)


def mat_marble(rgba=(0.86, 0.85, 0.82, 1.0), name="PBR_Marble"):
    key = f"{name}_{rgba[0]:.2f}_{rgba[1]:.2f}_{rgba[2]:.2f}"
    if key in _MAT_CACHE:
        return _MAT_CACHE[key]
    w, h = 256, 256
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    turb = np.sin(x * 0.05 + y * 0.03) * 1.8 + np.sin(x * 0.13 - y * 0.09) * 0.7
    vein = np.power(np.abs(np.sin((x * 0.035 + y * 0.025) + turb)), 0.22)
    vein_dark = (1.0 - vein) * 0.14
    rgb = np.zeros((h, w, 3), dtype=np.float32)
    for c in range(3):
        rgb[:, :, c] = np.clip(rgba[c] - vein_dark, 0.15, 0.90)
    img = _pack_image(f"Img_{key}", rgb)
    return _make_pbr_mat(key, rgba, img=img, roughness=0.22, metallic=0.02)


def mat_tile(rgba=(0.79, 0.78, 0.75, 1.0), grid=64, name="PBR_Tile"):
    key = f"{name}_{rgba[0]:.2f}_{rgba[1]:.2f}_{rgba[2]:.2f}_{grid}"
    if key in _MAT_CACHE:
        return _MAT_CACHE[key]
    w, h = 256, 256
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    grout = np.maximum(((x % grid) < 2.5).astype(np.float32), ((y % grid) < 2.5).astype(np.float32)) * 0.16
    var = np.sin(np.floor(x / grid) * 3.1 + np.floor(y / grid) * 5.7) * 0.015
    rgb = np.zeros((h, w, 3), dtype=np.float32)
    for c in range(3):
        rgb[:, :, c] = np.clip(rgba[c] + var - grout, 0.08, 0.88)
    img = _pack_image(f"Img_{key}", rgb)
    return _make_pbr_mat(key, rgba, img=img, roughness=0.40, metallic=0.02)


def mat_concrete(rgba=(0.56, 0.56, 0.55, 1.0), name="PBR_Concrete"):
    return mat_plaster(rgba=rgba, name=name)


def mat_brick(rgba=(0.58, 0.34, 0.25, 1.0), name="PBR_Brick"):
    key = f"{name}_{rgba[0]:.2f}_{rgba[1]:.2f}_{rgba[2]:.2f}"
    if key in _MAT_CACHE:
        return _MAT_CACHE[key]
    w, h = 256, 256
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    row = np.floor(y / 32.0)
    x_shift = (x + (row % 2) * 32.0) % 64.0
    mortar = np.maximum((x_shift < 3.0).astype(np.float32), ((y % 32.0) < 3.0).astype(np.float32))
    col = np.floor((x + (row % 2) * 32.0) / 64.0)
    bvar = np.sin(row * 7.3 + col * 11.1) * 0.055
    rgb = np.zeros((h, w, 3), dtype=np.float32)
    mortar_col = (0.72, 0.70, 0.67)
    for c in range(3):
        brick_c = np.clip(rgba[c] + bvar, 0.05, 0.85)
        rgb[:, :, c] = brick_c * (1.0 - mortar) + mortar_col[c] * mortar
    img = _pack_image(f"Img_{key}", rgb)
    return _make_pbr_mat(key, rgba, img=img, roughness=0.88, metallic=0.0)


def mat_metal(rgba=(0.18, 0.19, 0.21, 1.0), roughness=0.34, name="PBR_Metal"):
    return _make_pbr_mat(f"{name}_{rgba[0]:.2f}_{roughness:.2f}", rgba, roughness=roughness, metallic=0.82)


def mat_brass():
    return _make_pbr_mat("PBR_Brass", (0.74, 0.60, 0.34, 1.0), roughness=0.28, metallic=0.88)


def mat_chrome():
    return _make_pbr_mat("PBR_Chrome", (0.78, 0.80, 0.82, 1.0), roughness=0.18, metallic=0.92)


def mat_glass(rgba=(0.64, 0.76, 0.82, 0.28)):
    return _make_pbr_mat("PBR_Glass", rgba, roughness=0.06, metallic=0.05, alpha=rgba[3])


def mat_emissive(rgba=(1.0, 0.90, 0.72, 1.0), strength=1.4, name="PBR_Emissive"):
    return _make_pbr_mat(f"{name}_{strength:.1f}", rgba, roughness=0.4, emission=(rgba[0], rgba[1], rgba[2], strength))


def apply_box_uv(obj, tile_m=1.4):
    """Applies clean world-scale cubic UV projection so textures never stretch on scaled boxes."""
    mesh = obj.data
    if not isinstance(mesh, bpy.types.Mesh):
        return
    sx, sy, sz = abs(obj.scale.x), abs(obj.scale.y), abs(obj.scale.z)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    uv_layer = bm.loops.layers.uv.verify()
    inv = 1.0 / max(0.05, float(tile_m))
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            wx, wy, wz = co.x * sx, co.y * sy, co.z * sz
            if az >= ax and az >= ay:
                u, v = wx * inv, wy * inv
            elif ax >= ay:
                u, v = wy * inv, wz * inv
            else:
                u, v = wx * inv, wz * inv
            loop[uv_layer].uv = (u, v)
    bm.to_mesh(mesh)
    bm.free()


def add_slab(name, loc, size, mat, rot_z_deg=0.0, bevel=0.008, uv_tile=1.4):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (float(size[0]), float(size[1]), float(size[2]))
    if rot_z_deg:
        obj.rotation_euler = (0.0, 0.0, math.radians(rot_z_deg))
    apply_box_uv(obj, tile_m=uv_tile)
    if bevel and bevel > 0.0:
        min_dim = min(abs(size[0]), abs(size[1]), abs(size[2]))
        eff_bev = min(float(bevel), min_dim * 0.18)
        if eff_bev > 0.001:
            bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
            mod = obj.modifiers.new("Bevel", "BEVEL")
            mod.width = eff_bev
            mod.segments = 2
            mod.limit_method = "ANGLE"
    obj.data.materials.append(mat)
    return obj


def add_cyl(name, loc, radius, depth, mat, vertices=24, rot_euler=(0.0, 0.0, 0.0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=float(radius), depth=float(depth), location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.rotation_euler = rot_euler
    obj.data.materials.append(mat)
    return obj


def add_wall_with_baseboard(name, p1, p2, height=2.8, thickness=0.20, wall_mat=None, baseboard_mat=None):
    wm = wall_mat or mat_plaster()
    bm = baseboard_mat or mat_wood_oak()
    x1, y1 = float(p1[0]), float(p1[1])
    x2, y2 = float(p2[0]), float(p2[1])
    length = math.hypot(x2 - x1, y2 - y1)
    if length < 0.05:
        return None
    cx, cy = (x1 + x2) * 0.5, (y1 + y2) * 0.5
    angle_deg = math.degrees(math.atan2(y2 - y1, x2 - x1))
    wall = add_slab(name, (cx, cy, height * 0.5), (length, thickness, height), wm, rot_z_deg=angle_deg, bevel=0.006, uv_tile=2.2)
    add_slab(f"{name}_Baseboard", (cx, cy, 0.055), (length, thickness + 0.024, 0.11), bm, rot_z_deg=angle_deg, bevel=0.004, uv_tile=1.4)
    return wall


def add_window_frame(prefix, loc, size, frame_mat=None, glass_mat=None, curtain_mat=None):
    fm = frame_mat or mat_metal((0.15, 0.16, 0.18, 1.0))
    gm = glass_mat or mat_glass()
    w, d, h = float(size[0]), float(size[1]), float(size[2])
    t = 0.055
    if w >= d:
        add_slab(f"{prefix}_Top", (loc[0], loc[1], loc[2] + h * 0.5 - t * 0.5), (w, d, t), fm, bevel=0.004)
        add_slab(f"{prefix}_Bot", (loc[0], loc[1], loc[2] - h * 0.5 + t * 0.5), (w, d + 0.06, t), fm, bevel=0.004)
        add_slab(f"{prefix}_L", (loc[0] - w * 0.5 + t * 0.5, loc[1], loc[2]), (t, d, h), fm, bevel=0.004)
        add_slab(f"{prefix}_R", (loc[0] + w * 0.5 - t * 0.5, loc[1], loc[2]), (t, d, h), fm, bevel=0.004)
        add_slab(f"{prefix}_Mid", (loc[0], loc[1], loc[2]), (t * 0.75, d * 0.85, h), fm, bevel=0.003)
        add_slab(f"{prefix}_Glass", loc, (w - t * 2, max(0.02, d * 0.18), h - t * 2), gm, bevel=0.0)
        if curtain_mat is not None:
            for side, sx in (("L", -w * 0.42), ("R", w * 0.42)):
                add_slab(f"{prefix}_Curtain_{side}", (loc[0] + sx, loc[1] + 0.12, loc[2]), (w * 0.18, 0.07, h + 0.15), curtain_mat, bevel=0.015)
    else:
        add_slab(f"{prefix}_Top", (loc[0], loc[1], loc[2] + h * 0.5 - t * 0.5), (w, d, t), fm, bevel=0.004)
        add_slab(f"{prefix}_Bot", (loc[0], loc[1], loc[2] - h * 0.5 + t * 0.5), (w + 0.06, d, t), fm, bevel=0.004)
        add_slab(f"{prefix}_L", (loc[0], loc[1] - d * 0.5 + t * 0.5, loc[2]), (w, t, h), fm, bevel=0.004)
        add_slab(f"{prefix}_R", (loc[0], loc[1] + d * 0.5 - t * 0.5, loc[2]), (w, t, h), fm, bevel=0.004)
        add_slab(f"{prefix}_Mid", (loc[0], loc[1], loc[2]), (w * 0.85, t * 0.75, h), fm, bevel=0.003)
        add_slab(f"{prefix}_Glass", loc, (max(0.02, w * 0.18), d - t * 2, h - t * 2), gm, bevel=0.0)


def _rot_xy(dx, dy, yaw_deg):
    r = math.radians(yaw_deg)
    c, s = math.cos(r), math.sin(r)
    return dx * c - dy * s, dx * s + dy * c


def add_sofa(prefix, loc, length=2.4, depth=0.96, rot_z=0.0, fabric_mat=None, wood_mat=None, pillow_mats=None):
    fm = fabric_mat or mat_fabric((0.42, 0.53, 0.62, 1.0))
    wm = wood_mat or mat_wood_walnut()
    pms = pillow_mats or [mat_fabric((0.86, 0.82, 0.75, 1.0)), mat_fabric((0.76, 0.48, 0.40, 1.0))]
    x, y, z = float(loc[0]), float(loc[1]), float(loc[2])

    def place(sfx, lx, ly, lz, sz, mat, extra_yaw=0.0, bev=0.025):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return add_slab(f"{prefix}_{sfx}", (x + rx, y + ry, z + lz), sz, mat, rot_z_deg=rot_z + extra_yaw, bevel=bev, uv_tile=0.8)

    # Plinth & tapered legs
    place("Plinth", 0.0, 0.0, 0.15, (length - 0.06, depth - 0.06, 0.12), wm, bev=0.01)
    for i, (lx, ly) in enumerate(((-length * 0.44, -depth * 0.40), (length * 0.44, -depth * 0.40), (-length * 0.44, depth * 0.40), (length * 0.44, depth * 0.40))):
        rx, ry = _rot_xy(lx, ly, rot_z)
        add_cyl(f"{prefix}_Leg_{i}", (x + rx, y + ry, z + 0.06), 0.028, 0.12, wm, 12)
    # Arms & Backrest
    place("Back", 0.0, depth * 0.40, 0.54, (length, 0.18, 0.66), fm, bev=0.04)
    place("ArmL", -length * 0.45, -0.02, 0.44, (0.20, depth - 0.04, 0.46), fm, bev=0.035)
    place("ArmR", length * 0.45, -0.02, 0.44, (0.20, depth - 0.04, 0.46), fm, bev=0.035)
    # 3 plush seat cushions & back cushions
    n_cush = 3 if length >= 2.0 else 2
    inner_w = length - 0.44
    cw = inner_w / n_cush - 0.02
    for i in range(n_cush):
        cx = -inner_w * 0.5 + (i + 0.5) * (inner_w / n_cush)
        place(f"Seat_{i}", cx, -0.06, 0.30, (cw, depth - 0.24, 0.20), fm, bev=0.045)
        place(f"BackCush_{i}", cx, depth * 0.24, 0.60, (cw - 0.02, 0.18, 0.42), fm, bev=0.045)
    # Throw pillows
    place("PillowL", -inner_w * 0.38, depth * 0.08, 0.54, (0.38, 0.14, 0.36), pms[0], extra_yaw=14.0, bev=0.045)
    place("PillowR", inner_w * 0.38, depth * 0.08, 0.54, (0.38, 0.14, 0.36), pms[-1], extra_yaw=-16.0, bev=0.045)


def add_coffee_table(prefix, loc, width=1.35, depth=0.75, height=0.42, rot_z=0.0, top_mat=None, leg_mat=None):
    tm = top_mat or mat_wood_oak()
    lm = leg_mat or mat_metal((0.16, 0.17, 0.19, 1.0))
    x, y, z = float(loc[0]), float(loc[1]), float(loc[2])
    add_slab(f"{prefix}_Top", (x, y, z + height - 0.025), (width, depth, 0.05), tm, rot_z_deg=rot_z, bevel=0.012, uv_tile=1.0)
    add_slab(f"{prefix}_Shelf", (x, y, z + 0.14), (width * 0.84, depth * 0.80, 0.025), tm, rot_z_deg=rot_z, bevel=0.006, uv_tile=1.0)
    for i, (lx, ly) in enumerate(((-width * 0.42, -depth * 0.38), (width * 0.42, -depth * 0.38), (-width * 0.42, depth * 0.38), (width * 0.42, depth * 0.38))):
        rx, ry = _rot_xy(lx, ly, rot_z)
        add_cyl(f"{prefix}_Leg_{i}", (x + rx, y + ry, z + (height - 0.05) * 0.5), 0.022, height - 0.05, lm, 12)
    # Decorative art book & ceramic tray
    rx, ry = _rot_xy(-width * 0.20, 0.04, rot_z)
    add_slab(f"{prefix}_Book", (x + rx, y + ry, z + height + 0.018), (0.30, 0.22, 0.032), mat_fabric((0.85, 0.80, 0.72, 1.0)), rot_z_deg=rot_z + 10.0, bevel=0.004)
    rx2, ry2 = _rot_xy(width * 0.22, -0.05, rot_z)
    add_cyl(f"{prefix}_Vase", (x + rx2, y + ry2, z + height + 0.09), 0.065, 0.18, mat_plaster((0.76, 0.72, 0.66, 1.0)), 18)


def add_rug(name, loc, w, d, fabric_mat=None, rot_z=0.0):
    fm = fabric_mat or mat_fabric((0.82, 0.78, 0.72, 1.0))
    return add_slab(name, (loc[0], loc[1], loc[2] + 0.012), (w, d, 0.022), fm, rot_z_deg=rot_z, bevel=0.008, uv_tile=1.6)


def add_plant(prefix, loc, height=1.55):
    x, y, z = float(loc[0]), float(loc[1]), float(loc[2])
    pot_mat = mat_plaster((0.74, 0.70, 0.64, 1.0), "PBR_CeramicPot")
    soil_mat = mat_concrete((0.24, 0.19, 0.15, 1.0), "PBR_Soil")
    stem_mat = mat_wood_walnut((0.32, 0.24, 0.16), "PBR_Stem")
    leaf_dark = mat_fabric((0.22, 0.38, 0.22, 1.0), "PBR_LeafDark")
    leaf_light = mat_fabric((0.30, 0.48, 0.28, 1.0), "PBR_LeafLight")
    add_cyl(f"{prefix}_Pot", (x, y, z + 0.22), 0.21, 0.44, pot_mat, 22)
    add_cyl(f"{prefix}_Soil", (x, y, z + 0.43), 0.185, 0.04, soil_mat, 18)
    for i, (ox, oy, oz, rad, mat_l) in enumerate((
        (0.0, 0.0, height * 0.84, 0.28, leaf_dark),
        (0.18, 0.14, height * 0.72, 0.24, leaf_light),
        (-0.18, 0.15, height * 0.70, 0.23, leaf_dark),
        (0.15, -0.17, height * 0.66, 0.22, leaf_light),
        (-0.16, -0.14, height * 0.75, 0.24, leaf_dark),
        (0.02, 0.22, height * 0.58, 0.19, leaf_light),
    )):
        add_cyl(f"{prefix}_Stem_{i}", (x + ox * 0.4, y + oy * 0.4, z + oz * 0.55), 0.016, oz * 0.75, stem_mat, 10)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=rad, location=(x + ox, y + oy, z + oz))
        leaf = bpy.context.active_object
        leaf.name = f"{prefix}_Leaf_{i}"
        leaf.scale = (1.22, 0.95, 0.55)
        leaf.data.materials.append(mat_l)


def add_floor_lamp(prefix, loc, height=1.72):
    x, y, z = float(loc[0]), float(loc[1]), float(loc[2])
    bm = mat_brass()
    sm = mat_emissive((0.96, 0.89, 0.76, 1.0), strength=0.65, name="PBR_LampShade")
    add_cyl(f"{prefix}_Base", (x, y, z + 0.02), 0.19, 0.04, bm, 22)
    add_cyl(f"{prefix}_Pole", (x, y, z + height * 0.48), 0.018, height * 0.92, bm, 14)
    add_cyl(f"{prefix}_Shade", (x, y, z + height - 0.16), 0.22, 0.34, sm, 24)


def add_bookshelf(prefix, loc, w=1.8, h=2.1, d=0.38, rot_z=0.0, wood_mat=None):
    wm = wood_mat or mat_wood_walnut()
    x, y, z = float(loc[0]), float(loc[1]), float(loc[2])
    add_slab(f"{prefix}_Back", (x, y, z + h * 0.5), (w, 0.03, h), wm, rot_z_deg=rot_z, bevel=0.004)
    for side, lx in (("L", -w * 0.5 + 0.02), ("R", w * 0.5 - 0.02)):
        rx, ry = _rot_xy(lx, 0.0, rot_z)
        add_slab(f"{prefix}_Side_{side}", (x + rx, y + ry, z + h * 0.5), (0.04, d, h), wm, rot_z_deg=rot_z, bevel=0.004)
    book_mats = [
        mat_fabric((0.68, 0.34, 0.28, 1.0), "BookRed"),
        mat_fabric((0.30, 0.45, 0.56, 1.0), "BookBlue"),
        mat_fabric((0.40, 0.52, 0.40, 1.0), "BookGreen"),
        mat_fabric((0.82, 0.76, 0.66, 1.0), "BookCream"),
    ]
    n_shelves = max(3, int(h // 0.38))
    for s in range(n_shelves + 1):
        sz = 0.04 + s * ((h - 0.08) / n_shelves)
        add_slab(f"{prefix}_Shelf_{s}", (x, y, z + sz), (w - 0.06, d, 0.03), wm, rot_z_deg=rot_z, bevel=0.003)
        if s < n_shelves:
            for b in range(4):
                bx = -w * 0.35 + b * (w * 0.22)
                rx, ry = _rot_xy(bx, 0.02, rot_z)
                add_slab(f"{prefix}_Books_{s}_{b}", (x + rx, y + ry, z + sz + 0.14), (w * 0.15, d * 0.62, 0.24), book_mats[(s + b) % len(book_mats)], rot_z_deg=rot_z, bevel=0.005)


def add_wall_art(prefix, loc, w=1.1, h=0.8, rot_z=0.0, canvas_rgba=(0.56, 0.64, 0.68, 1.0)):
    fm = mat_wood_walnut()
    cm = mat_fabric(canvas_rgba, f"Art_{prefix}")
    add_slab(f"{prefix}_Frame", loc, (w + 0.08, 0.04, h + 0.08), fm, rot_z_deg=rot_z, bevel=0.006)
    rx, ry = _rot_xy(0.0, -0.015, rot_z)
    add_slab(f"{prefix}_Canvas", (loc[0] + rx, loc[1] + ry, loc[2]), (w, 0.02, h), cm, rot_z_deg=rot_z, bevel=0.002)


def add_cinema_camera(cam_id, name, role, loc, target, lens_mm=35.0, note=""):
    scene = bpy.context.scene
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


def finalize_venue(dimensions_meters=(16.0, 12.0, 3.0)):
    scene = bpy.context.scene
    # Save .blend with studio lights for Blender users
    blend_path = os.path.join(OUT_DIR, "venue.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    # Export self-contained .glb WITHOUT Blender raw-Watt lights (Three.js RoomEnvironment IBL handles calibrated lighting!)
    glb_path = os.path.join(OUT_DIR, "venue.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        export_cameras=True,
        export_lights=False,
        export_apply=True,
        export_yup=True,
    )

    preview_cam = CAMERA_OBJECTS.get("CAM_01_OVERVIEW") or (next(iter(CAMERA_OBJECTS.values())) if CAMERA_OBJECTS else None)
    if preview_cam is not None:
        scene.camera = preview_cam
        scene.render.filepath = os.path.join(OUT_DIR, "preview.png")
        bpy.ops.render.render(write_still=True)

    meta_path = os.path.join(OUT_DIR, "venue_meta.json")
    with open(meta_path, "w", encoding="utf-8") as fp:
        json.dump({
            "blenderVersion": bpy.app.version_string,
            "dimensionsMeters": [float(dimensions_meters[0]), float(dimensions_meters[1]), float(dimensions_meters[2])],
            "cameras": CAMERAS_MANIFEST,
        }, fp, ensure_ascii=False, indent=2)

    print("AIRDIRECTOR_VENUE_3D_DONE", len(CAMERAS_MANIFEST))
`;
