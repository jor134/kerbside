# Race car

"F1 2022 Generic Free (for @TheoDevF12)" by Posti Cloudmuziq Mästaré Formula 1 Team (https://sketchfab.com/PostiF1),
https://sketchfab.com/3d-models/f1-2022-generic-free-for-theodevf12-03a7c467b67e48ca9d0b6e9272ef0732,
CC BY 4.0 (http://creativecommons.org/licenses/by/4.0/).

Changes (tools/hq_car.py with tools/qem.c, the same models as You Can't Hide): all textures removed (with them the F1 and
tyre-maker logos), the steering wheel and glass dropped, each part recoloured to a solid colour (team paint, carbon, metal,
tyre, rim) and the mesh simplified with quadric edge collapses, which keeps the curves smooth. `car.glb` (about 80k triangles)
is used for full-size cars, `car_mini.glb` (about 20k) for the small cars on the table. In the app the paint takes each
team's colour and the rest is drawn dark.

## Steering wheel (wheel.glb)
"Race Steering wheel - Lamborghini Essenza SCV12" by SDC PERFORMANCE (https://sketchfab.com/3Duae), licensed CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/). Changes: simplified from 328,000 to about 60,000 triangles, scaled and
re-centred, the maker's badge painted out, the original screen replaced by the app's live display (tools/wheel_model.py).
