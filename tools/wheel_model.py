# The steering wheel in the cockpit: "Race Steering wheel - Lamborghini Essenza SCV12" by SDC PERFORMANCE (Sketchfab,
# CC BY 4.0). The original is 328,000 triangles, more than the whole rest of the cockpit view together, so each part over
# 3,000 triangles is simplified with quadric edge collapses (tools/qem.c, keeping vertices where they were so textures and
# normals carry over) to about TARGET triangles in all. The maker's badge on the centre of the wheel is replaced with
# plain carbon (no car maker's logo in the app). The screen and the shift-light strip are left for the app to draw:
# the screen is dropped and its corners go into asset.extras (the app puts its own live screen there), and the shift
# strip keeps its shape under the name "shift" (the app lights it from the engine revs).
#
# Laid out in the wheel's own frame in the app (drive.js): metres, about 30 cm across the grips, centred between the
# grips, its face (screen and buttons) towards -z, where the driver is.
# build: gcc -O2 -o /tmp/qem tools/qem.c -lm
# usage: python3 tools/wheel_model.py race_steering_wheel_-_lamborghini_essenza_scv12.glb public/models/f1/wheel.glb [target]
import json, struct, sys, io, os, subprocess, tempfile
import numpy as np
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]; TARGET = int(sys.argv[3]) if len(sys.argv) > 3 else 60000; QEM = '/tmp/qem'
WIDTH = 0.30               # metres across the grips
SCREEN, SHIFT, BADGE = 'Material.001', 'Material.023', 'Material.003'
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
            N = acc(p['attributes']['NORMAL']).astype(float) @ np.linalg.inv(W[:3, :3]).T; N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
            UV = acc(p['attributes']['TEXCOORD_0']).astype(np.float32) if 'TEXCOORD_0' in p['attributes'] else np.zeros((len(P), 2), np.float32)
            parts.append(dict(mat=j['materials'][p.get('material', 0)], P=P, N=N, UV=UV, I=acc(p['indices']).reshape(-1, 3).astype(np.int64)))
    for c in n.get('children', []): walk(c, W)
for r in j['scenes'][0]['nodes']: walk(r, np.eye(4))

# the wheel's frame: its face is +z in the model; turn it half round (face to -z), centre it between the grips, scale
allP = np.vstack([p['P'] for p in parts])
grips = np.vstack([p['P'] for p in parts if p['mat']['name'] == 'Material.006'])
C = np.array([0, (grips[:, 1].min() + grips[:, 1].max()) / 2, (grips[:, 2].min() + grips[:, 2].max()) / 2])
S = WIDTH / (allP[:, 0].max() - allP[:, 0].min())
def to_app(P): Q = (P - C) * S; return np.c_[-Q[:, 0], Q[:, 1], -Q[:, 2]]
def dir_app(N): return np.c_[-N[:, 0], N[:, 1], -N[:, 2]]

