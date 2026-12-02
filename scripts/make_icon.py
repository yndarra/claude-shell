# Рисует иконку приложения: оранжевый скруглённый квадрат с белой «звёздочкой».
# Запуск: py scripts/make_icon.py  →  assets/icon.png и assets/icon.ico
import math
from PIL import Image, ImageDraw

S = 1024  # рисуем крупно, потом уменьшаем — так края сглаживаются
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle((40, 40, S - 40, S - 40), radius=230, fill=(217, 119, 87, 255))
cx = cy = S / 2
# 8 лучей разной длины — как у фирменной «искры»
for i in range(8):
    a = math.pi / 8 + i * math.pi / 4
    r = 330 if i % 2 == 0 else 270
    x, y = cx + r * math.cos(a), cy + r * math.sin(a)
    d.line((cx, cy, x, y), fill=(255, 255, 255, 255), width=74)
    d.ellipse((x - 37, y - 37, x + 37, y + 37), fill=(255, 255, 255, 255))
d.ellipse((cx - 60, cy - 60, cx + 60, cy + 60), fill=(255, 255, 255, 255))

png = img.resize((256, 256), Image.LANCZOS)
png.save('assets/icon.png')
img.save('assets/icon.ico', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print('ok')
