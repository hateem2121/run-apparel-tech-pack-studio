import assert from 'node:assert/strict';

/** Asserts that a test value is neither null nor undefined and returns it narrowed. */
export function must<T>(value: T | null | undefined, label = 'value'): T {
  assert.ok(value !== null && value !== undefined, `Expected ${label} to be defined.`);
  return value;
}
