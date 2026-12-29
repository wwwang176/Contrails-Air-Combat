"""動態圖的共用部分：流體的解法、四個方向打光的成像、存成格子圖。

`bake-fire-cloud.py` 與 `bake-dirt-burst.py` 用。輸出的格子依時間由左到右、由上到下：
  <名稱>-a.webp R 光從右邊來的亮度  G 光從上面來的亮度  B 不透明度
  <名稱>-b.webp R 光從左邊來的亮度  G 光從鏡頭來的亮度  B 火的亮度（開根號）
"""
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from scipy import fft
from scipy.ndimage import gaussian_filter, map_coordinates, zoom
from PIL import Image

FRAMES = 64
# 前面密、後面疏：炸開只有零點幾秒，之後慢慢翻。遊戲播放時用同一條曲線
FRAME_CURVE = 1.7
POOL = ThreadPoolExecutor(7)


class Box:
    """邊長 1 的方盒，每邊 n 格，中心在原點。"""

    def __init__(self, n, seed):
        self.n, self.h = n, 1.0 / n
        self.rng = np.random.default_rng(seed)
        self.ax = (np.arange(n, dtype=np.float32) + 0.5) * self.h - 0.5
        self.xyz = np.meshgrid(self.ax, self.ax, self.ax, indexing='ij')
        self.ijk = [g.astype(np.float32) for g in np.meshgrid(*[np.arange(n)] * 3, indexing='ij')]
        kx = 2 * np.pi * np.fft.fftfreq(n, self.h).astype(np.float32)
        kz = 2 * np.pi * np.fft.rfftfreq(n, self.h).astype(np.float32)
        kx[n // 2] = 0
        kz[-1] = 0
        self.k = kx[:, None, None], kx[None, :, None], kz[None, None, :]
        self.k2 = sum(k ** 2 for k in self.k)
        self.k2[self.k2 == 0] = 1

    def noise(self, scale):
        """可重現的平滑雜訊，與格數無關：在固定的粗格上取樣再放大。"""
        n = self.n
        c = self.rng.standard_normal((scale,) * 3).astype(np.float32)
        f = zoom(c, n / scale, order=3, mode='grid-wrap', grid_mode=True)[:n, :n, :n]
        return f / f.std()

    def advect(self, f, u, dt, sharp):
        d, (i, j, k) = dt / self.h, self.ijk
        sample = lambda q, a, b, c: map_coordinates(q, (a, b, c), order=1, mode='constant', prefilter=False)
        g = sample(f, i - u[0] * d, j - u[1] * d, k - u[2] * d)
        if not sharp:
            return g
        # 來回各走一次把抹平的細節補回來，再夾在鄰近值之內
        r = sample(g, i + u[0] * d, j + u[1] * d, k + u[2] * d)
        out = g + 0.5 * (f - r)
        lo, hi = np.minimum(g, 0.6 * g), np.maximum(g * 1.35, g + 0.02 * (g > 1e-3))
        return np.clip(out, lo, hi)

    def carry(self, fields, u, dt):
        """同一步裡一起搬：(場, 要不要保留細節) 的清單"""
        return [j.result() for j in [POOL.submit(self.advect, f, u, dt, s) for f, s in fields]]

    def project(self, u, div):
        """讓速度場的散度等於 `div`（燃燒的膨脹），其餘不可壓縮。"""
        F = [fft.rfftn(c, workers=8) for c in u]
        s = (1j * sum(k * f for k, f in zip(self.k, F)) - fft.rfftn(div, workers=8)) / self.k2
        return [fft.irfftn(f + 1j * k * s, s=(self.n,) * 3, workers=8).astype(np.float32) for k, f in zip(self.k, F)]

    def curl(self, u):
        d = lambda f, a: (np.roll(f, -1, a) - np.roll(f, 1, a)) / (2 * self.h)
        return d(u[2], 1) - d(u[1], 2), d(u[0], 2) - d(u[2], 0), d(u[1], 0) - d(u[0], 1)

    def curl_noise(self, scale):
        """沒有散度的亂流，平均速度約 1。"""
        c = self.curl([self.noise(scale) for _ in range(3)])
        k = np.sqrt(sum((q ** 2).mean() for q in c))
        return [q / k for q in c]

    def swirl(self, u, eps):
        """把格子抹掉的小漩渦補回來"""
        w = self.curl(u)
        m = np.sqrt(w[0] ** 2 + w[1] ** 2 + w[2] ** 2)
        g = np.stack(np.gradient(m))
        g /= np.sqrt((g ** 2).sum(0)) + 1e-4
        u[0] += eps * (g[1] * w[2] - g[2] * w[1])
        u[1] += eps * (g[2] * w[0] - g[0] * w[2])
        u[2] += eps * (g[0] * w[1] - g[1] * w[0])

    def stir(self, u, eddies, push, step):
        """亂流各自平移、輪流推"""
        for n, (field, k) in enumerate(eddies):
            s = tuple(int(q) for q in np.array([3, 7, 5]) * (n + 1) * step * self.n / 160 / 6)
            for a in range(3):
                u[a] += push * k * np.roll(field[a], s, (0, 1, 2))

    def render(self, soot, heat, half, cy, absorb, shadow, side=1.0, cell=256):
        """正投影看 −Z，光從右、上、左、鏡頭四個方向各打一次；取景中心 (0, cy)、半寬 half。
        場只鋪在一小塊範圍時，`side` 是那一塊的實際邊長，光才會走對的厚度"""
        n, h = self.n, self.h
        s, t = soot.astype(np.float32), heat.astype(np.float32)
        if n < 200:
            s, t = (np.clip(gaussian_filter(f, 0.35), 0, None) for f in (s, t))
        a = 1 - np.exp(-s * absorb * h * side)
        front = np.cumprod(1 - a[:, :, ::-1], 2)[:, :, ::-1]
        seen = np.concatenate([front[:, :, 1:], np.ones((n, n, 1), np.float32)], 2)
        od = s * shadow * h * side
        lit = lambda ax, flip: np.exp(-(np.flip(np.cumsum(np.flip(od, ax), ax), ax) if flip else np.cumsum(od, ax)))
        # 多次散射：影子不會全黑
        soft = lambda q: 0.75 * q + 0.25 * np.sqrt(q)
        weight = seen * a
        total = weight.sum(2)
        lights = [(weight * soft(lit(ax, fl))).sum(2) / np.maximum(total, 1e-4)
                  for ax, fl in ((0, True), (1, True), (0, False), (2, True))]
        fire = (seen * np.clip(t - 0.16, 0, None) ** 2.0 * 34.0 * h * side).sum(2)
        out = []
        p = np.linspace(-half, half, cell, endpoint=False) + half / cell
        gx, gy = np.meshgrid(p, cy - p)
        at = ((gx + 0.5) / h - 0.5, (gy + 0.5) / h - 0.5)
        for f in lights:
            # 透明的地方往外抹開，縮小取樣時邊緣才不會變黑
            f = np.where(total > 0.02, f, gaussian_filter(f * total, 3) / np.maximum(gaussian_filter(total, 3), 1e-3))
            out.append(map_coordinates(np.clip(f, 0, 1), at, order=1, mode='nearest'))
        al = map_coordinates(total, at, order=3, mode='constant')
        fi = map_coordinates(np.sqrt(np.clip(fire, 0, 1)), at, order=3, mode='constant')
        # 格子邊緣收到 0，免得播放時看到方框
        edge = np.clip((1 - np.maximum(np.abs(gx), np.abs(gy - cy)) / half) * 16, 0, 1)
        return [np.clip(q, 0, 1) for q in (*out, al * edge, fi * edge)]


def frame_times(seconds):
    return [seconds * (i / (FRAMES - 1)) ** FRAME_CURVE for i in range(FRAMES)]


def step_dt(seconds, steps, step):
    return seconds * (((step + 1) / steps) ** FRAME_CURVE - (step / steps) ** FRAME_CURVE)


def smooth_reach(halves):
    """取景只放大不縮小，而且平順，播放時整團才不會抖"""
    halves = np.maximum.accumulate(halves)
    halves = np.maximum(gaussian_filter(halves, 3, mode='nearest'), halves * 0.97) * 1.12
    return [float(min(h, 0.5)) for h in halves]


def save_sheets(prefix, cells, cols=8):
    cells = list(cells)
    cell = len(cells[0][0])
    a = np.zeros((-(-len(cells) // cols) * cell, cols * cell, 3), np.uint8)
    b = np.zeros_like(a)
    q = lambda f: (f * 255 + 0.5).astype(np.uint8)
    for i, (right, top, left, front, alpha, fire) in enumerate(cells):
        # 看不見的地方填同一個灰，檔案才小；留一圈，縮小取樣時邊緣才不會變色
        seen = gaussian_filter((np.maximum(alpha, fire) > 0.004).astype(np.float32), 3) > 0.01
        # 光的亮度 64 階就夠
        right, top, left, front = (np.where(seen, np.round(f * 63) / 63, 0.5) for f in (right, top, left, front))
        r, c = i // cols * cell, i % cols * cell
        a[r:r + cell, c:c + cell] = np.stack([q(right), q(top), q(alpha)], 2)
        b[r:r + cell, c:c + cell] = np.stack([q(left), q(front), q(fire)], 2)
    Image.fromarray(a).save(f'{prefix}-a.webp', lossless=True, quality=100, method=6)
    Image.fromarray(b).save(f'{prefix}-b.webp', lossless=True, quality=100, method=6)
