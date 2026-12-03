# Paints the maker's logos and badges out of the glove texture of "Race Car Driver - Low Poly" (tomkart, CC BY 4.0),
# so no real brand shows on the avatars' or your own gloves. Used by driver_model.py and glove_model.py.
import numpy as np, cv2
from PIL import Image
# boxes on the left half of the 1024 x 512 texture (x0, y0, x1, y1); the right half is its mirror image
LOGOS = [(124, 152, 196, 190), (58, 204, 122, 254), (176, 356, 240, 430), (312, 388, 418, 496), (372, 328, 450, 446)]
def clean(im):
    a = np.asarray(im.convert('RGB')).copy(); h, w = a.shape[:2]; sx, sy = w / 1024, h / 512
    mask = np.zeros((h, w), np.uint8)
    for x0, y0, x1, y1 in LOGOS:
        for X0, X1 in ((x0, x1), (1023 - x1, 1023 - x0)):
            mask[int(y0 * sy):int(y1 * sy), int(X0 * sx):int(X1 * sx)] = 255
    bgr = cv2.cvtColor(a, cv2.COLOR_RGB2BGR); b, g, r = [bgr[:, :, i].astype(int) for i in range(3)]
    bg = ((b > r + 40) & (b > g + 40)).astype(np.uint8) * 255 # the blue backdrop round the glove pieces
    small = cv2.resize(bgr, (w // 4, h // 4), interpolation=cv2.INTER_AREA); smask = cv2.resize(bg, (w // 4, h // 4), interpolation=cv2.INTER_NEAREST)
    fill = cv2.resize(cv2.inpaint(small, smask, 5, cv2.INPAINT_TELEA), (w, h), interpolation=cv2.INTER_LINEAR)
    bgr[bg > 0] = fill[bg > 0] # spread the glove's own colours over the backdrop so nothing blue bleeds in
    out = cv2.inpaint(bgr, mask, 9, cv2.INPAINT_TELEA)
    return Image.fromarray(cv2.cvtColor(out, cv2.COLOR_BGR2RGB))
