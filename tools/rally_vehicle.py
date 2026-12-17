# Desert rally vehicles for Pitside (public/models/desert/*.glb, read by public/rally.js).
# Takes a Sketchfab GLB and writes a lean one the game reads without a loader:
# - every node's transform baked in, one mesh per material (positions, normals, uvs, indices), KHR_texture_transform baked into the uvs
# - turned so the nose points +z and up is +y, scaled to the vehicle's real length, centred, wheels on y = 0
# - materials matching --drop left out (the source truck carries an invisible driver), --driver ones tagged so the game can hide them
# - simplified with quadric edge collapses (tools/qem.c, keep mode so uvs and normals carry) when over --tris
# - sponsor logos painted out (--paint), PITSIDE decals put on (--decal), textures resized to --maxtex
# usage: gcc -O2 -o /tmp/qem tools/qem.c -lm
#        python3 tools/rally_vehicle.py in.glb out.glb --len 7.2 --rot 'x-90' --tris 60000 --maxtex 1024 \
#          --paint 'IMG:fill:x0,y0,x1,y1:#rrggbb;IMG:key:x0,y0,x1,y1:#paint:#to:tol;IMG:bright:x0,y0,x1,y1:lum:#to;IMG:median:x0,y0,x1,y1:size:tol' \
#          --decal 'IMG:x0,y0,x1,y1:flipv|fliph|rot90|none:style'
import json, struct, io, sys, re, os, subprocess, tempfile, argparse
import numpy as np
from scipy import ndimage
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageOps

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('dst')
ap.add_argument('--len', type=float, default=1, help='real length, metres (along the nose direction)')
ap.add_argument('--rot', default='', help="rotations applied in order, e.g. 'x-90,y180'")
ap.add_argument('--tris', type=int, default=0)
ap.add_argument('--weld', action='store_true', help='join seams by position before simplifying (for light copies: no cracks, a little texture smear at seams)')
ap.add_argument('--full', default='', help='materials kept at full detail (the budget simplifies the rest more)')
ap.add_argument('--scale', type=float, default=0, help='fixed scale instead of --len (props and scenery)')
ap.add_argument('--keep', default='', help='keep only materials matching this')
ap.add_argument('--maxtex', type=int, default=1024)
ap.add_argument('--minpart', type=int, default=1500, help='each part keeps at least this many triangles (lower for light copies of cars made of many parts)')
ap.add_argument('--drop', default='')
ap.add_argument('--cut', default='', help="'REGEX:x0,y0,z0,x1,y1,z1;…' those materials' triangles with their middle in the box (metres, the finished car's frame) left out: a steering column inside a shared material")
ap.add_argument('--driver', default='')
ap.add_argument('--paint', default='')
ap.add_argument('--decal', default='')
ap.add_argument('--credit', default='')
ap.add_argument('--preview', default='')
ap.add_argument('--wheels', default='', help="'REGEX:N:MAXY': those materials' triangles below MAXY m split into N road wheels (2: front/back, 4: corners), each its own node centred on its hub so the game can spin and steer it")
A = ap.parse_args()
QEM = '/tmp/qem'

d = open(A.src, 'rb').read(); L = struct.unpack('<I', d[12:16])[0]; j = json.loads(d[20:20 + L]); B = d[20 + L + 8:]
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}; CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8, 5122: np.int16, 5120: np.int8}

def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]; n = NC[a['type']]; dt = np.dtype(CT[a['componentType']])
    o = bv.get('byteOffset', 0) + a.get('byteOffset', 0); st = bv.get('byteStride', dt.itemsize * n)
    if st == dt.itemsize * n: out = np.frombuffer(B, dtype=dt, count=a['count'] * n, offset=o).reshape(a['count'], n).copy()
    else:
        raw = np.frombuffer(B, dtype=np.uint8, count=st * (a['count'] - 1) + dt.itemsize * n, offset=o)
        out = np.lib.stride_tricks.as_strided(raw, (a['count'], dt.itemsize * n), (st, 1)).copy().view(dt).reshape(a['count'], n)
    if a.get('normalized') and dt.kind in 'iu': out = out.astype(np.float32) / np.iinfo(dt).max
    return out

