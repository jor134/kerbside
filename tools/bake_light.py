# Baked light and shadow for a circuit (index.html, KBBake): what the sun and sky reach, worked out once here so the
# headset only has to look it up. The models themselves aren't changed. Writes, next to them:
#   <name>.light.bin.gz  header int32 'KBL1', corner count, map w, h; float32 x0, z0, cell, sun x, y, z (model frame); then
#                        4 bytes a corner in the order the app reads the pieces: open sky, sun, on the ground map?, 0
#   <name>.light.jpg     the ground from above: sun shadow and open sky as one brightness
# usage: python3 tools/bake_light.py monza --parts 2 [--sun 0.70,0.60,0.38] [--px 4096]
import argparse, ctypes, gzip, os, re, struct, subprocess, time
import numpy as np, cv2
from bake_read import read_glb, read_road
ap = argparse.ArgumentParser(); ap.add_argument('name'); ap.add_argument('--parts', type=int, default=1); ap.add_argument('--sun', default='0.70,0.60,0.38'); ap.add_argument('--px', type=int, default=4096)
ap.add_argument('--rays', type=int, default=20); ap.add_argument('--reach', type=float, default=25)
a = ap.parse_args(); here = os.path.dirname(os.path.abspath(__file__)); base = os.path.join(here, '..', 'public', 'models', 'circuits', a.name)
so = '/tmp/bake_light.so'; subprocess.check_call(['gcc', '-O3', '-march=native', '-fno-math-errno', '-fopenmp', '-shared', '-fPIC', os.path.join(here, 'bake_light.c'), '-o', so, '-lm']); C = ctypes.CDLL(so)
S = np.array([float(x) for x in a.sun.split(',')], np.float32); S /= np.linalg.norm(S)
f_ = lambda x: x.ctypes.data_as(ctypes.POINTER(ctypes.c_float)); i_ = lambda x: x.ctypes.data_as(ctypes.POINTER(ctypes.c_int)); F = ctypes.c_float
t0 = time.time(); prims = []; texs = []; 
for k in range(a.parts):
    mats, pr = read_glb(base + ('.glb' if k == 0 else f'.{k + 1}.glb'))
    for i, m in enumerate(mats):
        q = [p for p in pr if p['mat'] == i]; A = up = 0
        for p in q: v = p['P'][p['idx'].reshape(-1, 3)]; n = np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]); A += np.linalg.norm(n, axis=1).sum() / 2; up += np.abs(n[:, 1]).sum() / 2
        m['ground'] = m['draw'] != 'cutout' and A > 400 and up / max(A, 1e-6) > 0.88 or m['draw'] != 'cutout' and up / max(A, 1e-6) > 0.7 and re.search('^grass|^sand|gravel', m['name'], re.I) is not None or m['draw'] == 'overlay' or (m['draw'] == 'cutout' and up / max(A, 1e-6) > 0.95); m['tex'] = -1; m['wide'] = A > 120000 and up / A > 0.965 # big flat ground whatever its name
        if m['draw'] == 'cutout' and m['img'] is not None: m['tex'] = len(texs); texs.append(np.ascontiguousarray(np.asarray(m['img'].convert('RGBA'))[..., 3]))
        if m['ground']: print('ground:', m['name'])
    for p in pr: p['m'] = mats[p['mat']]; prims.append(p)
V = []; UV = []; TX = []; CL = []; VN = []; CUT = []; OWN = []; off = 0
for p in prims:
    ix = p['idx'].reshape(-1, 3); m = p['m']; n = len(ix); V.append(p['P'][ix].reshape(n, 9)); VN.append(p['N'][ix].reshape(n, 9)); UV.append(p['uv'][ix].reshape(n, 6)); OWN.append(ix + off); off += len(p['P'])
    TX.append(np.full(n, m['tex'], np.int32)); terrain = m['ground'] and (m['wide'] or re.search('grass|grs|gravel|sand|^top[-_0-9]', m['name'], re.I)) # lies on the ground: casts no shadow (models leave loose bits of it in the air)
    CL.append(np.full(n, 0 if m['draw'] == 'overlay' or (m['ground'] and m['draw'] == 'cutout') else 4 if terrain else 2 if m['ground'] else 1, np.int32)); CUT.append(np.full(n, m['draw'] == 'cutout', np.int32))
