#!/usr/bin/env python3
"""Generate app icons for the GlassAnalyzer PWA"""
from PIL import Image, ImageDraw
import math, os

def draw_icon(size):
    img = Image.new('RGBA', (size, size), (7, 12, 26, 255))
    draw = ImageDraw.Draw(img)
    cx, cy = size // 2, size // 2
    r = size * 0.42

    # Outer hexagon
    pts = []
    for i in range(6):
        angle = math.radians(i * 60 - 30)
        pts.append((cx + r * math.cos(angle), cy + r * math.sin(angle)))
    draw.polygon(pts, outline=(0, 212, 255, 255))

    # Inner hexagon
    r2 = r * 0.65
    pts2 = []
    for i in range(6):
        angle = math.radians(i * 60 - 30)
        pts2.append((cx + r2 * math.cos(angle), cy + r2 * math.sin(angle)))
    draw.polygon(pts2, outline=(0, 212, 255, 128))

    # Center dot
    cr = size * 0.08
    draw.ellipse([cx - cr, cy - cr, cx + cr, cy + cr], fill=(0, 212, 255, 255))

    return img

os.makedirs('icons', exist_ok=True)
draw_icon(192).save('icons/icon-192.png')
draw_icon(512).save('icons/icon-512.png')
print("Icons generated: icons/icon-192.png, icons/icon-512.png")