def node_mats():
    out = {}
    def mat(nd):
        if 'matrix' in nd: return np.array(nd['matrix'], dtype=np.float64).reshape(4, 4).T
        T = np.eye(4); t = nd.get('translation', [0, 0, 0]); r = nd.get('rotation', [0, 0, 0, 1]); s = nd.get('scale', [1, 1, 1])
        x, y, z, w = r; R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
        T[:3, :3] = R * np.array(s); T[:3, 3] = t; return T
    def walk(i, P):
        M = P @ mat(j['nodes'][i]); out[i] = M
        for c in j['nodes'][i].get('children', []): walk(c, M)
    for r in j['scenes'][j.get('scene', 0)]['nodes']: walk(r, np.eye(4))
    return out

def image(i):
    bv = j['bufferViews'][j['images'][i]['bufferView']]; o = bv.get('byteOffset', 0)
    return Image.open(io.BytesIO(B[o:o + bv['byteLength']]))

W = node_mats()
drop = re.compile(A.drop) if A.drop else None
drv = re.compile(A.driver) if A.driver else None
groups = {}  # material index -> lists
for ni, nd in W.items():
    node = j['nodes'][ni]
    if 'mesh' not in node: continue
    for p in j['meshes'][node['mesh']]['primitives']:
        if p.get('mode', 4) != 4: continue
        mi = p.get('material', -1); mname = j['materials'][mi].get('name', '') if mi >= 0 else ''
        if drop and drop.search(mname): continue
        if A.keep and not re.search(A.keep, mname): continue
        P = acc(p['attributes']['POSITION']).astype(np.float64); P = (np.c_[P, np.ones(len(P))] @ W[ni].T)[:, :3]
        if 'NORMAL' in p['attributes']:
            Nm = acc(p['attributes']['NORMAL']).astype(np.float64); R = np.linalg.inv(W[ni][:3, :3]).T; Nm = Nm @ R.T
            Nm /= np.maximum(1e-9, np.linalg.norm(Nm, axis=1, keepdims=True))
        else: Nm = None
        uv = acc(p['attributes']['TEXCOORD_0']).astype(np.float64) if 'TEXCOORD_0' in p['attributes'] else np.zeros((len(P), 2))
        mt = j['materials'][mi] if mi >= 0 else {}
        bt = mt.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        tt = (bt or {}).get('extensions', {}).get('KHR_texture_transform')
        if tt:
            sc = np.array(tt.get('scale', [1, 1])); off = np.array(tt.get('offset', [0, 0])); rt = tt.get('rotation', 0)
            c, s = np.cos(rt), np.sin(rt); uv = uv * sc; uv = np.c_[c * uv[:, 0] + s * uv[:, 1], -s * uv[:, 0] + c * uv[:, 1]] + off
        I = acc(p['indices']).reshape(-1).astype(np.int64) if 'indices' in p else np.arange(len(P))
        g = groups.setdefault(mi, {'P': [], 'N': [], 'UV': [], 'I': [], 'n': 0})
        g['P'].append(P); g['N'].append(Nm if Nm is not None else np.zeros_like(P)); g['UV'].append(uv); g['I'].append(I.reshape(-1, 3) + g['n']); g['n'] += len(P)
for g in groups.values():
    g['P'] = np.concatenate(g['P']); g['N'] = np.concatenate(g['N']); g['UV'] = np.concatenate(g['UV']); g['I'] = np.concatenate(g['I'])

# orientation and scale
def rotm(ax, deg):
    t = np.radians(deg); c, s = np.cos(t), np.sin(t)
    return {'x': np.array([[1, 0, 0], [0, c, -s], [0, s, c]]), 'y': np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]), 'z': np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])}[ax]
R = np.eye(3)
for r in [x for x in A.rot.split(',') if x]: R = rotm(r[0], float(r[1:])) @ R
allP = np.concatenate([g['P'] for g in groups.values()]) @ R.T
lo, hi = allP.min(0), allP.max(0); k = A.scale or A.len / (hi[2] - lo[2]); ctr = np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2])
for g in groups.values():
    g['P'] = (g['P'] @ R.T - ctr) * k; g['N'] = g['N'] @ R.T
