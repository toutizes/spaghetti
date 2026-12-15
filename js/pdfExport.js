/**
 * Pure-JS Vector PDF 1.4 Generator for Spaghetti Mazes.
 *
 * Converts our SVG vector geometry (cubic Beziers, lines, arcs, silhouette clip paths)
 * directly into native PDF vector drawing operators—producing compact, infinitely sharp
 * printable PDFs ready for email or AirDrop sharing with zero external dependencies.
 *
 * Supports all 3 render styles (Fixed Path, Adaptive Path, Dual Walls), all shapes
 * (built-in & custom uploaded silhouettes), both background modes, crisp IN/OUT labels,
 * and an optional Page 2 solution sheet.
 */

import { pointsToSmoothSVGPath, computeSmartLabelPositions } from './svgUtils.js';

function n(v) {
  return (Math.round(v * 1000) / 1000).toString();
}

// Standard Adobe Helvetica (Type1) glyph widths (per 1000 units) for accurate right-alignment
const HELV_WIDTHS = {
  ' ': 278, '-': 333, '.': 278, '/': 278, ':': 278,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222,
  j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333,
  s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
};

function helveticaTextWidth(str, fontSize) {
  let units = 0;
  for (let i = 0; i < str.length; i++) {
    units += HELV_WIDTHS[str[i]] ?? 556;
  }
  return (units / 1000) * fontSize;
}

// WinAnsi (Windows-1252) code map for characters outside ISO-8859-1 (0x00..0xFF)
const WINANSI_EXTRA = {
  0x20AC: 0x80, // €
  0x201A: 0x82, // ‚
  0x0192: 0x83, // ƒ
  0x201E: 0x84, // „
  0x2026: 0x85, // …
  0x2020: 0x86, // †
  0x2021: 0x87, // ‡
  0x02C6: 0x88, // ˆ
  0x2030: 0x89, // ‰
  0x0160: 0x8A, // Š
  0x2039: 0x8B, // ‹
  0x0152: 0x8C, // Œ
  0x017D: 0x8E, // Ž
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201C: 0x93, // “
  0x201D: 0x94, // ”
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x02DC: 0x98, // ˜
  0x2122: 0x99, // ™
  0x0161: 0x9A, // š
  0x203A: 0x9B, // ›
  0x0153: 0x9C, // œ
  0x017E: 0x9E, // ž
  0x0178: 0x9F, // Ÿ
};

function pdfEscapeText(str) {
  let out = '';
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const cp = s.charCodeAt(i);
    if (ch === '\\') out += '\\\\';
    else if (ch === '(') out += '\\(';
    else if (ch === ')') out += '\\)';
    else if (cp >= 0x20 && cp <= 0x7e) out += ch;
    else {
      const winByte = cp <= 0xff ? cp : WINANSI_EXTRA[cp];
      if (winByte != null) {
        out += '\\' + winByte.toString(8).padStart(3, '0');
      } else {
        out += ' ';
      }
    }
  }
  return out;
}

/**
 * Convert an SVG elliptical arc from (x1, y1) to (x2, y2) into an array of
 * cubic Bezier segments [c1x, c1y, c2x, c2y, x, y] (W3C SVG 1.1 F.6.5).
 */
function arcToCubicBeziers(x1, y1, rxIn, ryIn, phiDeg, largeArc, sweep, x2, y2) {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6 || (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6)) {
    return [];
  }

  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) * 0.5;
  const dy2 = (y1 - y2) * 0.5;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  // Scale radii up if too small
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2 || 1e-12;
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(num / den);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) * 0.5;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) * 0.5;

  function vecAngle(ux, uy, vx, vy) {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
    let ang = Math.acos(Math.max(-1, Math.min(1, dot / len)));
    if (ux * vy - uy * vx < 0) ang = -ang;
    return ang;
  }

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const theta1 = vecAngle(1, 0, ux, uy);
  let dTheta = vecAngle(ux, uy, vx, vy);
  if (!sweep && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweep && dTheta < 0) dTheta += Math.PI * 2;

  const segCount = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI * 0.5)));
  const delta = dTheta / segCount;
  const alpha = (4 / 3) * Math.tan(delta * 0.25);

  const cubics = [];
  for (let i = 0; i < segCount; i++) {
    const t1 = theta1 + i * delta;
    const t2 = t1 + delta;
    const cos1 = Math.cos(t1), sin1 = Math.sin(t1);
    const cos2 = Math.cos(t2), sin2 = Math.sin(t2);

    const p1x = cos1 - alpha * sin1;
    const p1y = sin1 + alpha * cos1;
    const p2x = cos2 + alpha * sin2;
    const p2y = sin2 - alpha * cos2;

    const map = (px, py) => [
      cosPhi * rx * px - sinPhi * ry * py + cx,
      sinPhi * rx * px + cosPhi * ry * py + cy,
    ];

    const [c1x, c1y] = map(p1x, p1y);
    const [c2x, c2y] = map(p2x, p2y);
    const [ex, ey] = map(cos2, sin2);
    cubics.push([c1x, c1y, c2x, c2y, ex, ey]);
  }
  return cubics;
}

