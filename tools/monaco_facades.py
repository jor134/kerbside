#!/usr/bin/env python3
# Monaco's buildings faced with several window tiles instead of one, so the town doesn't read as one building.
# Each tile keeps the original's layout (tools/monaco_facade.png: one window bay, the grey stone band along the
# bottom at each floor's foot), so the texture coordinates glb_patch --facade gave the walls still fit. They differ
# in wall colour, shutters and window: the pastel stucco, ochre and terracotta of the town. Each building gets
# one, chosen per building (found from its roof), touching buildings different: see below. Writes the tiles to tools/monaco_facades/ too.
# usage: python3 tools/monaco_facades.py public/models/circuits/monaco.glb public/models/circuits/monaco.road.bin
import sys, os, io, json, struct, zlib
import numpy as np
from PIL import Image, ImageDraw

S = 256
WALLS = [(226, 208, 174), (214, 162, 96), (224, 168, 146), (196, 116, 84), (236, 214, 146), (234, 230, 220), (236, 192, 152), (206, 198, 184)]
SHUT = [(64, 96, 74), (92, 112, 132), (112, 78, 52), (230, 226, 212), (46, 74, 56), (128, 62, 48), (84, 120, 120), (64, 96, 74)]
STYLE = ['shutters', 'shutters', 'surround', 'balcony', 'shutters', 'arched', 'balcony', 'surround']

def tile(k):
    rng = np.random.default_rng(100 + k); wall = WALLS[k]; sh = SHUT[k]; st = STYLE[k]
    a = np.empty((S, S, 3), np.float32); a[:] = wall
    a += rng.normal(0, 4.5, (S, S, 1)) # stucco grain
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(im)
    band = tuple(int(c * 0.62 + 60) for c in (158, 156, 150)); d.rectangle((0, 228, S, S), fill=(158, 156, 150)); d.rectangle((0, 228, S, 231), fill=(120, 118, 112))
    glass = (70, 88, 110); frame = (204, 200, 190)
    x0, x1, y0, y1 = 88, 168, 60, 190
    if st == 'arched':
        d.pieslice((x0 - 6, y0 - 44, x1 + 6, y0 + 36), 180, 360, fill=tuple(int(c * 0.86) for c in wall))
        d.pieslice((x0, y0 - 38, x1, y0 + 30), 180, 360, fill=glass)
    if st == 'surround':
        d.rectangle((x0 - 12, y0 - 12, x1 + 12, y1 + 8), fill=tuple(int(c * 0.88 + 25) for c in (200, 196, 186)))
    d.rectangle((x0, y0, x1, y1), fill=glass)
    d.rectangle((x0, y0, x1, y1), outline=frame, width=4); d.line(((x0 + x1) // 2, y0, (x0 + x1) // 2, y1), fill=frame, width=4); d.line((x0, y0 + 50, x1, y0 + 50), fill=frame, width=4)
    d.rectangle((x0 - 8, y1, x1 + 8, y1 + 8), fill=(200, 196, 186)) # sill
    if st == 'shutters':
        for sx in (x0 - 26, x1 + 3):
            d.rectangle((sx, y0, sx + 23, y1), fill=sh)
            for yy in range(y0 + 6, y1 - 2, 8): d.line((sx + 3, yy, sx + 20, yy), fill=tuple(int(c * 0.78) for c in sh), width=2)
    if st == 'balcony':
        d.rectangle((x0 - 14, 150, x1 + 14, 156), fill=(60, 60, 62))
        for xx in range(x0 - 12, x1 + 14, 9): d.line((xx, 156, xx, 196), fill=(60, 60, 62), width=2)
        d.rectangle((x0 - 16, 196, x1 + 16, 202), fill=(190, 186, 176))
    return im

CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5122: np.int16, 5121: np.uint8, 5120: np.int8}; NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}
p = sys.argv[1]
d = open(p, 'rb').read(); jl = struct.unpack_from('<I', d, 12)[0]; j = json.loads(d[20:20 + jl]); b0 = 20 + jl + 8
bl = struct.unpack_from('<I', d, 20 + jl)[0]; b = bytearray(d[b0:b0 + bl])
def arr(k):
    x = j['accessors'][k]; bv = j['bufferViews'][x['bufferView']]
    return np.frombuffer(bytes(b), CT[x['componentType']], x['count'] * NC[x['type']], bv.get('byteOffset', 0) + x.get('byteOffset', 0)).reshape(-1, NC[x['type']])
def put(data, ctype, typ, count, extra=None):
    while len(b) % 4: b.append(0)
    o = len(b); b.extend(data); j['bufferViews'].append({'buffer': 0, 'byteOffset': o, 'byteLength': len(data)})
    x = {'bufferView': len(j['bufferViews']) - 1, 'componentType': ctype, 'count': count, 'type': typ}
    if extra: x.update(extra)
    j['accessors'].append(x); return len(j['accessors']) - 1