allP = (allP - ctr) * k
for op in [x for x in A.cut.split(';') if x.strip()]:
    rx, bx = op.rsplit(':', 1); bx = np.array([float(v) for v in bx.split(',')]).reshape(2, 3); rr = re.compile(rx)
    for mi, g in groups.items():
        if not rr.search(j['materials'][mi].get('name', '') if mi >= 0 else ''): continue
        C = g['P'][g['I']].mean(1); out = np.all((C >= bx[0]) & (C <= bx[1]), 1)
        if out.any(): print('cut', j['materials'][mi].get('name', ''), int(out.sum()), 'triangles'); g['I'] = g['I'][~out]
print('size (w, h, l):', np.round(allP.max(0) - allP.min(0), 2), 'triangles:', sum(len(g['I']) for g in groups.values()))

# simplify
def qem(V, T, target, lock=True):
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.bin'), os.path.join(td, 'out.bin')
        with open(a, 'wb') as f: f.write(struct.pack('<ii', len(V), len(T))); f.write(V.astype(np.float64).tobytes()); f.write(T.astype(np.int32).tobytes())
        subprocess.run([QEM, a, b, str(target), 'keep'] + (['lock'] if lock else []), check=True, stdout=subprocess.DEVNULL) # seams held shut
        r = open(b, 'rb').read(); nv, nt = struct.unpack('<ii', r[:8]); o = 8
        V2 = np.frombuffer(r, np.float64, nv * 3, o).reshape(nv, 3); o += nv * 24
        T2 = np.frombuffer(r, np.int32, nt * 3, o).reshape(nt, 3); o += nt * 12
        org = np.frombuffer(r, np.int32, nv, o)
        return V2, T2, org
full_ = lambda mi: bool(A.full) and bool(re.search(A.full, j['materials'][mi]['name'] if mi is not None and mi < len(j['materials']) else ''))
total = sum(len(g['I']) for mi, g in groups.items() if not full_(mi)); kept_ = sum(len(g['I']) for mi, g in groups.items() if full_(mi))
if A.tris and total + kept_ > A.tris:
    ratio = max(0.05, (A.tris - kept_) / max(total, 1))
    for mi, g in groups.items():
        if full_(mi): continue
        n = len(g["I"]); want = max(min(n, A.minpart), int(n * ratio)) # small parts (a trunk, a pond) kept whole
        if n <= want + 8: continue
        # drop unused vertices first
        used = np.unique(g['I']); remap = -np.ones(len(g['P']), np.int64); remap[used] = np.arange(len(used))
        V, T = g['P'][used], remap[g['I']]
        if A.weld: # the light copy: seams joined by position first, so they can't open (each corner keeps one side's texture spot)
            q = np.round(V / 1e-4).astype(np.int64); _, first, inv = np.unique(q, axis=0, return_index=True, return_inverse=True); inv = inv.ravel()
            V2, T2, org = qem(V[first], inv[T], want, lock=False); org = first[org]
        else: V2, T2, org = qem(V, T, want)
        g['P'] = V2; g['N'] = g['N'][used][org]; g['UV'] = g['UV'][used][org]; g['I'] = T2.astype(np.int64)
    print('simplified to', sum(len(g['I']) for g in groups.values()), 'triangles')
for g in groups.values(): # normals missing in the source: from the faces
    if not np.any(g['N']):
        Nn = np.zeros_like(g['P']); a, b, c = g['P'][g['I'][:, 0]], g['P'][g['I'][:, 1]], g['P'][g['I'][:, 2]]; fn = np.cross(b - a, c - a)
        for q in range(3): np.add.at(Nn, g['I'][:, q], fn)
        g['N'] = Nn / np.maximum(1e-9, np.linalg.norm(Nn, axis=1, keepdims=True))

# textures: paint-outs and decals
imgs = {}
def img_of(i):
    if i not in imgs: imgs[i] = image(i).convert('RGBA')
    return imgs[i]
