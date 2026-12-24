// A plant's pot label (SPEC §5.5): a QR code of `<origin>/p/<id>` drawn as SVG, the plant's name under it. Drawn on
// the server, so the page loads nothing from another origin and a printed sheet needs no script.
import qrcode from "qrcode-generator";

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/** The link a label opens: the plant's card in the app. */
export function labelUrl(origin: string, plantId: string): string {
  return `${origin.replace(/\/+$/, "")}/p/${encodeURIComponent(plantId)}`;
}

/** The QR code's dark modules as one SVG path, one unit per module, with a quiet zone of `margin` modules. */
export function qrPath(text: string, margin = 4): { size: number; d: string } {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  }
  return { size: n + 2 * margin, d };
}

/** The label: the QR code on white, the plant's name and room under it, ready to print (about 4 cm wide). */
export function labelSvg(url: string, nom: string, piece = ""): string {
  const { size, d } = qrPath(url);
  const h = size + 9;
  const name = esc(nom.slice(0, 40));
  const room = esc(piece.slice(0, 40));
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${h}" width="40mm" height="${(40 * h) / size}mm" role="img" aria-label="Étiquette de ${name}">` +
    `<rect width="${size}" height="${h}" fill="#fff"/>` +
    `<path d="${d}" fill="#15241b" shape-rendering="crispEdges"/>` +
    `<text x="${size / 2}" y="${size + 3.2}" text-anchor="middle" font-family="Georgia,serif" font-size="3.4" fill="#15241b">${name}</text>` +
    (room ? `<text x="${size / 2}" y="${size + 7}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="2.4" fill="#566a5d">${room}</text>` : "") +
    `</svg>`
  );
}
