import { MoreHorizontal } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { DialogTrigger, type Key } from 'react-aria-components';
import { PRODUCT_CATEGORY_CATALOG } from '../../domain/categories';
import type { ProductCategoryId } from '../../domain/schemas';
import { GARMENT_ART, GarmentPicture } from '../art/garments';
import { Button } from '../components/Button';
import { CheckboxRow } from '../components/CheckboxRow';
import { type Choice, ChoiceCards } from '../components/ChoiceCards';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { MeasureField } from '../components/MeasureField';
import { Menu, MenuItem } from '../components/Menu';
import { SearchField } from '../components/SearchField';
import { Select, SelectItem } from '../components/Select';
import { Sheet } from '../components/Sheet';
import { StatusChip } from '../components/StatusChip';
import { StepFlow } from '../components/StepFlow';
import { Tab, TabList, TabPanel, Tabs } from '../components/Tabs';
import { TextField } from '../components/TextField';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-6 rounded-panel bg-surface p-8">
      <h2 className="font-display text-[22px] font-bold">{title}</h2>
      {children}
    </section>
  );
}

/**
 * One of each building block, for the end-to-end checks and for looking at.
 * Opened with /?view=ui-kit, and only in development (src/main.tsx). Part 2
 * (/?view=ui-kit&part=2) holds the Plan 2 blocks, so each page keeps one
 * main button.
 */
export function UiKitPage() {
  if (new URLSearchParams(window.location.search).get('part') === '2') return <UiKitPartTwo />;
  return <UiKitPartOne />;
}

function UiKitPartOne() {
  const [chest, setChest] = useState<number | null>(52.5);
  const [tolerance, setTolerance] = useState<number | null>(1);
  const [soldInEu, setSoldInEu] = useState(true);
  const [forChildren, setForChildren] = useState(false);

  return (
    <main className="min-h-screen bg-bg font-display text-body text-text">
      <div className="mx-auto flex max-w-3xl flex-col gap-16 px-6 py-16">
        <header className="flex flex-col gap-3">
          <p className="font-mono text-[13px] text-muted">[ Development only ]</p>
          <h1 className="font-display text-[28px] font-bold">Building blocks</h1>
          <p className="text-muted">One of each piece the new screens are built from.</p>
        </header>

        <Section title="Buttons">
          <div className="flex flex-wrap gap-3">
            <Button variant="primary">Save measurement</Button>
            <Button>Back</Button>
            <Button variant="quiet">Skip for now</Button>
          </div>
        </Section>

        <Section title="Measurement boxes">
          <MeasureField
            id="chest-width"
            label="Chest width"
            value={chest}
            unit="cm"
            onChange={setChest}
            description="Lay flat. Measure 2 cm below the armhole, side to side."
          />
          <p className="text-muted">
            Saved value: <span data-testid="chest-width-value">{chest ?? 'empty'}</span>
          </p>
          <MeasureField
            label="Allowed difference"
            value={tolerance}
            unit="cm"
            onChange={setTolerance}
            description="How far a sample may be off and still pass."
          />
        </Section>

        <Section title="Tick boxes">
          <div className="flex flex-col gap-1">
            <CheckboxRow
              label="Sold in the EU"
              description="Adds the EU label rules."
              isSelected={soldInEu}
              onChange={setSoldInEu}
            />
            <CheckboxRow label="Made for children" isSelected={forChildren} onChange={setForChildren} />
          </div>
        </Section>

        <Section title="Tabs">
          <Tabs>
            <TabList aria-label="View">
              <Tab id="simple">Simple</Tab>
              <Tab id="expert">Expert</Tab>
            </TabList>
            <TabPanel id="simple">One measurement at a time.</TabPanel>
            <TabPanel id="expert">Every size side by side.</TabPanel>
          </Tabs>
        </Section>

        <Section title="Status">
          <div className="flex flex-wrap gap-3">
            <StatusChip tone="done">Done</StatusChip>
            <StatusChip tone="todo">To do</StatusChip>
            <StatusChip tone="warning">Check this</StatusChip>
            <StatusChip tone="error">Needs fixing</StatusChip>
          </div>
        </Section>

        <Section title="Dialog">
          <DialogTrigger>
            <Button>Open a dialog</Button>
            <Dialog title="Remove this measurement?">
              {(close) => (
                <>
                  <p>Chest width will be taken out of every size. You can undo this.</p>
                  <div className="flex flex-wrap justify-end gap-3">
                    <Button onPress={close}>Keep it</Button>
                    <Button variant="primary" onPress={close}>
                      Remove
                    </Button>
                  </div>
                </>
              )}
            </Dialog>
          </DialogTrigger>
        </Section>
      </div>
    </main>
  );
}

const SAMPLE_CHOICES: Choice[] = [
  {
    id: 'tee',
    name: 'T-shirt',
    help: 'Short sleeves, round neck.',
    picture: <GarmentPicture categoryId="tshirts_polos" decorative className="size-24" />,
  },
  {
    id: 'hoodie',
    name: 'Hoodie',
    help: 'Pullover with a hood.',
    picture: <GarmentPicture categoryId="hoodies_sweatshirts" decorative className="size-24" />,
  },
  {
    id: 'bag',
    name: 'Bag',
    help: 'Backpacks and sewn bags.',
    picture: <GarmentPicture categoryId="bags_packs" decorative className="size-24" />,
  },
];

