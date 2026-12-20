import type { PointOfMeasure } from './schemas';

export const MEASUREMENTS_PER_PAGE = 50;

export function filterMeasurements(rows: PointOfMeasure[], query: string) {
  const search = query.trim().toLowerCase();
  if (!search) return rows;
  return rows.filter(
    (row) =>
      row.pomCode.toLowerCase().includes(search) ||
      row.name.toLowerCase().includes(search) ||
      row.measurementMethod.toLowerCase().includes(search),
  );
}
