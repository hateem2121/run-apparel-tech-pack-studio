import { resolveFibre } from './fibreNames';
import type { MaterialSpec, TechPackProject } from './schemas';
import type { ThreeDMaterial } from './threeDSchemas';

export const MAX_U3M_BYTES = 50 * 1024 * 1024;

export type U3mParseResult =
  | { ok: true; material: Omit<ThreeDMaterial, 'importedAt' | 'importedByUserId' | 'fileName'> }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads the parts of a U3M 1.0 or 1.1 description the studio uses. Unknown fields are ignored. */
export function parseU3mJson(text: string): U3mParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This is not a U3M file (the material description is not valid JSON).' };
  }
  if (!isRecord(data) || (data.schema !== '1.0' && data.schema !== '1.1') || !isRecord(data.material)) {
    return { ok: false, error: 'This is not a U3M 1.0 or 1.1 material description.' };
  }
  const material = data.material;
  const name = typeof material.name === 'string' ? material.name.trim().slice(0, 140) : '';
  if (!name) return { ok: false, error: 'The U3M material has no name.' };
  const physics = isRecord(material.physics) ? material.physics : {};
  const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
  const parts =
    isRecord(physics.composition) && Array.isArray(physics.composition.parts) ? physics.composition.parts : [];
  const composition = parts
    .filter(isRecord)
    .map((part) => ({
      fibre: String(part.type ?? 'unknown').slice(0, 60),
      percentage: Math.round((number(part.ratio) ?? 0) * 1000) / 10,
    }))
    .filter((part) => part.percentage > 0);
  return {
    ok: true,
    material: {
      name,
      u3mId: typeof material.id === 'string' ? material.id.slice(0, 60) : '',
      schemaVersion: data.schema,
      weightGsm: number(physics.weight),
      thicknessMm: number(physics.thickness),
      composition,
    },
  };
}

/** Reads a decompressed stream and stops as soon as it passes the size cap (no zip bombs). */
async function readCapped(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_U3M_BYTES) {
      await reader.cancel();
      throw new Error('The material description in this package is too large.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/**
 * Opens a U3M package (.u3ma, a zip) and returns the text of its .u3m description. Only stored and
 * deflate entries are read, with a size cap, using the platform's own decompressor (no new dependency).
 */
export async function readU3mFromPackage(bytes: Uint8Array): Promise<string> {
  try {
    return await readPackage(bytes);
  } catch (error) {
    if (error instanceof RangeError) throw new Error('This U3M package is damaged or not a zip file.');
    throw error;
  }
}

async function readPackage(bytes: Uint8Array): Promise<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 65_557); index--) {
    if (view.getUint32(index, true) === 0x06054b50) {
      end = index;
      break;
    }
  }
  if (end < 0) throw new Error('This U3M package is not a readable zip file.');
  const entries = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  for (let entry = 0; entry < entries; entry++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
    if (!/\.u3m$/i.test(name)) continue;
    if (size > MAX_U3M_BYTES || compressedSize > MAX_U3M_BYTES)
      throw new Error('The material description in this package is too large.');
    if (view.getUint32(localOffset, true) !== 0x04034b50)
      throw new Error('This U3M package is damaged or not a zip file.');
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.slice(start, start + compressedSize);
    if (method === 0) return new TextDecoder().decode(data);
    if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new TextDecoder().decode(await readCapped(stream));
    }
    throw new Error('This U3M package uses a compression the studio cannot read.');
  }
  throw new Error('This package has no .u3m material description.');
}

/**
 * Who imported a 3D fabric file and when is stamped by the server: a new or replaced file gets this
 * save's account and time; an unchanged one keeps the stored stamp.
 */
export function stampThreeDImportsOnSave<T extends Pick<MaterialSpec, 'id' | 'threeDMaterial'>>(
  existingMaterials: readonly Pick<MaterialSpec, 'id' | 'threeDMaterial'>[] | undefined,
  incomingMaterials: readonly T[],
  actorUserId: string,
  nowIso: string,
): T[] {
  const stored = new Map((existingMaterials ?? []).map((material) => [material.id, material.threeDMaterial]));
  return incomingMaterials.map((material) => {
    const linked = material.threeDMaterial;
    if (!linked) return material;
    const before = stored.get(material.id);
    const same =
      before &&
      before.u3mId === linked.u3mId &&
      before.name === linked.name &&
      before.fileName === linked.fileName &&
      before.weightGsm === linked.weightGsm &&
      before.thicknessMm === linked.thicknessMm &&
      JSON.stringify(before.composition) === JSON.stringify(linked.composition);
    return {
      ...material,
      threeDMaterial: same
        ? { ...linked, importedAt: before.importedAt, importedByUserId: before.importedByUserId }
        : { ...linked, importedAt: nowIso, importedByUserId: actorUserId },
    };
  });
}

export interface ThreeDFinding {
  id: string;
  ruleId: '3DM-001' | '3DM-002';
  severity: 'warning' | 'info';
  category: 'material_composition_error';
  section: 'materials';
  entityId: string;
  title: string;
  detail: string;
  remediationHint: string;
}

/** Compares a linked 3D fabric with the material spec: weight within 5%, and the same fibres. */
export function threeDFindings(project: Pick<TechPackProject, 'materials'>): ThreeDFinding[] {
  const findings: ThreeDFinding[] = [];
  for (const material of project.materials ?? []) {
    const linked = (material as MaterialSpec).threeDMaterial;
    if (!linked) continue;
    const spec = material.weightSpec.value;
    if (
      linked.weightGsm !== null &&
      spec !== null &&
      material.weightUnit === 'gsm' &&
      spec > 0 &&
      Math.abs(linked.weightGsm - spec) / spec > 0.05
    ) {
      findings.push({
        id: `3dm1_${material.id}`,
        ruleId: '3DM-001',
        severity: 'warning',
        category: 'material_composition_error',
        section: 'materials',
        entityId: material.id,
        title: `3D fabric weight differs from the spec: ${material.materialCode}`,
        detail: `The U3M file says ${linked.weightGsm} g/m²; the material spec says ${spec} gsm. A virtual sample with the wrong weight drapes differently.`,
        remediationHint: 'Use the U3M scan of the approved fabric, or correct the spec.',
      });
    }
    const specFibres = new Set(
      material.compositionFibers.map((fiber) => resolveFibre(fiber.fiberName)?.id ?? fiber.fiberName.toLowerCase()),
    );
    const fileFibres = new Set(
      linked.composition.map((part) => resolveFibre(part.fibre)?.id ?? part.fibre.toLowerCase()),
    );
    if (specFibres.size > 0 && fileFibres.size > 0 && [...fileFibres].some((fibre) => !specFibres.has(fibre))) {
      findings.push({
        id: `3dm2_${material.id}`,
        ruleId: '3DM-002',
        severity: 'info',
        category: 'material_composition_error',
        section: 'materials',
        entityId: material.id,
        title: `3D fabric fibres differ from the spec: ${material.materialCode}`,
        detail: `U3M: ${linked.composition.map((part) => `${part.percentage}% ${part.fibre}`).join(', ')}.`,
        remediationHint: 'Check that the 3D file belongs to this fabric.',
      });
    }
  }
  return findings;
}
