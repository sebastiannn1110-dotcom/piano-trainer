/** Visual projection only: score time and keyboard coordinates remain authoritative. */
export interface CascadePoint { readonly x: number; readonly y: number; readonly scale: number }

export function projectCascadePoint(
  x: number, y: number, strikeY: number, centerX: number, intensity: number,
): CascadePoint {
  const strength = Math.max(0, Math.min(.65, intensity));
  // Preserve the exact keyboard coordinate at contact (and classic geometry).
  if (strength === 0 || y >= strikeY) return { x, y, scale: 1 };
  const depth = Math.max(0, Math.min(1, (strikeY - y) / Math.max(1, strikeY)));
  const projectedDepth = depth / (1 + strength * (1 - depth));
  const scale = 1 - strength * projectedDepth;
  return { x: centerX + (x - centerX) * scale, y: y >= strikeY ? y : strikeY * (1 - projectedDepth), scale };
}

export interface CascadeLabelRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Pack horizontal labels without reducing text size or covering another label. */
export function placeCascadeLabel(
  centerX: number, preferredY: number, labelWidth: number, width: number, height: number,
  occupied: readonly CascadeLabelRect[],
): CascadeLabelRect | null {
  const textWidth = Math.min(width - 4, labelWidth);
  if (textWidth < 10 || height < 18) return null;
  const x = Math.max(2, Math.min(width - textWidth - 2, centerX - textWidth / 2));
  const offsets = [0, -19, 19, -38, 38, -57, 57, -76, 76];
  for (const offset of offsets) {
    const y = Math.max(1, Math.min(height - 19, preferredY + offset));
    const candidate = { x, y, width: textWidth, height: 18 };
    if (occupied.every(other => candidate.x + candidate.width + 2 <= other.x ||
      other.x + other.width + 2 <= candidate.x || candidate.y + candidate.height + 1 <= other.y ||
      other.y + other.height + 1 <= candidate.y)) return candidate;
  }
  return null;
}
