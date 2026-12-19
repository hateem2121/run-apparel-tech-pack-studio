# Size Grading Engine & Formula Rules (Prompt 05 §6)

## 1. Five Grading Methods (`GradingMethod`)

The grading engine (`src/domain/measurementEngine.ts`) supports five explicit grading modes per Point of Measure:

1. **`manual`** — Each size cell is entered independently by the technical designer; automatic propagation does not overwrite size cells.
2. **`incremental`** — Uniform symmetric step grading outward from the designated Base Size (`BASE + (sizeIndex - baseSizeIndex) * stepIncrement`).
3. **`asymmetric_per_size`** — Non-uniform jump grading where each size transition specifies its own step delta (`perSizeStepIncrements[sizeCode]`), accumulated outward from the Base Size toward smaller sizes (e.g. `XS`, `XXS`) and larger sizes (e.g. `L`, `XL`, `2XL`). This reflects real apparel pattern grading where `L -> XL` often jumps `2.5 cm` while `S -> M` jumps `1.5 cm`.
4. **`formula`** — Safe deterministic arithmetic expression evaluated per size using:
   - Built-in variables: `BASE` (this POM's base size value), `INDEX` (signed step distance from base size), `ABS_INDEX` (`|INDEX|`), `STEP` (`stepIncrement`), `SIZE_ORDER` (0-based sort order).
   - Cross-POM variables: Any other POM's `pomCode` (e.g., `CHEST_WIDTH * 0.5 + 1.2` or `A * 0.45`) or `POM_<CODE>`, resolved at the target size!
5. **`not_applicable`** — Single-size / one-size-fits-all (`OSFA`) or non-graded accessory dimension; only the base size carries a value.

---

## 2. Safe Deterministic Expression Parser & Circular Dependency Detection

- **No `eval` or `Function`**: `evaluateGradingFormula` uses a custom recursive-descent tokenizer and parser supporting `+`, `-`, `*`, `/`, unary `+`/`-`, parentheses `(...)`, numeric literals, and upper-case variable identifiers.
- **Circular Reference Detection**: Before evaluating cross-POM formulas across a project (`recalculateAllProjectPoms`), `detectPomFormulaCircularDependencies` builds a directed dependency graph of POM codes and runs depth-first cycle detection. Any cycle (e.g., `POM_A` references `POM_B` and `POM_B` references `POM_A`) is blocked from infinite recursion, reported in `circularCycles`, and flagged as a blocking `VAL-POM-006` validation error.

---

## 3. Manual Override Protection (`isManualOverride`)

- Any individual graded size cell (`gradedValues[sizeCode]`) can be manually edited and locked (`isManualOverride: true`).
- When `calculateGradedMeasurementsForPom` or `recalculateAllProjectPoms` runs (and `respectManualOverrides` is `true`, the default), any cell with `isManualOverride: true` is preserved untouched.
- Users can explicitly unlock a manually overridden cell (`unlockGradedCellOverride`) to return it to formula/step calculation.
