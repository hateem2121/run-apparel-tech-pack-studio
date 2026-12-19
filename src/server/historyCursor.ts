export function encodeHistoryCursor(timestamp: string, id: string): string {
  return Buffer.from(JSON.stringify([timestamp, id])).toString('base64url');
}

export function decodeHistoryCursor(value?: string): [string, string] | undefined {
  if (value === undefined) return undefined;
  const invalidCursor = () => new Error('Couldn’t find the next page. Refresh the list and try again.');
  if (value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) throw invalidCursor();
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }
  if (
    !Array.isArray(decoded) ||
    decoded.length !== 2 ||
    typeof decoded[0] !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(decoded[0]) ||
    !Number.isFinite(Date.parse(decoded[0])) ||
    typeof decoded[1] !== 'string' ||
    !decoded[1]
  ) {
    throw invalidCursor();
  }
  return [decoded[0], decoded[1]];
}