grow = lambda m: np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3))) > 0 # the letters' soft edges too
hexc = lambda h: tuple(int(h[q:q + 2], 16) for q in (1, 3, 5))
for op in [x for x in A.paint.split(';') if x.strip()]:
    f = op.split(':'); i = int(f[0]); mode = f[1]; x0, y0, x1, y1 = [int(v) for v in f[2].split(',')]
    im = img_of(i); W0, H0 = im.size; sx, sy = W0 / 1024, H0 / 1024 # rectangles are in 1024 units
    box = (int(x0 * sx), int(y0 * sy), int(x1 * sx), int(y1 * sy))
    a = np.asarray(im).copy(); reg = a[box[1]:box[3], box[0]:box[2]]
    if mode == 'fill': reg[..., :3] = hexc(f[3])
    elif mode == 'key': # pixels far from the paint colour take the colour given
        pc, to, tol = np.array(hexc(f[3])), hexc(f[4]), float(f[5]); m = np.linalg.norm(reg[..., :3].astype(float) - pc, axis=-1) > tol; m = grow(m); reg[m, :3] = to
    elif mode == 'bright': # pixels brighter than lum take the colour given (white text on a dark band)
        lum, to = float(f[3]), hexc(f[4]); m = grow(reg[..., :3].astype(float).mean(-1) > lum); reg[m, :3] = to
    elif mode == 'reds': # strongly red pixels (red lettering on a tyre) take the colour given
        to = hexc(f[3]); q = reg[..., :3].astype(int); m = (q[..., 0] - np.maximum(q[..., 1], q[..., 2])) > 50; reg[m, :3] = to
    elif mode == 'islands': # spots (lettering, logos) set in the paint colour, each surrounded by it, take that colour
        pc, tol, amax = np.array(hexc(f[3])), float(f[4]), int(f[5]); fr = float(f[6]) if len(f) > 6 else 0.6; dmax = int(f[7]) if len(f) > 7 else 80
        m = np.linalg.norm(reg[..., :3].astype(float) - pc, axis=-1) > tol
        lab, n = ndimage.label(m, np.ones((3, 3)))
        for k, sl in enumerate(ndimage.find_objects(lab), 1):
            if sl is None: continue
            y0, y1, x0_, x1_ = max(0, sl[0].start - 3), sl[0].stop + 3, max(0, sl[1].start - 3), sl[1].stop + 3
            c = lab[y0:y1, x0_:x1_] == k
            c = ndimage.binary_fill_holes(c)
            if c.sum() > amax or max(c.shape) - 6 > dmax: continue # not a big shape, or a long panel line round one
            ring = ndimage.binary_dilation(c, iterations=2) & ~c
            if not ring.any() or (~m[y0:y1, x0_:x1_][ring]).mean() < fr: continue
            sub = reg[y0:y1, x0_:x1_]; sub[ndimage.binary_dilation(c, iterations=2), :3] = pc # with what's inside it (a box's letters)
    elif mode == 'blues': # strongly blue pixels (a blue sponsor panel) take the colour given
        to = hexc(f[3]); q = reg[..., :3].astype(int); m = grow((q[..., 2] - np.maximum(q[..., 0], q[..., 1])) > 40); reg[m, :3] = to
    elif mode == 'median': # small detail (lettering) replaced by what's round it
        size, tol = int(f[3]), float(f[4]); sub = Image.fromarray(reg[..., :3].copy()).filter(ImageFilter.MedianFilter(size)); med = np.asarray(sub)
        m = np.abs(reg[..., :3].astype(float) - med).max(-1) > tol
        m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3))) > 0
        reg[m, :3] = med[m]
    a[box[1]:box[3], box[0]:box[2]] = reg; imgs[i] = Image.fromarray(a)
def font(sz):
    for p in ['/usr/share/fonts/truetype/dejavu/DejaVuSans-BoldOblique.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']:
        if os.path.exists(p): return ImageFont.truetype(p, sz)
    return ImageFont.load_default()
