"""Blender 5.2 scene, lighting, orthographic camera, mesh & sprite-packing helpers."""

from __future__ import annotations

import math
import os
import struct
import tempfile
import zlib
from typing import Iterable, Sequence

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector


def clear_scene() -> None:
    """Reset the active Blender scene to an empty state without losing preferences."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def configure_render(
    width: int,
    height: int,
    samples: int = 48,
    filter_width: float = 1.05,
) -> bpy.types.Scene:
    """Configure Cycles (OPTIX/CUDA/CPU) with transparent RGBA film and AgX."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"

    # Prefer RTX OPTIX -> CUDA -> CPU fallback
    device_set = False
    try:
        cycles_addon = bpy.context.preferences.addons.get("cycles")
        if cycles_addon is not None:
            cp = cycles_addon.preferences
            for backend in ("OPTIX", "CUDA", "HIP"):
                try:
                    cp.compute_device_type = backend
                    cp.refresh_devices()
                    matching = [d for d in cp.devices if d.type == backend]
                    if matching:
                        for d in cp.devices:
                            d.use = d.type == backend
                        scene.cycles.device = "GPU"
                        device_set = True
                        break
                except Exception:
                    continue
    except Exception:
        pass

    if not device_set:
        scene.cycles.device = "CPU"

    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 4
    scene.cycles.transparent_max_bounces = 6
    scene.cycles.sample_clamp_indirect = 8.0
    scene.cycles.pixel_filter_type = "BLACKMAN_HARRIS"
    scene.cycles.filter_width = filter_width

    scene.render.film_transparent = True
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 15

    # Warm indie vibrant color management (rich contrast, never washed-out)
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Punchy"
    except Exception:
        scene.view_settings.look = "None"
    scene.view_settings.exposure = -0.35
    scene.view_settings.gamma = 1.0

    # Subtle cool-navy ambient fill world (invisible because film_transparent=True)
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.18, 0.28, 0.44, 1.0)
    bg.inputs["Strength"].default_value = 0.09
    out = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    return scene


