"""The hypercars (Le Mans prototypes) for PitSide's Hypercar class, from their Sketchfab originals (CC BY 4.0), made with
rally_vehicle.py like the rally vehicles: each one's own steering wheel taken out (the game puts its race wheel in its
place), the motion-blur copies of the rims and duplicate parts left out, the road wheels split out to spin and steer,
a full copy for your own car and a light one for the rest of the field.
  python3 tools/hypercar.py ferrari|peugeot|alpine SRC.glb      (writes public/models/hyper/<name>.glb and <name>.lod.glb)"""
import json, struct, sys, re, subprocess, os
import numpy as np
CARS = {
    # node names to leave out (duplicates and blur copies), materials to leave out (steering wheel, blur rims, glows),
    # road wheels' materials, real length (m), credit
    'ferrari': dict(nodes=r'^Object_74$', mats=r'^(EXT_Rim_Blur.*|sw_.*|963_sw_carbon|GLOW.*|TRANSPARENTE|DISPLAY_TRANSPARENTE)$',
                    wheels=r'^(RIMS|Wheels|EXT_Tyre)$', len=5.0, credit='"Ferrari 499p For (vecarz)" by clementinaferreiro19 (Sketchfab), CC BY 4.0'),
    'peugeot': dict(nodes=r'SBLUR|RIM_BLUR|RIM_STATIC|STEERWHEEL', mats=r'^(EXT_RIM_BLUR|STEER_.*|INT_GLASS_STEER)$',
                    wheels=r'^(EXT_RIMS|EXT_TIRES)$', len=5.0, credit='"2024 | Peugeot 9X8 EVO" by kevin (Sketchfab), CC BY 4.0'),
    'alpine': dict(nodes=r'^$', mats=r'^$', wheels=r'^(material|material_23)$', len=4.75,
                   credit='"Alpine A480 Le Mans Hypercar" by www.vecarz.com (Sketchfab), CC BY 4.0'),
}
name, SRC = sys.argv[1], sys.argv[2]; C = CARS[name]; OUT = 'public/models/hyper/'; os.makedirs(OUT, exist_ok=True)
b = bytearray(open(SRC, 'rb').read()); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B0 = 20 + L + 8
CT = {5125: np.uint32, 5123: np.uint16, 5121: np.uint8}
nre = re.compile(C['nodes']); gone = 0
for n in j['nodes']:
    if 'mesh' not in n or not nre.search(n.get('name', '')): continue
    for p in j['meshes'][n['mesh']]['primitives']:
        if 'indices' not in p: continue
        ia = j['accessors'][p['indices']]; iv = j['bufferViews'][ia['bufferView']]; dt = CT[ia['componentType']]; off = B0 + iv.get('byteOffset', 0) + ia.get('byteOffset', 0)
        I = np.frombuffer(bytes(b[off:off + ia['count'] * np.dtype(dt).itemsize]), dt).reshape(-1, 3).copy(); I[:] = I[:, :1]
        b[off:off + I.nbytes] = I.tobytes(); gone += len(I)
print('%s: %d triangles of duplicate or blur parts out' % (name, gone))
open('/tmp/hc_prep.glb', 'wb').write(bytes(b))
for dst, tris, tex in [(name + '.glb', 110000, 1024), (name + '.lod.glb', 22000, 512)]:
    subprocess.run([sys.executable, '-I', 'tools/rally_vehicle.py', '/tmp/hc_prep.glb', OUT + dst, '--len', str(C['len']), '--tris', str(tris), '--maxtex', str(tex),
                    '--drop', C['mats'], '--wheels', C['wheels'] + ':4:0.8', '--credit', C['credit']], check=True)
