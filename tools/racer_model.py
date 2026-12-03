# The racing-driver avatar and your own VR hands, from "Racer Bike/Car" by Subhash5922j (Sketchfab, CC BY 4.0).
# Nothing is simplified: every triangle and the full 1024 px textures are kept.
#  - public/models/driver/driver.glb: the whole driver, re-skinned from its 66 Mixamo bones to the 15 bones
#    driver.js poses (pelvis, chest, head, and upper arm / forearm / hand / thigh / shin / foot per side; each
#    finger goes with its hand). Joint positions in asset.extras. Same format as before, so nothing else changes.
#  - public/models/driver/hands.glb: the two hands (and a few centimetres of glove cuff) with all their finger
#    bones (hand + three per finger), for your hands in VR. The app bends the fingers to follow your tracked
#    fingers, or a controller's worked-out grip. Vertices are in the rest pose with identity bind matrices; the
#    rest positions of WebXR's 25 hand joints go in asset.extras.
#  - Turned to face -z and scaled to 1.8 m tall, feet on the floor. Textures turned to greys (each pixel's
#    brightness) so each person's colour tints them, plus the normal map.
# usage: python3 tools/racer_model.py racer_bikecar.glb public/models/driver
import json, struct, sys, io, os
import numpy as np
from PIL import Image

src, outdir = sys.argv[1], sys.argv[2]; HEIGHT = 1.8
b = open(src, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B = b[20 + L + 8:]
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]
    dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[a['componentType']]; n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
    st = bv.get('byteStride'); off = bv.get('byteOffset', 0) + a.get('byteOffset', 0); isz = np.dtype(dt).itemsize
    if st and st != n * isz:
        raw = np.frombuffer(B, np.uint8, st * a['count'], off).reshape(a['count'], st)[:, :n * isz]; return np.frombuffer(raw.tobytes(), dt).reshape(-1, n)
    return np.frombuffer(B, dt, a['count'] * n, off).reshape(-1, n)
def image(i):
    bv = j['bufferViews'][j['images'][i]['bufferView']]; o = bv.get('byteOffset', 0); return Image.open(io.BytesIO(B[o:o + bv['byteLength']]))