def setup_ortho_camera(
    target: Sequence[float],
    ortho_scale: float,
    pitch_deg: float = 12.0,
    yaw_deg: float = 0.0,
    distance: float = 12.0,
) -> bpy.types.Object:
    """Create an orthographic camera aimed at `target` from the -Y side."""
    cam_data = bpy.data.cameras.new("OrthoCam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = ortho_scale
    cam_data.clip_start = 0.1
    cam_data.clip_end = 100.0

    cam_obj = bpy.data.objects.new("OrthoCam", cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)

    tgt = Vector(target)
    pitch = math.radians(pitch_deg)
    yaw = math.radians(yaw_deg)

    # Base camera sits along -Y, tilted down by pitch_deg, orbited by yaw_deg around Z
    offset = Vector(
        (
            math.sin(yaw) * math.cos(pitch) * distance,
            -math.cos(yaw) * math.cos(pitch) * distance,
            math.sin(pitch) * distance,
        )
    )
    cam_obj.location = tgt + offset
    direction = (tgt - cam_obj.location).normalized()
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = cam_obj
    return cam_obj


def project_world_to_pixel(
    cam_obj: bpy.types.Object,
    point: Sequence[float],
    res_x: int,
    res_y: int,
) -> tuple[float, float]:
    """Project a 3D world point to 2D top-left-origin pixel coordinates."""
    bpy.context.view_layer.update()
    p_world = Vector(point)
    p_cam = cam_obj.matrix_world.inverted() @ p_world
    ortho_scale = cam_obj.data.ortho_scale
    aspect = res_x / float(res_y)
    if res_x >= res_y:
        span_x = ortho_scale
        span_y = ortho_scale / aspect
    else:
        span_y = ortho_scale
        span_x = ortho_scale * aspect

    u = (p_cam.x / span_x) + 0.5
    v = 0.5 - (p_cam.y / span_y)
    return (u * res_x, v * res_y)


def _add_area_light(
    name: str,
    location: Sequence[float],
    target: Sequence[float],
    color: Sequence[float],
    energy: float,
    size: float,
    spread_deg: float = 95.0,
) -> bpy.types.Object:
    ldata = bpy.data.lights.new(name=name, type="AREA")
    ldata.shape = "DISK"
    ldata.size = size
    ldata.color = tuple(color)
    ldata.energy = energy
    if hasattr(ldata, "spread"):
        ldata.spread = math.radians(spread_deg)
    lobj = bpy.data.objects.new(name=name, object_data=ldata)
    bpy.context.scene.collection.objects.link(lobj)
    lobj.location = Vector(location)
    direction = (Vector(target) - lobj.location).normalized()
    lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return lobj


def setup_studio_lights(
    target: Sequence[float] = (0.0, 0.0, 0.9),
    scale: float = 1.0,
    yaw_deg: float = 0.0,
) -> list[bpy.types.Object]:
    """Three-point warm/cool lighting + crisp warm-gold & cyan silhouette rim lights."""
    tgt = Vector(target)
    rot_z = Matrix.Rotation(math.radians(yaw_deg), 3, "Z")

    def pos(x: float, y: float, z: float) -> Vector:
        return tgt + (rot_z @ Vector((x * scale, y * scale, z * scale)))

    # 1. Warm Key Light (upper front-left, golden sunlight)
    key = _add_area_light(
        "KeyLight_Warm",
        pos(-3.6, -4.4, 3.8),
        tgt,
        color=(1.0, 0.87, 0.66),
        energy=175.0 * (scale**2),
        size=2.6 * scale,
        spread_deg=82.0,
    )
    # 2. Cool Sky Fill Light (front-right lower, soft indie sky bounce)
    fill = _add_area_light(
        "FillLight_Cool",
        pos(4.2, -3.2, 0.8),
        tgt,
        color=(0.42, 0.72, 1.0),
        energy=68.0 * (scale**2),
        size=4.0 * scale,
        spread_deg=105.0,
    )
    # 3. Primary Warm-Gold Rim / Edge Light (back-top-right, carves crisp silhouette)
    rim_warm = _add_area_light(
        "RimLight_WarmEdge",
        pos(2.8, 4.2, 3.4),
        tgt,
        color=(1.0, 0.84, 0.52),
        energy=260.0 * (scale**2),
        size=2.0 * scale,
        spread_deg=68.0,
    )
    # 4. Secondary Cool Cyan Rim Accent (back-left, balances silhouette readability)
    rim_cool = _add_area_light(
        "RimLight_CoolEdge",
        pos(-3.2, 3.8, 1.8),
        tgt,
        color=(0.30, 0.86, 1.0),
        energy=125.0 * (scale**2),
        size=2.2 * scale,
        spread_deg=76.0,
    )
    # 5. Subtle Warm Ground Bounce (softens under-chin/boot undersides)
    bounce = _add_area_light(
        "BounceLight_Ground",
        pos(0.0, -1.8, -2.6),
        tgt,
        color=(0.92, 0.68, 0.44),
        energy=26.0 * (scale**2),
        size=3.6 * scale,
        spread_deg=115.0,
    )
    return [key, fill, rim_warm, rim_cool, bounce]


# ---------------------------------------------------------------------------
# Procedural BMesh geometry builders (zero operator-context flakiness)
# ---------------------------------------------------------------------------


def set_smooth(obj: bpy.types.Object, smooth: bool = True) -> None:
    if obj.type != "MESH":
        return
    polys = obj.data.polygons
    if len(polys) > 0:
        polys.foreach_set("use_smooth", [smooth] * len(polys))
    obj.data.update()


def assign_material(obj: bpy.types.Object, mat: bpy.types.Material) -> None:
    if len(obj.data.materials) == 0:
        obj.data.materials.append(mat)
    else:
        obj.data.materials[0] = mat


def _finish_bmesh(
    bm: bmesh.types.BMesh,
    name: str,
    mat: bpy.types.Material | None = None,
    smooth: bool = True,
    location: Sequence[float] = (0.0, 0.0, 0.0),
    rotation: Sequence[float] = (0.0, 0.0, 0.0),
    scale: Sequence[float] = (1.0, 1.0, 1.0),
    bevel_width: float = 0.0,
    bevel_segments: int = 2,
) -> bpy.types.Object:
    if bevel_width > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel_width,
            segments=bevel_segments,
            affect="EDGES",
            clamp_overlap=True,
        )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Bake transform into mesh vertices so world-space rest coordinates match Armature bones cleanly
    mat_xform = (
        Matrix.Translation(Vector(location))
        @ Euler(rotation, "XYZ").to_matrix().to_4x4()
        @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    )
    bmesh.ops.transform(bm, matrix=mat_xform, verts=bm.verts)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    set_smooth(obj, smooth)
    if mat is not None:
        assign_material(obj, mat)
    return obj