/**
 * Translate an SVG path `d` string (supporting M, L, H, V, C, A, Z) into PDF path operators.
 */
function svgPathToPdfOps(d) {
  if (!d) return '';
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return '';

  const ops = [];
  let i = 0;
  let cmd = '';
  let cx = 0, cy = 0;
  let sx = 0, sy = 0;

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === 'Z' || cmd === 'z') {
        ops.push('h');
        cx = sx;
        cy = sy;
        continue;
      }
    }

    switch (cmd) {
      case 'M': {
        cx = parseFloat(tokens[i++]);
        cy = parseFloat(tokens[i++]);
        sx = cx; sy = cy;
        ops.push(`${n(cx)} ${n(cy)} m`);
        cmd = 'L';
        break;
      }
      case 'L': {
        cx = parseFloat(tokens[i++]);
        cy = parseFloat(tokens[i++]);
        ops.push(`${n(cx)} ${n(cy)} l`);
        break;
      }
      case 'H': {
        cx = parseFloat(tokens[i++]);
        ops.push(`${n(cx)} ${n(cy)} l`);
        break;
      }
      case 'V': {
        cy = parseFloat(tokens[i++]);
        ops.push(`${n(cx)} ${n(cy)} l`);
        break;
      }
      case 'C': {
        const x1 = parseFloat(tokens[i++]);
        const y1 = parseFloat(tokens[i++]);
        const x2 = parseFloat(tokens[i++]);
        const y2 = parseFloat(tokens[i++]);
        cx = parseFloat(tokens[i++]);
        cy = parseFloat(tokens[i++]);
        ops.push(`${n(x1)} ${n(y1)} ${n(x2)} ${n(y2)} ${n(cx)} ${n(cy)} c`);
        break;
      }
      case 'A': {
        const rx = parseFloat(tokens[i++]);
        const ry = parseFloat(tokens[i++]);
        const rot = parseFloat(tokens[i++]);
        const largeArc = parseFloat(tokens[i++]) !== 0;
        const sweep = parseFloat(tokens[i++]) !== 0;
        const x2 = parseFloat(tokens[i++]);
        const y2 = parseFloat(tokens[i++]);
        const cubics = arcToCubicBeziers(cx, cy, rx, ry, rot, largeArc, sweep, x2, y2);
        for (let k = 0; k < cubics.length; k++) {
          const [c1x, c1y, c2x, c2y, ex, ey] = cubics[k];
          ops.push(`${n(c1x)} ${n(c1y)} ${n(c2x)} ${n(c2y)} ${n(ex)} ${n(ey)} c`);
        }
        cx = x2;
        cy = y2;
        break;
      }
      default:
        i++;
        break;
    }
  }
  return ops.join('\n');
}

/**
 * Build the PDF content stream for one page (either pure puzzle or with red solution overlay).
 */