cat = lambda L, t: np.ascontiguousarray(np.concatenate(L).astype(t)); V = cat(V, np.float32); VN = cat(VN, np.float32); UV = cat(UV, np.float32); TX = cat(TX, np.int32); CL = cat(CL, np.int32); CUT = cat(CUT, np.int32); OWN = cat(OWN, np.int64)
tp = (ctypes.POINTER(ctypes.c_uint8) * max(1, len(texs)))(*[t.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8)) for t in texs]); tw = np.array([t.shape[1] for t in texs], np.int32); th = np.array([t.shape[0] for t in texs], np.int32)
C.build(len(V), f_(V), f_(UV), i_(TX), i_(CL), tp, i_(tw), i_(th)); print(len(V), 'triangles,', off, 'corners, tree', round(time.time() - t0), 's', flush=True)
# the ground map: the road and 45 m round it
G = read_road(base + '.road.bin' + ('' if os.path.exists(base + '.road.bin') else '.gz')); on = np.argwhere(G['sd'] <= 0); M = 45; c = G['cell']
x0 = G['x0'] + on[:, 1].min() * c - M; x1 = G['x0'] + on[:, 1].max() * c + M; z0 = G['z0'] + on[:, 0].min() * c - M; z1 = G['z0'] + on[:, 0].max() * c + M
cell = max(x1 - x0, z1 - z0) / a.px; W = int((x1 - x0) / cell) & ~3; H = int((z1 - z0) / cell) & ~3; print('map', W, H, 'cell %.2f m' % cell)
gx = ((x0 + (np.arange(W) + 0.5) * cell - G['x0']) / c - 0.5).astype(np.float32); gz = ((z0 + (np.arange(H) + 0.5) * cell - G['z0']) / c - 0.5).astype(np.float32)
top = np.ascontiguousarray(cv2.remap(G['h'].astype(np.float32), np.tile(gx, (H, 1)), np.tile(gz[:, None], (1, W)), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) + 2.5)
ht = np.zeros((H, W), np.float32); sun = np.zeros((H, W), np.float32); C.groundsun(W, H, F(x0), F(z0), F(cell), f_(top), f_(S), 8, f_(ht), f_(sun)); print('ground sun', round(time.time() - t0), 's, no ground under', float(np.isnan(ht).mean()).__round__(3), flush=True)
w2, h2 = W // 2, H // 2; hs = np.ascontiguousarray(ht[::2, ::2][:h2, :w2]); sk = np.zeros((h2, w2), np.float32); C.groundsky(w2, h2, F(x0), F(z0), F(cell * 2), f_(hs), 40, F(a.reach), f_(sk)); print('ground sky', round(time.time() - t0), 's', flush=True)
sk = cv2.resize(cv2.GaussianBlur(sk, (0, 0), 0.8), (W, H), interpolation=cv2.INTER_LINEAR)
# corners
out = np.zeros((len(V) * 3, 3), np.float32); C.corners(len(V), f_(V), f_(VN), i_(CUT), f_(S), a.rays, F(a.reach), f_(out)); print('corners', round(time.time() - t0), 's', flush=True)
own = OWN.reshape(-1); P = np.zeros((off, 3), np.float32); P[own] = V.reshape(-1, 3); NN = np.zeros((off, 3), np.float32); NN[own] = VN.reshape(-1, 3); isg = np.zeros(off, bool); isg[own] = np.repeat(np.concatenate([np.full(len(p['idx']) // 3, p['m']['ground']) for p in prims]), 3)
key = np.concatenate([np.rint(P * 50).astype(np.int32), np.rint(NN * 4).astype(np.int32)], 1); _, inv = np.unique(np.ascontiguousarray(key).view([('', np.int32)] * 6), return_inverse=True); inv = inv.reshape(-1) # corners at the same place facing the same way share their light: no seams
acc = [np.bincount(inv[own], out[:, k], inv.max() + 1) for k in range(3)]; w = np.maximum(acc[2], 1e-12); sky = (acc[0] / w)[inv]; sn = (acc[1] / w)[inv]
u = (P[:, 0] - x0) / cell - 0.5; v = (P[:, 2] - z0) / cell - 0.5; hh = ht[np.clip(np.rint(v), 0, H - 1).astype(int), np.clip(np.rint(u), 0, W - 1).astype(int)]; hh = np.where(np.isnan(hh), P[:, 1], hh)
gr = isg & (np.abs(NN[:, 1]) > 0.5) & ((np.abs(P[:, 1] - hh) < 1.5) | (u < 0) | (v < 0) | (u > W) | (v > H))
B = np.zeros((off, 4), np.uint8); B[:, 0] = np.clip(sky * 255, 0, 255); B[:, 1] = np.clip(sn * 255, 0, 255); B[:, 2] = gr * 255
open(base + '.light.bin.gz', 'wb').write(gzip.compress(struct.pack('<4s3i6f', b'KBL1', off, W, H, x0, z0, cell, *S) + B.tobytes(), 9))
np.savez_compressed('/tmp/bake/' + a.name + '.npz', sun=(sun * 255).astype(np.uint8), sky=(np.clip(sk, 0, 1) * 255).astype(np.uint8))
sn_ = cv2.GaussianBlur(sun, (0, 0), 0.65)
mix = 0.45 * np.clip(sk, 0, 1) + 0.55 * np.clip(sn_, 0, 1); cv2.imwrite(base + '.light.jpg', (mix * 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 88])
print('sky mean %.2f sun mean %.2f; ground corners %.2f; files %.1f + %.1f MB; %d s' % (sky.mean(), sn.mean(), gr.mean(), os.path.getsize(base + '.light.bin.gz') / 1e6, os.path.getsize(base + '.light.jpg') / 1e6, time.time() - t0))