def make_uv_sphere(
    name: str,
    radius: float = 1.0,
    location: Sequence[float] = (0.0, 0.0, 0.0),
    rotation: Sequence[float] = (0.0, 0.0, 0.0),
    scale: Sequence[float] = (1.0, 1.0, 1.0),
    segments: int = 28,
    rings: int = 18,
    mat: bpy.types.Material | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    return _finish_bmesh(bm, name, mat=mat, smooth=True, location=location, rotation=rotation, scale=scale)


def make_box(
    name: str,
    size: Sequence[float] = (1.0, 1.0, 1.0),
    location: Sequence[float] = (0.0, 0.0, 0.0),
    rotation: Sequence[float] = (0.0, 0.0, 0.0),
    bevel: float = 0.0,
    bevel_segments: int = 3,
    mat: bpy.types.Material | None = None,
    smooth: bool = True,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    return _finish_bmesh(
        bm,
        name,
        mat=mat,
        smooth=smooth,
        location=location,
        rotation=rotation,
        bevel_width=bevel,
        bevel_segments=bevel_segments,
    )


def make_cylinder(
    name: str,
    radius1: float = 0.5,
    radius2: float | None = None,
    depth: float = 1.0,
    segments: int = 28,
    location: Sequence[float] = (0.0, 0.0, 0.0),
    rotation: Sequence[float] = (0.0, 0.0, 0.0),
    scale: Sequence[float] = (1.0, 1.0, 1.0),
    bevel: float = 0.0,
    mat: bpy.types.Material | None = None,
    smooth: bool = True,
    cap_ends: bool = True,
) -> bpy.types.Object:
    if radius2 is None:
        radius2 = radius1
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segments,
        radius1=radius1,
        radius2=radius2,
        depth=depth,
    )
    return _finish_bmesh(
        bm,
        name,
        mat=mat,
        smooth=smooth,
        location=location,
        rotation=rotation,
        scale=scale,
        bevel_width=bevel,
        bevel_segments=2,
    )


def make_capsule(
    name: str,
    p0: Sequence[float],
    p1: Sequence[float],
    radius0: float,
    radius1: float | None = None,
    segments: int = 22,
    rings: int = 6,
    mat: bpy.types.Material | None = None,
) -> bpy.types.Object:
    """Create a smooth tapered capsule connecting 3D points p0 and p1."""
    if radius1 is None:
        radius1 = radius0
    v0 = Vector(p0)
    v1 = Vector(p1)
    axis = v1 - v0
    length = axis.length
    if length < 1e-5:
        return make_uv_sphere(name, radius=radius0, location=p0, mat=mat)

    bm = bmesh.new()
    # Build profile rings along local Z from -r0 to length+r1
    z_rings: list[tuple[float, float]] = []
    # Bottom hemisphere
    for i in range(1, rings):
        ang = -math.pi * 0.5 + (math.pi * 0.5) * (i / rings)
        z_rings.append((math.sin(ang) * radius0, math.cos(ang) * radius0))
    # Shaft subdivisions for smooth bending/shading
    for i in range(5):
        t = i / 4.0
        z_rings.append((t * length, radius0 * (1.0 - t) + radius1 * t))
    # Top hemisphere
    for i in range(1, rings):
        ang = (math.pi * 0.5) * (i / rings)
        z_rings.append((length + math.sin(ang) * radius1, math.cos(ang) * radius1))

    bottom_pole = bm.verts.new((0.0, 0.0, -radius0))
    top_pole = bm.verts.new((0.0, 0.0, length + radius1))

    ring_verts: list[list[bmesh.types.BMVert]] = []
    for z_val, rad in z_rings:
        ring = []
        for s in range(segments):
            theta = (2.0 * math.pi * s) / segments
            ring.append(bm.verts.new((math.cos(theta) * rad, math.sin(theta) * rad, z_val)))
        ring_verts.append(ring)

    # Bottom cap fan
    first_ring = ring_verts[0]
    for s in range(segments):
        s_next = (s + 1) % segments
        bm.faces.new((bottom_pole, first_ring[s_next], first_ring[s]))

    # Side quads
    for r_idx in range(len(ring_verts) - 1):
        r_a = ring_verts[r_idx]
        r_b = ring_verts[r_idx + 1]
        for s in range(segments):
            s_next = (s + 1) % segments
            bm.faces.new((r_a[s], r_a[s_next], r_b[s_next], r_b[s]))

    # Top cap fan
    last_ring = ring_verts[-1]
    for s in range(segments):
        s_next = (s + 1) % segments
        bm.faces.new((top_pole, last_ring[s], last_ring[s_next]))

    quat = axis.normalized().to_track_quat("Z", "Y")
    return _finish_bmesh(
        bm,
        name,
        mat=mat,
        smooth=True,
        location=v0,
        rotation=quat.to_euler(),
    )


def make_torus(
    name: str,
    major_radius: float = 0.5,
    minor_radius: float = 0.1,
    major_segments: int = 32,
    minor_segments: int = 14,
    location: Sequence[float] = (0.0, 0.0, 0.0),
    rotation: Sequence[float] = (0.0, 0.0, 0.0),
    scale: Sequence[float] = (1.0, 1.0, 1.0),
    arc_radians: float = math.tau,
    mat: bpy.types.Material | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    closed = abs(arc_radians - math.tau) < 1e-4
    ring_count = major_segments if closed else major_segments + 1
    rings: list[list[bmesh.types.BMVert]] = []
    for i in range(ring_count):
        phi = (arc_radians * i) / major_segments
        c_phi, s_phi = math.cos(phi), math.sin(phi)
        ring = []
        for j in range(minor_segments):
            theta = (math.tau * j) / minor_segments
            r = major_radius + minor_radius * math.cos(theta)
            x = r * c_phi
            y = r * s_phi
            z = minor_radius * math.sin(theta)
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)

    seg_pairs = major_segments if closed else major_segments
    for i in range(seg_pairs):
        r0 = rings[i]
        r1 = rings[(i + 1) % ring_count]
        for j in range(minor_segments):
            jn = (j + 1) % minor_segments
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    if not closed:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])

    return _finish_bmesh(
        bm,
        name,
        mat=mat,
        smooth=True,
        location=location,
        rotation=rotation,
        scale=scale,
    )


