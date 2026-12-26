/**
 * UIX-07: place a rendered page canvas into a jsPDF A4 document at its natural
 * aspect ratio. A canvas taller than one A4 page is split into several
 * proportional A4 crops (preferring row boundaries) instead of being squeezed
 * into 297mm. A canvas that already fits produces exactly one page, as before.
 */
export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;

export type A4Slice = { sy: number; sh: number; dy: number };

/**
 * Pure: canvas-pixel crop ranges for one rendered page.
 * - pageHeight: canvas px that equal 297mm at this canvas width.
 * - topPad / bottomPad: canvas px kept blank on continuation pages / above a cut.
 * - breakpoints: preferred cut positions (row bottoms) in canvas px.
 * Every slice satisfies dy + sh <= pageHeight (+tolerance), so nothing is scaled.
 */
export function a4SliceRanges(input: {
  width: number;
  height: number;
  topPad?: number;
  bottomPad?: number;
  breakpoints?: number[];
  tolerance?: number;
}): A4Slice[] {
  const { width, height } = input;
  if (!(width > 0) || !(height > 0)) return [];
  const pageHeight = (width * A4_HEIGHT_MM) / A4_WIDTH_MM;
  const tolerance = input.tolerance ?? 4;
  const topPad = Math.max(0, Math.min(input.topPad ?? 0, pageHeight / 4));
  const bottomPad = Math.max(0, Math.min(input.bottomPad ?? 0, pageHeight / 4));
  const points = Array.from(new Set((input.breakpoints || []).filter((p) => Number.isFinite(p) && p > 0 && p < height).map((p) => Math.round(p)))).sort((a, b) => a - b);
  const slices: A4Slice[] = [];
  let sy = 0;
  while (sy < height) {
    const dy = slices.length === 0 ? 0 : topPad;
    const room = pageHeight - dy;
    if (height - sy <= room + tolerance) {
      slices.push({ sy, sh: height - sy, dy });
      break;
    }
    const limit = sy + room - bottomPad;
    const minimum = sy + (room - bottomPad) * 0.3;
    let cut = Math.floor(limit);
    for (let i = points.length - 1; i >= 0; i -= 1) {
      if (points[i] <= limit && points[i] > minimum) { cut = points[i]; break; }
      if (points[i] <= minimum) break;
    }
    if (cut <= sy) cut = Math.floor(sy + room);
    slices.push({ sy, sh: cut - sy, dy });
    sy = cut;
  }
  return slices;
}

/** Row bottoms of a rendered `.page`, converted to canvas px. */
export function measurePageBreakpoints(page: HTMLElement, canvasHeight: number): number[] {
  const box = page.getBoundingClientRect();
  if (!(box.height > 0)) return [];
  const scale = canvasHeight / box.height;
  return Array.from(page.querySelectorAll<HTMLElement>("tr, h2, .summary, .notice, .section"))
    .map((el) => (el.getBoundingClientRect().bottom - box.top) * scale)
    .filter((p) => p > 0);
}

type PdfLike = {
  addPage: (format: "a4", orientation: "portrait") => unknown;
  addImage: (data: string, format: string, x: number, y: number, w: number, h: number, alias: undefined, compression: "FAST") => unknown;
};

/**
 * Adds one rendered page canvas to the PDF as one or more A4 pages.
 * `startOnNewPage` is false only for the very first page of the document.
 * Returns the number of PDF pages added.
 */
export function addCanvasAsA4Pages(pdf: PdfLike, canvas: HTMLCanvasElement, options: {
  startOnNewPage: boolean;
  breakpoints?: number[];
  topPadPx?: number;
  bottomPadPx?: number;
  quality?: number;
  createCanvas?: () => HTMLCanvasElement;
}): number {
  const slices = a4SliceRanges({
    width: canvas.width,
    height: canvas.height,
    topPad: options.topPadPx,
    bottomPad: options.bottomPadPx,
    breakpoints: options.breakpoints,
  });
  const mmPerPx = A4_WIDTH_MM / canvas.width;
  const quality = options.quality ?? 0.94;
  slices.forEach((slice, index) => {
    if (index > 0 || options.startOnNewPage) pdf.addPage("a4", "portrait");
    let data: string;
    let part: HTMLCanvasElement | undefined;
    try {
      if (slices.length === 1) {
        data = canvas.toDataURL("image/jpeg", quality);
      } else {
        part = options.createCanvas ? options.createCanvas() : document.createElement("canvas");
        part.width = canvas.width;
        part.height = slice.sh;
        const context = part.getContext("2d");
        if (!context) throw new Error("PDF_PAGE_SLICE_UNAVAILABLE");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, part.width, part.height);
        context.drawImage(canvas, 0, slice.sy, canvas.width, slice.sh, 0, 0, canvas.width, slice.sh);
        data = part.toDataURL("image/jpeg", quality);
      }
      pdf.addImage(data, "JPEG", 0, slice.dy * mmPerPx, A4_WIDTH_MM, slice.sh * mmPerPx, undefined, "FAST");
    } finally {
      if (part) { part.width = 0; part.height = 0; }
    }
  });
  return slices.length;
}
