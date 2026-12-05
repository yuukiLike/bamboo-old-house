"""Run blender -b 'blender/竹林老屋-库湾与旧窗.blend' -P scripts/export-kuwan.py."""
from collections import defaultdict
from math import cos, sin, pi, radians, tan
from pathlib import Path
from tempfile import TemporaryDirectory

import bmesh
import bpy
from mathutils.bvhtree import BVHTree

source = bpy.context.scene
deps = bpy.context.evaluated_depsgraph_get()
export = bpy.data.scenes.new("House and distant landscape")
materials = {}


def surface(name, rgb, roughness=.88, metal=0):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb, 1)
    mat.use_nodes = True
    shader = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs['Base Color'].default_value = (*rgb, 1)
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metal
    return mat


def convert(mat):
    if mat not in materials:
        name = mat.name
        rough = .34 if '釉' in name else .62 if '铁' in name or '窗' in name else .88
        m = surface("Lake_" + name, mat.diffuse_color[:3], rough, .58 if '锻铁' in name else 0)
        if '竖料' in name: finish = 'upright'
        elif '横料' in name: finish = 'rail'
        elif '端面' in name: finish = 'end'
        elif '锻铁' in name: finish = 'iron'
        elif any(k in name for k in ('小青瓦','剥灰')): finish = 'stone'
        else: finish = None
        if finish: m['houseFinish'] = finish
        materials[mat] = m
    return materials[mat]


def mesh(name, vertices, faces, mat, smooth=True):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    data.materials.append(mat)
    if smooth:
        data.polygons.foreach_set('use_smooth', [True] * len(faces))
    obj = bpy.data.objects.new(name, data)
    export.collection.objects.link(obj)
    return obj


def batch(objects, prefix):
    # Merge across objects by material and keep the authored bevels, splits and scale.
    batches = defaultdict(lambda: ([], [], []))
    for obj in objects:
        evaluated = obj.evaluated_get(deps)
        data = evaluated.to_mesh()
        positions = [tuple(evaluated.matrix_world @ v.co) for v in data.vertices]
        remap = {}
        for polygon in data.polygons:
            mat = data.materials[polygon.material_index]
            vertices, faces, smoothing = batches[mat]
            face = []
            for i in polygon.vertices:
                key = (mat, i)
                if key not in remap:
                    remap[key] = len(vertices)
                    vertices.append(positions[i])
                face.append(remap[key])
            faces.append(face)
            smoothing.append(polygon.use_smooth)
        evaluated.to_mesh_clear()
    for index, (mat, (vertices, faces, smoothing)) in enumerate(batches.items()):
        obj = mesh(f"{prefix}_{index}", vertices, faces, convert(mat), False)
        obj.data.polygons.foreach_set('use_smooth', smoothing)


batch(bpy.data.collections['老屋 · 窗边旧物与修补'].objects, 'OldKitchen')

# Preserve the folded blade colours and ground contact of the authored patches.
for original in bpy.data.collections['竹坡 · 林下竹丛与窗景'].objects:
    obj = original.copy()
    obj.data = original.data.copy()
    obj.data.polygons.foreach_set('use_smooth', [True]*len(obj.data.polygons))
    # Submillimetre quantization preserves the folded blades and makes the
    # shared positions of this densely planted layer compress much better.
    for vertex in obj.data.vertices:
        vertex.co = [round(axis*1024)/1024 for axis in vertex.co]
    export.collection.objects.link(obj)

# The web visitors stay around the house. Survey the shoreline once at export
# and clip the flat water to the two original terrain surfaces.
bed = source.objects['Reservoir_bed_and_opposite_bank']
grounds = [source.objects['Reservoir_bank_and_courtyard'].data, bed.data]
surveys = [BVHTree.FromPolygons([v.co for v in data.vertices], [p.vertices[:] for p in data.polygons])
           for data in grounds]
level = -1.65
vertices, faces, colours, ids = [], [], [], {}


def sample(x, y):
    for survey in surveys:
        hit = survey.ray_cast((x, y, 120), (0, 0, -1))[0]
        if hit is not None:
            return x, y, level - hit.z
    return x, y, -1.


def water_face(points):
    # Interpolate the zero-depth crossing on each edge instead of exposing
    # the corners of a rectangular water plane through the bamboo.
    polygon = []
    last = points[-1]
    for point in points:
        if (point[2] > 0) != (last[2] > 0):
            t = last[2] / (last[2] - point[2])
            polygon.append((last[0]+t*(point[0]-last[0]), last[1]+t*(point[1]-last[1]), 0.))
        if point[2] > 0:
            polygon.append(point)
        last = point
    if len(polygon) < 3:
        return
    face = []
    for x,y,depth in polygon:
        key = (round(x,4),round(y,4))
        if key not in ids:
            ids[key] = len(vertices)
            vertices.append((x,y,level))
            deep = min(1.,depth/4)
            glancing = min(1.,max(0.,(-y+x*.35-35)/180))
            colours.append((.105+.025*glancing-.029*deep, .149+.055*glancing,
                            .143+.074*glancing+.012*deep, 1.))
        face.append(ids[key])
    if len(set(face)) == len(face):
        faces.append(face)


xs = range(-164,229,8)
ys = range(-262,-5,8)
grid = {(x,y):sample(x,y) for x in xs for y in ys}
for x in xs[:-1]:
    for y in ys[:-1]:
        if x < 28 and y >= -46:
            continue
        a,b,c,d = (grid[p] for p in [(x,y),(x+8,y),(x+8,y+8),(x,y+8)])
        water_face((a,b,c))
        water_face((a,c,d))
