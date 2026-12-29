"""火球與黑煙的動態圖：模擬一次、烘成格子圖，遊戲只播放（src/render/fireClouds.ts）。

用法：python3 scripts/bake-fire-cloud.py <輸出資料夾> [格數 N=160] [種子=1]
需要 numpy、scipy、Pillow。同一組參數每次跑出一樣的圖。

輸出 8 × 8 格、每格 256 px，依時間由左到右、由上到下：
  fire-cloud-a.webp R 光從右邊來的亮度  G 光從上面來的亮度  B 不透明度
  fire-cloud-b.webp R 光從左邊來的亮度  G 光從鏡頭來的亮度  B 火的亮度（開根號）
  fire-cloud.json   每一格的取景半徑（最後一格 = 1）
"""
import json, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from scipy import fft
from scipy.ndimage import gaussian_filter, map_coordinates, zoom
from PIL import Image

OUT = sys.argv[1]
N = int(sys.argv[2]) if len(sys.argv) > 2 else 160
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 1
COLS, CELL = 8, 256
FRAMES = COLS * COLS
SECONDS = 3.2
STEPS = 200
# 前面密、後面疏：火球脹開只有零點幾秒，之後的煙慢慢翻
FRAME_CURVE = 1.7

rng = np.random.default_rng(SEED)
H = 1.0 / N
AX = (np.arange(N, dtype=np.float32) + 0.5) * H - 0.5
X, Y, Z = np.meshgrid(AX, AX, AX, indexing='ij')
I, J, K = (g.astype(np.float32) for g in np.meshgrid(*[np.arange(N)] * 3, indexing='ij'))
POOL = ThreadPoolExecutor(7)


def noise(scale):
    """可重現的平滑雜訊，與格數無關：在固定的粗格上取樣再放大。"""
    c = rng.standard_normal((scale,) * 3).astype(np.float32)
    f = zoom(c, N / scale, order=3, mode='grid-wrap', grid_mode=True)[:N, :N, :N]
    return f / f.std()


def sample(f, a, b, c):
    return map_coordinates(f, (a, b, c), order=1, mode='constant', prefilter=False)


def advect(f, u, dt, sharp):
    d = dt / H
    back = (I - u[0] * d, J - u[1] * d, K - u[2] * d)
    g = sample(f, *back)
    if not sharp:
        return g
    # 來回各走一次把抹平的細節補回來，再夾在鄰近值之內
    r = sample(g, I + u[0] * d, J + u[1] * d, K + u[2] * d)
    out = g + 0.5 * (f - r)
    lo, hi = np.minimum(g, 0.6 * g), np.maximum(g * 1.35, g + 0.02 * (g > 1e-3))
    return np.clip(out, lo, hi)


