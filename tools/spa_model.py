# The world outside the pit garage: "Circuit de Spa-Francorchamps 1992 layout" by Dave Love (Sketchfab, CC BY 4.0).
# Nothing is simplified: every triangle is kept. Textures stay at their own size (none is over 1024 px); ones with no
# transparency become JPEGs, the rest stay PNGs, which takes the download from 20 MB to a few.
#
# Laid out in the garage's own frame (garage.js): metres, y up, the start/finish straight along x (towards La Source
# at +x), its centre line at z = -24.5 and 2 cm below the pit lane (y = 0), your garage at the origin on the +z side.
# The straight climbs about 3.4% towards La Source; the whole circuit is tilted by that much (2 degrees) so the straight is
# level, because the cars drive a level straight. Everything on the pit side of the pit wall within 290 m of your garage
# (the model's own pit lane, pit buildings and paddock) is cut away: the garage's own pit lane and pit row stand there.
# Normals are stored as signed bytes (KHR_mesh_quantization style; the app's own reader expects that).
# usage: python3 tools/spa_model.py circuit_de_spa-francorchamps_1992_layout.glb public/models/track/spa.glb
import json, struct, sys, io
import numpy as np
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
UNIT = 0.181          # metres per model unit (track 10-12 m wide, the climb from Eau Rouge about 104 m)
Z_TRACK, Z_WALL, KEEP_X = -24.5, -17.0, 290
Z0 = -4480            # where along the straight (model z) your garage stands: the pit lane, 215 m from Bus Stop's approach
b = open(src, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B = b[20 + L + 8:]
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]
    dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[a['componentType']]; n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    st = bv.get('byteStride'); off = bv.get('byteOffset', 0) + a.get('byteOffset', 0); isz = np.dtype(dt).itemsize
    if st and st != n * isz:
        raw = np.frombuffer(B, np.uint8, st * a['count'], off).reshape(a['count'], st)[:, :n * isz]; return np.frombuffer(raw.tobytes(), dt).reshape(-1, n)
    return np.frombuffer(B, dt, a['count'] * n, off).reshape(-1, n)
def nmat(n):
    if 'matrix' in n: return np.array(n['matrix']).reshape(4, 4).T
    M = np.eye(4)
    if 'scale' in n: M = np.diag(list(n['scale']) + [1]) @ M
    if 'rotation' in n:
        x, y, z, w = n['rotation']; R = np.eye(4)
        R[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
        M = R @ M
    if 'translation' in n: T = np.eye(4); T[:3, 3] = n['translation']; M = T @ M
    return M
parts = []
def walk(ni, M):
    n = j['nodes'][ni]; W = M @ nmat(n)
    if 'mesh' in n:
        for p in j['meshes'][n['mesh']]['primitives']:
            P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
            N = acc(p['attributes']['NORMAL']).astype(float) @ np.linalg.inv(W[:3, :3]).T
            I = acc(p['indices']).reshape(-1, 3).astype(np.int64) if 'indices' in p else np.arange(len(P)).reshape(-1, 3)
            parts.append(dict(mi=p.get('material', 0), P=P, N=N, UV=acc(p['attributes']['TEXCOORD_0']).astype(np.float32), I=I))
    for c in n.get('children', []): walk(c, W)
for r in j['scenes'][0]['nodes']: walk(r, np.eye(4))

# the straight's centre line, from the track surfaces between Bus Stop and La Source (the pit lane is at model x > 3825)
TRACK = {'Meshesroadroad3x0091Mtl', 'Meshesroadroadgrdx1Mtl', 'Meshesroadroad1x0171Mtl'}
R = np.vstack([p['P'] for p in parts if j['materials'][p['mi']]['name'] in TRACK])
cz, cx, cy = [], [], []
for z in range(-5400, -3399, 100):
    s = R[(np.abs(R[:, 2] - z) < 60) & (R[:, 0] > 3700) & (R[:, 0] < 3825)]
    if len(s) < 4: continue
    cz.append(z); cx.append((s[:, 0].min() + s[:, 0].max()) / 2); cy.append(s[:, 1].mean())
fx, fy = np.polyfit(cz, cx, 1), np.polyfit(cz, cy, 1)
O = np.array([np.polyval(fx, Z0), np.polyval(fy, Z0), Z0])
u = -np.array([fx[0], fy[0], 1.0]); u /= np.linalg.norm(u)            # along the straight, towards La Source: our +x
v = np.array([1.0, 0, 0]); v -= (v @ u) * u; v /= np.linalg.norm(v)  # towards the pit side: our +z
w = np.cross(v, u)                                                    # up, square to the straight: our +y
assert w[1] > 0.99
print('straight: grade %.1f%%, centre line drift %.2f%%' % (-fy[0] * 100, fx[0] * 100))
def to_ours(P): d = P - O; return np.c_[d @ u, d @ w, d @ v] * UNIT + np.array([0, -0.02, Z_TRACK])
def dir_ours(N): n = np.c_[N @ u, N @ w, N @ v]; return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)

