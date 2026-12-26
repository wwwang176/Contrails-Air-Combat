# -*- coding: utf-8 -*-
"""
He 111 H：1940–42 年轟炸聯隊。

    npx vite-node test/tools/livery-faces.ts -- he111 <faces.json>
    python tools/livery/he111.py <faces.json>

    上面 RLM 70／71 碎片迷彩，下面 RLM 65 淺藍；機身側面約半高分界
    十字：機身兩側、兩翼上下
    機身代號「A1＋EK」：聯隊碼在十字前面、個別機碼在後面

    尾翼**不畫**任何標記。
"""
import sys
from paint import Livery, SIDE, BLACK

RLM70 = (62, 72, 56)
RLM71 = (86, 98, 72)
RLM65 = (150, 172, 186)

# 上下分色（z, y）。前段兼管引擎艙：深色到排氣管的高度
SPLIT = [(-3.3, 0.1), (-1.0, 0.1), (1.0, 0.16), (4.0, 0.1), (8.0, -0.02), (12.9, -0.12)]
# 兩具引擎艙與機首：離中線多遠以內、z 從哪到哪
NACELLES = (3.3, -3.3, -0.9)


def main(faces):
    L = Livery(faces)
    edges = L.wing_edges(['Mesh_31'], 3.4, 11.0)
    profile = L.fuselage_profile(['Mesh_30'])
    L.fill('bottom', RLM65)
    L.splinter_around((RLM70, RLM71), 12, 16, ['Mesh_30'], profile, NACELLES)
    for v in SIDE:
        L.below_line(v, SPLIT, RLM65)
    # 分片線與每一片的深淺由遊戲畫（he111.model.ts 的 skin.seams），不進貼圖

    for v in SIDE:
        L.balkenkreuz(v, 6.9, 0.3, 1.1)
        L.text(v, 5.45, 0.3, 'A1', 0.62, BLACK)
        L.text(v, 8.35, 0.3, 'EK', 0.62, BLACK)
    zc = sum(edges(7.6)) / 2
    for x in (-7.6, 7.6):
        L.balkenkreuz('top', x, zc, 1.5)
        L.balkenkreuz('bottom', x, zc, 1.5)
    L.save()


if __name__ == '__main__':
    main(sys.argv[1])