def qem(V, T, target):
    d = tempfile.mkdtemp(); a, bb = os.path.join(d, 'in.bin'), os.path.join(d, 'out.bin')
    with open(a, 'wb') as f: f.write(struct.pack('<ii', len(V), len(T))); f.write(V.astype(np.float64).tobytes()); f.write(T.astype(np.int32).tobytes())
    subprocess.run([QEM, a, bb, str(target), 'keep'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    r = open(bb, 'rb').read(); nv, nt = struct.unpack('<ii', r[:8]); o = 8 + nv * 24
    T2 = np.frombuffer(r, np.int32, nt * 3, o).reshape(nt, 3); org = np.frombuffer(r, np.int32, nv, o + nt * 12)
    return T2, org
def simplify(p, target):
    # The source splits its vertices wherever texture coordinates or normals change, so on its own each of those seams
    # is an open edge that the two sides would simplify separately, leaving cracks. Weld by position first, simplify
    # the closed surface, then give each corner of each new triangle the original vertex (normal and texture
    # coordinates) at that spot whose normal best matches the triangle, so hard edges and seams stay crisp.
    P, N, I = p['P'], p['N'], p['I']
    key = np.round(P / 1e-6).astype(np.int64); _, first, grp = np.unique(key, axis=0, return_index=True, return_inverse=True); grp = grp.reshape(-1)
    W = P[first]; TW = grp[I]; TW = TW[(TW[:, 0] != TW[:, 1]) & (TW[:, 1] != TW[:, 2]) & (TW[:, 0] != TW[:, 2])]
    T2, org = qem(W, TW, target); T2 = T2.astype(np.int64); g = org[T2]           # welded ids, per corner
    order = np.argsort(grp, kind='stable'); start = np.searchsorted(grp[order], np.arange(len(W))); cnt = np.bincount(grp, minlength=len(W))
    mc = cnt.max(); cand = np.full((len(W), mc), -1, np.int64)
    for k in range(mc):
        ok = cnt > k; cand[ok, k] = order[start[ok] + k]
    A = W[g[:, 0]]; fn = np.cross(W[g[:, 1]] - A, W[g[:, 2]] - A); fn /= np.linalg.norm(fn, axis=1, keepdims=True) + 1e-20
    pick = np.empty_like(g)
    for c in range(3):
        cs = cand[g[:, c]]; nn = N[np.maximum(cs, 0)]; d = np.einsum('tkj,tj->tk', nn, fn); d[cs < 0] = -9
        pick[:, c] = cs[np.arange(len(cs)), d.argmax(1)]
    used, inv = np.unique(pick.reshape(-1), return_inverse=True)
    p['P'], p['N'], p['UV'], p['I'] = P[used], N[used], p['UV'][used], inv.reshape(-1, 3)
    print('  %d -> %d triangles' % (len(I), len(p['I'])))
big = sum(len(p['I']) for p in parts if len(p['I']) > 3000); small = sum(len(p['I']) for p in parts if len(p['I']) <= 3000)
ratio = max(0.05, min(1.0, (TARGET - small) / big))
screen = None
for p in parts:
    nm = p['mat']['name']
    if nm == SCREEN: screen = to_app(p['P']); p['drop'] = True; continue
    p['P'] = to_app(p['P']); p['N'] = dir_app(p['N'])
    if len(p['I']) > 3000: simplify(p, int(len(p['I']) * ratio))
parts = [p for p in parts if not p.get('drop')]
# (a half turn about y is a proper rotation, so the original winding stands)
lo, hi = screen.min(0), screen.max(0)
print('screen: centre', np.round((lo + hi) / 2, 4), 'size', np.round(hi - lo, 4), '; scale', round(S, 4), '; triangles', sum(len(p['I']) for p in parts))

# write: one mesh per material
def image(i):
    bv = j['bufferViews'][j['images'][i]['bufferView']]; o = bv.get('byteOffset', 0); return Image.open(io.BytesIO(B[o:o + bv['byteLength']]))
bin_ = bytearray(); views = []; accs = []
def put(data, target=None):
    while len(bin_) % 4: bin_.append(0)
    v = {'buffer': 0, 'byteOffset': len(bin_), 'byteLength': len(data)}
    if target: v['target'] = target
    views.append(v); bin_.extend(data); return len(views) - 1
def acc_put(arr, ctype, typ, minmax=False, target=34962):
    a = {'bufferView': put(arr.tobytes(), target), 'componentType': ctype, 'count': len(arr), 'type': typ}
    if minmax: a['min'] = arr.min(0).tolist(); a['max'] = arr.max(0).tolist()
    accs.append(a); return len(accs) - 1
images, img_of = [], {}
def tex(ti):
    s = j['textures'][ti]['source']
    if s not in img_of:
        bio = io.BytesIO(); image(s).convert('RGB').save(bio, 'JPEG', quality=85); images.append({'bufferView': put(bio.getvalue()), 'mimeType': 'image/jpeg'}); img_of[s] = len(images) - 1
    return img_of[s]
by = {}
for p in parts: by.setdefault(p['mat']['name'], []).append(p)
materials, meshes, nodes = [], [], []
for nm, lst in by.items():
    m = lst[0]['mat']; pbr = m.get('pbrMetallicRoughness', {})
    P = np.vstack([p['P'] for p in lst]).astype(np.float32); N = np.vstack([p['N'] for p in lst]).astype(np.float32); UV = np.vstack([p['UV'] for p in lst]).astype(np.float32)
    off = np.cumsum([0] + [len(p['P']) for p in lst[:-1]]); I = np.vstack([p['I'] + o for p, o in zip(lst, off)])
    mat = {'name': nm, 'pbrMetallicRoughness': {'metallicFactor': pbr.get('metallicFactor', 0), 'roughnessFactor': pbr.get('roughnessFactor', 0.5)}}
    if nm == BADGE: mat['pbrMetallicRoughness']['baseColorFactor'] = [0.03, 0.03, 0.035, 1] # the maker's badge, painted out
    elif 'baseColorTexture' in pbr and nm != SHIFT: mat['pbrMetallicRoughness']['baseColorTexture'] = {'index': tex(pbr['baseColorTexture']['index'])}
    elif 'baseColorFactor' in pbr: mat['pbrMetallicRoughness']['baseColorFactor'] = pbr['baseColorFactor']
    materials.append(mat); name = 'shift' if nm == SHIFT else nm
    big_i = len(P) > 65535
    prim = {'attributes': {'POSITION': acc_put(P, 5126, 'VEC3', minmax=True), 'NORMAL': acc_put(N, 5126, 'VEC3'), 'TEXCOORD_0': acc_put(UV, 5126, 'VEC2')},
            'indices': acc_put(I.reshape(-1).astype(np.uint32 if big_i else np.uint16), 5125 if big_i else 5123, 'SCALAR', target=34963), 'material': len(materials) - 1}
    meshes.append({'name': name, 'primitives': [prim]}); nodes.append({'name': name, 'mesh': len(meshes) - 1})
while len(bin_) % 4: bin_.append(0)
extras = dict(j['asset'].get('extras', {}), screen={'centre': [round(float(x), 5) for x in (lo + hi) / 2], 'size': [round(float(hi[0] - lo[0]), 5), round(float(hi[1] - lo[1]), 5)]},
              changes='simplified to about %d triangles; the maker\'s badge painted out; screen and shift lights drawn by the app' % TARGET)
g = {'asset': {'version': '2.0', 'generator': 'kerbside tools/wheel_model.py', 'extras': extras}, 'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes,
     'meshes': meshes, 'materials': materials, 'textures': [{'source': i} for i in range(len(images))], 'images': images, 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(bin_)}]}
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
open(dst, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(bin_)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(bin_), 0x004E4942) + bytes(bin_))
print('written', dst, len(bin_) // 1024, 'KB')
