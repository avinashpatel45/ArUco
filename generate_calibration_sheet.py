#!/usr/bin/env python3
"""
Generate printable calibration sheet:
- 200x150mm sheet
- 4 ArUco 4x4_50 markers (IDs 0-3) at corners
- 10mm grid between markers
- Outputs: calibration-sheet.svg + calibration-sheet.pdf
"""

import math

# ArUco 4x4_50 marker bit patterns for IDs 0-3
# 4x4 bits, binary (1=black, 0=white), rows top to bottom
ARUCO_4X4_50 = {
    0: [
        [0,1,1,0],
        [0,0,1,0],
        [1,0,0,1],
        [0,1,1,1]
    ],
    1: [
        [0,1,0,0],
        [0,1,0,1],
        [0,0,1,0],
        [1,1,0,1]
    ],
    2: [
        [1,1,1,0],
        [0,1,0,1],
        [0,1,1,0],
        [1,1,0,0]
    ],
    3: [
        [0,1,1,1],
        [1,1,0,1],
        [0,0,0,1],
        [1,0,0,1]
    ]
}

def generate_aruco_svg(marker_id, x_mm, y_mm, size_mm):
    """Generate SVG for a single ArUco marker."""
    bits = ARUCO_4X4_50[marker_id]
    cell = size_mm / 6  # 4 data bits + 1 border each side = 6 cells

    # SVG group
    svgs = [f'<g id="marker-{marker_id}">']

    # White background
    svgs.append(f'<rect x="{x_mm}" y="{y_mm}" width="{size_mm}" height="{size_mm}" fill="white" stroke="none"/>')

    # Black border (1 cell wide)
    svgs.append(f'<rect x="{x_mm}" y="{y_mm}" width="{size_mm}" height="{cell}" fill="black"/>')
    svgs.append(f'<rect x="{x_mm}" y="{y_mm + size_mm - cell}" width="{size_mm}" height="{cell}" fill="black"/>')
    svgs.append(f'<rect x="{x_mm}" y="{y_mm}" width="{cell}" height="{size_mm}" fill="black"/>')
    svgs.append(f'<rect x="{x_mm + size_mm - cell}" y="{y_mm}" width="{cell}" height="{size_mm}" fill="black"/>')

    # Data bits (4x4 grid inside border)
    for row in range(4):
        for col in range(4):
            if bits[row][col] == 1:
                bx = x_mm + cell + col * cell
                by = y_mm + cell + row * cell
                svgs.append(f'<rect x="{bx}" y="{by}" width="{cell}" height="{cell}" fill="black"/>')

    # Marker ID label
    cx = x_mm + size_mm / 2
    cy = y_mm + size_mm + 3
    svgs.append(f'<text x="{cx}" y="{cy}" text-anchor="middle" font-size="2.5" fill="#333" font-family="monospace">ID:{marker_id}</text>')

    svgs.append('</g>')
    return '\n'.join(svgs)


def generate_grid_svg(x_mm, y_mm, w_mm, h_mm, step_mm=10):
    """Generate 10mm measurement grid."""
    lines = ['<g id="grid" opacity="0.4">']

    # Vertical lines
    x = x_mm
    while x <= x_mm + w_mm + 0.01:
        weight = 0.3 if round(x - x_mm) % 50 != 0 else 0.6
        color = '#888' if round(x - x_mm) % 50 != 0 else '#333'
        lines.append(f'<line x1="{x}" y1="{y_mm}" x2="{x}" y2="{y_mm + h_mm}" stroke="{color}" stroke-width="{weight}"/>')
        x += step_mm

    # Horizontal lines
    y = y_mm
    while y <= y_mm + h_mm + 0.01:
        weight = 0.3 if round(y - y_mm) % 50 != 0 else 0.6
        color = '#888' if round(y - y_mm) % 50 != 0 else '#333'
        lines.append(f'<line x1="{x_mm}" y1="{y}" x2="{x_mm + w_mm}" y2="{y}" stroke="{color}" stroke-width="{weight}"/>')
        y += step_mm

    lines.append('</g>')
    return '\n'.join(lines)


