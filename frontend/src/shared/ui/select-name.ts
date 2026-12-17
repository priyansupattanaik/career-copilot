/** Purpose plus the current value, so two controls with the same value stay distinct. */
export function selectAccessibleName(
  purpose: string | undefined,
  valueLabel: string | undefined,
) {
  const label = purpose?.trim();
  if (!label) return undefined;
  const value = valueLabel?.trim();
  return value ? `${label}, ${value}` : label;
}
