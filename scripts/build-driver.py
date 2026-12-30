"""Builds models/driver.glb and src/driver-rig.js: the person who walks up and drives the car.

The body, suit, shoes, eyes and brows are MakeHuman's CC0 assets (makehumancommunity.org), shaped, dressed,
recoloured, rigged to this project's 15-joint skeleton and packed into one file. Needs numpy and Pillow.

    python3 scripts/build-driver.py BASE_DIR ASSETS_DIR

BASE_DIR holds base.obj, default.mhskel, default_weights.mhw, high-poly.obj/.mhclo, brown_eye.png and the
*.target files listed in SHAPE. ASSETS_DIR is the unpacked makehuman_system_assets_cc0.zip.
"""
import io
import hashlib
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

BASE, ASSETS = Path(sys.argv[1]), Path(sys.argv[2])
ROOT = Path(__file__).resolve().parent.parent
HEIGHT = 1.79  # metres, soles to crown (before hair)

# Shape files and how strongly each is applied.
SHAPE = {
    'caucasian-male-young': 0.8, 'asian-male-young': 0.2, 'universal-male-young-averagemuscle-averageweight': 0.55,
    'universal-male-young-averagemuscle-minweight': 0.5, 'mouth-corner-puller': 0.38,
    'head-round': 0.38, 'head-fat-incr': 0.06, 'l-cheek-volume-incr': 0.14, 'r-cheek-volume-incr': 0.14,
    'nose-width3-incr': 0.55, 'nose-point-width-incr': 0.5, 'nose-nostrils-width-incr': 0.4,
    'mouth-upperlip-volume-incr': 0.6, 'mouth-lowerlip-volume-incr': 0.6, 'mouth-upperlip-height-incr': 0.45, 'mouth-lowerlip-height-incr': 0.4,
    'eyebrows-trans-down': 0.25, 'l-ear-scale-incr': 0.2, 'r-ear-scale-incr': 0.2, 'l-ear-wing-incr': 0.3, 'r-ear-wing-incr': 0.3,
}
BLAZER_BLACK = np.array([0.011, 0.011, 0.0125])  # linear
TROUSERS = np.array([0.8, 0.82, 0.88])  # multiplies the blazer's black
SKIN_TONE = np.array([0.44, 0.28, 0.195])  # linear; the source skin is shifted so its median lands here
IRIS_DARKEN = np.array([0.42, 0.4, 0.42])
BROW_THICKEN = 5  # texture pixels
FINGER_CURL = {1: 0.42, 2: 0.55, 3: 0.4}
THUMB_CURL = {1: 0.0, 2: 0.18, 3: 0.3}
CURL_COUNT = 620


# ───────────────────────── reading MakeHuman files ─────────────────────────

def read_obj(path):
    points, uvs, faces, groups, group = [], [], [], [], ''
    for line in open(path):
        s = line.split()
        if not s:
            continue
        if s[0] == 'v':
            points.append([float(x) for x in s[1:4]])
        elif s[0] == 'vt':
            uvs.append([float(x) for x in s[1:3]])
        elif s[0] == 'g':
            group = s[1]
        elif s[0] == 'f':
            faces.append([tuple(int(x) - 1 for x in c.split('/')[:2]) for c in s[1:]])
            groups.append(group)
    return np.array(points), np.array(uvs), faces, groups


def apply_target(points, name, amount):
    for line in open(BASE / f'{name}.target'):
        s = line.split()
        if len(s) == 4 and not s[0].startswith('#'):
            points[int(s[0])] += amount * np.array([float(x) for x in s[1:]])


def number_ranges(words):
    out, i = [], 0
    while i < len(words):
        if i + 2 < len(words) and words[i + 1] == '-':
            out += range(int(words[i]), int(words[i + 2]) + 1)
            i += 3
        else:
            out.append(int(words[i]))
            i += 1
    return out


