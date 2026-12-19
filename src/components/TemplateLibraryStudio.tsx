import { CheckCircle2, Copy, FileCheck2, GitBranch, Plus, Search, Send, Sliders } from 'lucide-react';
import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EditingMode, MeasurementUnit, ProductCategoryId, TechPackProject } from '../domain/schemas';
import { POM_TEMPLATE_LIBRARY, REUSABLE_COMPONENT_BLOCK_LIBRARY } from '../domain/templateComponentsAndPoms';
import {
  composeTemplateBlueprint,
  generateTemplateDrawingSvg,
  validateTemplateBlueprint,
} from '../domain/templateEngine';
import type { TemplateCatalogEntry } from '../domain/templateSchemas';
import {
  type ProductTemplateBlueprint,
  type ReusableComponentBlock,
  TEMPLATE_PRODUCT_FAMILY_METADATA,
  type TemplateLifecycleState,
  type TemplateProductFamilyId,
  type TemplateValidationReport,
  type TemplateVersionSnapshot,
} from '../domain/templateSchemas';
import { techPackApiClient } from '../services/apiClient';
import type { ActorIdentity } from '../services/contracts';
import { editorViewFromMode, writeEditorView } from '../ui/editor/viewPreference';
import { useMediaQuery } from './useMediaQuery';
import { useModalFocus } from './useModalFocus';