function buildPageContentStream(maze, shape, options, drawSolution) {
  const {
    displayMode = 'adaptive',
    bgMode = 'silhouette',
    dualWalls = null,
    adaptiveRibbons = null,
    showMarkers = true,
    title = 'Spaghetti Maze',
    subtitle = '',
    pageW,
    pageH,
  } = options;

  const {
    width,
    height,
    pathWidth,
    nodes,
    branches,
    solutionNodeIds,
    isRect = true,
    outerSVGPath = null,
    renderOptions = {},
  } = maze;

  const subsample = renderOptions.subsample ?? 2;
  const tension = renderOptions.tension ?? 1 / 6;
  const shapePath = outerSVGPath || `M 0 0 H ${width} V ${height} H 0 Z`;
  const shapePdfOps = svgPathToPdfOps(shapePath);

  // Page layout margins (in PDF points, 72 pt = 1 inch)
  // Rectangles get extra perimeter margin so external IN/OUT badges sit cleanly on the page
  // without touching the border, title, or bottom footer.
  const padX = isRect ? 62 : 44;
  const padTop = isRect ? 58 : 50;
  const padBottom = isRect ? 54 : 40;
  const availW = pageW - 2 * padX;
  const availH = pageH - padTop - padBottom;

  const scale = Math.min(availW / width, availH / height);
  const drawW = width * scale;
  const drawH = height * scale;
  const offX = (pageW - drawW) * 0.5;
  const offY = padTop + (availH - drawH) * 0.5; // top offset in SVG-like top-down space

  const lines = [];

  // Clean white page background
  lines.push(`1 g 0 0 ${n(pageW)} ${n(pageH)} re f`);

  // Subtle top title & bottom footer in Helvetica
  const headerText = drawSolution ? `${title}${options.solutionSuffix || ' - Solution'}` : title;
  lines.push('0.15 g');
  lines.push(`BT /F2 13 Tf ${n(padX)} ${n(pageH - 30)} Td (${pdfEscapeText(headerText)}) Tj ET`);
  if (subtitle) {
    lines.push('0.45 g');
    lines.push(`BT /F1 8.5 Tf ${n(padX)} ${n(15)} Td (${pdfEscapeText(subtitle)}) Tj ET`);
  }
  const footerRight = options.footerRightText || 'spaghetti-maze.web.app';
  const footerRightW = helveticaTextWidth(footerRight, 8.5);
  lines.push('0.45 g');
  lines.push(`BT /F1 8.5 Tf ${n(pageW - padX - footerRightW)} ${n(15)} Td (${pdfEscapeText(footerRight)}) Tj ET`);

  // Enter SVG coordinate space (0..width, 0..height with +y down) via single CTM
  lines.push('q');
  lines.push(`${n(scale)} 0 0 ${n(-scale)} ${n(offX)} ${n(pageH - offY)} cm`);

  if (displayMode === 'dual' && dualWalls) {
    const { wallChains, entryOpening, exitOpening, wallWidth } = dualWalls;

    // Outer background frame if solid black mode
    if (bgMode === 'black') {
      lines.push(`0 g 0 0 ${n(width)} ${n(height)} re f`);
    }
    // White navigable shape interior (even-odd fill keeps holes filled with outer background!)
    lines.push(`1 g\n${shapePdfOps}\nf*`);

    // 1. Matching fixed-width black outer border (inner half of 2 * wallWidth, clipped to shape)
    lines.push('q');
    lines.push(`${shapePdfOps}\nW* n`);
    lines.push(`0 G ${n(wallWidth * 2)} w 1 j\n${shapePdfOps}\nS`);

    // 2. White doorway cuts slicing ONLY the outer border (before interior walls!)
    const doorW = pathWidth * 0.98;
    if (bgMode === 'black') {
      lines.push(`1 G ${n(doorW)} w 0 J`);
      lines.push(`${n(entryOpening.x0)} ${n(entryOpening.y0)} m ${n(entryOpening.x1)} ${n(entryOpening.y1)} l S`);
      lines.push(`${n(exitOpening.x0)} ${n(exitOpening.y0)} m ${n(exitOpening.x1)} ${n(exitOpening.y1)} l S`);
      lines.push('Q');
    } else {
      lines.push('Q');
      lines.push(`1 G ${n(doorW)} w 0 J`);
      lines.push(`${n(entryOpening.x0)} ${n(entryOpening.y0)} m ${n(entryOpening.x1)} ${n(entryOpening.y1)} l S`);
      lines.push(`${n(exitOpening.x0)} ${n(exitOpening.y0)} m ${n(exitOpening.x1)} ${n(exitOpening.y1)} l S`);
    }

    // 3. Fixed-width internal black walls drawn ON TOP of doorway cuts (clipped to shape)
    lines.push('q');
    lines.push(`${shapePdfOps}\nW* n`);
    lines.push(`0 G ${n(wallWidth)} w 1 J 1 j`);
    for (let i = 0; i < wallChains.length; i++) {
      const ch = wallChains[i];
      if (ch.length < 2) continue;
      const d = pointsToSmoothSVGPath(ch, 1, 0.14);
      lines.push(`${svgPathToPdfOps(d)}\nS`);
    }
    lines.push('Q');
  } else {
    // Primal (Fixed Path) or Adaptive Path mode
    const useSilhouette = !isRect && outerSVGPath && bgMode !== 'black';

    if (useSilhouette) {
      lines.push(`0 g\n${shapePdfOps}\nf*`);
      lines.push('q');
      lines.push(`${shapePdfOps}\nW* n`);
    } else {
      lines.push(`0 g 0 0 ${n(width)} ${n(height)} re f`);
      lines.push(`q 0 0 ${n(width)} ${n(height)} re W n`);
    }

    // Base white spaghetti paths
    lines.push(`1 G ${n(pathWidth)} w 1 J 1 j`);
    for (let i = 0; i < branches.length; i++) {
      if (branches[i].length < 2) continue;
      const pts = branches[i].map((id) => nodes[id]);
      const d = pointsToSmoothSVGPath(pts, subsample, tension);
      lines.push(`${svgPathToPdfOps(d)}\nS`);
    }

    // Smooth variable-width white ribbons (Adaptive Path mode)
    if (displayMode === 'adaptive' && adaptiveRibbons && adaptiveRibbons.ribbons.length > 0) {
      lines.push('1 g');
      for (let i = 0; i < adaptiveRibbons.ribbons.length; i++) {
        lines.push(`${svgPathToPdfOps(adaptiveRibbons.ribbons[i].d)}\nf`);
      }
    }

    lines.push('Q');
  }

  // Optional red solution overlay (Page 2)
  if (drawSolution && solutionNodeIds && solutionNodeIds.length >= 2) {
    lines.push('q');
    lines.push(`${shapePdfOps}\nW* n`);
    const pts = solutionNodeIds.map((id) => nodes[id]);
    const d = pointsToSmoothSVGPath(pts, subsample, tension);
    lines.push(`0.94 0.22 0.18 RG ${n(Math.max(2, pathWidth * 0.34))} w 1 J 1 j`);
    lines.push(`${svgPathToPdfOps(d)}\nS`);
    lines.push('Q');
  }

  // Exit SVG coordinate space back to upright PDF page coordinates
  lines.push('Q');

  // Upright colored IN (green) / OUT (red) badges positioned cleanly clear of silhouette & each other
  if (showMarkers && shape) {
    const { inLabel, outLabel } = computeSmartLabelPositions(maze, shape);

    const drawBadge = (info, label, fillRGB, strokeRGB) => {
      if (!info) return;
      const bx = offX + info.x * scale;
      const by = pageH - (offY + info.y * scale);
      const ax = offX + info.anchorX * scale;
      const ay = pageH - (offY + info.anchorY * scale);
      const bw = label.length * 5.4 + 10;
      const bh = 13.5;
      const rx = Math.max(8, Math.min(pageW - bw - 8, bx - bw * 0.5));
      const ry = Math.max(29, Math.min(pageH - bh - 36, by - bh * 0.5));

      lines.push('q');
      if (info.needsLeader) {
        lines.push(`${strokeRGB} RG 1.1 w [ 2.5 2 ] 0 d ${n(rx + bw * 0.5)} ${n(ry + bh * 0.5)} m ${n(ax)} ${n(ay)} l S [] 0 d`);
      }
      lines.push(`${fillRGB} rg ${strokeRGB} RG 0.7 w ${n(rx)} ${n(ry)} ${n(bw)} ${n(bh)} re B`);
      lines.push('1 g');
      lines.push(`BT /F2 7.8 Tf ${n(rx + 5)} ${n(ry + 3.8)} Td (${pdfEscapeText(label)}) Tj ET`);
      lines.push('Q');
    };

    drawBadge(inLabel, options.inLabelText || 'IN', '0.09 0.64 0.29', '0.08 0.50 0.24');
    drawBadge(outLabel, options.outLabelText || 'OUT', '0.86 0.15 0.15', '0.72 0.11 0.11');
  }

  return lines.join('\n');
}