def read_clothes(path):
    """Each garment vertex as three body vertices, their weights and an offset, plus body vertices it hides."""
    refs, weights, offsets, scales, hidden = [], [], [], {}, []
    section = None
    for line in open(path):
        s = line.split()
        if not s or s[0].startswith('#'):
            continue
        if s[0] in ('x_scale', 'y_scale', 'z_scale'):
            scales['xyz'.index(s[0][0])] = (int(s[1]), int(s[2]), float(s[3]))
        elif s[0] in ('verts', 'delete_verts'):
            section = s[0]
        elif not s[0].isdigit():
            section = None
        elif section == 'verts' and len(s) == 1:
            refs.append([int(s[0])] * 3)
            weights.append([1, 0, 0])
            offsets.append([0, 0, 0])
        elif section == 'verts':
            refs.append([int(x) for x in s[:3]])
            weights.append([float(x) for x in s[3:6]])
            offsets.append([float(x) for x in s[6:9]])
        elif section == 'delete_verts':
            hidden += number_ranges(s)
    return np.array(refs), np.array(weights), np.array(offsets), scales, set(hidden)


body, body_uv, body_faces, body_groups = read_obj(BASE / 'base.obj')
for target, strength in SHAPE.items():
    apply_target(body, target, strength)


def dress(folder, name):
    _, uv, faces, _ = read_obj(Path(folder) / f'{name}.obj')
    refs, w, offsets, scales, hidden = read_clothes(Path(folder) / f'{name}.mhclo')
    scale = np.array([abs(body[a][k] - body[b][k]) / d for k, (a, b, d) in sorted(scales.items())]) if scales else np.ones(3)
    points = (body[refs] * w[:, :, None]).sum(1) + offsets * scale
    return {'points': points, 'uv': uv, 'faces': faces, 'refs': refs, 'w': np.clip(w, 0, None), 'hidden': hidden}


# ───────────────────────── skeleton ─────────────────────────

skeleton = json.load(open(BASE / 'default.mhskel'))
bone_weights = json.load(open(BASE / 'default_weights.mhw'))['weights']

JOINTS = ['pelvis', 'torso', 'head', 'shoulderL', 'elbowL', 'handL', 'shoulderR', 'elbowR', 'handR',
          'hipL', 'kneeL', 'footL', 'hipR', 'kneeR', 'footR']
INDEX = {name: i for i, name in enumerate(JOINTS)}
SPINE = {
    'root': {'pelvis': 1}, 'pelvis': {'pelvis': 1}, 'spine05': {'pelvis': 0.6, 'torso': 0.4}, 'spine04': {'torso': 1}, 'spine03': {'torso': 1},
    'spine02': {'torso': 1}, 'spine01': {'torso': 1}, 'breast': {'torso': 1}, 'clavicle': {'torso': 1},
    'neck01': {'torso': 0.7, 'head': 0.3}, 'neck02': {'torso': 0.35, 'head': 0.65},
}
LIMBS = (('upperarm', 'shoulder'), ('lowerarm', 'elbow'), ('wrist', 'hand'), ('finger', 'hand'), ('metacarpal', 'hand'),
         ('upperleg', 'hip'), ('lowerleg', 'knee'), ('foot', 'foot'), ('toe', 'foot'))


def joint(bone):
    return body[skeleton['joints'][f'{bone}____head']].mean(0)


def share_of(bone):
    """How much of a MakeHuman bone's influence goes to each of this project's joints."""
    side = bone[-1] if bone[-2:] in ('.L', '.R') else ''
    stem = bone[:-2] if side else bone
    if stem in SPINE:
        return SPINE[stem]
    if stem == 'shoulder01':
        return {'torso': 0.75, f'shoulder{side}': 0.25}
    for prefix, target in LIMBS:
        if stem.startswith(prefix):
            return {f'{target}{side}': 1}
    return {'head': 1}  # neck03, the skull and every face bone


influence = np.zeros((len(body), len(JOINTS)))
for bone, pairs in bone_weights.items():
    for target, part in share_of(bone).items():
        for vertex, w in pairs:
            influence[vertex, INDEX[target]] += w * part
influence /= np.maximum(influence.sum(1, keepdims=True), 1e-9)


def rotation(axis, angle):
    x, y, z = axis / np.linalg.norm(axis)
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + np.sin(angle) * k + (1 - np.cos(angle)) * (k @ k)


