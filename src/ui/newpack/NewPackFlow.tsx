import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Button as AriaButton, Disclosure, DisclosurePanel, Heading, type Key } from 'react-aria-components';
import { PRODUCT_CATEGORY_CATALOG } from '../../domain/categories';
import type { MeasurementUnit, ProductCategoryId } from '../../domain/schemas';
import { REUSABLE_COMPONENT_BLOCK_LIBRARY } from '../../domain/templateComponentsAndPoms';
import type { ProductTemplateBlueprint } from '../../domain/templateSchemas';
import type { CreateProjectInput, InstantiateProjectFromTemplateInput } from '../../services/contracts';
import { GarmentPicture } from '../art/garments';
import { Button } from '../components/Button';
import { type Choice, ChoiceCards } from '../components/ChoiceCards';
import { ResponsiveDialog } from '../components/ResponsiveDialog';
import { Select, SelectItem } from '../components/Select';
import { type FlowStep, StepFlow } from '../components/StepFlow';
import { TextField } from '../components/TextField';
import { KIND_HELP, KIND_NAMES, NEW_PACK } from '../copy/terms';

export type NewPackTemplateSelection = {
  template: ProductTemplateBlueprint;
  activeComponentIds: string[];
};

export type NewPackFlowProps = {
  isOpen: boolean;
  onClose(): void;
  /** Creates the pack and opens it; throws with a message the person can read. */
  onCreate(input: CreateProjectInput): Promise<void>;
  /** Creates a pack from a template and opens it; throws with a message the person can read. */
  onInstantiateFromTemplate?: (input: InstantiateProjectFromTemplateInput) => Promise<void>;
  /** When set, skips Step 1 and pre-fills the chosen template and parts. */
  templateSelection?: NewPackTemplateSelection | null;
  onOpenTemplateLibrary?: () => void;
  onImportPack?: () => void;
};

const KIND_CHOICES: Choice[] = (Object.keys(KIND_NAMES) as ProductCategoryId[]).map((id) => ({
  id,
  name: KIND_NAMES[id],
  help: KIND_HELP[id],
  picture: <GarmentPicture categoryId={id} decorative className="size-20 text-text short:size-11" />,
}));

/**
 * The new-pack flow (Plan 2, Task 7): what you are making, its name, then how
 * to start. A drawer on phones, a centred window on bigger screens. The
 * server checks the same fields as before. When opened from Templates, it
 * skips Step 1 and attaches the chosen template and parts.
 */
export function NewPackFlow({
  isOpen,
  onClose,
  onCreate,
  onInstantiateFromTemplate,
  templateSelection,
  onOpenTemplateLibrary,
  onImportPack,
}: NewPackFlowProps) {
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  const flowKey = templateSelection
    ? `tpl:${templateSelection.template.id}:${templateSelection.activeComponentIds.join(',')}`
    : 'blank';
  const steps = (close: () => void) => (
    <NewPackSteps
      key={flowKey}
      templateSelection={templateSelection ?? null}
      onCancel={close}
      onCreate={async (input) => {
        await onCreate(input);
        close();
      }}
      onInstantiateFromTemplate={
        onInstantiateFromTemplate
          ? async (input) => {
              await onInstantiateFromTemplate(input);
              close();
            }
          : undefined
      }
      onOpenTemplateLibrary={
        onOpenTemplateLibrary
          ? () => {
              close();
              onOpenTemplateLibrary();
            }
          : undefined
      }
      onImportPack={
        onImportPack
          ? () => {
              close();
              onImportPack();
            }
          : undefined
      }
    />
  );
  return (
    <ResponsiveDialog title={NEW_PACK.title} size="wide" isOpen={isOpen} onOpenChange={onOpenChange} isDismissable>
      {steps}
    </ResponsiveDialog>
  );
}

