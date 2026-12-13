# A whole circuit for race mode, from one of Dave Love's circuit models (Sketchfab, CC BY 4.0).
# Kept in the model's own frame (metres, y up); the app lines it up with the track from the timing data when a race
# loads (index.html, CIRCUIT_MODELS). Also writes a road grid next to it, which is what the app lines it up with:
#   <name>.road.bin: header int32[4] = nx, nz, cell (cm), 0; float32[4] = x0, z0 (model metres, cell 0's corner), y0, 0;
#   then int16[nz*nx] signed distance to the road edge in decimetres (minus = on the road, that far in from its edge),
#   then int16[nz*nx] road height in centimetres above y0 (where there's road; elsewhere the nearest road's);
#   if header[3] is 1, then uint8[nz*nx] walls (1 = a wall, guardrail or tyre wall stands in that cell).
# Materials named in DROP are left out (grass tufts, the people, the densest fences), to keep it light enough for a
# headset; materials named in ROAD are the racing surface. Textures are cut to MAXTEX px; ones with no transparency
# become JPEGs. Normals are signed bytes (the app's own reader expects that, garage.js loadSpa).
# usage: python3 tools/circuit_model.py src.glb public/models/circuits/<name>.glb --road 'Asphalt|groove' --drop 'grass_straws|Gitter'
import json, struct, sys, io, re, argparse
import numpy as np
from PIL import Image
from scipy import ndimage

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('dst')
ap.add_argument('--road', required=True, help='regex of the racing-surface material names')
ap.add_argument('--drop', default='', help='regex of material names to leave out')
ap.add_argument('--walls', default='', help='regex of the wall / guardrail / tyre-wall material names (the cars bounce off them)')
ap.add_argument('--maxtex', type=int, default=4096)
ap.add_argument('--overlay', default='', help='regex of material names drawn as see-through layers over the road by their texture\'s transparency even where the source calls them opaque (Le Mans: rubber marks, painted lines)')
ap.add_argument('--alphacut', default='', help='regex of material names to cut out by their texture\'s transparency even where the source calls them opaque (trees, bushes, fences in models whose exporter dropped the alpha mode)')
ap.add_argument('--texcap', default='', help="'regex=px;regex=px': those materials' textures cut to px instead of --maxtex (a texture shared by several materials gets the largest); the first matching regex counts")
ap.add_argument('--rebrand', default='', help="'Material:x,y,w,h;x,y,w,h|Material2:...': sponsor boards in that material's texture (pixels, at the original size) painted over with plain PITSIDE boards")
ap.add_argument('--keyblack', default='', help='regex of material names whose textures have a black background instead of transparency (bushes, decals): black becomes see-through')
ap.add_argument('--dropcubes', default='', help='regex of materials whose stray little boxes (a lone cube of at most 12 triangles, under 3 m) are placeholders to leave out, e.g. grass-textured cubes on the grid')
ap.add_argument('--cut', default='', help="'x,y,z,r[,regex[,ymin]];...': leave out every triangle centred within r metres of those points (stray pieces, e.g. a placeholder cube on the track); with a material regex, only those materials, within r metres across (any height), and above ymin")
ap.add_argument('--steel', default='', help='regex of shiny-metal material names (guardrails, steelwork) whose near-black texture areas only looked like metal through reflections the app does not draw: lifted to galvanised grey')
ap.add_argument('--smooth', type=int, default=0, help='median-filter the road heights over this many cells (odd, e.g. 5): where old and new layouts or patches overlap at slightly different heights, cars would otherwise bounce')
ap.add_argument('--minwall', type=int, default=5, help='wall pieces shorter than this many cells are left out of the wall grid')
ap.add_argument('--plain', default='', help='regex of materials whose texture becomes one flat colour (its most common one), shape and transparency kept: a branded tent or banner with the logo gone')
ap.add_argument('--whitegrey', type=float, default=0.68, help='grey that big untextured white parts become (0..1)')
ap.add_argument('--tint', default='', help="'regex=k;regex=k': multiply those materials' textures by k (tone down glaring flat paint)")
ap.add_argument('--ground', type=int, default=1, help='1: heights off the road come from the model ground beside it (0: the nearest road)')
ap.add_argument('--cell', type=float, default=2.0)
ap.add_argument('--unit', type=float, default=1.0, help='metres per model unit')
ap.add_argument('--decimate', default='', help="'regex=fraction;regex=fraction': simplify those materials to that share of their triangles (tools/qem.c, built to /tmp/qem)")
a = ap.parse_args()

