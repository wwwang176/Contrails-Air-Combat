"""炸彈落地掀起的土：模擬一次、烘成格子圖，遊戲只播放（src/render/fireClouds.ts）。

用法：python3 scripts/bake-dirt-burst.py <輸出資料夾> [格數 N=160] [種子=1]
需要 numpy、scipy、Pillow。同一組參數每次跑出一樣的圖。

土塊是一顆一顆的粒子：一束一束往外噴、受重力落下，邊飛邊把細土掉進空氣裡；細土跟著氣流翻。
輸出 dirt-burst-a.webp、dirt-burst-b.webp（通道見 cloud_bake.py）：從側面、斜 45 度、正上方各拍 64 格，
依序接在一起；dirt-burst.json 是每一格的取景半徑（最後一格 = 1）與三個角度的爆點位置。
"""
import json, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates
from cloud_bake import FRAMES, Box, frame_times, save_sheets, smooth_reach, step_dt

OUT = sys.argv[1]
N = int(sys.argv[2]) if len(sys.argv) > 2 else 160
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 1
# 與遊戲播放的秒數相同，土才會照真的重力落下
SECONDS = 6.0
STEPS = 170
# 方盒一邊代表 56 m
G = 9.8 / 56
FLOOR = -0.46
# 側面那一組的地面離格子底邊多遠，佔半寬的比例
GROUND = 0.08

box = Box(N, SEED)
rng, H, AX = box.rng, box.h, box.ax
X, Y, Z = box.xyz
solid = Y < FLOOR
rough = 0.4 * box.noise(8) + 0.4 * box.noise(18) + 0.4 * box.noise(38)
EDDIES = [(box.curl_noise(n), k) for n, k in ((10, 0.8), (24, 1.0), (50, 1.0))]

# ── 土塊：三十幾束，外加一團散的。每一束裡又是一坨一坨的，噴出去才有疏有密 ──
COUNT = 500_000
JETS, LUMPS = 30, 1800
jet_tilt = np.abs(rng.normal(0, 0.50, JETS)).clip(0, 1.1)
jet_turn = rng.uniform(0, 2 * np.pi, JETS)
jet_power = rng.uniform(0.95, 1.90, JETS) * (1 - 0.30 * jet_tilt)
of = rng.integers(0, JETS, LUMPS)
free = rng.random(LUMPS) < 0.30
lump_tilt = np.where(free, np.abs(rng.normal(0, 0.62, LUMPS)).clip(0, 1.35), jet_tilt[of] + rng.normal(0, 0.035, LUMPS))
lump_turn = np.where(free, rng.uniform(0, 2 * np.pi, LUMPS),
                     jet_turn[of] + rng.normal(0, 0.035, LUMPS) / np.maximum(np.sin(jet_tilt[of]), 0.2))
lump_speed = np.where(free, 1.05 * rng.random(LUMPS) ** 0.7, jet_power[of] * (0.15 + 0.85 * rng.random(LUMPS) ** 0.8))
which = rng.integers(0, LUMPS, COUNT)
a, b, speed = lump_tilt[which], lump_turn[which], lump_speed[which]
v = np.stack([np.sin(a) * np.cos(b), np.cos(a), np.sin(a) * np.sin(b)]) * speed
v = (v + rng.standard_t(3, (3, COUNT)) * 0.0055 * (0.4 + speed)).astype(np.float32)
p = rng.normal(0, 0.012, (3, COUNT)).astype(np.float32)
p[1] = FLOOR + np.abs(p[1])
# 越大塊空氣越擋不住
drag = (np.exp(rng.uniform(np.log(1.3), np.log(3.4), LUMPS))[which] * rng.uniform(0.85, 1.15, COUNT)).astype(np.float32)
mass = (np.exp(rng.normal(0, 1.0, LUMPS))[which] * rng.uniform(0.6, 1.4, COUNT)).astype(np.float32)
alive = np.ones(COUNT, bool)


def corners(q, n=N):
    """每一顆落在哪八個格子、各佔多少"""
    f = (q + 0.5) * n - 0.5
    i = np.floor(f).astype(np.int64)
    f = f - i
    for c in range(8):
        d = [(c >> s) & 1 for s in range(3)]
        w = np.prod([f[s] if d[s] else 1 - f[s] for s in range(3)], 0)
        at = [np.clip(i[s] + d[s], 0, n - 1) for s in range(3)]
        yield (at[0] * n + at[1]) * n + at[2], w


def splat(q, *values):
    out = [np.zeros(N ** 3) for _ in values]
    for at, w in corners(q):
        for o, value in zip(out, values):
            o += np.bincount(at, w * value, N ** 3)
    return [o.reshape(N, N, N).astype(np.float32) for o in out]


# 一顆粒子的份量換成濃度：與格數無關
CLOD = 0.0011 / COUNT
UNIT = CLOD / H ** 3

# ── 開場：貼地的一小團火，與被掀起來的細土 ──
r = np.sqrt(X ** 2 + (1.1 * (Y - FLOOR)) ** 2 + Z ** 2)
near = np.clip(1.25 - r / 0.052 + 0.5 * rough, 0, 1)
# 雜訊會在遠處也冒出零星的火
near *= np.clip(2.2 - r / 0.045, 0, 1)
near[solid] = 0
fuel = near * np.clip(0.8 + 0.6 * rough, 0.1, 1.7)
heat = fuel.copy()
dust = near * 0.15
u = [np.zeros((N,) * 3, np.float32) for _ in range(3)]
shots, want = [], frame_times(SECONDS)
clock, t0 = 0.0, time.time()


def shot():
    shots.append((dust.astype(np.float16), heat.astype(np.float16), p[:, alive].copy(), mass[alive]))


