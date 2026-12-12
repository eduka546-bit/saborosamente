// Pure, stock-capped recommendation. No database or checkout side effects.
export function distribuirComboSugerido(
  candidates: ReadonlyArray<{ id: string; stock: number | null }>,
  quantity: number,
) {
  const allocation = new Map<string, number>();
  if (![5, 10, 20].includes(quantity)) return { allocation, remaining: 0 };
  const unique = new Map<string, number>();
  for (const c of candidates) {
    if (!c.id || c.stock === null || !Number.isInteger(c.stock) || c.stock <= 0) continue;
    unique.set(c.id, Math.min(unique.get(c.id) ?? c.stock, c.stock));
  }
  let remaining = quantity;
  while (remaining > 0) {
    let added = false;
    for (const [id, stock] of unique) {
      if (remaining === 0) break;
      const current = allocation.get(id) ?? 0;
      if (current >= stock) continue;
      allocation.set(id, current + 1);
      remaining--;
      added = true;
    }
    if (!added) break;
  }
  return { allocation, remaining };
}