b = open(a.src, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B = b[20 + L + 8:]
# some exports give every material the same name: then each becomes name#index (its place in the file), so the
# options below can still pick them out one by one
_names = [m_.get('name', '') for m_ in j['materials']]
if len(set(_names)) < len(_names):
    for i_, m_ in enumerate(j['materials']): m_['name'] = '%s#%d' % (m_.get('name', 'm'), i_)
    print('material names repeat: renamed to name#index')
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5122: np.int16, 5121: np.uint8, 5120: np.int8}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
def acc(i):
    x = j['accessors'][i]; bv = j['bufferViews'][x['bufferView']]; dt = CT[x['componentType']]; n = NC[x['type']]
    st = bv.get('byteStride'); off = bv.get('byteOffset', 0) + x.get('byteOffset', 0); isz = np.dtype(dt).itemsize
    if st and st != n * isz:
        raw = np.frombuffer(B, np.uint8, st * (x['count'] - 1) + n * isz, off)
        out = np.lib.stride_tricks.as_strided(raw, (x['count'], n * isz), (st, 1)).copy().view(dt).reshape(-1, n)
    else: out = np.frombuffer(B, dt, x['count'] * n, off).reshape(-1, n)
    if x.get('normalized'): out = out.astype(np.float32) / np.iinfo(dt).max
    return out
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
            if p.get('mode', 4) != 4: continue
            P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3] * a.unit
            N = acc(p['attributes']['NORMAL']).astype(float) @ np.linalg.inv(W[:3, :3]).T if 'NORMAL' in p['attributes'] else np.tile([0, 1.0, 0], (len(P), 1))
            N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
            UV = acc(p['attributes']['TEXCOORD_0']).astype(np.float32) if 'TEXCOORD_0' in p['attributes'] else np.zeros((len(P), 2), np.float32)
            # KHR_texture_transform on the material's colour texture: baked into the coordinates (the app ignores it)
            mt = j['materials'][p['material']] if 'material' in p else {}
            tt = mt.get('pbrMetallicRoughness', {}).get('baseColorTexture', {}).get('extensions', {}).get('KHR_texture_transform')
            if tt:
                sc = np.array(tt.get('scale', [1, 1]), np.float32); r = tt.get('rotation', 0); o = np.array(tt.get('offset', [0, 0]), np.float32)
                U = UV * sc; c_, s_ = np.cos(r), np.sin(r); UV = np.c_[c_ * U[:, 0] + s_ * U[:, 1], -s_ * U[:, 0] + c_ * U[:, 1]].astype(np.float32) + o
            I = acc(p['indices']).reshape(-1, 3).astype(np.int64) if 'indices' in p else np.arange(len(P)).reshape(-1, 3)
            parts.append(dict(mi=p.get('material', -1), P=P, N=N, UV=UV, I=I))
    for c in n.get('children', []): walk(c, W)
for r in j['scenes'][j.get('scene', 0)]['nodes']: walk(r, np.eye(4))
for cut_ in [x.split(',') for x in a.cut.split(';') if x]:
    cx, cy, cz, cr = map(float, cut_[:4]); cre = re.compile(cut_[4]) if len(cut_) > 4 and cut_[4] else None; cymin = float(cut_[5]) if len(cut_) > 5 else -1e9
    for p in parts:
        if cre and not cre.search(j['materials'][p['mi']].get('name', '') if p['mi'] >= 0 else ''): continue
        cen = p['P'][p['I']].mean(1); far = (np.linalg.norm((cen - [cx, cy, cz])[:, [0, 2]], axis=1) > cr) if cre else (np.linalg.norm(cen - [cx, cy, cz], axis=1) > cr)
        far |= cen[:, 1] < cymin
        if not far.all(): print('cut %d triangles of %s near %g,%g,%g' % ((~far).sum(), j['materials'][p['mi']].get('name') if p['mi'] >= 0 else '-', cx, cy, cz)); p['I'] = p['I'][far]
mname = lambda mi: j['materials'][mi].get('name', 'm%d' % mi) if mi >= 0 else 'none'
if a.dropcubes:
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    dc_re, ndc = re.compile(a.dropcubes), 0
    for p in parts:
        if not dc_re.search(mname(p['mi'])) or not len(p['I']): continue
        key = np.unique(np.round(p['P'], 3), axis=0, return_inverse=True)[1].reshape(-1); I2 = key[p['I']]; nv = key.max() + 1
        e = np.r_[I2[:, [0, 1]], I2[:, [1, 2]]]; nc, lab = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(nv, nv)), directed=False)
        tl = lab[I2[:, 0]]; cnt = np.bincount(tl, minlength=nc)
        Pk = np.zeros((nv, 3)); Pk[key] = p['P']; lo = np.full((nc, 3), 1e9); hi = np.full((nc, 3), -1e9); np.minimum.at(lo, lab, Pk); np.maximum.at(hi, lab, Pk)
        cube = (cnt <= 12) & ((hi - lo).max(1) < 3) & ((hi - lo).min(1) > 0.3)
        if cube[tl].any(): ndc += int(cube.sum()); p['I'] = p['I'][~cube[tl]]
    print('left out %d little placeholder boxes' % ndc)
road_re, drop_re = re.compile(a.road), re.compile(a.drop) if a.drop else None
DEC = [tuple(x.rsplit('=', 1)) for x in a.decimate.split(';') if x]

