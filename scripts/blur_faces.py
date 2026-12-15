import subprocess, sys, json, os
import cv2, numpy as np

src, dst = sys.argv[1], sys.argv[2]
model = os.path.join(os.path.dirname(__file__), "yunet.onnx")

# ffprobe after autorotation: displayed size
info = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height,avg_frame_rate,nb_frames:stream_side_data=rotation", "-of", "json", src]))["streams"][0]
w, h = info["width"], info["height"]
if any(abs(d.get("rotation", 0)) in (90, 270) for d in info.get("side_data_list", [])):
    w, h = h, w
fps, frames = info["avg_frame_rate"], info.get("nb_frames", "?")

dec = subprocess.Popen(["ffmpeg", "-nostdin", "-v", "error", "-i", src, "-f", "rawvideo", "-pix_fmt", "bgr24", "-"], stdout=subprocess.PIPE)
enc = subprocess.Popen(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{w}x{h}", "-r", fps,
    "-i", "-", "-i", src, "-map", "0:v", "-map", "1:a?", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-movflags", "+faststart", dst], stdin=subprocess.PIPE)

# 1x catches close faces, 2x upscale catches small background faces
det = cv2.FaceDetectorYN.create(model, "", (w, h), score_threshold=0.5)
det2 = cv2.FaceDetectorYN.create(model, "", (w * 2, h * 2), score_threshold=0.6)  # 0.55-0.58 hits were wood texture
prof = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_profileface.xml")

def profiles(gray):
    g = cv2.resize(gray, (w // 2, h // 2))  # half-res: 4x faster
    out = [tuple(b) for b in prof.detectMultiScale(g, 1.1, 5, minSize=(15, 15))]
    # cascade only finds left-facing profiles, so run it mirrored too
    out += [(w // 2 - x - bw, y, bw, bh) for x, y, bw, bh in prof.detectMultiScale(cv2.flip(g, 1), 1.1, 5, minSize=(15, 15))]
    return [tuple(v * 2 for v in b) for b in out]
HOLD = 8  # keep a box this many frames after a missed detection, so blur doesn't flicker off
recent, n, total = [], 0, 0
while True:
    buf = dec.stdout.read(w * h * 3)
    if len(buf) < w * h * 3:
        break
    f = np.frombuffer(buf, np.uint8).reshape(h, w, 3).copy()
    _, faces = det.detect(f)
    boxes = [] if faces is None else [tuple(map(int, x[:4])) for x in faces]
    if n % 3 == 0:  # slow detectors every 3rd frame; HOLD covers the gap
        _, faces2 = det2.detect(cv2.resize(f, (w * 2, h * 2)))
        boxes += [] if faces2 is None else [tuple(int(v / 2) for v in x[:4]) for x in faces2]
        boxes += profiles(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY))
    total += len(boxes)
    recent = [(b, n) for b in boxes] + [(b, t) for b, t in recent if n - t <= HOLD]
    for (x, y, bw, bh), _ in recent:
        p = int(0.35 * max(bw, bh))  # padding to cover hair/ears/chin
        x0, y0, x1, y1 = max(0, x - p), max(0, y - p), min(w, x + bw + p), min(h, y + bh + p)
        if x1 > x0 and y1 > y0:
            roi = f[y0:y1, x0:x1]
            small = cv2.resize(roi, (max(1, (x1 - x0) // 12), max(1, (y1 - y0) // 12)))
            f[y0:y1, x0:x1] = cv2.GaussianBlur(cv2.resize(small, (x1 - x0, y1 - y0)), (0, 0), 8)
    enc.stdin.write(f.tobytes())
    n += 1
    if n % 10 == 0: print(f"{n}/{frames}", flush=True)  # progress line read by the app
enc.stdin.close(); enc.wait(); dec.wait()
print(f"{n} frames, {total} face detections")
assert n > 0 and enc.returncode == 0
