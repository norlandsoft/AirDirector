/**
 * AirDirector Lifelike Solid-Color Architectural Modeling Kit (`ad_arch_kit.py`).
 * Pure solid-color matte/satin PBR materials (zero procedural/bitmap grain textures)
 * paired with smoothly sculpted, beveled & subdivided architectural furniture and fixtures
 * for photorealistic architectural maquette & film-set modeling in Blender 4.x / 5.x.
 */
export const AD_ARCH_KIT_PY = `# AirDirector Lifelike Solid-Color Architectural Modeling Kit
import bpy
import bmesh
import json
import math
import os
from mathutils import Vector, Matrix

OUT_DIR = os.environ.get("AIRDIRECTOR_OUT_DIR", os.getcwd())
os.makedirs(OUT_DIR, exist_ok=True)

_MAT_CACHE = {}
CAMERAS_MANIFEST = []
CAMERA_OBJECTS = {}


def reset_scene(style_mode="cutaway"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _MAT_CACHE.clear()
    CAMERAS_MANIFEST.clear()
    CAMERA_OBJECTS.clear()
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "MATERIAL"
    scene.display.shading.show_shadows = True
    try:
        scene.display.shading.shadow_intensity = 0.42
        scene.display.shading.show_cavity = True
        scene.display.shading.cavity_type = "BOTH"
        scene.display.shading.cavity_valley_factor = 1.25
        scene.display.shading.cavity_ridge_factor = 0.35
    except Exception:
        pass
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.color = (0.91, 0.90, 0.88) if style_mode != "exterior" else (0.80, 0.86, 0.93)
    return scene


# =============================================================================
# Pure Solid-Color PBR Materials (Zero Textures — Realism via Roughness/Metallic & Sculpted Form)
# =============================================================================

def mat_solid(rgba, roughness=0.72, metallic=0.0, alpha=None, emission=None, name=None):
    r = min(0.89, max(0.02, float(rgba[0])))
    g = min(0.89, max(0.02, float(rgba[1])))
    b = min(0.89, max(0.02, float(rgba[2])))
    a = float(alpha) if alpha is not None else (float(rgba[3]) if len(rgba) > 3 else 1.0)
    key = name or f"Solid_{r:.3f}_{g:.3f}_{b:.3f}_{roughness:.2f}_{metallic:.2f}_{a:.2f}"
    if key in _MAT_CACHE:
        return _MAT_CACHE[key]
    mat = bpy.data.materials.new(name=key)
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
            if emission is not None and "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (emission[0], emission[1], emission[2], 1.0)
                if "Emission Strength" in bsdf.inputs:
                    bsdf.inputs["Emission Strength"].default_value = float(emission[3])
    except Exception:
        pass
    _MAT_CACHE[key] = mat
    return mat


def mat_plaster(rgba=(0.86, 0.85, 0.83, 1.0), name=None):
    return mat_solid(rgba, roughness=0.86, metallic=0.0, name=name)


def mat_wood_oak(tint=(0.82, 0.71, 0.57), name=None):
    return mat_solid((tint[0], tint[1], tint[2], 1.0), roughness=0.58, metallic=0.0, name=name)


def mat_wood_walnut(tint=(0.46, 0.34, 0.24), name=None):
    return mat_solid((tint[0], tint[1], tint[2], 1.0), roughness=0.52, metallic=0.0, name=name)


def mat_fabric(rgba=(0.54, 0.65, 0.74, 1.0), name=None):
    return mat_solid(rgba, roughness=0.92, metallic=0.0, name=name)


def mat_leather(rgba=(0.52, 0.35, 0.24, 1.0), name=None):
    return mat_solid(rgba, roughness=0.46, metallic=0.0, name=name)


def mat_marble(rgba=(0.87, 0.86, 0.84, 1.0), name=None):
    return mat_solid(rgba, roughness=0.22, metallic=0.02, name=name)


def mat_tile(rgba=(0.84, 0.83, 0.81, 1.0), grid=64, name=None):
    return mat_solid(rgba, roughness=0.38, metallic=0.02, name=name)


def mat_concrete(rgba=(0.64, 0.65, 0.66, 1.0), name=None):
    return mat_solid(rgba, roughness=0.86, metallic=0.0, name=name)


def mat_brick(rgba=(0.64, 0.41, 0.33, 1.0), name=None):
    return mat_solid(rgba, roughness=0.88, metallic=0.0, name=name)


def mat_ceramic(rgba=(0.88, 0.87, 0.85, 1.0), name=None):
    return mat_solid(rgba, roughness=0.16, metallic=0.02, name=name)


def mat_metal(rgba=(0.18, 0.19, 0.21, 1.0), roughness=0.32, name=None):
    return mat_solid(rgba, roughness=roughness, metallic=0.82, name=name)


def mat_brass():
    return mat_solid((0.76, 0.63, 0.38, 1.0), roughness=0.26, metallic=0.88, name="Solid_Brass")


def mat_chrome():
    return mat_solid((0.80, 0.82, 0.84, 1.0), roughness=0.18, metallic=0.92, name="Solid_Chrome")


def mat_glass(rgba=(0.64, 0.74, 0.80, 0.26)):
    return mat_solid(rgba, roughness=0.06, metallic=0.05, alpha=rgba[3], name="Solid_Glass")


def mat_emissive(rgba=(1.0, 0.92, 0.78, 1.0), strength=0.75, name=None):
    return mat_solid(rgba, roughness=0.45, metallic=0.0, emission=(rgba[0], rgba[1], rgba[2], strength), name=name)


# =============================================================================
# Core Sculpted Geometry Primitives
# =============================================================================

def _v3(v, default_z=0.0):
    """Normalizes a 2-tuple, 3-tuple, Vector, or scalar into a 3-float tuple (x, y, z)."""
    if isinstance(v, (int, float)):
        return (float(v), float(v), float(v))
    seq = list(v)
    if len(seq) == 2:
        return (float(seq[0]), float(seq[1]), float(default_z))
    if len(seq) >= 3:
        return (float(seq[0]), float(seq[1]), float(seq[2]))
    if len(seq) == 1:
        return (float(seq[0]), float(seq[0]), float(default_z))
    return (0.0, 0.0, float(default_z))


def _size3(s, default_h=0.10):
    """Normalizes a 2-tuple (w, d), 3-tuple (w, d, h), or scalar into positive 3D dimensions."""
    x, y, z = _v3(s, default_z=default_h)
    return (max(0.002, abs(x)), max(0.002, abs(y)), max(0.002, abs(z)))


def _as_mat(m, fallback_fn, roughness=0.72):
    if m is None:
        return fallback_fn()
    if isinstance(m, bpy.types.Material):
        return m
    if isinstance(m, (tuple, list)) and len(m) >= 3:
        return mat_solid(m, roughness=roughness)
    return fallback_fn()


def _yaw(rot_z=None, rot_z_deg=None, kwargs=None):
    if rot_z_deg is not None:
        return float(rot_z_deg)
    if rot_z is not None:
        return float(rot_z)
    if kwargs:
        for k in ("rot_z_deg", "rot_z", "yaw_deg", "yaw", "rotation_z", "angle"):
            if k in kwargs and kwargs[k] is not None:
                return float(kwargs[k])
    return 0.0


def _set_smooth(obj, smooth=True):
    mesh = obj.data
    if isinstance(mesh, bpy.types.Mesh) and len(mesh.polygons) > 0:
        mesh.polygons.foreach_set("use_smooth", [smooth] * len(mesh.polygons))


def _rot_xy(dx, dy, yaw_deg):
    r = math.radians(yaw_deg)
    c, s = math.cos(r), math.sin(r)
    return dx * c - dy * s, dx * s + dy * c


def add_slab(name, loc, size, mat=None, rot_z_deg=None, bevel=0.008, uv_tile=1.4, smooth=False, **kwargs):
    loc3 = _v3(loc, 0.0)
    size3 = _size3(size, default_h=float(kwargs.get("thickness", kwargs.get("height", 0.10))))
    yaw = _yaw(kwargs.get("rot_z"), rot_z_deg, kwargs)
    m = _as_mat(mat, mat_plaster)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc3)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size3
    if yaw:
        obj.rotation_euler = (0.0, 0.0, math.radians(yaw))
    if bevel and bevel > 0.0:
        min_dim = min(size3[0], size3[1], size3[2])
        eff_bev = min(float(bevel), min_dim * 0.22)
        if eff_bev > 0.001:
            bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
            mod = obj.modifiers.new("Bevel", "BEVEL")
            mod.width = eff_bev
            mod.segments = 2
            mod.limit_method = "ANGLE"
    if smooth:
        _set_smooth(obj, True)
    obj.data.materials.append(m)
    return obj


def add_cushion(name, loc, size, mat=None, rot_z_deg=None, rot_x_deg=0.0, rot_y_deg=0.0, subsurf=2, bevel_ratio=0.16, **kwargs):
    """Creates an organically plump, pillowy, smooth-shaded cushion or upholstery volume."""
    loc3 = _v3(loc, 0.0)
    size3 = _size3(size, 0.18)
    yaw = _yaw(kwargs.get("rot_z"), rot_z_deg, kwargs)
    m = _as_mat(mat, mat_fabric, roughness=0.92)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc3)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size3
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.rotation_euler = (math.radians(rot_x_deg), math.radians(rot_y_deg), math.radians(yaw))
    min_dim = min(size3[0], size3[1], size3[2])
    bev = obj.modifiers.new("Bevel", "BEVEL")
    bev.width = max(0.006, min_dim * bevel_ratio)
    bev.segments = 2
    if subsurf > 0:
        sub = obj.modifiers.new("Subsurf", "SUBSURF")
        sub.levels = int(subsurf)
        sub.render_levels = int(subsurf)
    _set_smooth(obj, True)
    obj.data.materials.append(m)
    return obj


def add_cyl(name, loc, radius, depth, mat=None, vertices=28, rot_euler=(0.0, 0.0, 0.0), smooth=True, **kwargs):
    loc3 = _v3(loc, 0.0)
    m = _as_mat(mat, mat_metal)
    bpy.ops.mesh.primitive_cylinder_add(vertices=int(vertices), radius=float(radius), depth=float(depth), location=loc3)
    obj = bpy.context.active_object
    obj.name = name
    obj.rotation_euler = rot_euler
    if smooth:
        _set_smooth(obj, True)
    obj.data.materials.append(m)
    return obj


def add_cone(name, loc, r1, r2, depth, mat=None, vertices=28, rot_euler=(0.0, 0.0, 0.0), smooth=True, **kwargs):
    loc3 = _v3(loc, 0.0)
    m = _as_mat(mat, mat_plaster)
    bpy.ops.mesh.primitive_cone_add(vertices=int(vertices), radius1=float(r1), radius2=float(r2), depth=float(depth), location=loc3)
    obj = bpy.context.active_object
    obj.name = name
    obj.rotation_euler = rot_euler
    if smooth:
        _set_smooth(obj, True)
    obj.data.materials.append(m)
    return obj


def add_tapered_leg(name, top_loc, bottom_loc, r_top=0.024, r_bot=0.015, mat=None):
    """Creates a realistic angled/splayed tapered furniture leg between two 3D points."""
    p1 = Vector(_v3(top_loc, 0.4))
    p2 = Vector(_v3(bottom_loc, 0.0))
    vec = p1 - p2
    length = vec.length
    if length < 0.01:
        return None
    mid = (p1 + p2) * 0.5
    quat = vec.normalized().to_track_quat("Z", "Y")
    return add_cone(name, mid, r_bot, r_top, length, _as_mat(mat, mat_wood_oak), vertices=14, rot_euler=quat.to_euler(), smooth=True)


def add_tube_path(name, points, radius, mat=None, segments=12):
    """Creates a smooth curved cylindrical pipe along a list of 3D points (faucets, lamp necks, shower pipes)."""
    curve_data = bpy.data.curves.new(name=f"{name}_Curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = float(radius)
    curve_data.bevel_resolution = max(3, int(segments) // 3)
    curve_data.use_fill_caps = True
    spline = curve_data.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for i, pt in enumerate(points):
        p3 = _v3(pt, 0.0)
        spline.points[i].co = (p3[0], p3[1], p3[2], 1.0)
    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(_as_mat(mat, mat_chrome))
    return obj


# =============================================================================
# Architectural Elements (Walls, Floors, Recessed Windows, Curtains, Doors)
# =============================================================================

def add_plank_floor(name, loc, size, base_mat=None, accent_mat=None, accent_count=10, **kwargs):
    """Clean solid-color oak floor with flush-inlaid subtle tonal accent planks (accepts 2D or 3D loc/size)."""
    bm = _as_mat(base_mat, lambda: mat_wood_oak((0.83, 0.73, 0.60)), roughness=0.58)
    am = _as_mat(accent_mat, lambda: mat_wood_oak((0.76, 0.64, 0.50)), roughness=0.58)
    default_h = float(kwargs.get("thickness", kwargs.get("height", 0.10)))
    size3 = _size3(size, default_h=default_h)
    loc3 = _v3(loc, default_z=-size3[2] * 0.5)
    slab = add_slab(name, loc3, size3, bm, bevel=0.006)
    w, d, h = size3
    top_z = loc3[2] + h * 0.5 + 0.0015
    for i in range(int(accent_count)):
        fx = (((i * 37 + 13) % 88) / 100.0 - 0.44) * w
        fy = (((i * 53 + 7) % 82) / 100.0 - 0.41) * d
        pw = 0.24
        pd = min(d * 0.22, 1.3 + (i % 3) * 0.45)
        add_slab(f"{name}_Plank_{i}", (loc3[0] + fx, loc3[1] + fy, top_z), (pw, pd, 0.003), am, bevel=0.0)
    return slab


def add_wall_with_baseboard(name, p1, p2, height=2.85, thickness=0.22, wall_mat=None, baseboard_mat=None, **kwargs):
    wm = _as_mat(wall_mat, lambda: mat_plaster((0.86, 0.85, 0.84, 1.0)), roughness=0.86)
    bm = _as_mat(baseboard_mat, lambda: mat_wood_oak((0.79, 0.68, 0.55)), roughness=0.58)
    x1, y1 = float(p1[0]), float(p1[1])
    x2, y2 = float(p2[0]), float(p2[1])
    z_base = float(p1[2]) if len(p1) >= 3 else 0.0
    length = math.hypot(x2 - x1, y2 - y1)
    if length < 0.05:
        return None
    cx, cy = (x1 + x2) * 0.5, (y1 + y2) * 0.5
    angle_deg = math.degrees(math.atan2(y2 - y1, x2 - x1))
    wall = add_slab(name, (cx, cy, z_base + height * 0.5), (length, thickness, height), wm, rot_z_deg=angle_deg, bevel=0.006)
    add_slab(f"{name}_Baseboard", (cx, cy, z_base + 0.055), (length, thickness + 0.022, 0.11), bm, rot_z_deg=angle_deg, bevel=0.004)
    return wall


def add_pleated_curtain(name, loc, width, height, depth=0.10, rot_z_deg=0.0, mat=None):
    """Creates realistic sinusoidal wavy draped curtain folds."""
    cm = mat or mat_fabric((0.86, 0.85, 0.82, 1.0))
    bm = bmesh.new()
    cols = max(14, int(width * 24))
    rows = 10
    verts_grid = []
    for r in range(rows + 1):
        v_t = r / rows
        z = (v_t - 0.5) * height
        row_verts = []
        for c in range(cols + 1):
            u_t = c / cols
            x = (u_t - 0.5) * width
            # Gentle drapery widening slightly toward bottom
            wave = math.sin(u_t * math.pi * max(4.0, width * 8.0)) * (depth * 0.5) * (0.75 + 0.25 * (1.0 - v_t))
            row_verts.append(bm.verts.new((x, wave, z)))
        verts_grid.append(row_verts)
    for r in range(rows):
        for c in range(cols):
            bm.faces.new((
                verts_grid[r][c],
                verts_grid[r][c + 1],
                verts_grid[r + 1][c + 1],
                verts_grid[r + 1][c],
            ))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = Vector(loc)
    obj.rotation_euler = (0.0, 0.0, math.radians(rot_z_deg))
    solid = obj.modifiers.new("Solidify", "SOLIDIFY")
    solid.thickness = 0.012
    _set_smooth(obj, True)
    obj.data.materials.append(cm)
    return obj


def add_window_frame(prefix, loc, size, frame_mat=None, glass_mat=None, curtain_mat=None, **kwargs):
    fm = _as_mat(frame_mat, lambda: mat_metal((0.18, 0.19, 0.21, 1.0), roughness=0.35), roughness=0.35)
    gm = _as_mat(glass_mat, mat_glass, roughness=0.06)
    cm_mat = _as_mat(curtain_mat, mat_fabric, roughness=0.92) if curtain_mat is not None else None
    loc = _v3(loc, 1.5)
    w, d, h = _size3(size, 1.5)
    t = 0.055
    if w >= d:
        add_slab(f"{prefix}_Top", (loc[0], loc[1], loc[2] + h * 0.5 - t * 0.5), (w, d, t), fm, bevel=0.004)
        add_slab(f"{prefix}_Sill", (loc[0], loc[1], loc[2] - h * 0.5 + t * 0.5), (w + 0.08, d + 0.08, t), mat_plaster((0.84, 0.83, 0.81, 1.0)), bevel=0.005)
        add_slab(f"{prefix}_L", (loc[0] - w * 0.5 + t * 0.5, loc[1], loc[2]), (t, d, h), fm, bevel=0.004)
        add_slab(f"{prefix}_R", (loc[0] + w * 0.5 - t * 0.5, loc[1], loc[2]), (t, d, h), fm, bevel=0.004)
        # Double sliding sash mullions
        add_slab(f"{prefix}_Mid", (loc[0], loc[1], loc[2]), (t * 0.75, d * 0.85, h - t), fm, bevel=0.003)
        add_slab(f"{prefix}_Transom", (loc[0], loc[1], loc[2] + h * 0.22), (w - t * 2, d * 0.55, t * 0.65), fm, bevel=0.002)
        add_slab(f"{prefix}_Glass", loc, (w - t * 2, max(0.02, d * 0.16), h - t * 2), gm, bevel=0.0)
        if cm_mat is not None:
            add_cyl(f"{prefix}_CurtainRod", (loc[0], loc[1] + d * 0.5 + 0.10, loc[2] + h * 0.5 + 0.06), 0.014, w + 0.40, mat_metal((0.20, 0.20, 0.22, 1.0)), 14, (0.0, math.radians(90), 0.0))
            cw = max(0.32, w * 0.22)
            add_pleated_curtain(f"{prefix}_Curtain_L", (loc[0] - w * 0.5 + cw * 0.35, loc[1] + d * 0.5 + 0.10, loc[2] - 0.10), cw, h + 0.30, 0.11, 0.0, cm_mat)
            add_pleated_curtain(f"{prefix}_Curtain_R", (loc[0] + w * 0.5 - cw * 0.35, loc[1] + d * 0.5 + 0.10, loc[2] - 0.10), cw, h + 0.30, 0.11, 0.0, cm_mat)
    else:
        add_slab(f"{prefix}_Top", (loc[0], loc[1], loc[2] + h * 0.5 - t * 0.5), (w, d, t), fm, bevel=0.004)
        add_slab(f"{prefix}_Sill", (loc[0], loc[1], loc[2] - h * 0.5 + t * 0.5), (w + 0.08, d + 0.08, t), mat_plaster((0.84, 0.83, 0.81, 1.0)), bevel=0.005)
        add_slab(f"{prefix}_L", (loc[0], loc[1] - d * 0.5 + t * 0.5, loc[2]), (w, t, h), fm, bevel=0.004)
        add_slab(f"{prefix}_R", (loc[0], loc[1] + d * 0.5 - t * 0.5, loc[2]), (w, t, h), fm, bevel=0.004)
        add_slab(f"{prefix}_Mid", (loc[0], loc[1], loc[2]), (w * 0.85, t * 0.75, h - t), fm, bevel=0.003)
        add_slab(f"{prefix}_Glass", loc, (max(0.02, w * 0.16), d - t * 2, h - t * 2), gm, bevel=0.0)
        if cm_mat is not None:
            cw = max(0.32, d * 0.22)
            add_pleated_curtain(f"{prefix}_Curtain_L", (loc[0] + w * 0.5 + 0.10, loc[1] - d * 0.5 + cw * 0.35, loc[2] - 0.10), cw, h + 0.30, 0.11, 90.0, cm_mat)
            add_pleated_curtain(f"{prefix}_Curtain_R", (loc[0] + w * 0.5 + 0.10, loc[1] + d * 0.5 - cw * 0.35, loc[2] - 0.10), cw, h + 0.30, 0.11, 90.0, cm_mat)


def add_door_frame(prefix, loc, width=0.92, height=2.15, depth=0.22, rot_z_deg=None, open_angle_deg=32.0, wood_mat=None, **kwargs):
    """Architectural framed wooden interior door ajar with metallic lever handle."""
    wm = _as_mat(wood_mat, lambda: mat_wood_oak((0.79, 0.67, 0.53)), roughness=0.58)
    hm = mat_brass()
    x, y, z = _v3(loc, 0.0)
    rot_z_deg = _yaw(kwargs.get("rot_z"), rot_z_deg, kwargs)
    jamb_t = 0.055
    for side, lx in (("L", -width * 0.5), ("R", width * 0.5)):
        rx, ry = _rot_xy(lx, 0.0, rot_z_deg)
        add_slab(f"{prefix}_Jamb_{side}", (x + rx, y + ry, z + height * 0.5), (jamb_t, depth + 0.04, height), wm, rot_z_deg=rot_z_deg, bevel=0.004)
    add_slab(f"{prefix}_Header", (x, y, z + height + jamb_t * 0.5), (width + jamb_t * 2, depth + 0.04, jamb_t), wm, rot_z_deg=rot_z_deg, bevel=0.004)
    # Hinged door leaf
    leaf_w = width - jamb_t
    hinge_rx, hinge_ry = _rot_xy(-leaf_w * 0.5, 0.0, rot_z_deg)
    hx, hy = x + hinge_rx, y + hinge_ry
    leaf_yaw = rot_z_deg + open_angle_deg
    cx_off, cy_off = _rot_xy(leaf_w * 0.5, 0.0, leaf_yaw)
    add_slab(f"{prefix}_Leaf", (hx + cx_off, hy + cy_off, z + height * 0.5), (leaf_w, 0.045, height - 0.02), wm, rot_z_deg=leaf_yaw, bevel=0.005)
    # Lever handle
    hdl_x, hdl_y = _rot_xy(leaf_w - 0.11, 0.055, leaf_yaw)
    add_slab(f"{prefix}_Handle", (hx + hdl_x, hy + hdl_y, z + 1.02), (0.12, 0.022, 0.022), hm, rot_z_deg=leaf_yaw, bevel=0.004)


# =============================================================================
# Lifelike Sculpted Furniture & Fixtures
# =============================================================================

def add_sofa(prefix, loc, length=2.55, depth=0.98, rot_z=None, fabric_mat=None, wood_mat=None, pillow_mats=None, **kwargs):
    """Plush sculpted multi-cushion sofa with rounded Subsurf pillows, bolster arms, and splayed legs."""
    length = float(kwargs.get("width", length))
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    fm = _as_mat(fabric_mat, lambda: mat_fabric((0.53, 0.65, 0.74, 1.0)), roughness=0.92)
    wm = _as_mat(wood_mat, mat_wood_walnut, roughness=0.52)
    pms = [_as_mat(pm, mat_fabric, roughness=0.92) for pm in pillow_mats] if pillow_mats else [mat_fabric((0.88, 0.85, 0.80, 1.0)), mat_fabric((0.84, 0.56, 0.47, 1.0))]
    x, y, z = _v3(loc, 0.0)

    def _p(lx, ly, lz):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return (x + rx, y + ry, z + lz)

    # Recessed plinth frame & 4 splayed tapered legs
    add_slab(f"{prefix}_Frame", _p(0.0, 0.0, 0.19), (length - 0.08, depth - 0.08, 0.12), fm, rot_z_deg=rot_z, bevel=0.018, smooth=True)
    for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        lx, ly = sx * (length * 0.44), sy * (depth * 0.38)
        add_tapered_leg(f"{prefix}_Leg_{i}", _p(lx, ly, 0.15), _p(lx + sx * 0.03, ly + sy * 0.03, 0.0), 0.026, 0.015, wm)

    # Rounded upholstered backrest & sculpted armrests
    add_cushion(f"{prefix}_BackShell", _p(0.0, depth * 0.39, 0.52), (length - 0.06, 0.20, 0.62), fm, rot_z_deg=rot_z, subsurf=2, bevel_ratio=0.20)
    add_cushion(f"{prefix}_ArmL", _p(-length * 0.45, -0.02, 0.44), (0.21, depth - 0.06, 0.46), fm, rot_z_deg=rot_z, subsurf=2, bevel_ratio=0.22)
    add_cushion(f"{prefix}_ArmR", _p(length * 0.45, -0.02, 0.44), (0.21, depth - 0.06, 0.46), fm, rot_z_deg=rot_z, subsurf=2, bevel_ratio=0.22)

    # Plump Subsurf seat & backrest cushions
    n_cush = 3 if length >= 2.1 else 2
    inner_w = length - 0.46
    cw = inner_w / n_cush - 0.015
    for i in range(n_cush):
        cx = -inner_w * 0.5 + (i + 0.5) * (inner_w / n_cush)
        add_cushion(f"{prefix}_Seat_{i}", _p(cx, -0.06, 0.33), (cw, depth - 0.22, 0.19), fm, rot_z_deg=rot_z, subsurf=2, bevel_ratio=0.22)
        add_cushion(f"{prefix}_BackCush_{i}", _p(cx, depth * 0.23, 0.61), (cw - 0.02, 0.20, 0.43), fm, rot_z_deg=rot_z, rot_x_deg=-10.0, subsurf=2, bevel_ratio=0.24)

    # Plump angled throw pillows
    add_cushion(f"{prefix}_PillowL", _p(-inner_w * 0.39, depth * 0.08, 0.56), (0.40, 0.16, 0.38), pms[0], rot_z_deg=rot_z + 18.0, rot_x_deg=-14.0, subsurf=2, bevel_ratio=0.28)
    add_cushion(f"{prefix}_PillowR", _p(inner_w * 0.39, depth * 0.08, 0.56), (0.40, 0.16, 0.38), pms[-1], rot_z_deg=rot_z - 18.0, rot_x_deg=-14.0, subsurf=2, bevel_ratio=0.28)


def add_armchair(prefix, loc, rot_z=None, fabric_mat=None, wood_mat=None, pillow_mat=None, **kwargs):
    """Plush sculpted single-seat armchair with splayed tapered legs and accent cushion."""
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    fm = _as_mat(fabric_mat, lambda: mat_fabric((0.55, 0.67, 0.56, 1.0)), roughness=0.92)
    wm = _as_mat(wood_mat, mat_wood_walnut, roughness=0.52)
    pm = _as_mat(pillow_mat, lambda: mat_fabric((0.86, 0.62, 0.54, 1.0)), roughness=0.92)
    x, y, z = _v3(loc, 0.0)

    def _p(lx, ly, lz):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return (x + rx, y + ry, z + lz)

    for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        add_tapered_leg(f"{prefix}_Leg_{i}", _p(sx * 0.36, sy * 0.34, 0.16), _p(sx * 0.40, sy * 0.38, 0.0), 0.024, 0.014, wm)
    add_slab(f"{prefix}_Base", _p(0.0, 0.0, 0.19), (0.86, 0.84, 0.11), fm, rot_z_deg=rot_z, bevel=0.018, smooth=True)
    add_cushion(f"{prefix}_Back", _p(0.0, 0.33, 0.54), (0.84, 0.20, 0.60), fm, rot_z_deg=rot_z, subsurf=2, bevel_ratio=0.22)
    add_cushion(f"{prefix}_ArmL", _p(-0.37, -0.02, 0.44), (0.17, 0.78, 0.44), fm, rot_z_deg=rot_z, subsurf=2, bevel_ratio=0.22)
    add_cushion(f"{prefix}_ArmR", _p(0.37, -0.02, 0.44), (0.17, 0.78, 0.44), fm, rot_z_deg=rot_z, subsurf=2, bevel_ratio=0.22)
    add_cushion(f"{prefix}_Seat", _p(0.0, -0.05, 0.33), (0.58, 0.66, 0.19), fm, rot_z_deg=rot_z, subsurf=2, bevel_ratio=0.24)
    add_cushion(f"{prefix}_Pillow", _p(0.02, 0.14, 0.56), (0.36, 0.14, 0.34), pm, rot_z_deg=rot_z - 8.0, rot_x_deg=-15.0, subsurf=2, bevel_ratio=0.28)


def add_chair(prefix, loc, rot_z=None, seat_mat=None, wood_mat=None, **kwargs):
    """Sculpted Scandinavian dining/study chair with splayed tapered legs and curved backrest."""
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    sm = _as_mat(seat_mat, lambda: mat_fabric((0.86, 0.83, 0.78, 1.0)), roughness=0.90)
    wm = _as_mat(wood_mat, mat_wood_oak, roughness=0.58)
    x, y, z = _v3(loc, 0.0)

    def _p(lx, ly, lz):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return (x + rx, y + ry, z + lz)

    add_cushion(f"{prefix}_Seat", _p(0.0, 0.0, 0.46), (0.46, 0.45, 0.065), sm, rot_z_deg=rot_z, subsurf=1, bevel_ratio=0.26)
    for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        add_tapered_leg(f"{prefix}_Leg_{i}", _p(sx * 0.18, sy * 0.18, 0.44), _p(sx * 0.22, sy * 0.22, 0.0), 0.019, 0.012, wm)
    # Curved backrest posts & contoured upper backrest shell
    for side, sx in (("L", -0.19), ("R", 0.19)):
        add_tapered_leg(f"{prefix}_Post_{side}", _p(sx, 0.22, 0.78), _p(sx, 0.18, 0.44), 0.016, 0.018, wm)
    add_cushion(f"{prefix}_BackShell", _p(0.0, 0.22, 0.74), (0.44, 0.05, 0.24), sm, rot_z_deg=rot_z, rot_x_deg=-8.0, subsurf=1, bevel_ratio=0.28)


def add_coffee_table(prefix, loc, width=1.40, depth=0.80, height=0.42, rot_z=None, top_mat=None, leg_mat=None, **kwargs):
    """Chamfered solid wood coffee table with splayed tapered legs, art book, and ceramic vessel."""
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    tm = _as_mat(top_mat, lambda: mat_wood_walnut((0.56, 0.43, 0.31)), roughness=0.52)
    lm = _as_mat(leg_mat, lambda: tm, roughness=0.52)
    x, y, z = _v3(loc, 0.0)

    def _p(lx, ly, lz):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return (x + rx, y + ry, z + lz)

    add_slab(f"{prefix}_Top", _p(0.0, 0.0, height - 0.024), (width, depth, 0.044), tm, rot_z_deg=rot_z, bevel=0.014, smooth=True)
    for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        lx, ly = sx * (width * 0.40), sy * (depth * 0.36)
        add_tapered_leg(f"{prefix}_Leg_{i}", _p(lx, ly, height - 0.04), _p(lx + sx * 0.04, ly + sy * 0.04, 0.0), 0.022, 0.013, lm)
    add_slab(f"{prefix}_Book", _p(-width * 0.20, 0.04, height + 0.016), (0.30, 0.22, 0.028), mat_plaster((0.86, 0.83, 0.78, 1.0)), rot_z_deg=rot_z + 10.0, bevel=0.004)
    add_cone(f"{prefix}_Vase", _p(width * 0.22, -0.05, height + 0.095), 0.068, 0.042, 0.19, mat_ceramic((0.82, 0.79, 0.74, 1.0)), 22)


def add_dining_set(prefix, loc, seats=4, rot_z=None, wood_mat=None, chair_mat=None, **kwargs):
    """Lifelike dining table with splayed legs, sculpted chairs, and tabletop centerpiece."""
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    wm = _as_mat(wood_mat, mat_wood_oak, roughness=0.58)
    cm = _as_mat(chair_mat, lambda: mat_fabric((0.86, 0.83, 0.78, 1.0)), roughness=0.90)
    x, y, z = _v3(loc, 0.0)
    tw = 2.05 if seats >= 6 else 1.55
    td = 0.96

    def _p(lx, ly, lz):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return (x + rx, y + ry, z + lz)

    add_slab(f"{prefix}_TableTop", _p(0.0, 0.0, 0.74), (tw, td, 0.045), wm, rot_z_deg=rot_z, bevel=0.014, smooth=True)
    for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        lx, ly = sx * (tw * 0.43), sy * (td * 0.39)
        add_tapered_leg(f"{prefix}_Leg_{i}", _p(lx, ly, 0.72), _p(lx + sx * 0.05, ly + sy * 0.04, 0.0), 0.028, 0.017, wm)
    per_side = max(2, int(seats // 2))
    for i in range(per_side):
        cx = -tw * 0.32 + (i / max(1, per_side - 1)) * (tw * 0.64)
        add_chair(f"{prefix}_ChairN_{i}", _p(cx, td * 0.62, 0.0), rot_z=rot_z, seat_mat=cm, wood_mat=wm)
        add_chair(f"{prefix}_ChairS_{i}", _p(cx, -td * 0.62, 0.0), rot_z=rot_z + 180.0, seat_mat=cm, wood_mat=wm)
    add_cone(f"{prefix}_CenterVase", _p(0.0, 0.0, 0.87), 0.075, 0.045, 0.22, mat_ceramic(), 22)


def add_bed(prefix, loc, width=1.85, length=2.15, rot_z=None, wood_mat=None, sheet_mat=None, duvet_mat=None, **kwargs):
    """Sculpted bedroom centerpiece with upholstered headboard, Subsurf mattress, folded duvet, pillows, and nightstands."""
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    wm = _as_mat(wood_mat, mat_wood_oak, roughness=0.58)
    sm = _as_mat(sheet_mat, lambda: mat_fabric((0.88, 0.87, 0.85, 1.0)), roughness=0.92)
    dm = _as_mat(duvet_mat, lambda: mat_fabric((0.86, 0.72, 0.66, 1.0)), roughness=0.92)
    x, y, z = _v3(loc, 0.0)

    def _p(lx, ly, lz):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return (x + rx, y + ry, z + lz)

    add_slab(f"{prefix}_Frame", _p(0.0, 0.0, 0.20), (width + 0.08, length + 0.08, 0.24), wm, rot_z_deg=rot_z, bevel=0.014)
    for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        add_tapered_leg(f"{prefix}_Leg_{i}", _p(sx * width * 0.45, sy * length * 0.45, 0.12), _p(sx * width * 0.45, sy * length * 0.45, 0.0), 0.028, 0.018, wm)
    add_cushion(f"{prefix}_Headboard", _p(0.0, length * 0.50, 0.68), (width + 0.12, 0.12, 0.96), wm, rot_z_deg=rot_z, subsurf=1, bevel_ratio=0.18)
    add_cushion(f"{prefix}_Mattress", _p(0.0, -0.02, 0.42), (width - 0.02, length - 0.06, 0.24), sm, rot_z_deg=rot_z, subsurf=2, bevel_ratio=0.22)
    add_cushion(f"{prefix}_Duvet", _p(0.0, -length * 0.14, 0.48), (width + 0.06, length * 0.68, 0.18), dm, rot_z_deg=rot_z, subsurf=2, bevel_ratio=0.24)
    add_cushion(f"{prefix}_PillowL", _p(-width * 0.24, length * 0.30, 0.60), (0.64, 0.42, 0.16), sm, rot_z_deg=rot_z + 4.0, rot_x_deg=12.0, subsurf=2, bevel_ratio=0.30)
    add_cushion(f"{prefix}_PillowR", _p(width * 0.24, length * 0.30, 0.60), (0.64, 0.42, 0.16), sm, rot_z_deg=rot_z - 4.0, rot_x_deg=12.0, subsurf=2, bevel_ratio=0.30)
    # Bedside nightstands + warm lamps
    for side, sx in (("L", -(width * 0.5 + 0.42)), ("R", width * 0.5 + 0.42)):
        add_slab(f"{prefix}_Nightstand_{side}", _p(sx, length * 0.35, 0.26), (0.48, 0.42, 0.46), wm, rot_z_deg=rot_z, bevel=0.01)
        add_cone(f"{prefix}_LampBase_{side}", _p(sx, length * 0.35, 0.58), 0.065, 0.035, 0.18, mat_ceramic(), 18)
        add_cone(f"{prefix}_LampShade_{side}", _p(sx, length * 0.35, 0.74), 0.13, 0.085, 0.19, mat_emissive((0.97, 0.91, 0.80, 1.0), 0.55), 22)


def add_wardrobe(prefix, loc, width=2.1, depth=0.62, height=2.25, rot_z=None, wood_mat=None, **kwargs):
    """Multi-door architectural wardrobe with crisp vertical door shadow gaps and slim handles."""
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    wm = _as_mat(wood_mat, lambda: mat_wood_oak((0.82, 0.72, 0.59)), roughness=0.58)
    hm = mat_brass()
    x, y, z = _v3(loc, 0.0)

    def _p(lx, ly, lz):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return (x + rx, y + ry, z + lz)

    add_slab(f"{prefix}_Body", _p(0.0, 0.015, height * 0.5 + 0.04), (width, depth - 0.03, height - 0.08), wm, rot_z_deg=rot_z, bevel=0.008)
    add_slab(f"{prefix}_ToeKick", _p(0.0, 0.02, 0.04), (width - 0.04, depth - 0.08, 0.08), mat_wood_walnut(), rot_z_deg=rot_z, bevel=0.003)
    n_doors = max(2, int(round(width / 0.52)))
    dw = (width - (n_doors + 1) * 0.008) / n_doors
    for i in range(n_doors):
        dx = -width * 0.5 + 0.008 + dw * 0.5 + i * (dw + 0.008)
        add_slab(f"{prefix}_Door_{i}", _p(dx, -depth * 0.5 + 0.012, height * 0.5 + 0.04), (dw, 0.024, height - 0.10), wm, rot_z_deg=rot_z, bevel=0.005)
        hx = dx + (dw * 0.38 if i % 2 == 0 else -dw * 0.38)
        add_slab(f"{prefix}_Handle_{i}", _p(hx, -depth * 0.5 - 0.012, 1.05), (0.016, 0.024, 0.32), hm, rot_z_deg=rot_z, bevel=0.004)


def add_kitchen_run(prefix, loc, length=3.2, rot_z=None, cab_mat=None, top_mat=None, **kwargs):
    """Complete lifelike kitchen cabinetry run with shaker door gaps, cooktop, sink + curved swan-neck faucet, range hood, and upper cabinets."""
    length = float(kwargs.get("width", length))
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    cm = _as_mat(cab_mat, lambda: mat_solid((0.55, 0.64, 0.56, 1.0), roughness=0.55), roughness=0.55)
    tm = _as_mat(top_mat, lambda: mat_marble((0.88, 0.87, 0.85, 1.0)), roughness=0.22)
    ucm = mat_plaster((0.87, 0.86, 0.84, 1.0))
    steel = mat_chrome()
    dark = mat_metal((0.14, 0.15, 0.17, 1.0), roughness=0.18)
    x, y, z = _v3(loc, 0.0)

    def _p(lx, ly, lz):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return (x + rx, y + ry, z + lz)

    depth = 0.66
    add_slab(f"{prefix}_BaseCarcass", _p(0.0, 0.02, 0.45), (length, depth - 0.04, 0.78), cm, rot_z_deg=rot_z, bevel=0.005)
    add_slab(f"{prefix}_ToeKick", _p(0.0, 0.04, 0.045), (length - 0.04, depth - 0.10, 0.09), mat_concrete((0.36, 0.37, 0.38, 1.0)), rot_z_deg=rot_z, bevel=0.002)
    # Individual drawer / door panels with handles
    n_cabs = max(3, int(round(length / 0.62)))
    cw = (length - (n_cabs + 1) * 0.008) / n_cabs
    for i in range(n_cabs):
        cx = -length * 0.5 + 0.008 + cw * 0.5 + i * (cw + 0.008)
        add_slab(f"{prefix}_CabDoor_{i}", _p(cx, -depth * 0.5 + 0.012, 0.45), (cw, 0.024, 0.74), cm, rot_z_deg=rot_z, bevel=0.005)
        add_slab(f"{prefix}_CabHandle_{i}", _p(cx, -depth * 0.5 - 0.012, 0.72), (0.14, 0.02, 0.014), steel, rot_z_deg=rot_z, bevel=0.003)
    # Countertop + backsplash
    add_slab(f"{prefix}_Countertop", _p(0.0, -0.01, 0.87), (length + 0.04, depth + 0.04, 0.048), tm, rot_z_deg=rot_z, bevel=0.008)
    add_slab(f"{prefix}_Backsplash", _p(0.0, depth * 0.5 - 0.015, 1.18), (length, 0.025, 0.60), tm, rot_z_deg=rot_z, bevel=0.003)
    # Cooktop & burners (left-center)
    cook_x = -length * 0.18
    add_slab(f"{prefix}_Cooktop", _p(cook_x, -0.02, 0.90), (0.76, 0.50, 0.018), dark, rot_z_deg=rot_z, bevel=0.004)
    for bi, (bx, by) in enumerate(((-0.18, -0.10), (0.18, -0.10), (-0.18, 0.10), (0.18, 0.10))):
        add_cyl(f"{prefix}_Burner_{bi}", _p(cook_x + bx, -0.02 + by, 0.916), 0.075, 0.016, mat_metal((0.24, 0.25, 0.27, 1.0)), 20)
    # Tapered chimney range hood above cooktop
    add_slab(f"{prefix}_HoodBase", _p(cook_x, 0.04, 1.66), (0.86, 0.52, 0.07), steel, rot_z_deg=rot_z, bevel=0.008)
    add_cone(f"{prefix}_HoodCanopy", _p(cook_x, 0.08, 1.80), 0.42, 0.18, 0.24, steel, vertices=4, rot_euler=(0.0, 0.0, math.radians(rot_z + 45.0)), smooth=False)
    add_slab(f"{prefix}_HoodFlue", _p(cook_x, 0.14, 2.26), (0.30, 0.26, 0.72), steel, rot_z_deg=rot_z, bevel=0.006)
    # Recessed stainless sink + curved swan-neck arc faucet (right-center)
    sink_x = length * 0.24
    add_slab(f"{prefix}_SinkRim", _p(sink_x, -0.02, 0.898), (0.62, 0.46, 0.016), steel, rot_z_deg=rot_z, bevel=0.004)
    add_slab(f"{prefix}_SinkBowl", _p(sink_x, -0.02, 0.895), (0.54, 0.38, 0.012), mat_metal((0.48, 0.50, 0.52, 1.0), 0.28), rot_z_deg=rot_z, bevel=0.002)
    faucet_pts = [
        _p(sink_x, 0.20, 0.89),
        _p(sink_x, 0.20, 1.12),
        _p(sink_x, 0.15, 1.21),
        _p(sink_x, 0.06, 1.22),
        _p(sink_x, 0.00, 1.14),
    ]
    add_tube_path(f"{prefix}_Faucet", faucet_pts, 0.014, steel, segments=12)
    # Upper wall cabinets flanking range hood
    for side, ux in (("L", -length * 0.42), ("R", length * 0.30)):
        uw = max(0.55, length * 0.22)
        add_slab(f"{prefix}_UpperCab_{side}", _p(ux, 0.14, 1.98), (uw, 0.36, 0.76), ucm, rot_z_deg=rot_z, bevel=0.008)


def add_desk_setup(prefix, loc, width=1.55, rot_z=None, wood_mat=None, chair_mat=None, **kwargs):
    """Lifelike modern study/work desk with tapered legs, widescreen display, keyboard, desk lamp, and sculpted chair."""
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    wm = _as_mat(wood_mat, mat_wood_oak, roughness=0.58)
    cm = _as_mat(chair_mat, lambda: mat_fabric((0.55, 0.65, 0.56, 1.0)), roughness=0.90)
    dark = mat_metal((0.15, 0.16, 0.18, 1.0), roughness=0.22)
    alum = mat_chrome()
    x, y, z = _v3(loc, 0.0)

    def _p(lx, ly, lz):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return (x + rx, y + ry, z + lz)

    depth = 0.74
    add_slab(f"{prefix}_Top", _p(0.0, 0.0, 0.74), (width, depth, 0.038), wm, rot_z_deg=rot_z, bevel=0.01, smooth=True)
    for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        lx, ly = sx * (width * 0.45), sy * (depth * 0.40)
        add_tapered_leg(f"{prefix}_Leg_{i}", _p(lx, ly, 0.72), _p(lx + sx * 0.04, ly + sy * 0.03, 0.0), 0.022, 0.013, wm)
    # Widescreen monitor + aluminum stand + keyboard
    add_slab(f"{prefix}_MonitorBase", _p(0.0, 0.16, 0.768), (0.24, 0.16, 0.012), alum, rot_z_deg=rot_z, bevel=0.003)
    add_slab(f"{prefix}_MonitorNeck", _p(0.0, 0.20, 0.90), (0.055, 0.022, 0.26), alum, rot_z_deg=rot_z, bevel=0.004)
    add_slab(f"{prefix}_MonitorScreen", _p(0.0, 0.16, 1.05), (0.72, 0.028, 0.42), dark, rot_z_deg=rot_z, bevel=0.006)
    add_slab(f"{prefix}_Keyboard", _p(0.0, -0.08, 0.766), (0.38, 0.13, 0.012), mat_plaster((0.84, 0.84, 0.84, 1.0)), rot_z_deg=rot_z, bevel=0.003)
    # Conical desk lamp
    add_cyl(f"{prefix}_LampBase", _p(width * 0.36, 0.14, 0.77), 0.075, 0.02, mat_brass(), 18)
    add_cyl(f"{prefix}_LampStem", _p(width * 0.36, 0.14, 0.94), 0.010, 0.34, mat_brass(), 12)
    add_cone(f"{prefix}_LampShade", _p(width * 0.36, 0.14, 1.12), 0.11, 0.055, 0.15, mat_emissive((0.97, 0.92, 0.82, 1.0), 0.55), 22)
    add_chair(f"{prefix}_Chair", _p(0.0, -0.58, 0.0), rot_z=rot_z + 180.0, seat_mat=cm, wood_mat=wm)


def add_tv_console(prefix, loc, width=2.1, rot_z=None, wood_mat=None, **kwargs):
    """Low modern media console with tapered legs and ultra-slim widescreen TV."""
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    wm = _as_mat(wood_mat, mat_wood_oak, roughness=0.58)
    dark = mat_metal((0.12, 0.13, 0.15, 1.0), roughness=0.16)
    x, y, z = _v3(loc, 0.0)

    def _p(lx, ly, lz):
        rx, ry = _rot_xy(lx, ly, rot_z)
        return (x + rx, y + ry, z + lz)

    add_slab(f"{prefix}_Cabinet", _p(0.0, 0.0, 0.32), (width, 0.44, 0.34), wm, rot_z_deg=rot_z, bevel=0.01)
    for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        add_tapered_leg(f"{prefix}_Leg_{i}", _p(sx * width * 0.44, sy * 0.16, 0.16), _p(sx * width * 0.46, sy * 0.18, 0.0), 0.020, 0.012, wm)
    add_slab(f"{prefix}_TVScreen", _p(0.0, 0.04, 0.96), (min(1.65, width * 0.78), 0.036, 0.90), dark, rot_z_deg=rot_z, bevel=0.008)
    for side, sx in (("L", -0.45), ("R", 0.45)):
        add_slab(f"{prefix}_TVFoot_{side}", _p(sx, 0.04, 0.50), (0.04, 0.24, 0.025), dark, rot_z_deg=rot_z, bevel=0.003)


def add_rug(name, loc, w=3.0, d=2.2, fabric_mat=None, rot_z=None, **kwargs):
    if isinstance(w, (tuple, list)):
        w, d = float(w[0]), float(w[1])
    if "size" in kwargs and isinstance(kwargs["size"], (tuple, list)):
        w, d = float(kwargs["size"][0]), float(kwargs["size"][1])
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    fm = _as_mat(fabric_mat or kwargs.get("mat"), lambda: mat_fabric((0.86, 0.84, 0.79, 1.0)), roughness=0.92)
    loc3 = _v3(loc, 0.0)
    return add_slab(name, (loc3[0], loc3[1], loc3[2] + 0.010), (float(w), float(d), 0.018), fm, rot_z_deg=rot_z, bevel=0.008, smooth=True)


def add_plant(prefix, loc, height=1.55, **kwargs):
    """Sculpted botanical potted plant with tapered ceramic planter, branching curved stems, and arched broad leaves."""
    x, y, z = _v3(loc, 0.0)
    pot_mat = mat_ceramic((0.84, 0.81, 0.76, 1.0))
    soil_mat = mat_solid((0.26, 0.21, 0.16, 1.0), roughness=0.95)
    stem_mat = mat_solid((0.30, 0.40, 0.26, 1.0), roughness=0.72)
    leaf_dark = mat_solid((0.34, 0.48, 0.33, 1.0), roughness=0.62)
    leaf_light = mat_solid((0.44, 0.58, 0.41, 1.0), roughness=0.58)

    add_cone(f"{prefix}_Pot", (x, y, z + 0.22), 0.16, 0.23, 0.44, pot_mat, 26)
    add_cyl(f"{prefix}_Soil", (x, y, z + 0.42), 0.20, 0.03, soil_mat, 20)

    # Generate 11 gracefully arched broad botanical leaves radiating in natural phyllotaxis spiral
    n_leaves = 11
    for i in range(n_leaves):
        az = i * 2.39996  # golden angle (~137.5 deg)
        tier = i / max(1, n_leaves - 1)
        reach = 0.22 + (1.0 - tier * 0.45) * (height * 0.34)
        top_h = 0.50 + (0.28 + tier * 0.65) * (height - 0.50)
        ca, sa = math.cos(az), math.sin(az)
        stem_pts = [
            (x, y, z + 0.40),
            (x + ca * reach * 0.35, y + sa * reach * 0.35, z + 0.40 + (top_h - 0.40) * 0.62),
            (x + ca * reach * 0.80, y + sa * reach * 0.80, z + top_h),
        ]
        add_tube_path(f"{prefix}_Stem_{i}", stem_pts, 0.011, stem_mat, segments=8)

        # Curved diamond-oval broad leaf blade built cleanly via bmesh
        bm = bmesh.new()
        leaf_len = 0.32 + (1.0 - tier * 0.35) * 0.18
        leaf_w = leaf_len * 0.52
        profile = [
            (0.0, 0.0, 0.0),
            (0.28, 0.82, 0.035),
            (0.62, 1.00, 0.020),
            (0.86, 0.56, -0.025),
            (1.00, 0.0, -0.065),
        ]
        v_base = bm.verts.new((0.0, 0.0, 0.0))
        rings = []
        for t_l, w_f, arch_z in profile[1:-1]:
            ly = t_l * leaf_len
            lx = w_f * leaf_w * 0.5
            vl = bm.verts.new((-lx, ly, arch_z + 0.012))
            vm = bm.verts.new((0.0, ly, arch_z))
            vr = bm.verts.new((lx, ly, arch_z + 0.012))
            rings.append((vl, vm, vr))
        v_tip = bm.verts.new((0.0, leaf_len, profile[-1][2]))

        bm.faces.new((v_base, rings[0][1], rings[0][0]))
        bm.faces.new((v_base, rings[0][2], rings[0][1]))
        for r_idx in range(len(rings) - 1):
            a0, a1, a2 = rings[r_idx]
            b0, b1, b2 = rings[r_idx + 1]
            bm.faces.new((a0, a1, b1, b0))
            bm.faces.new((a1, a2, b2, b1))
        bm.faces.new((rings[-1][0], rings[-1][1], v_tip))
        bm.faces.new((rings[-1][1], rings[-1][2], v_tip))

        mesh = bpy.data.meshes.new(f"{prefix}_LeafMesh_{i}")
        bm.to_mesh(mesh)
        bm.free()
        leaf_obj = bpy.data.objects.new(f"{prefix}_Leaf_{i}", mesh)
        bpy.context.scene.collection.objects.link(leaf_obj)
        leaf_obj.location = Vector(stem_pts[-1])
        leaf_obj.rotation_euler = (math.radians(-18.0 - (1.0 - tier) * 16.0), 0.0, az - math.pi * 0.5)
        solid = leaf_obj.modifiers.new("Solidify", "SOLIDIFY")
        solid.thickness = 0.008
        _set_smooth(leaf_obj, True)
        leaf_obj.data.materials.append(leaf_dark if i % 2 == 0 else leaf_light)


def add_floor_lamp(prefix, loc, height=1.72, **kwargs):
    x, y, z = _v3(loc, 0.0)
    bm = mat_brass()
    sm = mat_emissive((0.96, 0.91, 0.80, 1.0), strength=0.60)
    add_cyl(f"{prefix}_Base", (x, y, z + 0.018), 0.18, 0.036, bm, 26)
    add_cyl(f"{prefix}_Pole", (x, y, z + height * 0.47), 0.015, height * 0.90, bm, 14)
    add_cone(f"{prefix}_Shade", (x, y, z + height - 0.14), 0.23, 0.13, 0.30, sm, 28)


def add_pendant_lamp(prefix, loc, drop_h=0.75, shade_mat=None, **kwargs):
    x, y, z = _v3(loc, 2.2)
    bm = mat_brass()
    sm = _as_mat(shade_mat, lambda: mat_solid((0.86, 0.84, 0.80, 1.0), roughness=0.45), roughness=0.45)
    add_cyl(f"{prefix}_Cord", (x, y, z + drop_h * 0.5), 0.007, drop_h, bm, 10)
    add_cone(f"{prefix}_Shade", (x, y, z), 0.20, 0.06, 0.22, sm, 26)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.045, location=(x, y, z - 0.04))
    bulb = bpy.context.active_object
    bulb.name = f"{prefix}_Bulb"
    _set_smooth(bulb, True)
    bulb.data.materials.append(mat_emissive((1.0, 0.93, 0.78, 1.0), strength=0.90))


def add_bookshelf(prefix, loc, w=1.8, h=2.1, d=0.38, rot_z=None, wood_mat=None, **kwargs):
    w = float(kwargs.get("width", w))
    h = float(kwargs.get("height", h))
    d = float(kwargs.get("depth", d))
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    wm = _as_mat(wood_mat, mat_wood_oak, roughness=0.58)
    x, y, z = _v3(loc, 0.0)
    add_slab(f"{prefix}_Back", (x, y, z + h * 0.5), (w, 0.025, h), wm, rot_z_deg=rot_z, bevel=0.004)
    for side, lx in (("L", -w * 0.5 + 0.018), ("R", w * 0.5 - 0.018)):
        rx, ry = _rot_xy(lx, 0.0, rot_z)
        add_slab(f"{prefix}_Side_{side}", (x + rx, y + ry, z + h * 0.5), (0.036, d, h), wm, rot_z_deg=rot_z, bevel=0.005)
    book_mats = [
        mat_solid((0.72, 0.44, 0.38, 1.0), roughness=0.78),
        mat_solid((0.46, 0.58, 0.66, 1.0), roughness=0.78),
        mat_solid((0.52, 0.62, 0.52, 1.0), roughness=0.78),
        mat_solid((0.84, 0.80, 0.72, 1.0), roughness=0.78),
    ]
    n_shelves = max(3, int(h // 0.38))
    for s in range(n_shelves + 1):
        sz = 0.04 + s * ((h - 0.08) / n_shelves)
        add_slab(f"{prefix}_Shelf_{s}", (x, y, z + sz), (w - 0.06, d, 0.028), wm, rot_z_deg=rot_z, bevel=0.004)
        if s < n_shelves:
            for b in range(5):
                bx = -w * 0.36 + b * (w * 0.18)
                bh = 0.21 + ((s + b) % 3) * 0.035
                rx, ry = _rot_xy(bx, 0.02, rot_z)
                add_slab(f"{prefix}_Books_{s}_{b}", (x + rx, y + ry, z + sz + 0.015 + bh * 0.5), (w * 0.12, d * 0.58, bh), book_mats[(s + b) % len(book_mats)], rot_z_deg=rot_z, bevel=0.005)


def add_wall_art(prefix, loc, w=1.1, h=0.8, rot_z=None, canvas_rgba=(0.64, 0.70, 0.72, 1.0), **kwargs):
    w = float(kwargs.get("width", w))
    h = float(kwargs.get("height", h))
    rot_z = _yaw(rot_z, kwargs.get("rot_z_deg"), kwargs)
    loc = _v3(loc, 1.65)
    fm = mat_wood_walnut()
    cm = _as_mat(canvas_rgba, lambda: mat_solid((0.64, 0.70, 0.72, 1.0), roughness=0.82), roughness=0.82)
    add_slab(f"{prefix}_Frame", loc, (w + 0.07, 0.036, h + 0.07), fm, rot_z_deg=rot_z, bevel=0.006)
    rx, ry = _rot_xy(0.0, -0.014, rot_z)
    add_slab(f"{prefix}_Canvas", (loc[0] + rx, loc[1] + ry, loc[2]), (w, 0.016, h), cm, rot_z_deg=rot_z, bevel=0.002)


def add_cinema_camera(cam_id, name, role, loc, target, lens_mm=35.0, note=""):
    scene = bpy.context.scene
    loc = _v3(loc, 1.55)
    target = _v3(target, 1.0)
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
    dims3 = _size3(dimensions_meters, default_h=3.0)
    scene = bpy.context.scene
    blend_path = os.path.join(OUT_DIR, "venue.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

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
            "dimensionsMeters": [float(dims3[0]), float(dims3[1]), float(dims3[2])],
            "cameras": CAMERAS_MANIFEST,
        }, fp, ensure_ascii=False, indent=2)

    print("AIRDIRECTOR_VENUE_3D_DONE", len(CAMERAS_MANIFEST))
`;
