import type { TechPackProject } from '../../../domain/schemas';
import { Tab, TabList, TabPanel, Tabs } from '../../components/Tabs';
import { SEWING_STEP } from '../../copy/terms';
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
}: SewingStepProps) {
  return (
    <div data-testid="sewing-step">
      <Tabs defaultSelectedKey="sewing">
        <TabList aria-label="Sewing, artwork, labels, packing and quality">
          <Tab id="sewing">{SEWING_STEP.tabSewing}</Tab>
          <Tab id="artwork">{SEWING_STEP.tabArtwork}</Tab>
          <Tab id="labels">{SEWING_STEP.tabLabels}</Tab>
          <Tab id="packing">{SEWING_STEP.tabPacking}</Tab>
          <Tab id="quality">{SEWING_STEP.tabQuality}</Tab>
        </TabList>

        <TabPanel id="sewing">
          <SewingTab project={project} isReadOnly={isReadOnly} actorId={actorId} onChange={onChange} />
        </TabPanel>

        <TabPanel id="artwork">
          <ArtworkTab project={project} isReadOnly={isReadOnly} actorId={actorId} onChange={onChange} />
        </TabPanel>

        <TabPanel id="labels">
          <LabelsCareTab project={project} isReadOnly={isReadOnly} actorId={actorId} onChange={onChange} />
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
          />
        </TabPanel>
      </Tabs>
    </div>
  );
}
