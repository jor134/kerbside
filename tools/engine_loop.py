# The race cars' engine (public/sfx/engine_car.mp3, played by engine.js): a pull through one gear in the recording, its rising
# pitch evened out so it sits at constant revs, then cross-faded into a seamless loop. engine.js pitches it with the revs.
# The file carries PAD seconds of the loop's own end before it and of its start after it (MP3 adds silence at the ends).
# usage: python3 tools/engine_loop.py in.mp3 public/sfx/engine_car.mp3
import sys, subprocess, numpy as np
src, dst = sys.argv[1], sys.argv[2]; SR = 44100; T0, T1, REF, XF, PAD, RMS = 4.0, 14.1, 410.0, 0.5, 0.25, 0.1195
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', src, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout; a = np.frombuffer(raw, np.float32).astype(np.float64)
N = 8192; Z = 8 * N; w = np.hanning(N); ts = np.arange(T0 - 0.2, T1 + 0.3, 0.05); fs = []; prev = 380.0
for t in ts: # the firing note, followed from one moment to the next (all four lowest harmonics together)
    i = int(t * SR) - N // 2; S = np.abs(np.fft.rfft(a[i:i + N] * w, Z)); c = np.arange(prev - 8, prev + 8, 0.25); sc = sum(np.log(S[np.rint(c * h * Z / SR).astype(int)] + 1e-6) for h in (1, 2, 3, 4)); prev = c[sc.argmax()]; fs.append(prev)
fs = np.convolve(np.pad(fs, 6, 'edge'), np.ones(13) / 13, 'valid'); print('note %.0f -> %.0f Hz' % (fs[4], fs[-6]))
pos = [T0]; step = 1 / SR
f_at = np.interp(np.arange(int((T1 - T0 + 0.2) * SR)) / SR + T0, ts, fs); warp = np.concatenate([[0], np.cumsum(f_at / REF)]) / SR # new time of each old sample
m = int(warp[int((T1 - T0) * SR)] * SR); old = np.interp(np.arange(m) / SR, warp, np.arange(len(warp)) / SR + T0) * SR; k = old.astype(int); fr = old - k
y = ((2 * a[k] + (a[k + 1] - a[k - 1]) * fr + (2 * a[k - 1] - 5 * a[k] + 4 * a[k + 1] - a[k + 2]) * fr ** 2 + (3 * a[k] - a[k - 1] - 3 * a[k + 1] + a[k + 2]) * fr ** 3) / 2) # cubic
x = int(XF * SR); n = len(y) - x
lo = int(SR / REF * 3); head = y[:x]; best = max(range(lo), key=lambda d: float(np.dot(head[:SR // 5], y[n - d:n - d + SR // 5]))); n -= best # start and end in step, so the cross-fade doesn't dip
r = np.linspace(0, np.pi / 2, x); lin = np.sin(r) ** 2; loop = y[:n].copy(); loop[:x] = y[:x] * lin + y[n:n + x] * (1 - lin)
env = np.sqrt(np.convolve(np.pad(loop ** 2, SR // 4, 'wrap'), np.ones(SR // 2) / (SR // 2), 'same')[SR // 4:-(SR // 4)]); loop *= RMS / env # even level
p = int(PAD * SR); out = np.concatenate([loop[-p:], loop, loop[:p]]).astype(np.float32)
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '128k', dst], input=out.tobytes(), check=True); print(f'loop {n / SR:.4f} s, peak {np.abs(out).max():.2f}')
