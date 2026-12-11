export function formatStatistic(value: number | null, locale: string) {
  if (value === null) return '—'
  return new Intl.NumberFormat(locale, {
    maximumSignificantDigits: 6,
    notation: value !== 0 && (Math.abs(value) < 0.0001 || Math.abs(value) >= 1e9) ? 'scientific' : 'standard',
    useGrouping: false,
  }).format(value)
}
