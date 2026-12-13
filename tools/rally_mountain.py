"""The desert's mountain pass: "Small Mountain Oasis Map" by TRYFIELD (Sketchfab, CC BY 4.0), a rocky plateau with sandy
basins sunk in it, made into a mesa you drive through. Seen from above its three basins make a big S: the route comes in
through a cut in the north rim, runs west along the top arm and down the west side of the big basin, east through a cut
into the middle basin, through another into the east basin, south down it, west through a third cut into the big basin's
south end, and out through a cut in the south rim. Its two giant palms are left out (the game plants its own, oasis-sized).
Writes to public/models/desert/:
  mtn.glb     the model, scaled to metres (K per model unit), with the rock where the cuts go taken away
  mtn.bin     its ground as a height grid (from the finished model's own surface), for driving on and the walls: int32 N, then floats half, lo, step,
              then N*N uint16 heights of the ground with the cuts made, then N*N of the uncut ground (metres =
              lo + value * step, above the basin floor; x then z, from -half to +half round the centre)
  mtn.json    where things are, in metres from the centre at the basin floor: the model's offset, the cuts
              (centre lines and half-width), the route's points through it, which of them are gates, the palms
  mtnrock.jpg the rock's texture, for the passes' walls
  python3 tools/rally_mountain.py small_mountain_oasis_map.glb"""
import json, struct, io, os, subprocess, sys
import numpy as np
from PIL import Image
SRC = sys.argv[1]; OUT = 'public/models/desert/'; K = 65.0; N = 257
b = open(SRC, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B0 = 20 + L + 8; B = b[B0:]
def mat(nd):
    if 'matrix' in nd: return np.array(nd['matrix']).reshape(4, 4).T
    T = np.eye(4); t = nd.get('translation', [0, 0, 0]); r = nd.get('rotation', [0, 0, 0, 1]); s = nd.get('scale', [1, 1, 1]); x, y, z, w = r
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    T[:3, :3] = R * np.array(s); T[:3, 3] = t; return T
W = {}
def walk(i, P):
    M = P @ mat(j['nodes'][i]); W[i] = M
    for c in j['nodes'][i].get('children', []): walk(c, M)
for r in j['scenes'][0]['nodes']: walk(r, np.eye(4))
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}
prims = []  # (node, prim, world points, index array offset/dtype, indices)
for i, n in enumerate(j['nodes']):
    if 'mesh' not in n: continue
    for p in j['meshes'][n['mesh']]['primitives']:
        a = j['accessors'][p['attributes']['POSITION']]; bv = j['bufferViews'][a['bufferView']]
        P = np.frombuffer(B, np.float32, a['count'] * 3, bv.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, 3)
        P = (np.c_[P, np.ones(len(P))] @ W[i].T)[:, :3]
        ia = j['accessors'][p['indices']]; iv = j['bufferViews'][ia['bufferView']]; dt = CT[ia['componentType']]; off = iv.get('byteOffset', 0) + ia.get('byteOffset', 0)
        I = np.frombuffer(B, dt, ia['count'], off).reshape(-1, 3).copy()
        prims.append(dict(mat=j['materials'][p.get('material', 0)].get('name', ''), P=P, I=I, off=off, dt=dt, p=p))
