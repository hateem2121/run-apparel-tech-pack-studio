import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ToggleButton } from 'react-aria-components';
import type { Key } from 'react-aria-components';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  FilePlus2,
  GitBranch,
  Plus,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import type { ProductCategoryId, TechPackProject } from '../domain/schemas';
import {
  POM_TEMPLATE_LIBRARY,
  REUSABLE_COMPONENT_BLOCK_LIBRARY,
} from '../domain/templateComponentsAndPoms';
import {
  composeTemplateBlueprint,
  generateTemplateDrawingSvg,
  validateTemplateBlueprint,
  type ComponentConflictReport,
} from '../domain/templateEngine';
import {
  TEMPLATE_PRODUCT_FAMILY_METADATA,
  type ProductTemplateBlueprint,
  type ReusableComponentBlock,
  type SpecificationSectionKey,
  type TemplateCatalogEntry,
  type TemplateLifecycleState,
  type TemplateProductFamilyId,
  type TemplateValidationReport,
  type TemplateVersionSnapshot,
} from '../domain/templateSchemas';
import { techPackApiClient } from '../services/apiClient';
import type { ActorIdentity } from '../services/contracts';
import { GarmentPicture } from '../ui/art/garments';
import { Button } from '../ui/components/Button';
import { CheckboxRow } from '../ui/components/CheckboxRow';
import { Dialog } from '../ui/components/Dialog';
import { EmptyState } from '../ui/components/EmptyState';
import { SearchField } from '../ui/components/SearchField';
import { Select, SelectItem } from '../ui/components/Select';
import { StatusChip, type StatusTone } from '../ui/components/StatusChip';
import { TechnicalDetailsDisclosure } from '../ui/components/TechnicalDetailsDisclosure';
import { TextField } from '../ui/components/TextField';
import { TEMPLATE_LIBRARY } from '../ui/copy/terms';
import { useMediaQuery } from './useMediaQuery';

export interface TemplateLibraryStudioProps {
  activeActor: ActorIdentity;
  onUseTemplate?: (template: ProductTemplateBlueprint, activeComponentIds: string[]) => void;
  /** Kept optional for backwards compatibility with legacy callers. */
  onProjectInstantiated?: (project: TechPackProject) => Promise<void>;
}

const FAMILY_ORDER: TemplateProductFamilyId[] = [
  'tshirts_polos_knit_tops',
  'teamwear_sports_uniforms',
  'activewear_compression',
  'shorts_trousers_bottoms',
  'sweatshirts_hoodies',
  'jackets_vests_outerwear',
  'workwear_uniforms',
  'headwear',
  'bags_carrying_accessories',
  'other_apparel_sewn_accessories',
];

function formatPartAdditions(block: ReusableComponentBlock): string {
  const parts: string[] = [];
  const measurementCount = block.pomDefinitionIds.length;
  const materialCount = block.bomSlots.length;
  const seamCount = block.constructionBlocks.length;
  if (measurementCount > 0) {
    parts.push(`${measurementCount} ${measurementCount === 1 ? 'measurement' : 'measurements'}`);
  }
  if (materialCount > 0) {
    parts.push(`${materialCount} ${materialCount === 1 ? 'material' : 'materials'}`);
  }
  if (seamCount > 0) {
    parts.push(`${seamCount} ${seamCount === 1 ? 'seam' : 'seams'}`);
  }
  if (parts.length === 0) return 'Updates the flat drawing';
  return `Adds ${parts.join(', ')}`;
}

function formatConflictIssue(issue: ComponentConflictReport['issues'][number]): string {
  const first = REUSABLE_COMPONENT_BLOCK_LIBRARY[issue.blockId]?.name ?? issue.blockId;
  const second = issue.relatedBlockId
    ? REUSABLE_COMPONENT_BLOCK_LIBRARY[issue.relatedBlockId]?.name ?? issue.relatedBlockId
    : '';
  if (issue.code === 'CMP-MUTUAL-EXCLUSION' && second) {
    return TEMPLATE_LIBRARY.partClash(first, second);
  }
  if (issue.code === 'CMP-MISSING-DEPENDENCY' && second) {
    return TEMPLATE_LIBRARY.partNeeds(first, second);
  }
  if (issue.code === 'CMP-FAMILY-MISMATCH') {
    return TEMPLATE_LIBRARY.partOtherType(first);
  }
  return issue.message;
}

function lifecycleLabel(state: TemplateLifecycleState): string {
  return TEMPLATE_LIBRARY.lifecycleLabels[state] ?? state.replace(/_/g, ' ');
}

function lifecycleTone(state: TemplateLifecycleState): StatusTone {
  if (state === 'published') return 'done';
  if (state === 'pending_review' || state === 'in_review') return 'warning';
  if (state === 'archived' || state === 'deprecated') return 'error';
  return 'todo';
}

function sectionLabel(key: string): string {
  return TEMPLATE_LIBRARY.sectionLabels[key as SpecificationSectionKey] ?? key.replace(/_/g, ' ');
}

