/** The headline's size step: a long title gets smaller type rather than half a screen of it. */
export function headlineSize(title: string): "short" | "medium" | "long" {
  const length = title.trim().length;
  return length <= 32 ? "short" : length <= 64 ? "medium" : "long";
}