KX = 2 * np.pi * np.fft.fftfreq(N, H).astype(np.float32)
KZ = 2 * np.pi * np.fft.rfftfreq(N, H).astype(np.float32)
KX[N // 2] = 0
KZ[-1] = 0
KXX, KYY, KZZ = KX[:, None, None], KX[None, :, None], KZ[None, None, :]
K2 = KXX ** 2 + KYY ** 2 + KZZ ** 2
K2[K2 == 0] = 1


def project(u, div):
    """讓速度場的散度等於 `div`（燃燒的膨脹），其餘不可壓縮。"""
    F = [fft.rfftn(c, workers=8) for c in u]
    s = (1j * (KXX * F[0] + KYY * F[1] + KZZ * F[2]) - fft.rfftn(div, workers=8)) / K2
    return [fft.irfftn(F[a] + 1j * k * s, s=(N,) * 3, workers=8).astype(np.float32)
            for a, k in enumerate((KXX, KYY, KZZ))]


def curl(u):
    d = lambda f, a: (np.roll(f, -1, a) - np.roll(f, 1, a)) / (2 * H)
    return d(u[2], 1) - d(u[1], 2), d(u[0], 2) - d(u[2], 0), d(u[1], 0) - d(u[0], 1)


# ── 開場：一團主火球，外加十幾團往外甩的小火團 ──
rough = 0.35 * noise(7) + 0.40 * noise(18) + 0.40 * noise(40)
fuel = np.zeros((N,) * 3, np.float32)
u = [np.zeros((N,) * 3, np.float32) for _ in range(3)]


def blob(cx, cy, cz, r, vx, vy, vz):
    global fuel
    d = np.sqrt((X - cx) ** 2 + (Y - cy) ** 2 + (Z - cz) ** 2) / r
    m = np.clip(1.2 - d + 0.55 * rough, 0, 1)
    m = m * m * (3 - 2 * m)
    fuel = np.maximum(fuel, m)
    for c, v in zip(u, (vx, vy, vz)):
        c += v * m


blob(0, -0.10, 0, 0.068, 0, 0.12, 0)
for n in range(70):
    d = rng.standard_normal(3)
    d /= np.linalg.norm(d)
    r, s = rng.uniform(0.009, 0.022), rng.uniform(0.3, 1.5)
    c = d * rng.uniform(0.02, 0.075)
    blob(c[0], c[1] - 0.10, c[2], r, d[0] * s, d[1] * s + 0.1, d[2] * s)
# 燃料一塊濃一塊稀：各處膨脹得不一樣，表面才會皺、亮暗才會斑駁
fuel *= np.clip(0.7 + 0.6 * rough, 0.05, 1.7)


# 每一小塊冷得多快（1 = 平均），跟著氣流走：快的先變黑煙，慢的在裂縫裡留到最後
cool = np.clip(np.exp(1.1 * (0.45 * noise(9) + 0.65 * noise(20) + 0.55 * noise(42))), 0.10, 5.0)


def curl_noise(scale):
    """沒有散度的亂流，平均速度約 1。"""
    c = curl([noise(scale) for _ in range(3)])
    k = np.sqrt(sum((q ** 2).mean() for q in c))
    return [q / k for q in c]


# 三種粗細的亂流，跑的時候各自平移、輪流推
EDDIES = [(curl_noise(n), k) for n, k in ((11, 0.7), (26, 1.1), (52, 1.15))]
heat = fuel.copy()
soot = fuel * 0.25
for a in range(3):
    for field, k in EDDIES:
        u[a] += 0.16 * k * field[a] * (fuel > 0.02)

shots, want = [], [SECONDS * (i / (FRAMES - 1)) ** FRAME_CURVE for i in range(FRAMES)]
want[0] = 0.0
clock, t0 = 0.0, time.time()


def shot():
    # 一格只留要畫的兩個場；縮成半精度省記憶體
    shots.append((soot.astype(np.float16), heat.astype(np.float16)))


for step in range(STEPS):
    dt = SECONDS * (((step + 1) / STEPS) ** FRAME_CURVE - (step / STEPS) ** FRAME_CURVE)
    while len(shots) < FRAMES and want[len(shots)] <= clock + 1e-9:
        shot()
    burn = fuel * (1 - np.exp(-dt * 3.4))
    fuel = fuel - burn
    heat = np.minimum(heat + burn * 1.5, 1.6)
    # 冷得快的地方煙也濃
    soot = soot + burn * (0.8 + 0.7 * np.clip(cool, 0, 2.5))
    w = curl(u)
    m = np.sqrt(w[0] ** 2 + w[1] ** 2 + w[2] ** 2)
    g = np.stack(np.gradient(m))
    g /= np.sqrt((g ** 2).sum(0)) + 1e-4
    eps = 4.0 * H * dt
    u[0] += eps * (g[1] * w[2] - g[2] * w[1])
    u[1] += eps * (g[2] * w[0] - g[0] * w[2]) + dt * (0.85 * heat - 0.02 * soot)
    u[2] += eps * (g[0] * w[1] - g[1] * w[0])
    # 熱的地方一直被攪動，冷掉的煙只剩一點
    push = dt * (2.8 * np.clip(heat, 0, 1) + 0.35 * np.clip(soot, 0, 1))
    for n, (field, k) in enumerate(EDDIES):
        s = tuple(int(q) for q in np.array([3, 7, 5]) * (n + 1) * step * N / 160 / 6)
        for a in range(3):
            u[a] += push * k * np.roll(field[a], s, (0, 1, 2))
    drag = np.exp(-dt * 1.1)
    u = project([c * drag for c in u], burn / dt * 1.9)
    jobs = [POOL.submit(advect, f, u, dt, s) for f, s in
            ((u[0], False), (u[1], False), (u[2], False), (heat, True), (soot, True), (fuel, True), (cool, False))]
    a, b, c, heat, soot, fuel, cool = [j.result() for j in jobs]
    u = [a, b, c]
    # 越熱掉得越快；稀薄的邊緣先冷，亮的留在裂縫裡
    heat = heat / (1 + dt * cool * (0.6 + 1.3 * heat ** 2))
    clock += dt
while len(shots) < FRAMES:
    shot()
print('模擬', round(time.time() - t0), 's', flush=True)

# ── 畫：正投影看 −Z，光從右、左、上、鏡頭四個方向各打一次 ──
ABSORB, SHADOW = 95.0, 11.0


def render(job):
    (s, h), half = job
    s, h = s.astype(np.float32), h.astype(np.float32)
    if N < 200:
        s, h = (np.clip(gaussian_filter(f, 0.35), 0, None) for f in (s, h))
    a = 1 - np.exp(-s * ABSORB * H)
    front = np.cumprod(1 - a[:, :, ::-1], 2)[:, :, ::-1]
    seen = np.concatenate([front[:, :, 1:], np.ones((N, N, 1), np.float32)], 2)
    od = s * SHADOW * H
    lit = lambda ax, flip: np.exp(-(np.flip(np.cumsum(np.flip(od, ax), ax), ax) if flip else np.cumsum(od, ax)))
    # 多次散射：影子不會全黑
    soft = lambda q: 0.75 * q + 0.25 * np.sqrt(q)
    weight = seen * a
    total = weight.sum(2)
    lights = [(weight * soft(lit(ax, fl))).sum(2) / np.maximum(total, 1e-4)
              for ax, fl in ((0, True), (1, True), (0, False), (2, True))]
    fire = (seen * np.clip(h - 0.16, 0, None) ** 2.0 * 34.0 * H).sum(2)
    out = []
    p = np.linspace(-half, half, CELL, endpoint=False) + half / CELL
    gx, gy = np.meshgrid(p, CY - p)
    at = ((gx + 0.5) / H - 0.5, (gy + 0.5) / H - 0.5)
    cover = gaussian_filter(np.clip(total, 0, 1), 1.5)
    for f in lights:
        # 透明的地方往外抹開，縮小取樣時邊緣才不會變黑
        f = np.where(total > 0.02, f, gaussian_filter(f * total, 3) / np.maximum(gaussian_filter(total, 3), 1e-3))
        out.append(map_coordinates(np.clip(f, 0, 1), at, order=1, mode='nearest'))
    al = map_coordinates(total, at, order=3, mode='constant')
    fi = map_coordinates(np.sqrt(np.clip(fire, 0, 1)), at, order=3, mode='constant')
    # 格子邊緣收到 0，免得播放時看到方框
    edge = np.clip((1 - np.maximum(np.abs(gx), np.abs(gy + 0 - CY)) / half) * 16, 0, 1)
    return half, [np.clip(q, 0, 1) for q in (*out, al * edge, fi * edge)]


# 整團往上浮：取景中心固定在最後一格的重心附近
m = shots[-1][0].astype(np.float32).sum((0, 2))
CY = float((m * AX).sum() / m.sum()) * 0.5 - 0.05


def reach(pair):
    """看得到的部分離中心最遠多少"""
    m = np.maximum(pair[0].max(2), pair[1].max(2)).astype(np.float32)
    x, y = np.where(m > 0.03)
    return max(np.abs(AX[x]).max(), np.abs(AX[y] - CY).max())


# 取景只放大不縮小，而且平順，播放時整團才不會抖
halves = np.maximum.accumulate([reach(s) for s in shots])
halves = np.maximum(gaussian_filter(halves, 3, mode='nearest'), halves * 0.97) * 1.12
halves = [float(min(h, 0.5)) for h in halves]
with ThreadPoolExecutor(4) as pool:
    cells = list(pool.map(render, zip(shots, halves)))
A = np.zeros((COLS * CELL, COLS * CELL, 3), np.uint8)
B = np.zeros_like(A)
for i, (_, (right, top, left, front, alpha, fire)) in enumerate(cells):
    r, c = i // COLS * CELL, i % COLS * CELL
    q = lambda f: (f * 255 + 0.5).astype(np.uint8)
    A[r:r + CELL, c:c + CELL] = np.stack([q(right), q(top), q(alpha)], 2)
    B[r:r + CELL, c:c + CELL] = np.stack([q(left), q(front), q(fire)], 2)
Image.fromarray(A).save(f'{OUT}/fire-cloud-a.webp', lossless=True, quality=100, method=6)
Image.fromarray(B).save(f'{OUT}/fire-cloud-b.webp', lossless=True, quality=100, method=6)
json.dump({'radius': [round(float(h / halves[-1]), 4) for h in halves], 'centre': round(float((CY + 0.10) / halves[-1]), 4)},
          open(f'{OUT}/fire-cloud.json', 'w'))
print('共', round(time.time() - t0), 's 半徑', halves[0], halves[-1], 'CY', CY)
