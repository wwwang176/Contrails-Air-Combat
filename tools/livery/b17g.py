# -*- coding: utf-8 -*-
"""
B-17G：1944 年第八航空軍，金屬原色。

    npx vite-node test/tools/livery-faces.ts -- b17g <faces.json>
    python tools/livery/b17g.py <faces.json>

    銀色原色
    機鼻上方的橄欖綠防眩漆；發動機艙的由遊戲畫（b17g.model.ts 的 skin.pods.glare）
    主翼、平尾前緣的黑色除冰靴
    國籍標誌：機身兩側、左翼上面、右翼下面
    大隊標誌：垂尾與右翼上面的黑三角，字母留金屬色；垂尾黑色序號
"""
import math
import sys
from paint import Livery, PLAN, SIDE, BLACK

METAL = (176, 181, 186)
OLIVE = (82, 80, 58)
BOOT = (30, 30, 32)
# 主翼與平尾的前緣線：線上兩點 (x, z)
WING_LE = ((1.6, -1.307), (15.3, 0.532))
TAIL_LE = ((1.5, 11.047), (6.35, 12.231))


def triangle(L, view, a, b, size_m, letter):
    """大隊標誌：尖角朝上的黑三角，字母挖成金屬色"""
    cx, cy = L.px(view, a, b)
    s = L.m(size_m)
    h = s * math.sqrt(3) / 2
    L.d.polygon([(cx, cy - h * 2 / 3), (cx + s / 2, cy + h / 3), (cx - s / 2, cy + h / 3)], fill=BLACK)
    L.text(view, a, b + (0.12 * size_m if view in PLAN else -0.12 * size_m), letter, size_m * 0.42, METAL)


def main(faces):
    L = Livery(faces)
    edges = L.wing_edges(['B17_Wing'], 1.4, 15.5)
    for v in PLAN + SIDE:
        L.fill(v, METAL)
    # 分片線與每一片的深淺由遊戲畫（b17g.model.ts 的 skin.seams），不進貼圖

    # 風擋前到觀測泡罩前面一點，前端圓角。只塗在歸上視的面裡，再寬邊緣就會被面的交界切成一折一折
    L.poly('top', [(-0.5, -2.95), (-0.5, -4.55), (-0.43, -4.74), (-0.28, -4.85), (0.28, -4.85),
                   (0.43, -4.74), (0.5, -4.55), (0.5, -2.95)], OLIVE)
    # 觀測圓罩的底座站在防眩漆上，側面同色。下緣後高前低，沿著機身歸側視的面的上緣，再低就塗到機身
    for v in SIDE:
        L.poly(v, [(-4.6, 1.2), (-4.4, 1.22), (-3.95, 1.34), (-3.95, 1.55), (-4.6, 1.55)], OLIVE)
    L.straight_strip(PLAN, WING_LE, 3.95, 5.7, 0.3, BOOT)
    L.straight_strip(PLAN, WING_LE, 7.45, 15.3, 0.3, BOOT)
    L.straight_strip(PLAN, TAIL_LE, 1.2, 6.2, 0.25, BOOT)

    for v in SIDE:
        # 右側後窗（z 9.37…9.68）之後，前端的白條才不會壓到窗；上緣要留在側視投影的範圍裡，
        # 再高就被上視那一塊蓋掉
        L.us_star(v, 10.75, 0.8, 0.46)
        triangle(L, v, 13.95, 4.35, 1.5, 'L')
        L.text(v, 13.75, 3.2, '338412', 0.34, BLACK)
    zc = sum(edges(11.0)) / 2
    L.us_star('top', -11.0, zc, 0.85)
    L.us_star('bottom', 11.0, zc, 0.85)
    triangle(L, 'top', 10.5, zc, 2.0, 'L')
    L.save()


if __name__ == '__main__':
    main(sys.argv[1])
