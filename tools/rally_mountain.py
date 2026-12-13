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
def raster(G, cx, cz, half, fill=True):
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
    if fill and miss.any():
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
GATES = [10, 16, 20] # numbered gates (CANYON): west side, middle basin, east basin; the rest only steer
PALMS = [[-284, 269], [41, 9]] # where the model's two palms stood, metres round the centre
# The cuts are sand valleys: a floor at the basin floor HW2 either side of the centre line, then sides rising at S_CUT,
# round the ends too (the distance is to the centre segment, ends included), so a cut opens into a basin, and out at the
# rim into the sand bank outside (rally.js: the same slope and floor width), with no face left square. Everything over
# that shape comes out of the model (rock and sand alike); the game lays sand on it, and the rock comes out of the sand
# wherever the slope meets it.
S_CUT = 1.4; HW2 = 38 / K # sides at 54 degrees: as little of the ridges round a cut taken as will still let it open out
def seg_dist(px, pz, a, b_):
    a = np.array(a); b_ = np.array(b_); d = b_ - a; t = np.clip(((px - a[0]) * d[0] + (pz - a[1]) * d[1]) / (d @ d), 0, 1)
    return np.hypot(px - (a[0] + t * d[0]), pz - (a[1] + t * d[1]))
def vee(px, pz): # the cuts' surface: lowest over all of them
    v = np.full(np.shape(px), np.inf)
    for ps in PASSES: v = np.minimum(v, F + S_CUT * np.maximum(0, seg_dist(px, pz, ps['a'], ps['b']) - HW2))
    return v
gi = (np.arange(N) * st - half); GX, GZ = np.meshgrid(gi, gi) # local coords (x across columns, z down rows)
V = vee(GX, GZ); Hc = np.minimum(H, V)
from scipy import ndimage
for q in ROUTE[2:-2]:
    i, k = int(round((q[0] + half) / st)), int(round((q[1] + half) / st))
    print('route point (%.0f, %.0f m): ground %.0f m above floor' % (q[0] * K, q[1] * K, (Hc[k, i] - F) * K))
# the model with everything over the cuts' surface taken out (a triangle goes if any of it is more than 0.3 m over it, so nothing sticks up through the valley; the sand is laid wherever the ground went down at all, so it always covers the gap)
bb = bytearray(b); cut = 0; holes = []
for q in prims:
    if q['mat'] not in ('Material.001', 'Material.002', 'Sand'): continue
    T = q['P'][q['I']]; c = T.mean(1); kill = (T[:, :, 1] - vee(T[:, :, 0] - cx, T[:, :, 2] - cz)).max(1) > 0.3 / K
    if kill.any():
        I = q['I'].copy(); I[kill] = I[kill][:, :1]; bb[B0 + q['off']:B0 + q['off'] + I.nbytes] = I.astype(q['dt']).tobytes(); cut += int(kill.sum())
        holes.append(T[kill])
print('cut %d triangles out for the cuts' % cut)
open('/tmp/mtn_cut.glb', 'wb').write(bytes(bb))
subprocess.run([sys.executable, '-I', 'tools/rally_vehicle.py', '/tmp/mtn_cut.glb', OUT + 'mtn.glb', '--scale', str(K), '--tris', '0', '--drop', '^(01_-_Default|bark)', '--maxtex', '1024',
                '--credit', '"Small Mountain Oasis Map" by TRYFIELD (Sketchfab), CC BY 4.0'], check=True)
# heights in metres above the floor, 16-bit
def q16(A):
    M = (A - F) * K; lo = -40.0; step = 0.006; return np.clip(np.round((M - lo) / step), 0, 65535).astype(np.uint16), lo, step
# every grid cell under a triangle taken out is marked (a few cm under the model's ground where the cuts didn't lower
# it), so the game's sand covers every gap, however far a big triangle reached
foot = raster(np.concatenate(holes), cx, cz, half, fill=False) > -np.inf
Hc = np.where(foot & (Hc > H - 0.05 / K), H - 0.05 / K, Hc)
print('cells marked under removed triangles: %d' % foot.sum())
hc, lo, step = q16(Hc); ho, _, _ = q16(H) # the ground as the model had it, and as you drive it (the cuts' sand where lower)
open(OUT + 'mtn.bin', 'wb').write(struct.pack('<i3f', N, half * K, lo, step) + hc.tobytes() + ho.tobytes())
# the rock's own texture for the cliffs and walls
for m in j['materials']:
    if m.get('name') == 'Material.001':
        ti = m['pbrMetallicRoughness']['baseColorTexture']['index']; im = j['images'][j['textures'][ti]['source']]; bv = j['bufferViews'][im['bufferView']]; o = bv.get('byteOffset', 0)
        rimg = Image.open(io.BytesIO(B[o:o + bv['byteLength']])).convert('RGB'); rimg.thumbnail((512, 512)); rimg.save(OUT + 'mtnrock.jpg', quality=85)
off = ((ctr_tool - np.array([cx, F, cz])) * K).round(3).tolist() # the model's origin from the centre at the floor
m_ = lambda pts: [[round(x * K, 2), round(z * K, 2)] for x, z in pts]
json.dump({'K': K, 'half': round(half * K, 2), 'hw': 32, 'model': off, 'passes': [{'name': p['name'], 'a': m_([p['a']])[0], 'b': m_([p['b']])[0]} for p in PASSES],
           'cut': {'s': S_CUT, 'hw2': round(HW2 * K, 2)}, 'route': m_(ROUTE), 'gates': GATES, 'palms': PALMS, 'rim': round(float((H.max() - F) * K), 1)}, open(OUT + 'mtn.json', 'w'), indent=1)
print('model offset', off)