allP = np.concatenate([q['P'] for q in prims]); alo, ahi = allP.min(0), allP.max(0)
ctr_tool = np.array([(alo[0] + ahi[0]) / 2, alo[1], (alo[2] + ahi[2]) / 2]) # where rally_vehicle.py will put its origin
# the ground's height grid (the rock and the sand, not the palms): the highest surface over each point
G = np.concatenate([q['P'][q['I']] for q in prims if q['mat'] in ('Material.001', 'Material.002', 'Sand')])
glo, ghi = G.reshape(-1, 3).min(0), G.reshape(-1, 3).max(0); cx, cz = (glo[0] + ghi[0]) / 2, (glo[2] + ghi[2]) / 2
half = max(ghi[0] - glo[0], ghi[2] - glo[2]) / 2; st = 2 * half / (N - 1)
def raster(G, cx, cz, half):
    """the highest surface of triangles G over an N x N grid round (cx, cz), holes filled from their nearest neighbours"""
    st = 2 * half / (N - 1); H = np.full((N, N), -np.inf)
    for t in G:
        xs = (t[:, 0] - (cx - half)) / st; zs = (t[:, 2] - (cz - half)) / st
        i0, i1 = max(int(np.floor(xs.min())), 0), min(int(np.ceil(xs.max())), N - 1); k0, k1 = max(int(np.floor(zs.min())), 0), min(int(np.ceil(zs.max())), N - 1)
        if i1 < i0 or k1 < k0: continue
        ii, kk = np.meshgrid(np.arange(i0, i1 + 1), np.arange(k0, k1 + 1)); px, pz = ii.ravel().astype(float), kk.ravel().astype(float)
        den = (zs[1] - zs[2]) * (xs[0] - xs[2]) + (xs[2] - xs[1]) * (zs[0] - zs[2])
        if abs(den) < 1e-12: continue
        l1 = ((zs[1] - zs[2]) * (px - xs[2]) + (xs[2] - xs[1]) * (pz - zs[2])) / den; l2 = ((zs[2] - zs[0]) * (px - xs[2]) + (xs[0] - xs[2]) * (pz - zs[2])) / den; l3 = 1 - l1 - l2
        ok = (l1 >= -1e-6) & (l2 >= -1e-6) & (l3 >= -1e-6)
        if not ok.any(): continue
        y = l1 * t[0, 1] + l2 * t[1, 1] + l3 * t[2, 1]; np.maximum.at(H, (kk.ravel()[ok], ii.ravel()[ok]), y[ok])
    miss = ~np.isfinite(H)
    if miss.any():
        from scipy import ndimage
        H = H[tuple(ndimage.distance_transform_edt(miss, return_distances=False, return_indices=True))]
    return H
H = raster(G, cx, cz, half)
F = float(np.median(H[H < -1.5])) # the basin floor: everything is measured from it
print('ground grid %d, half %.2f units, basin floor %.2f, rim top %.2f' % (N, half, F, H.max()))
# the passes, in model units round the centre: centre line from outside the square to inside the basin, and half-width
HW = 32 / K
u = lambda pts: [[x / K, z / K] for x, z in pts] # designed in metres round the centre
PASSES = [{'name': n, 'a': u([a])[0], 'b': u([b_])[0]} for n, a, b_ in [('north', (150, -650), (150, -505)), ('west-middle', (-120, 150), (15, 150)),
          ('middle-east', (150, -85), (235, -115)), ('east-south', (125, 430), (-20, 450)), ('south', (-344.5, 440), (-344.5, 650))]]
# the S: in at the north, along the top arm, down the west side, east through the middle basin, down the east basin, west
# along the bottom and out at the south (each point 35 m+ from rock; small sand mounds up to 9 m are left as they are)
ROUTE = u([(150, -650), (150, -584), (150, -505), (100, -462), (0, -425), (-100, -405), (-200, -388), (-320, -355), (-420, -285), (-440, -150),
           (-420, 0), (-330, 100), (-210, 150), (-120, 150), (15, 150), (70, 95), (120, 0), (150, -85), (235, -115), (310, -60), (322, 90), (300, 250),
           (210, 380), (125, 430), (-20, 450), (-150, 445), (-280, 448), (-344.5, 440), (-344.5, 584), (-344.5, 650)])
GATES = [10, 15, 20] # numbered gates (CANYON): west side, middle basin, east basin; the rest only steer
PALMS = [[-284, 269], [41, 9]] # where the model's two palms stood, metres round the centre
def seg_dist(px, pz, a, b_):
    """distance across a cut from its centre line, square-ended (beyond either end: infinitely far, so a cut never
    reaches round its end into the basin it opens into)"""
    a = np.array(a); b_ = np.array(b_); d = b_ - a; t = ((px - a[0]) * d[0] + (pz - a[1]) * d[1]) / (d @ d)
    return np.where((t >= 0) & (t <= 1), np.abs((px - a[0]) * d[1] - (pz - a[1]) * d[0]) / np.sqrt(d @ d), np.inf)