for op in [x for x in A.decal.split(';') if x.strip()]:
    f = op.split(':'); i = int(f[0]); x0, y0, x1, y1 = [int(v) for v in f[1].split(',')]; orient = f[2]; style = f[3] if len(f) > 3 else 'red'
    im = img_of(i); W0, H0 = im.size; sx, sy = W0 / 1024, H0 / 1024; bw, bh = int((x1 - x0) * sx), int((y1 - y0) * sy)
    tw, th = (bh, bw) if orient.startswith('rot') else (bw, bh)
    dec = Image.new('RGBA', (tw, th), (0, 0, 0, 0)); dd = ImageDraw.Draw(dec)
    bg, fg = {'red': ((210, 52, 43, 255), (240, 240, 236, 255)), 'white': ((240, 240, 236, 255), (210, 52, 43, 255)), 'clear': ((0, 0, 0, 0), (240, 240, 236, 255)), 'cleardark': ((0, 0, 0, 0), (28, 30, 33, 255)), 'stripe': ((0, 0, 0, 0), (0, 0, 0, 0))}[style]
    if bg[3]: dd.rounded_rectangle([0, 0, tw - 1, th - 1], radius=max(2, th // 6), fill=bg)
    if style == 'stripe': dd.rectangle([0, 0, tw - 1, th - 1], fill=(210, 52, 43, 255))
    sz = th; fnt = font(sz)
    if style == 'stripe': sz = 0
    while sz > 6:
        fnt = font(sz); bb = dd.textbbox((0, 0), 'PITSIDE', font=fnt)
        if bb[2] - bb[0] <= tw * 0.9 and bb[3] - bb[1] <= th * 0.72: break
        sz -= 1
    if style != 'stripe': bb = dd.textbbox((0, 0), 'PITSIDE', font=fnt); dd.text(((tw - (bb[2] - bb[0])) / 2 - bb[0], (th - (bb[3] - bb[1])) / 2 - bb[1]), 'PITSIDE', font=fnt, fill=fg)
    if 'flipv' in orient: dec = ImageOps.flip(dec)
    if 'fliph' in orient: dec = ImageOps.mirror(dec)
    if orient == 'rot90': dec = dec.rotate(90, expand=True)
    if orient == 'rot270': dec = dec.rotate(270, expand=True)
    im.alpha_composite(dec.resize((bw, bh)), (int(x0 * sx), int(y0 * sy)))

# write
mats_out, images_out, img_idx = [], [], {}
bin_ = bytearray()
def add_view(data):
    while len(bin_) % 4: bin_.append(0)
    o = len(bin_); bin_.extend(data); return {'buffer': 0, 'byteOffset': o, 'byteLength': len(data)}
views, accs, meshes, nodes = [], [], [], []
def add_acc(arr, ctype, typ, minmax=False):
    views.append(add_view(arr.tobytes())); a = {'bufferView': len(views) - 1, 'componentType': ctype, 'count': len(arr), 'type': typ}
    if minmax: a['min'] = arr.min(0).tolist(); a['max'] = arr.max(0).tolist()
    accs.append(a); return len(accs) - 1
def tex_index(i, alpha):
    key = (i, alpha)
    if key in img_idx: return img_idx[key]
    im = img_of(i) if i in imgs else image(i).convert('RGBA')
    if max(im.size) > A.maxtex: s = A.maxtex / max(im.size); im = im.resize((max(1, int(im.size[0] * s)), max(1, int(im.size[1] * s))), Image.LANCZOS)
    buf = io.BytesIO()
    if alpha: im.save(buf, 'PNG'); mime = 'image/png'
    else: im.convert('RGB').save(buf, 'JPEG', quality=86); mime = 'image/jpeg'
    views.append(add_view(buf.getvalue())); images_out.append({'bufferView': len(views) - 1, 'mimeType': mime}); img_idx[key] = len(images_out) - 1
    return img_idx[key]
# road wheels: split out of their materials, one node per wheel, its geometry centred on the hub
wheel_parts = []  # (mi, P, N, UV, I, extras)
if A.wheels:
    wrx, wn, wmax = A.wheels.split(':'); wrx = re.compile(wrx); wn = int(wn); wmax = float(wmax)
    allw = []
    for mi, g in groups.items():
        nm = j['materials'][mi].get('name', '') if mi >= 0 else ''
        if wrx.search(nm) and len(g['I']): allw.append(g['P'][g['I']].mean(1)[g['P'][g['I']].mean(1)[:, 1] < wmax])
    W = np.concatenate(allw); zmid = (W[:, 2].min() + W[:, 2].max()) / 2
    def which(C): # wheel number for each triangle centroid
        if wn == 2: return (C[:, 2] < zmid).astype(int)  # 0 front, 1 back
        return (C[:, 2] < zmid).astype(int) * 2 + (C[:, 0] < 0).astype(int)  # 0 front left, 1 front right, 2 back left, 3 back right
    for mi, g in list(groups.items()):
        nm = j['materials'][mi].get('name', '') if mi >= 0 else ''
        if not (wrx.search(nm) and len(g['I'])): continue
        C = g['P'][g['I']].mean(1); low = C[:, 1] < wmax; k = which(C)
        if wn == 4: low &= np.abs(C[:, 0]) > 0.5 * np.abs(W[:, 0]).max() # out at the corners: not a spare wheel or axle down the middle
        for w in range(wn):
            sel = low & (k == w)
            if not sel.any(): continue
            T = g['I'][sel]; used = np.unique(T); rm = -np.ones(len(g['P']), np.int64); rm[used] = np.arange(len(used))
            wheel_parts.append((mi, w, g['P'][used], g['N'][used], g['UV'][used], rm[T]))
        g['I'] = g['I'][~low]
    # each wheel's hub: the middle of all its pieces
    hubs = {}
    for mi, w, P, Nn, UV, T in wheel_parts: hubs.setdefault(w, []).append(P)
    hubs = {w: (lambda Q: ((Q.min(0) + Q.max(0)) / 2, (Q[:, 1].max() - Q[:, 1].min()) / 2))(np.concatenate(v)) for w, v in hubs.items()}
    for w, (c, r) in sorted(hubs.items()): print('wheel %d: hub %s, radius %.2f m' % (w, np.round(c, 2), r))
for mi in sorted(groups):
    g = groups[mi]
    if not len(g['I']): continue
    mt = j['materials'][mi] if mi >= 0 else {}; pbr = mt.get('pbrMetallicRoughness', {}); name = mt.get('name', 'm%d' % mi)
    bt = pbr.get('baseColorTexture'); f = pbr.get('baseColorFactor', [1, 1, 1, 1]); am = mt.get('alphaMode', 'OPAQUE')
    om = {'name': name, 'pbrMetallicRoughness': {'baseColorFactor': f, 'metallicFactor': 0, 'roughnessFactor': 1}, 'doubleSided': True}
    if am != 'OPAQUE': om['alphaMode'] = am
    if am == 'MASK': om['alphaCutoff'] = mt.get('alphaCutoff', 0.5)
    if bt: om['pbrMetallicRoughness']['baseColorTexture'] = {'index': tex_index(j['textures'][bt['index']]['source'], am != 'OPAQUE')}
    mats_out.append(om)
    P = g['P'].astype(np.float32); Nn = g['N'].astype(np.float32); UV = g['UV'].astype(np.float32); I = g['I'].reshape(-1)
    I = I.astype(np.uint16) if len(P) < 65536 else I.astype(np.uint32)
    prim = {'attributes': {'POSITION': add_acc(P, 5126, 'VEC3', True), 'NORMAL': add_acc(Nn, 5126, 'VEC3'), 'TEXCOORD_0': add_acc(UV, 5126, 'VEC2')},
            'indices': add_acc(I, 5123 if I.dtype == np.uint16 else 5125, 'SCALAR'), 'material': len(mats_out) - 1}
    meshes.append({'name': name, 'primitives': [prim]})
    nd = {'mesh': len(meshes) - 1, 'name': name}
    if drv and drv.search(name): nd['extras'] = {'driver': True}
    nodes.append(nd)
mat_out_index = {m['name']: i for i, m in enumerate(mats_out)}
for mi, w, P, Nn, UV, T in wheel_parts:
    name = j['materials'][mi].get('name', 'm%d' % mi)
    if name not in mat_out_index: # this material was only wheel: still needs its entry
        mt = j['materials'][mi]; pbr = mt.get('pbrMetallicRoughness', {}); bt = pbr.get('baseColorTexture'); am = mt.get('alphaMode', 'OPAQUE')
        om = {'name': name, 'pbrMetallicRoughness': {'baseColorFactor': pbr.get('baseColorFactor', [1, 1, 1, 1]), 'metallicFactor': 0, 'roughnessFactor': 1}, 'doubleSided': True}
        if am != 'OPAQUE': om['alphaMode'] = am
        if bt: om['pbrMetallicRoughness']['baseColorTexture'] = {'index': tex_index(j['textures'][bt['index']]['source'], am != 'OPAQUE')}
        mats_out.append(om); mat_out_index[name] = len(mats_out) - 1
    c, r = hubs[w]
    P2 = (P - c).astype(np.float32); I = T.reshape(-1); I = I.astype(np.uint16) if len(P2) < 65536 else I.astype(np.uint32)
    prim = {'attributes': {'POSITION': add_acc(P2, 5126, 'VEC3', True), 'NORMAL': add_acc(Nn.astype(np.float32), 5126, 'VEC3'), 'TEXCOORD_0': add_acc(UV.astype(np.float32), 5126, 'VEC2')},
            'indices': add_acc(I, 5123 if I.dtype == np.uint16 else 5125, 'SCALAR'), 'material': mat_out_index[name]}
    meshes.append({'name': name + ' wheel %d' % w, 'primitives': [prim]})
    front = (w == 0) if wn == 2 else (w < 2)
    nodes.append({'mesh': len(meshes) - 1, 'name': 'wheel %d' % w, 'extras': {'wheel': {'n': int(w), 'c': [float(x) for x in c], 'r': float(r), 'front': bool(front)}}})
textures = [{'source': i} for i in range(len(images_out))]
for m in mats_out:
    t = m['pbrMetallicRoughness'].get('baseColorTexture')
gl = {'asset': {'version': '2.0', 'generator': 'kerbside tools/rally_vehicle.py', 'extras': {'credit': A.credit, 'size': (allP.max(0) - allP.min(0)).round(3).tolist()}},
      'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes, 'meshes': meshes, 'materials': mats_out,
      'textures': textures, 'images': images_out, 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(bin_)}]}