# textures: JPEG unless they really use transparency
def image(i):
    bv = j['bufferViews'][j['images'][i]['bufferView']]; o = bv.get('byteOffset', 0); return Image.open(io.BytesIO(B[o:o + bv['byteLength']]))
bin_ = bytearray(); views = []; accs = []
def put(data, target=None):
    while len(bin_) % 4: bin_.append(0)
    vv = {'buffer': 0, 'byteOffset': len(bin_), 'byteLength': len(data)}
    if target: vv['target'] = target
    views.append(vv); bin_.extend(data); return len(views) - 1
def acc_put(arr, ctype, typ, minmax=False, target=34962):
    a = {'bufferView': put(arr.tobytes(), target), 'componentType': ctype, 'count': len(arr), 'type': typ}
    if minmax: a['min'] = arr.min(0).tolist(); a['max'] = arr.max(0).tolist()
    accs.append(a); return len(accs) - 1
img_of = {}; images = []
def texture(ti):
    s = j['textures'][ti]['source']
    if s in img_of: return img_of[s]
    im = image(s); has_a = im.mode in ('RGBA', 'LA', 'P') and im.convert('RGBA').getchannel('A').getextrema()[0] < 250
    bio = io.BytesIO()
    if has_a: im.convert('RGBA').quantize(256, method=Image.Quantize.FASTOCTREE).save(bio, 'PNG', optimize=True); mime = 'image/png' # 256-colour PNG, alpha kept
    else: im.convert('RGB').save(bio, 'JPEG', quality=80); mime = 'image/jpeg'
    images.append({'bufferView': put(bio.getvalue()), 'mimeType': mime}); img_of[s] = (len(images) - 1, has_a); return img_of[s]

# one mesh per material; how each is drawn goes in the material's extras (the app reads it)
by_mat = {}
cut = kept = 0
for p in parts:
    Q = to_ours(p['P']); c = Q[p['I']].mean(1)
    drop = (c[:, 2] > Z_WALL + 0.3) & (c[:, 2] < 60) & (np.abs(c[:, 0]) < KEEP_X)
    cut += int(drop.sum()); kept += int((~drop).sum())
    I = p['I'][~drop]
    if not len(I): continue
    by_mat.setdefault(p['mi'], []).append((Q, dir_ours(p['N']), p['UV'], I))
materials = []; meshes = []; nodes = []
for mi, lst in by_mat.items():
    m = j['materials'][mi]; name = m.get('name', 'm%d' % mi); pbr = m.get('pbrMetallicRoughness', {})
    P = np.vstack([q for q, _, _, _ in lst]).astype(np.float32); N = np.vstack([n for _, n, _, _ in lst]).astype(np.float32); UV = np.vstack([t for _, _, t, _ in lst]).astype(np.float32)
    off = np.cumsum([0] + [len(q) for q, _, _, _ in lst[:-1]]); I = np.vstack([i + o for (_, _, _, i), o in zip(lst, off)])
    used = np.unique(I); remap = -np.ones(len(P), np.int64); remap[used] = np.arange(len(used)); I = remap[I]; P, N, UV = P[used], N[used], UV[used]
    mat = {'name': name, 'doubleSided': True, 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 0.9}}
    blend = 'opaque'
    if 'baseColorTexture' in pbr:
        ii, has_a = texture(pbr['baseColorTexture']['index']); mat['pbrMetallicRoughness']['baseColorTexture'] = {'index': ii}
        if m.get('alphaMode') == 'BLEND' and has_a: # painted overlays on the ground (kerbs, road markings, worn tarmac) blend; trees, fences and frames are cut out
            blend = 'overlay' if any(k in name for k in ('road', 'rmbl', 'grass', 'gbrm', 'grvl')) else 'cutout'
    if 'baseColorFactor' in pbr: mat['pbrMetallicRoughness']['baseColorFactor'] = pbr['baseColorFactor']
    mat['extras'] = {'draw': blend}; mat['alphaMode'] = 'MASK' if blend == 'cutout' else 'BLEND' if blend == 'overlay' else 'OPAQUE'
    materials.append(mat)
    big = len(P) > 65535
    prim = {'attributes': {'POSITION': acc_put(P, 5126, 'VEC3', minmax=True), 'NORMAL': acc_put(np.round(N * 127).astype(np.int8), 5120, 'VEC3'), 'TEXCOORD_0': acc_put(UV, 5126, 'VEC2')},
            'indices': acc_put(I.reshape(-1).astype(np.uint32 if big else np.uint16), 5125 if big else 5123, 'SCALAR', target=34963), 'material': len(materials) - 1}
    meshes.append({'name': name, 'primitives': [prim]}); nodes.append({'name': name, 'mesh': len(meshes) - 1})
