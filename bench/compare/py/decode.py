"""OpenCV or pyzbar on a list of pictures, for bench/compare/run.mjs.

  python decode.py opencv|pyzbar jobs.json out.json

jobs.json: [{"key": "...", "path": "/abs/picture.png"}]
out.json:  {"versions": {...}, "unavailable": "why" | null, "results": {key: [det]}}
det:       {"format": "...", "text": "...", "points": [[x, y], ...]}   (pixels)

Single pass, default settings.
opencv: cv2.barcode.BarcodeDetector().detectAndDecodeWithType and
        cv2.QRCodeDetector().detectAndDecodeMulti on the colour picture.
pyzbar: pyzbar.decode on the picture as 8-bit grey (cv2.IMREAD_GRAYSCALE), every symbology ZBar
        enables by default. It runs in its own process because a native libzbar that crashes
        takes the interpreter with it; run.mjs reports that as "could not run".
"""
import ctypes
import ctypes.util
import json
import os
import sys

tool, jobs_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
jobs = json.load(open(jobs_path))
out = {"versions": {"python": sys.version.split()[0]}, "unavailable": None, "results": {}}


def finish():
    json.dump(out, open(out_path, "w"))
    sys.exit(0)


def pts(a):
    return [[float(x), float(y)] for x, y in a]


try:
    import cv2
    out["versions"]["opencv-python-headless"] = cv2.__version__
except Exception as e:  # noqa: BLE001
    out["unavailable"] = "OpenCV does not import (%s: %s)" % (type(e).__name__, e)
    finish()

if tool == "opencv":
    if not hasattr(cv2, "barcode"):
        out["unavailable"] = "this OpenCV build has no cv2.barcode module"
        finish()
    barcodes, qr = cv2.barcode.BarcodeDetector(), cv2.QRCodeDetector()
    for n, job in enumerate(jobs):
        img = cv2.imread(job["path"], cv2.IMREAD_COLOR)
        if img is None:
            raise SystemExit("cannot read " + job["path"])
        dets = []
        r = barcodes.detectAndDecodeWithType(img)
        if r[0]:
            for text, kind, quad in zip(r[1], r[2], r[3]):
                if text:
                    dets.append({"format": str(kind), "text": text, "points": pts(quad)})
        r = qr.detectAndDecodeMulti(img)
        if r[0]:
            for text, quad in zip(r[1], r[2]):
                if text:
                    dets.append({"format": "QR", "text": text, "points": pts(quad)})
        out["results"][job["key"]] = dets
        if (n + 1) % 100 == 0:
            print("opencv: %d/%d pictures" % (n + 1, len(jobs)), file=sys.stderr)
    finish()

if tool == "pyzbar":
    try:
        # Homebrew on Apple silicon keeps libzbar where the loader doesn't look by default
        if not ctypes.util.find_library("zbar"):
            for d in ("/opt/homebrew/lib", "/usr/local/lib"):
                if os.path.exists(os.path.join(d, "libzbar.dylib")):
                    os.environ["DYLD_FALLBACK_LIBRARY_PATH"] = d + ":" + os.environ.get("DYLD_FALLBACK_LIBRARY_PATH", "")
                    break
        import importlib.metadata as md
        from pyzbar import pyzbar, wrapper
        out["versions"]["pyzbar"] = md.version("pyzbar")
        major, minor = ctypes.c_uint(), ctypes.c_uint()
        wrapper.zbar_version(ctypes.byref(major), ctypes.byref(minor))
        out["versions"]["libzbar"] = "%d.%d" % (major.value, minor.value)
    except Exception as e:  # noqa: BLE001
        out["unavailable"] = "pyzbar does not import (%s: %s)" % (type(e).__name__, (str(e).splitlines() or [""])[0])
        finish()
    # versions on disk before the first decode, so a crash below still leaves them
    json.dump({**out, "unavailable": "the Python process died while pyzbar was decoding"}, open(out_path, "w"))
    for n, job in enumerate(jobs):
        grey = cv2.imread(job["path"], cv2.IMREAD_GRAYSCALE)
        if grey is None:
            raise SystemExit("cannot read " + job["path"])
        dets = []
        for s in pyzbar.decode(grey):
            p = [[q.x, q.y] for q in s.polygon] or [[s.rect.left, s.rect.top], [s.rect.left + s.rect.width, s.rect.top + s.rect.height]]
            dets.append({"format": s.type, "text": s.data.decode("utf-8", "replace"), "points": p})
        out["results"][job["key"]] = dets
        if (n + 1) % 100 == 0:
            print("pyzbar: %d/%d pictures" % (n + 1, len(jobs)), file=sys.stderr)
    finish()

raise SystemExit("unknown tool " + tool)
