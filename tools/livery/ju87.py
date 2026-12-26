# -*- coding: utf-8 -*-
"""
Ju 87 B-2：1940 年俯衝轟炸聯隊（StG 2）。

    npx vite-node test/tools/livery-faces.ts -- ju87 <faces.json>
    python tools/livery/ju87.py <faces.json>             # 預設塗裝 → ju87.png
    python tools/livery/ju87.py <faces.json> --winter    # 冬季白漆 → ju87_winter.png

    上面 RLM 70／71 碎片迷彩，下面 RLM 65 淺藍；機身側面的分界壓得低（約三成高），
    淺藍只包機腹
    十字：機身兩側（座艙罩與尾翼之間）、兩翼上下
    機身代號「T6＋AC」：聯隊碼在十字前面、個別機碼在後面

    尾翼**不畫**任何標記。

    冬季版：在迷彩之後、標誌與代號之前，上面與側面（分界線以上）噴整片白漆，
    漆薄的髒污處透出灰灰的底色，磨穿的小碎片（翼前緣最多）露出原本的迷彩；十字與代號畫在
    白漆上面，所以不被蓋掉。
"""
import sys
from paint import Livery, SIDE, BLACK

RLM70 = (62, 72, 56)
RLM71 = (86, 98, 72)
RLM65 = (150, 172, 186)

CROSS_Z = 3.8         # 機身十字：座艙罩尾（2.43）與背鰭起點（4.5）之間
CODE_Z = (2.95, 4.65)
WING_CROSS_X = 5.0    # 翼上十字：該站弦長 1.6


def main(faces, winter=False):
    L = Livery(faces, '_winter' if winter else '')
    edges = L.wing_edges(['JU87_Wing'], 1.0, 6.6)
    profile = L.fuselage_profile(['JU87_Fuselage'])
    L.fill('bottom', RLM65)
    L.splinter_around((RLM70, RLM71), 12, 21, ['JU87_Fuselage'], profile)
    # 分片線與每一片的深淺由遊戲畫（ju87.model.ts 的 skin.seams），不進貼圖
    if winter:
        # 側面的雪漆從機背包下來，斑塊才會連過肩線。翼前緣的磨損只屬於機翼：
        # 先畫一份沒有磨損的給側面用，再重畫上視
        bare = L.im.copy()
        wash = dict(seed=67, dirt=0.35, flake=0.05, cell_m=1.2)
        L.whitewash(('top',), **wash)
        L.wrap_sides(['JU87_Fuselage'], profile)
        x0, y0, x1, y1 = (int(v) for v in L.view_box('top'))
        L.im.paste(bare.crop((x0, y0, x1, y1)), (x0, y0))
        L.whitewash(('top',), edges=edges, edge_x=(1.0, 6.6), **wash)
    for v in SIDE:
        L.below_line(v, L.height_line(profile, 0.3), RLM65)

    yb, yt = profile(CROSS_Z)
    yc = 0.5 * (yb + yt)
    for v in SIDE:
        L.balkenkreuz(v, CROSS_Z, yc, 0.8)
        L.text(v, CODE_Z[0], yc, 'T6', 0.5, BLACK)
        L.text(v, CODE_Z[1], yc, 'AC', 0.5, BLACK)
    zc = sum(edges(WING_CROSS_X)) / 2
    for x in (-WING_CROSS_X, WING_CROSS_X):
        L.balkenkreuz('top', x, zc, 1.2)
        L.balkenkreuz('bottom', x, zc, 1.2)
    L.save()


if __name__ == '__main__':
    main([a for a in sys.argv[1:] if not a.startswith('--')][0], '--winter' in sys.argv)
