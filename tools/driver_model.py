# The racing-driver avatar: turns "Race Car Driver - Low Poly" (tomkart, Sketchfab, CC BY 4.0) into one skinned mesh
# for the headset (public/models/driver/driver.glb).
#  - The face inside the helmet is dropped (never seen).
#  - Five parts: suit, gloves and helmet keep their textures, turned to light greys (each pixel's brightness, so red
#    and white panels both go light and black stays black), so each person's colour tints them; the HANS collar is
#    baked to vertex colours; the visor and its strip are dark glass.
#  - Scaled to 1.8 m, feet on the floor, turned to face -z like everything else in three.js.
#  - Skinned to 15 bones (pelvis, chest, head, and upper arm / forearm / hand / thigh / shin / foot per side) by
#    distance to each bone, blending smoothly across each joint. The joints are measured from the model's own
#    limb parts (each part's two ends along its length); the rest pose is the model's standing A-pose. The app
#    bends it into whatever pose it needs. Joint positions go in asset.extras.
# usage: python3 tools/driver_model.py driver_src.glb public/models/driver/driver.glb
import json, struct, sys, io, os
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import glove_tex # paints the glove maker's logos out

src, dst = sys.argv[1], sys.argv[2]; HEIGHT = 1.8
b = open(src, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B = b[20 + L + 8:]
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]
    dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[a['componentType']]; n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    st = bv.get('byteStride'); off = bv.get('byteOffset', 0) + a.get('byteOffset', 0); isz = np.dtype(dt).itemsize
    if st and st != n * isz:
        raw = np.frombuffer(B, np.uint8, st * a['count'], off).reshape(a['count'], st)[:, :n * isz]; return np.frombuffer(raw.tobytes(), dt).reshape(-1, n)
    return np.frombuffer(B, dt, a['count'] * n, off).reshape(-1, n)
