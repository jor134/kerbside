"""The GT cars (GT3/GT300) for Pitside's GT class (dev only for now), from their Sketchfab originals (CC BY 4.0), made with
rally_vehicle.py like the hypercars. Each one's own steering wheel (and the Supra's column) taken out: the game puts its
race wheel in its place. Decal sheets, badges, windscreen banners and nets left out; screens, plates and belts kept
but painted plain (no lettering), so no holes where they were. The liveries painted one solid colour (sponsors all over
them), the tyres' lettering painted out, the road wheels split out to spin and steer.
Your own car's copy keeps the cockpit and the bodywork at full detail (what you see up close) and simplifies only the
rest (lights, mechanics, rims), seams held shut so there are no holes; the field's copy is light (25,000 triangles).
  python3 tools/gtcar.py bmw|porsche|supra SRC.glb      (writes public/models/gt/<name>.glb and <name>.lod.glb)
(Dec 15 2026: first tried with a Ferrari 296 and another BMW upload, both non-commercial licences; replaced by these.
 Dec 17: full copies raised from 150,000 triangles, liveries made solid, the Supra's column cut out.)"""
import sys, subprocess, os
DARK, SCREEN = '#1c1c1c', '#0c0f12'
CARS = {
    'bmw': dict(src='"2026 BMW M4 GT3 EVO" by VTDAT23 (Sketchfab), CC BY 4.0', len=4.94, tris=420000,
        mats=r'^(INT_Steer|INT_Steer_Carbon_Forged|BTN_STTER|LED_STEER_0|INT_DECALS|EXT_Decals|EXT_Banner|INT_Banner|INT_NET|TRANSPARENTE)$',
        full=r'^(INT_.*|EXT_Carpaint_Inst|carbon|plastics|BELT_.*|DISPLAY|RACE_LOGIC|FUEL_LCD|LUMI|LED_RPM|MIRROR)$',
        wheels=r'^(EXT_Tyre|EXT_RIM)$',
        paint=f'16:fill:0,0,1024,1024:#1c4fa8;2:bright:0,0,1024,1024:90:#262626;18:fill:489,364,1024,450:#969696;'
              f'0:fill:0,0,1024,1024:{DARK};13:fill:0,0,1024,1024:{SCREEN};20:fill:0,0,1024,1024:{SCREEN};22:fill:0,0,1024,1024:{SCREEN};'
              f'28:fill:0,0,1024,1024:{DARK};21:fill:0,0,1024,1024:{DARK};17:fill:0,0,1024,1024:#2a2a2a'),
    'porsche': dict(src='"2024 Porsche 992 GT3 R" by Dave Love (Sketchfab), CC BY 4.0', len=4.62, tris=440000,
        mats=r'^(EXT_RIM_BLUR(_\d)?|INT_Steer|INT_Steer_Carbon|STEER_PLASTIC|INT_DECALS|EXT_Banner|INT_BANNER|INT_NET|WorldGridMaterial|EXT_Details(_\d)?|PHISICS_DASH(_\d)?)$',
        full=r'^(INT_.*|SEAT_.*|SPARCO_.*|BELT_.*|DISPLAY.*|LED_RACELOGIC|EXT_Carpaint_Inst|MIRROR)$',
        wheels=r'^(EXT_RIM(_\d)?|MI_Tyre_Flex_Dry_R(_\d)?)$',
        paint=f'12:fill:0,0,1024,1024:#e6e6e4;2:bright:0,0,1024,1024:90:#262626;'
              f'31:fill:0,0,1024,1024:{SCREEN};32:fill:0,0,1024,1024:{SCREEN};34:fill:0,0,1024,1024:{SCREEN};16:fill:0,0,1024,1024:#2a2a2a'),
    'supra': dict(src='"ToyotaGR Supra GT300 | www.vecarz.com" by vecarz (Sketchfab), CC BY 4.0', len=4.53, tris=0, # kept whole (357,000)
        mats=r'^(INT_DETAILS_PLASTIC_NM\.001|INT_LED\.001|INT_LCD\.001)$', full='',
        cut=r'^11_-_Default$:-0.57,0.55,-0.12,-0.22,0.83,0.40', # the steering wheel's hub and its column (right-hand drive)
        wheels=r'^(rims_chromes|19_-_Default)$',
        paint='4:fill:0,0,1024,1024:#c0161e;0:fill:0,0,1024,1024:#3a3a3a;2:fill:0,0,1024,1024:#3a3a3a'),
}
name, SRC = sys.argv[1], sys.argv[2]; C = CARS[name]; OUT = 'public/models/gt/'; os.makedirs(OUT, exist_ok=True)
own = ['--tris', str(C['tris']), '--minpart', '500'] + (['--full', C['full']] if C['full'] else [])
for dst, tex, extra in [(name + '.glb', 1024, own), (name + '.lod.glb', 512, ['--tris', '25000', '--weld', '--minpart', '150'])]:
    subprocess.run([sys.executable, '-I', 'tools/rally_vehicle.py', SRC, OUT + dst, '--len', str(C['len']), '--maxtex', str(tex),
                    '--drop', C['mats'], '--wheels', C['wheels'] + ':4:0.8', '--paint', C['paint'], '--credit', C['src']]
                   + (['--cut', C['cut']] if C.get('cut') else []) + extra, check=True)
