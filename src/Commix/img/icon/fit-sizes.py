# Writes the icon's SVGs (docs/plans/05-PLAN-icon.md): commix.svg, the Mix (two branches crossing and meeting in one
# commit), and commix-16.svg, the same shape with fatter lines and a larger meeting point so they survive 16 px. Then
# make-ico.ps1 makes commix.ico and commix.png:
#   python fit-sizes.py
#   .\make-ico.ps1

BACK = '#145c38'     # the square
LEFT = '#ffd84a'     # the branch from bottom left to top right
RIGHT = '#ffffff'    # the branch from bottom right to top left, and the commit where they meet


def svg(ends, line, dot, ring):
    (x1, y1), (x2, y2) = ends
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">'
            f'<rect width="256" height="256" rx="56" fill="{BACK}"/>'
            f'<path d="M{x1} {y2} C{x1} 128 {x2} 128 {x2} {y1}" stroke="{LEFT}" stroke-width="{line}" stroke-linecap="round" fill="none"/>'
            f'<path d="M{x2} {y2} C{x2} 128 {x1} 128 {x1} {y1}" stroke="{RIGHT}" stroke-width="{line}" stroke-linecap="round" fill="none"/>'
            f'<circle cx="128" cy="128" r="{dot}" fill="{RIGHT}" stroke="{BACK}" stroke-width="{ring}"/></svg>\n')


open('commix.svg', 'w', newline='\n').write(svg(((52, 34), (204, 222)), 30, 30, 12))
open('commix-16.svg', 'w', newline='\n').write(svg(((56, 38), (200, 218)), 48, 38, 14))
