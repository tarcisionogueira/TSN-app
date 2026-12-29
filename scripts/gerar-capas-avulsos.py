# Capas dos bônus do PPA7D vendidos avulsos (29/12). SEM foto (dono: foto repetida em todas); cada uma leva um desenho do tema.
# Uso: python scripts/gerar-capas-avulsos.py [pasta de saída, padrão public]
import os, sys
from PIL import Image, ImageDraw, ImageFont
SAIDA = sys.argv[1] if len(sys.argv) > 1 else 'public'
OURO, CLARO, TOPO, BASE = (232, 182, 76), (214, 226, 250), (8, 20, 48), (18, 44, 98)
S = 3  # desenha em 3x e reduz: borda lisa
def fonte(tam, bold=True):
    return ImageFont.truetype('C:/Windows/Fonts/' + ('seguibl.ttf' if bold else 'segoeuib.ttf'), int(tam))
class Traco:
    """Desenho em coordenadas 0–400, centrado em (cx, cy)."""
    def __init__(s, d, cx, cy, esc): s.d, s.cx, s.cy, s.e = d, cx, cy, esc
    def p(s, x, y): return (s.cx + (x - 200) * s.e, s.cy + (y - 200) * s.e)
    def linha(s, pts, cor=OURO, w=14):
        q = [s.p(*a) for a in pts]; w = w * s.e
        s.d.line(q, fill=cor, width=int(w), joint='curve')
        for x, y in q: s.d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), fill=cor)
    def circ(s, x, y, r, cor=OURO, w=14, cheio=False):
        a, b = s.p(x - r, y - r), s.p(x + r, y + r)
        s.d.ellipse((*a, *b), fill=cor if cheio else None, outline=cor, width=int(w * s.e))
    def caixa(s, x0, y0, x1, y1, r=14, cor=OURO, w=12, cheio=False):
        s.d.rounded_rectangle((*s.p(x0, y0), *s.p(x1, y1)), r * s.e, fill=cor if cheio else None, outline=cor, width=int(w * s.e))
    def casa(s, x, y, l, cor=CLARO, w=14):
        h = l / 2; s.linha([(x - h, y), (x, y - h * .9), (x + h, y)], cor, w)
        s.linha([(x - h * .74, y - h * .1), (x - h * .74, y + h * .85), (x + h * .74, y + h * .85), (x + h * .74, y - h * .1)], cor, w)
def financiados(t):
    t.casa(200, 165, 230)
    t.d.text(t.p(200, 200), '%', font=fonte(92 * t.e), fill=OURO, anchor='mm')
    for i in range(5): t.caixa(62 + i * 57, 312, 108 + i * 57, 358, 10, OURO, 9, cheio=i < 2)
def posse(t):
    t.casa(200, 165, 300, CLARO, 16)
    t.circ(200, 188, 32, OURO, cheio=True); t.d.polygon([t.p(188, 200), t.p(212, 200), t.p(226, 272), t.p(174, 272)], fill=OURO)
    t.circ(108, 350, 24, OURO, 12); t.linha([(134, 350), (290, 350), (290, 374)], OURO, 12); t.linha([(254, 350), (254, 370)], OURO, 12)
def parceria(t):
    t.casa(200, 98, 130, OURO, 12)
    for x, cor in ((112, CLARO), (288, CLARO)):
        t.circ(x, 218, 38, cor, 14)
        a, b = t.p(x - 74, 278), t.p(x + 74, 426); t.d.arc((*a, *b), 180, 360, fill=cor, width=int(14 * t.e)); t.linha([(x - 67, 352), (x + 67, 352)], cor, 14)
    t.linha([(184, 300), (216, 300)], OURO, 12); t.linha([(200, 284), (200, 316)], OURO, 12)
def guia(t):
    t.circ(200, 200, 158, CLARO, 16); t.linha([(200, 26), (200, 14)], CLARO, 16)
    for x0, y0, x1, y1 in ((200, 66, 200, 84), (200, 316, 200, 334)): t.linha([(x0, y0), (x1, y1)], OURO, 12)
    t.d.text(t.p(200, 196), '48h', font=fonte(112 * t.e), fill=OURO, anchor='mm')
ITENS = {
    'financiados': ('WORKSHOP', ['Imóveis de leilão', 'financiados e', 'parcelados'], financiados),
    'posse': ('WORKSHOP', ['Posse de imóveis', 'arrematados,', 'mesmo ocupados'], posse),
    'parceria': ('AULA', ['Arrematar em', 'parceria e prestar', 'assessoria'], parceria),
    'guia-48h': ('GUIA EM PDF', ['As primeiras', '48 horas após', 'a arrematação'], guia),
}
def fundo(w, h, cx, cy, r):
    im = Image.new('RGB', (w * S, h * S)); d = ImageDraw.Draw(im)
    for y in range(h * S): d.line((0, y, w * S, y), fill=tuple(round(a + (b - a) * y / (h * S)) for a, b in zip(TOPO, BASE)))
    for k, cor in ((1.25, (17, 42, 94)), (1, (24, 58, 124))): d.ellipse(((cx - r * k) * S, (cy - r * k) * S, (cx + r * k) * S, (cy + r * k) * S), fill=cor)
    return im, d
def texto(d, x, y, tag, linhas, tt, passo):
    x, y, tt, passo = x * S, y * S, tt * S, passo * S
    f = fonte(tt * .36); w = d.textlength(tag, font=f); h = tt * .68
    d.rounded_rectangle((x, y, x + w + tt * .7, y + h), h / 2, fill=OURO); d.text((x + tt * .35, y + h / 2), tag, font=f, fill=(10, 18, 38), anchor='lm')
    y += h + tt * .45
    for l in linhas: d.text((x, y), l, font=fonte(tt), fill='white'); y += passo
    y += tt * .4; d.rectangle((x, y, x + 84 * S, y + 6 * S), fill=OURO)
    d.text((x, y + 24 * S), 'com Tarcísio Nogueira', font=fonte(tt * .44, False), fill=OURO)
for slug, (tag, linhas, desenho) in ITENS.items():
    im, d = fundo(1280, 720, 985, 320, 235); desenho(Traco(d, 985 * S, 320 * S, 1.02 * S)); texto(d, 70, 120, tag, linhas, 62, 76)
    im.resize((1280, 720), Image.LANCZOS).save(f'{SAIDA}/capa-{slug}.jpg', quality=90)
    im, d = fundo(800, 1200, 400, 330, 235); desenho(Traco(d, 400 * S, 330 * S, 1.02 * S)); texto(d, 60, 660, tag, linhas, 76, 94)
    im.resize((800, 1200), Image.LANCZOS).save(f'{SAIDA}/capa-{slug}-vertical.jpg', quality=90)
