# -*- coding: utf-8 -*-
"""
P-51D：1944 年下半的第八航空軍，金屬原色。

    npx vite-node test/tools/livery-faces.ts -- p51d <faces.json>
    python tools/livery/p51d.py <faces.json>

    銀色原色，蒙皮分片深淺略有不同、分片線與操縱面框線
    機鼻上方與兩側上半的橄欖綠防眩漆，機鼻前緣一圈紅帶
    國籍標誌：機身兩側、左翼上面、右翼下面
    機身代號：前面兩字、標誌後面一字
    機腹與兩翼下面的黑白辨識帶（平尾在貼圖上搬開了，不會跟著上）
"""
import sys
from paint import Livery, PLAN, SIDE, WHITE, BLACK

METAL = (176, 181, 186)
OLIVE = (82, 80, 58)
RED = (170, 32, 30)
CODE = (28, 28, 30)

NOSE_Z = -2.70
NOSE_BAND = -2.25
# 接到風擋底
ANTIGLARE_END = 0.12
ANTIGLARE_SIDE_Y = 0.30
ANTIGLARE_HALF_X = 0.30

FUSELAGE_STAR = (3.15, 0.05, 0.30)   # z, y, 圓半徑
WING_STAR_X = 4.00
WING_STAR_R = 0.34

# 辨識帶：五條，白黑白黑白。翼下的外緣要在翼下標誌的內側
STRIPE_W = 0.30
WING_STRIPES_X0 = 1.60
# 五條的後緣在平尾前緣（z 4.39）前面 0.46 m
FUSELAGE_STRIPES_Z0 = 2.43
# 收在標誌兩側白槓的下緣以下
FUSELAGE_STRIPES_TOP_Y = -0.07
FUSELAGE_STRIPES_HALF_X = 0.44
# 上下視裡主翼那一塊的後界（z）。主翼後緣最後到 2.06，平尾搬過來後從 2.56 開始
WING_REGION_END_Z = 2.3


def main(faces):
    L = Livery(faces)
    edges = L.wing_edges(['Mesh_23'], 1.6, 5.6)

    for v in PLAN + SIDE:
        L.fill(v, METAL)
    # 分片線與每一片的深淺由遊戲畫（p51d.model.ts 的 skin.seams），不進貼圖

    # ── 辨識帶（只在下半部） ─────────────────────────────────────
    for k in range(5):
        c = WHITE if k % 2 == 0 else BLACK
        x0 = WING_STRIPES_X0 + k * STRIPE_W
        for side in (-1, 1):
            L.rect('bottom', side * x0, -2.0, side * (x0 + STRIPE_W), WING_REGION_END_Z, c)
        z0 = FUSELAGE_STRIPES_Z0 + k * STRIPE_W
        L.rect('bottom', -FUSELAGE_STRIPES_HALF_X, z0, FUSELAGE_STRIPES_HALF_X, z0 + STRIPE_W, c)
        for v in SIDE:
            L.rect(v, z0, -2.0, z0 + STRIPE_W, FUSELAGE_STRIPES_TOP_Y, c)

    # ── 防眩漆與機鼻紅帶 ───────────────────────────────────────
    w = ANTIGLARE_HALF_X
    L.poly('top', [(-w, NOSE_Z), (w, NOSE_Z), (w, ANTIGLARE_END), (-w, ANTIGLARE_END)], OLIVE)
    for v in SIDE:
        L.poly(v, [(NOSE_Z, 1.2), (ANTIGLARE_END, 1.2), (ANTIGLARE_END, 0.55),
                   (ANTIGLARE_END - 0.35, ANTIGLARE_SIDE_Y), (NOSE_Z, ANTIGLARE_SIDE_Y)], OLIVE)
    for v in PLAN:
        L.rect(v, -0.8, NOSE_Z - 0.2, 0.8, NOSE_BAND, RED)
    for v in SIDE:
        L.rect(v, NOSE_Z - 0.2, -1.5, NOSE_BAND, 1.5, RED)

    # ── 國籍標誌與代號 ─────────────────────────────────────────
    z, y, r = FUSELAGE_STAR
    for v in SIDE:
        L.us_star(v, z, y, r)
        L.text(v, 2.05, 0.12, 'E9', 0.42, CODE)
        L.text(v, 4.25, 0.12, 'K', 0.42, CODE)
    zc = sum(edges(WING_STAR_X)) / 2
    L.us_star('top', -WING_STAR_X, zc, WING_STAR_R)
    L.us_star('bottom', WING_STAR_X, zc, WING_STAR_R)
    L.save()


if __name__ == '__main__':
    main(sys.argv[1])