water = mesh('Reservoir_water', vertices, faces, surface('Reservoir colour',(1,1,1)))
attr = water.data.color_attributes.new(name='Water depth tint', type='BYTE_COLOR', domain='POINT')
for target, colour in zip(attr.data, colours):
    target.color = colour
water.data.color_attributes.active_color = attr
water_mat = water.data.materials[0]
colour_node = water_mat.node_tree.nodes.new('ShaderNodeVertexColor')
colour_node.layer_name = attr.name
water_shader = next(n for n in water_mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
water_mat.node_tree.links.new(colour_node.outputs['Color'], water_shader.inputs['Base Color'])

# Bake the authored mountains, opposite bank and tree crowns together. The
# sky stays transparent, so the live sky, mist and weather still show through.
for ob in source.objects:
    ob.hide_render = not (ob == bed or ob.name == 'Daylight' or ob.name.startswith(('对岸 ·','水源山脊')))
# The survey stops at a rectangular boundary. Ease its exposed ends below the
# waterline for the panorama and reseat the trees on that temporary shoreline.
def shore_height(x, y, z):
    inner = max(x-68, -101-x, -148-y)
    outer = min(x+171,236-x,7-y,y+271)
    t = max(0., min(1.,inner/24,outer/18))
    return min(z,level-1.)+max(0.,z-level+1.)*t*t*(3.-2.*t)


for v in bed.data.vertices:
    v.co.z = shore_height(*v.co)
bed.data.update()
for ob in source.objects:
    if ob.name.startswith('对岸 ·'):
        x,y,z = ob.location
        ground = surveys[1].ray_cast((x,y,120),(0,0,-1))[0]
        if ground is not None:
            adjusted = shore_height(x,y,ground.z)
            ob.location.z += adjusted-ground.z
            if adjusted < level+.1:
                ob.hide_render = True
bm = bmesh.new()
bm.from_mesh(bed.data)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if -101 < f.calc_center_median().x < 68
                           and f.calc_center_median().y > -148], context='FACES')
# Keep a slight skirt below the waterline for parallax across the courtyard.
bmesh.ops.bisect_plane(bm, geom=list(bm.verts)+list(bm.edges)+list(bm.faces),
                       plane_co=(0,0,level-.8), plane_no=(0,0,1), clear_inner=True)
bm.to_mesh(bed.data)
bm.free()
# A narrow band of static water also fills gaps below the opposite bank when
# it is seen from the upstairs window. The live foreground meets it at depth.
far_water = mesh('Panorama water', [(-400,-400,level),(400,-400,level),(400,400,level),(-400,400,level)],
                 [(0,1,2,3)], surface('Background water',(.078,.141,.155)))
source.collection.objects.link(far_water)
export.collection.objects.unlink(far_water)
camera = bpy.data.objects.new('Courtyard panorama', bpy.data.cameras.new('Courtyard panorama'))
source.collection.objects.link(camera)
source.camera = camera
camera.data.type = 'PANO'
camera.data.panorama_type = 'EQUIRECTANGULAR'
low, high = radians(-5), radians(24)
left, right = radians(75), radians(250)
camera.data.latitude_min, camera.data.latitude_max = low,high
camera.data.longitude_min, camera.data.longitude_max = -(right-left)/2,(right-left)/2
camera.data.clip_end = 1200
camera.location = (0,-7,3.5)
camera.rotation_euler = (pi/2,0,-(left+right)/2)
temp = TemporaryDirectory()
source.render.engine = 'CYCLES'
source.cycles.samples = 12
source.cycles.use_denoising = True
source.render.film_transparent = True
source.render.resolution_x, source.render.resolution_y = 1536,256
source.render.resolution_percentage = 100
source.render.image_settings.file_format = 'PNG'
source.render.image_settings.color_mode = 'RGBA'
source.render.filepath = str(Path(temp.name)/'reservoir-skyline.png')
bpy.ops.render.render(write_still=True,scene=source.name)

material = surface('Baked opposite shore',(1,1,1))
shader = next(n for n in material.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
texture = material.node_tree.nodes.new('ShaderNodeTexImage')
texture.image = bpy.data.images.load(source.render.filepath)
material.node_tree.links.new(texture.outputs['Color'],shader.inputs['Base Color'])
material.node_tree.links.new(texture.outputs['Alpha'],shader.inputs['Alpha'])
vertices, faces, uvs = [], [], []
segments = 48
for i in range(segments+1):
    azimuth = left+(right-left)*i/segments
    dx,dy = sin(azimuth),cos(azimuth)
    # A single radius keeps the strip convex from every public viewpoint.
    radius = 185
    # The two landward ends fall back behind the real woodland.
    edge = min(1.,i/3,(segments-i)/3)
    for elevation,v in [(low,0.),(high,1.)]:
        z = camera.location.z+radius*tan(elevation)
        vertices.append((camera.location.x+radius*dx,camera.location.y+radius*dy,
                         level+(z-level)*edge))
        uvs.append((i/segments,v))
    if i:
        k=2*i
        faces.append((k-2,k,k+1,k-1))
skyline = mesh('Reservoir_skyline',vertices,faces,material)
uvmap = skyline.data.uv_layers.new(name='Horizon')
for loop in skyline.data.loops:
    uvmap.data[loop.index].uv = uvs[loop.vertex_index]

bpy.context.window.scene = export
target = Path(__file__).resolve().parents[1] / 'public/models/house-landscape.glb'
bpy.ops.export_scene.gltf(filepath=str(target), use_active_scene=True, export_animations=False, export_extras=True,
    export_cameras=False, export_lights=False, export_image_format='WEBP', export_image_quality=83,
    export_all_vertex_colors=False, export_meshopt_compression_enable=True,
    export_meshopt_extension='EXT_meshopt_compression')
