# Capas dos bônus do PPA7D vendidos avulsos (29/12). Usa a foto das capas atuais e troca só o texto. Uso: python scripts/gerar-capas-avulsos.py
import glob, os
from PIL import Image, ImageDraw, ImageFont
def fonte(tam, bold=True):
    dirs = ['C:/Windows/Fonts', os.path.expanduser('~/AppData/Local/Microsoft/Windows/Fonts')]
    for d in dirs:
        for n in (['Poppins-Bold.ttf', 'seguibl.ttf'] if bold else ['Poppins-SemiBold.ttf', 'segoeuib.ttf']):
            if os.path.exists(f'{d}/{n}'): return ImageFont.truetype(f'{d}/{n}', tam)
OURO, AZUL = (232, 182, 76), (10, 28, 62)
ITENS = {
    'financiados': ('WORKSHOP', ['Imóveis de leilão', 'financiados e', 'parcelados']),
    'posse': ('WORKSHOP', ['Posse de imóveis', 'arrematados,', 'mesmo ocupados']),
    'parceria': ('AULA', ['Arrematar em', 'parceria e prestar', 'assessoria']),
    'guia-48h': ('GUIA EM PDF', ['As primeiras', '48 horas após', 'a arrematação']),
}
def texto(d, x, y, tag, linhas, tt, passo):
    f = fonte(int(tt * .36)); w = d.textlength(tag, font=f); h = int(tt * .68)
    d.rounded_rectangle((x, y, x + w + 44, y + h), h // 2, fill=OURO); d.text((x + 22, y + h / 2), tag, font=f, fill=(10, 18, 38), anchor='lm')
    y += h + int(tt * .45)
    for l in linhas: d.text((x, y), l, font=fonte(tt), fill='white'); y += passo
    y += int(tt * .4); d.rectangle((x, y, x + 84, y + 6), fill=OURO)
    d.text((x, y + 24), 'com Tarcísio Nogueira', font=fonte(int(tt * .44), False), fill=OURO)
for slug, (tag, linhas) in ITENS.items():
    im = Image.open('public/capa-curso-ppa7d.jpg').convert('RGB'); px = im.load()
    for y in range(720):
        a, b = px[30, y], px[645, y]
        for x in range(30, 645):
            t = (x - 30) / 615; px[x, y] = tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))
    texto(ImageDraw.Draw(im), 70, 120, tag, linhas, 62, 76); im.save(f'public/capa-{slug}.jpg', quality=88)
    v = Image.open('public/capa-curso-ppa7d-vertical.jpg').convert('RGB'); m = Image.new('L', v.size, 0); dm = ImageDraw.Draw(m)
    for y in range(500, 1200): dm.line((0, y, 800, y), fill=min(255, int((y - 500) * 2.6)))
    v.paste(Image.new('RGB', v.size, AZUL), (0, 0), m)
    texto(ImageDraw.Draw(v), 60, 640, tag, linhas, 76, 94); v.save(f'public/capa-{slug}-vertical.jpg', quality=88)
