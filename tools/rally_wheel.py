"""The rally steering wheel: cut out of the truck's own cab (public/models/desert/truck.glb, "MAZ-6440RR Dakar" by Kevin Love,
CC BY 4.0) into models/desert/wheel.glb for drive.js, and taken out of the truck (and the buggy's own wheel out of the buggy),
so each cab has only the one wheel that turns.
The wheel is every piece of the cab interior inside its box (rim, spokes, hub, bolts), not the column stalks either side.
It's laid flat facing -z (the side you see), centre at the origin, and the tilt it had in the truck is written to
asset.extras.tilt; asset.extras.screen is where the live dash screen goes, on the front of the hub.
  python3 tools/rally_wheel.py            (rewrites wheel.glb, truck.glb and buggy.glb in place)"""
import json, struct, io, sys
import numpy as np
from PIL import Image
M = 'public/models/desert/'

def read_glb(path):
    b = open(path, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]
    return bytearray(b), json.loads(b[20:20 + L]), 20 + L + 8
def acc(b, j, off, i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]
    dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a['componentType']]; n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}[a['type']]
    o = off + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    return np.frombuffer(bytes(b[o:o + a['count'] * n * np.dtype(dt).itemsize]), dt).reshape(a['count'], n) if n > 1 else np.frombuffer(bytes(b[o:o + a['count'] * np.dtype(dt).itemsize]), dt), o, dt
def components(P, I):
    key = np.round(P * 2000).astype(np.int64); _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.reshape(-1)
    par = np.arange(inv.max() + 1)
    def f(x):
        while par[x] != x: par[x] = par[par[x]]; x = par[x]
        return x
    for t in I:
        a0 = f(inv[t[0]]); par[f(inv[t[1]])] = a0; par[f(inv[t[2]])] = a0
    return np.array([f(inv[t[0]]) for t in I])
def pick(b, j, off, node, C, half, xw):
    """triangles of this node's mesh in pieces lying wholly inside the box C +- half, within xw of C's x"""
    p = j['meshes'][j['nodes'][node]['mesh']]['primitives'][0]
    P = acc(b, j, off, p['attributes']['POSITION'])[0]; I = acc(b, j, off, p['indices'])[0].reshape(-1, 3)
    roots = components(P, I); keep = np.zeros(len(I), bool)
    for r in np.unique(roots):
        s = roots == r; Q = P[I[s].reshape(-1)]; lo, hi = Q.min(0), Q.max(0)
        if np.all(lo > C - half) and np.all(hi < C + half) and abs((lo[0] + hi[0]) / 2 - C[0]) < xw: keep |= s
    return p, keep
def blank(b, j, off, p, keep):
    """take those triangles out without changing the file's layout: they become empty (all three corners the same)"""
    I, o, dt = acc(b, j, off, p['indices']); I = I.reshape(-1, 3).copy(); I[keep] = I[keep][:, :1]
    b[o:o + I.nbytes] = I.astype(dt).tobytes()