def node_mat(n):
    if 'matrix' in n: return np.array(n['matrix']).reshape(4, 4).T
    M = np.eye(4)
    if 'scale' in n: M = np.diag(list(n['scale']) + [1]) @ M
    if 'rotation' in n:
        x, y, z, w = n['rotation']; R = np.eye(4)
        R[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
        M = R @ M
    if 'translation' in n: T = np.eye(4); T[:3, 3] = n['translation']; M = T @ M
    return M
images = {}
def image(ti):
    s = j['textures'][ti]['source']
    if s not in images:
        bv = j['bufferViews'][j['images'][s]['bufferView']]; o = bv.get('byteOffset', 0)
        images[s] = Image.open(io.BytesIO(B[o:o + bv['byteLength']])).convert('RGB')
    return images[s]

parts = []
def walk(ni, M, name):
    n = j['nodes'][ni]; W = M @ node_mat(n); nm = n.get('name') or ''
    if not nm.startswith('Object'): name = nm
    if 'mesh' in n:
        for p in j['meshes'][n['mesh']]['primitives']:
            m = j['materials'][p['material']]['name']
            if m == 'RT_DRIVER_Face': continue
            P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
            N = acc(p['attributes']['NORMAL']).astype(float) @ W[:3, :3].T; N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
            parts.append(dict(name=name, mat=m, P=P, N=N, UV=acc(p['attributes']['TEXCOORD_0']).astype(float), I=acc(p['indices']).reshape(-1, 3).astype(np.int64),
                              tex=j['materials'][p['material']]['pbrMetallicRoughness']['baseColorTexture']['index']))
    for c in n.get('children', []): walk(c, W, name)
for r in j['scenes'][j.get('scene', 0)]['nodes']: walk(r, np.eye(4), '')

# into the app's frame: 1.8 m tall, feet at y = 0, centred, facing -z (a half turn about y); side +1 is the right (x > 0)
allP = np.vstack([p['P'] for p in parts]); lo, hi = allP.min(0), allP.max(0); S = HEIGHT / (hi[1] - lo[1])
def to_app(P): Q = (P - np.array([(lo[0] + hi[0]) / 2, lo[1], 0])) * S; return np.c_[-Q[:, 0], Q[:, 1], -Q[:, 2]]
for p in parts: p['P'] = to_app(p['P']); p['N'] = np.c_[-p['N'][:, 0], p['N'][:, 1], -p['N'][:, 2]]

# joints from the limb parts: each part's ends along its main axis (the mean of the 15% of points nearest each end)
def ends(P, up_first=True):
    c = P.mean(0); _, _, V = np.linalg.svd(P - c); ax = V[0]
    if (ax[1] < 0) == up_first: ax = -ax
    t = (P - c) @ ax; k = max(3, len(P) // 7); o = np.argsort(t)
    return P[o[-k:]].mean(0), P[o[:k]].mean(0) # (end along +ax, end along -ax)
def part(name): return np.vstack([p['P'] for p in parts if p['name'] == name])
LIMB = {'R': {'upper': 'DRIVER:polymsh_detached5_10', 'fore': 'DRIVER:polymsh_extracted4_9', 'hand': 'DRIVER:polymsh_extracted5_8',
              'thigh': 'DRIVER:Driver_Body1_19', 'shin': 'DRIVER:polymsh_extracted6_18', 'foot': 'DRIVER:polymsh_extracted7_17'},
        'L': {'upper': 'DRIVER:polymsh_detached1_7', 'fore': 'DRIVER:polymsh_extracted_6', 'hand': 'DRIVER:polymsh_extracted3_5',
              'thigh': 'DRIVER:Driver_Body_16', 'shin': 'DRIVER:polymsh_extracted8_15', 'foot': 'DRIVER:polymsh_extracted9_14'}}
JT = {}
for k, L_ in LIMB.items():
    assert part(L_['upper'])[:, 0].mean() * (1 if k == 'R' else -1) > 0, 'sides are swapped'
    sh, el1 = ends(part(L_['upper'])); el2, wr1 = ends(part(L_['fore'])); wr2, tip = ends(part(L_['hand']))
    JT['sh' + k] = sh; JT['el' + k] = (el1 + el2) / 2; JT['wr' + k] = (wr1 + wr2) / 2; JT['hand' + k] = tip
    hip, kn1 = ends(part(L_['thigh'])); kn2, an1 = ends(part(L_['shin']))
    F = part(L_['foot']); toe = F[np.argsort(F[:, 2])[:max(3, len(F) // 7)]].mean(0) # the front of the foot (towards -z)
    JT['hip' + k] = hip; JT['kn' + k] = (kn1 + kn2) / 2; JT['an' + k] = an1; JT['toe' + k] = toe
for k in 'LR': JT['sh' + k][1] -= 0.03; JT['hip' + k][1] -= 0.02 # just inside the tops of the parts
for k in 'LR': JT['hip' + k][2] = JT['kn' + k][2] # the thigh parts bulge at the front: hips sit above the knees, in line with the body
hips = (JT['hipL'] + JT['hipR']) / 2; shoulders = (JT['shL'] + JT['shR']) / 2
helm = np.vstack([p['P'] for p in parts if p['mat'].startswith('RT_Hel') or p['mat'].startswith('RT_HELMET')])
hips = (JT['hipL'] + JT['hipR']) / 2
JT['pelvis'] = np.array([0, hips[1] + 0.04, hips[2]]); JT['waist'] = np.array([0, hips[1] + 0.3 * (shoulders[1] - hips[1]), (hips[2] + shoulders[2]) / 2])
JT['neck'] = np.array([0, shoulders[1] + 0.03, shoulders[2]])
JT['eye'] = np.array([0, helm[:, 1].min() + 0.55 * (helm[:, 1].max() - helm[:, 1].min()), helm[:, 2].min() + 0.35 * (helm[:, 2].max() - helm[:, 2].min())])
for k, v in sorted(JT.items()): print(f'  {k:7s} {np.round(v, 3)}')

BONES = ['pelvis', 'chest', 'head', 'upperL', 'foreL', 'handL', 'upperR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR']
SEG = {'pelvis': ('pelvis', 'waist'), 'chest': ('waist', 'neck')}
for k in 'LR':
    SEG.update({'upper' + k: ('sh' + k, 'el' + k), 'fore' + k: ('el' + k, 'wr' + k), 'hand' + k: ('wr' + k, 'hand' + k),
                'thigh' + k: ('hip' + k, 'kn' + k), 'shin' + k: ('kn' + k, 'an' + k), 'foot' + k: ('an' + k, 'toe' + k)})
ADJ = {('pelvis', 'chest')} | {(a, b_) for k in 'LR' for a, b_ in [('chest', 'upper' + k), ('upper' + k, 'fore' + k), ('fore' + k, 'hand' + k), ('pelvis', 'thigh' + k), ('thigh' + k, 'shin' + k), ('shin' + k, 'foot' + k)]}
adj = lambda a, b_: (a, b_) in ADJ or (b_, a) in ADJ
def seg_dist(P, a, b_):
    A, Bp = JT[a], JT[b_]; d = Bp - A; t = np.clip(((P - A) @ d) / (d @ d), 0, 1); return np.linalg.norm(P - (A + t[:, None] * d), axis=1)
def skin(P, cands):
    D = np.stack([seg_dist(P, *SEG[c]) for c in cands], 1); o = np.argsort(D, 1); J = np.zeros((len(P), 4), np.uint8); W = np.zeros((len(P), 4), np.float32)
    for i in range(len(P)):
        a = o[i, 0]; J[i, 0] = BONES.index(cands[a]); W[i, 0] = 1
        if len(cands) > 1:
            bb = o[i, 1]
            if adj(cands[a], cands[bb]):
                w = np.exp(-(D[i, bb] - D[i, a]) / 0.02); J[i, 1] = BONES.index(cands[bb]); W[i, 0], W[i, 1] = 1 / (1 + w), w / (1 + w)
    return J, W
def rigid(n, bone): J = np.zeros((n, 4), np.uint8); J[:, 0] = BONES.index(bone); W = np.zeros((n, 4), np.float32); W[:, 0] = 1; return J, W
def group_of(m):
    if m == 'RT_DriverSuit': return 'suit'
    if m == 'RT_Gloves': return 'gloves'
    if m in ('RT_HELMET_Glass', 'RT_HELMET_Strip'): return 'visor'
    if m.startswith('RT_Hel'): return 'helmet'
    return 'misc' # HANS collar
def light(im): # brightness only, so the person's colour can tint it: the brightest panel goes white
    a = np.asarray(im, np.float32) / 255; v = a.max(2); v = np.clip(v / max(np.percentile(v, 98), 0.05), 0, 1)
    return Image.fromarray((np.stack([v, v, v], 2) * 255).astype(np.uint8))
TEX = {}
groups = {}
for p in parts:
    g = group_of(p['mat'])
    if g == 'suit': J, W = skin(p['P'], [b_ for b_ in BONES if b_ != 'head'])
    elif g == 'gloves':
        k = 'R' if p['P'][:, 0].mean() > 0 else 'L'; J, W = skin(p['P'], ['fore' + k, 'hand' + k])
    elif g == 'misc': J, W = rigid(len(p['P']), 'chest')
    else: J, W = rigid(len(p['P']), 'head')
    C = None
    if g in ('misc',):
        im = np.asarray(image(p['tex']), np.float32) / 255; h, w = im.shape[:2]
        C = im[(np.clip(p['UV'][:, 1] % 1, 0, 1) * (h - 1)).astype(int), (np.clip(p['UV'][:, 0] % 1, 0, 1) * (w - 1)).astype(int)]
    if g in ('suit', 'gloves', 'helmet'): TEX[g] = p['tex']
    groups.setdefault(g, []).append(dict(P=p['P'], N=p['N'], UV=p['UV'], C=C, J=J, W=W, I=p['I']))

bin_ = bytearray(); views = []; accs = []; imgs = []; prims = []; mats = []
def put(data, target=None):
    while len(bin_) % 4: bin_.append(0)
    v = {'buffer': 0, 'byteOffset': len(bin_), 'byteLength': len(data)}
    if target: v['target'] = target
    views.append(v); bin_.extend(data); return len(views) - 1
def acc_put(arr, ctype, typ, norm=False, minmax=False, target=34962):
    a = {'bufferView': put(arr.tobytes(), target), 'componentType': ctype, 'count': len(arr), 'type': typ}
    if norm: a['normalized'] = True
    if minmax: a['min'] = arr.min(0).tolist(); a['max'] = arr.max(0).tolist()
    accs.append(a); return len(accs) - 1
total = 0
for g in ('suit', 'gloves', 'helmet', 'misc', 'visor'):
    if g not in groups: continue
    lst = groups[g]; off = 0; I = []
    for x in lst: I.append(x['I'] + off); off += len(x['P'])
    cat = lambda k: np.vstack([x[k] for x in lst])
    P, N, UV, J, W, I = cat('P').astype(np.float32), cat('N').astype(np.float32), cat('UV').astype(np.float32), cat('J'), cat('W'), np.vstack(I)
    attrs = {'POSITION': acc_put(P, 5126, 'VEC3', minmax=True), 'NORMAL': acc_put(N, 5126, 'VEC3'), 'JOINTS_0': acc_put(J, 5121, 'VEC4'), 'WEIGHTS_0': acc_put(W, 5126, 'VEC4')}
    m = {'name': g}
    if g in TEX:
        attrs['TEXCOORD_0'] = acc_put(UV, 5126, 'VEC2')
        bio = io.BytesIO(); light(glove_tex.clean(image(TEX[g])) if g == 'gloves' else image(TEX[g])).save(bio, 'JPEG', quality=85); imgs.append({'bufferView': put(bio.getvalue()), 'mimeType': 'image/jpeg', 'name': g})
        m['pbrMetallicRoughness'] = {'baseColorTexture': {'index': len(imgs) - 1}}
    if g == 'misc': attrs['COLOR_0'] = acc_put((cat('C') * 255).astype(np.uint8), 5121, 'VEC3', norm=True)
    mats.append(m)
    prims.append({'attributes': attrs, 'indices': acc_put(I.reshape(-1).astype(np.uint16), 5123, 'SCALAR', target=34963), 'material': len(mats) - 1})
    total += len(I); print(f'{g:7s} {len(I):5d} triangles')
while len(bin_) % 4: bin_.append(0)
extras = {'joints': {k: [round(float(x), 4) for x in v] for k, v in JT.items()}, 'bones': BONES, 'segments': SEG, 'credit': j['asset'].get('extras', {})}
g = {'asset': {'version': '2.0', 'generator': 'kerbside tools/driver_model.py', 'extras': extras}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'name': 'driver', 'mesh': 0}],
     'meshes': [{'name': 'driver', 'primitives': prims}], 'materials': mats, 'textures': [{'source': i} for i in range(len(imgs))], 'images': imgs,
     'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(bin_)}]}
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
os.makedirs(os.path.dirname(dst), exist_ok=True)
open(dst, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(bin_)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(bin_), 0x004E4942) + bytes(bin_))
print('written', dst, total, 'triangles', len(bin_) // 1024, 'KB')