def make_tube_along_points(
    name: str,
    points: Sequence[Sequence[float]],
    radii: Sequence[float] | float,
    segments: int = 14,
    mat: bpy.types.Material | None = None,
    cap_ends: bool = True,
) -> bpy.types.Object:
    """Create a smooth tubular mesh sweeping through 3D points with optional variable radius."""
    pts = [Vector(p) for p in points]
    if isinstance(radii, (int, float)):
        rads = [float(radii)] * len(pts)
    else:
        rads = [float(r) for r in radii]

    bm = bmesh.new()
    rings: list[list[bmesh.types.BMVert]] = []
    prev_up = Vector((0.0, 0.0, 1.0))

    for idx, p in enumerate(pts):
        if idx == 0:
            tangent = (pts[1] - pts[0]).normalized()
        elif idx == len(pts) - 1:
            tangent = (pts[-1] - pts[-2]).normalized()
        else:
            tangent = (pts[idx + 1] - pts[idx - 1]).normalized()
        if tangent.length < 1e-6:
            tangent = Vector((0.0, 0.0, 1.0))

        # Construct stable orthogonal frame
        side = tangent.cross(prev_up)
        if side.length < 1e-4:
            alt = Vector((1.0, 0.0, 0.0)) if abs(tangent.x) < 0.8 else Vector((0.0, 1.0, 0.0))
            side = tangent.cross(alt)
        side.normalize()
        up = side.cross(tangent).normalized()
        prev_up = up

        r = rads[idx]
        ring = []
        for s in range(segments):
            ang = (math.tau * s) / segments
            offset = (side * math.cos(ang) + up * math.sin(ang)) * r
            ring.append(bm.verts.new(p + offset))
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))

    if cap_ends and len(rings) >= 2:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])

    return _finish_bmesh(bm, name, mat=mat, smooth=True)


def bind_mesh_to_bone(
    obj: bpy.types.Object,
    armature: bpy.types.Object,
    bone_name: str,
) -> None:
    """Bind a mesh object 100% rigidly to a named bone via Armature modifier."""
    vg = obj.vertex_groups.get(bone_name) or obj.vertex_groups.new(name=bone_name)
    all_idx = [v.index for v in obj.data.vertices]
    if all_idx:
        vg.add(all_idx, 1.0, "REPLACE")
    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = armature
    obj.parent = armature


def bind_mesh_multi_bone(
    obj: bpy.types.Object,
    armature: bpy.types.Object,
    weight_fn,
) -> None:
    """Bind a mesh object with smooth per-vertex bone weights returned by weight_fn(co) -> dict[bone, weight]."""
    groups: dict[str, bpy.types.VertexGroup] = {}
    for v in obj.data.vertices:
        weights = weight_fn(v.co)
        total = sum(weights.values())
        if total <= 1e-6:
            continue
        for bname, w in weights.items():
            if w <= 1e-5:
                continue
            vg = groups.get(bname)
            if vg is None:
                vg = obj.vertex_groups.get(bname) or obj.vertex_groups.new(name=bname)
                groups[bname] = vg
            vg.add([v.index], w / total, "REPLACE")
    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = armature
    obj.parent = armature