/** Lives inside the open window, so every opening starts empty. */
function NewPackSteps({
  templateSelection,
  onCancel,
  onCreate,
  onInstantiateFromTemplate,
  onOpenTemplateLibrary,
  onImportPack,
}: {
  templateSelection: NewPackTemplateSelection | null;
  onCancel(): void;
  onCreate(input: CreateProjectInput): Promise<void>;
  onInstantiateFromTemplate?: (input: InstantiateProjectFromTemplateInput) => Promise<void>;
  onOpenTemplateLibrary?: () => void;
  onImportPack?: () => void;
}) {
  const selectedTemplate = templateSelection?.template ?? null;
  const activePartIds = templateSelection?.activeComponentIds ?? [];
  const selectedPartNames = activePartIds
    .map((id) => REUSABLE_COMPONENT_BLOCK_LIBRARY[id]?.name)
    .filter((partName): partName is string => Boolean(partName));

  const [kind, setKind] = useState<ProductCategoryId | null>(selectedTemplate?.canonicalCategoryId ?? null);
  const [customName, setCustomName] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [unit, setUnit] = useState<MeasurementUnit>(selectedTemplate?.recommendedBaseUnit ?? 'cm');
  const [unitChosenByUser, setUnitChosenByUser] = useState(false);
  const view: 'guided' | 'professional' = 'guided';
  const [season, setSeason] = useState('');
  const [folder, setFolder] = useState('');
  const [reference, setReference] = useState('');
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const kindComplete = kind !== null && (kind !== 'custom_category' || customName.trim() !== '');
  const nameComplete = name.trim() !== '' && code.trim() !== '';
  const whyNameIncomplete =
    name.trim() === '' && code.trim() === ''
      ? NEW_PACK.needNameAndCode
      : name.trim() === ''
        ? NEW_PACK.needName
        : NEW_PACK.needCode;
  const kindLabel =
    kind === 'custom_category' ? customName.trim() || KIND_NAMES.custom_category : kind ? KIND_NAMES[kind] : '';

  const chooseKind = (next: string) => {
    const id = next as ProductCategoryId;
    setKind(id);
    if (!unitChosenByUser) {
      setUnit(PRODUCT_CATEGORY_CATALOG[id]?.recommendedBaseUnit ?? 'cm');
    }
  };

  const create = async () => {
    if (!nameComplete) return;
    setError(null);
    setIsCreating(true);
    try {
      if (selectedTemplate && onInstantiateFromTemplate) {
        await onInstantiateFromTemplate({
          templateId: selectedTemplate.id,
          styleCode: code.trim(),
          styleName: name.trim(),
          seasonOrCollection: season.trim() || undefined,
          customerReference: reference.trim() || undefined,
          folder: folder.trim() || 'General Development',
          editingMode: view,
          baseMeasurementUnit: unit,
          activeComponentBlockIds: activePartIds,
        });
      } else {
        if (!kind || !kindComplete) {
          setIsCreating(false);
          return;
        }
        await onCreate({
          styleCode: code.trim(),
          styleName: name.trim(),
          categoryId: kind,
          customCategoryName: kind === 'custom_category' ? customName.trim() : undefined,
          seasonOrCollection: season.trim(),
          customerReference: reference.trim(),
          folder: folder.trim() || 'General Development',
          baseMeasurementUnit: unit,
          editingMode: view,
          productSummary: summary.trim(),
        });
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The pack was not created. Please try again.');
      setIsCreating(false);
    }
  };

  const stepList: FlowStep[] = [];
  if (!selectedTemplate) {
    stepList.push({
      id: 'kind',
      title: NEW_PACK.steps.kind,
      isComplete: kindComplete,
      whyNotComplete: kind === 'custom_category' ? NEW_PACK.needCustomName : NEW_PACK.needKind,
      content: (
        <div className="flex flex-col gap-6 short:gap-3">
          <ChoiceCards
            label={NEW_PACK.steps.kind}
            hideLabel
            choices={KIND_CHOICES}
            value={kind}
            onChange={chooseKind}
          />
          {kind === 'custom_category' && (
            <TextField
              label={NEW_PACK.customName}
              value={customName}
              onChange={setCustomName}
              description="For example, Dog harness."
            />
          )}
          {(onOpenTemplateLibrary || onImportPack) && (
            <div className="flex flex-wrap items-center gap-4">
              {onOpenTemplateLibrary && (
                <Button variant="link" onPress={onOpenTemplateLibrary}>
                  {NEW_PACK.template}
                </Button>
              )}
              {onImportPack && (
                <Button variant="link" onPress={onImportPack}>
                  {NEW_PACK.importPack}
                </Button>
              )}
            </div>
          )}
        </div>
      ),
    });
  }

  stepList.push(
    {
      id: 'name',
      title: NEW_PACK.steps.name,
      isComplete: nameComplete,
      whyNotComplete: whyNameIncomplete,
      content: (
        <div className="flex flex-col gap-6">
          {selectedTemplate && (
            <div data-testid="new-pack-template-banner" className="rounded-card bg-surface p-4 text-label">
              <p className="m-0 font-semibold text-text">{selectedTemplate.name}</p>
              <p className="m-0 mt-1 text-muted">
                {selectedPartNames.length > 0
                  ? `${NEW_PACK.chosenParts}: ${selectedPartNames.join(', ')}`
                  : NEW_PACK.fixedPartsSummary}
              </p>
            </div>
          )}
          <TextField
            label={NEW_PACK.productName}
            description={NEW_PACK.productNameHelp}
            value={name}
            onChange={setName}
          />
          <TextField label={NEW_PACK.styleCode} description={NEW_PACK.styleCodeHelp} value={code} onChange={setCode} />
        </div>
      ),
    },
    {
      id: 'start',
      title: NEW_PACK.steps.start,
      content: (
        <div className="flex flex-col gap-6">
          <Select
            label={NEW_PACK.unit}
            description={NEW_PACK.unitHelp}
            value={unit}
            onChange={(key: Key | null) => {
              if (!key) return;
              setUnitChosenByUser(true);
              setUnit(key as MeasurementUnit);
            }}
          >
            <SelectItem id="cm">Centimetres (cm)</SelectItem>
            <SelectItem id="in">Inches (in)</SelectItem>
            <SelectItem id="mm">Millimetres (mm)</SelectItem>
          </Select>
          <Disclosure className="flex flex-col data-expanded:gap-4">
            <Heading level={4} className="m-0">
              <AriaButton
                slot="trigger"
                className="group flex min-h-11 cursor-pointer items-center gap-2 rounded-button text-body font-semibold text-text outline-hidden data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus"
              >
                <ChevronDown
                  aria-hidden
                  className="size-5 transition-transform duration-(--ui) ease-ui group-aria-expanded:rotate-180"
                />
                {NEW_PACK.moreDetails}
              </AriaButton>
            </Heading>
            <DisclosurePanel>
              <div className="grid gap-6 sm:grid-cols-2">
                <TextField
                  label={NEW_PACK.season}
                  description="For example, Winter 2026."
                  value={season}
                  onChange={setSeason}
                />
                <TextField
                  label={NEW_PACK.folder}
                  description={NEW_PACK.folderHelp}
                  value={folder}
                  onChange={setFolder}
                />
                <TextField
                  label={NEW_PACK.customerReference}
                  description="An order number or your own code."
                  value={reference}
                  onChange={setReference}
                />
                {!selectedTemplate && (
                  <TextField
                    label={NEW_PACK.summary}
                    description="What it is for, in a few words."
                    value={summary}
                    onChange={setSummary}
                  />
                )}
              </div>
            </DisclosurePanel>
          </Disclosure>
          <dl
            data-testid="new-pack-summary"
            className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-card bg-surface p-5"
          >
            {selectedTemplate ? (
              <>
                <dt className="text-muted">{NEW_PACK.fromTemplate}</dt>
                <dd className="break-words">{selectedTemplate.name}</dd>
                <dt className="text-muted">{NEW_PACK.chosenParts}</dt>
                <dd className="break-words">
                  {selectedPartNames.length > 0 ? selectedPartNames.join(', ') : NEW_PACK.fixedPartsSummary}
                </dd>
              </>
            ) : (
              <>
                <dt className="text-muted">Making</dt>
                <dd>{kindLabel}</dd>
              </>
            )}
            <dt className="text-muted">Name</dt>
            <dd className="break-words">{name.trim()}</dd>
            <dt className="text-muted">Code</dt>
            <dd className="font-mono break-all">{code.trim()}</dd>
            <dt className="text-muted">Unit</dt>
            <dd>{unit === 'in' ? 'Inches (in)' : unit === 'mm' ? 'Millimetres (mm)' : 'Centimetres (cm)'}</dd>
          </dl>
          <p className="m-0 text-label text-muted">
            Your new pack opens in 6 clear steps. Samples and fit tracking appear automatically after you send your pack
            to RUN APPAREL.
          </p>
        </div>
      ),
    },
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 short:gap-2">
      {error && (
        <p role="alert" className="shrink-0 rounded-card bg-wash px-5 py-4">
          <span className="font-semibold text-danger">The pack was not created.</span> {error}
        </p>
      )}
      <StepFlow
        label={NEW_PACK.title}
        finishLabel={isCreating ? NEW_PACK.creating : NEW_PACK.create}
        onFinish={() => void create()}
        isFinishing={isCreating}
        extraAction={
          <Button variant="quiet" onPress={onCancel}>
            Cancel
          </Button>
        }
        steps={stepList}
      />
    </div>
  );
}
