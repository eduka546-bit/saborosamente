/**
 * Read-only reconciliation. No Pedidos10 requests, credentials or writes.
 * Requires explicitly reviewed target inventory (one row per channel + option).
 */
export function planStockSync(snapshot, targets) {
  const channels = new Set(['avulso','combo-5-9','combo-10-19','combo-20+']);
  const key = (code, weight) => code + ':' + weight;
  const indexed = new Map();
  const review = [];
  const actions = [];
  for (const row of snapshot) {
    const k = key(row.codigo, row.gramatura);
    if (indexed.has(k)) indexed.set(k, null);
    else indexed.set(k, row);
  }
  const targetIds = new Map();
  for (const t of targets) {
    const id = String(t.optionId ?? '');
    targetIds.set(id, (targetIds.get(id) ?? 0) + 1);
  }
  const covered = new Set();
  for (const t of targets) {
    const k = key(t.codigo, t.gramatura);
    const row = indexed.get(k);
    const id = String(t.optionId ?? '');
    if (!t.reviewed || !/^\d+$/.test(id) || targetIds.get(id) !== 1 ||
        !channels.has(t.channel) || !/^((TD)|(SO)|(CO))\d{2}$/.test(t.codigo) ||
        !row || !['DISPONIVEL','INDISPONIVEL'].includes(row.disponibilidade_desejada) ||
        typeof t.active !== 'boolean') {
      review.push({target:t, reason:'UNVERIFIED_OR_AMBIGUOUS'});
      continue;
    }
    covered.add(k);
    const desired = row.disponibilidade_desejada === 'DISPONIVEL';
    if (desired !== t.active) actions.push({
      codigo:t.codigo, gramatura:t.gramatura, channel:t.channel,
      optionId:id, current:t.active, desired, quantity:row.quantidade
    });
  }
  for (const [k,row] of indexed) if (!covered.has(k)) review.push({
    key:k, reason:row ? 'NO_REVIEWED_TARGET' : 'DUPLICATE_SOURCE'
  });
  return {mode:'dry-run', actions, review, canApply:false};
}
