import { useRef, useState } from 'react';
import { Plus, Trash2, Upload } from 'lucide-react';
import { MAX_U3M_BYTES, parseU3mJson, readU3mFromPackage } from '../../../domain/threeDEngine';
import { THREE_D_SOFTWARE_LABELS, type ThreeDLink } from '../../../domain/threeDSchemas';
import type { MaterialSpec, TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { TextField } from '../../components/TextField';
import { SAMPLES_STEP } from '../../copy/terms';
import { addThreeDLink, removeThreeDLink, updateThreeDLink } from './sampleChanges';

export type ThreeDSectionProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
};

const MAX_PACKAGE_BYTES = 250 * 1024 * 1024;
const NON_FABRIC: ReadonlySet<MaterialSpec['materialType']> = new Set([
  'hardware_metal_plastic',
  'packaging_material',
  'thread_yarn',
]);

const PURPOSE_LABELS: Record<ThreeDLink['purpose'], string> = {
  style_file: 'Style file',
  avatar: 'Avatar or fit model',
  virtual_sample: 'Virtual sample',
  render: 'Render or turntable',
  other: 'Other',
};

const now = () => new Date().toISOString();

export function ThreeDSection({ project, isReadOnly, actorId, onChange }: ThreeDSectionProps) {
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const fabrics = (project.materials ?? []).filter(m => !NON_FABRIC.has(m.materialType));
  const links = project.threeDLinks ?? [];

  const updateMaterial = (id: string, patch: Partial<MaterialSpec>) =>
    onChange({
      ...project,
      materials: (project.materials ?? []).map(m => (m.id === id ? { ...m, ...patch } : m)),
      updatedAt: now(),
    });

  const importU3m = async (material: MaterialSpec, file: File | undefined) => {
    if (!file) return;
    try {
      const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
      const isPackage = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
      if (file.size > (isPackage ? MAX_PACKAGE_BYTES : MAX_U3M_BYTES)) {
        setMessage({
          tone: 'error',
          text: `${file.name} is too large to read here (${Math.round(file.size / 1024 / 1024)} MB).`,
        });
        return;
      }
      const text = isPackage
        ? await readU3mFromPackage(new Uint8Array(await file.arrayBuffer()))
        : await file.text();
      const parsed = parseU3mJson(text);
      if (!parsed.ok) {
        setMessage({ tone: 'error', text: parsed.error });
        return;
      }
      updateMaterial(material.id, {
        threeDMaterial: {
          ...parsed.material,
          fileName: file.name.slice(0, 180),
          importedAt: now(),
          importedByUserId: actorId,
        },
      });
      setMessage({
        tone: 'ok',
        text: `Linked ${parsed.material.name} to ${material.materialCode}. Save the pack to keep it.`,
      });
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'The file could not be read.',
      });
    }
  };

  return (
    <section
      aria-labelledby="samples-3d-title"
      data-testid="three-d-panel"
      className="flex flex-col gap-5 rounded-card bg-surface p-5 sm:p-6"
    >
      <div className="flex flex-col gap-1">
        <h3 id="samples-3d-title" className="text-body font-bold">
          {SAMPLES_STEP.threeDTitle}
        </h3>
        <p className="text-[15px] text-muted">{SAMPLES_STEP.threeDHelp}</p>
      </div>

      <div role="status" aria-live="polite">
        {message && (
          <p
            className={`rounded-card bg-wash p-3 text-[15px] ${
              message.tone === 'ok' ? 'text-text' : 'text-danger'
            }`}
          >
            {message.text}
          </p>
        )}
      </div>

      {/* Fabric U3M files */}
      <div className="flex flex-col gap-3">
        <h4 className="text-[15px] font-bold text-text">{SAMPLES_STEP.fabricThreeDTitle}</h4>
        {fabrics.length === 0 ? (
          <p className="text-[15px] text-muted">{SAMPLES_STEP.noFabricsForThreeD}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {fabrics.map(material => (
              <FabricU3mCard
                key={material.id}
                material={material}
                isReadOnly={isReadOnly}
                onImport={file => importU3m(material, file)}
                onUnlink={() => updateMaterial(material.id, { threeDMaterial: undefined })}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Style 3D files */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[15px] font-bold text-text">
            {SAMPLES_STEP.styleThreeDTitle} ({links.length})
          </h4>
          {!isReadOnly && (
            <Button
              isDisabled={links.length >= 40}
              onPress={() => onChange(addThreeDLink(project, now()).project)}
            >
              <Plus className="size-4" aria-hidden />
              {SAMPLES_STEP.addThreeDFile}
            </Button>
          )}
        </div>

        {links.length === 0 ? (
          <p className="text-[15px] text-muted">{SAMPLES_STEP.noThreeDFiles}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {links.map((link, index) => (
              <li key={link.id} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <SelectWithCustom
                    label="Software"
                    options={Object.entries(THREE_D_SOFTWARE_LABELS).map(([id, label]) => ({ id, label }))}
                    customOptionId="other"
                    selectedKey={link.software}
                    customValue={link.customSoftwareLabel ?? ''}
                    customFieldLabel="Which 3D software?"
                    customPlaceholder="e.g. Marvelous Designer"
                    isDisabled={isReadOnly}
                    onSelectChange={key =>
                      onChange(
                        updateThreeDLink(project, link.id, { software: key as ThreeDLink['software'] }, now()),
                      )
                    }
                    onCustomChange={customSoftwareLabel =>
                      onChange(updateThreeDLink(project, link.id, { customSoftwareLabel }, now()))
                    }
                  />

                  <SelectWithCustom
                    label="Used for"
                    options={Object.entries(PURPOSE_LABELS).map(([id, label]) => ({ id, label }))}
                    customOptionId="other"
                    selectedKey={link.purpose}
                    customValue={link.customPurposeLabel ?? ''}
                    customFieldLabel="What is this 3D file used for?"
                    customPlaceholder="e.g. Retail AR preview"
                    isDisabled={isReadOnly}
                    onSelectChange={key =>
                      onChange(
                        updateThreeDLink(project, link.id, { purpose: key as ThreeDLink['purpose'] }, now()),
                      )
                    }
                    onCustomChange={customPurposeLabel =>
                      onChange(updateThreeDLink(project, link.id, { customPurposeLabel }, now()))
                    }
                  />

                  <TextField
                    label="File name"
                    placeholder="JKT404_v3.zprj"
                    value={link.fileName}
                    isReadOnly={isReadOnly}
                    onChange={fileName =>
                      onChange(updateThreeDLink(project, link.id, { fileName: fileName.slice(0, 180) }, now()))
                    }
                  />

                  <TextField
                    label="Where it is kept"
                    placeholder="Shared drive folder or link"
                    value={link.location}
                    isReadOnly={isReadOnly}
                    onChange={location =>
                      onChange(updateThreeDLink(project, link.id, { location: location.slice(0, 400) }, now()))
                    }
                  />

                  <TextField
                    label="Version"
                    value={link.version}
                    isReadOnly={isReadOnly}
                    onChange={version =>
                      onChange(updateThreeDLink(project, link.id, { version: version.slice(0, 40) }, now()))
                    }
                  />

                  <TextField
                    label="Notes"
                    value={link.notes}
                    isReadOnly={isReadOnly}
                    onChange={notes =>
                      onChange(updateThreeDLink(project, link.id, { notes: notes.slice(0, 300) }, now()))
                    }
                  />
                </div>

                {!isReadOnly && (
                  <div className="flex justify-end">
                    <Button
                      variant="quiet"
                      aria-label={`Remove 3D file ${index + 1}`}
                      onPress={() => onChange(removeThreeDLink(project, link.id, now()))}
                    >
                      <Trash2 className="size-4" aria-hidden />
                      Remove
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function FabricU3mCard({
  material,
  isReadOnly,
  onImport,
  onUnlink,
}: {
  material: MaterialSpec;
  isReadOnly: boolean;
  onImport(file: File | undefined): void;
  onUnlink(): void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const linked = material.threeDMaterial;

  return (
    <li className="flex flex-col gap-3 rounded-card bg-raised p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body font-bold text-text">
          <span className="font-mono">{material.materialCode}</span> {material.materialName}
        </p>
        {!isReadOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={inputRef}
              type="file"
              accept=".u3m,.u3ma,application/json,application/zip"
              aria-label={`U3M file for ${material.materialCode}`}
              className="hidden"
              onChange={e => {
                onImport(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Button onPress={() => inputRef.current?.click()}>
              <Upload className="size-4" aria-hidden />
              {linked ? 'Replace U3M file' : 'Link U3M file'}
            </Button>
            {linked && (
              <Button variant="quiet" onPress={onUnlink}>
                Remove link
              </Button>
            )}
          </div>
        )}
      </div>

      {linked ? (
        <dl className="grid grid-cols-1 gap-3 text-[15px] sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-[13px] text-muted">U3M material</dt>
            <dd className="text-text">
              {linked.name} (U3M {linked.schemaVersion})
            </dd>
          </div>
          <div>
            <dt className="text-[13px] text-muted">Weight</dt>
            <dd className="text-text">
              {linked.weightGsm === null ? 'Not in the file' : `${linked.weightGsm} g/m²`}
              {material.weightSpec.value !== null && material.weightUnit === 'gsm'
                ? ` (spec ${material.weightSpec.value} gsm)`
                : ''}
            </dd>
          </div>
          <div>
            <dt className="text-[13px] text-muted">Thickness</dt>
            <dd className="text-text">
              {linked.thicknessMm === null ? 'Not in the file' : `${linked.thicknessMm} mm`}
            </dd>
          </div>
          <div>
            <dt className="text-[13px] text-muted">Fibres in file</dt>
            <dd className="text-text">
              {linked.composition.length === 0
                ? 'Not in the file'
                : linked.composition.map(part => `${part.percentage}% ${part.fibre}`).join(', ')}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-[15px] text-muted">No 3D material linked yet.</p>
      )}
    </li>
  );
}
