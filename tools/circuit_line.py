# The racing line of a circuit model: the middle of its racing surface all the way round, for circuits whose model is an
# older layout than the timing data (Melbourne's model is the 2018 layout). The app drives on this line instead of the
# timing data's, so the cars follow the model's road (index.html, CIRCUIT_MODELS follow).
# How: the racing surface's cells (only the track itself: no pit lane, so the pit straight isn't split in two), the
# infield it encloses, then the line halfway between the infield's edge and the outside edge, traced as a contour.
# Writes <name>.line.json: { "pts": [x, z, x, z, ...] } in the model's own metres, a point every ~4 m, one loop.
# usage: python3 tools/circuit_line.py src.glb public/models/circuits/<name>.line.json --surface '^PAT_rolex\.004_65$'
import json, struct, sys, re, argparse
import numpy as np
from scipy import ndimage
from skimage import measure

ap = argparse.ArgumentParser(); ap.add_argument('src'); ap.add_argument('dst'); ap.add_argument('--surface', required=True); ap.add_argument('--cell', type=float, default=1.0); ap.add_argument('--close', type=int, default=2, help='cells to bridge gaps in the surface by'); ap.add_argument('--allholes', action='store_true', help='the infield is every area the road encloses, not just the biggest (a pit lane or link road splits it up)'); ap.add_argument('--png', default='')
a = ap.parse_args()
b = open(a.src, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B = b[20 + L + 8:]
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}; NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
def acc(i):
    x = j['accessors'][i]; bv = j['bufferViews'][x['bufferView']]; dt = CT[x['componentType']]; n = NC[x['type']]
    st = bv.get('byteStride'); off = bv.get('byteOffset', 0) + x.get('byteOffset', 0); isz = np.dtype(dt).itemsize
    if st and st != n * isz:
        raw = np.frombuffer(B, np.uint8, st * (x['count'] - 1) + n * isz, off)
        return np.lib.stride_tricks.as_strided(raw, (x['count'], n * isz), (st, 1)).copy().view(dt).reshape(-1, n)
    return np.frombuffer(B, dt, x['count'] * n, off).reshape(-1, n)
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
sre = re.compile(a.surface); tris = []
def walk(ni, M):
    n = j['nodes'][ni]; W = M @ nmat(n)
    if 'mesh' in n:
        for p in j['meshes'][n['mesh']]['primitives']:
            if 'material' not in p or not sre.search(j['materials'][p['material']].get('name', '')): continue
            P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
            I = acc(p['indices']).reshape(-1, 3).astype(np.int64) if 'indices' in p else np.arange(len(P)).reshape(-1, 3)
            tris.append(P[I][:, :, [0, 2]])
    for c in n.get('children', []): walk(c, W)
for r in j['scenes'][j.get('scene', 0)]['nodes']: walk(r, np.eye(4))
T = np.vstack(tris); C = a.cell
x0, z0 = T[..., 0].min() - 30, T[..., 1].min() - 30; nx, nz = int((T[..., 0].max() + 30 - x0) / C), int((T[..., 1].max() + 30 - z0) / C)
road = np.zeros((nz, nx), bool)
from skimage.draw import polygon
for t in T: rr, cc = polygon((t[:, 1] - z0) / C, (t[:, 0] - x0) / C, road.shape); road[rr, cc] = True
road = ndimage.binary_closing(road, iterations=a.close)
# the infield: the biggest area the track encloses
filled = ndimage.binary_fill_holes(road); holes = filled & ~road
lab, n = ndimage.label(holes); sizes = ndimage.sum(holes, lab, range(1, n + 1)); infield = lab == (1 + int(np.argmax(sizes)))
if a.allholes: infield = np.isin(lab, 1 + np.nonzero(sizes * C * C > 2000)[0])
outside = ~(infield | road)
lab2, _ = ndimage.label(outside); outside = lab2 == lab2[0, 0] # the area outside the circuit (other holes count as road)
f = ndimage.distance_transform_edt(~infield) - ndimage.distance_transform_edt(~outside) # zero halfway across the track
cs = measure.find_contours(f, 0.0); line = max(cs, key=len) # (row, col) = (z, x) in cells
pts = np.c_[x0 + (line[:, 1] + 0.5) * C, z0 + (line[:, 0] + 0.5) * C]
if a.png:
    from PIL import Image, ImageDraw
    im = Image.fromarray((road * 160 + infield * 60).astype(np.uint8)).convert('RGB'); d = ImageDraw.Draw(im)
    d.line([(float(c), float(r)) for r, c in line], fill=(255, 0, 0), width=3); im.thumbnail((900, 900)); im.save(a.png)
# smooth a little, then a point every 4 m
for _ in range(10): pts = 0.25 * np.roll(pts, 1, 0) + 0.5 * pts + 0.25 * np.roll(pts, -1, 0)
seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.r_[pts, pts[:1]], axis=0), axis=1))]; Ltot = seg[-1]
s = np.arange(0, Ltot, 4.0); closed = np.r_[pts, pts[:1]]
out = np.c_[np.interp(s, seg, closed[:, 0]), np.interp(s, seg, closed[:, 1])]
json.dump({'pts': [round(float(v), 2) for v in out.ravel()], 'length': round(float(Ltot), 1)}, open(a.dst, 'w'))
print('racing line: %d points, %.0f m round' % (len(out), Ltot))