def add_png(im):
    buf = io.BytesIO(); im.save(buf, 'PNG'); data = buf.getvalue()
    while len(b) % 4: b.append(0)
    o = len(b); b.extend(data); j['bufferViews'].append({'buffer': 0, 'byteOffset': o, 'byteLength': len(data)})
    j['images'].append({'bufferView': len(j['bufferViews']) - 1, 'mimeType': 'image/png'}); j['textures'].append({'source': len(j['images']) - 1}); return len(j['textures']) - 1

fac = open(os.path.join(os.path.dirname(__file__), 'monaco_facade.png'), 'rb').read()
ftex = set()
for ti, t in enumerate(j['textures']):
    v = j['bufferViews'][j['images'][t['source']]['bufferView']]; s0 = v.get('byteOffset', 0)
    if bytes(b[s0:s0 + v['byteLength']]) == fac: ftex.add(ti)
mi = [i for i, m in enumerate(j['materials']) if m['pbrMetallicRoughness'].get('baseColorTexture', {}).get('index') in ftex]
if len(mi) != 1: sys.exit('facade material not found: %s' % mi)
mi = mi[0]; base = j['materials'][mi]
K = len(WALLS); os.makedirs(os.path.join(os.path.dirname(__file__), 'monaco_facades'), exist_ok=True)
mats = []
for k in range(K):
    im = tile(k); im.save(os.path.join(os.path.dirname(__file__), 'monaco_facades', 'facade_%d.png' % k))
    m = json.loads(json.dumps(base)); m['name'] = base['name'] + '_facade%d' % k; m['pbrMetallicRoughness']['baseColorTexture'] = {'index': add_png(im)}
    j['materials'].append(m); mats.append(len(j['materials']) - 1)

def h32(*v): return zlib.crc32(np.array(v, np.int64).tobytes())
# Which building each facade triangle belongs to, found from the roofs: up-facing triangles at least 3 m above the
# road map's height, drawn onto a 1 m grid (highest wins); next-door cells within 1.5 m of each other's height are one
# roof, one roof is one building. A wall takes the roof just behind it (1-2 m in from its face) that is no lower than
# itself; failing that, the nearest such roof within 8 m. Every triangle of a building gets the same facade, and
# buildings that touch get different ones. (Until Dec 14 each ~14 m stretch of each wall got its own, so one building
# came out as a patchwork of colours.)
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy import ndimage
rb = open(sys.argv[2], 'rb').read(); gnx, gnz, gcm, _ = struct.unpack('<4i', rb[:16]); gx0, gz0, gy0, _ = struct.unpack('<4f', rb[16:32]); GC = gcm / 100
GH = np.frombuffer(rb, np.int16, gnx * gnz, 32 + 2 * gnx * gnz).reshape(gnz, gnx) / 100 + gy0
def road_h(x, z): return GH[np.clip(((z - gz0) / GC).astype(int), 0, gnz - 1), np.clip(((x - gx0) / GC).astype(int), 0, gnx - 1)]
prims = []
for mei, me in enumerate(j['meshes']):
    for pri, pr in enumerate(me['primitives']):
        if pr['material'] != mi: continue
        q = (pr.get('extras') or {}).get('q'); P = arr(pr['attributes']['POSITION']).astype(np.float64)
        if q: P = P * q[3] + np.array(q[:3])
        I = arr(pr['indices']).reshape(-1, 3).astype(np.int64); T = P[I]
        nr = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); nr /= np.maximum(np.linalg.norm(nr, axis=1, keepdims=True), 1e-12)
        prims.append((mei, pri, T.mean(1), nr, T))
C = np.concatenate([x[2] for x in prims]); NR = np.concatenate([x[3] for x in prims]); TT = np.concatenate([x[4] for x in prims])
V2 = TT.reshape(-1, 3)[:, [0, 2]]; lo = V2.min(0) - 10; nxc, nzc = (np.ptp(V2, 0) + 20).astype(int) + 1
roof = (np.abs(NR[:, 1]) > 0.7) & (C[:, 1] > road_h(C[:, 0], C[:, 2]) + 3)
import cv2
img = np.full((nzc, nxc), -1e9, np.float32)
for t in np.nonzero(roof)[0]:
    pts = np.round(TT[t][:, [0, 2]] - lo).astype(np.int32); h = float(C[t, 1])
    x0_, z0_ = pts.min(0); x1_, z1_ = pts.max(0) + 1
    sub = np.zeros((z1_ - z0_, x1_ - x0_), np.uint8); cv2.fillPoly(sub, [pts - [x0_, z0_]], 1)
    reg = img[z0_:z1_, x0_:x1_]; reg[(sub > 0) & (reg < h)] = h
