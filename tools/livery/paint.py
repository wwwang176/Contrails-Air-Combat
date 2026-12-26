# -*- coding: utf-8 -*-
"""
畫塗裝貼圖的共用工具。

版面來自 `test/tools/livery-faces.ts` 倒出的 JSON（它走遊戲裡算 UV 的同一支
`livery.ts`），這裡只照著換算：

    上下視  (a, b) = (x, z)      左右視  (a, b) = (z, y)

座標一律是機體座標（m）：X 翼展（+X 右翼）、Y 上、Z 機尾（機首在 −Z）。
每個視圖都是「站在那一側看過去」的樣子：上下視機首朝上，下視的右翼在左；
左視機首在左，右視機首在右。所以標誌、文字照圖上的正向畫就是對的。

用法見各機種的腳本（`tools/livery/<id>.py`）。
"""
import json, math, os, random
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont
import export

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# 先畫兩倍大再縮回來，邊緣才有抗鋸齒
SS = 2

ORIGIN = {'top': (512, 512), 'bottom': (1536, 512), 'left': (512, 1280), 'right': (1536, 1280)}
PLAN = ('top', 'bottom')
SIDE = ('left', 'right')
VIEWS = PLAN + SIDE

# 國籍標誌的顏色
US_BLUE = (28, 46, 92)
WHITE = (236, 236, 232)
BLACK = (22, 22, 24)
HINOMARU_RED = (176, 30, 34)
SOVIET_RED = (203, 90, 89)
# 冬季白漆：偏冷的暖白（水性漆乾了是粉白，不是純白）
WINTER_WHITE = (233, 235, 232)


def shade(c, d):
    return tuple(max(0, min(255, v + d)) for v in c)