while len(bin_) % 4: bin_.append(0)
# the track's height along the straight (cars follow it) and how far either way it runs straight
TS = np.vstack([to_ours(p['P'])[p['I']] for p in parts if j['materials'][p['mi']]['name'] in TRACK]) # triangles
def height_at(x, z): # the track surface straight below (x, z), or None
    A, Bt, C = TS[:, 0], TS[:, 1], TS[:, 2]
    v0x, v0z = C[:, 0] - A[:, 0], C[:, 2] - A[:, 2]; v1x, v1z = Bt[:, 0] - A[:, 0], Bt[:, 2] - A[:, 2]; v2x, v2z = x - A[:, 0], z - A[:, 2]
    d00 = v0x * v0x + v0z * v0z; d01 = v0x * v1x + v0z * v1z; d11 = v1x * v1x + v1z * v1z; d20 = v2x * v0x + v2z * v0z; d21 = v2x * v1x + v2z * v1z
    den = d00 * d11 - d01 * d01; ok = np.abs(den) > 1e-9; den[~ok] = 1
    u_ = (d11 * d20 - d01 * d21) / den; v_ = (d00 * d21 - d01 * d20) / den
    hit = ok & (u_ >= -1e-6) & (v_ >= -1e-6) & (u_ + v_ <= 1 + 1e-6)
    if not hit.any(): return None
    ys = A[hit, 1] + u_[hit] * (C[hit, 1] - A[hit, 1]) + v_[hit] * (Bt[hit, 1] - A[hit, 1]); return float(ys.max())
prof = []
for x in range(-300, 301, 5):
    hs = [h for h in (height_at(x, Z_TRACK + dz) for dz in (-3, 0, 3)) if h is not None]
    prof.append(round(float(np.mean(hs)), 3) if len(hs) == 3 else None)
on = [v is not None for v in prof]; k0 = 60 # x = 0
lo = k0; hi = k0
while lo > 0 and on[lo - 1]: lo -= 1
while hi < len(on) - 1 and on[hi + 1]: hi += 1
span = [-300 + lo * 5 + 10, -300 + hi * 5 - 10]
last = 0
for i in range(len(prof)):
    if prof[i] is None: prof[i] = last
    last = prof[i]
print('straight runs from', span[0], 'to', span[1], 'm; height', min(prof[lo:hi + 1]), 'to', max(prof[lo:hi + 1]))
credit = dict(j['asset'].get('extras', {}), profile={'x0': -300, 'step': 5, 'y': prof}, span=span, changes='laid out around the PitSide garage; its own pit buildings cut away; textures recompressed')
g = {'asset': {'version': '2.0', 'generator': 'kerbside tools/spa_model.py', 'extras': credit}, 'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes, 'meshes': meshes,
     'materials': materials, 'textures': [{'source': i, 'sampler': 0} for i in range(len(images))], 'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}],
     'images': images, 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(bin_)}]}
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
open(dst, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(bin_)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(bin_), 0x004E4942) + bytes(bin_))
print('kept', kept, 'triangles, cut', cut, '(pit side);', len(materials), 'materials,', len(images), 'textures;', len(bin_) // 1024, 'KB')
