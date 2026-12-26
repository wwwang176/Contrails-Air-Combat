# -*- coding: utf-8 -*-
"""
G4M 一式陸攻：1944 年海軍。

    npx vite-node test/tools/livery-faces.ts -- g4m <faces.json>
    python tools/livery/g4m.py <faces.json>

    上面暗綠、下面灰，機身與發動機艙側面約半高分界
    日之丸：機身兩側（白邊）、兩翼上下
    兩翼前緣發動機艙外側的黃色敵我識別帶
    垂尾白色尾號、茶色螺旋槳整流罩
"""
import sys
from paint import Livery, PLAN, SIDE, WHITE

GREEN = (75, 90, 68)
GRAY = (160, 160, 146)
YELLOW = (226, 168, 34)
SPINNER = (112, 72, 46)

# 機身與引擎艙側面的上下分色（z, y）
SPLIT = [(-6.2, -0.22), (-3.8, -0.2), (0.0, -0.1), (4.0, -0.05), (8.0, 0.04), (13.2, 0.2)]
# 主翼直的那一段前緣（離中線, z）
WING_LE = ((4.0, -0.797), (10.0, 0.08))
# 槳帽在貼圖上的位置（z）：`g4m.model.ts` 的 `moves` 搬過
SPINNERS = (-8.5, -7.1)


def main(faces):
    L = Livery(faces)
    edges = L.wing_edges(['G4M_Wing'], 1.2, 12.2)
    L.fill('top', GREEN)
    L.fill('bottom', GRAY)
    for v in SIDE:
        L.fill(v, GREEN)
        L.below_line(v, SPLIT, GRAY)
    # 分片線與每一片的深淺由遊戲畫（g4m.model.ts 的 skin.seams），不進貼圖

    L.straight_strip(PLAN, WING_LE, 3.9, 6.8, 0.35, YELLOW)
    for v in PLAN:
        for x in (-2.95, 2.95):
            L.rect(v, x - 0.6, SPINNERS[0], x + 0.6, SPINNERS[1], SPINNER)
    for v in SIDE:
        L.rect(v, SPINNERS[0], -0.8, SPINNERS[1], 0.4, SPINNER)
    for v in SIDE:
        L.hinomaru(v, 8.0, 0.15, 0.5, border=0.1)
        L.text(v, 11.3, 1.75, '763-12', 0.5, WHITE)
    zc = sum(edges(8.8)) / 2
    for x in (-8.8, 8.8):
        L.hinomaru('top', x, zc, 0.75)
        L.hinomaru('bottom', x, zc, 0.75)
    L.save()


if __name__ == '__main__':
    main(sys.argv[1])
