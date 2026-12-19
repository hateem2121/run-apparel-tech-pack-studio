import { useEffect, useRef, useState } from 'react';
import type { TechPackProject } from '../../../domain/schemas';
import { Tab, TabList, TabPanel, Tabs } from '../../components/Tabs';
import { SEWING_STEP } from '../../copy/terms';
import {
  focusElementSafely,
  resolveSewingFocusPlan,
  VALIDATION_HIGHLIGHT_MS,
  type ConsumeFocusTarget,
  type PendingFocusTarget,
  type SewingTabKey,
} from '../focusTarget';
import { ArtworkTab } from './ArtworkTab';
import { LabelsCareTab } from './LabelsCareTab';
import { PackingTab } from './PackingTab';
import { QualityTab } from './QualityTab';
import { SewingTab } from './SewingTab';

export type SewingStepProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onCreateSample?: (project: TechPackProject) => Promise<void>;
  focusTarget?: PendingFocusTarget | null;
  onConsumeFocusTarget?: ConsumeFocusTarget;
};

/**
 * Step 4, Sewing, artwork, labels and care, packing and quality (Plan 3, Task 6).
 * Five calm tabs inside the step; plain words for stitch types first, legal wording
 * and languages kept on market label sheets.
 */
export function SewingStep({
  project,
  isReadOnly,
  actorId,
  onChange,
  onCreateSample,
  focusTarget,
  onConsumeFocusTarget,
}: SewingStepProps) {
  const [selectedTab, setSelectedTab] = useState<SewingTabKey>('sewing');
  const [highlightedEntityId, setHighlightedEntityId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const lastConsumedNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!highlightedEntityId) return;
    const timer = window.setTimeout(() => setHighlightedEntityId(null), VALIDATION_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightedEntityId]);

  useEffect(() => {
    if (!focusTarget) return;
    const plan = resolveSewingFocusPlan(focusTarget, project);
    if (!plan) return;
    if (lastConsumedNonceRef.current === focusTarget.nonce) return;

    if (!plan.found) {
      lastConsumedNonceRef.current = focusTarget.nonce;
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    if (selectedTab !== plan.tab) {
      setSelectedTab(plan.tab);
      return;
    }

    lastConsumedNonceRef.current = focusTarget.nonce;

    if (!plan.highlightEntityId) {
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    setHighlightedEntityId(plan.highlightEntityId);
    requestAnimationFrame(() => {
      const el = containerRef.current?.querySelector<HTMLElement>(
        `[data-entity-id="${CSS.escape(plan.highlightEntityId!)}"]`,
      );
      if (el) {
        focusElementSafely(el, { isReadOnly: true, fallbackEl: el });
      }
    });
    onConsumeFocusTarget?.(focusTarget.nonce, false);
  }, [focusTarget, onConsumeFocusTarget, project, selectedTab]);

  const clearHighlight = () => setHighlightedEntityId(null);

  return (
    <div ref={containerRef} data-testid="sewing-step">
      <Tabs
        selectedKey={selectedTab}
        onSelectionChange={key => setSelectedTab(String(key) as SewingTabKey)}
      >
        <TabList aria-label="Sewing, artwork, labels, packing and quality">
          <Tab id="sewing">{SEWING_STEP.tabSewing}</Tab>
          <Tab id="artwork">{SEWING_STEP.tabArtwork}</Tab>
          <Tab id="labels">{SEWING_STEP.tabLabels}</Tab>
          <Tab id="packing">{SEWING_STEP.tabPacking}</Tab>
          <Tab id="quality">{SEWING_STEP.tabQuality}</Tab>
        </TabList>

        <TabPanel id="sewing">
          <SewingTab
            project={project}
            isReadOnly={isReadOnly}
            actorId={actorId}
            onChange={onChange}
            highlightedEntityId={selectedTab === 'sewing' ? highlightedEntityId : null}
            onClearHighlight={clearHighlight}
          />
        </TabPanel>

        <TabPanel id="artwork">
          <ArtworkTab
            project={project}
            isReadOnly={isReadOnly}
            actorId={actorId}
            onChange={onChange}
            highlightedEntityId={selectedTab === 'artwork' ? highlightedEntityId : null}
            onClearHighlight={clearHighlight}
          />
        </TabPanel>

        <TabPanel id="labels">
          <LabelsCareTab
            project={project}
            isReadOnly={isReadOnly}
            actorId={actorId}
            onChange={onChange}
            highlightedEntityId={selectedTab === 'labels' ? highlightedEntityId : null}
            onClearHighlight={clearHighlight}
          />
        </TabPanel>

        <TabPanel id="packing">
          <PackingTab project={project} isReadOnly={isReadOnly} actorId={actorId} onChange={onChange} />
        </TabPanel>

        <TabPanel id="quality">
          <QualityTab
            project={project}
            isReadOnly={isReadOnly}
            actorId={actorId}
            onChange={onChange}
            onCreateSample={onCreateSample}
            highlightedEntityId={selectedTab === 'quality' ? highlightedEntityId : null}
            onClearHighlight={clearHighlight}
          />
        </TabPanel>
      </Tabs>
    </div>
  );
}
