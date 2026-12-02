import json, re, sys
from PIL import Image, ImageDraw

log = open(sys.argv[2], encoding='utf-8').read()
m = re.search(r'eval: "(.*)"\s*$', log, re.M)
pairs = json.loads(json.loads('"' + m.group(1) + '"'))
img = Image.open(sys.argv[1]).convert('RGB')
W, H = img.size
S = 8
tiles = []
seen = set()
for p in pairs:
    t, i = p['text'], p['icon']
    l, top = min(t[0], i[0]) - 2, min(t[1], i[1]) - 3
    r, b = max(t[2], i[2]) + 2, max(t[3], i[3]) + 3
    if r <= l or b <= top or top < 0 or b > H or (l, top) in seen:
        continue
    seen.add((l, top))
    crop = img.crop((l, top, r, b)).resize(((r - l) * S, (b - top) * S), Image.NEAREST)
    d = ImageDraw.Draw(crop)
    for y in range(0, b - top):  # сетка пикселей по вертикали — каждые 1 px тонкой линией
        d.line([(0, y * S), (6, y * S)], fill=(90, 90, 90))
    d.text((4, 2), p['name'], fill=(255, 80, 80))
    tiles.append(crop)
Wt = max(t.width for t in tiles)
out = Image.new('RGB', (min(Wt, 1800), sum(t.height + 6 for t in tiles)), (60, 0, 0))
y = 0
for t in tiles:
    out.paste(t.crop((0, 0, min(t.width, 1800), t.height)), (0, y))
    y += t.height + 6
out.save(sys.argv[3])
print(out.size, len(tiles))
