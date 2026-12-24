import { Languages } from 'lucide-react';
import { PORTAL_LANGUAGES, type PortalLanguageCode } from '../../domain/factoryTranslation';
import { Select, SelectItem } from '../components/Select';

export type FactoryLanguageSelectProps = {
  value: PortalLanguageCode;
  onChange(next: PortalLanguageCode): void;
};

export function FactoryLanguageSelect({ value, onChange }: FactoryLanguageSelectProps) {
  return (
    <div className="flex items-center gap-1.5" data-testid="factory-portal-header-translate">
      <Languages className="size-4 shrink-0 text-muted" aria-hidden />
      <Select
        label="Translate portal"
        hideLabel
        compact
        buttonTestId="factory-portal-language-select"
        value={value}
        onChange={(key) => {
          if (key !== null) onChange(String(key) as PortalLanguageCode);
        }}
      >
        {PORTAL_LANGUAGES.map((lang) => (
          <SelectItem key={lang.code} id={lang.code} lang={lang.code} dir={lang.dir}>
            {lang.nativeLabel}
          </SelectItem>
        ))}
      </Select>
    </div>
  );
}
