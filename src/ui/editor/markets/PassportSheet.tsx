import type { TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { Sheet } from '../../components/Sheet';
import { TextField } from '../../components/TextField';
import { MARKETS_STEP } from '../../copy/terms';
import { patchProfile, readProfile } from './marketChanges';

const now = () => new Date().toISOString();
const digitsOnly = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max);

export function PassportSheet({
  project,
  isOpen,
  isReadOnly,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  isOpen: boolean;
  isReadOnly: boolean;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const profile = readProfile(project);
  const ids = profile.passportIdentifiers ?? {
    uniqueProductIdentifier: '',
    gtin: '',
    commodityCode: '',
    manufacturerOperatorId: '',
    importerName: '',
    importerEori: '',
  };
  const patchIds = (patch: Partial<typeof ids>) => {
    if (!isOpen) return;
    onChange(patchProfile(project, (p) => ({ ...p, passportIdentifiers: { ...ids, ...patch } }), now()));
  };

  return (
    <Sheet
      title="EU product passport codes"
      width="wide"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Unique product ID"
              placeholder={project.style.styleCode}
              value={ids.uniqueProductIdentifier}
              maxLength={80}
              isReadOnly={isReadOnly}
              onChange={(uniqueProductIdentifier) => patchIds({ uniqueProductIdentifier })}
            />
            <TextField
              label="GTIN barcode (8–14 digits)"
              inputMode="numeric"
              value={ids.gtin}
              maxLength={14}
              isReadOnly={isReadOnly}
              onChange={(val) => patchIds({ gtin: digitsOnly(val, 14) })}
            />
            <TextField
              label="HS or TARIC code"
              inputMode="numeric"
              value={ids.commodityCode}
              maxLength={10}
              isReadOnly={isReadOnly}
              onChange={(val) => patchIds({ commodityCode: digitsOnly(val, 10) })}
            />
            <TextField
              label="Manufacturer operator ID"
              value={ids.manufacturerOperatorId}
              maxLength={40}
              isReadOnly={isReadOnly}
              onChange={(manufacturerOperatorId) => patchIds({ manufacturerOperatorId })}
            />
            <TextField
              label="EU importer name"
              value={ids.importerName}
              maxLength={140}
              isReadOnly={isReadOnly}
              onChange={(importerName) => patchIds({ importerName })}
            />
            <TextField
              label="EU importer EORI number"
              value={ids.importerEori}
              maxLength={17}
              isReadOnly={isReadOnly}
              onChange={(val) => patchIds({ importerEori: val.toUpperCase() })}
            />
          </div>

          <div className="flex justify-end">
            <Button variant="primary" onPress={close}>
              {MARKETS_STEP.done}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
