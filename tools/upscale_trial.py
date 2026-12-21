"""Пробный апскейл нескольких артов двумя моделями Real-ESRGAN (сравнение качества)."""
import io, json, os, subprocess, sys, time, urllib.request
subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "torch", "torchvision", "--index-url", "https://download.pytorch.org/whl/cpu"])
subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "spandrel", "pillow", "numpy"])
import numpy as np, torch
from PIL import Image
from spandrel import ModelLoader

MODELS = {
    "anime6b": "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth",
    "x4plus": "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth",
}
os.makedirs("data/hd", exist_ok=True)
skins = {s["id"]: s for s in json.load(open("skins.json", encoding="utf-8"))}
ids = [6, 31, 747, 12]
arts = {}
for i in ids:
    req = urllib.request.Request(skins[i]["art"], headers={"User-Agent": "mlbb-cards-bot/0.1"})
    arts[i] = Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=60).read())).convert("RGB")
    arts[i].save(f"data/hd/{i}_orig.png")
torch.set_num_threads(os.cpu_count())
log = []
for name, url in MODELS.items():
    path = f"/tmp/{name}.pth"
    urllib.request.urlretrieve(url, path)
    model = ModelLoader().load_from_file(path).eval()
    for i, im in arts.items():
        t = time.time()
        x = torch.from_numpy(np.asarray(im).copy()).permute(2, 0, 1).float().div(255).unsqueeze(0)
        with torch.inference_mode():
            y = model(x).clamp(0, 1)[0].permute(1, 2, 0).mul(255).round().byte().numpy()
        Image.fromarray(y).save(f"data/hd/{i}_{name}.jpg", quality=92)
        log.append(f"{name} #{i} {im.size}->{y.shape[1]}x{y.shape[0]} {time.time() - t:.1f}s")
        print(log[-1], flush=True)
open("data/hd/log.txt", "w").write("\n".join(log) + f"\ncpus={os.cpu_count()}\n")