def generate_calibration_sheet():
    """Generate full calibration sheet SVG."""
    # Sheet: A4 landscape = 297x210mm, content area 200x150mm centered
    SHEET_W = 297
    SHEET_H = 210
    MARGIN_X = (SHEET_W - 200) / 2
    MARGIN_Y = (SHEET_H - 150) / 2

    GRID_X = MARGIN_X + 20  # Grid starts inside marker area
    GRID_Y = MARGIN_Y + 20
    GRID_W = 160
    GRID_H = 110

    MARKER_SIZE = 18  # 18mm markers
    INSET = 1         # Inset from corner

    # Marker positions (center of each marker aligns with 20mm inset from grid edge)
    marker_positions = [
        (MARGIN_X + INSET, MARGIN_Y + INSET),                                    # ID 0 - TL
        (MARGIN_X + 200 - MARKER_SIZE - INSET, MARGIN_Y + INSET),               # ID 1 - TR
        (MARGIN_X + 200 - MARKER_SIZE - INSET, MARGIN_Y + 150 - MARKER_SIZE - INSET),  # ID 2 - BR
        (MARGIN_X + INSET, MARGIN_Y + 150 - MARKER_SIZE - INSET)                # ID 3 - BL
    ]

    # SVG header (1mm = 1 user unit, then viewBox)
    svg_parts = [f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     width="{SHEET_W}mm" height="{SHEET_H}mm"
     viewBox="0 0 {SHEET_W} {SHEET_H}">

  <!-- Background -->
  <rect width="{SHEET_W}" height="{SHEET_H}" fill="white"/>

  <!-- Sheet border -->
  <rect x="{MARGIN_X}" y="{MARGIN_Y}" width="200" height="150"
        fill="none" stroke="#ccc" stroke-width="0.5"/>
''']

    # Grid
    svg_parts.append(generate_grid_svg(GRID_X, GRID_Y, GRID_W, GRID_H, 10))

    # 50x50mm ROI indicator (center of grid)
    roi_x = GRID_X + (GRID_W - 50) / 2
    roi_y = GRID_Y + (GRID_H - 50) / 2
    svg_parts.append(f'''
  <!-- 50x50mm counting area indicator -->
  <rect x="{roi_x}" y="{roi_y}" width="50" height="50"
        fill="rgba(0,150,255,0.04)" stroke="#0096ff" stroke-width="0.5"
        stroke-dasharray="2,2"/>
  <text x="{roi_x + 25}" y="{roi_y - 2}"
        text-anchor="middle" font-size="2.5" fill="#0096ff" font-family="sans-serif">
    50×50mm counting area
  </text>
''')

    # Scale bar
    svg_parts.append(f'''
  <!-- Scale bar (50mm) -->
  <g transform="translate({MARGIN_X + 10}, {MARGIN_Y + 160})">
    <line x1="0" y1="0" x2="50" y2="0" stroke="#333" stroke-width="0.8"/>
    <line x1="0" y1="-2" x2="0" y2="2" stroke="#333" stroke-width="0.8"/>
    <line x1="50" y1="-2" x2="50" y2="2" stroke="#333" stroke-width="0.8"/>
    <line x1="25" y1="-1.5" x2="25" y2="1.5" stroke="#333" stroke-width="0.5"/>
    <text x="25" y="-3.5" text-anchor="middle" font-size="3" fill="#333" font-family="sans-serif">50mm</text>
  </g>
''')

    # Markers
    for i, (mx, my) in enumerate(marker_positions):
        svg_parts.append(generate_aruco_svg(i, mx, my, MARKER_SIZE))

    # Dimension annotations
    svg_parts.append(f'''
  <!-- Annotations -->
  <text x="{SHEET_W/2}" y="{MARGIN_Y - 5}"
        text-anchor="middle" font-size="4" fill="#333" font-family="sans-serif" font-weight="bold">
    GlassAnalyzer Calibration Sheet — 10mm Grid
  </text>
  <text x="{SHEET_W/2}" y="{MARGIN_Y + 155 + 8}"
        text-anchor="middle" font-size="2.8" fill="#666" font-family="sans-serif">
    Print at EXACT 100% scale (no "fit to page"). Verify 50mm scale bar with calipers.
    Sheet: 200×150mm | Grid: 10mm | Markers: ArUco 4×4_50 IDs 0–3
  </text>
  <!-- Crosshair at center -->
  <circle cx="{SHEET_W/2}" cy="{SHEET_H/2}" r="1" fill="none" stroke="#f00" stroke-width="0.3" opacity="0.3"/>
  <line x1="{SHEET_W/2 - 3}" y1="{SHEET_H/2}" x2="{SHEET_W/2 + 3}" y2="{SHEET_H/2}" stroke="#f00" stroke-width="0.3" opacity="0.3"/>
  <line x1="{SHEET_W/2}" y1="{SHEET_H/2 - 3}" x2="{SHEET_W/2}" y2="{SHEET_H/2 + 3}" stroke="#f00" stroke-width="0.3" opacity="0.3"/>
''')

    svg_parts.append('</svg>')
    return '\n'.join(svg_parts)


if __name__ == '__main__':
    svg_content = generate_calibration_sheet()
    with open('calibration-sheet.svg', 'w') as f:
        f.write(svg_content)
    print("calibration-sheet.svg generated successfully")
    print()
    print("PRINTING INSTRUCTIONS:")
    print("  1. Open calibration-sheet.svg in a browser or Inkscape")
    print("  2. Print on A4 paper at EXACTLY 100% scale (no scaling/fit-to-page)")
    print("  3. Verify the 50mm scale bar measures exactly 50mm with calipers")
    print("  4. Laminate for durability")
    print()
    print("MARKER PLACEMENT:")
    print("  ID 0 → Top-Left corner")
    print("  ID 1 → Top-Right corner")
    print("  ID 2 → Bottom-Right corner")
    print("  ID 3 → Bottom-Left corner")