gi = (np.arange(N) * st - half); GX, GZ = np.meshgrid(gi, gi) # local coords (x across columns, z down rows)
Hc = H.copy()
for ps in PASSES: m_c = seg_dist(GX, GZ, ps['a'], ps['b']) <= HW; Hc[m_c] = np.minimum(Hc[m_c], F)
# the route keeps clear of the rock (at least 40 m from anything 15 m over the floor)
from scipy import ndimage
rock = H > F + 15 / K; dist = ndimage.distance_transform_edt(~(rock & ~(Hc == F))) * st * K
for q in ROUTE[2:-2]:
    i, k = int(round((q[0] + half) / st)), int(round((q[1] + half) / st))
    print('route point (%.1f, %.1f): %.0f m above floor, %.0f m from rock' % (q[0], q[1], (H[k, i] - F) * K, dist[k, i]))
# the model with the rock in the passes cut away (its triangles over the passes and above the floor), then simplified
bb = bytearray(b); cut = 0
for q in prims:
    T = q['P'][q['I']]; c = T.mean(1); lx, lz = c[:, 0] - cx, c[:, 2] - cz
    inpass = np.zeros(len(T), bool)
    for ps in PASSES: inpass |= seg_dist(lx, lz, ps['a'], ps['b']) <= HW + 0.2
    kill = inpass & (c[:, 1] > F + 0.25)
    if kill.any():
        I = q['I'].copy(); I[kill] = I[kill][:, :1]; bb[B0 + q['off']:B0 + q['off'] + I.nbytes] = I.astype(q['dt']).tobytes(); cut += int(kill.sum())
print('cut %d triangles out for the passes' % cut)
open('/tmp/mtn_cut.glb', 'wb').write(bytes(bb))
subprocess.run([sys.executable, '-I', 'tools/rally_vehicle.py', '/tmp/mtn_cut.glb', OUT + 'mtn.glb', '--scale', str(K), '--tris', '100000', '--full', '^(Sand|Material\\.00[12])$', '--drop', '^(01_-_Default|bark)', '--maxtex', '1024',
                '--credit', '"Small Mountain Oasis Map" by TRYFIELD (Sketchfab), CC BY 4.0'], check=True)
# from the finished model, take out whatever still stands over a cut more than 2 m up
ob = bytearray(open(OUT + 'mtn.glb', 'rb').read()); oL = struct.unpack('<I', ob[12:16])[0]; oj = json.loads(ob[20:20 + oL]); oB0 = 20 + oL + 8
off_m = (ctr_tool - np.array([cx, F, cz])) * K; gone = 0
for nd in oj['nodes']:
    p = oj['meshes'][nd['mesh']]['primitives'][0]; a = oj['accessors'][p['attributes']['POSITION']]; bv = oj['bufferViews'][a['bufferView']]
    P = np.frombuffer(bytes(ob[oB0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0):]), CT[a['componentType']], a['count'] * 3).reshape(-1, 3).astype(np.float64)
    ex = p.get('extras') or {}
    if ex.get('q'): q = ex['q']; P = P * q[3] + np.array(q[:3])
    P = P + off_m; ia = oj['accessors'][p['indices']]; iv = oj['bufferViews'][ia['bufferView']]; dt = CT[ia['componentType']]; io_ = oB0 + iv.get('byteOffset', 0) + ia.get('byteOffset', 0)
    I = np.frombuffer(bytes(ob[io_:io_ + ia['count'] * np.dtype(dt).itemsize]), dt).reshape(-1, 3).copy(); T = P[I]; c = T.mean(1)
    inp = np.zeros(len(T), bool); core = np.zeros(len(T), bool)
    for ps in PASSES: dd = seg_dist(c[:, 0] / K, c[:, 2] / K, ps['a'], ps['b']); inp |= dd <= HW + 13 / K; core |= dd <= HW
    Lm = np.max(np.linalg.norm(T - np.roll(T, 1, axis=1), axis=2), axis=1)
    rockm = oj['materials'][p['material']]['name'] == 'Material.001' # long slivers are rock: the sand's long triangles are its floor
    kill = (rockm & inp | core) & (c[:, 1] > 2) # rock out to under the walls; any ground (the sandy slopes too) in the cut itself, where its own sand floor is
    if kill.any(): I[kill] = I[kill][:, :1]; ob[io_:io_ + I.nbytes] = I.astype(dt).tobytes(); gone += int(kill.sum())
