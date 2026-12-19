import type { ReactNode } from 'react';
import { Label, RadioButton, RadioField, RadioGroup, Text } from 'react-aria-components';

export type Choice = {
  id: string;
  name: string;
  /** One plain line of help. */
  help?: string;
  picture?: ReactNode;
};

export type ChoiceCardsProps = {
  label: string;
  choices: Choice[];
  value: string | null;
  onChange(value: string): void;
  /** Keeps the label for screen readers only, when a heading above already says it. */
  hideLabel?: boolean;
};

/**
 * Pick one of a few cards, each with a picture, a name and one line of help.
 * The whole card is the target; arrow keys move between cards. The card's
 * name is what screen readers announce, and the help line describes it.
 */
export function ChoiceCards({ label, choices, value, onChange, hideLabel }: ChoiceCardsProps) {
  return (
    <RadioGroup value={value} onChange={onChange} className="flex flex-col gap-3">
      <Label className={hideLabel ? 'sr-only' : 'text-body font-semibold text-text'}>{label}</Label>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]">
        {choices.map((choice) => (
          <RadioField key={choice.id} value={choice.id} className="flex">
            {/*
             * The label is the whole card, so a tap anywhere on it chooses it
             * (React Aria counts a press only inside the label's own box). The
             * help line is hidden from the name but still describes the radio.
             */}
            <RadioButton className="flex min-h-11 w-full cursor-pointer flex-col gap-1 rounded-card border border-line-control bg-raised p-3 outline-hidden transition-colors duration-(--ui) ease-ui short:gap-0.5 short:p-2 data-hovered:bg-wash data-selected:bg-wash data-selected:outline-2 data-selected:outline-solid data-selected:outline-text data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-offset-2 data-focus-visible:outline-focus">
              {choice.picture && (
                <span
                  aria-hidden
                  className="mb-1 flex h-24 w-full items-center justify-center text-text sm:aspect-square sm:h-auto short:mb-0 short:aspect-auto short:h-10"
                >
                  {choice.picture}
                </span>
              )}
              <span className="text-body font-semibold text-text short:text-[15px] short:leading-tight">
                {choice.name}
              </span>
              {choice.help && (
                <Text
                  slot="description"
                  aria-hidden="true"
                  className="text-[15px] text-muted short:line-clamp-1 short:text-[13px] short:leading-tight"
                >
                  {choice.help}
                </Text>
              )}
            </RadioButton>
          </RadioField>
        ))}
      </div>
    </RadioGroup>
  );
}
