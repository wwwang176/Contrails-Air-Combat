# -*- coding: utf-8 -*-
"""
Ki-84 疾風：1944–45 年陸軍。

    npx vite-node test/tools/livery-faces.ts -- ki84 <faces.json>
    python tools/livery/ki84.py <faces.json>

    上面暗綠、下面金屬原色，機身側面約半高分界
    日之丸：機身兩側（白邊）、兩翼上下
    兩翼前緣內段的黃色敵我識別帶
    機鼻上方黑色防眩漆、茶色螺旋槳整流罩、垂尾紅色部隊標記
"""
import sys
from paint import Livery, PLAN, SIDE

GREEN = (85, 96, 63)
METAL = (168, 172, 172)
YELLOW = (226, 168, 34)
ANTIGLARE = (32, 34, 36)
SPINNER = (118, 70, 42)
UNIT_RED = (168, 36, 32)

SPINNER_END = -2.235

# 防眩漆的半寬，與機身表面在 |x| = 這個半寬處的高度 (z, y)。機鼻側上方的面歸側視，
# 側視的漆要從這條線往上塗，才接得上上視的漆；兩邊對不上時邊緣會缺角
ANTIGLARE_HALF_X = 0.24
ANTIGLARE_EDGE = [
    (-2.2, 0.42), (-2.17, 0.431), (-2.14, 0.466), (-2.1, 0.498), (-2.04, 0.531), (-1.96, 0.56),
    (-1.86, 0.586), (-1.7, 0.615), (-1.5, 0.641), (-1.3, 0.658), (-1.1, 0.669), (-0.9, 0.676),
    (-0.5, 0.685), (-0.1, 0.69), (0.1, 0.699), (0.3, 0.708), (0.45, 0.714), (0.55, 0.719),
    (0.65, 0.726), (0.8, 0.73),
]


def main(faces):
    L = Livery(faces)
    edges = L.wing_edges(['KI84_Wing'], 0.7, 5.4)
    profile = L.fuselage_profile(['KI84_Fuselage'])
    L.countershade(GREEN, METAL, profile, 0.5)
    # 分片線與每一片的深淺由遊戲畫（ki84.model.ts 的 skin.seams），不進貼圖

    L.edge_strip(PLAN, edges, 0.7, 2.6, 0.2, YELLOW)
    w = ANTIGLARE_HALF_X
    # 後端塗到風擋框底下，漆與風擋之間才不會露出一圈底色
    L.poly('top', [(-w, -2.2), (w, -2.2), (w, 0.8), (-w, 0.8)], ANTIGLARE)
    for v in SIDE:
        L.above_line(v, ANTIGLARE_EDGE, ANTIGLARE)
    for v in PLAN:
        L.rect(v, -0.5, -3.2, 0.5, SPINNER_END, SPINNER)
    for v in SIDE:
        L.rect(v, -3.2, -0.5, SPINNER_END, 0.5, SPINNER)
        L.poly(v, [(5.55, 0.62), (5.95, 0.62), (6.75, 1.45), (6.35, 1.45)], UNIT_RED)
        L.hinomaru(v, 3.7, 0.12, 0.3, border=0.06)
    zc = sum(edges(4.0)) / 2
    for x in (-4.0, 4.0):
        L.hinomaru('top', x, zc, 0.42)
        L.hinomaru('bottom', x, zc, 0.42)
    L.save()


if __name__ == '__main__':
    main(sys.argv[1])