function UiKitPartTwo() {
  const [menuChoice, setMenuChoice] = useState('nothing yet');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Key | null>('changed');
  const [choice, setChoice] = useState<string | null>(null);
  const [flowOpen, setFlowOpen] = useState(false);
  const [productName, setProductName] = useState('');
  const [unit, setUnit] = useState<Key | null>('cm');
  const [flowResult, setFlowResult] = useState('nothing yet');

  return (
    <main className="min-h-screen bg-bg font-display text-body text-text">
      <div className="mx-auto flex max-w-3xl flex-col gap-16 px-6 py-16">
        <header className="flex flex-col gap-3">
          <p className="font-mono text-[13px] text-muted">[ Development only ]</p>
          <h1 className="font-display text-[28px] font-bold">More building blocks</h1>
          <p className="text-muted">The pieces the Projects home and the new-pack flow are built from.</p>
        </header>

        <Section title="More menu">
          <div className="flex items-center justify-between gap-4">
            <span>Trail hoodie</span>
            <Menu
              label="More for Trail hoodie"
              onAction={(key) => setMenuChoice(String(key))}
              trigger={
                <Button variant="quiet" aria-label="More for Trail hoodie">
                  <MoreHorizontal aria-hidden className="size-6" />
                </Button>
              }
            >
              <MenuItem id="Rename">Rename</MenuItem>
              <MenuItem id="Duplicate">Duplicate</MenuItem>
              <MenuItem id="Download a copy">Download a copy</MenuItem>
              <MenuItem id="Archive">Archive</MenuItem>
            </Menu>
          </div>
          <p className="text-muted">
            Chosen: <span data-testid="menu-choice">{menuChoice}</span>
          </p>
        </Section>

        <Section title="Search">
          <SearchField
            label="Search your tech packs"
            value={search}
            onChange={setSearch}
            placeholder="Name or style code"
          />
          <p className="text-muted">
            Searching for: <span data-testid="search-text">{search || 'nothing'}</span>
          </p>
        </Section>

        <Section title="Choose from a list">
          <Select label="Sort by" value={sort} onChange={setSort}>
            <SelectItem id="changed">Last changed</SelectItem>
            <SelectItem id="name">Name</SelectItem>
            <SelectItem id="code">Style code</SelectItem>
          </Select>
        </Section>

        <Section title="Choice cards">
          <ChoiceCards label="What are you making?" choices={SAMPLE_CHOICES} value={choice} onChange={setChoice} />
          <p className="text-muted">
            Chosen: <span data-testid="choice-value">{choice ?? 'nothing yet'}</span>
          </p>
        </Section>

        <Section title="Garment drawings">
          <ul data-testid="garment-gallery" className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3">
            {(Object.keys(GARMENT_ART) as ProductCategoryId[]).map((id) => (
              <li key={id} className="flex flex-col items-center gap-2 text-center">
                <GarmentPicture categoryId={id} className="size-24 text-text" />
                <span className="font-mono text-[13px] text-muted">{PRODUCT_CATEGORY_CATALOG[id].label}</span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Side drawer">
          <DialogTrigger>
            <Button>Open alerts</Button>
            <Sheet title="Alerts">
              <p>Your pack Trail hoodie was accepted by RUN APPAREL.</p>
              <p className="text-muted">You have no other alerts.</p>
            </Sheet>
          </DialogTrigger>
        </Section>

        <Section title="Empty state">
          <EmptyState
            testId="empty-state"
            picture={<GarmentPicture categoryId="hoodies_sweatshirts" decorative className="size-28" />}
            pictureLabel="A hoodie drawn in thin lines"
            message="You have no tech packs yet."
            actionLabel="Start your first tech pack"
            onAction={() => setFlowOpen(true)}
          />
        </Section>

        <Section title="Steps">
          <Button onPress={() => setFlowOpen(true)}>Open the step flow</Button>
          <p className="text-muted">
            Made: <span data-testid="flow-result">{flowResult}</span>
          </p>
          <Sheet title="New sample pack" width="wide" isOpen={flowOpen} onOpenChange={setFlowOpen}>
            {(close) => (
              <StepFlow
                label="New sample pack"
                finishLabel="Create sample pack"
                onFinish={() => {
                  setFlowResult(`${productName}, ${String(unit)}`);
                  close();
                }}
                steps={[
                  {
                    id: 'name',
                    title: 'Name it',
                    isComplete: productName.trim() !== '',
                    whyNotComplete: 'Type a product name to go on.',
                    content: (
                      <TextField
                        label="Product name"
                        description="For example, Trail hoodie."
                        value={productName}
                        onChange={setProductName}
                      />
                    ),
                  },
                  {
                    id: 'unit',
                    title: 'Pick a unit',
                    content: (
                      <Select label="Measuring unit" value={unit} onChange={setUnit}>
                        <SelectItem id="cm">cm</SelectItem>
                        <SelectItem id="mm">mm</SelectItem>
                        <SelectItem id="in">in</SelectItem>
                      </Select>
                    ),
                  },
                  {
                    id: 'check',
                    title: 'Ready to start',
                    content: (
                      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                        <dt className="text-muted">Name</dt>
                        <dd>{productName}</dd>
                        <dt className="text-muted">Unit</dt>
                        <dd>{String(unit)}</dd>
                      </dl>
                    ),
                  },
                ]}
              />
            )}
          </Sheet>
        </Section>
      </div>
    </main>
  );
}