def curl_finger(finger, side, axis, curls):
    """Bend one finger at its three joints, carrying the outer joints along."""
    turn, shift, moved = np.eye(3), np.zeros(3), {}
    for k, angle in curls.items():
        step = rotation(axis, angle)
        pivot = turn @ joint(f'finger{finger}-{k}.{side}') + shift
        shift = step @ (shift - pivot) + pivot
        turn = step @ turn
        for vertex, w in bone_weights.get(f'finger{finger}-{k}.{side}', []):
            moved[vertex] = moved.get(vertex, 0) + w * (turn @ body[vertex] + shift - body[vertex])
    return moved


def relax_hands():
    """Curl the straight, spread fingers of the source pose into relaxed hands."""
    for side in ('L', 'R'):
        across = joint(f'finger5-1.{side}') - joint(f'finger2-1.{side}')
        along = joint(f'finger3-3.{side}') - joint(f'finger3-1.{side}')
        # Bend toward the palm: the way that carries the fingertips down in the source pose.
        axis = across if np.cross(across, along)[1] < 0 else -across
        moves = [curl_finger(f, side, axis, FINGER_CURL) for f in range(2, 6)]
        moves.append(curl_finger(1, side, axis, THUMB_CURL))
        for moved in moves:
            for vertex, delta in moved.items():
                body[vertex] += delta


anchors = {
    'torso': joint('spine04'), 'head': joint('neck03'),
    **{f'{ours}{s}': joint(f'{theirs}.{s}') for s in 'LR' for ours, theirs in (
        ('shoulder', 'upperarm01'), ('elbow', 'lowerarm01'), ('hand', 'wrist'), ('hip', 'upperleg01'), ('knee', 'lowerleg01'), ('foot', 'foot'))},
}
relax_hands()

suit = dress(ASSETS / 'clothes/male_elegantsuit01', 'male_elegantsuit01')
shoes = dress(ASSETS / 'clothes/shoes04', 'shoes04')
eyes = dress(BASE, 'high-poly')
brows = dress(ASSETS / 'eyebrows/eyebrow012', 'eyebrow012')
lashes = dress(ASSETS / 'eyelashes/eyelashes01', 'eyelashes01')

own_faces = [f for f, g in zip(body_faces, body_groups) if g == 'body']
own_points = np.unique([c[0] for f in own_faces for c in f])
ground = shoes['points'][:, 1].min()
unit = HEIGHT / (body[own_points][:, 1].max() - ground)
middle = (anchors['hipL'] + anchors['hipR'])[2] / 2


def metres(p):
    return (np.asarray(p) - [0, ground, middle]) * unit


anchors = {name: metres(p) for name, p in anchors.items()}
anchors['pelvis'] = np.array([0, (anchors['hipL'] + anchors['hipR'])[1] / 2 + 0.02, 0])
anchors['torso'][0] = anchors['head'][0] = 0


def limb_frame(a, b):
    """Rotation taking a limb that hangs straight down (0, -1, 0) to its direction in the source pose."""
    down = np.array([0, -1.0, 0])
    direction = (anchors[b] - anchors[a]) / np.linalg.norm(anchors[b] - anchors[a])
    return rotation(np.cross(down, direction), np.arccos(np.clip(down @ direction, -1, 1)))


frames = {name: np.eye(3) for name in JOINTS}
for s in 'LR':
    frames[f'shoulder{s}'] = limb_frame(f'shoulder{s}', f'elbow{s}')
    frames[f'elbow{s}'] = frames[f'hand{s}'] = limb_frame(f'elbow{s}', f'hand{s}')
    frames[f'hip{s}'] = limb_frame(f'hip{s}', f'knee{s}')
    frames[f'knee{s}'] = limb_frame(f'knee{s}', f'foot{s}')


def length(a, b):
    return float(np.linalg.norm(anchors[a] - anchors[b]))


