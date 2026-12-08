import { LoanOfferDef, VesselClassDef, VesselClassId } from '@/sim/types';

export const MAX_BERTHS = 5;

export const VESSEL_CLASSES: Record<VesselClassId, VesselClassDef> = {
  coastal_bucket: {
    id: 'coastal_bucket',
    name: 'Starter Boat',
    tier: 1,
    tagline: 'Your first 10×6 cruise boat — room for up to 2 decks & 24 guests before you outgrow it.',
    baseWidth: 10,
    baseHeight: 6,
    baseDecks: 1,
    maxWidth: 12,
    maxHeight: 7,
    maxDecks: 2,
    maxCapacity: 24,
    purchaseCost: 0,
    tradeInValue: 4000,
    widenHullCost: 3000,
    stampDeckCost: 4500,
    minStars: 1,
    minVoyages: 0,
  },
  party_ferry: {
    id: 'party_ferry',
    name: 'Party Cruise Ship',
    tier: 2,
    tagline: 'Mid-size 12×8 ship built for buffets, blackjack tables, Lido pools & up to 3 decks (60 guests).',
    baseWidth: 12,
    baseHeight: 8,
    baseDecks: 2,
    maxWidth: 14,
    maxHeight: 9,
    maxDecks: 3,
    maxCapacity: 60,
    purchaseCost: 18000,
    tradeInValue: 12000,
    widenHullCost: 6000,
    stampDeckCost: 8000,
    minStars: 1,
    minVoyages: 1,
  },
  resort_liner: {
    id: 'resort_liner',
    name: 'Ocean Resort Liner',
    tier: 3,
    tagline: 'Grand 16×10 ocean liner with structural ballast for Michelin dining, Deluxe Suites & 4 decks.',
    baseWidth: 16,
    baseHeight: 10,
    baseDecks: 3,
    maxWidth: 18,
    maxHeight: 11,
    maxDecks: 4,
    maxCapacity: 120,
    purchaseCost: 55000,
    tradeInValue: 35000,
    widenHullCost: 10000,
    stampDeckCost: 14000,
    minStars: 2,
    minVoyages: 2,
  },
  mega_leviathan: {
    id: 'mega_leviathan',
    name: 'Mega-Cruise Leviathan',
    tier: 4,
    tagline: 'Towering 30×12 floating city built for 6 stacked decks and perpetual international-waters casinos.',
    baseWidth: 30,
    baseHeight: 12,
    baseDecks: 4,
    maxWidth: 33,
    maxHeight: 13,
    maxDecks: 6,
    maxCapacity: 240,
    purchaseCost: 160000,
    tradeInValue: 100000,
    widenHullCost: 18000,
    stampDeckCost: 24000,
    minStars: 3,
    minVoyages: 4,
  },
  tiamat: {
    id: 'tiamat',
    name: 'Tiamat Class',
    tier: 5,
    tagline: 'A berth-filling flagship with an ocean-blue hull, 12 decks and twin aft wings around an open stern promenade. Delivered at full size with no structural upgrades.',
    baseWidth: 70,
    baseHeight: 12,
    baseDecks: 12,
    maxWidth: 70,
    maxHeight: 12,
    maxDecks: 12,
    maxCapacity: 600,
    purchaseCost: 200000,
    tradeInValue: 150000,
    widenHullCost: 0,
    stampDeckCost: 0,
    fixedStructure: true,
    minStars: 4,
    minVoyages: 6,
  },
};

/** Extend existing Leviathans without stretching or moving their authored rooms. */
export function resolveSavedHullWidth(vessel: VesselClassId, width: number): number {
  if (vessel === 'tiamat') return Math.max(width, VESSEL_CLASSES.tiamat.baseWidth);
  return vessel === 'mega_leviathan' && width >= 20 && width <= 22 ? Math.round(width * 1.5) : width;
}

export const VESSEL_ORDER: VesselClassId[] = [
  'coastal_bucket',
  'party_ferry',
  'resort_liner',
  'mega_leviathan',
  'tiamat',
];

/** Free boats can be released without generating cash from repeated purchases. */
export function vesselSaleValue(id: VesselClassId): number {
  const vessel = VESSEL_CLASSES[id];
  return Math.min(vessel.purchaseCost, vessel.tradeInValue);
}

export const LOAN_OFFERS: LoanOfferDef[] = [
  {
    id: 'starter_loan',
    name: 'Harbor Credit Line',
    principal: 5000,
    interestRate: 0.18,
    paymentPerDay: 590,
    minStars: 1,
    description: 'Working capital to add cabins, hire crew, or stamp Deck 2. 18% simple interest.',
  },
  {
    id: 'shipyard_loan',
    name: 'Shipyard Refit Mortgage',
    principal: 18000,
    interestRate: 0.22,
    paymentPerDay: 1464,
    minStars: 2,
    description: 'Finance a Party Ferry or Resort Liner upgrade now and pay it off from cruise profits. 22% simple interest.',
  },
  {
    id: 'syndicate_bond',
    name: 'Offshore Casino Bond',
    principal: 50000,
    interestRate: 0.28,
    paymentPerDay: 3200,
    minStars: 3,
    description: 'Unlimited maritime credit at 28% — borrow anytime to build your Mega-Cruise Leviathan!',
  },
];