prim = j['meshes'][0]['primitives'][0]; A = prim['attributes']
P = acc(A['POSITION']).astype(float); N = acc(A['NORMAL']).astype(float); UV = acc(A['TEXCOORD_0']).astype(np.float32)
I = acc(prim['indices']).reshape(-1, 3).astype(np.int64); JN = acc(A['JOINTS_0']).astype(int); WT = acc(A['WEIGHTS_0']).astype(float)
skin = j['skins'][0]; names = [j['nodes'][i]['name'].split(':')[-1].rsplit('_', 1)[0] for i in skin['joints']]
IBM = acc(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
BW = np.zeros_like(IBM); ok = np.abs(np.linalg.det(IBM)) > 1e-9; BW[ok] = np.linalg.inv(IBM[ok])
ok &= np.linalg.norm(BW[:, :3, 3], axis=1) > 1e-6 # end joints come with an identity bind matrix
for k, ni in enumerate(skin['joints']): # end joints have no bind matrix: put them at their offset from the parent
    if ok[k]: continue
    par = next((pk for pk, pi in enumerate(skin['joints']) if ni in j['nodes'][pi].get('children', [])), None)
    if par is None: BW[k] = np.eye(4); continue # the root: unused
    BW[k] = BW[par].copy(); BW[k][:3, 3] = (BW[par] @ np.r_[j['nodes'][ni].get('translation', [0, 0, 0]), 1])[:3]
JP = BW[:, :3, 3]
jp = lambda n: JP[names.index(n)]

# into the app's frame: metres, 1.8 m tall, feet at y = 0, facing -z (a half turn: the model faces +z)
lo, hi = P.min(0), P.max(0); S = HEIGHT / (hi[1] - lo[1])
def to_app(Q): Q = (np.asarray(Q, float) - np.array([0, lo[1], 0])) * S; return np.c_[-Q[..., 0], Q[..., 1], -Q[..., 2]] if Q.ndim > 1 else np.array([-Q[0], Q[1], -Q[2]])
P = to_app(P); N = np.c_[-N[:, 0], N[:, 1], -N[:, 2]]; JP = to_app(JP)
side = {'R': 'Right', 'L': 'Left'} # after the half turn, the character's right hand is at +x
assert jp('RightHand')[0] > 0, 'sides are swapped'

# ---------------- driver.glb: 15 bones ----------------
BONES = ['pelvis', 'chest', 'head', 'upperL', 'foreL', 'handL', 'upperR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR']
def bone_of(n):
    if n in ('Hips', 'Spine'): return 'pelvis'
    if n in ('Spine1', 'Spine2', 'Neck', 'LeftShoulder', 'RightShoulder'): return 'chest'
    if n.startswith('Head'): return 'head'
    for k, s in side.items():
        if n == s + 'Arm': return 'upper' + k
        if n == s + 'ForeArm': return 'fore' + k
        if n.startswith(s + 'Hand'): return 'hand' + k
        if n == s + 'UpLeg': return 'thigh' + k
        if n == s + 'Leg': return 'shin' + k
        if n.startswith(s + 'Foot') or n.startswith(s + 'Toe'): return 'foot' + k
    return 'pelvis'
MAP = np.array([BONES.index(bone_of(n)) for n in names])
def remap(JN, WT, mapping, nb):
    acc_w = np.zeros((len(JN), nb))
    for c in range(4): np.add.at(acc_w, (np.arange(len(JN)), mapping[JN[:, c]]), WT[:, c])
    o = np.argsort(-acc_w, 1)[:, :4]; w = np.take_along_axis(acc_w, o, 1); w /= w.sum(1, keepdims=True) + 1e-12
    return o.astype(np.uint8), w.astype(np.float32)
J15, W15 = remap(JN, WT, MAP, len(BONES))
JT = {}
for k, s in side.items():
    JT['sh' + k] = jp(s + 'Arm'); JT['el' + k] = jp(s + 'ForeArm'); JT['wr' + k] = jp(s + 'Hand'); JT['hand' + k] = jp(s + 'HandMiddle4')
    JT['hip' + k] = jp(s + 'UpLeg'); JT['kn' + k] = jp(s + 'Leg'); JT['an' + k] = jp(s + 'Foot'); JT['toe' + k] = jp(s + 'Toe_End')
JT['pelvis'] = jp('Hips'); JT['waist'] = jp('Spine1'); JT['neck'] = jp('Neck')
hw = np.zeros(len(P)); 
for c in range(4): hw += np.where(np.array(names)[JN[:, c]] == 'Head', WT[:, c], 0) + np.where(np.array(names)[JN[:, c]] == 'HeadTop_End', WT[:, c], 0)
helm = P[hw > 0.6]
JT['eye'] = np.array([0, helm[:, 1].min() + 0.55 * (helm[:, 1].max() - helm[:, 1].min()), helm[:, 2].min() + 0.35 * (helm[:, 2].max() - helm[:, 2].min())])
for k, v in sorted(JT.items()): print(f'  {k:7s} {np.round(v, 3)}')
SEG = {'pelvis': ('pelvis', 'waist'), 'chest': ('waist', 'neck')}
for k in 'LR':
    SEG.update({'upper' + k: ('sh' + k, 'el' + k), 'fore' + k: ('el' + k, 'wr' + k), 'hand' + k: ('wr' + k, 'hand' + k),
                'thigh' + k: ('hip' + k, 'kn' + k), 'shin' + k: ('kn' + k, 'an' + k), 'foot' + k: ('an' + k, 'toe' + k)})

def light(im): # brightness only, so the person's colour can tint it: the brightest panel goes white
    a = np.asarray(im.convert('RGB'), np.float32) / 255; v = a.max(2); v = np.clip(v / max(np.percentile(v, 98), 0.05), 0, 1)
    return Image.fromarray((np.stack([v, v, v], 2) * 255).astype(np.uint8))
def jpg(im, q=88): bio = io.BytesIO(); im.convert('RGB').save(bio, 'JPEG', quality=q); return bio.getvalue()
DIFF = jpg(light(image(j['textures'][0]['source']))); NORM = jpg(image(j['textures'][2]['source']), 92)

class GLB:
    def __init__(s): s.bin = bytearray(); s.views = []; s.accs = []
    def put(s, data, target=None):
        while len(s.bin) % 4: s.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(s.bin), 'byteLength': len(data)}
        if target: v['target'] = target
        s.views.append(v); s.bin.extend(data); return len(s.views) - 1
    def acc(s, arr, ctype, typ, minmax=False, target=34962):
        a = {'bufferView': s.put(arr.tobytes(), target), 'componentType': ctype, 'count': len(arr), 'type': typ}
        if minmax: a['min'] = arr.min(0).tolist(); a['max'] = arr.max(0).tolist()
        s.accs.append(a); return len(s.accs) - 1
    def images(s): return [{'bufferView': s.put(DIFF), 'mimeType': 'image/jpeg', 'name': 'diffuse'}, {'bufferView': s.put(NORM), 'mimeType': 'image/jpeg', 'name': 'normal'}]
    def write(s, path, g):
        while len(s.bin) % 4: s.bin.append(0)
        g.update({'accessors': s.accs, 'bufferViews': s.views, 'buffers': [{'byteLength': len(s.bin)}]})
        js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
        open(path, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(s.bin)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(s.bin), 0x004E4942) + bytes(s.bin))
        print('written', path, len(s.bin) // 1024, 'KB')
def prim_of(G, P_, N_, UV_, J_, W_, I_):
    big = len(P_) > 65535
    return {'attributes': {'POSITION': G.acc(P_.astype(np.float32), 5126, 'VEC3', minmax=True), 'NORMAL': G.acc(N_.astype(np.float32), 5126, 'VEC3'),
                           'TEXCOORD_0': G.acc(UV_.astype(np.float32), 5126, 'VEC2'), 'JOINTS_0': G.acc(J_, 5121, 'VEC4'), 'WEIGHTS_0': G.acc(W_, 5126, 'VEC4')},
            'indices': G.acc(I_.reshape(-1).astype(np.uint32 if big else np.uint16), 5125 if big else 5123, 'SCALAR', target=34963), 'material': 0}
MAT = [{'name': 'suit', 'doubleSided': True, 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0, 'roughnessFactor': 0.8}, 'normalTexture': {'index': 1}}]
credit = j['asset'].get('extras', {})