export const TemplateLibraryStudio: React.FC<TemplateLibraryStudioProps> = ({
  activeActor,
  onUseTemplate,
}) => {
  const isStaffOrAdmin = activeActor.role === 'staff' || activeActor.role === 'admin';
  const isAdmin = activeActor.role === 'admin';
  const compact = useMediaQuery('(max-width: 1023px)');

  const [templates, setTemplates] = useState<TemplateCatalogEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // Filters
  const [selectedFamily, setSelectedFamily] = useState<TemplateProductFamilyId | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [lifecycleFilter, setLifecycleFilter] = useState<TemplateLifecycleState | 'all'>('all');
  const [moreFiltersOpen, setMoreFiltersOpen] = useState<boolean>(false);

  // Selected Template & Detail State
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [loadedTemplate, setLoadedTemplate] = useState<ProductTemplateBlueprint | null>(null);
  const selectedTemplate = loadedTemplate?.id === selectedTemplateId ? loadedTemplate : null;
  const detailRegionRef = useRef<HTMLDivElement>(null);
  const templateButtonRef = useRef<HTMLButtonElement | null>(null);
  const listRequestRef = useRef(0);
  const [templateVersions, setTemplateVersions] = useState<TemplateVersionSnapshot[]>([]);
  const [serverValidation, setServerValidation] = useState<TemplateValidationReport | null>(null);
  const [activeDrawingView, setActiveDrawingView] = useState<'front' | 'back'>('front');

  // Interactive Component Block Composer State
  const [activeComponentIds, setActiveComponentIds] = useState<string[]>([]);

  // Staff / Admin Governance Editor State
  const [showCreateDraftModal, setShowCreateDraftModal] = useState<boolean>(false);
  const [draftNameInput, setDraftNameInput] = useState<string>('');
  const [draftFamilyInput, setDraftFamilyInput] = useState<TemplateProductFamilyId>(
    'tshirts_polos_knit_tops',
  );
  const [draftCategoryInput, setDraftCategoryInput] = useState<ProductCategoryId>('tshirts_polos');
  const [draftProductTypeInput, setDraftProductTypeInput] = useState<string>('T-Shirt');
  const draftSubtypeInput = 'Custom Variant';
  const [draftDescriptionInput, setDraftDescriptionInput] = useState<string>('');
  const [draftSourceTemplateId, setDraftSourceTemplateId] = useState<string>('');
  const [draftSubmitting, setDraftSubmitting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  const [editDraftName, setEditDraftName] = useState<string>('');
  const [editDraftDesc, setEditDraftDesc] = useState<string>('');
  const [editChangeSummary, setEditChangeSummary] = useState<string>('');

  const loadCatalog = useCallback(async () => {
    const request = ++listRequestRef.current;
    setLoading(true);
    setErrorBanner(null);
    try {
      const res = await techPackApiClient.listTemplateSummaries({
        familyId: selectedFamily,
        lifecycleState: isStaffOrAdmin ? lifecycleFilter : 'published',
      });
      if (request !== listRequestRef.current) return;
      setTemplates(res.templates);
    } catch (err) {
      if (request === listRequestRef.current) {
        setErrorBanner(err instanceof Error ? err.message : 'Could not load templates.');
      }
    } finally {
      if (request === listRequestRef.current) setLoading(false);
    }
  }, [selectedFamily, lifecycleFilter, isStaffOrAdmin]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  function setTemplateDetail(template: ProductTemplateBlueprint) {
    setLoadedTemplate(template);
    setActiveComponentIds(template.defaultComponentBlockIds);
    setEditDraftName(template.name);
    setEditDraftDesc(template.description);
    setEditChangeSummary(template.changeSummary || '');
  }

  // Client-side search & tag filtering
  const filteredTemplates = useMemo(() => {
    return templates.filter((t) => {
      if (selectedTag !== 'all' && !t.tags.includes(selectedTag)) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const match =
          t.name.toLowerCase().includes(q) ||
          t.slug.toLowerCase().includes(q) ||
          t.productType.toLowerCase().includes(q) ||
          t.productSubtype.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.tags.some((tg) => tg.toLowerCase().includes(q));
        if (!match) return false;
      }
      return true;
    });
  }, [templates, selectedTag, searchQuery]);

  // Auto-select the first matching template on desktop load and after filter changes.
  useEffect(() => {
    if (compact || loading) return;
    if (filteredTemplates.length === 0) {
      if (selectedTemplateId !== null) setSelectedTemplateId(null);
      return;
    }
    const stillVisible =
      selectedTemplateId !== null && filteredTemplates.some((t) => t.id === selectedTemplateId);
    if (!stillVisible) {
      setSelectedTemplateId(filteredTemplates[0].id);
    }
  }, [compact, loading, filteredTemplates, selectedTemplateId]);

  useEffect(() => {
    setTemplateVersions([]);
    setServerValidation(null);
    if (!selectedTemplateId) return;
    let current = true;
    techPackApiClient.getTemplateById(selectedTemplateId).then(
      (detail) => {
        if (!current) return;
        setTemplateDetail(detail.template);
        setTemplateVersions(detail.versions);
        setServerValidation(detail.validation);
      },
      (error) => {
        if (current) {
          setErrorBanner(error instanceof Error ? error.message : 'Could not open this template.');
        }
      },
    );
    return () => {
      current = false;
    };
  }, [selectedTemplateId, templates]);

  const availableTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const t of templates) {
      for (const tg of t.tags) {
        tagSet.add(tg);
      }
    }
    return Array.from(tagSet).sort();
  }, [templates]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    selectedFamily !== 'all' ||
    selectedTag !== 'all' ||
    (isStaffOrAdmin && lifecycleFilter !== 'all');

  const extraFilterCount =
    (selectedTag !== 'all' ? 1 : 0) + (isStaffOrAdmin && lifecycleFilter !== 'all' ? 1 : 0);

  const clearAllFilters = () => {
    setSearchQuery('');
    setSelectedFamily('all');
    setSelectedTag('all');
    setLifecycleFilter('all');
    setSelectedTemplateId(null);
  };

  // Live Component Composition & Conflict Detection
  const composedResult = useMemo(() => {
    if (!selectedTemplate) return null;
    return composeTemplateBlueprint(selectedTemplate, activeComponentIds);
  }, [selectedTemplate, activeComponentIds]);

  const localValidation = useMemo(() => {
    if (!selectedTemplate) return null;
    return serverValidation || validateTemplateBlueprint(selectedTemplate);
  }, [selectedTemplate, serverValidation]);

  const previewSvg = useMemo(() => {
    if (!composedResult) return '';
    return generateTemplateDrawingSvg(composedResult.composedTemplate, activeDrawingView);
  }, [composedResult, activeDrawingView]);

  const handleToggleComponentBlock = (componentId: string, nextChecked: boolean) => {
    setActiveComponentIds((prev) =>
      nextChecked
        ? prev.includes(componentId)
          ? prev
          : [...prev, componentId]
        : prev.filter((id) => id !== componentId),
    );
  };

  const handleResetComponentsToDefault = () => {
    if (!selectedTemplate) return;
    setActiveComponentIds(selectedTemplate.defaultComponentBlockIds);
  };

  function backToTemplateResults() {
    setSelectedTemplateId(null);
    requestAnimationFrame(() => templateButtonRef.current?.focus());
  }

  // Staff / Admin Governance Handlers
  const handleCreateTemplateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftNameInput.trim() || draftSubmitting) return;
    setDraftSubmitting(true);
    setDraftError(null);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.createTemplateDraft({
        sourceTemplateId: draftSourceTemplateId || undefined,
        name: draftNameInput.trim(),
        familyId: draftFamilyInput,
        canonicalCategoryId: draftCategoryInput,
        productType: draftProductTypeInput.trim() || 'Custom Type',
        productSubtype: draftSubtypeInput.trim() || 'Standard',
        description:
          draftDescriptionInput.trim() ||
          'Staff-authored master product blueprint with zero assumed factory dimensions.',
      });
      setShowCreateDraftModal(false);
      setStatusBanner(`Saved ${res.template.name} as a private draft.`);
      await loadCatalog();
      setSelectedTemplateId(res.template.id);
      if (compact) requestAnimationFrame(() => detailRegionRef.current?.focus());
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : 'The draft could not be created. Try again.');
    } finally {
      setDraftSubmitting(false);
    }
  };

  const handleDuplicateSelectedAsDraft = async () => {
    if (!selectedTemplate) return;
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.createTemplateDraft({
        sourceTemplateId: selectedTemplate.id,
        name: `${selectedTemplate.name} (Staff Copy)`,
        familyId: selectedTemplate.familyId,
        canonicalCategoryId: selectedTemplate.canonicalCategoryId,
        productType: selectedTemplate.productType,
        productSubtype: selectedTemplate.productSubtype,
        description: selectedTemplate.description,
        activeComponentBlockIds: activeComponentIds,
      });
      setStatusBanner(
        `Duplicated "${selectedTemplate.name}" as new draft "${res.template.name}" (${res.template.id}).`,
      );
      await loadCatalog();
      setSelectedTemplateId(res.template.id);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to duplicate template.');
    }
  };

  const handleSaveTemplateDraftChanges = async (branchNewDraftVersion: boolean) => {
    if (!selectedTemplate) return;
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.updateTemplateDraft(selectedTemplate.id, {
        name: editDraftName.trim() || selectedTemplate.name,
        description: editDraftDesc.trim() || selectedTemplate.description,
        defaultComponentBlockIds: activeComponentIds,
        changeSummary: editChangeSummary.trim() || 'Updated template blueprint configuration.',
        branchNewDraftVersion,
      });
      setStatusBanner(
        `Saved template draft "${res.template.name}" (v${res.template.versionLabel}, state: ${res.template.lifecycleState}).`,
      );
      await loadCatalog();
      setSelectedTemplateId(res.template.id);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to update template draft.');
    }
  };

  const handleSubmitForReview = async () => {
    if (!selectedTemplate) return;
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.submitTemplateForReview(
        selectedTemplate.id,
        editChangeSummary.trim() || 'Submitted for Administrator publication review.',
      );
      setStatusBanner(
        `Submitted "${res.template.name}" (v${res.template.versionLabel}) for Administrator review.`,
      );
      await loadCatalog();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to submit template for review.',
      );
    }
  };

  const handlePublishTemplate = async () => {
    if (!selectedTemplate) return;
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.publishTemplate(
        selectedTemplate.id,
        editChangeSummary.trim() || `Published version ${selectedTemplate.versionNumber}.0.0`,
      );
      setStatusBanner(
        `Published "${res.template.name}" v${res.template.versionLabel} to the customer catalog.`,
      );
      await loadCatalog();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to publish template.');
    }
  };

  const handleLifecycleAction = async (action: 'unpublish' | 'archive' | 'deprecate') => {
    if (!selectedTemplate) return;
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const reason = editChangeSummary.trim() || `Administrator ${action} action.`;
      const res =
        action === 'unpublish'
          ? await techPackApiClient.unpublishTemplate(selectedTemplate.id, reason)
          : action === 'archive'
            ? await techPackApiClient.archiveTemplate(selectedTemplate.id, reason)
            : await techPackApiClient.deprecateTemplate(selectedTemplate.id, reason);
      setStatusBanner(
        `Template "${res.template.name}" transitioned to state "${res.template.lifecycleState}".`,
      );
      await loadCatalog();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to ${action} template.`);
    }
  };

  const measurementNames = useMemo(() => {
    if (!composedResult) return [];
    return composedResult.composedTemplate.pomDefinitionIds.map(
      (pomId) => POM_TEMPLATE_LIBRARY[pomId]?.name ?? pomId,
    );
  }, [composedResult]);

  const materialNames = useMemo(() => {
    if (!composedResult) return [];
    return composedResult.composedTemplate.bomSlots.map((slot) => slot.componentName);
  }, [composedResult]);

  return (
    <div
      className="mx-auto flex w-full max-w-[1360px] flex-col gap-6 font-display text-body text-text"
      data-testid="template-library-studio"
    >
      {/* Header & Filter Card */}
      <section
        className={
          compact && selectedTemplateId
            ? 'hidden'
            : 'rounded-panel bg-raised p-6 shadow-[0_1px_3px_rgb(29_31_26/0.04),0_6px_18px_rgb(29_31_26/0.03)] dark:bg-surface sm:p-7'
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-2xl">
            <h1 className="text-[24px] leading-tight font-bold tracking-tight text-text">
              {TEMPLATE_LIBRARY.title}
            </h1>
            <p className="mt-1 text-[15px] text-muted">{TEMPLATE_LIBRARY.subtitle}</p>
          </div>
          {isStaffOrAdmin && (
            <Button
              variant="secondary"
              size="small"
              data-testid="btn-open-create-template-draft"
              onPress={() => {
                setDraftSourceTemplateId(selectedTemplate?.id || '');
                setDraftNameInput(selectedTemplate ? `${selectedTemplate.name} Variant` : '');
                setDraftError(null);
                setShowCreateDraftModal(true);
              }}
            >
              <Plus aria-hidden className="size-4" />
              {TEMPLATE_LIBRARY.newDraft}
            </Button>
          )}
        </div>

        {/* Search & Filter Controls */}
        <div className="mt-5 grid grid-cols-1 items-end gap-3.5 md:grid-cols-12">
          <div className="md:col-span-7">
            <SearchField
              label={TEMPLATE_LIBRARY.searchLabel}
              value={searchQuery}
              onChange={(value) => {
                setSearchQuery(value);
                if (compact) setSelectedTemplateId(null);
              }}
              placeholder={TEMPLATE_LIBRARY.searchPlaceholder}
              inputTestId="template-search-input"
            />
          </div>
          <div className="md:col-span-3">
            <Select
              label={TEMPLATE_LIBRARY.productTypeLabel}
              value={selectedFamily}
              buttonTestId="template-family-select"
              onChange={(key: Key | null) => {
                if (!key) return;
                setSelectedFamily(key as TemplateProductFamilyId | 'all');
                setSelectedTag('all');
                setSelectedTemplateId(null);
              }}
            >
              <SelectItem id="all">{TEMPLATE_LIBRARY.allProductTypes}</SelectItem>
              {FAMILY_ORDER.map((family) => (
                <SelectItem key={family} id={family}>
                  {TEMPLATE_PRODUCT_FAMILY_METADATA[family].shortLabel}
                </SelectItem>
              ))}
            </Select>
          </div>
          <div className="md:col-span-2">
            <Button
              variant="secondary"
              size="small"
              className="w-full"
              aria-expanded={moreFiltersOpen}
              onPress={() => setMoreFiltersOpen((open) => !open)}
            >
              <SlidersHorizontal aria-hidden className="size-4 text-muted" />
              <span>
                {extraFilterCount > 0
                  ? `${TEMPLATE_LIBRARY.moreFilters} (${extraFilterCount})`
                  : TEMPLATE_LIBRARY.moreFilters}
              </span>
            </Button>
          </div>
        </div>

        {moreFiltersOpen && (
          <div className="mt-4 grid grid-cols-1 items-end gap-4 rounded-card bg-surface p-4 dark:bg-wash sm:grid-cols-3">
            <Select
              label={TEMPLATE_LIBRARY.tagLabel}
              value={selectedTag}
              buttonTestId="template-tag-select"
              onChange={(key: Key | null) => {
                if (!key) return;
                setSelectedTag(String(key));
                setSelectedTemplateId(null);
              }}
            >
              <SelectItem id="all">{TEMPLATE_LIBRARY.allTags}</SelectItem>
              {availableTags.map((tag) => (
                <SelectItem key={tag} id={tag}>
                  {tag}
                </SelectItem>
              ))}
            </Select>
            {isStaffOrAdmin && (
              <Select
                label={TEMPLATE_LIBRARY.statusLabel}
                value={lifecycleFilter}
                buttonTestId="template-lifecycle-filter"
                onChange={(key: Key | null) => {
                  if (!key) return;
                  setLifecycleFilter(key as TemplateLifecycleState | 'all');
                  setSelectedTag('all');
                  setSelectedTemplateId(null);
                }}
              >
                <SelectItem id="all">{TEMPLATE_LIBRARY.allStatuses}</SelectItem>
                <SelectItem id="published">{TEMPLATE_LIBRARY.lifecycleLabels.published}</SelectItem>
                <SelectItem id="draft">{TEMPLATE_LIBRARY.lifecycleLabels.draft}</SelectItem>
                <SelectItem id="pending_review">
                  {TEMPLATE_LIBRARY.lifecycleLabels.pending_review}
                </SelectItem>
                <SelectItem id="unpublished">
                  {TEMPLATE_LIBRARY.lifecycleLabels.unpublished}
                </SelectItem>
                <SelectItem id="deprecated">
                  {TEMPLATE_LIBRARY.lifecycleLabels.deprecated}
                </SelectItem>
                <SelectItem id="archived">{TEMPLATE_LIBRARY.lifecycleLabels.archived}</SelectItem>
              </Select>
            )}
            {hasActiveFilters && (
              <div className="flex items-end">
                <Button variant="quiet" size="small" onPress={clearAllFilters}>
                  {TEMPLATE_LIBRARY.clearFilters}
                </Button>
              </div>
            )}
          </div>
        )}

        <p role="status" className="mt-4 text-[14px] font-medium text-muted">
          {loading
            ? TEMPLATE_LIBRARY.loading
            : filteredTemplates.length === 1
              ? '1 template'
              : `${filteredTemplates.length} templates`}
        </p>
      </section>

      {errorBanner && (
        <div
          role="alert"
          className="rounded-card bg-wash px-5 py-4 text-[15px] font-medium text-danger"
        >
          {errorBanner}
        </div>
      )}

      {statusBanner && (
        <div
          role="status"
          className="rounded-card bg-wash px-5 py-4 text-[15px] font-medium text-done"
        >
          {statusBanner}
        </div>
      )}

      {/* Empty Search / Filter State */}
      {!loading && filteredTemplates.length === 0 ? (
        <EmptyState
          testId="templates-empty-state"
          picture={<GarmentPicture categoryId="tshirts_polos" decorative className="size-24 text-text" />}
          pictureLabel="Garment template"
          message={TEMPLATE_LIBRARY.emptyMessage}
          actionLabel={TEMPLATE_LIBRARY.clearFilters}
          onAction={clearAllFilters}
        >
          <p className="max-w-md text-[15px] text-muted">{TEMPLATE_LIBRARY.emptyHelp}</p>
        </EmptyState>
      ) : (
        /* Main Split Workspace: Left Catalog List (5 cols) + Right Blueprint Inspector (7 cols) */
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Left Column: Template Cards List */}
          <div
            role="region"
            aria-label="Template results"
            tabIndex={0}
            className={
              compact && selectedTemplateId
                ? 'hidden'
                : 'space-y-3.5 lg:col-span-5 lg:max-h-[860px] lg:overflow-y-auto lg:p-1'
            }
          >
            {loading ? (
              <div className="rounded-panel bg-raised p-6 text-center text-[15px] text-muted dark:bg-surface">
                {TEMPLATE_LIBRARY.loading}
              </div>
            ) : (
              filteredTemplates.map((tpl) => {
                const isSelected = tpl.id === selectedTemplateId;
                return (
                  <article
                    key={tpl.id}
                    className={`relative rounded-panel p-5 transition-shadow ${
                      isSelected
                        ? 'bg-raised ring-2 ring-accent shadow-[0_1px_3px_rgb(29_31_26/0.06),0_8px_20px_rgb(29_31_26/0.05)] dark:bg-surface'
                        : 'bg-raised shadow-[0_1px_3px_rgb(29_31_26/0.04),0_6px_18px_rgb(29_31_26/0.03)] hover:ring-1 hover:ring-line dark:bg-surface'
                    }`}
                  >
                    <h2 className="break-words text-[16px] leading-snug font-semibold text-text">
                      <button
                        type="button"
                        onClick={(event) => {
                          templateButtonRef.current = event.currentTarget;
                          setSelectedTemplateId(tpl.id);
                          if (compact) {
                            requestAnimationFrame(() => detailRegionRef.current?.focus());
                          }
                        }}
                        aria-controls="selected-template-details"
                        aria-pressed={isSelected}
                        data-testid={`template-card-${tpl.id}`}
                        className="cursor-pointer text-left outline-hidden after:absolute after:inset-0 after:rounded-panel focus-visible:after:outline-3 focus-visible:after:outline-solid focus-visible:after:outline-focus"
                      >
                        {tpl.name}
                      </button>
                    </h2>
                    <p className="mt-1.5 line-clamp-2 text-[14px] leading-relaxed text-muted">
                      {tpl.description}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] font-medium text-muted">
                      <span>
                        {tpl.measurementCount} measurements · {tpl.materialCount} materials
                      </span>
                      {tpl.lifecycleState !== 'published' && (
                        <StatusChip tone={lifecycleTone(tpl.lifecycleState)}>
                          {lifecycleLabel(tpl.lifecycleState)}
                        </StatusChip>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {/* Right Column: Template Blueprint Inspector, Part Composer & Staff Governance */}
          <div
            id="selected-template-details"
            ref={detailRegionRef}
            role="region"
            aria-label="Selected template"
            tabIndex={-1}
            className={
              compact && !selectedTemplateId
                ? 'hidden'
                : 'min-w-0 space-y-4 outline-hidden lg:col-span-7'
            }
          >
            {compact && selectedTemplateId && (
              <Button variant="secondary" size="small" onPress={backToTemplateResults}>
                <ArrowLeft aria-hidden className="size-4" />
                {TEMPLATE_LIBRARY.backToTemplates}
              </Button>
            )}

            {!selectedTemplate || !composedResult ? (
              <div className="rounded-panel bg-raised p-8 text-center text-[15px] text-muted dark:bg-surface">
                {TEMPLATE_LIBRARY.opening}
              </div>
            ) : (
              <div
                className="space-y-7 rounded-panel bg-raised p-6 shadow-[0_1px_3px_rgb(29_31_26/0.04),0_6px_18px_rgb(29_31_26/0.03)] dark:bg-surface sm:p-7"
                data-testid="template-detail-inspector"
              >
                {/* Inspector Header & Primary Action */}
                <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                  <div className="max-w-xl space-y-2">
                    <h2 className="break-words text-[20px] leading-snug font-bold tracking-tight text-text">
                      {selectedTemplate.name}
                    </h2>
                    <p className="text-[15px] leading-relaxed text-muted">
                      {selectedTemplate.description}
                    </p>
                    {selectedTemplate.intendedUse && (
                      <p className="text-[14px] text-muted">{selectedTemplate.intendedUse}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-col gap-2">
                    <Button
                      variant="primary"
                      isDisabled={composedResult.conflictReport.hasBlockingConflicts}
                      onPress={() => onUseTemplate?.(selectedTemplate, activeComponentIds)}
                      data-testid="btn-instantiate-from-template"
                    >
                      <FilePlus2 aria-hidden className="size-4" />
                      {TEMPLATE_LIBRARY.useTemplate}
                    </Button>
                    {isStaffOrAdmin && (
                      <Button
                        variant="secondary"
                        size="small"
                        onPress={handleDuplicateSelectedAsDraft}
                        data-testid="btn-duplicate-template-draft"
                      >
                        <Copy aria-hidden className="size-4" />
                        {TEMPLATE_LIBRARY.duplicateDraft}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Staff & Admin 5-Pillar Template Checks */}
                {isStaffOrAdmin && (
                  <div
                    className="space-y-2.5 rounded-card bg-surface p-4 dark:bg-wash"
                    data-testid="template-five-pillars-panel"
                  >
                    <h3 className="text-[15px] font-semibold text-text">
                      Template checks (Staff governance)
                    </h3>
                    <div className="grid grid-cols-2 gap-2.5 text-[13px] xl:grid-cols-5">
                      <div className="rounded-button bg-raised p-2.5 dark:bg-surface">
                        <span className="block text-muted">File format</span>
                        <span className="font-semibold text-done">
                          {localValidation?.pillars.schemaValidity.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="rounded-button bg-raised p-2.5 dark:bg-surface">
                        <span className="block text-muted">Template structure</span>
                        <span className="font-semibold text-done">
                          {localValidation?.pillars.structuralCompleteness.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="rounded-button bg-raised p-2.5 dark:bg-surface">
                        <span className="block text-muted">Section links</span>
                        <span className="break-words font-semibold text-done">
                          {localValidation?.pillars.implementationCorrectness.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="rounded-button bg-raised p-2.5 dark:bg-surface">
                        <span className="block text-muted">Technical review</span>
                        <span
                          className="break-words font-semibold text-warning"
                          data-testid="pillar-expert-review-status"
                        >
                          {selectedTemplate.qualityPillars.manufacturingContentVerification.replace(
                            /_/g,
                            ' ',
                          )}
                        </span>
                      </div>
                      <div className="rounded-button bg-raised p-2.5 dark:bg-surface">
                        <span className="block text-muted">Factory status</span>
                        <span
                          className="break-words font-semibold text-warning"
                          data-testid="pillar-factory-validation-status"
                        >
                          {selectedTemplate.qualityPillars.factoryValidationStatus ===
                          'not_factory_validated'
                            ? 'Not factory validated'
                            : selectedTemplate.qualityPillars.factoryValidationStatus.replace(
                                /_/g,
                                ' ',
                              )}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Template Parts Composer */}
                <div
                  className="space-y-4 border-t border-line pt-6"
                  data-testid="component-block-composer"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[16px] font-semibold text-text">
                        {TEMPLATE_LIBRARY.partsTitle(activeComponentIds.length)}
                      </h3>
                      <p className="mt-0.5 text-[14px] text-muted">{TEMPLATE_LIBRARY.partsHelp}</p>
                    </div>
                    {selectedTemplate.compatibleComponentBlockIds.length > 0 && (
                      <Button
                        variant="secondary"
                        size="small"
                        onPress={handleResetComponentsToDefault}
                      >
                        {TEMPLATE_LIBRARY.resetParts}
                      </Button>
                    )}
                  </div>

                  {selectedTemplate.compatibleComponentBlockIds.length === 0 ? (
                    <p className="rounded-card bg-surface px-4 py-3 text-[15px] text-muted dark:bg-wash">
                      {TEMPLATE_LIBRARY.fixedParts}
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {selectedTemplate.compatibleComponentBlockIds.map((cmpId) => {
                        const block: ReusableComponentBlock | undefined =
                          REUSABLE_COMPONENT_BLOCK_LIBRARY[cmpId];
                        if (!block) return null;
                        const isActive = activeComponentIds.includes(cmpId);
                        return (
                          <div
                            key={cmpId}
                            className="rounded-card bg-surface p-1 dark:bg-wash"
                          >
                            <CheckboxRow
                              label={block.name}
                              description={formatPartAdditions(block)}
                              isSelected={isActive}
                              onChange={(next) => handleToggleComponentBlock(cmpId, next)}
                              inputTestId={`toggle-component-${cmpId}`}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Plain-Language Part Conflict Alert */}
                  {composedResult.conflictReport.issues.length > 0 && (
                    <div
                      role="alert"
                      data-testid="component-conflict-alert"
                      className="space-y-1.5 rounded-card bg-wash p-4 text-[15px]"
                    >
                      <p className="m-0 font-semibold text-danger">
                        {TEMPLATE_LIBRARY.partConflictTitle}
                      </p>
                      <p className="m-0 text-[14px] text-muted">
                        {TEMPLATE_LIBRARY.partConflictHelp}
                      </p>
                      <ul className="m-0 list-disc space-y-1 pl-5 text-[14px] text-text">
                        {composedResult.conflictReport.issues.map((issue, idx) => (
                          <li key={idx}>{formatConflictIssue(issue)}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Flat Drawing Section */}
                <div className="space-y-4 border-t border-line pt-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-[16px] font-semibold text-text">
                      {TEMPLATE_LIBRARY.drawingTitle}
                    </h3>
                    <div
                      role="group"
                      aria-label="Drawing view"
                      className="flex flex-wrap items-center gap-1"
                    >
                      {(['front', 'back'] as const).map((v) => (
                        <ToggleButton
                          key={v}
                          isSelected={activeDrawingView === v}
                          onChange={() => setActiveDrawingView(v)}
                          className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-button border border-line-control bg-raised px-3 text-[14px] font-semibold text-text outline-hidden transition-colors duration-(--ui) ease-ui data-hovered:bg-wash data-selected:border-accent data-selected:bg-accent data-selected:text-on-accent data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-offset-2 data-focus-visible:outline-focus"
                        >
                          {v === 'front' ? 'Front view' : 'Back view'}
                        </ToggleButton>
                      ))}
                    </div>
                  </div>

                  {/* Flat drawing paper canvas — stays light paper for crisp monochrome line art */}
                  <div
                    className="flex items-center justify-center overflow-hidden rounded-panel bg-[#FAF9F6] p-6 text-[#1D1F1A]"
                    data-testid="template-svg-preview"
                  >
                    <div
                      className="w-full max-w-[520px] [&_svg]:block [&_svg]:h-auto [&_svg]:w-full [&_svg]:max-w-full"
                      dangerouslySetInnerHTML={{ __html: previewSvg }}
                    />
                  </div>

                  <TechnicalDetailsDisclosure
                    title={TEMPLATE_LIBRARY.drawingDetailsTitle}
                    hint={TEMPLATE_LIBRARY.drawingDetailsHint}
                  >
                    <dl className="grid grid-cols-1 gap-2 text-[14px] sm:grid-cols-[auto_1fr] sm:gap-x-6">
                      <dt className="font-semibold text-text">Drawing source</dt>
                      <dd className="text-muted">
                        {selectedTemplate.drawingProvenance.sourceType.replace(/_/g, ' ')}
                      </dd>
                      <dt className="font-semibold text-text">Licence</dt>
                      <dd className="text-muted">{selectedTemplate.drawingProvenance.license}</dd>
                      <dt className="font-semibold text-text">Editable layers</dt>
                      <dd className="text-muted">
                        Silhouette, seamwork, construction details, and callout pins.
                      </dd>
                    </dl>
                  </TechnicalDetailsDisclosure>
                </div>

                {/* Calm Bottom Preview: Measurements & Materials */}
                <div className="grid grid-cols-1 gap-4 border-t border-line pt-6 sm:grid-cols-2">
                  <div className="space-y-2 rounded-card bg-surface p-4 dark:bg-wash">
                    <h4 className="text-[15px] font-semibold text-text">
                      {TEMPLATE_LIBRARY.measurementsTitle(measurementNames.length)}
                    </h4>
                    <p className="text-[14px] leading-relaxed text-muted">
                      {measurementNames.length > 0
                        ? measurementNames.join(', ')
                        : 'No measurements listed yet.'}
                    </p>
                    <p className="text-[13px] text-muted">{TEMPLATE_LIBRARY.measurementsHelp}</p>
                  </div>

                  <div className="space-y-2 rounded-card bg-surface p-4 dark:bg-wash">
                    <h4 className="text-[15px] font-semibold text-text">
                      {TEMPLATE_LIBRARY.materialsTitle(materialNames.length)}
                    </h4>
                    <p className="text-[14px] leading-relaxed text-muted">
                      {materialNames.length > 0
                        ? materialNames.join(', ')
                        : 'No materials listed yet.'}
                    </p>
                    {composedResult.composedTemplate.constructionBlocks.length > 0 && (
                      <p className="text-[13px] font-medium text-text">
                        {TEMPLATE_LIBRARY.sewingIncluded(
                          composedResult.composedTemplate.constructionBlocks.length,
                        )}
                      </p>
                    )}
                    <p className="text-[13px] text-muted">{TEMPLATE_LIBRARY.materialsHelp}</p>
                  </div>
                </div>

                {/* Included Steps & What You Fill In Next */}
                <div className="grid grid-cols-1 gap-4 border-t border-line pt-6 md:grid-cols-2">
                  <div className="space-y-3 rounded-card bg-surface p-4 dark:bg-wash">
                    <div>
                      <h4 className="text-[15px] font-semibold text-text">
                        {TEMPLATE_LIBRARY.includedStepsTitle}
                      </h4>
                      <p className="text-[13px] text-muted">
                        {TEMPLATE_LIBRARY.includedStepsHelp}
                      </p>
                    </div>
                    <ul className="space-y-2 text-[14px]">
                      {Object.entries(selectedTemplate.sectionApplicability).map(([sec, level]) => (
                        <li
                          key={sec}
                          className="flex items-center justify-between gap-2 rounded-button bg-raised px-3 py-1.5 dark:bg-surface"
                        >
                          <span className="text-text">{sectionLabel(sec)}</span>
                          <StatusChip
                            tone={
                              level === 'required'
                                ? 'done'
                                : level === 'optional'
                                  ? 'warning'
                                  : 'todo'
                            }
                          >
                            {level === 'required'
                              ? TEMPLATE_LIBRARY.stepIncluded
                              : level === 'optional'
                                ? TEMPLATE_LIBRARY.stepOptional
                                : TEMPLATE_LIBRARY.stepNotNeeded}
                          </StatusChip>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-3 rounded-card bg-surface p-4 dark:bg-wash">
                    <div>
                      <h4 className="text-[15px] font-semibold text-text">
                        {TEMPLATE_LIBRARY.fillNextTitle}
                      </h4>
                      <p className="text-[13px] text-muted">{TEMPLATE_LIBRARY.fillNextHelp}</p>
                    </div>
                    <ul className="list-disc space-y-1.5 pl-5 text-[14px] text-text">
                      {TEMPLATE_LIBRARY.fillNextItems.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Staff & Administrator Governance & Version Publishing Controls */}
                {isStaffOrAdmin && (
                  <div
                    className="space-y-4 border-t border-line pt-6"
                    data-testid="template-governance-panel"
                  >
                    <div>
                      <h3 className="text-[16px] font-semibold text-text">
                        Staff &amp; administrator template governance ({activeActor.role})
                      </h3>
                      <p className="mt-0.5 text-[14px] text-muted">
                        Published versions stay locked. Editing a published template starts a new
                        draft version; only administrators can publish to customers.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <TextField
                        label="Template name"
                        value={editDraftName}
                        onChange={setEditDraftName}
                        inputTestId="gov-edit-template-name"
                      />
                      <TextField
                        label="Description"
                        value={editDraftDesc}
                        onChange={setEditDraftDesc}
                      />
                      <TextField
                        label="Version change summary"
                        value={editChangeSummary}
                        onChange={setEditChangeSummary}
                        inputTestId="gov-edit-change-summary"
                        placeholder="Describe changes for version log…"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {selectedTemplate.lifecycleState === 'published' ? (
                        <Button
                          variant="secondary"
                          size="small"
                          onPress={() => void handleSaveTemplateDraftChanges(true)}
                          data-testid="btn-branch-new-draft-version"
                        >
                          <GitBranch aria-hidden className="size-4" />
                          Branch new draft (v{selectedTemplate.versionNumber + 1}.0.0-draft)
                        </Button>
                      ) : (
                        <>
                          <Button
                            variant="secondary"
                            size="small"
                            onPress={() => void handleSaveTemplateDraftChanges(false)}
                            data-testid="btn-save-template-draft"
                          >
                            Save draft changes
                          </Button>
                          <Button
                            variant="secondary"
                            size="small"
                            onPress={() => void handleSubmitForReview()}
                            data-testid="btn-submit-template-review"
                          >
                            <Send aria-hidden className="size-4" />
                            Submit for admin review
                          </Button>
                        </>
                      )}

                      {isAdmin && (
                        <>
                          {selectedTemplate.lifecycleState !== 'published' && (
                            <Button
                              variant="primary"
                              size="small"
                              onPress={() => void handlePublishTemplate()}
                              data-testid="btn-admin-publish-template"
                            >
                              <CheckCircle2 aria-hidden className="size-4" />
                              Publish version (Admin)
                            </Button>
                          )}
                          {selectedTemplate.lifecycleState === 'published' && (
                            <Button
                              variant="secondary"
                              size="small"
                              onPress={() => void handleLifecycleAction('unpublish')}
                              data-testid="btn-admin-unpublish-template"
                            >
                              Unpublish
                            </Button>
                          )}
                          <Button
                            variant="quiet"
                            size="small"
                            onPress={() => void handleLifecycleAction('deprecate')}
                          >
                            Retire
                          </Button>
                          <Button
                            variant="quiet"
                            size="small"
                            onPress={() => void handleLifecycleAction('archive')}
                          >
                            Archive
                          </Button>
                        </>
                      )}
                    </div>

                    {/* Immutable Version History */}
                    {templateVersions.length > 0 && (
                      <div className="space-y-2 rounded-card bg-surface p-4 dark:bg-wash">
                        <h4 className="text-[14px] font-semibold text-text">
                          Version history ({templateVersions.length})
                        </h4>
                        <div className="space-y-2 text-[13px]">
                          {templateVersions.map((ver) => (
                            <div
                              key={ver.id}
                              className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2 last:border-b-0 last:pb-0"
                            >
                              <span className="text-text">
                                <strong className="font-mono">v{ver.versionLabel}</strong> (
                                {lifecycleLabel(ver.lifecycleState)}) — {ver.changeSummary}
                              </span>
                              <span className="text-muted">
                                By {ver.publishedByUserId || ver.createdByUserId}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Staff / Admin Create Template Draft Dialog */}
      {isStaffOrAdmin && (
        <Dialog
          title="Create a template draft"
          size="wide"
          isOpen={showCreateDraftModal}
          onOpenChange={setShowCreateDraftModal}
          isDismissable
        >
          {(close) => (
            <form
              onSubmit={(e) => void handleCreateTemplateDraft(e)}
              className="space-y-5"
              data-testid="modal-create-template-draft"
            >
              <p className="m-0 text-[15px] text-muted">
                Staff and administrators can see this draft. Customers can see it after an
                administrator publishes it.
              </p>

              <TextField
                label="Template name"
                value={draftNameInput}
                onChange={setDraftNameInput}
                inputTestId="new-draft-name-input"
              />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Select
                  label="Product family"
                  value={draftFamilyInput}
                  onChange={(key: Key | null) => {
                    if (!key) return;
                    const fam = key as TemplateProductFamilyId;
                    setDraftFamilyInput(fam);
                    setDraftCategoryInput(
                      TEMPLATE_PRODUCT_FAMILY_METADATA[fam].canonicalCategories[0],
                    );
                  }}
                >
                  {FAMILY_ORDER.map((f) => (
                    <SelectItem key={f} id={f}>
                      {TEMPLATE_PRODUCT_FAMILY_METADATA[f].shortLabel}
                    </SelectItem>
                  ))}
                </Select>

                <TextField
                  label="Product name"
                  value={draftProductTypeInput}
                  onChange={setDraftProductTypeInput}
                />
              </div>

              <TextField
                label="Description"
                value={draftDescriptionInput}
                onChange={setDraftDescriptionInput}
              />

              {draftError && (
                <p role="alert" className="rounded-card bg-wash px-4 py-3 text-[15px] text-danger">
                  {draftError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <Button variant="quiet" onPress={close}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  isDisabled={draftSubmitting || !draftNameInput.trim()}
                  data-testid="btn-confirm-create-draft"
                >
                  {draftSubmitting ? 'Saving draft…' : 'Save draft'}
                </Button>
              </div>
            </form>
          )}
        </Dialog>
      )}
    </div>
  );
};