js = json.dumps(gl, separators=(',', ':')).encode()
while len(js) % 4: js += b' '
while len(bin_) % 4: bin_.append(0)
out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(bin_)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(bin_), 0x004E4942) + bytes(bin_)
open(A.dst, 'wb').write(out)
print('wrote', A.dst, len(out) // 1024, 'KB,', sum(len(g['I']) for g in groups.values()), 'triangles')

if A.preview: # top and side views, each triangle in its texture's colour at its middle, for checking the orientation
    from PIL import ImageDraw as D2
    pv = Image.new('RGB', (1200, 600), (235, 235, 235)); dr = D2.Draw(pv)
    tris = []
    for mi, g in groups.items():
        mt = j['materials'][mi] if mi >= 0 else {}; bt = mt.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        im = (img_of(j['textures'][bt['index']]['source']) if bt else None)
        arr = np.asarray(im.convert('RGB').resize((256, 256))) if im else None
        for t in g['I']:
            p = g['P'][t]; u = g['UV'][t].mean(0)
            col = tuple(int(x) for x in arr[int((u[1] % 1) * 255), int((u[0] % 1) * 255)]) if arr is not None else (160, 160, 160)
            tris.append((p, col))
    ext = (allP.max(0) - allP.min(0)).max(); S = 540 / ext
    for view, ox in (('side', 0), ('top', 600)):
        order = sorted(tris, key=lambda q: q[0][:, 0].mean() if view == 'side' else q[0][:, 1].mean())
        for p, col in order:
            if view == 'side': pts = [(ox + 300 + v[2] * S, 560 - v[1] * S) for v in p]
            else: pts = [(ox + 300 + v[2] * S, 300 - v[0] * S) for v in p]
            dr.polygon(pts, fill=col)
    dr.text((10, 10), 'side: nose to the right, up is up', fill=(0, 0, 0)); dr.text((610, 10), 'top: nose to the right, left side up', fill=(0, 0, 0))
    pv.save(A.preview)