export interface TemplateLibraryStudioProps {
  activeActor: ActorIdentity;
  onProjectInstantiated: (project: TechPackProject) => Promise<void>;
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

export const TemplateLibraryStudio: React.FC<TemplateLibraryStudioProps> = ({ activeActor, onProjectInstantiated }) => {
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

  // Instantiate Project Form State
  const [showInstantiateModal, setShowInstantiateModal] = useState<boolean>(false);
  const [instStyleCode, setInstStyleCode] = useState<string>('');
  const [instStyleName, setInstStyleName] = useState<string>('');
  const [instSeason, setInstSeason] = useState<string>('');
  const [instEditingMode] = useState<EditingMode>('guided');
  const [instBaseUnit, setInstBaseUnit] = useState<MeasurementUnit>('cm');
  const [instSubmitting, setInstSubmitting] = useState<boolean>(false);
  const [instError, setInstError] = useState<string | null>(null);

  // Staff / Admin Governance Editor State
  const [showCreateDraftModal, setShowCreateDraftModal] = useState<boolean>(false);
  const [draftNameInput, setDraftNameInput] = useState<string>('');
  const [draftFamilyInput, setDraftFamilyInput] = useState<TemplateProductFamilyId>('tshirts_polos_knit_tops');
  const [draftCategoryInput, setDraftCategoryInput] = useState<ProductCategoryId>('tshirts_polos');
  const [draftProductTypeInput, setDraftProductTypeInput] = useState<string>('T-Shirt');
  const [draftSubtypeInput] = useState<string>('Custom Variant');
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
      if (request === listRequestRef.current)
        setErrorBanner(err instanceof Error ? err.message : 'Failed to load templates.');
    } finally {
      if (request === listRequestRef.current) setLoading(false);
    }
  }, [selectedFamily, lifecycleFilter, isStaffOrAdmin]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const createDraftDialog = useModalFocus(
    showCreateDraftModal,
    () => setShowCreateDraftModal(false),
    '#template-draft-name',
  );
  const instantiateDialog = useModalFocus(
    showInstantiateModal,
    () => setShowInstantiateModal(false),
    '#template-style-code',
  );

  const setTemplateDetail = useCallback((template: ProductTemplateBlueprint) => {
    setLoadedTemplate(template);
    setActiveComponentIds(template.defaultComponentBlockIds);
    setEditDraftName(template.name);
    setEditDraftDesc(template.description);
    setEditChangeSummary(template.changeSummary || '');
  }, []);

  useEffect(() => {
    void templates;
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
        if (current) setErrorBanner(error instanceof Error ? error.message : 'Could not open this template.');
      },
    );
    return () => {
      current = false;
    };
  }, [selectedTemplateId, templates, setTemplateDetail]);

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

  const availableTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const t of templates) {
      for (const tg of t.tags) {
        tagSet.add(tg);
      }
    }
    return Array.from(tagSet).sort();
  }, [templates]);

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

  const handleToggleComponentBlock = (componentId: string) => {
    setActiveComponentIds((prev) =>
      prev.includes(componentId) ? prev.filter((id) => id !== componentId) : [...prev, componentId],
    );
  };

  const handleResetComponentsToDefault = () => {
    if (!selectedTemplate) return;
    setActiveComponentIds(selectedTemplate.defaultComponentBlockIds);
  };

  function openCreatePackForm(template: ProductTemplateBlueprint) {
    setInstStyleCode('');
    setInstStyleName('');
    setInstSeason('');
    setInstBaseUnit(template.recommendedBaseUnit);
    setInstError(null);
    setShowInstantiateModal(true);
  }

  function backToTemplateResults() {
    setSelectedTemplateId(null);
    requestAnimationFrame(() => templateButtonRef.current?.focus());
  }

  const handleInstantiateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTemplate || instSubmitting) return;
    if (!instStyleCode.trim() || !instStyleName.trim()) {
      setInstError('Enter a style code and a style name.');
      return;
    }
    if (composedResult?.conflictReport.hasBlockingConflicts) {
      setInstError('Some selected parts cannot be used together. Review the part choices and try again.');
      return;
    }

    setInstSubmitting(true);
    setInstError(null);
    try {
      const res = await techPackApiClient.instantiateProjectFromTemplate({
        templateId: selectedTemplate.id,
        styleCode: instStyleCode.trim(),
        styleName: instStyleName.trim(),
        seasonOrCollection: instSeason.trim() || undefined,
        editingMode: instEditingMode,
        baseMeasurementUnit: instBaseUnit,
        activeComponentBlockIds: activeComponentIds,
      });
      setShowInstantiateModal(false);
      // The starting view chosen in the form becomes this person's view.
      writeEditorView(activeActor.userId, editorViewFromMode(instEditingMode));
      await onProjectInstantiated(res.project);
    } catch (err) {
      setInstError(err instanceof Error ? err.message : 'The pack could not be created. Try again.');
    } finally {
      setInstSubmitting(false);
    }
  };

  const handleOpenCustomBlankProduct = async () => {
    try {
      const id = 'tpl_j07_custom_blank_sewn_product';
      const detail = await techPackApiClient.getTemplateById(id);
      setSelectedTemplateId(id);
      setTemplateDetail(detail.template);
      openCreatePackForm(detail.template);
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : 'Could not open the blank template.');
    }
  };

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
      setStatusBanner(`Submitted "${res.template.name}" (v${res.template.versionLabel}) for Administrator review.`);
      await loadCatalog();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to submit template for review.');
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
      setStatusBanner(`Published "${res.template.name}" v${res.template.versionLabel} to the customer catalog.`);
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
      setStatusBanner(`Template "${res.template.name}" transitioned to state "${res.template.lifecycleState}".`);
      await loadCatalog();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to ${action} template.`);
    }
  };

  return (
    <div className="space-y-5" data-testid="template-library-studio">
      <section
        className={compact && selectedTemplateId ? 'hidden' : 'rounded-lg border border-hair bg-raised p-3 sm:p-5'}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-text">Templates</h1>
            <p className="mt-1 text-sm text-muted">
              Start with a drawing and a list of the measurements and materials to fill in.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleOpenCustomBlankProduct}
              data-testid="btn-start-custom-blank-product"
              className="studio-secondary text-sm"
            >
              <Sliders className="h-4 w-4" /> Start from scratch
            </button>
            {isStaffOrAdmin && (
              <button
                type="button"
                onClick={() => {
                  setDraftSourceTemplateId(selectedTemplate?.id || '');
                  setDraftNameInput(selectedTemplate ? `${selectedTemplate.name} Variant` : '');
                  setDraftError(null);
                  setShowCreateDraftModal(true);
                }}
                data-testid="btn-open-create-template-draft"
                className="studio-primary text-sm"
              >
                <Plus className="h-4 w-4" /> New template draft
              </button>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setSelectedTemplateId(null);
              }}
              data-testid="template-search-input"
              aria-label="Search templates"
              placeholder="Search templates"
              className="min-h-11 w-full rounded-lg border border-line-control bg-raised pl-9 pr-3 text-sm text-text"
            />
          </div>
          <select
            aria-label="Product type"
            value={selectedFamily}
            data-testid="template-family-select"
            onChange={(event) => {
              setSelectedFamily(event.target.value as TemplateProductFamilyId | 'all');
              setSelectedTag('all');
              setSelectedTemplateId(null);
            }}
            className="min-h-11 min-w-0 max-w-full rounded-lg border border-line-control bg-raised px-3 text-sm text-text"
          >
            <option value="all">All product types</option>
            {FAMILY_ORDER.map((family) => (
              <option key={family} value={family}>
                {TEMPLATE_PRODUCT_FAMILY_METADATA[family].label}
              </option>
            ))}
          </select>
          <details className="max-w-full">
            <summary className="studio-secondary w-fit cursor-pointer text-sm">More filters</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              <select
                aria-label="Filter templates by tag"
                value={selectedTag}
                onChange={(event) => {
                  setSelectedTag(event.target.value);
                  setSelectedTemplateId(null);
                }}
                className="min-h-11 min-w-0 max-w-full rounded-lg border border-line-control bg-raised px-3 text-sm text-text"
              >
                <option value="all">All tags</option>
                {availableTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
              {isStaffOrAdmin && (
                <select
                  aria-label="Template status"
                  value={lifecycleFilter}
                  onChange={(event) => {
                    setLifecycleFilter(event.target.value as TemplateLifecycleState | 'all');
                    setSelectedTag('all');
                    setSelectedTemplateId(null);
                  }}
                  data-testid="template-lifecycle-filter"
                  className="min-h-11 min-w-0 max-w-full rounded-lg border border-line-control bg-raised px-3 text-sm text-text"
                >
                  <option value="all">All statuses</option>
                  <option value="published">Published</option>
                  <option value="draft">Drafts</option>
                  <option value="pending_review">Waiting for review</option>
                  <option value="unpublished">Unpublished</option>
                  <option value="deprecated">Retired</option>
                  <option value="archived">Archived</option>
                </select>
              )}
            </div>
          </details>
        </div>
        <p role="status" className="mt-2 text-sm text-muted">
          {loading
            ? 'Loading templates…'
            : filteredTemplates.length === 1
              ? '1 template'
              : `${filteredTemplates.length} templates`}
        </p>
      </section>

      {errorBanner && (
        <div role="alert" className="border border-danger bg-surface px-4 py-3 font-mono text-xs text-danger">
          {errorBanner}
        </div>
      )}

      {statusBanner && (
        <div role="status" className="border border-done bg-surface px-4 py-3 font-mono text-xs text-done">
          {statusBanner}
        </div>
      )}

      {/* Main Split Workspace: Left Catalog List (5 cols) + Right Blueprint Inspector & Composer (7 cols) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Column: Template Cards List */}
        <section
          aria-label="Template results"
          className={
            compact && selectedTemplateId
              ? 'hidden'
              : 'space-y-2.5 lg:col-span-5 lg:max-h-[820px] lg:overflow-y-auto lg:pr-1'
          }
        >
          {loading ? (
            <div className="border border-hair bg-raised p-6 text-center font-mono text-xs text-muted">
              Loading templates…
            </div>
          ) : filteredTemplates.length === 0 ? (
            <div className="border border-hair bg-raised p-6 text-center font-mono text-xs text-muted">
              No templates match. Try another search or product type.
            </div>
          ) : (
            filteredTemplates.map((tpl) => {
              const isSelected = tpl.id === selectedTemplateId;
              return (
                <article
                  key={tpl.id}
                  className={`relative rounded-lg border p-3 transition-colors ${
                    isSelected ? 'border-line bg-raised ring-1 ring-focus' : 'border-hair bg-surface hover:bg-raised'
                  }`}
                >
                  <h2 className="break-words text-base font-bold text-text">
                    <button
                      type="button"
                      onClick={(event) => {
                        templateButtonRef.current = event.currentTarget;
                        setSelectedTemplateId(tpl.id);
                        if (compact) requestAnimationFrame(() => detailRegionRef.current?.focus());
                      }}
                      aria-controls="selected-template-details"
                      aria-pressed={isSelected}
                      data-testid={`template-card-${tpl.id}`}
                      className="text-left after:absolute after:inset-0 after:rounded-lg"
                    >
                      {tpl.name}
                    </button>
                  </h2>
                  <p className="mt-1 line-clamp-2 text-sm text-muted">{tpl.description}</p>
                  <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted">
                    <span>{tpl.measurementCount} measurements</span>
                    <span>{tpl.materialCount} material slots</span>
                    {tpl.lifecycleState !== 'published' && (
                      <span className="capitalize">{tpl.lifecycleState.replace(/_/g, ' ')}</span>
                    )}
                  </p>
                </article>
              );
            })
          )}
        </section>

        {/* Right Column: Rich Template Blueprint Inspector, Component Composer & Governance */}
        <section
          id="selected-template-details"
          ref={detailRegionRef}
          aria-label="Selected template"
          tabIndex={-1}
          className={compact && !selectedTemplateId ? 'hidden' : 'min-w-0 space-y-3 lg:col-span-7'}
        >
          {compact && selectedTemplateId && (
            <button type="button" onClick={backToTemplateResults} className="studio-secondary text-sm">
              Back to templates
            </button>
          )}
          {!selectedTemplate || !composedResult ? (
            <div className="border border-hair bg-raised p-8 text-center font-mono text-xs text-muted">
              {selectedTemplateId
                ? 'Opening template…'
                : 'Choose a template to see its measurements, materials and drawing.'}
            </div>
          ) : (
            <div
              className="space-y-5 rounded-lg border border-hair bg-raised p-3 sm:p-5"
              data-testid="template-detail-inspector"
            >
              {/* Header & Primary Instantiate Action */}
              <div className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h2 className="break-words text-xl font-bold text-text">{selectedTemplate.name}</h2>
                  <p className="mt-1 text-sm text-muted">{selectedTemplate.description}</p>
                  <p className="mt-1 text-sm text-muted">{selectedTemplate.intendedUse}</p>
                </div>

                <div className="flex flex-col gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={composedResult.conflictReport.hasBlockingConflicts}
                    onClick={() => openCreatePackForm(selectedTemplate)}
                    data-testid="btn-instantiate-from-template"
                    className="studio-primary text-sm"
                  >
                    <FileCheck2 className="h-4 w-4" />
                    Use this template
                  </button>
                  {isStaffOrAdmin && (
                    <button
                      type="button"
                      onClick={handleDuplicateSelectedAsDraft}
                      data-testid="btn-duplicate-template-draft"
                      className="studio-secondary text-sm"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Duplicate as Staff Draft
                    </button>
                  )}
                </div>
              </div>

              {/* 5-Pillar Template Governance Status — visible to RUN Staff & Admin only */}
              {isStaffOrAdmin && (
                <div
                  className="rounded-card border border-hair bg-surface p-3.5 space-y-2"
                  data-testid="template-five-pillars-panel"
                >
                  <h3 className="text-sm font-bold text-text">Template checks (Staff governance)</h3>
                  <div className="grid grid-cols-2 gap-2 text-xs xl:grid-cols-5">
                    <div className="rounded-button border border-hair bg-raised p-2">
                      <span className="block text-muted">File format</span>
                      <span className="font-bold text-done">
                        {localValidation?.pillars.schemaValidity.toUpperCase()}
                      </span>
                    </div>
                    <div className="rounded-button border border-hair bg-raised p-2">
                      <span className="block text-muted">Template structure</span>
                      <span className="font-bold text-done">
                        {localValidation?.pillars.structuralCompleteness.toUpperCase()}
                      </span>
                    </div>
                    <div className="rounded-button border border-hair bg-raised p-2">
                      <span className="block text-muted">Links between sections</span>
                      <span className="font-bold text-done break-words">
                        {localValidation?.pillars.implementationCorrectness.replace(/_/g, ' ').toUpperCase()}
                      </span>
                    </div>
                    <div className="rounded-button border border-hair bg-raised p-2">
                      <span className="block text-muted">Technical review</span>
                      <span className="font-bold text-warning break-words" data-testid="pillar-expert-review-status">
                        {selectedTemplate.qualityPillars.manufacturingContentVerification
                          .replace(/_/g, ' ')
                          .toUpperCase()}
                      </span>
                    </div>
                    <div className="rounded-button border border-warning bg-surface p-2">
                      <span className="block text-warning">Factory status</span>
                      <span
                        className="font-bold text-warning break-words"
                        data-testid="pillar-factory-validation-status"
                      >
                        {selectedTemplate.qualityPillars.factoryValidationStatus === 'not_factory_validated'
                          ? 'NOT FACTORY VALIDATED'
                          : selectedTemplate.qualityPillars.factoryValidationStatus.replace(/_/g, ' ').toUpperCase()}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Interactive Reusable Component Block Composer (§§5–6) */}
              <div className="border border-line bg-surface p-4 space-y-3" data-testid="component-block-composer">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-text">
                      Template parts ({activeComponentIds.length} selected)
                    </h3>
                    <p className="text-sm text-muted">
                      Choose the parts that fit your design. The template updates the drawing and lists of measurements
                      and materials.
                    </p>
                  </div>
                  <button type="button" onClick={handleResetComponentsToDefault} className="studio-secondary text-sm">
                    Reset parts
                  </button>
                </div>

                {selectedTemplate.compatibleComponentBlockIds.length === 0 ? (
                  <p className="font-mono text-xs text-muted">
                    This template uses a standalone construction structure with no swappable modular blocks.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {selectedTemplate.compatibleComponentBlockIds.map((cmpId) => {
                      const block: ReusableComponentBlock | undefined = REUSABLE_COMPONENT_BLOCK_LIBRARY[cmpId];
                      if (!block) return null;
                      const isActive = activeComponentIds.includes(cmpId);
                      return (
                        <label
                          key={cmpId}
                          data-testid={`toggle-component-${cmpId}`}
                          className={`flex items-start gap-2.5 border p-2.5 text-xs cursor-pointer ${
                            isActive ? 'border-line bg-raised font-semibold' : 'border-hair bg-surface text-muted'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isActive}
                            onChange={() => handleToggleComponentBlock(cmpId)}
                            className="mt-0.5"
                          />
                          <div>
                            <div className="font-mono text-[11px] font-bold text-text">{block.name}</div>
                            <div className="font-mono text-[10px] text-muted">
                              Category: {block.category.replace(/_/g, ' ')} · +{block.pomDefinitionIds.length} POM · +
                              {block.bomSlots.length} BOM · +{block.constructionBlocks.length} Seam
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                {/* Live Conflict / Dependency Diagnostics */}
                {composedResult.conflictReport.issues.length > 0 && (
                  <div
                    role="alert"
                    data-testid="component-conflict-alert"
                    className="border border-danger bg-surface p-3 space-y-1 font-mono text-xs text-danger"
                  >
                    <div className="font-bold uppercase">Component Composition Conflict Detected:</div>
                    {composedResult.conflictReport.issues.map((iss) => (
                      <div key={iss.message}>• {iss.message}</div>
                    ))}
                  </div>
                )}
              </div>

              {/* Editable 2D Technical Drawing Preview & Provenance (§11) */}
              <div className="border border-hair bg-surface p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-text">
                      2D Technical Flat Blueprint Preview ({activeDrawingView.toUpperCase()} VIEW)
                    </h3>
                    <p className="font-mono text-[10px] text-muted">
                      Asset Provenance: {selectedTemplate.drawingProvenance.sourceType} · License:{' '}
                      {selectedTemplate.drawingProvenance.license} · Editable Layers: Silhouette, Seamwork, Construction
                      Details, Callout Pins
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {(['front', 'back'] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setActiveDrawingView(v)}
                        className={`px-2.5 py-1 font-mono text-[10px] font-bold uppercase cursor-pointer ${
                          activeDrawingView === v
                            ? 'bg-accent text-on-accent'
                            : 'border border-hair bg-raised text-text'
                        }`}
                      >
                        {v} View
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  className="rounded-card border border-hair bg-[#FAF9F6] p-2 flex items-center justify-center overflow-hidden text-[#1D1F1A]"
                  data-testid="template-svg-preview"
                >
                  <img
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(previewSvg)}`}
                    alt={`${activeDrawingView} template preview`}
                    className="w-full max-w-[540px]"
                  />
                </div>
              </div>

              {/* Composed POM Landmarks, BOM Slots, Construction Seams & Section Applicability */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="border border-hair bg-surface p-3.5 space-y-2">
                  <h4 className="font-mono text-xs font-bold uppercase text-text">
                    Measurement points ({composedResult.composedTemplate.pomDefinitionIds.length})
                  </h4>
                  <ul
                    data-scroll-region
                    aria-label="Measurement points"
                    className="space-y-1 font-mono text-[11px] text-text max-h-48 overflow-y-auto"
                  >
                    {composedResult.composedTemplate.pomDefinitionIds.map((pomId) => {
                      const pom = POM_TEMPLATE_LIBRARY[pomId];
                      return (
                        <li key={pomId} className="flex items-center justify-between gap-2 border-b border-hair pb-1">
                          <span>
                            <strong>{pom?.pomCode ?? pomId}</strong> · {pom?.name ?? pomId}
                          </span>
                          <span className="text-[10px] text-warning">value: missing</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div className="border border-hair bg-surface p-3.5 space-y-2">
                  <h4 className="font-mono text-xs font-bold uppercase text-text">
                    Materials and construction ({composedResult.composedTemplate.bomSlots.length} materials ·{' '}
                    {composedResult.composedTemplate.constructionBlocks.length} seams)
                  </h4>
                  <ul
                    data-scroll-region
                    aria-label="Materials and construction details"
                    className="space-y-1 font-mono text-[11px] text-text max-h-48 overflow-y-auto"
                  >
                    {composedResult.composedTemplate.bomSlots.map((slot) => (
                      <li
                        key={slot.slotId}
                        className="flex items-center justify-between gap-2 border-b border-hair pb-1"
                      >
                        <span>
                          <strong>{slot.partCode}</strong> · {slot.componentName}
                        </span>
                        <span className="text-[10px] text-muted">{slot.consumptionUnit} (missing)</span>
                      </li>
                    ))}
                    {composedResult.composedTemplate.constructionBlocks.map((con) => (
                      <li
                        key={con.blockId}
                        className="flex items-center justify-between gap-2 border-b border-hair pb-1"
                      >
                        <span>
                          <strong>{con.operationCode}</strong> · {con.areaOrSeam}
                        </span>
                        <span className="text-[10px] text-text">{con.suggestedStitchTypeIso}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Section Applicability & "What Must Still Be Supplied" Checklist (§§2, 7) */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="border border-hair bg-raised p-3.5 space-y-2">
                  <h4 className="font-mono text-xs font-bold uppercase text-text">
                    Category Section Applicability Rules
                  </h4>
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                    {Object.entries(selectedTemplate.sectionApplicability).map(([sec, level]) => (
                      <div key={sec} className="flex items-center justify-between border border-hair px-2 py-1">
                        <span className="uppercase text-text">{sec.replace(/_/g, ' ')}</span>
                        <span
                          className={`font-bold ${
                            level === 'not_applicable'
                              ? 'text-muted line-through'
                              : level === 'required'
                                ? 'text-text'
                                : 'text-warning'
                          }`}
                        >
                          {level.toUpperCase()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border border-hair bg-surface p-3.5 space-y-1.5">
                  <h4 className="font-mono text-xs font-bold uppercase text-warning">
                    What Must Still Be Supplied After Instantiation
                  </h4>
                  <ul className="space-y-1 font-mono text-[11px] text-warning">
                    <li>• Base-size garment/product dimensions &amp; +/- QC tolerances</li>
                    <li>• Per-size grading increments or grading formulas</li>
                    <li>• Exact fabric fiber composition %, GSM weight &amp; cuttable width</li>
                    <li>• Marker consumption per unit, wastage % &amp; approved suppliers</li>
                    <li>• Seam allowance widths, SPI stitch densities &amp; lab test results</li>
                  </ul>
                </div>
              </div>

              {/* Staff & Administrator Governance & Version Publishing Controls (§§14–15, 22) */}
              {isStaffOrAdmin && (
                <div className="border-t-2 border-line pt-4 space-y-3" data-testid="template-governance-panel">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-text">
                        Staff &amp; Administrator Template Governance (Role: {activeActor.role.toUpperCase()})
                      </h3>
                      <p className="font-mono text-[11px] text-muted">
                        Published template versions are immutable. Editing a published template branches a new draft
                        version; only Administrators can publish to customers.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                    <div className="sm:col-span-4">
                      <label htmlFor="template-edit-name" className="mb-1 block text-sm font-semibold text-muted">
                        Template Name
                      </label>
                      <input
                        type="text"
                        id="template-edit-name"
                        value={editDraftName}
                        onChange={(e) => setEditDraftName(e.target.value)}
                        data-testid="gov-edit-template-name"
                        className="w-full border border-hair px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label
                        htmlFor="template-edit-description"
                        className="mb-1 block text-sm font-semibold text-muted"
                      >
                        Description
                      </label>
                      <input
                        type="text"
                        id="template-edit-description"
                        value={editDraftDesc}
                        onChange={(e) => setEditDraftDesc(e.target.value)}
                        className="w-full border border-hair px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label htmlFor="template-edit-summary" className="mb-1 block text-sm font-semibold text-muted">
                        Version Change Summary
                      </label>
                      <input
                        type="text"
                        id="template-edit-summary"
                        value={editChangeSummary}
                        onChange={(e) => setEditChangeSummary(e.target.value)}
                        data-testid="gov-edit-change-summary"
                        placeholder="Describe changes for audit & version log..."
                        className="w-full border border-hair px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {selectedTemplate.lifecycleState === 'published' ? (
                      <button
                        type="button"
                        onClick={() => handleSaveTemplateDraftChanges(true)}
                        data-testid="btn-branch-new-draft-version"
                        className="inline-flex items-center gap-1.5 border border-line bg-surface px-3 py-1.5 font-mono text-xs font-bold text-text hover:bg-wash cursor-pointer"
                      >
                        <GitBranch className="h-3.5 w-3.5" />
                        Branch New Draft Version (v{selectedTemplate.versionNumber + 1}.0.0-draft)
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleSaveTemplateDraftChanges(false)}
                          data-testid="btn-save-template-draft"
                          className="inline-flex items-center gap-1.5 border border-line bg-surface px-3 py-1.5 font-mono text-xs font-bold text-text hover:bg-wash cursor-pointer"
                        >
                          Save Draft Changes
                        </button>
                        <button
                          type="button"
                          onClick={handleSubmitForReview}
                          data-testid="btn-submit-template-review"
                          className="inline-flex items-center gap-1.5 border border-line bg-surface px-3 py-1.5 font-mono text-xs font-bold text-text cursor-pointer"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Submit for Admin Review
                        </button>
                      </>
                    )}

                    {isAdmin && (
                      <>
                        {selectedTemplate.lifecycleState !== 'published' && (
                          <button
                            type="button"
                            onClick={handlePublishTemplate}
                            data-testid="btn-admin-publish-template"
                            className="inline-flex items-center gap-1.5 bg-done px-3 py-1.5 font-mono text-xs font-bold text-white cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Publish Version (Admin)
                          </button>
                        )}
                        {selectedTemplate.lifecycleState === 'published' && (
                          <button
                            type="button"
                            onClick={() => handleLifecycleAction('unpublish')}
                            data-testid="btn-admin-unpublish-template"
                            className="border border-warning bg-surface px-2.5 py-1.5 font-mono text-xs font-semibold text-warning cursor-pointer"
                          >
                            Unpublish
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleLifecycleAction('deprecate')}
                          className="border border-hair bg-raised px-2.5 py-1.5 font-mono text-xs text-muted cursor-pointer"
                        >
                          Deprecate
                        </button>
                        <button
                          type="button"
                          onClick={() => handleLifecycleAction('archive')}
                          className="border border-danger bg-surface px-2.5 py-1.5 font-mono text-xs text-danger cursor-pointer"
                        >
                          Archive
                        </button>
                      </>
                    )}
                  </div>

                  {/* Immutable Version History */}
                  {templateVersions.length > 0 && (
                    <div className="border border-hair bg-surface p-3">
                      <div className="font-mono text-[10px] font-bold uppercase text-muted mb-1.5">
                        Immutable Published Version Snapshots ({templateVersions.length})
                      </div>
                      <div className="space-y-1 font-mono text-[11px]">
                        {templateVersions.map((ver) => (
                          <div
                            key={ver.id}
                            className="flex flex-wrap items-center justify-between gap-2 border-b border-hair pb-1"
                          >
                            <span>
                              <strong>v{ver.versionLabel}</strong> ({ver.lifecycleState}) — {ver.changeSummary}
                            </span>
                            <span className="text-[10px] text-muted">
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
        </section>
      </div>

      {/* Modal: Instantiate Project from Template */}
      {showInstantiateModal && selectedTemplate && (
        <div
          ref={instantiateDialog}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Create project from template"
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4"
        >
          <div
            className="max-h-[calc(100dvh-2rem)] w-full max-w-xl overflow-y-auto rounded-xl border border-line-control bg-raised p-4 shadow-xl sm:p-6"
            data-testid="modal-instantiate-template"
          >
            <h2 className="font-display text-lg font-bold text-text">Create a pack from this template</h2>
            <p className="mt-1 text-sm text-muted">
              Using <strong>{selectedTemplate.name}</strong>. You’ll fill in the measurements and material details in
              your new pack.
            </p>

            <form onSubmit={handleInstantiateProject} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="template-style-code" className="mb-1 block text-sm font-semibold text-text">
                    Style code (required)
                  </label>
                  <input
                    type="text"
                    id="template-style-code"
                    required
                    value={instStyleCode}
                    onChange={(e) => setInstStyleCode(e.target.value)}
                    data-testid="inst-style-code-input"
                    className="min-h-11 w-full rounded-lg border border-line-control bg-raised px-3 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="template-style-name" className="mb-1 block text-sm font-semibold text-text">
                    Style name (required)
                  </label>
                  <input
                    type="text"
                    id="template-style-name"
                    required
                    value={instStyleName}
                    onChange={(e) => setInstStyleName(e.target.value)}
                    data-testid="inst-style-name-input"
                    className="min-h-11 w-full rounded-lg border border-line-control bg-raised px-3 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="template-season" className="mb-1 block text-sm font-semibold text-text">
                    Season or collection
                  </label>
                  <input
                    type="text"
                    id="template-season"
                    value={instSeason}
                    onChange={(e) => setInstSeason(e.target.value)}
                    className="min-h-11 w-full rounded-button border border-line-control bg-surface px-3 text-sm text-text"
                  />
                </div>
                <div>
                  <label htmlFor="template-base-unit" className="mb-1 block text-sm font-semibold text-text">
                    Measurement unit
                  </label>
                  <select
                    id="template-base-unit"
                    value={instBaseUnit}
                    onChange={(e) => setInstBaseUnit(e.target.value as MeasurementUnit)}
                    className="min-h-11 w-full rounded-button border border-line-control bg-surface px-3 text-sm text-text"
                  >
                    <option value="cm">Centimetres (cm)</option>
                    <option value="in">Inches (in)</option>
                    <option value="mm">Millimetres (mm)</option>
                  </select>
                </div>
              </div>

              {instError && (
                <p role="alert" className="rounded-lg border border-danger bg-surface p-3 text-sm text-danger">
                  {instError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowInstantiateModal(false)}
                  className="studio-secondary text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={instSubmitting}
                  data-testid="btn-confirm-instantiate-project"
                  className="studio-primary text-sm"
                >
                  {instSubmitting ? 'Creating pack…' : 'Create pack'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Staff / Admin Create Master Template Draft */}
      {showCreateDraftModal && isStaffOrAdmin && (
        <div
          ref={createDraftDialog}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Create template draft"
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4"
        >
          <div
            className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-line-control bg-raised p-4 shadow-xl sm:p-6"
            data-testid="modal-create-template-draft"
          >
            <h2 className="font-display text-lg font-bold text-text">Create a template draft</h2>
            <p className="mt-1 text-sm text-muted">
              Staff and administrators can see this draft. Customers can see it after an administrator publishes it.
            </p>

            <form onSubmit={handleCreateTemplateDraft} className="mt-4 space-y-3">
              <div>
                <label htmlFor="template-draft-name" className="mb-1 block text-sm font-semibold text-text">
                  Template name (required)
                </label>
                <input
                  type="text"
                  id="template-draft-name"
                  required
                  value={draftNameInput}
                  onChange={(e) => setDraftNameInput(e.target.value)}
                  data-testid="new-draft-name-input"
                  className="min-h-11 w-full rounded-lg border border-line-control bg-raised px-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="template-draft-family" className="mb-1 block text-sm font-semibold text-text">
                    Product family
                  </label>
                  <select
                    id="template-draft-family"
                    value={draftFamilyInput}
                    onChange={(e) => {
                      const fam = e.target.value as TemplateProductFamilyId;
                      setDraftFamilyInput(fam);
                      setDraftCategoryInput(TEMPLATE_PRODUCT_FAMILY_METADATA[fam].canonicalCategories[0]);
                    }}
                    className="min-h-11 w-full rounded-lg border border-line-control bg-raised px-3 text-sm"
                  >
                    {FAMILY_ORDER.map((f) => (
                      <option key={f} value={f}>
                        {TEMPLATE_PRODUCT_FAMILY_METADATA[f].code}. {TEMPLATE_PRODUCT_FAMILY_METADATA[f].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="template-draft-type" className="mb-1 block text-sm font-semibold text-text">
                    Product name
                  </label>
                  <input
                    type="text"
                    id="template-draft-type"
                    value={draftProductTypeInput}
                    onChange={(e) => setDraftProductTypeInput(e.target.value)}
                    className="min-h-11 w-full rounded-lg border border-line-control bg-raised px-3 text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="template-draft-description" className="mb-1 block text-sm font-semibold text-text">
                  Description
                </label>
                <textarea
                  id="template-draft-description"
                  rows={2}
                  value={draftDescriptionInput}
                  onChange={(e) => setDraftDescriptionInput(e.target.value)}
                  className="min-h-16 w-full rounded-lg border border-line-control bg-raised px-3 py-2 text-sm"
                />
              </div>

              {draftError && (
                <p role="alert" className="rounded-lg border border-danger bg-surface p-3 text-sm text-danger">
                  {draftError}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateDraftModal(false)}
                  className="studio-secondary text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={draftSubmitting}
                  data-testid="btn-confirm-create-draft"
                  className="studio-primary text-sm"
                >
                  {draftSubmitting ? 'Saving draft…' : 'Save draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