# ---- the road grid ----
RT = np.vstack([p['P'][p['I']] for p in parts if road_re.search(mname(p['mi']))]) # triangles, (n, 3, 3)
x0, z0 = RT[:, :, 0].min() - 40, RT[:, :, 2].min() - 40; x1, z1 = RT[:, :, 0].max() + 40, RT[:, :, 2].max() + 40
C = a.cell; nx, nz = int(np.ceil((x1 - x0) / C)), int(np.ceil((z1 - z0) / C))
H = np.full((nz, nx), -np.inf)
for t in RT: # rasterise each road triangle: cell centres inside it get its height
    xs, zs = (t[:, 0] - x0) / C - 0.5, (t[:, 2] - z0) / C - 0.5
    i0, i1 = max(0, int(np.floor(xs.min()))), min(nx - 1, int(np.ceil(xs.max()))); k0, k1 = max(0, int(np.floor(zs.min()))), min(nz - 1, int(np.ceil(zs.max())))
    if i1 < i0 or k1 < k0: continue
    gx, gz = np.meshgrid(np.arange(i0, i1 + 1), np.arange(k0, k1 + 1))
    ax, az, bx, bz, cx, cz = xs[0], zs[0], xs[1], zs[1], xs[2], zs[2]
    d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
    if abs(d) < 1e-9: # a sliver: mark the cells under its corners
        for q in range(3):
            ii, kk = int(round(xs[q])), int(round(zs[q]))
            if 0 <= ii < nx and 0 <= kk < nz: H[kk, ii] = max(H[kk, ii], t[q, 1])
        continue
    l1 = ((bz - cz) * (gx - cx) + (cx - bx) * (gz - cz)) / d; l2 = ((cz - az) * (gx - cx) + (ax - cx) * (gz - cz)) / d; l3 = 1 - l1 - l2
    m = (l1 >= -0.05) & (l2 >= -0.05) & (l3 >= -0.05)
    if m.any():
        y = l1 * t[0, 1] + l2 * t[1, 1] + l3 * t[2, 1]
        sub = H[k0:k1 + 1, i0:i1 + 1]; sub[m] = np.maximum(sub[m], y[m])
road = np.isfinite(H)
road = ndimage.binary_closing(road, iterations=1) | road # fill pinholes between triangles
outside = ndimage.distance_transform_edt(~road) * C; inside = ndimage.distance_transform_edt(road) * C
sd = np.where(road, -inside, outside)
# height everywhere = the nearest road cell's height (so a point just off the road still gets a sensible height)
Hf = np.where(np.isfinite(H), H, np.nan)
idx = ndimage.distance_transform_edt(~np.isfinite(Hf), return_distances=False, return_indices=True)
Hn = Hf[idx[0], idx[1]]
if a.smooth > 1: # median over the neighbourhood, then a light blur: steps between overlapping road pieces go, real slopes stay
    Hn = ndimage.gaussian_filter(ndimage.median_filter(Hn, size=a.smooth), a.smooth / 4)
# Off the road: the model's own ground (grass, gravel, run-off, kerbs), so a car that runs wide sits on it instead of
# sinking under a bank that rises beside the track. Flat-ish triangles of every other material, within 60 m of the road;
# per cell the surface nearest the road's height there (so a bridge or a grandstand roof overhead doesn't count).
if a.ground:
    near = (sd > 0) & (sd <= 60)
    best = np.full((nz, nx), np.inf); G = np.full((nz, nx), np.nan); wre_ = re.compile(a.walls) if a.walls else None; ng = 0
    for p in parts:
        nm = mname(p['mi'])
        if road_re.search(nm) or (drop_re and drop_re.search(nm)) or (wre_ and wre_.search(nm)): continue
        T = p['P'][p['I']]
        if not len(T): continue
        cr = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); ln = np.linalg.norm(cr, axis=1) + 1e-12
        T = T[(np.abs(cr[:, 1]) / ln > 0.8)]
        for t in T:
            xs, zs = (t[:, 0] - x0) / C - 0.5, (t[:, 2] - z0) / C - 0.5
            i0, i1 = max(0, int(np.floor(xs.min()))), min(nx - 1, int(np.ceil(xs.max()))); k0, k1 = max(0, int(np.floor(zs.min()))), min(nz - 1, int(np.ceil(zs.max())))
            if i1 < i0 or k1 < k0 or not near[k0:k1 + 1, i0:i1 + 1].any(): continue
            gx, gz = np.meshgrid(np.arange(i0, i1 + 1), np.arange(k0, k1 + 1))
            ax, az, bx, bz, cx, cz = xs[0], zs[0], xs[1], zs[1], xs[2], zs[2]
            d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
            if abs(d) < 1e-9: continue
            l1 = ((bz - cz) * (gx - cx) + (cx - bx) * (gz - cz)) / d; l2 = ((cz - az) * (gx - cx) + (ax - cx) * (gz - cz)) / d; l3 = 1 - l1 - l2
            m = (l1 >= -0.05) & (l2 >= -0.05) & (l3 >= -0.05) & near[k0:k1 + 1, i0:i1 + 1]
            if not m.any(): continue
            y = l1 * t[0, 1] + l2 * t[1, 1] + l3 * t[2, 1]; dy = np.abs(y - Hn[k0:k1 + 1, i0:i1 + 1])
            m &= (dy < 12) & (dy < best[k0:k1 + 1, i0:i1 + 1])
            if m.any(): best[k0:k1 + 1, i0:i1 + 1][m] = dy[m]; G[k0:k1 + 1, i0:i1 + 1][m] = y[m]; ng += 1
    have = np.isfinite(G); Hn = np.where(have, G, Hn)
    print('ground beside the road: %d cells from %d triangles' % (int(have.sum()), ng))
