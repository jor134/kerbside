# Desert rally terrain for PitSide (public/models/desert/dunes.bin and sand*.jpg, read by public/rally.js).
# The "Sand Dunes" model (Helindu, Sketchfab, CC BY 4.0) is a 10 x 10 unit height field of half a million triangles; it is
# resampled to a 257 x 257 grid of heights (16-bit), which the game stretches over 4 km with dunes up to 70 m high, and
# its sand colour and ripple (normal) textures are kept as tiling JPEGs.
# dunes.bin: int32 n, float32 size (m), float32 amp (m), float32 spare, then uint16[n*n] heights (row = z, column = x), 0..65535 = 0..amp
# usage: python3 tools/rally_dunes.py sand_dunes.glb public/models/desert
import json, struct, io, sys, numpy as np
from PIL import Image
from scipy.interpolate import griddata
src, out = sys.argv[1], sys.argv[2]
d = open(src, 'rb').read(); L = struct.unpack('<I', d[12:16])[0]; j = json.loads(d[20:20 + L]); B = 20 + L + 8
Ps = []
for me in j['meshes']:
    for p in me['primitives']:
        a = j['accessors'][p['attributes']['POSITION']]; bv = j['bufferViews'][a['bufferView']]
        Ps.append(np.frombuffer(d, np.float32, a['count'] * 3, B + bv.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, 3))
P = np.concatenate(Ps)
N, SIZE, AMP = 257, 4000.0, 70.0
xs = np.linspace(-5, 5, N); X, Y = np.meshgrid(xs, xs)
H = griddata(P[:, :2], P[:, 2], (X, Y), method='linear')
H = np.where(np.isnan(H), griddata(P[:, :2], P[:, 2], (X, Y), method='nearest'), H)
h = (H - H.min()) / (H.max() - H.min())
q = np.round(h * 65535).astype('<u2')
open(f'{out}/dunes.bin', 'wb').write(struct.pack('<ifff', N, SIZE, AMP, 0) + q.tobytes())
for k, name in ((0, 'sand'), (2, 'sandn')):
    bv = j['bufferViews'][j['images'][k]['bufferView']]
    im = Image.open(io.BytesIO(d[B + bv.get('byteOffset', 0):B + bv.get('byteOffset', 0) + bv['byteLength']])).convert('RGB').resize((512, 512), Image.LANCZOS)
    # the source textures have a dark border (black lines in a grid across the sand once tiled): trim it, then make the
    # tile seamless by blending in a copy shifted half a tile, which is all middle at the edges
    a = np.asarray(im).astype(float)[24:-24, 24:-24]; a = np.asarray(Image.fromarray(a.astype(np.uint8)).resize((512, 512), Image.LANCZOS)).astype(float)
    r = np.roll(np.roll(a, 256, 0), 256, 1); t = np.minimum(np.arange(512), 511 - np.arange(512)) / 256
    w = np.clip(np.minimum(t[:, None], t[None, :]) * 2.2, 0, 1)[..., None]
    Image.fromarray(np.clip(a * w + r * (1 - w), 0, 255).astype(np.uint8)).save(f'{out}/{name}.jpg', quality=88)
print('edge height', round(float(h[0].mean() * AMP), 1), 'm; written')