open(OUT + 'mtn.glb', 'wb').write(bytes(ob)); print('after simplifying: %d triangles over the passes or stretched across them taken out' % gone)
# the ground you drive on is the finished model's (what you see), not the original's: its rock and sand, back in model units
Gs = []
for nd in oj['nodes']:
    p = oj['meshes'][nd['mesh']]['primitives'][0]
    if oj['materials'][p['material']]['name'] not in ('Material.001', 'Material.002', 'Sand'): continue
    a = oj['accessors'][p['attributes']['POSITION']]; bv = oj['bufferViews'][a['bufferView']]
    P = np.frombuffer(bytes(ob[oB0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0):]), CT[a['componentType']], a['count'] * 3).reshape(-1, 3).astype(np.float64)
    ex = p.get('extras') or {}
    if ex.get('q'): q = ex['q']; P = P * q[3] + np.array(q[:3])
    ia = oj['accessors'][p['indices']]; iv = oj['bufferViews'][ia['bufferView']]; dt = CT[ia['componentType']]; io_ = oB0 + iv.get('byteOffset', 0) + ia.get('byteOffset', 0)
    I = np.frombuffer(bytes(ob[io_:io_ + ia['count'] * np.dtype(dt).itemsize]), dt).reshape(-1, 3)
    I = I[(I[:, 0] != I[:, 1]) | (I[:, 1] != I[:, 2])]
    Gs.append(P[I] / K + ctr_tool)
H = raster(np.concatenate(Gs), cx, cz, half)
# in the cuts you drive on their sand floor (the game lays it at the basin floor); round them, the cracks left where the
# cut's edge triangles came out (a cell or two wide, down to the layer under the ground) are filled from either side
band = np.zeros_like(H, bool)
for ps in PASSES: band |= seg_dist(GX, GZ, ps['a'], ps['b']) <= HW
near = ndimage.distance_transform_edt(~band) * st * K <= 40
for A in (H,): A[near & ~band] = np.maximum(A, ndimage.grey_closing(A, size=(5, 5)))[near & ~band]
Hc = H.copy(); Hc[band] = F
# heights in metres above the floor, 16-bit
def q16(A):
    M = (A - F) * K; lo = -40.0; step = 0.006; return np.clip(np.round((M - lo) / step), 0, 65535).astype(np.uint16), lo, step
hc, lo, step = q16(Hc); ho, _, _ = q16(H)
open(OUT + 'mtn.bin', 'wb').write(struct.pack('<i3f', N, half * K, lo, step) + hc.tobytes() + ho.tobytes())
rock2 = H > F + 15 / K; dist2 = ndimage.distance_transform_edt(~(rock2 & ~(Hc == F))) * st * K
for q in ROUTE[2:-2]:
    i, k = int(round((q[0] + half) / st)), int(round((q[1] + half) / st))
    print('finished ground at route point (%.1f, %.1f): %.0f m above floor, %.0f m from rock' % (q[0], q[1], (H[k, i] - F) * K, dist2[k, i]))
# the rock's own texture for the cliffs and walls
for m in j['materials']:
    if m.get('name') == 'Material.001':
        ti = m['pbrMetallicRoughness']['baseColorTexture']['index']; im = j['images'][j['textures'][ti]['source']]; bv = j['bufferViews'][im['bufferView']]; o = bv.get('byteOffset', 0)
        rimg = Image.open(io.BytesIO(B[o:o + bv['byteLength']])).convert('RGB'); rimg.thumbnail((512, 512)); rimg.save(OUT + 'mtnrock.jpg', quality=85)
off = ((ctr_tool - np.array([cx, F, cz])) * K).round(3).tolist() # the model's origin from the centre at the floor
m_ = lambda pts: [[round(x * K, 2), round(z * K, 2)] for x, z in pts]
json.dump({'K': K, 'half': round(half * K, 2), 'hw': 32, 'model': off, 'passes': [{'name': p['name'], 'a': m_([p['a']])[0], 'b': m_([p['b']])[0]} for p in PASSES],
           'route': m_(ROUTE), 'gates': GATES, 'palms': PALMS, 'rim': round(float((H.max() - F) * K), 1)}, open(OUT + 'mtn.json', 'w'), indent=1)
print('model offset', off)