G = GLB(); imgs = G.images()
pr = prim_of(G, P, N, UV, J15, W15, I)
extras = {'joints': {k: [round(float(x), 4) for x in v] for k, v in JT.items()}, 'bones': BONES, 'segments': SEG, 'credit': credit}
G.write(os.path.join(outdir, 'driver.glb'), {'asset': {'version': '2.0', 'generator': 'kerbside tools/racer_model.py', 'extras': extras}, 'scene': 0, 'scenes': [{'nodes': [0]}],
        'nodes': [{'name': 'driver', 'mesh': 0}], 'meshes': [{'name': 'driver', 'primitives': [pr]}], 'materials': MAT,
        'textures': [{'source': 0}, {'source': 1}], 'images': imgs})
print('driver', len(I), 'triangles')

# ---------------- hands.glb: hand + 3 bones per finger, per side ----------------
FING = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']
HB = ['hand'] + [f + str(n) for f in FING for n in (1, 2, 3)]
G = GLB(); imgs = G.images(); nodes = []; meshes = []; hex_ = {}
for k, s in side.items():
    def hmap(n):
        if n == s + 'Hand' or n == s + 'ForeArm': return 0
        for f in FING:
            if n.startswith(s + 'Hand' + f): return HB.index(f + str(min(3, int(n[-1]))))
        return -1
    hm = np.array([hmap(n) for n in names])
    handw = np.zeros(len(P)); forew = np.zeros(len(P))
    for c in range(4):
        m = hm[JN[:, c]]; isfore = np.array([n == s + 'ForeArm' for n in names])[JN[:, c]]
        handw += np.where((m >= 0) & ~isfore, WT[:, c], 0); forew += np.where(isfore, WT[:, c], 0)
    wr, el = JT['wr' + k], JT['el' + k]; ax = (el - wr) / np.linalg.norm(el - wr); t = (P - wr) @ ax
    keep = (handw >= 0.5) | ((handw + forew >= 0.5) & (t >= -0.02) & (t <= 0.075)) # the hand, and a short glove cuff
    tri = I[keep[I].all(1)]
    used = np.unique(tri); remap_ = -np.ones(len(P), np.int64); remap_[used] = np.arange(len(used))
    hm2 = np.where(hm < 0, 0, hm) # anything else on these vertices (a little forearm) moves with the hand
    Jh, Wh = remap(JN[used], WT[used], hm2, len(HB))
    pr = prim_of(G, P[used], N[used], UV[used], Jh, Wh, remap_[tri])
    meshes.append({'name': 'hand' + k, 'primitives': [pr]}); nodes.append({'name': 'hand' + k, 'mesh': len(meshes) - 1})
    rest = [jp(s + 'Hand')]
    for f in FING:
        if f != 'Thumb': rest.append(jp(s + 'Hand') + 0.3 * (jp(s + 'Hand' + f + '1') - jp(s + 'Hand'))) # metacarpal: no bone of its own
        rest += [jp(s + 'Hand' + f + str(n)) for n in (1, 2, 3, 4)]
    hex_[k] = {'joints': [[round(float(x), 5) for x in v] for v in rest], 'bones': HB}
    print('hand' + k, len(tri), 'triangles,', len(used), 'vertices')
G.write(os.path.join(outdir, 'hands.glb'), {'asset': {'version': '2.0', 'generator': 'kerbside tools/racer_model.py', 'extras': dict(hex_, credit=credit)}, 'scene': 0,
        'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes, 'meshes': meshes, 'materials': MAT, 'textures': [{'source': 0}, {'source': 1}], 'images': imgs})
