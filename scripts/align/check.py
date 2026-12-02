import json, re, sys
from PIL import Image

log = open(sys.argv[2], encoding='utf-8').read()
m = re.search(r'eval: "(.*)"\s*$', log, re.M)
pairs = json.loads(json.loads('"' + m.group(1) + '"'))
img = Image.open(sys.argv[1]).convert('RGB')
W, H = img.size

def ink_rows(box):
    """Строки «чернил» в прямоугольнике: отличие от фона (цвет угла чуть выше/левее)."""
    l, t, r, b = box
    l, t = max(l - 1, 0), max(t - 2, 0)
    r, b = min(r + 1, W), min(b + 2, H)
    # фон — самый частый цвет в рамке
    from collections import Counter
    px = [img.getpixel((x, y)) for y in range(t, b) for x in range(l, r)]
    bg = Counter(px).most_common(1)[0][0]
    rows = []
    for y in range(t, b):
        v = 0
        for x in range(l, r):
            p = img.getpixel((x, y))
            v = max(v, sum(abs(p[i] - bg[i]) for i in range(3)))
        rows.append((y, v))
    mx = max(v for _, v in rows) or 1
    # край — первая/последняя строка, где контраст ≥ половины максимума (антиалиасинг учтён)
    ink = [y for y, v in rows if v >= mx * 0.5]
    if not ink:
        return None
    return ink[0], ink[-1] + 1

for p in pairs:
    t = ink_rows(p['text'])
    i = ink_rows(p['icon'])
    if not t or not i:
        print(p['name'], 'нет чернил'); continue
    tm, im = (t[0] + t[1]) / 2, (i[0] + i[1]) / 2
    print(f"{p['name']:<32} цифры {t[0]}..{t[1]} (сер {tm:.1f})  иконка {i[0]}..{i[1]} (сер {im:.1f})  сдвиг {im - tm:+.1f}  отступы: сверху {i[0]-t[0]:+d}, снизу {t[1]-i[1]:+d}")
