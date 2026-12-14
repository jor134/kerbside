"""The hypercars (Le Mans prototypes) for Pitside's Hypercar class, from their Sketchfab originals (CC BY 4.0), made with
rally_vehicle.py like the rally vehicles: each one's own steering wheel taken out (the game puts its race wheel in its
place), the sponsors' and makers' logos painted out, the motion-blur copies of the rims and duplicate parts left out, the road wheels split out to spin and steer,
a full copy for your own car and a light one for the rest of the field.
  python3 tools/hypercar.py ferrari|peugeot|alpine SRC.glb      (writes public/models/hyper/<name>.glb and <name>.lod.glb)"""
import json, struct, sys, re, subprocess, os
import numpy as np
CARS = {
    # node names to leave out (duplicates and blur copies), materials to leave out (steering wheel and its screen and
    # lights, blur rims, glows, the inner copy of the windscreen, which doubled its tint),
    # road wheels' materials, real length (m), credit
    'ferrari': dict(nodes=r'^Object_74$', mats=r'^(EXT_Rim_Blur.*|sw_.*|963_sw_carbon|GLOW.*|TRANSPARENTE|DISPLAY_TRANSPARENTE|logo_cos|DISPLAY|kers_.*|963_CLEARLED|INT_Glass)$',
                    wheels=r'^(RIMS|Wheels|EXT_Tyre)$', len=5.1, credit='"Ferrari 499p For (vecarz)" by clementinaferreiro19 (Sketchfab), CC BY 4.0'),
    'peugeot': dict(nodes=r'SBLUR|RIM_BLUR|RIM_STATIC|STEERWHEEL', mats=r'^(EXT_RIM_BLUR|STEER_.*|INT_GLASS_STEER|EXT_DECALS|INT_DECALS|DISPLAY|DISPALY2|LED.*|INT_EDS|INT_NUMMBER|INT_LIGHTS_GLOW|INT_GLASS)$',
                    wheels=r'^(EXT_RIMS|EXT_TIRES)$', len=5.15, credit='"2024 | Peugeot 9X8 EVO" by kevin (Sketchfab), CC BY 4.0'),
    'alpine': dict(nodes=r'^$', mats=r'^(8432765|\.014|847696450347)$', wheels=r'^(material|material_23)$', len=4.75,
                   credit='"Alpine A480 Le Mans Hypercar" by www.vecarz.com (Sketchfab), CC BY 4.0'),
}
# the sponsors' and makers' logos painted out (rally_vehicle.py --paint; rectangles in 1024 units of each source image):
# lettering and badges set in a body colour take that colour ('islands'), blue sponsor panels go to the body colour,
# lettering on patterned paint is smoothed away ('median'), the tyres' maker bands go to the rubber's colour.
# The decal sheets (Peugeot's, the Alpine's sticker sheet) and the Ferrari's engine-maker plate are left out instead.
PAINT = {
    'ferrari': '39:blues:875,245,945,365:#de0000;39:blues:875,440,945,550:#de0000;39:islands:0,0,1024,100:#de0000:45:2500;39:islands:0,100,565,700:#de0000:45:2500;39:islands:670,100,1024,355:#de0000:45:2500;39:islands:670,450,1024,700:#de0000:45:2500;39:islands:776,355,794,450:#de0000:45:2500;39:islands:935,355,1024,450:#de0000:45:2500;39:islands:565,165,670,630:#de0000:45:2500;39:islands:0,700,1024,1024:#de0000:45:2500;39:islands:875,245,945,365:#de0000:45:3000;39:islands:875,440,945,550:#de0000:45:3000;39:fill:138,64,186,82:#4f4f50;39:fill:138,730,186,748:#4f4f50;39:median:140,84,200,104:13:25;39:median:140,704,200,722:13:25;39:median:5,225,75,250:13:25;39:median:5,560,75,585:13:25;39:median:480,365,535,385:13:25;39:median:480,420,535,442:13:25;39:median:870,185,935,230:13:25;39:median:965,30,1020,110:13:25;39:median:850,875,905,905:13:25;39:median:975,880,1015,930:13:25;39:islands:566,98,625,113:#de0000:45:900:0.3;39:islands:580,684,625,702:#de0000:45:900:0.3;45:islands:0,0,1024,800:#ffffff:60:40000:0.6:500;45:islands:100,780,560,1024:#ffb900:60:8000:0.6:320;7:islands:150,0,850,220:#2b2c2b:30:60000:0.5:600;7:islands:200,780,870,1024:#2b2c2b:30:60000:0.5:600;5:blues:0,0,1024,1024:#101010;5:islands:0,620,500,1024:#080c08:40:20000:0.5:600;5:islands:0,530,440,620:#080c08:40:20000:0.5:600;5:islands:0,200,1024,300:#080c08:40:3000:0.5:200;31:fill:0,0,1024,1024:#050505',
    'peugeot': '11:median:15,215,42,360:17:25;11:median:275,45,310,97:17:25;11:median:275,470,310,512:17:25;11:median:3,60,24,125:17:25;11:median:66,15,90,70:17:25;11:median:112,100,132,155:17:25;11:median:112,410,132,470:17:25;11:median:160,150,245,175:17:25;11:median:145,400,230,425:17:25;11:islands:130,245,200,330:#1d1d1d:50:3000:0.5:120;11:median:100,250,130,310:17:25;11:median:62,335,86,388:17:25;11:islands:97,352,132,390:#b7b7bc:50:3000:0.4:80;11:median:415,205,545,250:17:25;11:median:415,325,545,368:17:25;11:islands:635,25,690,75:#1d1d1d:50:3000:0.5:120;11:islands:635,505,690,545:#1d1d1d:50:3000:0.5:120;11:median:530,75,605,102:17:25;11:median:530,467,605,497:17:25;11:median:965,104,995,148:17:25;11:median:960,422,995,465:17:25;11:median:284,530,332,570:17:25;11:median:155,650,240,686:17:25;11:median:155,765,240,800:17:25;11:median:174,584,214,606:17:25;11:median:182,850,222,873:17:25;11:islands:436,608,480,650:#1d1d1d:50:3000:0.5:120;11:islands:433,800,477,846:#1d1d1d:50:3000:0.5:120;11:median:2,805,26,868:17:25;11:median:5,868,75,1006:17:25;11:median:70,514,92,570:17:25;11:islands:510,600,712,650:#1d1d1d:50:3000:0.5:120;11:islands:510,805,712,856:#1d1d1d:50:3000:0.5:120;11:islands:695,703,862,750:#a1a70d:50:4000:0.5:200;11:islands:958,585,1023,835:#1d1d1d:50:3000:0.5:120;1:islands:0,0,1024,520:#1e1e1e:40:80000:0.5:1100',
    'alpine': '2:islands:0,0,1024,1024:#141414:55:5000:0.5:140;2:islands:0,425,1024,520:#141414:55:15000:0.5:220;2:islands:0,0,1024,1024:#104169:90:1500:0.6:140;2:islands:930,815,1015,945:#f0f0f0:60:2500:0.5:140;2:islands:770,815,930,945:#f0f0f0:60:2500:0.5:140;8:islands:0,0,1024,1024:#171717:40:80000:0.5:1100;7:fill:592,322,668,608:#8c8673;6:islands:0,0,1024,1024:#060606:40:3000:0.5:100',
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
for dst, tris, tex, weld in [(name + '.glb', 140000, 1024, []), (name + '.lod.glb', 25000, 512, ['--weld'])]: # yours: seams held shut; the field's: seams joined
    subprocess.run([sys.executable, '-I', 'tools/rally_vehicle.py', '/tmp/hc_prep.glb', OUT + dst, '--len', str(C['len']), '--tris', str(tris), '--maxtex', str(tex),
                    '--drop', C['mats'], '--wheels', C['wheels'] + ':4:0.8', '--paint', PAINT[name], '--credit', C['credit']] + weld, check=True)