RIG = {
    'hipHeight': anchors['pelvis'][1], 'hipHalfWidth': anchors['hipL'][0], 'hipDrop': 0.02,
    'thigh': length('hipL', 'kneeL'), 'shin': length('kneeL', 'footL'), 'ankleHeight': anchors['footL'][1],
    'waist': (anchors['torso'] - anchors['pelvis'])[1], 'waistZ': (anchors['torso'] - anchors['pelvis'])[2],
    'shoulderHalfWidth': anchors['shoulderL'][0], 'shoulderHeight': (anchors['shoulderL'] - anchors['torso'])[1],
    'shoulderZ': (anchors['shoulderL'] - anchors['torso'])[2],
    'upperArm': length('shoulderL', 'elbowL'), 'forearm': length('elbowL', 'handL'),
    'neckHeight': (anchors['head'] - anchors['torso'])[1], 'neckZ': (anchors['head'] - anchors['torso'])[2],
}


# ───────────────────────── geometry ─────────────────────────

def normals_of(points, faces):
    out = np.zeros_like(points)
    for f in faces:
        ids = [c[0] for c in f]
        diagonal = points[ids[2]] - points[ids[0]], points[ids[-1]] - points[ids[1]]
        out[ids] += np.cross(*diagonal) if len(ids) == 4 else np.cross(points[ids[1]] - points[ids[0]], points[ids[2]] - points[ids[0]])
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)


def pack(points, uv, faces, weights, normals=None, colour=None):
    """Faces as triangles over unique (point, uv) corners, with the four strongest joints per vertex."""
    normals = normals_of(points, faces) if normals is None else normals
    slots, index = {}, []
    for f in faces:
        ids = [slots.setdefault(c, len(slots)) for c in f]
        for i in range(1, len(ids) - 1):
            index += [ids[0], ids[i], ids[i + 1]]
    v, t = (np.array([c[k] for c in slots]) for k in (0, 1))
    top = np.argsort(-weights[v], axis=1)[:, :4]
    strength = np.take_along_axis(weights[v], top, 1)
    strength = strength / strength.sum(1, keepdims=True)
    part = {
        'POSITION': points[v].astype('<f4'), 'NORMAL': normals[v], 'TEXCOORD_0': np.column_stack([uv[t][:, 0], 1 - uv[t][:, 1]]).astype('<f4'),
        'JOINTS_0': np.where(strength > 0, top, 0).astype('u1'), 'WEIGHTS_0': strength,
    }
    if colour is not None:
        part['COLOR_0'] = colour[v]
    return part, np.array(index, dtype='<u2')


def garment_weights(g):
    w = (influence[g['refs']] * g['w'][:, :, None]).sum(1)
    return w / w.sum(1, keepdims=True)


def uv_islands(faces, count):
    parent = list(range(count))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for f in faces:
        for c in f[1:]:
            parent[find(c[1])] = find(f[0][1])
    return [find(f[0][1]) for f in faces]


def linear(value):
    return np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)


def srgb(value):
    value = np.clip(value, 0, 1)
    return np.where(value <= 0.0031308, value * 12.92, 1.055 * value ** (1 / 2.4) - 0.055)


def load_rgb(path):
    return np.asarray(Image.open(path).convert('RGB'), dtype=float) / 255


body_m = metres(body)
body_normals = normals_of(body_m, own_faces)

# The suit without its shirt, tie and cuffs: he wears a tee under the blazer.
suit_texture = load_rgb(ASSETS / 'clothes/male_elegantsuit01/male_elegantsuit01_diffuse.png')
islands = uv_islands(suit['faces'], len(suit['uv']))
brightness = {}
for island, f in zip(islands, suit['faces']):
    for c in f:
        u, v = np.clip(suit['uv'][c[1]], 0, 0.999)
        brightness.setdefault(island, []).append(suit_texture[int((1 - v) * 2047), int(u * 2047)].mean())
linen = {k for k, values in brightness.items() if np.mean(values) > 0.4}
suit_faces = [f for f, k in zip(suit['faces'], islands) if k not in linen]

# Jacket and trousers share the texture; the trousers are the pieces that sit low on the body.
suit_colour, suit_height = np.ones((len(suit['points']), 3)), {}
for island, f in zip(islands, suit['faces']):
    suit_height.setdefault(island, []).append(metres(suit['points'][[c[0] for c in f]])[:, 1].mean())
for island, f in zip(islands, suit['faces']):
    if np.mean(suit_height[island]) < 0.8 * anchors['pelvis'][1]:
        suit_colour[[c[0] for c in f]] = TROUSERS

