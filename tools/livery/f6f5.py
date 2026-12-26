# -*- coding: utf-8 -*-
"""
F6F-5：1944–45 年美國海軍，全機光面海藍。

    npx vite-node test/tools/livery-faces.ts -- f6f5 <faces.json>
    python tools/livery/f6f5.py <faces.json>

    全機同一色（1944 年起艦載機改成一色海藍，不再上下分色）
    國籍標誌：機身兩側、左翼上面、右翼下面
    機鼻兩側白色機號
"""
import sys
from paint import Livery, PLAN, SIDE, WHITE

SEA_BLUE = (63, 82, 102)


def main(faces):
    L = Livery(faces)
    edges = L.wing_edges(['F6F_Wing'], 0.9, 6.4)
    for v in PLAN + SIDE:
        L.fill(v, SEA_BLUE)
    # 分片線與每一片的深淺由遊戲畫（f6f5.model.ts 的 skin.seams），不進貼圖

    for v in SIDE:
        L.us_star(v, 3.95, 0.25, 0.32)
        L.text(v, -1.45, 0.12, '27', 0.5, WHITE)
    zc = sum(edges(4.4)) / 2
    L.us_star('top', -4.4, zc, 0.44)
    L.us_star('bottom', 4.4, zc, 0.44)
    L.save()


if __name__ == '__main__':
    main(sys.argv[1])