class Livery:
    def __init__(self, faces_json, suffix=''):
        """`suffix` 加在輸出檔名的副檔名前（冬季版 `_winter`）；空字串 = 預設塗裝的檔名"""
        self.suffix = suffix
        with open(faces_json, encoding='utf-8') as f:
            meta = json.load(f)
        self.id = meta['id']
        self.W, self.H = meta['width'], meta['height']
        self.scale = meta['scale']
        self.planZ = meta['planZ']
        self.sideY = meta['sideY']
        self.faces = meta['faces']
        self.url = meta['url']
        self.im = Image.new('RGB', (self.W * SS, self.H * SS), (128, 128, 128))
        self.d = ImageDraw.Draw(self.im)

    # ── 座標換算 ────────────────────────────────────────────────
    def px(self, view, a, b):
        ox, oy = ORIGIN[view]
        s = self.scale
        if view == 'top':
            u, v = ox + a * s, oy + (b - self.planZ) * s
        elif view == 'bottom':
            u, v = ox - a * s, oy + (b - self.planZ) * s
        elif view == 'left':
            u, v = ox + (a - self.planZ) * s, oy - (b - self.sideY) * s
        else:
            u, v = ox - (a - self.planZ) * s, oy - (b - self.sideY) * s
        return (u * SS, v * SS)

    def m(self, meters):
        """公尺 → 畫布上的 px"""
        return meters * self.scale * SS

    def side_extent(self):
        """側視那一格涵蓋的 z 與 y 範圍（m）。畫大塊多邊形時用它收邊 —— 超出去的
        部分會塗到隔壁那一格，而那一格是另一個視圖"""
        hz = 512 / self.scale
        hy = 256 / self.scale
        return (self.planZ - hz, self.planZ + hz, self.sideY - hy, self.sideY + hy)

    def view_box(self, view):
        ox, oy = ORIGIN[view]
        h = 512 if view in PLAN else 256
        return ((ox - 512) * SS, (oy - h) * SS, (ox + 512) * SS, (oy + h) * SS)

    # ── 基本圖形 ────────────────────────────────────────────────
    def poly(self, view, pts, fill):
        self.d.polygon([self.px(view, a, b) for a, b in pts], fill=fill)

    def rect(self, view, a0, b0, a1, b1, fill):
        self.poly(view, [(a0, b0), (a1, b0), (a1, b1), (a0, b1)], fill)

    def rect_on(self, view, nodes, a0, b0, a1, b1, fill):
        """只塗在 `nodes`（節點名開頭）那幾件的矩形。同一個視圖裡疊在一起的零件共用同一塊
        像素，只照矩形塗的話，範圍裡別的零件（例如發動機艙旁的機翼）也一起被塗到"""
        layer = Image.new('L', self.im.size, 0)
        ImageDraw.Draw(layer).polygon(
            [self.px(view, a, b) for a, b in [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]], fill=255)
        own = self.mask(view, nodes).resize(self.im.size, Image.NEAREST)
        self.im.paste(fill, (0, 0) + self.im.size, ImageChops.multiply(layer, own))

    def line(self, view, a0, b0, a1, b1, fill, width_m=0.018):
        self.d.line([self.px(view, a0, b0), self.px(view, a1, b1)], fill=fill,
                    width=max(1, round(self.m(width_m))))

    def fill(self, view, color):
        self.d.rectangle(self.view_box(view), fill=color)

    # ── 量測：覆蓋範圍、翼前後緣、機身輪廓 ────────────────────────
    def mask(self, view, nodes=None):
        """某視圖的覆蓋範圍（1× 解析度）。`nodes` 是節點名開頭的清單，None = 全部"""
        mk = Image.new('L', (self.W, self.H), 0)
        md = ImageDraw.Draw(mk)
        for f in self.faces:
            if f['view'] != view:
                continue
            if nodes is not None and not any(f['node'].startswith(n) for n in nodes):
                continue
            md.polygon([tuple(p) for p in f['pts']], fill=255)
        return mk

    def wing_edges(self, nodes, x0, x1, step=0.05):
        """上視裡主翼的前後緣：回傳 |x| → (z 前緣, z 後緣) 的函式"""
        mk = self.mask('top', nodes).load()
        table = {}
        k = 0
        while x0 + k * step <= x1:
            x = x0 + k * step
            u, _ = self.px('top', x, 0)
            u = int(u / SS)
            rows = [v for v in range(0, 1024) if mk[u, v]]
            if rows:
                z_le = (min(rows) - ORIGIN['top'][1]) / self.scale + self.planZ
                z_te = (max(rows) - ORIGIN['top'][1]) / self.scale + self.planZ
                table[round(x, 3)] = (z_le, z_te)
            k += 1
        ks = sorted(table)

        def at(x):
            x = min(max(abs(x), ks[0]), ks[-1])
            for a, b in zip(ks, ks[1:]):
                if a <= x <= b:
                    t = (x - a) / (b - a)
                    return tuple(table[a][i] + (table[b][i] - table[a][i]) * t for i in (0, 1))
            return table[ks[-1]]
        return at

    def fuselage_profile(self, nodes, smooth=0.6):
        """左視裡機身的上下緣：回傳 z → (y 下緣, y 上緣) 的函式，沿 z 平滑過"""
        mk = self.mask('left', nodes).load()
        raw = {}
        for u in range(0, 1024):
            rows = [v for v in range(1024, 1536) if mk[u, v]]
            if rows:
                z = (u - ORIGIN['left'][0]) / self.scale + self.planZ
                y_top = -(min(rows) - ORIGIN['left'][1]) / self.scale + self.sideY
                y_bot = -(max(rows) - ORIGIN['left'][1]) / self.scale + self.sideY
                raw[z] = (y_bot, y_top)
        zs = sorted(raw)
        out = {}
        for z in zs:
            near = [raw[w] for w in zs if abs(w - z) <= smooth]
            out[z] = (sum(n[0] for n in near) / len(near), sum(n[1] for n in near) / len(near))

        def at(z):
            z = min(max(z, zs[0]), zs[-1])
            best = min(zs, key=lambda w: abs(w - z))
            return out[best]
        at.z0, at.z1 = zs[0], zs[-1]
        return at

    def edge_strip(self, views, edges, x0, x1, depth, color, sides=(-1, 1), trailing=False):
        """沿翼前緣（或後緣）畫一條帶子：|x| 從 x0 到 x1、往弦內 depth 公尺"""
        for view in views:
            for side in sides:
                xs = [x0 + (x1 - x0) * k / 20 for k in range(21)]
                if trailing:
                    outer = [(side * x, edges(x)[1]) for x in xs]
                    inner = [(side * x, edges(x)[1] - depth) for x in reversed(xs)]
                else:
                    outer = [(side * x, edges(x)[0]) for x in xs]
                    inner = [(side * x, edges(x)[0] + depth) for x in reversed(xs)]
                self.poly(view, outer + inner, color)

    def straight_strip(self, views, le, x0, x1, depth, color):
        """沿直的翼前緣畫一條帶子。`le` 是前緣線上的兩點 ((x, z), (x, z))，|x| 從 x0 到 x1、往弦內
        depth 公尺；往翼緣外多塗 0.15 m，翼緣才不會漏出底色。

        邊緣照離直線多遠算深淺：斜度小的長邊用多邊形畫，會變成一階一階的鋸齒"""
        (xa, za), (xb, zb) = le
        slope = (zb - za) / (xb - xa)
        for view in views:
            box = self.view_box(view)
            sign = 1 if view == 'top' else -1
            u = (np.arange(box[2] - box[0]) + 0.5 - 512 * SS) / (self.scale * SS) * sign
            v = (np.arange(box[3] - box[1]) + 0.5 - 512 * SS) / (self.scale * SS) + self.planZ
            x = np.abs(u)[None, :]
            back = v[:, None] - (za + (x - xa) * slope)
            soft = self.scale / 1.5
            cover = np.clip((depth - back) * soft + 0.5, 0, 1) * (back > -0.15) \
                * np.clip((x - x0) * soft + 0.5, 0, 1) * np.clip((x1 - x) * soft + 0.5, 0, 1)
            self.im.paste(color, (box[0], box[1]), Image.fromarray((cover * 255).astype(np.uint8)))

    def above_line(self, view, line, color):
        """側視裡塗滿一條線以上的部分。`line` 是由前到後的 (z, y)，前後端就是線的兩端。
        邊緣照離線多遠算深淺，斜度小的線才不會一階一階"""
        box = self.view_box(view)
        ox, oy = ORIGIN[view]
        sign = 1 if view == 'left' else -1
        u = (np.arange(box[0], box[2]) + 0.5) / SS
        v = (np.arange(box[1], box[3]) + 0.5) / SS
        z = (u - ox) / self.scale * sign + self.planZ
        y = -(v - oy) / self.scale + self.sideY
        edge = np.interp(z, [p[0] for p in line], [p[1] for p in line])
        inside = (z >= line[0][0]) & (z <= line[-1][0])
        cover = np.clip((y[:, None] - edge[None, :]) * self.scale / 1.5 + 0.5, 0, 1) * inside[None, :]
        self.im.paste(color, (box[0], box[1]), Image.fromarray((cover * 255).astype(np.uint8)))

    def wrap_top(self, nodes, profile, lo, hi, z0, z1):
        """側視上緣接著上視的圖案：機身輪廓 `lo` 高度以上漸漸換成、`hi` 以上完全是上視在機身邊緣的
        顏色，z 從 z0 到 z1。

        機背與側面各畫各的圖案時，兩個視圖交界的地方顏色對不上；肩部是圓的機身，交界沿著三角形
        的邊走，看起來是鋸齒。要在上視全部畫完之後呼叫"""
        im = np.asarray(self.im).copy()
        own = np.asarray(self.mask('top', nodes)) > 0
        for view in SIDE:
            out = -1 if view == 'left' else 1
            u0, u1 = sorted(int(self.px(view, z, 0)[0]) for z in (z0, z1))
            # 機身邊緣的三角形前後交錯，取的位置要沿 z 平滑，否則顏色一條一條跳
            rows = np.arange(int(self.px('top', 0, z0)[1]) // SS, int(self.px('top', 0, z1)[1]) // SS + 1)
            found = [np.nonzero(own[r, :1024])[0] for r in rows]
            ok = [i for i, c in enumerate(found) if len(c)]
            # 往內縮 2 px，才不會取到機身外面
            raw = np.interp(range(len(rows)), ok, [found[i][0] + 2 if out < 0 else found[i][-1] - 2 for i in ok])
            half = round(0.2 * self.scale)
            pad = np.pad(raw, half, mode='edge')
            smooth = np.convolve(pad, np.ones(2 * half + 1) / (2 * half + 1), mode='valid')
            for u in range(u0, u1):
                z = ((u + 0.5) / SS - ORIGIN[view][0]) / self.scale * -out + self.planZ
                row = int(self.px('top', 0, z)[1])
                edge = np.interp(row / SS, rows, smooth)
                yb, yt = profile(z)
                a = int(self.px(view, z, yb + hi * (yt - yb))[1])
                b = int(self.px(view, z, yb + lo * (yt - yb))[1])
                top = self.view_box(view)[1]
                k = np.clip((b - np.arange(top, b)) / max(1, b - a), 0, 1)[:, None]
                im[top:b, u] = im[top:b, u] * (1 - k) + im[row, int(edge * SS)] * k
        self.im = Image.fromarray(im)
        self.d = ImageDraw.Draw(self.im)

    # ── 漆面 ────────────────────────────────────────────────────
    def countershade(self, top, bottom, profile, frac, wave=0.0, seed=1):
        """上下分色：上視全上色、下視全下色，側視照機身輪廓的 frac 高度分界。
        `wave` 是分界線的起伏振幅（m），給手噴的軟邊用"""
        self.fill('top', top)
        self.fill('bottom', bottom)
        rnd = random.Random(seed)
        phase = rnd.random() * 10
        z0, z1, _, y1 = self.side_extent()
        for view in SIDE:
            self.fill(view, bottom)
            pts = []
            z = z0
            while z <= z1:
                yb, yt = profile(z)
                y = yb + frac * (yt - yb) + wave * math.sin(z * 2.3 + phase)
                pts.append((z, min(y, y1)))
                z += 0.05
            pts += [(z1, y1), (z0, y1)]
            self.poly(view, pts, top)

    def panels(self, views, dz, dy, amount, seed=51):
        """蒙皮分片：每片深淺差一點。會蓋掉底色的明暗，所以畫在底色之後、塗裝之前"""
        rnd = random.Random(seed)
        overlay = Image.new('L', self.im.size, 128)
        od = ImageDraw.Draw(overlay)
        for view in views:
            x0, y0, x1, y1 = self.view_box(view)
            sx, sy = self.m(dz), self.m(dy)
            j = 0
            while y0 + j * sy < y1:
                i = 0
                while x0 + i * sx < x1:
                    od.rectangle([x0 + i * sx, y0 + j * sy, x0 + (i + 1) * sx, y0 + (j + 1) * sy],
                                 fill=128 + rnd.randint(-amount, amount))
                    i += 1
                j += 1
        up = overlay.point(lambda v: max(0, v - 128))
        down = overlay.point(lambda v: max(0, 128 - v))
        self.im = ImageChops.subtract(ImageChops.add(self.im, Image.merge('RGB', (up,) * 3)),
                                      Image.merge('RGB', (down,) * 3))
        self.d = ImageDraw.Draw(self.im)

    def _splinter_lines(self, view, n_lines, seed, keep=None):
        """隨機直線（畫布座標的點與方向）。`keep` 是畫布上的框（x0, y0, x1, y1），線不穿過它"""
        rnd = random.Random(seed)
        x0, y0, x1, y1 = self.view_box(view)
        lines = []
        while len(lines) < n_lines:
            t = rnd.uniform(0, math.pi)
            c, s = math.cos(t), math.sin(t)
            px, py = x0 + rnd.uniform(0, int(x1 - x0)), y0 + rnd.uniform(0, int(y1 - y0))
            if keep is not None:
                d = [(a - px) * s - (b - py) * c for a in keep[::2] for b in keep[1::2]]
                if min(d) < 0 < max(d):
                    continue
            lines.append((px, py, c, s))
        return lines

    def _splinter_color(self, lines, colors, x, y):
        """越過幾條線的奇偶上兩色；離線一個貼圖像素以內是兩色的混合，邊緣才不會一格一格"""
        k = np.ones(np.broadcast(x, y).shape)
        for px, py, c, s in lines:
            k = k * np.clip(((x - px) * s - (y - py) * c) / SS, -1, 1)
        k = ((k + 1) / 2)[..., None]
        return (np.array(colors[0]) * k + np.array(colors[1]) * (1 - k)).round().astype(np.uint8)

    def splinter(self, view, colors, n_lines, seed, clip=None):
        """碎片迷彩：畫幾條隨機直線，用「越過幾條線」的奇偶上兩色 —— 直線切出來的
        區塊一定能這樣兩色塗開，塊與塊的邊都是直的。`clip` 是只蓋這一塊的遮罩"""
        x0, y0, x1, y1 = (int(v) for v in self.view_box(view))
        x = np.arange(x0, x1) + 0.5
        y = np.arange(y0, y1) + 0.5
        layer = Image.fromarray(self._splinter_color(self._splinter_lines(view, n_lines, seed), colors, x[None, :], y[:, None]))
        self.im.paste(layer, (x0, y0), None if clip is None else clip.crop((x0, y0, x1, y1)))

    def splinter_around(self, colors, n_lines, seed, nodes, profile, keep=None):
        """碎片迷彩，一份圖案從機背包到兩側：上視同 `splinter`，側視從機身改用側視的那條邊接下去。
        機背與側面各畫各的話，機身在兩個視圖的交界處顏色對不上。

        `keep`（離中線多遠以內、z 從哪到哪）裡面沒有顏色交界：引擎艙側面與機首側面在貼圖上共用
        同一塊像素，這一段只能是同一色"""
        box = None if keep is None else (*self.px('top', -keep[0], keep[1]), *self.px('top', keep[0], keep[2]))
        lines = self._splinter_lines('top', n_lines, seed, box)
        im = np.asarray(self.im).copy()
        x0, y0, x1, y1 = (int(v) for v in self.view_box('top'))
        im[y0:y1, x0:x1] = self._splinter_color(lines, colors, np.arange(x0, x1)[None, :] + 0.5, np.arange(y0, y1)[:, None] + 0.5)

        for (x0, y0, x1, y1), tx, ty in self._around(nodes, profile):
            im[y0:y1, x0:x1] = self._splinter_color(lines, colors, tx, ty)
        self.im = Image.fromarray(im)
        self.d = ImageDraw.Draw(self.im)

    def _around(self, nodes, profile):
        """側視的每個像素順著機身包上去，對到上視的哪裡（畫布座標）。逐個側視給出（框, x, y）"""
        # 機身在上視裡有多寬：三角形的邊前後交錯，沿 z 平滑
        own = np.asarray(self.mask('top', nodes)) > 0
        rows = [r for r in range(own.shape[0]) if own[r, :1024].any()]
        wide = [np.ptp(np.nonzero(own[r, :1024])[0]) / 2 / self.scale for r in rows]
        half = max(1, round(0.4 * self.scale))
        wide = np.convolve(np.pad(wide, half, mode='edge'), np.ones(2 * half + 1) / (2 * half + 1), mode='valid')
        at = [(r + 0.5 - ORIGIN['top'][1]) / self.scale + self.planZ for r in rows]
        for view in SIDE:
            out = -1 if view == 'left' else 1
            x0, y0, x1, y1 = (int(v) for v in self.view_box(view))
            z = ((np.arange(x0, x1) + 0.5) / SS - ORIGIN[view][0]) / self.scale * -out + self.planZ
            y = -((np.arange(y0, y1) + 0.5) / SS - ORIGIN[view][1]) / self.scale + self.sideY
            top = np.array([profile(a)[1] for a in z])
            # 交界處的面斜度是 1.4（`livery.ts` 分視圖的門檻）：側視往下 1 m，等於上視往外 1.4 m
            tx, ty = self.px('top', out * (np.interp(z, at, wide)[None, :] + 1.4 * (top[None, :] - y[:, None])), z[None, :])
            yield (x0, y0, x1, y1), tx, np.broadcast_to(ty, tx.shape)

    def wrap_sides(self, nodes, profile):
        """側視整面換成從上視包下來的圖案。上視先畫好，標誌與代號之後再畫"""
        im = np.asarray(self.im).copy()
        x0, y0, x1, y1 = (int(v) for v in self.view_box('top'))
        top = im[y0:y1, x0:x1].copy()
        for (a, b, c, d), tx, ty in self._around(nodes, profile):
            im[b:d, a:c] = top[np.clip(ty - y0, 0, y1 - y0 - 1).astype(int), np.clip(tx - x0, 0, x1 - x0 - 1).astype(int)]
        self.im = Image.fromarray(im)
        self.d = ImageDraw.Draw(self.im)

    def below_line(self, view, line, color):
        """側視裡塗滿一條線以下的部分，`line` 同 `above_line`"""
        x0, y0, x1, y1 = (int(v) for v in self.view_box(view))
        sign = 1 if view == 'left' else -1
        z = ((np.arange(x0, x1) + 0.5) / SS - ORIGIN[view][0]) / self.scale * sign + self.planZ
        y = -((np.arange(y0, y1) + 0.5) / SS - ORIGIN[view][1]) / self.scale + self.sideY
        edge = np.interp(z, [p[0] for p in line], [p[1] for p in line])
        cover = np.clip((edge[None, :] - y[:, None]) * self.scale / 1.5 + 0.5, 0, 1)
        self.im.paste(color, (x0, y0), Image.fromarray((cover * 255).astype(np.uint8)))

    def height_line(self, profile, frac):
        """機身輪廓 `frac` 高度的線，給 `above_line`、`below_line` 用"""
        z0, z1, _, _ = self.side_extent()
        line = []
        for z in np.arange(z0, z1 + 0.05, 0.05):
            yb, yt = profile(z)
            line.append((z, yb + frac * (yt - yb)))
        return line

    def side_above(self, profile, frac):
        """側視裡分界線以上的遮罩（畫布解析度），給碎片迷彩、斑點裁切用"""
        mk = Image.new('L', self.im.size, 0)
        md = ImageDraw.Draw(mk)
        z0, z1, _, y1 = self.side_extent()
        for view in SIDE:
            pts = []
            z = z0
            while z <= z1:
                yb, yt = profile(z)
                pts.append(self.px(view, z, min(y1, yb + frac * (yt - yb))))
                z += 0.05
            pts += [self.px(view, z1, y1), self.px(view, z0, y1)]
            md.polygon(pts, fill=255)
        return mk

    def mottle(self, views, colors, count, radius_m, seed, clip=None, blur_m=0.03):
        """斑點：一堆軟邊的小圓，給德國機的機身側面"""
        rnd = random.Random(seed)
        layer = Image.new('RGBA', self.im.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)
        for view in views:
            x0, y0, x1, y1 = self.view_box(view)
            for _ in range(count):
                cx, cy = rnd.uniform(x0, x1), rnd.uniform(y0, y1)
                r = self.m(radius_m) * rnd.uniform(0.5, 1.3)
                c = rnd.choice(colors)
                ld.ellipse([cx - r, cy - r * rnd.uniform(0.6, 1.0), cx + r, cy + r], fill=c + (255,))
        layer = layer.filter(ImageFilter.GaussianBlur(self.m(blur_m)))
        if clip is not None:
            a = layer.getchannel('A')
            a = Image.composite(a, Image.new('L', a.size, 0), clip)
            layer.putalpha(a)
        self.im.paste(layer, (0, 0), layer)

    def waves(self, views, color, seed, cell_m=1.0, stretch=2.5, coverage=0.45, clip=None, blur_m=0.02):
        """大面積的波浪斑塊：低頻亂數場取門檻，邊緣是平滑的曲線。蘇軍戰鬥機上表面的暗色塊。
        `cell_m` 是亂數場一格的寬（m），`stretch` 是沿 z（前後）拉長的倍數，`coverage` 是上色的面積比例；
        `clip` 是只蓋這一塊的遮罩（畫布解析度）。只塗在 `views` 各自那一格裡"""
        rnd = random.Random(seed)
        for view in views:
            x0, y0, x1, y1 = self.view_box(view)
            w, h = int(x1 - x0), int(y1 - y0)
            cw = self.m(cell_m)
            cell_w, cell_h = (cw * stretch, cw) if view in SIDE else (cw, cw * stretch)
            sw, sh = max(3, round(w / cell_w)), max(3, round(h / cell_h))
            lattice = Image.new('L', (sw, sh))
            lattice.putdata([rnd.randint(0, 255) for _ in range(sw * sh)])
            field = lattice.resize((w, h), Image.BICUBIC)
            levels = sorted(field.resize((256, 256), Image.BILINEAR).getdata())
            thr = levels[int((1 - coverage) * len(levels))]
            mask = field.point(lambda v: 255 if v >= thr else 0)
            mask = mask.filter(ImageFilter.GaussianBlur(self.m(blur_m)))
            if clip is not None:
                mask = ImageChops.multiply(mask, clip.crop((int(x0), int(y0), int(x0) + w, int(y0) + h)))
            self.im.paste(Image.new('RGB', (w, h), color), (int(x0), int(y0)), mask)

    def _noise(self, w, h, cell_w, cell_h, rnd):
        """低頻亂數場，0…1，w×h：隨機格點雙三次放大。格寬、格高（px）決定斑塊的大小與方向"""
        sw, sh = max(3, round(w / cell_w)), max(3, round(h / cell_h))
        lat = np.frombuffer(bytes(rnd.randrange(256) for _ in range(sw * sh)), dtype=np.uint8).reshape(sh, sw)
        field = Image.fromarray(lat, 'L').resize((w, h), Image.BICUBIC)
        return np.asarray(field, dtype=np.float32) / 255.0

    def whitewash(self, views, seed, color=WINTER_WHITE, flake=0.05, dirt=0.3, dirt_alpha=0.7,
                  cell_m=1.0, stretch=2.5, streak_m=0.14, streak_stretch=7.0, chip_m=0.22,
                  edges=None, edge_x=(0.0, 1.0), wear_m=0.2, clip=None, blur_m=0.01):
        """冬季白漆：整架噴在原本的塗裝上，整體是白的。蓋在上面與側面，下面不動。

        三層：
        1. **整體白**：不透明度約 0.97，沿前後方向拉長的刷痕讓它有一點濃淡。
        2. **髒污**（`dirt` 是佔多大比例、`dirt_alpha` 是那裡的不透明度）：低頻亂數場取門檻成大塊，漆薄、
           沾了煙灰油污，底下的迷彩透出來是灰灰的，**不是**露出綠色。
        3. **磨掉的碎片**（`flake` 是佔多大比例、`chip_m` 是碎片大小）：高頻亂數場取門檻成小碎片，磨穿到
           底漆，露出原本的迷彩色；翼前緣磨得最快（`edges` 是 `wing_edges` 回傳的函式、`edge_x` 是 |x| 的
           範圍、`wear_m` 是磨損帶的寬），那條帶裡約三成會磨穿。

        `clip` 是只蓋這一塊的遮罩（畫布解析度）。**畫在迷彩與蒙皮分片之後、國籍標誌與代號之前**：標誌不會被
        白漆蓋掉，也不必在圖上認標誌的位置。
        """
        rnd = random.Random(seed)
        for view in views:
            x0, y0, x1, y1 = self.view_box(view)
            w, h = int(x1 - x0), int(y1 - y0)

            def field(cell_m_, stretch_):
                cw = self.m(cell_m_)
                size = (cw * stretch_, cw) if view in SIDE else (cw, cw * stretch_)
                return self._noise(w, h, size[0], size[1], rnd)

            streak = field(streak_m, streak_stretch)
            smear = field(cell_m, stretch)
            grime = field(0.3, 5.0)
            chips = field(chip_m, 1.6)
            zone = field(cell_m * 1.5, stretch)
            tone = field(0.9, 2.5)
            alpha = 0.97 - 0.08 * streak
            # 髒污：漆薄的大塊（邊緣很軟），底下的迷彩透出來；再疊一層沿氣流方向的細髒污
            thr = np.quantile(smear, 1.0 - dirt)
            soiled = np.clip((smear - thr) / 0.2 + 0.5, 0.0, 1.0)
            alpha *= 1.0 - (1.0 - dirt_alpha) * soiled
            thr = np.quantile(grime, 0.75)
            alpha *= 1.0 - 0.12 * np.clip((grime - thr) / 0.1 + 0.5, 0.0, 1.0)
            # 磨穿：小碎片露出底漆。碎片只出現在磨損帶（約四成的面積）裡，成群而不是均勻撒滿
            in_zone = np.clip((zone - np.quantile(zone, 0.6)) / 0.1 + 0.5, 0.0, 1.0)
            thr = np.quantile(chips, 1.0 - min(0.6, flake / 0.4))
            worn = np.clip((chips - thr) / 0.03 + 0.5, 0.0, 1.0) * in_zone
            if edges is not None and view in PLAN:
                strip = Image.new('L', (w, h), 0)
                sd = ImageDraw.Draw(strip)
                for side in (-1, 1):
                    xs = [edge_x[0] + (edge_x[1] - edge_x[0]) * k / 20 for k in range(21)]
                    outer = [(side * x, edges(x)[0]) for x in xs]
                    inner = [(side * x, edges(x)[0] + wear_m) for x in reversed(xs)]
                    sd.polygon([(u - x0, v - y0) for u, v in (self.px(view, a, b) for a, b in outer + inner)],
                               fill=255)
                strip = strip.filter(ImageFilter.GaussianBlur(self.m(wear_m) * 0.4))
                edge_w = np.asarray(strip, dtype=np.float32) / 255.0
                chipped = np.clip((chips - 0.62) / 0.05 + 0.5, 0.0, 1.0)
                worn = np.maximum(worn, edge_w * chipped)
            alpha *= 1.0 - worn
            mask = Image.fromarray((np.clip(alpha, 0.0, 1.0) * 255).astype(np.uint8), 'L')
            mask = mask.filter(ImageFilter.GaussianBlur(self.m(blur_m)))
            if clip is not None:
                mask = ImageChops.multiply(mask, clip.crop((int(x0), int(y0), int(x0) + w, int(y0) + h)))
            m = np.asarray(mask, dtype=np.float32)[..., None] / 255.0
            white = np.clip(np.array(color, dtype=np.float32) + (tone[..., None] - 0.5) * 8.0, 0, 255)
            region = np.asarray(self.im.crop((int(x0), int(y0), int(x0) + w, int(y0) + h)), dtype=np.float32)
            out = region * (1.0 - m) + white * m
            self.im.paste(Image.fromarray(out.clip(0, 255).astype(np.uint8)), (int(x0), int(y0)))

    # ── 標誌與文字：cx, cy 是機體座標，在 view 裡居中 ───────────────
    def us_star(self, view, a, b, r_m, bars=True):
        """美軍國籍標誌。bars=False 是 1942 年那種只有圓裡一顆星"""
        cx, cy = self.px(view, a, b)
        r = self.m(r_m)
        d = self.d
        o = r / 8
        if bars:
            d.ellipse([cx - r - o, cy - r - o, cx + r + o, cy + r + o], fill=US_BLUE)
            d.rectangle([cx - 2 * r - o, cy - r / 4 - o, cx + 2 * r + o, cy + r / 4 + o], fill=US_BLUE)
            d.rectangle([cx - 2 * r, cy - r / 4, cx + 2 * r, cy + r / 4], fill=WHITE)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=US_BLUE)
        pts = []
        for k in range(10):
            rr = r if k % 2 == 0 else r * 0.382
            t = -math.pi / 2 + k * math.pi / 5
            pts.append((cx + rr * math.cos(t), cy + rr * math.sin(t)))
        d.polygon(pts, fill=WHITE)

    def balkenkreuz(self, view, a, b, size_m, style='full'):
        """德軍十字。size 是整個十字的寬。
        style：'full' 黑十字白邊；'outline' 只有白邊（後期機背的簡化樣式）

        【臂端不封白】白邊只沿著四支臂的兩側、在中間轉角處連成 L 形；臂端是開口的，黑臂與
        兩側白邊齊平到頭"""
        cx, cy = self.px(view, a, b)
        s = self.m(size_m) / 2
        arm = s / 4          # 黑十字臂的半寬
        edge = s / 8         # 白邊寬
        d = self.d

        def cross(half_len, half_w, color):
            d.rectangle([cx - half_len, cy - half_w, cx + half_len, cy + half_w], fill=color)
            d.rectangle([cx - half_w, cy - half_len, cx + half_w, cy + half_len], fill=color)

        if style == 'full':
            cross(s, arm + edge, WHITE)
            cross(s, arm, BLACK)
        else:
            # 白色外框，裡面留底色：四個 L 形，各自一條粗線，臂端不連
            w = max(2, edge * 0.8)
            e = arm + edge
            for sx, sy in ((1, 1), (1, -1), (-1, -1), (-1, 1)):
                corner = [(sx * e, sy * s), (sx * e, sy * e), (sx * s, sy * e)]
                d.line([(cx + p[0], cy + p[1]) for p in corner], fill=WHITE, width=int(w), joint='curve')

    def hinomaru(self, view, a, b, r_m, border=0.0):
        """日之丸。border 是白邊寬（m），0 = 沒有白邊"""
        cx, cy = self.px(view, a, b)
        r = self.m(r_m)
        if border > 0:
            o = self.m(border)
            self.d.ellipse([cx - r - o, cy - r - o, cx + r + o, cy + r + o], fill=WHITE)
        self.d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=HINOMARU_RED)

    def red_star(self, view, a, b, r_m, border=0.0, outer=0.0):
        """蘇軍紅星。r_m 是尖端到中心的距離；border 是白邊寬（m），0 = 沒有白邊；
        outer 是白邊外面再一圈細紅邊的寬（m），0 = 沒有（冬季白漆上的星星用它襯出來）"""
        cx, cy = self.px(view, a, b)

        def star(r, color):
            pts = []
            for k in range(10):
                rr = r if k % 2 == 0 else r * 0.382
                t = -math.pi / 2 + k * math.pi / 5
                pts.append((cx + rr * math.cos(t), cy + rr * math.sin(t)))
            self.d.polygon(pts, fill=color)

        r = self.m(r_m)
        if border > 0 and outer > 0:
            star(r + self.m(border + outer), SOVIET_RED)
        if border > 0:
            star(r + self.m(border), WHITE)
        star(r, SOVIET_RED)

    def text(self, view, a, b, s, height_m, color, outline=None, outline_m=0.02):
        cx, cy = self.px(view, a, b)
        h = self.m(height_m)
        font = ImageFont.truetype('arialbd.ttf', int(h * 1.36))
        box = self.d.textbbox((0, 0), s, font=font)
        w, hh = box[2] - box[0], box[3] - box[1]
        pos = (cx - w / 2 - box[0], cy - hh / 2 - box[1])
        if outline is not None:
            self.d.text(pos, s, font=font, fill=color, stroke_width=max(1, int(self.m(outline_m))),
                        stroke_fill=outline)
        else:
            self.d.text(pos, s, font=font, fill=color)

    # ── 輸出 ────────────────────────────────────────────────────
    def save(self):
        """原圖寫進 textures-src/，再照 export.py 的尺寸表產生遊戲用圖"""
        name = os.path.basename(self.url)
        if self.suffix:
            stem, ext = os.path.splitext(name)
            name = stem + self.suffix + ext
        src = os.path.join(export.SRC, name)
        os.makedirs(export.SRC, exist_ok=True)
        self.im.resize((self.W, self.H), Image.LANCZOS).save(src, optimize=True)
        print(src, os.path.getsize(src) // 1024, 'KB')
        export.export(os.path.splitext(name)[0])