has = img > -1e8
idx = -np.ones(img.shape, np.int64); idx[has] = np.arange(has.sum())
r, c = [], []
for dz, dx in ((0, 1), (1, 0)):
    a = has[:nzc - dz, :nxc - dx] & has[dz:, dx:] & (np.abs(img[:nzc - dz, :nxc - dx] - img[dz:, dx:]) < 1.5)
    r.append(idx[:nzc - dz, :nxc - dx][a]); c.append(idx[dz:, dx:][a])
r = np.concatenate(r); c = np.concatenate(c); n = int(has.sum())
_, lab = connected_components(coo_matrix((np.ones(len(r)), (r, c)), shape=(n, n)), directed=False)
LAB = -np.ones(img.shape, np.int64); LAB[has] = lab
# nearest roof cell for every cell (for walls whose roof isn't straight behind them)
_, (nz_i, nx_i) = ndimage.distance_transform_edt(~has, return_indices=True)
def cell(x, z): return np.clip(np.round(z - lo[1]).astype(int), 0, nzc - 1), np.clip(np.round(x - lo[0]).astype(int), 0, nxc - 1)
bld = -np.ones(len(C), np.int64)
k_, i_ = cell(C[roof, 0], C[roof, 2]); bld[roof] = LAB[k_, i_]
wall = np.abs(NR[:, 1]) < 0.6
nh = NR[:, [0, 2]]; nh = nh / np.maximum(np.linalg.norm(nh, axis=1, keepdims=True), 1e-9)
for d in (1.0, 2.0, -1.0, -2.0):
    need = wall & (bld < 0)
    k_, i_ = cell(C[need, 0] - nh[need, 0] * d, C[need, 2] - nh[need, 1] * d)
    ok = (LAB[k_, i_] >= 0) & (img[k_, i_] >= C[need, 1] - 1)
    w = np.nonzero(need)[0][ok]; bld[w] = LAB[k_[ok], i_[ok]]
need = wall & (bld < 0); k_, i_ = cell(C[need, 0], C[need, 2]); kk, ii = nz_i[k_, i_], nx_i[k_, i_]
ok = (np.hypot(kk - k_, ii - i_) < 8) & (img[kk, ii] >= C[need, 1] - 1)
w = np.nonzero(need)[0][ok]; bld[w] = LAB[kk[ok], ii[ok]]
# colour the buildings so touching ones differ (greedy, in a fixed shuffled order)
nb = lab.max() + 1; adj = [set() for _ in range(nb)]
for dz, dx in ((0, 1), (1, 0), (1, 1), (1, -1)):
    A = LAB[:nzc - dz, max(0, -dx):nxc - max(0, dx)]; B = LAB[dz:, max(0, dx):nxc - max(0, -dx)]
    m = (A >= 0) & (B >= 0) & (A != B)
    for a, b2 in set(zip(A[m].tolist(), B[m].tolist())): adj[a].add(b2); adj[b2].add(a)
col = -np.ones(nb, np.int64); rng = np.random.default_rng(7)
for v in rng.permutation(nb):
    taken = {col[u] for u in adj[v] if col[u] >= 0}; free = [k for k in range(K) if k not in taken]
    col[v] = free[rng.integers(len(free))] if free else rng.integers(K)
print('roofs (buildings):', nb, '| facade triangles on a building:', int((bld >= 0).sum()), 'of', len(C))
VAR = {}; o = 0
for (mei, pri, cc, _, _) in prims:
    bb = bld[o:o + len(cc)]; VAR[(mei, pri)] = np.where(bb >= 0, col[np.maximum(bb, 0)], -1); o += len(cc)
