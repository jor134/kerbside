"""Brighten (or darken) chosen materials' colour textures inside a GLB, in place, keeping their alpha.
   python3 tools/glb_retex.py file.glb 'REGEX=FACTOR' ['REGEX=FACTOR' ...]
Used on Le Mans: its main tarmac's texture is much darker than its other road surfaces, so the racing surface showed
as dark sections between lighter ones."""
import io, json, re, struct, sys
import numpy as np
from PIL import Image

path, rules = sys.argv[1], [(re.compile(a.split('=')[0]), float(a.split('=')[1])) for a in sys.argv[2:]]
b = open(path, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B0 = 20 + L + 8
binlen = struct.unpack('<I', b[20 + L:24 + L])[0]; BIN = b[B0:B0 + binlen]
views = [BIN[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']] for v in j['bufferViews']]
done = set()
for m in j['materials']:
    k = next((f for r, f in rules if r.search(m.get('name', ''))), None)
    t = m.get('pbrMetallicRoughness', {}).get('baseColorTexture')
    if k is None or not t: continue
    src = j['textures'][t['index']]['source']
    if src in done: continue
    done.add(src); im = j['images'][src]; vi = im['bufferView']
    I = Image.open(io.BytesIO(views[vi])); mode = I.mode; a = np.asarray(I.convert('RGBA')).astype(np.float32)
    a[..., :3] = np.clip(a[..., :3] * k, 0, 255)
    out = io.BytesIO(); J = Image.fromarray(a.astype(np.uint8), 'RGBA')
    if im.get('mimeType') == 'image/jpeg': J.convert('RGB').save(out, 'JPEG', quality=88)
    else: J.save(out, 'PNG')
    views[vi] = out.getvalue(); print(m['name'], 'x', k, mode)
buf = bytearray(); 
for i, v in enumerate(views):
    while len(buf) % 4: buf.append(0)
    j['bufferViews'][i]['byteOffset'] = len(buf); j['bufferViews'][i]['byteLength'] = len(v); buf += v
while len(buf) % 4: buf.append(0)
j['buffers'][0]['byteLength'] = len(buf)
js = json.dumps(j, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
o = bytearray(struct.pack('<4sII', b'glTF', 2, 0)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(buf), b'BIN\0') + buf
struct.pack_into('<I', o, 8, len(o)); open(path, 'wb').write(o)
