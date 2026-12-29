"""火球與黑煙的動態圖：模擬一次、烘成格子圖，遊戲只播放（src/render/fireClouds.ts）。

用法：python3 scripts/bake-fire-cloud.py <輸出資料夾> [格數 N=160] [種子=1]
需要 numpy、scipy、Pillow。同一組參數每次跑出一樣的圖。

輸出 fire-cloud-a.webp、fire-cloud-b.webp（通道見 cloud_bake.py）與 fire-cloud.json（每一格的取景半徑，
最後一格 = 1）。
"""
import json, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from cloud_bake import FRAMES, Box, frame_times, save_sheets, smooth_reach, step_dt

OUT = sys.argv[1]
N = int(sys.argv[2]) if len(sys.argv) > 2 else 160
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 1
SECONDS = 3.2
STEPS = 200

box = Box(N, SEED)
noise, rng, H, AX = box.noise, box.rng, box.h, box.ax
X, Y, Z = box.xyz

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

# 三種粗細的亂流
EDDIES = [(box.curl_noise(n), k) for n, k in ((11, 0.7), (26, 1.1), (52, 1.15))]
heat = fuel.copy()
soot = fuel * 0.25
for a in range(3):
    for field, k in EDDIES:
        u[a] += 0.16 * k * field[a] * (fuel > 0.02)

shots, want = [], frame_times(SECONDS)
want[0] = 0.0
clock, t0 = 0.0, time.time()


def shot():
    # 一格只留要畫的兩個場；縮成半精度省記憶體
    shots.append((soot.astype(np.float16), heat.astype(np.float16)))


for step in range(STEPS):
    dt = step_dt(SECONDS, STEPS, step)
    while len(shots) < FRAMES and want[len(shots)] <= clock + 1e-9:
        shot()
    burn = fuel * (1 - np.exp(-dt * 3.4))
    fuel = fuel - burn
    heat = np.minimum(heat + burn * 1.5, 1.6)
    # 冷得快的地方煙也濃
    soot = soot + burn * (0.8 + 0.7 * np.clip(cool, 0, 2.5))
    box.swirl(u, 4.0 * H * dt)
    u[1] += dt * (0.85 * heat - 0.02 * soot)
    # 熱的地方一直被攪動，冷掉的煙只剩一點
    push = dt * (2.8 * np.clip(heat, 0, 1) + 0.35 * np.clip(soot, 0, 1))
    box.stir(u, EDDIES, push, step)
    drag = np.exp(-dt * 1.1)
    u = box.project([c * drag for c in u], burn / dt * 1.9)
    *u, heat, soot, fuel, cool = box.carry(
        [(c, False) for c in u] + [(heat, True), (soot, True), (fuel, True), (cool, False)], u, dt)
    # 越熱掉得越快；稀薄的邊緣先冷，亮的留在裂縫裡
    heat = heat / (1 + dt * cool * (0.6 + 1.3 * heat ** 2))
    clock += dt
while len(shots) < FRAMES:
    shot()
print('模擬', round(time.time() - t0), 's', flush=True)

# 整團往上浮：取景中心固定在最後一格的重心附近
m = shots[-1][0].astype(np.float32).sum((0, 2))
CY = float((m * AX).sum() / m.sum()) * 0.5 - 0.05


def reach(pair):
    """看得到的部分離中心最遠多少"""
    m = np.maximum(pair[0].max(2), pair[1].max(2)).astype(np.float32)
    x, y = np.where(m > 0.03)
    return max(np.abs(AX[x]).max(), np.abs(AX[y] - CY).max())


halves = smooth_reach([reach(s) for s in shots])
with ThreadPoolExecutor(4) as pool:
    save_sheets(f'{OUT}/fire-cloud', pool.map(lambda j: box.render(*j[0], j[1], CY, 95.0, 11.0), zip(shots, halves)))
json.dump({'radius': [round(float(h / halves[-1]), 4) for h in halves], 'centre': round(float((CY + 0.10) / halves[-1]), 4)},
          open(f'{OUT}/fire-cloud.json', 'w'))
print('共', round(time.time() - t0), 's 半徑', halves[0], halves[-1], 'CY', CY)