# ---------------------------------------------------------------------------
# Rendering, premultiplied-alpha supersampling & PNG output via numpy + bpy
# ---------------------------------------------------------------------------


def render_frame_rgba(
    scene: bpy.types.Scene,
    target_w: int,
    target_h: int,
    supersample: int = 2,
) -> np.ndarray:
    """Render current scene frame to RGBA float32 (H, W, 4) top-to-bottom, straight alpha, halo-free."""
    render_w = target_w * supersample
    render_h = target_h * supersample
    scene.render.resolution_x = render_w
    scene.render.resolution_y = render_h

    fd, tmp_path = tempfile.mkstemp(suffix=".png", prefix="eldorado_spr_")
    os.close(fd)
    try:
        scene.render.filepath = tmp_path
        bpy.ops.render.render(write_still=True)

        img = bpy.data.images.load(tmp_path, check_existing=False)
        img.colorspace_settings.name = "sRGB"
        pixels = np.empty(render_w * render_h * 4, dtype=np.float32)
        img.pixels.foreach_get(pixels)
        bpy.data.images.remove(img)
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

    # Blender images are bottom-to-top; flip vertically to standard top-to-bottom
    arr = pixels.reshape((render_h, render_w, 4))[::-1, :, :].copy()

    if supersample > 1:
        arr = downsample_premul_rgba(arr, supersample)

    # Clean edge alpha: eliminate micro-alpha haze while keeping crisp anti-aliased silhouettes
    arr = clean_alpha_edges(arr)
    return arr


def downsample_premul_rgba(arr: np.ndarray, factor: int) -> np.ndarray:
    """Downsample straight-alpha RGBA cleanly using premultiplied-alpha area averaging (zero gray halo)."""
    h, w, _ = arr.shape
    nh, nw = h // factor, w // factor
    rgb = arr[:, :, :3]
    a = arr[:, :, 3:4]

    premul = np.concatenate([rgb * a, a], axis=-1)
    # Exact box/area average over factor x factor blocks
    premul_ds = premul.reshape(nh, factor, nw, factor, 4).mean(axis=(1, 3))

    out_a = np.clip(premul_ds[:, :, 3:4], 0.0, 1.0)
    out_rgb = np.zeros_like(premul_ds[:, :, :3])
    mask = out_a[:, :, 0] > 1e-4
    out_rgb[mask] = np.clip(premul_ds[:, :, :3][mask] / out_a[mask], 0.0, 1.0)
    return np.concatenate([out_rgb, out_a], axis=-1)


def clean_alpha_edges(arr: np.ndarray) -> np.ndarray:
    """Tighten soft edge haze slightly for crisp indie-game silhouettes and zero out RGB where alpha==0."""
    out = arr.copy()
    a = out[:, :, 3]
    # Hard-zero near-transparent background noise (< 5% alpha)
    a = np.where(a < 0.05, 0.0, a)
    # Gently sharpen semi-transparent silhouette edges for crisp 96x96 readability
    a = np.clip((a - 0.04) / 0.92, 0.0, 1.0)
    # Snap nearly-opaque edge pixels to 1.0
    a = np.where(a > 0.96, 1.0, a)
    out[:, :, 3] = a
    # Zero RGB on fully transparent pixels for optimal PNG compression
    zero_mask = a <= 0.0
    out[zero_mask, 0] = 0.0
    out[zero_mask, 1] = 0.0
    out[zero_mask, 2] = 0.0
    return out


def save_rgba_png(arr: np.ndarray, out_path: str) -> None:
    """Save top-to-bottom float32 [0..1] straight-alpha RGBA array directly to 8-bit PNG (no double color transform)."""
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    rgba_u8 = np.ascontiguousarray(np.round(np.clip(arr, 0.0, 1.0) * 255.0).astype(np.uint8))
    h, w, c = rgba_u8.shape
    assert c == 4, f"Expected 4 RGBA channels, got {c}"

    # Prepend filter byte 0x00 per scanline and compress at level 9
    raw = b"".join(b"\x00" + rgba_u8[y].tobytes() for y in range(h))

    def _chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png_bytes = (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", ihdr)
        + _chunk(b"IDAT", zlib.compress(raw, level=9))
        + _chunk(b"IEND", b"")
    )
    with open(out_path, "wb") as f:
        f.write(png_bytes)