counts = np.zeros(K, int)
for mei, me in enumerate(j['meshes']):
    new = []
    for pri, pr in enumerate(me['primitives']):
        if pr['material'] != mi: new.append(pr); continue
        ex = pr.get('extras') or {}; q = ex.get('q')
        Praw = arr(pr['attributes']['POSITION']); P = Praw.astype(np.float64)
        if q: P = P * q[3] + np.array(q[:3])
        Nacc = j['accessors'][pr['attributes']['NORMAL']]; Nraw = arr(pr['attributes']['NORMAL'])
        Uacc = j['accessors'][pr['attributes']['TEXCOORD_0']]; Uraw = arr(pr['attributes']['TEXCOORD_0'])
        I = arr(pr['indices']).reshape(-1, 3).astype(np.int64)
        var = VAR[(mei, pri)].copy()
        if (var < 0).any():
            # not on any building (walls by the road, steps, odd bits): one facade per joined-up piece
            key = np.round(P / 0.25).astype(np.int64); _, wid = np.unique(key, axis=0, return_inverse=True); wid = wid.ravel(); W = wid[I]
            nn = wid.max() + 1; e = np.concatenate([W[:, [0, 1]], W[:, [1, 2]]])
            _, cl = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(nn, nn)), directed=False)
            u_ = var < 0; var[u_] = np.array([h32(int(x)) % K for x in cl[W[u_, 0]]])
        for k in range(K):
            sel = var == k
            if not sel.any(): continue
            Ik = I[sel]; used, inv = np.unique(Ik.ravel(), return_inverse=True); Ik2 = inv.reshape(-1, 3)
            pa = put(np.ascontiguousarray(Praw[used]).tobytes(), j['accessors'][pr['attributes']['POSITION']]['componentType'], 'VEC3', len(used))
            Pk = P[used]; j['accessors'][pa]['min'] = (Praw[used].min(0)).tolist(); j['accessors'][pa]['max'] = (Praw[used].max(0)).tolist()
            na = put(np.ascontiguousarray(Nraw[used]).tobytes(), Nacc['componentType'], 'VEC3', len(used), {'normalized': True} if Nacc.get('normalized') else None)
            ua = put(np.ascontiguousarray(Uraw[used]).tobytes(), Uacc['componentType'], 'VEC2', len(used), {'normalized': True} if Uacc.get('normalized') else None)
            it = 5123 if len(used) < 65536 else 5125
            ia = put(Ik2.astype(CT[it]).tobytes(), it, 'SCALAR', Ik2.size)
            new.append({'attributes': {'POSITION': pa, 'NORMAL': na, 'TEXCOORD_0': ua}, 'indices': ia, 'material': mats[k], 'extras': json.loads(json.dumps(ex))})
            counts[k] += sel.sum()
    me['primitives'] = new
# drop the accessors and data nothing points at any more (the original facade pieces), then the unused materials' textures
used_a = sorted({a for me in j['meshes'] for pr in me['primitives'] for a in list(pr['attributes'].values()) + [pr['indices']]})
amap = {o: n for n, o in enumerate(used_a)}; j['accessors'] = [j['accessors'][o] for o in used_a]
for me in j['meshes']:
    for pr in me['primitives']:
        pr['attributes'] = {k: amap[v] for k, v in pr['attributes'].items()}; pr['indices'] = amap[pr['indices']]
used_m = sorted({pr['material'] for me in j['meshes'] for pr in me['primitives']}); mmap = {o: n for n, o in enumerate(used_m)}
j['materials'] = [j['materials'][o] for o in used_m]
for me in j['meshes']:
    for pr in me['primitives']: pr['material'] = mmap[pr['material']]
used_t = sorted({m['pbrMetallicRoughness']['baseColorTexture']['index'] for m in j['materials'] if 'baseColorTexture' in m['pbrMetallicRoughness']})
tmap = {o: n for n, o in enumerate(used_t)}; texs = [j['textures'][o] for o in used_t]
used_i = sorted({t['source'] for t in texs}); imap = {o: n for n, o in enumerate(used_i)}
for t in texs: t['source'] = imap[t['source']]
for m in j['materials']:
    if 'baseColorTexture' in m['pbrMetallicRoughness']: m['pbrMetallicRoughness']['baseColorTexture']['index'] = tmap[m['pbrMetallicRoughness']['baseColorTexture']['index']]
j['textures'] = texs; j['images'] = [j['images'][o] for o in used_i]
used_v = sorted({x['bufferView'] for x in j['accessors']} | {im['bufferView'] for im in j['images']})
nb = bytearray(); vmap = {}; views = []
for o in used_v:
    v = j['bufferViews'][o]; s0 = v.get('byteOffset', 0); data = b[s0:s0 + v['byteLength']]
    while len(nb) % 4: nb.append(0)
    v2 = dict(v); v2['byteOffset'] = len(nb); nb.extend(data); vmap[o] = len(views); views.append(v2)
for x in j['accessors']: x['bufferView'] = vmap[x['bufferView']]
for im in j['images']: im['bufferView'] = vmap[im['bufferView']]
j['bufferViews'] = views; b = nb
while len(b) % 4: b.append(0)
j['buffers'][0]['byteLength'] = len(b)
js = json.dumps(j, separators=(',', ':')).encode()
while len(js) % 4: js += b' '
open(p, 'wb').write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(b)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(b), 0x004E4942) + bytes(b))
print('facade triangles per tile:', counts.tolist(), '->', os.path.getsize(p), 'bytes')