hidden = suit['hidden'] | shoes['hidden']
neckline = anchors['head'][1] - 0.074
TEE_BACK = 0.02  # no tee is made behind this: the coat covers it there
COLLAR_HEIGHT = 0.018  # the ribbed band of the crew neck

# The eyes come with a clear cornea shell mapped to a transparent patch; the material's clearcoat does that job.
eye_alpha = np.asarray(Image.open(BASE / 'brown_eye.png').convert('RGBA'))[..., 3]


def is_clear(face):
    u, v = np.mean([eyes['uv'][c[1]] for c in face], axis=0)
    return eye_alpha[int((1 - v) * (eye_alpha.shape[0] - 1)), int(u * (eye_alpha.shape[1] - 1))] < 128


eye_faces = [f for f in eyes['faces'] if not is_clear(f)]


def centre(f):
    return body_m[[c[0] for c in f]].mean(0)


def above_collar(p):
    """Height over the tee's neckline, which dips at the front."""
    return p[1] - (neckline - 0.034 * np.clip(p[2] / 0.06, -0.6, 1))


def is_skin(f):
    p = centre(f)
    if abs(p[0]) > 0.3 and p[1] > 0.5:
        return not all(c[0] in hidden for c in f)
    return abs(p[0]) < 0.2 and above_collar(p) > -0.012


def is_tee(f):
    p = centre(f)
    straddles = min(above_collar(body_m[c[0]]) for c in f) < 0
    return abs(p[0]) < 0.115 and anchors['torso'][1] + 0.03 < p[1] and straddles and p[2] > TEE_BACK


skin_faces = [f for f in own_faces if is_skin(f)]
tee_faces = [f for f in own_faces if is_tee(f)]


def tee_part():
    """The tee: just off the chest where the blazer is open, tucked under it at the sides, cut clean at the top."""
    height = above_collar(body_m.T)
    lift = np.where(height < -0.03, np.interp(np.abs(body_m[:, 0]), [0.045, 0.085], [0.005, -0.014]), np.where(height < -COLLAR_HEIGHT, 0.004, 0.009))
    points, normals, weights = list(body_m + body_normals * lift[:, None]), list(body_normals), list(influence)
    cuts, faces = {}, []

    def cut(a, b):
        """The new vertex where edge a-b crosses the neckline."""
        key = (min(a, b), max(a, b))
        if key not in cuts:
            t = height[key[0]] / (height[key[0]] - height[key[1]])
            for values in (points, normals, weights):
                values.append(values[key[0]] * (1 - t) + values[key[1]] * t)
            cuts[key] = len(points) - 1
        return cuts[key]

    for f in tee_faces:
        ids, kept = [c[0] for c in f], []
        for a, b in zip(ids, ids[1:] + ids[:1]):
            if height[a] <= 0:
                kept.append(a)
            if (height[a] <= 0) != (height[b] <= 0):
                kept.append(cut(a, b))
        if len(kept) > 2:
            faces.append([(v, v) for v in kept])
    points = np.array(points)
    return pack(points, points[:, :2] * 2, faces, np.array(weights), np.array(normals))


# Scalp: where hair grows. Shaded dark so the skin does not show between curls.
eye_points = metres(eyes['points'])
eye_y, eye_z = eye_points[:, 1].mean(), eye_points[:, 2].max()
skull = body_m[own_points][body_m[own_points][:, 1] > eye_y]
head_mid = (skull[:, 2].min() + skull[:, 2].max()) / 2
HAIRLINE = ([-1.2, -0.45, -0.12, 0.05, 0.3, 0.62, 0.85, 1.1], [-0.075, -0.06, 0.012, 0.005, 0.028, 0.046, 0.054, 0.056])


def hairline(p):
    """Metres above the hairline: positive where hair grows."""
    toward_face = (p[2] - head_mid) / (eye_z - head_mid)  # 1 at the eyes, 0 at the ears, negative behind
    return p[1] - eye_y - np.interp(toward_face, *HAIRLINE)


scalp = np.array([np.clip(hairline(p) / 0.014 + 0.5, 0, 1) if p[1] > eye_y - 0.1 and abs(p[0]) < 0.12 else 0 for p in body_m])
skin_colour = 1 - scalp[:, None] * np.array([0.93, 0.92, 0.9])