y0 = float(np.nanmin(Hn))
# walls: cells any wall triangle passes through (its corners and edge points, every half cell)
W = np.zeros((nz, nx), np.uint8)
if a.walls:
    wre = re.compile(a.walls); nw = 0
    for p in parts:
        if not wre.search(mname(p['mi'])): continue
        T = p['P'][p['I']]
        for q0, q1 in ((0, 1), (1, 2), (2, 0)):
            A, Bq = T[:, q0], T[:, q1]; L = np.linalg.norm((Bq - A)[:, [0, 2]], axis=1); k = np.maximum(1, np.ceil(L / (C / 2))).astype(int)
            for kk in np.unique(k):
                sel = k == kk; f = np.linspace(0, 1, kk + 1)
                pts = A[sel][:, None, :] * (1 - f[None, :, None]) + Bq[sel][:, None, :] * f[None, :, None]
                ii = ((pts[..., 0] - x0) / C).astype(int).ravel(); zz = ((pts[..., 2] - z0) / C).astype(int).ravel()
                ok = (ii >= 0) & (ii < nx) & (zz >= 0) & (zz < nz); W[zz[ok], ii[ok]] = 1
        nw += len(T)
    lab_, nlab_ = ndimage.label(W, structure=np.ones((3, 3))); sz_ = ndimage.sum(W, lab_, range(1, nlab_ + 1)) # lone boxes and signs on the grass
    small_ = np.isin(lab_, 1 + np.nonzero(sz_ < a.minwall)[0]); W[small_] = 0                                    # aren't barriers: a car shouldn't bounce off them
    print('walls: %d triangles, %d cells (%d cells of short pieces left out)' % (nw, int(W.sum()), int(small_.sum())))
