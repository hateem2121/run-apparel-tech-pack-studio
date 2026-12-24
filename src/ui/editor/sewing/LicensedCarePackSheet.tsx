import { useEffect, useState } from 'react';
import {
  CARE_SYMBOL_DOMAIN_LABELS,
  CARE_SYMBOL_DOMAINS,
  CARE_SYMBOL_LEGAL_NOTICE,
  CARE_SYMBOL_SOURCE_BADGES,
  type CareSymbolDomain,
  type CareSymbolSource,
  extractSafeCareGlyphFromSvg,
  type WorkspaceCareSymbolPack,
} from '../../../domain/careSymbols';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { CareSymbolIcon } from '../../components/CareSymbolStrip';
import { CheckboxRow } from '../../components/CheckboxRow';
import { ChoiceCards } from '../../components/ChoiceCards';
import { Sheet } from '../../components/Sheet';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';

export type LicensedCarePackSheetProps = {
  isOpen: boolean;
  pack: WorkspaceCareSymbolPack | null;
  canManage: boolean;
  onPackChange(next: WorkspaceCareSymbolPack | null): void;
  onClose(): void;
};

export function LicensedCarePackSheet({ isOpen, pack, canManage, onPackChange, onClose }: LicensedCarePackSheetProps) {
  const [packName, setPackName] = useState(pack?.packName ?? '');
  const [licenseHolder, setLicenseHolder] = useState(pack?.licenseHolder ?? '');
  const [licenseReference, setLicenseReference] = useState(pack?.licenseReference ?? '');
  const [licenseConfirmed, setLicenseConfirmed] = useState(pack?.licenseConfirmed ?? false);
  const [activeSource, setActiveSource] = useState<CareSymbolSource>(pack?.activeSource ?? 'neutral_astm');
  const [glyphs, setGlyphs] = useState<Partial<Record<CareSymbolDomain, string>>>(pack?.glyphs ?? {});
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPackName(pack?.packName ?? '');
    setLicenseHolder(pack?.licenseHolder ?? '');
    setLicenseReference(pack?.licenseReference ?? '');
    setLicenseConfirmed(pack?.licenseConfirmed ?? false);
    setActiveSource(pack?.activeSource ?? 'neutral_astm');
    setGlyphs(pack?.glyphs ?? {});
    setFeedback(null);
  }, [isOpen, pack]);

  if (!isOpen) return null;

  const allFiveUploaded = CARE_SYMBOL_DOMAINS.every((domain) => Boolean(glyphs[domain]?.trim()));

  const handleFilePicked = async (domain: CareSymbolDomain, file: File | null) => {
    if (!file) return;
    setFeedback(null);
    if (!file.name.toLowerCase().endsWith('.svg') && file.type !== 'image/svg+xml') {
      setFeedback({
        tone: 'error',
        text: `Choose an SVG file for ${CARE_SYMBOL_DOMAIN_LABELS[domain].toLowerCase()}.`,
      });
      return;
    }
    if (file.size > 64 * 1024) {
      setFeedback({ tone: 'error', text: 'Each SVG file must be 64 KB or smaller.' });
      return;
    }
    try {
      const text = await file.text();
      setGlyphs((prev) => ({ ...prev, [domain]: text }));
    } catch {
      setFeedback({ tone: 'error', text: 'Could not read that SVG file.' });
    }
  };

  const handleSourceToggle = async (nextSource: CareSymbolSource) => {
    setActiveSource(nextSource);
    if (!pack || !canManage) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await techPackApiClient.setCareSymbolSource(nextSource);
      onPackChange(res.pack);
      setFeedback({
        tone: 'info',
        text:
          nextSource === 'licensed_iso3758'
            ? 'Switched to your licensed ISO 3758 pack.'
            : 'Switched back to neutral ASTM D5489-aligned symbols.',
      });
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Could not change symbol source.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSavePack = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await techPackApiClient.saveCareSymbolPack({
        packName,
        licenseHolder,
        licenseReference,
        licenseConfirmed,
        activeSource: 'licensed_iso3758',
        glyphs,
      });
      onPackChange(res.pack);
      setActiveSource(res.pack.activeSource);
      setFeedback({ tone: 'info', text: 'Licensed ISO 3758 pack saved and active for this workspace.' });
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Could not save symbol pack.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRemovePack = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await techPackApiClient.deleteCareSymbolPack();
      onPackChange(null);
      setActiveSource('neutral_astm');
      setGlyphs({});
      setPackName('');
      setLicenseHolder('');
      setLicenseReference('');
      setLicenseConfirmed(false);
      setFeedback({ tone: 'info', text: 'Removed licensed pack. Neutral ASTM D5489-aligned symbols are active.' });
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Could not remove symbol pack.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Care symbol pack"
      width="wide"
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-6">
          <p className="text-label text-muted">
            Use our neutral ASTM D5489-aligned icons by default, or upload your own licensed GINETEX ISO 3758 SVG pack
            for this workspace.
          </p>

          {feedback && <StatusMessage message={feedback.text} tone={feedback.tone} />}

          <section className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <h3 className="text-body font-semibold">Active symbol set</h3>
            <ChoiceCards
              label="Active symbol set"
              hideLabel
              value={activeSource}
              onChange={(next) => {
                if (next === 'licensed_iso3758' && (!pack || !canManage || busy)) {
                  setFeedback({
                    tone: 'error',
                    text: 'Upload all five SVG icons and save your licensed pack first.',
                  });
                  return;
                }
                void handleSourceToggle(next as CareSymbolSource);
              }}
              choices={[
                {
                  id: 'neutral_astm',
                  name: CARE_SYMBOL_SOURCE_BADGES.neutral_astm,
                  help: 'Built in and ready to use with no licence needed.',
                },
                {
                  id: 'licensed_iso3758',
                  name: CARE_SYMBOL_SOURCE_BADGES.licensed_iso3758,
                  help: pack
                    ? `Uses your uploaded pack (${pack.packName}).`
                    : 'Upload all five SVG icons below to turn this on.',
                },
              ]}
            />
          </section>

          <section className="flex flex-col gap-4 rounded-card bg-surface p-4">
            <div className="flex flex-col gap-1">
              <h3 className="text-body font-semibold">Licensed ISO 3758 SVG pack</h3>
              <p className="text-label text-muted">
                Every SVG is checked and cleaned before saving. Scripts, links and photos are blocked.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Pack name"
                placeholder="e.g. Acme GINETEX 2026"
                value={packName}
                maxLength={120}
                isReadOnly={!canManage}
                onChange={setPackName}
              />
              <TextField
                label="Licence holder (optional)"
                placeholder="e.g. Acme Apparel Ltd"
                value={licenseHolder}
                maxLength={160}
                isReadOnly={!canManage}
                onChange={setLicenseHolder}
              />
              <TextField
                label="Licence reference (optional)"
                placeholder="e.g. GINETEX-2026-0412"
                value={licenseReference}
                maxLength={120}
                isReadOnly={!canManage}
                onChange={setLicenseReference}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {CARE_SYMBOL_DOMAINS.map((domain) => {
                const rawSvg = glyphs[domain];
                const previewGlyph = rawSvg ? extractSafeCareGlyphFromSvg(rawSvg) : null;
                return (
                  <div
                    key={domain}
                    className="flex items-center justify-between gap-3 rounded-card border border-line bg-raised p-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-button border border-line bg-surface">
                        {previewGlyph ? (
                          <CareSymbolIcon
                            glyph={previewGlyph}
                            label={`${CARE_SYMBOL_DOMAIN_LABELS[domain]} preview`}
                            sizeClass="h-7 w-7"
                          />
                        ) : (
                          <span className="font-mono text-micro text-muted">SVG</span>
                        )}
                      </div>
                      <div className="flex flex-col">
                        <span className="text-label font-semibold text-text">{CARE_SYMBOL_DOMAIN_LABELS[domain]}</span>
                        <span className="text-micro text-muted">{rawSvg ? 'SVG loaded' : 'Not uploaded yet'}</span>
                      </div>
                    </div>
                    {canManage && (
                      <label className="inline-flex min-h-9 cursor-pointer items-center rounded-button border border-line-control bg-raised px-3 text-meta font-medium text-text hover:bg-wash">
                        <span>{rawSvg ? 'Replace' : 'Upload'}</span>
                        <input
                          type="file"
                          accept=".svg,image/svg+xml"
                          aria-label={`Upload ${CARE_SYMBOL_DOMAIN_LABELS[domain]} SVG`}
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0] ?? null;
                            void handleFilePicked(domain, file);
                            e.currentTarget.value = '';
                          }}
                        />
                      </label>
                    )}
                  </div>
                );
              })}
            </div>

            <CheckboxRow
              label="I confirm our brand holds a valid GINETEX ISO 3758 licence for these SVG files."
              isSelected={licenseConfirmed}
              isDisabled={!canManage}
              onChange={setLicenseConfirmed}
            />

            {!canManage && (
              <p className="text-label text-muted">
                Only workspace owners or administrators can upload or remove a licensed pack.
              </p>
            )}
          </section>

          <p className="text-micro text-muted">{CARE_SYMBOL_LEGAL_NOTICE}</p>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {canManage && pack ? (
              <Button variant="quiet" className="text-danger" isDisabled={busy} onPress={() => void handleRemovePack()}>
                Remove licensed pack
              </Button>
            ) : (
              <span />
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="quiet" onPress={close}>
                Close
              </Button>
              {canManage && (
                <Button
                  variant="primary"
                  isDisabled={busy || !packName.trim() || !licenseConfirmed || !allFiveUploaded}
                  onPress={() => void handleSavePack()}
                >
                  Save licensed pack
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </Sheet>
  );
}