pale = linear(load_rgb(ASSETS / 'skins/young_caucasian_male2/young_lightskinned_male_diffuse2.png'))
body_texel = np.zeros((len(body_m), 3))
for f in own_faces:
    for point, t in f:
        u, v = np.clip(body_uv[t], 0, 0.999)
        body_texel[point] = pale[int((1 - v) * len(pale)), int(u * len(pale))]
lips = np.clip((body_texel[:, 0] / np.maximum(body_texel[:, 1], 1e-3) - 1.75) / 0.35, 0, 1)
below_nose = np.clip((eye_y - 0.043 - body_m[:, 1]) / 0.012, 0, 1)
above_throat = np.clip((body_m[:, 1] - (eye_y - 0.15)) / 0.03, 0, 1)
beard_line = np.clip((body_m[:, 2] - head_mid + 0.004) / 0.02, 0, 1)
stubble = below_nose * above_throat * beard_line * (1 - lips) * (np.abs(body_m[:, 0]) < 0.12)
skin_colour = skin_colour * (1 - stubble[:, None] * np.array([0.3, 0.26, 0.2]))

eye_front = eye_points[eye_points[:, 0] > 0]
RIG |= dict(zip(('eyeX', 'eyeY', 'eyeZ'), np.array([eye_front[:, 0].mean(), eye_y, eye_z]) - anchors['head']))
RIG['templeX'] = np.abs(body_m[own_points][np.abs(body_m[own_points][:, 1:] - [eye_y, head_mid + 0.02]).max(1) < 0.012][:, 0]).max()

parts = {
    'skin': pack(body_m, body_uv, skin_faces, influence, body_normals, skin_colour),
    'tee': tee_part(),
    'suit': pack(metres(suit['points']), suit['uv'], suit_faces, garment_weights(suit), None, suit_colour),
    'shoes': pack(metres(shoes['points']), shoes['uv'], shoes['faces'], garment_weights(shoes)),
}
for name, g in (('eyes', eyes | {'faces': eye_faces}), ('brows', brows), ('lashes', lashes)):
    on_head = np.zeros((len(g['points']), len(JOINTS)))
    on_head[:, INDEX['head']] = 1
    parts[name] = pack(metres(g['points']), g['uv'], g['faces'], on_head)


def curl_roots():
    """Points spread evenly over the scalp, with normals, in the head joint's frame."""
    rng = np.random.default_rng(11)
    corners = [[f[a][0], f[b][0], f[c][0]] for f in skin_faces for a, b, c in ((0, 1, 2), (0, 2, -1))]
    tris = np.array([t for t in corners if scalp[t].min() > 0.4])
    area = np.linalg.norm(np.cross(body_m[tris[:, 1]] - body_m[tris[:, 0]], body_m[tris[:, 2]] - body_m[tris[:, 0]]), axis=1)
    picked = tris[rng.choice(len(tris), 9000, p=area / area.sum())]
    mix = rng.dirichlet([1, 1, 1], 9000)
    points = (body_m[picked] * mix[:, :, None]).sum(1)
    normals = (body_normals[picked] * mix[:, :, None]).sum(1)
    chosen, gap = [0], np.full(len(points), 9.0)
    while len(chosen) < CURL_COUNT:  # farthest-point sampling
        gap = np.minimum(gap, np.linalg.norm(points - points[chosen[-1]], axis=1))
        chosen.append(int(gap.argmax()))
    normals = normals[chosen] / np.linalg.norm(normals[chosen], axis=1, keepdims=True)
    return points[chosen] - anchors['head'], normals


roots, root_normals = curl_roots()


# ───────────────────────── textures ─────────────────────────

def jpeg(rgb, size, quality=86):
    out = io.BytesIO()
    Image.fromarray((srgb(rgb) * 255).round().astype('u1')).resize((size, size), Image.LANCZOS).save(out, 'JPEG', quality=quality)
    return out.getvalue(), 'image/jpeg'