grid = struct.pack('<4i', nx, nz, int(round(C * 100)), 1 if a.walls else 0) + struct.pack('<4f', x0, z0, y0, 0)
grid += np.clip(np.round(sd * 10), -32767, 32767).astype('<i2').tobytes() + np.clip(np.round((Hn - y0) * 100), -32767, 32767).astype('<i2').tobytes()
if a.walls: grid += W.tobytes() # then uint8[nz*nx]: 1 = a wall, guardrail or tyre wall stands here
gdst = re.sub(r'\.glb$', '', a.dst) + '.road.bin'; open(gdst, 'wb').write(grid)
print('road grid %dx%d at %.1f m: %d road cells (%.1f km² of road), height %.1f to %.1f m -> %s (%d KB)' % (nx, nz, C, road.sum(), road.sum() * C * C / 1e6, y0, float(np.nanmax(Hn)), gdst, len(grid) // 1024))

# ---- the model ----
bin_ = bytearray(); views = []; accs = []
def put(data, target=None):
    while len(bin_) % 4: bin_.append(0)
    vv = {'buffer': 0, 'byteOffset': len(bin_), 'byteLength': len(data)}
    if target: vv['target'] = target
    views.append(vv); bin_.extend(data); return len(views) - 1
def acc_put(arr, ctype, typ, minmax=False, target=34962):
    x = {'bufferView': put(arr.tobytes(), target), 'componentType': ctype, 'count': len(arr), 'type': typ}
    if minmax: x['min'] = arr.min(0).tolist(); x['max'] = arr.max(0).tolist()
    accs.append(x); return len(accs) - 1
def image(i):
    im = j['images'][i]; bv = j['bufferViews'][im['bufferView']]; o = bv.get('byteOffset', 0); return Image.open(io.BytesIO(B[o:o + bv['byteLength']]))
img_of = {}; images = []
# Sponsor logos in the circuits' advertising boards are other companies' trademarks: each listed board is painted over
# in its own background colour (the most common colour along its edge) with PITSIDE across it.
from PIL import ImageDraw, ImageFont
REB = {}
for part in [x for x in a.rebrand.split('|') if x]:
    mn_, rects = part.rsplit(':', 1); REB[mn_] = [('full',) if r == 'full' else tuple(int(v) for v in r.split(',')) for r in rects.split(';') if r] # 'full' = the whole texture is one board
REB_SRC = {}
for mi_, m_ in enumerate(j['materials']):
    t_ = m_.get('pbrMetallicRoughness', {}).get('baseColorTexture')
    if t_ and m_.get('name') in REB: REB_SRC.setdefault(j['textures'][t_['index']]['source'], []).extend(REB[m_['name']])
# fences, grilles and nets drawn as bars on solid black (no transparency in the texture): the black is the gaps, so it
# becomes see-through, found by name and a mostly-black texture
AUTO_KEY = set()
for m_ in j['materials']:
    t_ = m_.get('pbrMetallicRoughness', {}).get('baseColorTexture'); nm_ = m_.get('name', '')
    if not t_ or m_.get('alphaMode') in ('BLEND', 'MASK') or nm_ in REB: continue # a repainted board stays a board
    im_ = image(j['textures'][t_['index']]['source'])
    if im_.mode in ('RGBA', 'LA') and im_.convert('RGBA').getchannel('A').getextrema()[0] < 250: continue
    px_ = np.asarray(im_.convert('RGB').resize((64, 64))).astype(int); blk_ = px_.max(axis=2) < 14; fr_ = blk_.mean()
    if re.search(r'(?i)fence|grill|grid|net|mesh|wire|(?<!tent)rail|gitter|barbed|scaffold', nm_) and (px_.max(axis=2) < 22).mean() > 0.25:
        AUTO_KEY.add(nm_); print('  bars on black -> see-through: ' + nm_); continue
    # trees and bushes cut out on a black background instead of with transparency: the black border is the gaps
    if 0.2 < fr_ < 0.9 and blk_[0].mean() + blk_[-1].mean() + blk_[:, 0].mean() + blk_[:, -1].mean() > 2.4:
        rest_ = px_[~blk_].mean(0)
        if rest_[1] > rest_[0] + 4 and rest_[1] > rest_[2] + 4: AUTO_KEY.add(nm_); print('  plants on black -> see-through: ' + nm_)
TINT_SRC = {}
for part_ in [x for x in a.tint.split(';') if x]:
    rx_, k_ = part_.rsplit('=', 1)
    for m_ in j['materials']:
        t_ = m_.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        if t_ and re.search(rx_, m_.get('name', '')): TINT_SRC[j['textures'][t_['index']]['source']] = float(k_)
PLAIN_SRC = set()
for m_ in j['materials']:
    t_ = m_.get('pbrMetallicRoughness', {}).get('baseColorTexture')
    if t_ and a.plain and re.search(a.plain, m_.get('name', '')): PLAIN_SRC.add(j['textures'][t_['index']]['source'])
def plain(im): # the most common colour of the visible pixels everywhere, with the texture's own light and shade kept faintly
    rgba = np.asarray(im.convert('RGBA')).astype(np.float32); vis = rgba[..., 3] > 128
    px = rgba[vis][:, :3] if vis.any() else rgba[..., :3].reshape(-1, 3)
    q = (px // 32).astype(int); keys, cnt = np.unique(q[:, 0] * 64 + q[:, 1] * 8 + q[:, 2], return_counts=True)
    top = keys[cnt.argmax()]; base = px[(q[:, 0] * 64 + q[:, 1] * 8 + q[:, 2]) == top].mean(0)
    lum = rgba[..., :3].mean(2, keepdims=True); shade = 0.85 + 0.15 * np.clip(lum / max(float(px.mean()), 1), 0, 1.5)
    rgba[..., :3] = np.clip(base * shade, 0, 255); return Image.fromarray(rgba.astype(np.uint8), 'RGBA')
STEEL_SRC = set()
for m_ in j['materials']:
    t_ = m_.get('pbrMetallicRoughness', {}).get('baseColorTexture')
    if t_ and a.steel and re.search(a.steel, m_.get('name', '')): STEEL_SRC.add(j['textures'][t_['index']]['source'])
# and automatically: a texture that's mostly pure black on a shiny material (chrome, polished steel), or almost all black
# whatever the finish, only looked right with reflections; flat black reads as a hole, so it goes grey too
for m_ in j['materials']:
    t_ = m_.get('pbrMetallicRoughness', {}).get('baseColorTexture'); nm_ = m_.get('name', '')
    if not t_ or road_re.search(nm_) or nm_ in AUTO_KEY or (a.keyblack and re.search(a.keyblack, nm_)) or m_.get('alphaMode') in ('BLEND', 'MASK'): continue
    src_ = j['textures'][t_['index']]['source']
    if src_ in STEEL_SRC: continue
    px_ = np.asarray(image(src_).convert('RGB').resize((64, 64))).max(axis=2); black_ = (px_ < 22).mean()
    pb_ = m_.get('pbrMetallicRoughness', {}); spec_ = m_.get('extensions', {}).get('KHR_materials_specular', {}).get('specularFactor', 0.5)
    shiny_ = pb_.get('metallicFactor', 1) >= 0.5 or pb_.get('roughnessFactor', 1) <= 0.45 or spec_ >= 0.8
    if (shiny_ and black_ > 0.5) or black_ > 0.85: STEEL_SRC.add(src_); print('  black texture -> grey: %s (%.0f%% black%s)' % (nm_, black_ * 100, ', shiny' if shiny_ else ''))
def steel(im): # near-black -> galvanised grey, shading kept; colours already lighter than the grey stay as they are
    A = np.asarray(im.convert('RGBA')).astype(np.float32); rgb = A[..., :3]; lum = rgb.mean(2, keepdims=True)
    grey = np.array([132, 138, 142], np.float32) * (0.85 + 0.15 * np.clip(lum / 40, 0, 1))
    w = np.clip(1 - lum / 70, 0, 1); A[..., :3] = rgb * (1 - w) + np.maximum(rgb, grey) * w
    return Image.fromarray(A.clip(0, 255).astype(np.uint8), 'RGBA')
def rebrand(im, rects):
    im = im.convert('RGBA'); d = ImageDraw.Draw(im)
    for r_ in rects:
        x, y, w, h = (0, 0) + im.size if r_ == ('full',) else r_
        edge = np.concatenate([np.array(im.crop((x, y, x + w, y + 2))).reshape(-1, 4), np.array(im.crop((x, y + h - 2, x + w, y + h))).reshape(-1, 4)])
        q = (edge[:, :3] // 32).astype(int); k = q[:, 0] * 64 + q[:, 1] * 8 + q[:, 2]; bg = tuple(int(v) for v in edge[k == np.bincount(k).argmax()][:, :3].mean(0))
        if edge[:, 3].mean() < 128: # a logo painted on a see-through decal: clear it and letter PITSIDE in white the same way
            d.rectangle((x, y, x + w - 1, y + h - 1), fill=(0, 0, 0, 0)); fg = (255, 255, 255, 255)
        else:
            d.rectangle((x, y, x + w - 1, y + h - 1), fill=bg + (255,))
            lum = 0.3 * bg[0] + 0.59 * bg[1] + 0.11 * bg[2]; fg = (20, 22, 24, 255) if lum > 150 else (255, 255, 255, 255)
        size = max(8, int(h * 0.5))
        try: font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', size)
        except Exception: font = ImageFont.load_default()
        while size > 8 and d.textlength('PITSIDE', font=font) > w * 0.86: size -= 1; font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', size)
        d.text((x + w / 2, y + h / 2), 'PITSIDE', fill=fg, font=font, anchor='mm')
    return im
TEXCAP = [(re.compile(r), int(v)) for r, v in (x.rsplit('=', 1) for x in a.texcap.split(';') if x.strip())]
SRC_CAP = {} # each image's size limit: the largest any material using it asks for
for m_ in j['materials']:
    bt_ = m_.get('pbrMetallicRoughness', {}).get('baseColorTexture')
    if not bt_: continue
    s_ = j['textures'][bt_['index']]['source']; px_ = next((v for r, v in TEXCAP if r.search(m_.get('name', ''))), a.maxtex)
    SRC_CAP[s_] = max(SRC_CAP.get(s_, 0), px_)
def texture(ti, key=False):
    s = j['textures'][ti]['source']
    if (s, key) in img_of: return img_of[(s, key)]
    im = image(s); im.load(); cap = SRC_CAP.get(s, a.maxtex)
    if not key and s not in PLAIN_SRC and s not in REB_SRC and s not in STEEL_SRC and s not in TINT_SRC and max(im.size) <= cap and im.format in ('PNG', 'JPEG'):
        # untouched: the original file's own bytes, so the texture is exactly as uploaded (no recompression)
        sim = j['images'][s]; bv = j['bufferViews'][sim['bufferView']]; o = bv.get('byteOffset', 0); raw = B[o:o + bv['byteLength']]
        has_a = im.mode in ('RGBA', 'LA', 'P') and im.convert('RGBA').getchannel('A').getextrema()[0] < 250
        images.append({'bufferView': put(raw), 'mimeType': 'image/png' if im.format == 'PNG' else 'image/jpeg'}); img_of[(s, key)] = (len(images) - 1, has_a); return img_of[(s, key)]
    if key: # black background -> transparent, with a soft edge so the cut-out isn't ringed in black
        rgb = im.convert('RGB'); mx = np.asarray(rgb).max(axis=2).astype(np.float32)
        al = np.clip((mx - 12) * 12, 0, 255).astype(np.uint8); im = rgb.convert('RGBA'); im.putalpha(Image.fromarray(al))
    if s in PLAIN_SRC: im = plain(im)
    if s in REB_SRC: im = rebrand(im, REB_SRC[s])
    if s in STEEL_SRC and not key: im = steel(im)
    if s in TINT_SRC: im = Image.eval(im.convert('RGB'), lambda v, k=TINT_SRC[s]: int(min(255, v * k)))
    if max(im.size) > cap: k = cap / max(im.size); im = im.resize((max(1, round(im.size[0] * k)), max(1, round(im.size[1] * k))), Image.LANCZOS)
    has_a = im.mode in ('RGBA', 'LA', 'P') and im.convert('RGBA').getchannel('A').getextrema()[0] < 250
    bio = io.BytesIO()
    if has_a: im.convert('RGBA').save(bio, 'PNG', optimize=True); mime = 'image/png'
    else: im.convert('RGB').save(bio, 'JPEG', quality=80); mime = 'image/jpeg'
    images.append({'bufferView': put(bio.getvalue()), 'mimeType': mime}); img_of[(s, key)] = (len(images) - 1, has_a); return img_of[(s, key)]

by_mat = {}; dropped = kept = 0
for p in parts:
    if drop_re and drop_re.search(mname(p['mi'])): dropped += len(p['I']); continue
    if not len(p['I']): continue # everything of it cut
    f_ = (j['materials'][p['mi']].get('pbrMetallicRoughness', {}).get('baseColorFactor') if p['mi'] >= 0 else None) or [1, 1, 1, 1]
    if f_[3] < 0.05 and j['materials'][p['mi']].get('alphaMode') == 'BLEND': dropped += len(p['I']); continue # fully see-through in the original
    kept += len(p['I']); by_mat.setdefault(p['mi'], []).append(p)
materials = []; meshes = []; nodes = []
for mi, lst in by_mat.items():
    m = j['materials'][mi] if mi >= 0 else {}; name = mname(mi); pbr = m.get('pbrMetallicRoughness', {})
    P = np.vstack([p['P'] for p in lst]).astype(np.float32); N = np.vstack([p['N'] for p in lst]).astype(np.float32); UV = np.vstack([p['UV'] for p in lst]).astype(np.float32)
    off = np.cumsum([0] + [len(p['P']) for p in lst[:-1]]); I = np.vstack([p['I'] + o for p, o in zip(lst, off)])
    used = np.unique(I); remap = -np.ones(len(P), np.int64); remap[used] = np.arange(len(used)); I = remap[I]; P, N, UV = P[used], N[used], UV[used]
    # share identical corners (same position, normal and texture coordinate): the exports repeat them per triangle
    key = np.c_[np.round(P / 0.001), np.round(N * 100), np.round(UV / 0.0001)].astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); inv = inv.reshape(-1)
    P, N, UV, I = P[first], N[first], UV[first], inv[I]
    frac = next((float(f) for r_, f in DEC if re.search(r_, name)), None)
    if frac and len(I) > 2000: # weld by position, simplify, then carry one corner's normal and texture coordinate to each kept point
        # welded by position and texture coordinate together, so texture seams stay seams (welding by position alone
        # gave each seam point one side's coordinates and smeared the textures across it)
        key = np.c_[np.round(P / 0.002), np.round(UV / 0.001)].astype(np.int64); _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); inv = inv.reshape(-1)
        Iw = inv[I]; Iw = Iw[(Iw[:, 0] != Iw[:, 1]) & (Iw[:, 1] != Iw[:, 2]) & (Iw[:, 0] != Iw[:, 2])]
        Pw = P[first].astype(np.float64)
        open('/tmp/qin.bin', 'wb').write(struct.pack('<ii', len(Pw), len(Iw)) + Pw.tobytes() + Iw.astype(np.int32).tobytes())
        import subprocess; subprocess.run(['/tmp/qem', '/tmp/qin.bin', '/tmp/qout.bin', str(int(len(Iw) * frac)), 'keep'], check=True, capture_output=True)
        q = open('/tmp/qout.bin', 'rb').read(); mv, mt = struct.unpack('<ii', q[:8]); o = 8
        o += mv * 24; In = np.frombuffer(q, np.int32, mt * 3, o).reshape(-1, 3).astype(np.int64); o += mt * 12; orig = np.frombuffer(q, np.int32, mv, o)
        src = first[orig]; print('  %s: %d -> %d triangles' % (name, len(I), len(In))); P, N, UV, I = P[src], N[src], UV[src], In
    mat = {'name': name, 'doubleSided': True, 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 0.9}}
    blend = 'opaque'
    if 'baseColorTexture' in pbr:
        kb = (bool(a.keyblack) and bool(re.search(a.keyblack, name))) or name in AUTO_KEY
        ii, has_a = texture(pbr['baseColorTexture']['index'], kb); mat['pbrMetallicRoughness']['baseColorTexture'] = {'index': ii}
        if kb: blend = 'cutout'
        elif has_a and a.alphacut and re.search(a.alphacut, name): blend = 'cutout'
        elif has_a and a.overlay and re.search(a.overlay, name): blend = 'overlay' # see-through layers on the road the source calls opaque (rubber marks, painted lines)
        elif has_a and m.get('alphaMode') in ('BLEND', 'MASK'):
            bare = re.sub(r'^rmbla\.\d+_', '', name) # Interlagos names every material rmbla.004_N: that prefix isn't a rumble strip (it made fences, trees and walls see-through)
            ground = re.search(r'(?i)road|asphalt|kerb|groove|mark|line|grass|gravel|sand|runoff|beton|rmbl|grvl|gbrm|tarmac|paint', bare) and not re.search(r'(?i)tree|bush|hedge|fence|stand', name) # 'treesline' is standing grass, not a painted line
            blend = 'overlay' if (m.get('alphaMode') == 'BLEND' and ground) else 'cutout'
    if 'baseColorFactor' in pbr:
        f_ = list(pbr['baseColorFactor'])
        if 'baseColorTexture' not in pbr and 0.3 * f_[0] + 0.59 * f_[1] + 0.11 * f_[2] < 0.2: # a plain near-black colour (barriers, frames): reads as holes without reflections
            print('  dark colour -> grey: %s' % name); f_[:3] = [0.45, 0.46, 0.47]
        mat['pbrMetallicRoughness']['baseColorFactor'] = f_
    if 'baseColorTexture' not in pbr and 'baseColorTexture' not in mat['pbrMetallicRoughness']:
        f_ = list(mat['pbrMetallicRoughness'].get('baseColorFactor', [1, 1, 1, 1]))
        if min(f_[:3]) > 0.85 and len(by_mat[mi]) and sum(len(q['I']) for q in by_mat[mi]) > 2000: # plain white with no texture over big parts of the model: its textures were lost upstream; concrete grey reads far better than glare
            print('  untextured white -> concrete grey: %s' % name); g_ = a.whitegrey; f_[:3] = [g_, g_ * 0.985, g_ * 0.94]; mat['pbrMetallicRoughness']['baseColorFactor'] = f_
    mat['extras'] = {'draw': blend, 'road': bool(road_re.search(name))}
    mat['alphaMode'] = 'MASK' if blend == 'cutout' else 'BLEND' if blend == 'overlay' else 'OPAQUE'
    materials.append(mat)
    # in pieces of up to 20,000 triangles (so 16-bit indices do); texture coordinates near 0..1 as half floats stored in
    # 16 bits (extras.uvHalf). (Earlier files stored positions as 16-bit steps, extras.q; the app still reads those.)
    prims = []
    # pieces gathered by area (100 m squares), so each piece is small: finer 16-bit steps (no shimmer between surfaces a
    # few centimetres apart, like seats on a stand) and pieces out of sight aren't drawn at all
    # (Z-order: interleaved bits of the 25 m square's x and z, so consecutive triangles are close together)
    cen = P[I].mean(1); gx = np.clip(((cen[:, 0] - cen[:, 0].min()) / 25).astype(np.int64), 0, 65535); gz = np.clip(((cen[:, 2] - cen[:, 2].min()) / 25).astype(np.int64), 0, 65535)
    def spread(v):
        v = (v | (v << 8)) & 0x00FF00FF; v = (v | (v << 4)) & 0x0F0F0F0F; v = (v | (v << 2)) & 0x33333333; return (v | (v << 1)) & 0x55555555
    I = I[np.argsort(spread(gx) | (spread(gz) << 1), kind='stable')]
    for lo in range(0, len(I), 20000):
        Ic = I[lo:lo + 20000]; u = np.unique(Ic); rm = -np.ones(len(P), np.int64); rm[u] = np.arange(len(u)); Ic = rm[Ic]
        Pc, Nc, Uc = P[u], N[u], UV[u]
        half = False # (half floats were too coarse for texture atlases: whole buildings came out one flat colour)
        # positions: 16-bit steps from the piece's corner when the piece is small (steps under 8 mm: no shimmer), else
        # full floats (16-bit steps over a kilometre were centimetres, enough to make close surfaces shimmer).
        # Texture coordinates: 16-bit fractions when they stay within 0..1, else full floats.
        mn = Pc.min(0); ext = float((Pc.max(0) - mn).max()); q = None
        if ext <= 500:
            step = max(ext / 65000, 1e-4); q = [float(mn[0] + 32500 * step), float(mn[1] + 32500 * step), float(mn[2] + 32500 * step), step]
            pacc = acc_put(np.round((Pc - mn) / step - 32500).astype(np.int16), 5122, 'VEC3', minmax=True)
        else: pacc = acc_put(Pc.astype(np.float32), 5126, 'VEC3', minmax=True)
        unorm = bool(Uc.min() >= 0 and Uc.max() <= 1); uq = None
        if unorm: uacc = acc_put(np.round(Uc * 65535).astype(np.uint16), 5123, 'VEC2'); accs[uacc]['normalized'] = True
        else:
            umn = Uc.min(0); urg = Uc.max(0) - umn
            if urg.max() <= 32: # 16-bit steps over the piece's own range (under a quarter pixel on a 1024 texture), read back to floats by the app
                sc = np.maximum(urg, 1e-6) / 65535; uq = [float(umn[0]), float(umn[1]), float(sc[0]), float(sc[1])]
                uacc = acc_put(np.round((Uc - umn) / sc).astype(np.uint16), 5123, 'VEC2')
            else: uacc = acc_put(Uc, 5126, 'VEC2')
        prims.append({'attributes': {'POSITION': pacc, 'NORMAL': acc_put(np.round(Nc * 127).astype(np.int8), 5120, 'VEC3'),
                                     'TEXCOORD_0': uacc},
                      'indices': acc_put(Ic.reshape(-1).astype(np.uint16), 5123, 'SCALAR', target=34963), 'material': len(materials) - 1,
                      'extras': dict({'q': q} if q else {}, **({'uvq': uq} if uq else {}), uvNorm=unorm)})
    meshes.append({'name': name, 'primitives': prims}); nodes.append({'name': name, 'mesh': len(meshes) - 1})
while len(bin_) % 4: bin_.append(0)
credit = dict(j['asset'].get('extras', {}), changes='simplified for PitSide: some detail left out, textures resized and recompressed')
g = {'asset': {'version': '2.0', 'generator': 'kerbside tools/circuit_model.py', 'extras': credit}, 'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes, 'meshes': meshes,
     'materials': materials, 'textures': [{'source': i, 'sampler': 0} for i in range(len(images))], 'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}],
     'images': images, 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(bin_)}]}
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
open(a.dst, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(bin_)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(bin_), 0x004E4942) + bytes(bin_))
print('kept %d triangles, left out %d; %d materials, %d textures; %d KB' % (kept, dropped, len(materials), len(images), len(bin_) // 1024))
