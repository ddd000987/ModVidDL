const byteUnits = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'];

export function formatBytes(value: number, locale: string, speed = false): string {
  const unit = Math.min(Math.floor(Math.log10(Math.max(value, 1)) / 3), byteUnits.length - 1);
  const unitName = byteUnits[unit] + (speed ? '-per-second' : '');
  return new Intl.NumberFormat(locale, { style: 'unit', unit: unitName, maximumFractionDigits: 1 })
    .format(value / 1000 ** unit);
}

export function formatEta(seconds: number, locale: string): string {
  const total = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(total / 60);
  const hours = Math.floor(minutes / 60);
  const format = (value: number, unit: string) =>
    new Intl.NumberFormat(locale, { style: 'unit', unit }).format(value);
  if (hours) return [format(hours, 'hour'), format(minutes % 60, 'minute')].join(' ');
  if (minutes) return [format(minutes, 'minute'), format(total % 60, 'second')].join(' ');
  return format(total, 'second');
}

export function formatPercent(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(value / 100);
}

export function videoLabel(height: number, fps?: number): string {
  return `${height}p${fps && fps > 30 ? Math.round(fps) : ''}`;
}
