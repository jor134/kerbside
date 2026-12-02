# The casino's poker chairs: turns "Racing Chair" (Graham Rust, Sketchfab, Sketchfab Standard licence) into one light,
# vertex-coloured mesh (public/models/casino/seat.glb). The racing rig (base frame, pedals, wheel and shifter mounts)
# is dropped (and the slider bracket under the seat) and only the bucket seat kept, recoloured to the casino: red side
# bolsters, black centre, gold trim where the source has its red accents.
# Faces +z (the way the app's chairs face), the cushion's middle at the origin, standing LIFT above the floor (the
# app puts a gold plinth under it). The source is only ~8k triangles, so nothing is simplified away (welding only).
# usage: python3 tools/seat_model.py seat_src.glb public/models/casino/seat.glb
import json, struct, sys, io, os
import numpy as np
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]; SCALE = 0.028; LIFT = 0.35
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
imgs = {}
def image(ti):
    s = j['textures'][ti]['source']
    if s not in imgs:
        bv = j['bufferViews'][j['images'][s]['bufferView']]; o = bv.get('byteOffset', 0)
        imgs[s] = np.asarray(Image.open(io.BytesIO(B[o:o + bv['byteLength']])).convert('RGB'), np.float32) / 255
    return imgs[s]
RED, GOLD, BLACK = np.array([0.62, 0.09, 0.14]), np.array([0.85, 0.66, 0.24]), np.array([0.07, 0.065, 0.07])
prims = []
def walk(ni, M):
    n = j['nodes'][ni]; W = M @ node_mat(n)
    if 'mesh' in n:
        for p in j['meshes'][n['mesh']]['primitives']: prims.append((p, W))
    for c in n.get('children', []): walk(c, W)
for r in j['scenes'][j.get('scene', 0)]['nodes']: walk(r, np.eye(4))
P_all, N_all, C_all, I_all = [], [], [], []; off = 0; kept = 0
for p, W in prims:
    m = j['materials'][p['material']]
    if m['name'].startswith('racingrig'): continue # the rig
    P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
    span, top = np.ptp(P[:, 0]), P[:, 1].max()
    if span > 30 or top < 9: continue # the rig's floor rails, the slider bracket and the lever under the seat (the app's plinth replaces them)
    N = acc(p['attributes']['NORMAL']).astype(float) @ W[:3, :3].T; N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
    uv = acc(p['attributes']['TEXCOORD_0']).astype(float); im = image(m['pbrMetallicRoughness']['baseColorTexture']['index']); h, w = im.shape[:2]
    tex = im[(np.clip(uv[:, 1] % 1, 0, 1) * (h - 1)).astype(int), (np.clip(uv[:, 0] % 1, 0, 1) * (w - 1)).astype(int)]
    I = acc(p['indices']).reshape(-1, 3).astype(np.int64)
    if len(I) > 3000: # the seat shell: red bolsters at the sides, black in the middle, gold where the source has red
        C = np.where((np.abs(P[:, 2]) > 6.2)[:, None], RED, BLACK)
        accent = (tex[:, 0] > tex[:, 1] + 0.15) & (tex.max(1) - tex.min(1) > 0.2)
        C[accent] = GOLD
    else: C = np.tile(RED, (len(P), 1))                         # side panels
    P_all.append(P); N_all.append(N); C_all.append(C); I_all.append(I + off); off += len(P); kept += len(I)
P = np.vstack(P_all); N = np.vstack(N_all); C = np.vstack(C_all); I = np.vstack(I_all)
# the source faces +x with its back at x = 0: turn it to face +z, put the cushion's middle at the origin, scale, lift
cushion = P[(P[:, 1] > 9) & (P[:, 1] < 15)]; cx = (cushion[:, 0].min() + cushion[:, 0].max()) / 2
P = np.c_[-P[:, 2], P[:, 1], P[:, 0] - cx]; N = np.c_[-N[:, 2], N[:, 1], N[:, 0]]
P[:, 1] -= P[:, 1].min(); P *= SCALE; P[:, 1] += LIFT
key = np.c_[np.round(P / 0.0002), np.round(C * 24)].astype(np.int64)
_, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); inv = inv.reshape(-1)
I2 = inv[I]; I2 = I2[(I2[:, 0] != I2[:, 1]) & (I2[:, 1] != I2[:, 2]) & (I2[:, 0] != I2[:, 2])]
V2 = P[first].astype(np.float32); N2 = N[first].astype(np.float32); C2 = (np.clip(C[first], 0, 1) * 255).astype(np.uint8)
idx = I2.reshape(-1).astype(np.uint16 if len(V2) < 65536 else np.uint32)
print(f'kept {kept} of the source triangles -> {len(I2)}, {len(V2)} vertices; bounds {V2.min(0).round(3)} .. {V2.max(0).round(3)}')
base = V2[V2[:, 1] < LIFT + 0.08] # the plinth: under the seat's bottom only, not out under the reclined back
bin_ = bytearray(); views = []; accs = []
def put(arr, target, ctype, typ, norm=False, mm=False):
    while len(bin_) % 4: bin_.append(0)
    views.append({'buffer': 0, 'byteOffset': len(bin_), 'byteLength': arr.nbytes, 'target': target}); bin_.extend(arr.tobytes())
    a = {'bufferView': len(views) - 1, 'componentType': ctype, 'count': len(arr) if arr.ndim > 1 else arr.size, 'type': typ}
    if norm: a['normalized'] = True
    if mm: a['min'] = arr.min(0).tolist(); a['max'] = arr.max(0).tolist()
    accs.append(a); return len(accs) - 1
attrs = {'POSITION': put(V2, 34962, 5126, 'VEC3', mm=True), 'NORMAL': put(N2, 34962, 5126, 'VEC3'), 'COLOR_0': put(C2, 34962, 5121, 'VEC3', norm=True)}
ia = put(idx, 34963, 5123 if idx.dtype == np.uint16 else 5125, 'SCALAR')
while len(bin_) % 4: bin_.append(0)
g = {'asset': {'version': '2.0', 'generator': 'kerbside tools/seat_model.py', 'extras': {'credit': j['asset'].get('extras', {}), 'plinth': [float(base[:, 0].min()), float(base[:, 0].max()), float(base[:, 2].min()), float(base[:, 2].max()), LIFT]}},
     'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'name': 'seat', 'mesh': 0}], 'meshes': [{'name': 'seat', 'primitives': [{'attributes': attrs, 'indices': ia}]}],
     'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(bin_)}]}
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
os.makedirs(os.path.dirname(dst), exist_ok=True)
open(dst, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(bin_)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(bin_), 0x004E4942) + bytes(bin_))
print('written', dst, len(bin_) // 1024, 'KB')