/**
 * Compress bytes with standard RFC 1950 zlib (/Filter /FlateDecode in PDF 1.4).
 * Falls back gracefully to uncompressed if CompressionStream is unavailable.
 */
async function compressFlate(rawBytes) {
  if (typeof CompressionStream === 'undefined') {
    return { bytes: rawBytes, compressed: false };
  }
  try {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    writer.write(rawBytes);
    writer.close();
    const out = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    return { bytes: out, compressed: true };
  } catch {
    return { bytes: rawBytes, compressed: false };
  }
}

/**
 * Assemble a valid binary PDF 1.4 Uint8Array from an array of page content streams.
 */
async function assemblePDF(pageStreams, pageW, pageH) {
  const encoder = new TextEncoder();
  const chunks = [];
  let byteOffset = 0;

  function pushRawBytes(u8) {
    chunks.push(u8);
    byteOffset += u8.length;
  }

  function pushStr(s) {
    pushRawBytes(encoder.encode(s));
  }

  // Standard PDF 1.4 binary header
  pushStr('%PDF-1.4\n');
  pushRawBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const numPages = pageStreams.length;
  const totalObjs = 4 + numPages * 2;
  const offsets = new Array(totalObjs + 1).fill(0);

  function writeObj(id, bodyStr) {
    offsets[id] = byteOffset;
    pushStr(`${id} 0 obj\n${bodyStr}\nendobj\n`);
  }

  const pageKids = [];
  for (let p = 0; p < numPages; p++) pageKids.push(`${5 + p * 2} 0 R`);

  writeObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  writeObj(2, `<< /Type /Pages /Kids [ ${pageKids.join(' ')} ] /Count ${numPages} >>`);
  writeObj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  writeObj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  for (let p = 0; p < numPages; p++) {
    const pageId = 5 + p * 2;
    const contentId = 6 + p * 2;
    const rawBytes = encoder.encode(pageStreams[p]);
    const { bytes: streamBytes, compressed } = await compressFlate(rawBytes);

    writeObj(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${n(pageW)} ${n(pageH)} ] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`
    );

    offsets[contentId] = byteOffset;
    const filterPart = compressed ? '/Filter /FlateDecode ' : '';
    pushStr(`${contentId} 0 obj\n<< ${filterPart}/Length ${streamBytes.length} >>\nstream\n`);
    pushRawBytes(streamBytes);
    pushStr('\nendstream\nendobj\n');
  }

  // Exact xref table
  const xrefOffset = byteOffset;
  pushStr(`xref\n0 ${totalObjs + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjs; id++) {
    const offStr = String(offsets[id]).padStart(10, '0');
    pushStr(`${offStr} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  // Concatenate into single Uint8Array
  const result = new Uint8Array(byteOffset);
  let pos = 0;
  for (let i = 0; i < chunks.length; i++) {
    result.set(chunks[i], pos);
    pos += chunks[i].length;
  }
  return result;
}

/**
 * Generate a complete compressed vector PDF (Promise<Uint8Array>) for the given maze.
 * Always puts the crisp puzzle on Page 1; if `includeSolutionPage` is true, adds
 * Page 2 with the red solution path so recipients can print Page 1 without spoilers!
 */
export async function buildMazePDF(maze, shape, options = {}) {
  const {
    includeSolutionPage = true,
    seed = 42,
    algoLabel = maze.algorithm,
  } = options;

  // US Letter auto-oriented to match maze aspect ratio
  const isLandscape = maze.width >= maze.height;
  const pageW = isLandscape ? 792 : 612;
  const pageH = isLandscape ? 612 : 792;

  const shapeLabel = options.shapeLabel || (maze.shapeId || 'rectangle').replace(/^./, (c) => c.toUpperCase());
  const title = options.title || `Spaghetti Maze (${shapeLabel})`;
  const forks = maze.stats?.decisionForks != null ? ` - ${maze.stats.decisionForks} tricky forks` : '';
  const subtitle = options.subtitle || `Seed #${seed} - ${algoLabel}${forks}`;

  const pageOpts = {
    ...options,
    title,
    subtitle,
    pageW,
    pageH,
  };

  const pages = [buildPageContentStream(maze, shape, pageOpts, false)];
  if (includeSolutionPage && maze.solutionNodeIds && maze.solutionNodeIds.length >= 2) {
    pages.push(buildPageContentStream(maze, shape, pageOpts, true));
  }

  return assemblePDF(pages, pageW, pageH);
}
