"""Увеличивает арты скинов в 4 раза нейросетью Real-ESRGAN (модель anime 6B).

python tools/upscale_art.py OUT_DIR --shard I --shards N [--existing DIR]
Обрабатывает только свою часть (shard) и пропускает арты, уже лежащие в --existing.
"""
import argparse, io, json, os, sys, time, urllib.request
import numpy as np, torch
from PIL import Image
from spandrel import ModelLoader

TARGET_W = 960
MODEL_URL = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--shard", type=int, default=0)
    ap.add_argument("--shards", type=int, default=1)
    ap.add_argument("--existing")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    skins = sorted(json.load(open("skins.json", encoding="utf-8")), key=lambda s: s["id"])
    todo = [s for k, s in enumerate(skins) if k % a.shards == a.shard
            and not (a.existing and os.path.exists(os.path.join(a.existing, f"{s['id']}.webp")))]
    print(f"shard {a.shard}/{a.shards}: {len(todo)} to upscale", flush=True)
    if not todo:
        return
    urllib.request.urlretrieve(MODEL_URL, "/tmp/model.pth")
    model = ModelLoader().load_from_file("/tmp/model.pth").eval()
    torch.set_num_threads(os.cpu_count())
    errors = 0
    for n, s in enumerate(todo, 1):
        t = time.time()
        try:
            req = urllib.request.Request(s["art"], headers={"User-Agent": "mlbb-cards-bot/0.1 (fan project)"})
            im = Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=60).read())).convert("RGB")
            if im.width >= TARGET_W:
                # редкие арты уже в высоком разрешении — нейросеть не нужна
                im.resize((TARGET_W, round(im.height * TARGET_W / im.width)), Image.LANCZOS) \
                  .save(os.path.join(a.out, f"{s['id']}.webp"), quality=92, method=4)
                print(f"[{n}/{len(todo)}] #{s['id']} already HD", flush=True)
                continue
            if im.width > 320:  # ограничиваем вход, чтобы не кончилась память
                im = im.resize((320, round(im.height * 320 / im.width)), Image.LANCZOS)
            x = torch.from_numpy(np.asarray(im).copy()).permute(2, 0, 1).float().div(255).unsqueeze(0)
            with torch.inference_mode():
                y = model(x).clamp(0, 1)[0].permute(1, 2, 0).mul(255).round().byte().numpy()
            Image.fromarray(y).save(os.path.join(a.out, f"{s['id']}.webp"), quality=92, method=4)
            print(f"[{n}/{len(todo)}] #{s['id']} {time.time() - t:.1f}s", flush=True)
        except Exception as e:
            errors += 1
            print(f"ERROR #{s['id']}: {e!r}", flush=True)
    sys.exit(1 if errors > len(todo) * 0.05 else 0)


if __name__ == "__main__":
    main()
