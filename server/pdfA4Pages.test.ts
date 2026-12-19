import { describe, expect, it } from "vitest";
import { A4_HEIGHT_MM, A4_WIDTH_MM, a4SliceRanges } from "@/utils/pdfA4Pages";
// UIX-07 (Phase E Batch 10). Pure geometry only, synthetic sizes.
const pageHeight = (width: number) => (width * A4_HEIGHT_MM) / A4_WIDTH_MM;
function expectCovering(width: number, height: number, slices: ReturnType<typeof a4SliceRanges>) {
  expect(slices[0].sy).toBe(0);
  for (let i = 1; i < slices.length; i += 1) expect(slices[i].sy).toBe(slices[i - 1].sy + slices[i - 1].sh);
  const last = slices[slices.length - 1];
  expect(last.sy + last.sh).toBe(height);
  for (const slice of slices) {
    expect(slice.sh).toBeGreaterThan(0);
    // Nothing is squeezed: every crop fits one A4 page at the canvas' own scale.
    expect(slice.dy + slice.sh).toBeLessThanOrEqual(pageHeight(width) + 4);
  }
}
describe("UIX-07 A4 slicing", () => {
  it("keeps a page that already fits A4 as exactly one unscaled page", () => {
    const slices = a4SliceRanges({ width: 1350, height: 1909 });
    expect(slices).toEqual([{ sy: 0, sh: 1909, dy: 0 }]);
  });
  it("splits the audited 794x3126 long stock page into 3 proportional A4 pages instead of clamping to 297mm", () => {
    const width = 794 * 1.7, height = 3126 * 1.7;
    const slices = a4SliceRanges({ width, height });
    expect(slices).toHaveLength(Math.ceil(height / pageHeight(width)));
    expect(slices).toHaveLength(3);
    expectCovering(width, height, slices);
  });
  it("prefers row boundaries and pads continuation pages without exceeding A4", () => {
    const width = 1000, height = 4000, rows = Array.from({ length: 39 }, (_, i) => 100 * (i + 1));
    const slices = a4SliceRanges({ width, height, breakpoints: rows, topPad: 60, bottomPad: 40 });
    expectCovering(width, height, slices);
    for (const slice of slices.slice(0, -1)) expect(rows).toContain(slice.sy + slice.sh);
    expect(slices.slice(1).every((slice) => slice.dy === 60)).toBe(true);
  });
  it("falls back to a hard cut when one row is taller than a page", () => {
    const width = 1000, height = 5000;
    const slices = a4SliceRanges({ width, height, breakpoints: [4900] });
    expectCovering(width, height, slices);
    expect(slices.length).toBeGreaterThanOrEqual(4);
  });
  it("returns nothing for an empty canvas", () => {
    expect(a4SliceRanges({ width: 0, height: 100 })).toEqual([]);
    expect(a4SliceRanges({ width: 100, height: 0 })).toEqual([]);
  });
});
