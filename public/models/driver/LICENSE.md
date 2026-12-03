# Driver avatar model and VR gloves

`driver.glb` and `gloves.glb` are made from **"Race Car Driver - Low Poly"** by **tomkart**
(https://sketchfab.com/3d-models/race-car-driver-low-poly-0fedfae53537473ba2ee3d9b722e0c66),
licensed under **CC BY 4.0** (http://creativecommons.org/licenses/by/4.0/).

Changes (tools/driver_model.py): the face inside the helmet removed; the suit, glove and helmet textures turned to greys
so each person's colour tints them; the neck brace baked to vertex colours; scaled, turned and rigged with 15 bones so
the app can pose it.

Changes (tools/glove_model.py, tools/glove_tex.py): the glove maker's logos and badges painted out of the glove texture;
the two gloves cut out and laid out in the hand's own frame for your hands in VR, with the gauntlets as separate pieces.