def cutout(path, size, thicken=1):
    out = io.BytesIO()
    image = Image.open(path).convert('RGBA').resize((size, size), Image.LANCZOS)
    dark = Image.merge('RGBA', [*[Image.new('L', image.size, v) for v in (22, 16, 13)], image.getchannel('A').filter(ImageFilter.MaxFilter(thicken)).filter(ImageFilter.GaussianBlur(0.6)).point(lambda a: min(255, int(a * 1.45)))])
    dark.save(out, 'PNG', optimize=True)
    return out.getvalue(), 'image/png'


skin_shift = SKIN_TONE / np.median(body_texel[body_texel.sum(1) > 0], axis=0)
eye_texture = linear(load_rgb(BASE / 'brown_eye.png'))
eye_saturation = 1 - eye_texture.min(2) / np.maximum(eye_texture.max(2), 1e-4)
iris = np.clip((eye_saturation - 0.45) / 0.2, 0, 1)[..., None]
grey = suit_texture.mean(2)
cloth_detail = np.clip(grey / np.median(grey), 0.25, 2.2)[..., None] ** 1.3
TEXTURES = {
    'skin': jpeg(np.clip(pale * skin_shift, 0, 0.9), 2048, 84),
    'suit': jpeg(BLAZER_BLACK * cloth_detail, 1024),
    'shoes': jpeg(linear(load_rgb(ASSETS / 'clothes/shoes04/shoes04_diffuse.png')), 512),
    'eyes': jpeg(eye_texture * (0.9 * (1 - iris) + IRIS_DARKEN * iris), 512, 90),
    'brows': cutout(ASSETS / 'eyebrows/eyebrow012/eyebrow012.png', 256, BROW_THICKEN),
    'lashes': cutout(ASSETS / 'eyelashes/eyelashes01/eyelashes01.png', 256),
}

# ───────────────────────── writing the GLB ─────────────────────────

blob, views, accessors = bytearray(), [], []
COMPONENT = {'f4': 5126, 'u1': 5121, 'u2': 5123, 'i1': 5120}
SHAPES = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4'}


def add_view(data, target=None):
    while len(blob) % 4:
        blob.append(0)
    views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data), **({'target': target} if target else {})})
    blob.extend(data)
    return len(views) - 1


def add_accessor(array, target=None, normalized=False):
    kind = array.dtype.str[1:]
    wide = 1 if array.ndim == 1 else array.shape[1]
    entry = {'bufferView': add_view(np.ascontiguousarray(array).tobytes(), target), 'componentType': COMPONENT[kind], 'count': len(array), 'type': SHAPES[wide]}
    if normalized:
        entry['normalized'] = True
    if kind == 'f4' and wide == 3:
        entry |= {'min': array.min(0).tolist(), 'max': array.max(0).tolist()}
    accessors.append(entry)
    return len(accessors) - 1


def add_attribute(key, array):
    """Store an attribute in the smallest form that still looks right."""
    if key == 'WEIGHTS_0':
        whole = np.round(array * 255).astype(int)
        whole[:, 0] += 255 - whole.sum(1)
        return add_accessor(whole.astype('u1'), 34962, True)
    if key == 'COLOR_0':
        return add_accessor(np.round(np.column_stack([array, np.ones(len(array))]).clip(0, 1) * 255).astype('u1'), 34962, True)
    if key == 'NORMAL':
        accessor = add_accessor(np.column_stack([np.round(array * 127), np.zeros(len(array))]).astype('i1'), 34962, True)
        accessors[accessor]['type'] = 'VEC3'
        views[accessors[accessor]['bufferView']]['byteStride'] = 4
        return accessor
    return add_accessor(array, 34962)


images, textures, materials, primitives = [], [], [], []
for name, (attributes, index) in parts.items():
    material = {'name': name}
    if name in TEXTURES:
        data, mime = TEXTURES[name]
        images.append({'bufferView': add_view(data), 'mimeType': mime})
        textures.append({'source': len(images) - 1})
        material['pbrMetallicRoughness'] = {'baseColorTexture': {'index': len(textures) - 1}}
    materials.append(material)
    primitives.append({
        'attributes': {key: add_attribute(key, array) for key, array in attributes.items()},
        'indices': add_accessor(index, 34963), 'material': len(materials) - 1,
    })
