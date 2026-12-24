import { z } from 'zod';
import { IsoDateSchema } from './sampleSchemas';

/**
 * Costing sheet (gap list item 7). Kept out of the pack: it lives in its own table and only staff and
 * admin can read or save it (Hateem, 29 Nov 2026). Costs are in one cost currency; quotes are in a
 * quote currency at a rate typed by hand with its date (no paid rate feed).
 */

const CurrencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code such as PKR');

const money = z.number().min(0).nullable().default(null);

const CostLineSchema = z.object({
  id: z.string().min(1),
  bomEntryId: z.string().optional(),
  description: z.string().max(140).default(''),
  consumption: z.number().min(0).nullable().default(null),
  unit: z.string().max(16).default(''),
  wastePct: z.number().min(0).max(100).default(0),
  /** Price per consumption unit, in the cost currency. */
  unitPrice: money,
  supplierQuoteRef: z.string().max(80).default(''),
});
export type CostLine = z.infer<typeof CostLineSchema>;

export const FactoryQuoteSchema = z.object({
  id: z.string().min(1),
  party: z.string().max(140).default(''),
  /** Price per piece in the quote currency. */
  price: money,
  incoterm: z.enum(['FOB', 'CIF', 'DDP', 'EXW', 'other']).default('FOB'),
  customIncotermLabel: z.string().max(80).optional(),
  moq: z.number().int().min(0).nullable().default(null),
  leadTimeDays: z.number().int().min(0).nullable().default(null),
  validUntil: IsoDateSchema.optional(),
  notes: z.string().max(300).default(''),
});
export type FactoryQuote = z.infer<typeof FactoryQuoteSchema>;

export const MoqTierSchema = z.object({
  id: z.string().min(1),
  /** Minimum order quantity for this volume break tier (e.g. 300, 500, 1000). */
  minQuantity: z.number().int().min(1),
  /** Optional target FOB per garment in the active tier currency. */
  targetUnitFob: money,
  /** Optional unit-cost adjustment for this tier (negative for volume discount, positive for small-run surcharge). */
  unitCostAdjustment: z.number().finite().nullable().default(null),
  /** Optional short label for the tier (e.g. "Pilot run", "Core bulk"). */
  label: z.string().max(60).default(''),
});
export type MoqTier = z.infer<typeof MoqTierSchema>;

const LandedCostInputsSchema = z.object({
  /** Freight per garment in the active tier currency. */
  freightPerUnit: money,
  /** Import duty / tariff percentage applied to unit FOB (0–200%). */
  dutyPct: z.number().min(0).max(200).nullable().default(null),
  /** Cargo insurance per garment in the active tier currency. */
  insurancePerUnit: money,
});
export type LandedCostInputs = z.infer<typeof LandedCostInputsSchema>;

export const PurchaseOrderDraftSchema = z.object({
  poNumber: z.string().max(80).default(''),
  vendorName: z.string().max(140).default(''),
  vendorAddress: z.string().max(400).default(''),
  paymentTerms: z.string().max(140).default(''),
  incoterm: z.string().max(80).default(''),
  exFactoryDate: IsoDateSchema.optional(),
  destinationPort: z.string().max(120).default(''),
  selectedQuoteId: z.string().max(80).optional(),
  unitPrice: money,
});
export type PurchaseOrderDraft = z.infer<typeof PurchaseOrderDraftSchema>;

const OrderQuantitySourceSchema = z.enum(['po', 'manual']);
export type OrderQuantitySource = z.infer<typeof OrderQuantitySourceSchema>;

export const CostingSheetSchema = z.object({
  costCurrency: CurrencyCodeSchema.default('PKR'),
  quoteCurrency: CurrencyCodeSchema.default('USD'),
  /** Cost-currency units per one quote-currency unit, for example 280 PKR per 1 USD. */
  exchangeRate: z.number().positive().nullable().default(null),
  exchangeRateDate: IsoDateSchema.optional(),
  orderQuantity: z.number().int().min(0).nullable().default(null),
  /** Controls whether order quantity syncs from project.orderQuantities ('po') or uses the manual input ('manual'). Defaults to PO sync when PO quantities exist. */
  orderQuantitySource: OrderQuantitySourceSchema.optional(),
  materialLines: z.array(CostLineSchema).default([]),
  labourCmt: money,
  washingFinishing: money,
  embellishment: money,
  packaging: money,
  testing: money,
  otherDirect: money,
  overheadPct: z.number().min(0).max(500).default(0),
  /** Margin on the selling price: price = cost / (1 - margin). */
  marginPct: z.number().min(0).max(95).default(0),
  moqTiers: z.array(MoqTierSchema).default([]),
  landedCosts: LandedCostInputsSchema.default(() => ({
    freightPerUnit: null,
    dutyPct: null,
    insurancePerUnit: null,
  })),
  quotes: z.array(FactoryQuoteSchema).default([]),
  purchaseOrderDraft: PurchaseOrderDraftSchema.optional(),
  notes: z.string().max(1000).default(''),
});
export type CostingSheet = z.infer<typeof CostingSheetSchema>;

/** Brand-safe target costing sheet: omits internal factory labour, overhead, margin, and staff notes. */
export const BrandCostingSheetSchema = CostingSheetSchema.omit({
  labourCmt: true,
  overheadPct: true,
  marginPct: true,
  notes: true,
});
export type BrandCostingSheet = z.infer<typeof BrandCostingSheetSchema>;

export type CostingSheetLike = CostingSheet | BrandCostingSheet;
export type CostingAudience = 'staff' | 'brand';

/** Strips internal factory cost fields so customer responses never carry them. */
export function toBrandCostingSheet(sheet: CostingSheetLike): BrandCostingSheet {
  return BrandCostingSheetSchema.parse(sheet);
}

export interface StoredCosting<TSheet extends CostingSheetLike = CostingSheet> {
  projectId: string;
  sheet: TSheet;
  audience?: CostingAudience;
  stateVersion: number;
  updatedAt: string | null;
  updatedByUserId: string | null;
}
