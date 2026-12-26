# -*- coding: utf-8 -*-
"""
A6M5 零戰五二型：1944 年海軍。

    npx vite-node test/tools/livery-faces.ts -- a6m5 <faces.json>
    python tools/livery/a6m5.py <faces.json>

    上面暗綠、下面灰綠（引擎罩是黑色的 accent 材質，不在貼圖上）
    日之丸：機身兩側（白邊）、兩翼上下
    兩翼前緣內段的黃色敵我識別帶
    垂尾白色尾號、茶色螺旋槳整流罩
"""
import sys
from paint import Livery, PLAN, SIDE, WHITE

GREEN = (74, 88, 64)
GRAY_GREEN = (166, 164, 140)
YELLOW = (226, 168, 34)
SPINNER = (112, 72, 46)

SPINNER_END = -1.85
# 上下分色在尾錐尖的位置（z, y）
TAIL_TIP = (6.8, 0.045)


def main(faces):
    L = Livery(faces)
    edges = L.wing_edges(['A6M5_Wing'], 0.7, 5.3)
    profile = L.fuselage_profile(['A6M5_Fuselage'])
    L.fill('top', GREEN)
    L.fill('bottom', GRAY_GREEN)
    # 分界在機身半高，過了機身後端直直接到尾錐尖
    split = [(k / 10, sum(profile(k / 10)) / 2) for k in range(-30, 61)] + [TAIL_TIP]
    for v in SIDE:
        L.fill(v, GRAY_GREEN)
        L.above_line(v, split, GREEN)
    # 分片線與每一片的深淺由遊戲畫（a6m5.model.ts 的 skin.seams），不進貼圖

    L.edge_strip(PLAN, edges, 0.7, 2.5, 0.2, YELLOW)
    for v in PLAN:
        L.rect(v, -0.5, -3.0, 0.5, SPINNER_END, SPINNER)
    for v in SIDE:
        L.rect(v, -3.0, -0.5, SPINNER_END, 0.5, SPINNER)
        # 圓心在機身半高：偏高的話上緣畫到機背的彎面上，從上面看會拉長
        L.hinomaru(v, 3.35, 0.05, 0.3, border=0.06)
        L.text(v, 5.75, 0.95, '53-122', 0.26, WHITE)
    zc = sum(edges(3.8)) / 2
    for x in (-3.8, 3.8):
        L.hinomaru('top', x, zc, 0.44)
        L.hinomaru('bottom', x, zc, 0.44)
    L.save()


if __name__ == '__main__':
    main(sys.argv[1])
