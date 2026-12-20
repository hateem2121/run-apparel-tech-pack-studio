import type { PointOfMeasure, TechPackProject } from './schemas';

export function isInvalidDimension(
  measurement: Pick<PointOfMeasure, 'allowNegativeValues'>,
  value: number | null,
): boolean {
  return value !== null && (!Number.isFinite(value) || (!measurement.allowNegativeValues && value <= 0));
}

export function invalidProjectDimensions(project: TechPackProject) {
  return project.pointsOfMeasure.flatMap((measurement) => {
    const sizes = Object.entries(measurement.gradedValues)
      .filter(
        ([size, cell]) =>
          size !== project.sizeSystem.sizes.find((entry) => entry.isBaseSize)?.code &&
          isInvalidDimension(measurement, cell.value),
      )
      .map(([size]) => size);
    if (isInvalidDimension(measurement, measurement.baseSizeValue.value)) sizes.unshift('base size');
    return sizes.map((size) => ({ measurement, size }));
  });
}

export function requireValidProjectDimensions(project: TechPackProject): void {
  const invalid = invalidProjectDimensions(project)[0];
  if (invalid) {
    throw new Error(
      `${invalid.measurement.name} (${invalid.measurement.pomCode}, ${invalid.size}) must be greater than zero. Correct that measurement first.`,
    );
  }
}