# the truck's wheel
b, j, off = read_glb(M + 'truck.glb')
C = np.array([0.793, 2.416, 1.061])
p, keep = pick(b, j, off, 12, C, 0.24, 0.11)
P = acc(b, j, off, p['attributes']['POSITION'])[0].astype(np.float64); N = acc(b, j, off, p['attributes']['NORMAL'])[0].astype(np.float64)
UV = acc(b, j, off, p['attributes']['TEXCOORD_0'])[0].astype(np.float64); I = acc(b, j, off, p['indices'])[0].reshape(-1, 3)[keep]
used = np.unique(I); remap = -np.ones(len(P), np.int64); remap[used] = np.arange(len(used))
V, Nv, Uv, T = P[used], N[used], UV[used], remap[I]
print('wheel:', len(T), 'triangles,', len(V), 'points')
# its plane: the rim's points (the biggest piece) by least squares; the normal towards the driver (-z)
ctr = (V.min(0) + V.max(0)) / 2; _, _, vt = np.linalg.svd(V - V.mean(0)); n = vt[2]; n = n if n[2] < 0 else -n
tilt = float(np.arctan2(n[1], -n[2])); c, s = np.cos(-tilt), np.sin(-tilt)
Rx = np.array([[1, 0, 0], [0, c, -s], [0, s, c]]) # undoes the tilt: the face then looks straight down -z
V = (V - ctr) @ Rx.T; Nv = Nv @ Rx.T
print('tilt %.3f rad, size' % tilt, (V.max(0) - V.min(0)).round(3), 'centre in the truck', ctr.round(3))
# its texture: the part of the cab's texture it uses
mat = j['materials'][p['material']]; ti = mat['pbrMetallicRoughness']['baseColorTexture']['index']; im = j['images'][j['textures'][ti]['source']]
bv = j['bufferViews'][im['bufferView']]; o = off + bv.get('byteOffset', 0)
atlas = Image.open(io.BytesIO(bytes(b[o:o + bv['byteLength']]))).convert('RGB'); W, H = atlas.size
u0, v0 = np.floor(Uv.min(0) * [W, H]).astype(int) - 2; u1, v1 = np.ceil(Uv.max(0) * [W, H]).astype(int) + 2
u0, v0 = max(0, u0), max(0, v0); u1, v1 = min(W, u1), min(H, v1)
crop = atlas.crop((u0, v0, u1, v1)); Uv = (Uv * [W, H] - [u0, v0]) / [u1 - u0, v1 - v0]
print('texture', atlas.size, '-> crop', crop.size)
jb = io.BytesIO(); crop.save(jb, 'JPEG', quality=90); img = jb.getvalue()
# the screen: on the front of the hub (the spokes' plate, the middle 18 x 13 cm)
hub = np.abs(V[:, 0]) < 0.06
hub &= np.abs(V[:, 1] - np.median(V[hub, 1])) < 0.05
front = float(V[hub, 2].min()) if hub.any() else float(V[:, 2].min())
screen = {'size': [0.1, 0.056], 'centre': [0.0, round(float(np.median(V[hub, 1])) if hub.any() else 0.0, 4), round(front - 0.004, 4)]}
print('screen', screen)

def write_glb(path, V, N, U, T, img, extras):
    V = V.astype(np.float32); N = N.astype(np.float32); U = U.astype(np.float32); T = T.astype(np.uint16 if len(V) < 65536 else np.uint32)
    blobs = [V.tobytes(), N.tobytes(), U.tobytes(), T.tobytes(), img]; views = []; buf = b''
    for x in blobs:
        while len(buf) % 4: buf += b'\0'
        views.append({'buffer': 0, 'byteOffset': len(buf), 'byteLength': len(x)}); buf += x
    while len(buf) % 4: buf += b'\0'
    jj = {'asset': {'version': '2.0', 'extras': extras},
          'buffers': [{'byteLength': len(buf)}], 'bufferViews': views,
          'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': len(V), 'type': 'VEC3', 'min': V.min(0).tolist(), 'max': V.max(0).tolist()},
                        {'bufferView': 1, 'componentType': 5126, 'count': len(N), 'type': 'VEC3'},
                        {'bufferView': 2, 'componentType': 5126, 'count': len(U), 'type': 'VEC2'},
                        {'bufferView': 3, 'componentType': 5123 if T.dtype == np.uint16 else 5125, 'count': T.size, 'type': 'SCALAR'}],
          'images': [{'bufferView': 4, 'mimeType': 'image/jpeg'}], 'textures': [{'source': 0}],
          'materials': [{'name': 'wheel', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0, 'roughnessFactor': 0.7}}],
          'meshes': [{'name': 'wheel', 'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1, 'TEXCOORD_0': 2}, 'indices': 3, 'material': 0}]}],
          'nodes': [{'mesh': 0}], 'scenes': [{'nodes': [0]}], 'scene': 0}
    js = json.dumps(jj, separators=(',', ':')).encode()
    while len(js) % 4: js += b' '
    out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(buf)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(buf), 0x004E4942) + buf
    open(path, 'wb').write(out); print('wrote', path, len(out) // 1024, 'KB')
write_glb(M + 'wheel.glb', V, Nv, Uv, T, img, {'credit': '"MAZ-6440RR Dakar" by Kevin Love (Sketchfab), CC BY 4.0: its steering wheel', 'tilt': round(tilt, 4),
          'centre': ctr.round(4).tolist(), 'screen': screen})
blank(b, j, off, p, keep); open(M + 'truck.glb', 'wb').write(bytes(b)); print('truck: its own wheel taken out')
# the buggy's own wheel (a 12-sided rim with three spokes, just ahead of the driver)
b, j, off = read_glb(M + 'buggy.glb')
p, keep = pick(b, j, off, 1, np.array([0.252, 0.867, 0.599]), 0.16, 0.1)
print('buggy wheel:', int(keep.sum()), 'triangles'); blank(b, j, off, p, keep); open(M + 'buggy.glb', 'wb').write(bytes(b))