scalp_mesh = {'name': 'scalp', 'primitives': [{'mode': 0, 'attributes': {
    'POSITION': add_accessor(roots.astype('<f4')), 'NORMAL': add_accessor(root_normals.astype('<f4'))}}]}

inverse_binds = []
for name in JOINTS:
    m = np.eye(4)
    m[:3, :3] = frames[name].T
    m[:3, 3] = -frames[name].T @ anchors[name]
    inverse_binds.append(m.T.reshape(-1))

r = RIG
places = {'pelvis': [0, r['hipHeight'], 0], 'torso': [0, r['waist'], r['waistZ']], 'head': [0, r['neckHeight'], r['neckZ']]}
parents = {'torso': 'pelvis', 'head': 'torso'}
for s, x in (('L', 1), ('R', -1)):
    places |= {
        f'shoulder{s}': [x * r['shoulderHalfWidth'], r['shoulderHeight'], r['shoulderZ']], f'elbow{s}': [0, -r['upperArm'], 0], f'hand{s}': [0, -r['forearm'], 0],
        f'hip{s}': [x * r['hipHalfWidth'], -r['hipDrop'], 0], f'knee{s}': [0, -r['thigh'], 0], f'foot{s}': [0, -r['shin'], 0],
    }
    parents |= {f'shoulder{s}': 'torso', f'elbow{s}': f'shoulder{s}', f'hand{s}': f'elbow{s}', f'hip{s}': 'pelvis', f'knee{s}': f'hip{s}', f'foot{s}': f'knee{s}'}
nodes = [{'name': n, 'translation': [float(x) for x in places[n]]} for n in JOINTS]
for name, parent in parents.items():
    nodes[INDEX[parent]].setdefault('children', []).append(INDEX[name])
nodes += [{'name': 'person', 'mesh': 0, 'skin': 0}, {'name': 'scalp', 'mesh': 1}]

document = {
    'asset': {'version': '2.0', 'generator': 'scripts/build-driver.py', 'copyright': 'CC0. Base assets: MakeHuman (makehumancommunity.org)'},
    'extensionsUsed': ['KHR_mesh_quantization'], 'extensionsRequired': ['KHR_mesh_quantization'],
    'scene': 0, 'scenes': [{'nodes': [0, len(JOINTS), len(JOINTS) + 1]}], 'nodes': nodes,
    'meshes': [{'name': 'person', 'primitives': primitives}, scalp_mesh],
    'skins': [{'joints': list(range(len(JOINTS))), 'skeleton': 0, 'inverseBindMatrices': add_accessor(np.array(inverse_binds, dtype='<f4'))}],
    'materials': materials, 'textures': textures, 'images': images, 'accessors': accessors, 'bufferViews': views,
}
while len(blob) % 4:
    blob.append(0)
document['buffers'] = [{'byteLength': len(blob)}]
text = json.dumps(document, separators=(',', ':')).encode()
text += b' ' * (-len(text) % 4)
(ROOT / 'models').mkdir(exist_ok=True)
with open(ROOT / 'models/driver.glb', 'wb') as out:
    out.write(struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(text) + 8 + len(blob)))
    out.write(struct.pack('<I4s', len(text), b'JSON') + text + struct.pack('<I4s', len(blob), b'BIN\0') + blob)

version = hashlib.sha256((ROOT / 'models/driver.glb').read_bytes()).hexdigest()[:10]
constants = '\n'.join(f'  {key}: {value:.4f},' for key, value in RIG.items())
(ROOT / 'src/driver-rig.js').write_text(
    '// Written by scripts/build-driver.py, which also bakes models/driver.glb to match. Metres.\n'
    '// Standing, the pelvis joint is `hipHeight` above the ground; limbs hang straight down from their joints.\n'
    '// Eyes and temples are measured from the head joint, so the glasses fit the face.\n'
    f"export const MODEL_VERSION = '{version}'; // in the model's address, so a new one is never mixed with an old rig\n"
    f'export const BODY = Object.freeze({{\n{constants}\n}});\n')
print({k: (len(p['POSITION']), len(i) // 3) for k, (p, i) in parts.items()}, 'glb KB', (ROOT / 'models/driver.glb').stat().st_size // 1024)
print(constants)