for step in range(STEPS):
    dt = step_dt(SECONDS, STEPS, step)
    while len(shots) < FRAMES and want[len(shots)] <= clock + 1e-9:
        shot()
    burn = fuel * (1 - np.exp(-dt * 9))
    fuel = fuel - burn
    heat = np.minimum(heat + burn * 1.3, 1.6)
    # 土塊帶著周圍的空氣走，邊飛邊掉細土
    q, w = p[:, alive], mass[alive] * UNIT
    load, px, py, pz, shed = splat(q, w, *(w * v[:, alive]), w * np.minimum(1, dt * 1.0 * np.sqrt(drag[alive])))
    pull = 1 - np.exp(-dt * 2.5 * load)
    for c, m in zip(u, (px, py, pz)):
        c += (m / np.maximum(load, 1e-6) - c) * pull
    dust = dust + shed * 2.2
    box.swirl(u, 3.0 * H * dt)
    u[1] += dt * (0.40 * heat - 0.012 * np.clip(dust, 0, 1.5))
    box.stir(u, EDDIES, dt * (1.6 * np.clip(heat, 0, 1) + 0.75 * np.clip(dust * 2, 0, 1)), step)
    u = box.project([c * np.exp(-dt * 0.9) for c in u], burn / dt * 1.4)
    for c in u:
        c[solid] = 0
    u[1][:, (AX >= FLOOR) & (AX < FLOOR + 1.5 * H), :] = np.maximum(u[1][:, (AX >= FLOOR) & (AX < FLOOR + 1.5 * H), :], 0)
    *u, heat, dust, fuel = box.carry([(c, False) for c in u] + [(heat, True), (dust, True), (fuel, True)], u, dt)
    dust[solid] = 0
    dust *= np.exp(-dt * 0.10)
    heat = heat / (1 + dt * (3.2 + 3.0 * heat ** 2))
    # 土塊被它那一格的空氣拖著，其餘照重力走
    air = np.stack([sum(c.ravel()[at] * k for at, k in corners(p)) for c in u])
    keep = np.exp(-drag * dt)
    v = (air + (v - air) * keep).astype(np.float32)
    v[1] -= G * dt
    p = (p + v * dt).astype(np.float32)
    alive &= (p[1] > FLOOR) & (np.abs(p) < 0.49).all(0)
    clock += dt
while len(shots) < FRAMES:
    shot()
print('模擬', round(time.time() - t0), 's', flush=True)


def reach(pair):
    """要多大的方框才裝得下：左右對稱，底邊固定在地面下一點"""
    dust, heat, at, _ = pair
    x, y = np.where(np.maximum(dust.max(2) * 0.6, heat.max(2)) > 0.03)
    wide, tall = [np.abs(AX[x]).max()], [AX[y].max() - FLOOR]
    if at.shape[1] > 2000:
        # 飛得特別遠的幾顆不算
        wide.append(np.quantile(np.abs(at[0]), 0.985))
        tall.append(np.quantile(at[1], 0.985) - FLOOR)
    return max(*wide, max(tall) / (2 - GROUND))


# 成像用的格子只鋪在取景範圍裡：剛炸開時整團只有幾公尺大，模擬的格子太粗
VIEW = 184
view = Box(VIEW, 0)
CELL, COLS = 192, 16
# 從三個俯角各拍一組：(俯角, 爆點在格子中心下方多遠, 往鏡頭方向偏多遠)，後兩個佔半寬的比例
ANGLES = [(0, 1 - GROUND, 0), (45, 0.43, 0.43), (90, 0, 1 - GROUND)]


def draw(job):
    (tilt, lift, near_by), ((dust, heat, at, w), half) = job
    up = np.array([0, np.cos(np.radians(tilt)), -np.sin(np.radians(tilt))], np.float32)
    front = np.array([0, np.sin(np.radians(tilt)), np.cos(np.radians(tilt))], np.float32)
    middle = np.array([0, FLOOR, 0]) + half * (lift * up + near_by * front)
    ax = (view.ax * 2 * half).astype(np.float32)
    x, v, d = np.meshgrid(ax, ax, ax, indexing='ij')
    y, z = middle[1] + v * up[1] + d * front[1], middle[2] + v * up[2] + d * front[2]
    grid = [(q + 0.5) / H - 0.5 for q in (x, y, z)]
    fine = lambda f: map_coordinates(f.astype(np.float32), grid, order=1, mode='constant')
    away = at - middle[:, None]
    q = np.stack([away[0], up @ away, front @ away]) / (2 * half)
    inside = (np.abs(q) < 0.498).all(0)
    clods = np.zeros(VIEW ** 3)
    for i, k in corners(q[:, inside], VIEW):
        clods += np.bincount(i, k * w[inside], VIEW ** 3)
    clods = gaussian_filter(clods.reshape(VIEW, VIEW, VIEW).astype(np.float32), 0.6) * CLOD * VIEW ** 3 / (2 * half) ** 3
    soot = fine(dust) + clods
    soot[y < FLOOR] = 0
    return view.render(soot, fine(heat), 0.5, 0.0, 95.0, 26.0, 2 * half, CELL)


halves = smooth_reach([reach(s) for s in shots])
with ThreadPoolExecutor(5) as pool:
    save_sheets(f'{OUT}/dirt-burst', pool.map(draw, [(a, s) for a in ANGLES for s in zip(shots, halves)]), COLS)
json.dump({'radius': [round(h / halves[-1], 4) for h in halves], 'lift': [a[1] for a in ANGLES]}, open(f'{OUT}/dirt-burst.json', 'w'))
print('共', round(time.time() - t0), 's 半徑', halves[0], halves[-1], '落地', round(1 - alive.mean(), 2))
