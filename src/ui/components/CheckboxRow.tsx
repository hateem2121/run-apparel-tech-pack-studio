import { Check } from 'lucide-react';

export type CheckboxRowProps = {
  label: string;
  isSelected: boolean;
  onChange(next: boolean): void;
  description?: string;
  isDisabled?: boolean;
  inputTestId?: string;
};

/** The whole row, at least 44px tall, is the target, not just the little box. */
export function CheckboxRow({ label, isSelected, onChange, description, isDisabled, inputTestId }: CheckboxRowProps) {
  return (
    <label className="group relative flex min-h-11 w-full cursor-pointer items-start gap-3 rounded-button px-3 py-2.5 outline-hidden hover:bg-wash has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
      <input
        type="checkbox"
        checked={isSelected}
        disabled={isDisabled}
        data-testid={inputTestId}
        onChange={(e) => onChange(e.target.checked)}
        className="absolute inset-0 z-10 m-0 size-full cursor-pointer appearance-none border-0 bg-transparent outline-hidden disabled:cursor-not-allowed"
      />
      <span
        aria-hidden
        className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-chip border-2 ${
          isSelected ? 'border-btn-bg bg-btn-bg' : 'border-line-control bg-raised'
        }`}
      >
        {isSelected && <Check className="size-4 text-btn-text" strokeWidth={3} />}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-body text-text">{label}</span>
        {description && <span className="text-[15px] text-muted">{description}</span>}
      </span>
    </label>
  );
}
