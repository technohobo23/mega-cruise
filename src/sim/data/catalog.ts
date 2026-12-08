import {
  CruiseLengthDef,
  CruiseLengthId,
  ProgressionTier,
  RoomDef,
  RoomTypeId,
  StaffRole,
  TechDef,
  TechId,
  TierUnlockDef,
} from '@/sim/types';
import { FOOD_VENUES, FOOD_VENUE_IDS } from '@/sim/data/foodVenues';

export const STARTING_FOOTPRINT = { width: 10, height: 6, decks: 1 };

export const PROGRESSION_TIERS: TierUnlockDef[] = [
  {
    tier: 1,
    name: 'Tier 1 — Starter Boat',
    requirementLabel: 'Starting Ship (1★)',
    minStars: 1,
    vesselClassId: 'coastal_bucket',
    summary: 'Build your first deck: leave a hallway from the Gangway, add Cabins, Food, Toilets & Slots, and profit on Voyage #1.',
    unlocks: [
      'Passenger Cabin (Lv 1: Single) & Crew Cabin',
      'Hot Dog Stand, Pizza Stand, Sushi Bar, Bar & Restroom (Toilet)',
      'Entertainment (Lv 1: unattended Slot Floor or live Show Lounge)',
      'Starter Crew: Janitor, Short Order Cook, Bartender, Entertainer & Builder',
      '1-Day Harbor Trip (Bait Bay)',
    ],
  },
  {
    tier: 2,
    name: 'Tier 2 — Party Cruise Ship',
    requirementLabel: 'Reach 2★ Rating OR Buy Party Cruise Ship',
    minStars: 2,
    vesselClassId: 'party_ferry',
    summary: 'Unlocks the Tier-2 upgrade ceiling (buy each license in Ship Upgrades), Smart Manager AI, Lido Pools, and 2-Day cruises.',
    unlocks: [
      'Click-to-Upgrade Lv 2 Rooms: Double Cabin, Seafood Buffet, Blackjack',
      'Specialty Restaurants: Hibachi, Steak House, Mexican, Italian, Thai & Chinese',
      'New Zones: Pool, Pool Deck, Cabanas, top-deck Waterslide Park & Security Brig',
      'Smart Manager Auto-Crew AI + Casino Dealers',
      'Ship Mechanics for underway repairs',
      '2-Day Weekend Cruise + Mid-Voyage Flag Hot-Swap',
    ],
  },
  {
    tier: 3,
    name: 'Tier 3 — Ocean Resort Liner',
    requirementLabel: 'Reach 3★ Rating OR Buy Ocean Resort Liner',
    minStars: 3,
    vesselClassId: 'resort_liner',
    summary: 'Unlocks the Tier-3 luxury licenses (buy in Ship Upgrades), Medical Bays, Executive Chefs, and multi-port ocean voyages.',
    unlocks: [
      'Click-to-Upgrade Lv 3 Rooms: Deluxe Suite & Michelin Restaurant',
      'New Zone: Medical Bay (Plague Defense)',
      'Elite Crew: Executive Chef & Ship Medic (Waiters hire from Day 1)',
      '5-Day Week Voyage + Multi-Port Routes (up to 4 Stops)',
    ],
  },
  {
    tier: 4,
    name: 'Tier 4 — Mega-Cruise Leviathan',
    requirementLabel: 'Reach 4★ Rating OR Buy Mega-Leviathan',
    minStars: 4,
    vesselClassId: 'mega_leviathan',
    summary: 'A floating city: Broadway theaters and the Perpetual International-Waters Casino Cruise!',
    unlocks: [
      'Max-Tier Upgrade: Grand Theater (4 guests/cell) + headline Entertainers',
      'ENDGAME: Perpetual Casino Cruise (∞ Days until Return to Dock!)',
      'Up to 4-Stop Global Port Cycles',
    ],
  },
  {
    tier: 5,
    name: 'Tier 5 — Tiamat Class',
    requirementLabel: 'Reach 5★ Rating OR Buy Tiamat Class',
    minStars: 5,
    vesselClassId: 'tiamat',
    summary: 'The largest flagship: a berth-length hull and 12 decks, delivered at full size.',
    unlocks: [
      'Tiamat Class: 70×12 build grid across 12 decks',
      'Twin aft wings, an open stern canyon and a lower promenade',
      'Up to 600 guests · No structural upgrades',
    ],
  },
];

export const CRUISE_LENGTHS: Record<CruiseLengthId, CruiseLengthDef> = {
  day_trip: {
    id: 'day_trip',
    name: 'Day Tripper (1-Day Loop)',
    shortLabel: '1 Day',
    days: 1,
    secondsPerDay: 24,
    fareMultiplier: 1.0,
    maxStops: 1,
    unlockCost: 0,
    minVoyages: 0,
    minStars: 1,
    description: 'Quick starter loop (~24s). 1 port of call. Sail out, watch guests spend, survive an event, and review your Balance Sheet.',
  },
  weekend: {
    id: 'weekend',
    name: 'Weekend Getaway (2-Day Run)',
    shortLabel: '2 Days',
    days: 2,
    secondsPerDay: 28,
    fareMultiplier: 1.75,
    maxStops: 2,
    unlockCost: 0,
    minVoyages: 0,
    minStars: 2,
    description: 'Auto-unlocks at Tier 2 (2★ or Party Ferry). Up to 2 ports. Bigger fares and deeper buffet & casino spend.',
  },
  week_liner: {
    id: 'week_liner',
    name: 'Week Voyage (5-Day Run)',
    shortLabel: '5 Days',
    days: 5,
    secondsPerDay: 30,
    fareMultiplier: 3.6,
    maxStops: 4,
    unlockCost: 0,
    minVoyages: 0,
    minStars: 3,
    description: 'Auto-unlocks at Tier 3 (3★ or Resort Liner). Default multi-day voyage — up to 4 ports with escalating chaos.',
  },
  perpetual: {
    id: 'perpetual',
    name: 'ENDGAME: Perpetual Casino Cruise (∞)',
    shortLabel: '∞ Perpetual',
    days: null,
    secondsPerDay: 28,
    fareMultiplier: 0.75,
    maxStops: 99,
    unlockCost: 0,
    minVoyages: 0,
    minStars: 4,
    description: 'Auto-unlocks at Tier 4 (4★ or Mega-Leviathan). Cycles every port on your itinerary until YOU hit Return to Dock!',
  },
};

export const CRUISE_LENGTH_ORDER: CruiseLengthId[] = [
  'day_trip',
  'weekend',
  'week_liner',
  'perpetual',
];

export const SHIP_CLASSES: { stars: number; name: string; minReputation: number }[] = [
  { stars: 1, name: 'Starter Boat', minReputation: 0 },
  { stars: 2, name: 'Party Cruise', minReputation: 18 },
  { stars: 3, name: 'Ocean Liner', minReputation: 48 },
  { stars: 4, name: 'Mega-Cruise', minReputation: 90 },
  { stars: 5, name: 'Floating City', minReputation: 145 },
];

export const ROOM_CATALOG: Record<RoomTypeId, RoomDef> = {
  ...FOOD_VENUES,
  bunk: {
    id: 'bunk',
    name: 'Passenger Cabin (Lv 1: Single)',
    shortLabel: 'SINGLE',
    category: 'cabin',
    cost: 600,
    costPerCell: 100,
    upkeepPerDay: 45,
    color: 0x3b6ea5,
    accentColor: 0x7cb8f7,
    countMode: 'per_room',
    capacity: 1,
    baseFare: 180,
    staffCapacity: 0,
    servePerCell: 0,
    minCells: 1,
    hungerRelief: 0,
    boredomRelief: 0,
    healthRelief: 0.2,
    happinessBonus: 0,
    // Day Tripper→Bait Bay (24s), spotless/self-serve: onboard ≈ spendPerRoom×24/26 ≈ $180 ticket.
    spendPerRoom: 195,
    messRate: 1.3,
    requiredTier: 1,
    upgradesTo: 'cabin',
    upgradeCost: 1000,
    preferredRole: 'housekeeping',
    description:
      'Fixed +1 passenger/room ($180 ticket · $207 Ocean View! · ~$180 cabin onboard on a Day Trip). Sails without Housekeeping, but uncovered Singles filthy→spend & Happy drag over ~1 voyage day. Click later to upgrade in-place → Double → Deluxe Suite.',
    chaosHint: 'Upgrades in-place into Double Cabin & Deluxe Suite.',
  },
  staff_cabin: {
    id: 'staff_cabin',
    name: 'Crew Cabin',
    shortLabel: 'CREW',
    category: 'ops',
    cost: 600,
    costPerCell: 200,
    upkeepPerDay: 40,
    color: 0x5c6b7a,
    accentColor: 0xaab9c9,
    countMode: 'per_room',
    capacity: 0,
    staffCapacity: 1,
    servePerCell: 0,
    minCells: 2,
    hungerRelief: 0,
    boredomRelief: 0,
    healthRelief: 0.2,
    happinessBonus: 0,
    spendPerRoom: 0,
    messRate: 0,
    requiredTier: 1,
    description:
      'Crew housing (min 2 cells): 1 bunk per cell (2→2, 3→3, 4→4). Bigger Crew Cabins = more hires! No dirt — crew keep their own bunks.',
    chaosHint: 'Unlocks below-deck crew gossip & bunk drama.',
  },
  snack: {
    id: 'snack',
    name: 'Food Area (Lv 1: Snack Bar)',
    shortLabel: 'SNACK',
    category: 'food',
    cost: 500,
    costPerCell: 200,
    upkeepPerDay: 50,
    color: 0xc27c38,
    accentColor: 0xf7b96b,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 4,
    staffCapacity: 0,
    servePerCell: 2,
    minCells: 1,
    hungerRelief: 2.6,
    boredomRelief: 0.2,
    healthRelief: 0,
    happinessBonus: 0.3,
    spendPerRoom: 55,
    messRate: 1.8,
    requiredTier: 1,
    upgradesTo: 'cocktail_bar',
    upgradeOptions: ['cocktail_bar', 'buffet'],
    upgradeCost: 900,
    upgradeCosts: { cocktail_bar: 900, buffet: 2100 },
    preferredRole: 'short_order_cook',
    operatingRoles: ['short_order_cook'],
    /** No vending-machine floor — Fed is cook covering/required only (0 cooks → CLOSED). */
    unstaffedMultiplier: 0,
    strictCoverageThroughput: true,
    cellsPerStaff: 4,
    description:
      'Serves 2 guests/cell ($55/guest). Needs Short Order Cooks (1 per 4 cells) — Fed scales with coverage (half crew → half feed; none → closed). Janitor optional for dirt, not for throughput.',
    chaosHint: 'Branches in-place into a Cocktail Bar or Seafood Buffet; either path has distinct art and staffing.',
  },
  cocktail_bar: {
    id: 'cocktail_bar',
    name: 'Food Area (Lv 1.5: Cocktail Bar)',
    shortLabel: 'COCKTAIL',
    category: 'food',
    cost: 1200,
    costPerCell: 300,
    upkeepPerDay: 85,
    color: 0x6a4c9c,
    accentColor: 0xc9a0ff,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 5,
    staffCapacity: 0,
    servePerCell: 2,
    minCells: 1,
    hungerRelief: 1.4,
    boredomRelief: 2.2,
    healthRelief: -0.1,
    happinessBonus: 1.1,
    spendPerRoom: 85,
    messRate: 2.0,
    requiredTier: 1,
    upgradesTo: 'buffet',
    upgradeCost: 1200,
    upgradeOnly: true,
    preferredRole: 'bartender',
    operatingRoles: ['bartender'],
    unstaffedMultiplier: 0,
    strictCoverageThroughput: true,
    cellsPerStaff: 4,
    description:
      'Upgraded Snack Bar: drinks & light bites ($85/guest). Needs Bartenders (1 per 4 cells) — throughput scales with coverage (half crew → half pours; none → closed). Filth hits Happy and can roll a break; Mechanic repairs. Janitor optional for dirt, not for serve.',
    chaosHint: 'Bartender-run bar lounge; upgrades onward into Seafood Buffet.',
  },
  toilet: {
    id: 'toilet',
    name: 'Restroom (Toilet)',
    shortLabel: 'TOILET',
    category: 'utility',
    cost: 350,
    costPerCell: 150,
    upkeepPerDay: 35,
    color: 0x4b8f8c,
    accentColor: 0x8ce0db,
    countMode: 'per_cell',
    capacity: 0,
    staffCapacity: 0,
    servePerCell: 4,
    minCells: 1,
    hungerRelief: 0,
    boredomRelief: 0,
    // Tuned with METER_RELIEF_SCALE (0.35) so 1 toilet cell ≈ prior util serve weight.
    healthRelief: 2.86,
    happinessBonus: 0.3,
    spendPerRoom: 0,
    messRate: 3.1,
    requiredTier: 1,
    preferredRole: 'janitor',
    description:
      'Serves 4 guests/cell for Health while open. Filth never closes Heads by itself — uncovered toilets get filthy in ~1 voyage day (Happy hit) and risk breaking (Mechanic must repair). Janitor optional for dirt.',
    chaosHint: 'Unlocks Code Brown clogs & Poop Cruise escalations.',
  },
  slots: {
    id: 'slots',
    name: 'Entertainment (Lv 1: Slot Floor)',
    shortLabel: 'SLOTS',
    category: 'fun',
    cost: 1400,
    costPerCell: 350,
    upkeepPerDay: 110,
    color: 0x9b4d96,
    accentColor: 0xe68ae0,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 5,
    staffCapacity: 0,
    servePerCell: 2,
    minCells: 2,
    hungerRelief: 0,
    boredomRelief: 2.9,
    healthRelief: 0,
    happinessBonus: 0.7,
    spendPerRoom: 95,
    messRate: 1.3,
    requiredTier: 1,
    upgradesTo: 'blackjack',
    upgradeCost: 1800,
    preferredRole: 'waiter',
    operatingRoles: ['waiter'],
    /** Machines run full Fun with nobody on the floor; waiter is drink-spend only. */
    unstaffedMultiplier: 1,
    optionalCrew: true,
    /** Slight drink-service spend bump when a Waiter covers the floor. */
    spendStaffBonus: 1.12,
    cellsPerStaff: 10,
    description:
      'Serves 2 gamblers/cell ($95/guest). Machines run at full Fun with no crew — station a Waiter for drink service (+spend). Dealers are for Blackjack.',
    chaosHint: 'Unlocks Grandma on Machine #4 & upgrades into Blackjack + Theater.',
  },
  cabin: {
    id: 'cabin',
    name: 'Double Cabin (Lv 2)',
    shortLabel: 'DOUBLE',
    category: 'cabin',
    cost: 1800,
    costPerCell: 200,
    upkeepPerDay: 95,
    color: 0x2f7d9c,
    accentColor: 0x73d2f3,
    countMode: 'per_room',
    capacity: 2,
    baseFare: 260,
    staffCapacity: 0,
    servePerCell: 0,
    minCells: 2,
    hungerRelief: 0,
    boredomRelief: 0.5,
    healthRelief: 0.6,
    happinessBonus: 1.1,
    // Day Tripper→Bait Bay (24s): spendPerRoom×24/26 ≈ $520 room ticket (2×$260).
    spendPerRoom: 563,
    messRate: 1.5,
    requiredTier: 2,
    requiredTech: 'unlock_cabin',
    upgradesTo: 'deluxe_cabin',
    upgradeCost: 2500,
    upgradeOnly: true,
    preferredRole: 'housekeeping',
    description:
      'Upgraded Passenger Cabin (Tier 2): fixed +2 passengers/room ($520 ticket · $598 Ocean View! · ~$520 cabin onboard on a Day Trip). Still sails without HK; filthy Doubles drag spend & Happy.',
    chaosHint: 'Unlocks Upside-Down Pineapple Door drama.',
  },
  buffet: {
    id: 'buffet',
    name: 'Seafood Buffet (Lv 2)',
    shortLabel: 'BUFFET',
    category: 'food',
    cost: 2400,
    costPerCell: 450,
    upkeepPerDay: 140,
    color: 0xd96b43,
    accentColor: 0xffa67e,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 6,
    staffCapacity: 0,
    servePerCell: 3,
    minCells: 2,
    hungerRelief: 4.8,
    boredomRelief: 0.8,
    healthRelief: -0.35,
    happinessBonus: 1.3,
    spendPerRoom: 105,
    messRate: 3.4,
    requiredTier: 2,
    requiredTech: 'unlock_buffet',
    upgradesTo: 'restaurant',
    upgradeCost: 3000,
    upgradeOnly: true,
    preferredRole: 'short_order_cook',
    operatingRoles: ['short_order_cook'],
    unstaffedMultiplier: 0,
    strictCoverageThroughput: true,
    cellsPerStaff: 4,
    description:
      'Upgraded Food (Tier 2): 3 guests/cell ($105/guest)! Needs Short Order Cooks (1 per 4 cells) — Fed scales with coverage (half crew → half feed; none → closed). Filth hits Happy and can roll a break; Mechanic repairs. Janitor optional for dirt, not for throughput.',
    chaosHint: 'Unlocks Discount Shrimp → Norovirus / Poop Cruise chain.',
  },
  restaurant: {
    id: 'restaurant',
    name: 'Michelin Restaurant (Lv 3)',
    shortLabel: 'MICHELIN',
    category: 'food',
    cost: 6500,
    costPerCell: 750,
    upkeepPerDay: 320,
    color: 0x9e3b56,
    accentColor: 0xff8fab,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 7,
    staffCapacity: 0,
    servePerCell: 2,
    minCells: 3,
    hungerRelief: 6.4,
    boredomRelief: 1.6,
    healthRelief: 0.8,
    happinessBonus: 2.6,
    spendPerRoom: 190,
    messRate: 2.4,
    requiredTier: 3,
    requiredTech: 'unlock_restaurant',
    upgradeOnly: true,
    preferredRole: 'chef',
    operatingRoles: ['chef'],
    /** Floor service: spend bump only — Fed stays chef coverage. */
    spendRoles: ['waiter'],
    spendStaffBonus: 1.12,
    unstaffedMultiplier: 0,
    strictCoverageThroughput: true,
    cellsPerStaff: 4,
    description:
      'Max-tier Food (Tier 3): $190/diner! Needs Executive Chefs (1 per 4 cells) — Fed scales with coverage (none → closed). Station a Waiter for food/service spend (+12%, not drinks). Filth hits Happy and can roll a break; Mechanic repairs. Janitor optional for dirt.',
    chaosHint: 'Unlocks Executive Chefs, Waiters & Celebrity Chef Meltdowns.',
  },
  blackjack: {
    id: 'blackjack',
    name: 'Blackjack Tables (Lv 2)',
    shortLabel: 'DEALER',
    category: 'fun',
    cost: 3800,
    costPerCell: 600,
    upkeepPerDay: 210,
    color: 0x2d7a47,
    accentColor: 0x6ce393,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 6,
    staffCapacity: 0,
    servePerCell: 2,
    minCells: 2,
    hungerRelief: 0,
    boredomRelief: 4.4,
    healthRelief: 0,
    happinessBonus: 1.4,
    spendPerRoom: 165,
    messRate: 1.4,
    requiredTier: 2,
    requiredTech: 'unlock_blackjack',
    upgradesTo: 'theater',
    upgradeCost: 4000,
    upgradeOnly: true,
    preferredRole: 'dealer',
    operatingRoles: ['dealer'],
    unstaffedMultiplier: 0,
    strictCoverageThroughput: true,
    /** Waiter drink service: spend bump only — Fun stays dealer coverage. */
    spendRoles: ['waiter'],
    spendStaffBonus: 1.12,
    cellsPerStaff: 4,
    description:
      'Upgraded Fun (Tier 2): $165/gambler! Needs Casino Dealers (1 per 4 cells) — Fun scales with coverage (half crew → half tables; none → closed). Station a Waiter for drink spend (+12%). Janitor optional for dirt.',
    chaosHint: 'Unlocks MIT Card Counters & Dealer Romance scandals.',
  },
  medbay: {
    id: 'medbay',
    name: 'Medical Bay',
    shortLabel: 'MEDBAY',
    category: 'ops',
    cost: 2600,
    costPerCell: 400,
    upkeepPerDay: 180,
    color: 0xbf3f4b,
    accentColor: 0xff8a95,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 2,
    staffCapacity: 0,
    servePerCell: 4,
    minCells: 2,
    hungerRelief: 0,
    boredomRelief: 0,
    healthRelief: 4.8,
    happinessBonus: 0.5,
    spendPerRoom: 25,
    messRate: 1.1,
    requiredTier: 3,
    requiredTech: 'unlock_medbay',
    preferredRole: 'medic',
    operatingRoles: ['medic'],
    unstaffedMultiplier: 0,
    strictCoverageThroughput: true,
    cellsPerStaff: 4,
    description:
      'Minimum 2 spaces: one nurse\'s station and one bed. Larger bays add beds. Treats 4 sick guests/cell — Health scales with Medic coverage (1 per 4 cells; none → closed). Filth hits Happy and can roll a break; Mechanic repairs. Janitor optional for dirt.',
    chaosHint: 'Unlocks safe quarantine & cure options during Norovirus outbreaks.',
  },
  deluxe_cabin: {
    id: 'deluxe_cabin',
    name: 'Deluxe Suite (Lv 3)',
    shortLabel: 'DELUXE',
    category: 'cabin',
    cost: 5000,
    costPerCell: 400,
    upkeepPerDay: 220,
    color: 0xb8892d,
    accentColor: 0xffd670,
    countMode: 'per_room',
    capacity: 2,
    baseFare: 480,
    staffCapacity: 0,
    servePerCell: 0,
    minCells: 3,
    hungerRelief: 0,
    boredomRelief: 1.3,
    healthRelief: 1.0,
    happinessBonus: 2.6,
    // Day Tripper→Bait Bay (24s): spendPerRoom×24/26 ≈ $960 room ticket (2×$480).
    spendPerRoom: 1040,
    messRate: 1.9,
    requiredTier: 3,
    requiredTech: 'unlock_deluxe_cabin',
    upgradeOnly: true,
    preferredRole: 'housekeeping',
    description:
      'Max-tier Cabin (Tier 3): +2 ultra-wealthy VIPs ($960 ticket · $1104 Ocean View · ~$960 suite onboard on a Day Trip). Filthy suites still cut spend & Happy without HK.',
    chaosHint: 'Unlocks Viral Influencers & Billionaire Live Shark requests.',
  },
  pool: {
    id: 'pool',
    name: 'Pool Deck',
    shortLabel: 'DECK',
    category: 'fun',
    cost: 3400,
    costPerCell: 450,
    upkeepPerDay: 180,
    color: 0x2692c9,
    accentColor: 0x7ae2ff,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 8,
    staffCapacity: 0,
    servePerCell: 3,
    minCells: 1,
    hungerRelief: 0,
    boredomRelief: 5.5,
    healthRelief: 0.4,
    happinessBonus: 2.5,
    spendPerRoom: 85,
    messRate: 2.4,
    requiredTier: 2,
    requiredTech: 'unlock_pool',
    preferredRole: 'waiter',
    operatingRoles: ['waiter'],
    /** Loungers run full Fun with nobody on deck; waiter is drink-spend only. */
    unstaffedMultiplier: 1,
    optionalCrew: true,
    /** Slight drink-service spend bump when a Waiter covers the deck (slots-style). */
    spendStaffBonus: 1.12,
    cellsPerStaff: 4,
    description:
      'Serves 3 sunbathers/cell ($85/guest, Tier 2). Deck runs at full Fun with no crew — station a Waiter for drink service (+spend). Janitor optional for dirt; filthy decks stay open.',
    chaosHint: 'Unlocks Rogue Wave Pool Slosh & Cannonball Floods.',
  },
  cabana: {
    id: 'cabana',
    name: 'Cabana',
    shortLabel: 'CABANA',
    category: 'fun',
    cost: 3400,
    costPerCell: 450,
    upkeepPerDay: 180,
    color: 0xb68b59,
    accentColor: 0xf4e9d2,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 8,
    staffCapacity: 0,
    servePerCell: 3,
    minCells: 1,
    hungerRelief: 0,
    boredomRelief: 5.5,
    healthRelief: 0.4,
    happinessBonus: 2.5,
    spendPerRoom: 85,
    messRate: 2.4,
    requiredTier: 2,
    requiredTech: 'unlock_pool',
    preferredRole: 'bartender',
    operatingRoles: ['bartender'],
    unstaffedMultiplier: 0,
    strictCoverageThroughput: true,
    cellsPerStaff: 4,
    description:
      'Circular lounge chairs and end tables under a shaded canopy on every tile. Click or drag to expand, just like Pool Deck. Serves 3 guests/cell ($85/guest, Tier 2). Needs Bartenders (1 per 4 cells) — Fun scales with coverage (none → closed). Filth hits Happy and can roll a break; Mechanic repairs. Janitor optional for dirt.',
    chaosHint: 'Place beside a pool or anywhere you want a shaded retreat. Guests can relax in swimwear or regular clothes.',
  },
  swimming_pool: {
    id: 'swimming_pool',
    name: 'Round Pool',
    shortLabel: 'POOL',
    category: 'fun',
    cost: 2000,
    costPerCell: 400,
    upkeepPerDay: 200,
    color: 0x22b8d2,
    accentColor: 0xe9f5f4,
    countMode: 'per_cell',
    capacity: 0,
    staffCapacity: 0,
    servePerCell: 3,
    minCells: 1,
    hungerRelief: 0,
    boredomRelief: 5.5,
    healthRelief: 0.4,
    happinessBonus: 2.5,
    spendPerRoom: 0,
    messRate: 2.4,
    requiredTier: 2,
    requiredTech: 'unlock_pool',
    description:
      'Round or oval swimming pool with clear Tiamat beach-pool water. Start at 1 tile and drag or paint to expand. No operating crew — Fun stays full. Janitor optional for dirt; filthy pools stay open. Guests use nearby changing rooms before entry. A 5 × 2 pool beside a Waterslide Park connects its three outlets. Add Pool Deck separately for sun loungers.',
    chaosHint: 'A swimming pool for your cruise ship. Surround it with Pool Deck wherever you want.',
  },
  square_pool: {
    id: 'square_pool', name: 'Square Pool', shortLabel: 'POOL', category: 'fun',
    cost: 2000, costPerCell: 400, upkeepPerDay: 200, color: 0x22b8d2, accentColor: 0xe9f5f4,
    countMode: 'per_cell', capacity: 0, staffCapacity: 0, servePerCell: 3, minCells: 1,
    hungerRelief: 0, boredomRelief: 5.5, healthRelief: 0.4, happinessBonus: 2.5,
    spendPerRoom: 0, messRate: 2.4, requiredTier: 2, requiredTech: 'unlock_pool',
    description:
      'Square or rectangular swimming pool with straight sides and clear Tiamat beach-pool water. No operating crew — Fun stays full. Janitor optional for dirt; filthy pools stay open. Place a Changing Room nearby. A 5 × 2 pool beside a Waterslide Park connects its three outlets.',
    chaosHint: 'Choose Square Pool for straight sides, or Round Pool for a curved basin. Add Pool Deck for sun loungers.',
  },
  beach_pool: {
    id: 'beach_pool', name: 'Beach Pool', shortLabel: 'BEACH', category: 'fun',
    cost: 4500, costPerCell: 250, upkeepPerDay: 240, color: 0x69cfc4, accentColor: 0xefdfb7,
    countMode: 'per_cell', capacity: 0, staffCapacity: 0, servePerCell: 2, minCells: 20,
    topDeckOnly: true, fixedFootprint: { width: 5, height: 4 },
    hungerRelief: 0, boredomRelief: 6.5, healthRelief: 0.5, happinessBonus: 3,
    spendPerRoom: 0, messRate: 2, requiredTier: 2, requiredTech: 'unlock_pool',
    description:
      'The Tiamat beach pool, with a curved sandy entry, clear rippling water and an infinity edge. Fixed 5 x 4 footprint on the top deck; R rotates. No operating crew — Fun stays full. Janitor optional for dirt; filthy beaches stay open. Place a Changing Room nearby for guests.',
    chaosHint: 'Bring the Tiamat beach to any ship with enough open deck space.',
  },
  changing_room: {
    id: 'changing_room', name: 'Changing Room', shortLabel: 'CHANGE', category: 'utility',
    cost: 500, costPerCell: 350, upkeepPerDay: 25, color: 0x168c9c, accentColor: 0xf8efd8,
    countMode: 'per_cell', capacity: 0, staffCapacity: 0, servePerCell: 0, minCells: 1,
    hungerRelief: 0, boredomRelief: 0, healthRelief: 0.1, happinessBonus: 0.2,
    spendPerRoom: 0, messRate: 0, requiredTier: 2,
    description:
      'A private curtained cubicle where guests change into swimwear before using a Pool or Waterslide Park. Each tile adds one cubicle; every park already includes two. No staff — never dirties or breaks.',
    chaosHint: 'Place beside standalone pools so guests can change before swimming.',
  },
  waterslide: {
    id: 'waterslide',
    name: 'Waterslide Park',
    shortLabel: 'SLIDES',
    category: 'fun',
    cost: 3600,
    costPerCell: 300,
    upkeepPerDay: 280,
    color: 0x24b7bd,
    accentColor: 0xf466b0,
    countMode: 'per_cell',
    capacity: 0,
    staffCapacity: 0,
    servePerCell: 3,
    minCells: 30,
    topDeckOnly: true,
    fixedFootprint: { width: 5, height: 6 },
    hungerRelief: 0,
    boredomRelief: 7,
    healthRelief: 0.3,
    happinessBonus: 3.2,
    spendPerRoom: 110,
    messRate: 2.1,
    requiredTier: 2,
    description:
      'Top deck only. Place one fixed 5 × 6 park ($12,300); R rotates it. Guests queue, climb the tower and ride all four slides. No operating crew — Fun stays full. Janitor optional for dirt; filthy parks stay open.',
    chaosHint: 'A twisting open-air water park. Keep the launch tower open to the sky.',
  },
  flowrider: {
    id: 'flowrider', name: 'FlowRider Surf Simulator', shortLabel: 'SURF', category: 'fun',
    cost: 5500, costPerCell: 200, upkeepPerDay: 320, color: 0x087fce, accentColor: 0x74d8ec,
    countMode: 'per_cell', capacity: 0, staffCapacity: 0, servePerCell: 1, minCells: 35,
    topDeckOnly: true, fixedFootprint: { width: 5, height: 7 },
    hungerRelief: 0, boredomRelief: 8, healthRelief: 0.3, happinessBonus: 3.5,
    spendPerRoom: 125, messRate: 1.8, requiredTier: 2,
    description:
      'Top-deck sheet-wave surf simulator. Fixed 5 x 7 footprint; R rotates. Includes two private changing cubicles, boards and a two-lane queue. No operating crew — Fun stays full. Janitor optional for dirt; filthy waves stay open.',
    chaosHint: 'Keep the wave open to the sky.',
  },
  show_lounge: {
    id: 'show_lounge',
    name: 'Show Lounge (Live Entertainment)',
    shortLabel: 'SHOW',
    category: 'fun',
    cost: 1500,
    costPerCell: 350,
    upkeepPerDay: 105,
    color: 0x6f3b87,
    accentColor: 0xf0a7ff,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 6,
    staffCapacity: 0,
    servePerCell: 2,
    minCells: 2,
    hungerRelief: 0,
    boredomRelief: 3.8,
    healthRelief: 0,
    happinessBonus: 1.4,
    spendPerRoom: 80,
    messRate: 1.2,
    requiredTier: 1,
    upgradesTo: 'theater',
    upgradeCost: 4200,
    preferredRole: 'entertainer',
    operatingRoles: ['entertainer'],
    /** No recorded-loop floor — Fun is covering/required only (0 entertainers → CLOSED). */
    unstaffedMultiplier: 0,
    strictCoverageThroughput: true,
    cellsPerStaff: 5,
    description:
      'A small stage for magicians, comics, singers, and lounge acts. Needs Entertainers (1 per 5 cells) — Fun scales with coverage (half crew → half Fun; none → dark).',
    chaosHint: 'Unlocks magician mishaps, hecklers, diva demands, and live-show tips.',
  },
  theater: {
    id: 'theater',
    name: 'Grand Theater (Lv 3)',
    shortLabel: 'THEATER',
    category: 'fun',
    cost: 9500,
    costPerCell: 800,
    upkeepPerDay: 420,
    color: 0x7a3ea8,
    accentColor: 0xd49eff,
    countMode: 'per_cell',
    capacity: 0,
    appeal: 10,
    staffCapacity: 0,
    servePerCell: 4,
    minCells: 4,
    hungerRelief: 0,
    boredomRelief: 7.0,
    healthRelief: 0,
    happinessBonus: 3.0,
    spendPerRoom: 145,
    messRate: 1.8,
    requiredTier: 4,
    requiredTech: 'unlock_theater',
    upgradeOnly: true,
    preferredRole: 'entertainer',
    operatingRoles: ['entertainer'],
    /** Show-bar: spend bump only — Fun stays entertainer coverage. */
    spendRoles: ['bartender'],
    spendStaffBonus: 1.12,
    unstaffedMultiplier: 0,
    strictCoverageThroughput: true,
    cellsPerStaff: 5,
    description:
      'Max-tier Fun (Tier 4): serves 4 guests/cell ($145/guest)! Needs Entertainers (1 per 5 cells) — Fun scales with coverage (none → dark). Station a Bartender for show-bar spend (+12%). Filth hits Happy and can roll a break; Mechanic repairs. Janitor optional for dirt.',
    chaosHint: 'Unlocks Vegas Magician Heists & Broadway Diva Meltdowns.',
  },
  brig: {
    id: 'brig',
    name: 'Security & Brig',
    shortLabel: 'BRIG',
    category: 'ops',
    cost: 1600,
    costPerCell: 300,
    upkeepPerDay: 120,
    color: 0x576478,
    accentColor: 0xa0b4cc,
    countMode: 'per_cell',
    capacity: 0,
    staffCapacity: 0,
    servePerCell: 4,
    minCells: 1,
    hungerRelief: 0,
    boredomRelief: 0,
    healthRelief: 0.5,
    happinessBonus: 0.6,
    spendPerRoom: 0,
    messRate: 0.8,
    requiredTier: 2,
    requiredTech: 'unlock_brig',
    preferredRole: 'janitor',
    description:
      'Ship jail & security office (Tier 2). Unlocks decisive crackdowns on pirates & chaos. Janitor optional for dirt; filthy brigs stay operational.',
    chaosHint: 'Unlocks arrest/banish choices for PUAs, Pirates & Card Counters.',
  },
  hallway: {
    id: 'hallway',
    name: 'Hallway',
    shortLabel: 'HALL',
    category: 'hallway',
    cost: 0,
    costPerCell: 0,
    upkeepPerDay: 0,
    color: 0x7d8a99,
    accentColor: 0xc3d0dd,
    countMode: 'per_cell',
    capacity: 0,
    staffCapacity: 0,
    servePerCell: 0,
    minCells: 1,
    hungerRelief: 0,
    boredomRelief: 0,
    healthRelief: 0,
    happinessBonus: 0,
    spendPerRoom: 0,
    messRate: 0,
    requiredTier: 1,
    description:
      'Free carpeted walkway. Fits rounded corner tiles automatically and connects rooms, the Gangway, and player stairs. Corner tiles accept carpet only. No staff — never dirties or breaks.',
    chaosHint: 'Explicit corridors you can see, copy, and extend like any other zone.',
  },
};

export const ROOM_ORDER: RoomTypeId[] = [
  'bunk',
  'staff_cabin',
  'snack',
  ...FOOD_VENUE_IDS,
  'cocktail_bar',
  'toilet',
  'slots',
  'cabin',
  'buffet',
  'blackjack',
  'medbay',
  'restaurant',
  'pool',
  'cabana',
  'swimming_pool',
  'square_pool',
  'beach_pool',
  'changing_room',
  'waterslide',
  'flowrider',
  'deluxe_cabin',
  'show_lounge',
  'theater',
  'brig',
  'hallway',
];

export const TECH_CATALOG: TechDef[] = [
  {
    id: 'smart_manager',
    name: 'Smart Manager (Chief Purser)',
    cost: 700,
    minVoyages: 1,
    minStars: 1,
    description: 'Early automation! Auto-dispatches unassigned crew to urgent rooms so you can focus on voyages & story events.',
    unlocksText: 'Toggleable AI Auto-Dispatch (manual room assignment still gives +30% Hands-On perk!)',
  },
  {
    id: 'unlock_cabin',
    name: 'Overnight Cabin Charter',
    cost: 600,
    minVoyages: 1,
    minStars: 1,
    description: 'Upgrade from cramped bunks to proper porthole cabins.',
    unlocksText: 'Room: Standard Cabin + Pineapple Door Events',
  },
  {
    id: 'flag_locker',
    name: 'Velcro Multi-Flag Locker',
    cost: 800,
    minVoyages: 1,
    minStars: 1,
    description: 'Stash multiple maritime flags on the bridge and hot-swap them mid-voyage! Fly legit at port, flip offshore in International Waters.',
    unlocksText: 'Hot-swap flags mid-sail + False Flag bluffs against Pirates & Coast Guard',
  },
  {
    id: 'unlock_buffet',
    name: 'All-You-Can-Eat Galley (Short Order Cooks)',
    cost: 850,
    minVoyages: 1,
    minStars: 1,
    description: 'Upgrade a Cocktail Bar onward into a bulk shrimp buffet + Short Order Cook coverage.',
    unlocksText: 'Room: Seafood Buffet + Short Order Cook Crew + Poop Cruise / Norovirus Chains',
  },
  {
    id: 'unlock_restaurant',
    name: 'Fine Dining Culinary Dept (Chefs)',
    cost: 1550,
    minVoyages: 2,
    minStars: 2,
    description: 'Evolve shipboard dining into a full restaurant crewed by Executive Chefs (Waiters are hireable from Day 1).',
    unlocksText: 'Room: Fine Dining Restaurant + Executive Chef Crew + Michelin Chaos',
  },
  {
    id: 'unlock_medbay',
    name: 'Maritime Infirmary Permit',
    cost: 900,
    minVoyages: 1,
    minStars: 2,
    description: 'Equip a proper clinic and hire Ship Medics.',
    unlocksText: 'Room: Medical Bay + Medic Crew + Outbreak Cures',
  },
  {
    id: 'unlock_blackjack',
    name: 'High-Stakes Table Games',
    cost: 1200,
    minVoyages: 2,
    minStars: 2,
    description: 'Move beyond slots: live Blackjack tables & trained Dealers.',
    unlocksText: 'Room: Blackjack Tables + Dealer Crew + Card Counter Events',
  },
  {
    id: 'unlock_brig',
    name: 'Maritime Security & Brig',
    cost: 1400,
    minVoyages: 2,
    minStars: 3,
    description: 'Onboard bouncers and a cozy 2-cell brig.',
    unlocksText: 'Room: Security & Brig + Crackdown Event Choices',
  },
  {
    id: 'unlock_pool',
    name: 'Pool Engineering',
    cost: 1800,
    minVoyages: 3,
    minStars: 3,
    description: 'Reinforce the upper hull for thousands of gallons of chlorinated chaos.',
    unlocksText: 'Rooms: Pool, Pool Deck & Cabanas + Rogue Wave Events',
  },
  {
    id: 'unlock_theater',
    name: 'Grand Broadway Show Lounge',
    cost: 2100,
    minVoyages: 3,
    minStars: 3,
    description: 'Build a massive multi-cell cruise theater for Vegas magicians, divas & late-game entertainment.',
    unlocksText: 'Room: Grand Theater (4 passengers/cell) + Showtime Chaos Events',
  },
  {
    id: 'unlock_deluxe_cabin',
    name: 'VIP Balcony Suites',
    cost: 2200,
    minVoyages: 3,
    minStars: 3,
    description: 'Attract whales, influencers, and eccentric billionaires.',
    unlocksText: 'Room: Deluxe Suite + VIP Chaos Events',
  },
];

/** Crew bunks scale with Crew Cabin footprint: 1 bunk per cell. */
export const STAFF_CELLS_PER_BUNK = 1;

/**
 * Actual crew bunks for a room instance (0 if the type does not house crew).
 * Rule: 1 bunk per cell — so 2 cells → 2 bunks, 4 cells → 4 bunks.
 */
export function staffBunksForRoom(typeId: RoomTypeId, cellCount: number): number {
  if (ROOM_CATALOG[typeId].staffCapacity <= 0) return 0;
  return Math.max(0, cellCount);
}

/** Build-menu / catalog blurb for crew-housing rooms. */
export const STAFF_BUNK_RULE_LABEL = 'min 2 cells · 1 bunk / cell';

/**
 * Hard placement reject for any room under its catalog `minCells`.
 * Used by fresh placement and pasting only — in-place upgrades ignore footprint.
 */
export function isRoomTooSmall(typeId: RoomTypeId, cellCount: number): boolean {
  const def = ROOM_CATALOG[typeId];
  return typeId !== 'hallway' && cellCount < def.minCells;
}

/**
 * Housekeeping coverage budget in floor cells (cabin footprints).
 * One hire covers e.g. twelve 1×1 Singles or one 3×4 cabin.
 */
export const HOUSEKEEPING_BUDGET = 12;

/**
 * Janitor coverage budget in floor cells (not room-type weight).
 * Sized to one FlowRider (fixed 5×7 = 35 cells); also covers e.g. a large
 * restaurant or many toilets.
 */
export const JANITOR_CELL_BUDGET = 35;

/**
 * Sailing dirt swing: with adequate HK/janitor coverage a room climbs to 100
 * over one voyage-day (`CRUISE_LENGTHS.*.secondsPerDay`); uncovered dirt-able
 * rooms fall to 0 over the same window. Day Tripper = 24s → ~4.17 cleanliness/s.
 */
export const DIRT_FULL_SWING = 100;

/** Cleanliness at or below this counts as filthy for break-risk streaks. */
export const FILTHY_CLEANLINESS_THRESHOLD = 4;

/**
 * Break risk after each voyage-day spent filthy & uncovered (janitor/HK).
 * First filthy day 10%, then +15% per consecutive filthy day, capped at 85%.
 * Filth never auto-closes a room — only a failed roll (or event) sets `broken`.
 */
export const FILTHY_BREAK_RISK = {
  firstDay: 0.1,
  perExtraDay: 0.15,
  cap: 0.85,
} as const;

/** Chance a room breaks after N consecutive filthy uncovered voyage-days (N ≥ 1). */
export function filthyBreakChance(consecutiveFilthyDays: number): number {
  if (consecutiveFilthyDays <= 0) return 0;
  return Math.min(
    FILTHY_BREAK_RISK.cap,
    FILTHY_BREAK_RISK.firstDay + (consecutiveFilthyDays - 1) * FILTHY_BREAK_RISK.perExtraDay
  );
}

/**
 * Ship-size measure for broken-room voyage pop-up share: Mechanics ÷ deck count.
 * Deck count is always ≥ 1 (fallback if missing).
 */
export function mechanicDensity(mechanicCount: number, deckCount: number): number {
  return Math.max(0, mechanicCount) / Math.max(1, deckCount);
}

/** Catalog id for the voyage-pool pop-up that breaks a random unbroken room. */
export const RANDOM_ROOM_BREAKDOWN_EVENT_ID = 'random_room_breakdown';

/**
 * Voyage-pool share for the random broken-room pop-up (independent of dirt /
 * filthy-day rolls; not applied to toilet choice effects).
 *
 * `share = 0.18 / (1 + density)²` — ~2% at 2/deck, rises as density thins,
 * 18% ceiling at 0 Mechanics so other events still appear.
 */
export const BROKEN_ROOM_POPUP_SHARE = {
  ceilingAtZero: 0.18,
} as const;

export function brokenRoomPopupShare(mechanicsPerDeck: number): number {
  const d = Math.max(0, mechanicsPerDeck);
  return BROKEN_ROOM_POPUP_SHARE.ceilingAtZero / (1 + d) ** 2;
}

/** Sample points for UI / docs (Mechanics per deck → pop-up pool share). */
export const BROKEN_ROOM_POPUP_CURVE_SAMPLES: readonly { density: number; share: number }[] = [
  { density: 0, share: brokenRoomPopupShare(0) },
  { density: 0.5, share: brokenRoomPopupShare(0.5) },
  { density: 1, share: brokenRoomPopupShare(1) },
  { density: 1.5, share: brokenRoomPopupShare(1.5) },
  { density: 2, share: brokenRoomPopupShare(2) },
  { density: 3, share: brokenRoomPopupShare(3) },
];

/** Ideal footprint range (inclusive cell counts) for passenger cabin size-fit. */
export type CabinIdealCellRange = { min: number; max: number };

export const CABIN_IDEAL_CELLS: Partial<Record<RoomTypeId, CabinIdealCellRange>> = {
  bunk: { min: 1, max: 4 },
  cabin: { min: 2, max: 6 },
  deluxe_cabin: { min: 4, max: 8 },
};

/**
 * Tunable sailing penalties when occupied passenger cabins fall below ideal min.
 * Oversize (above max) has no direct guest spend/happy/fare penalty — HK cell budget
 * already taxes large footprints. Placement stays free (soft fit).
 */
export const CABIN_SIZE_PENALTY = {
  /** Happiness target drag per cell below ideal min (cramped after in-place upgrade). */
  undersizeHappyPerCell: 1.6,
  /** Cap happiness drag contributed by a single cabin. */
  happyDragPerCabinCap: 6,
  /** Cap ship-wide happiness target drag from size-fit. */
  shipHappyCap: 18,
  /** Extra happinessBonus when footprint is inside the ideal range. */
  idealComfortBonus: 0.35,
  /** Ticket fare quality lost per cell below ideal min (capacity-weighted). */
  fareMultPerCellOff: 0.07,
  /** Floor for a cabin's undersize fare multiplier. */
  fareMultFloor: 0.8,
  /**
   * Flat onboard cabin spend multiplier when footprint is below ideal min.
   * Singles min = 1 so they never undersize.
   */
  undersizeSpendMult: 0.5,
} as const;

/**
 * Occupied passenger-cabin dirt penalties (HK coverage → cleanliness swing).
 * Can sail without Housekeeping; uncovered cabins fall to filthy over one voyage-day
 * and then drag shared Happy + cabin onboard spend (beyond Health filth).
 */
export const CABIN_DIRT_PENALTY = {
  /** Happy target drag at cleanliness 0 for one occupied passenger cabin (0 at 100). */
  happyDragAtFilthy: 8,
  /** Cap ship-wide Happy target drag from dirty cabins. */
  shipHappyCap: 24,
  /**
   * Cabin onboard spend multiplier at cleanliness 0 (1.0 when spotless).
   * Replaces the shared room cleanFactor for passenger cabins only.
   */
  spendAtFilthy: 0.25,
} as const;

export const STAFF_ROLE_INFO: Record<
  StaffRole,
  { label: string; hireCost: number; wagePerDay: number; requiredTier: ProgressionTier; requiredTech?: TechId; perkSummary: string }
> = {
  janitor: {
    label: 'Janitor',
    hireCost: 300,
    wagePerDay: 120,
    requiredTier: 1,
    perkSummary: `Food, entertainment, utility (incl. toilets), Medbay & Brig: cover ~${JANITOR_CELL_BUDGET} cells by room size. Uncovered service rooms get dirty!`,
  },
  housekeeping: {
    label: 'Housekeeping',
    hireCost: 350,
    wagePerDay: 140,
    requiredTier: 1,
    perkSummary: `Passenger cabins: cover ~${HOUSEKEEPING_BUDGET} cells by cabin size. Under-covered cabins get dirty — guests spend less and are less happy!`,
  },
  short_order_cook: {
    label: 'Short Order Cook',
    hireCost: 400,
    wagePerDay: 160,
    requiredTier: 1,
    perkSummary: 'Snack Bars, food stands, Sushi Bars, specialty restaurants & Buffets — cooks meals and keeps the kitchen clean.',
  },
  bartender: {
    label: 'Bartender',
    hireCost: 450,
    wagePerDay: 180,
    requiredTier: 1,
    perkSummary: 'Bars, Cocktail Bars & Cabanas (required) — pours drinks; Grand Theater show-bar (+spend). Theater Fun still needs Entertainers.',
  },
  entertainer: {
    label: 'Entertainer',
    hireCost: 500,
    wagePerDay: 210,
    requiredTier: 1,
    perkSummary: 'Show Lounges & Grand Theaters — live entertainment. Waterslides & FlowRider run without Entertainers.',
  },
  builder: {
    label: 'Shipyard Builder',
    hireCost: 600,
    wagePerDay: 220,
    requiredTier: 1,
    perkSummary: 'Drydock specialist — after 1 sailed voyage, each Builder cuts construction, upgrades, hull work, and refits by 8% (max 24%).',
  },
  mechanic: {
    label: 'Ship Mechanic',
    hireCost: 800,
    wagePerDay: 300,
    requiredTier: 2,
    perkSummary: 'Floats ship-wide. At sea: clean broken rooms take 1 voyage-day if any Mechanic aboard. Drydock: instant repair of clean broken. More Mechanics/deck shrinks the random breakdown pop-up share. Never room coverage.',
  },
  dealer: {
    label: 'Casino Dealer',
    hireCost: 750,
    wagePerDay: 290,
    requiredTier: 2,
    requiredTech: 'unlock_blackjack',
    perkSummary: 'Blackjack only — required to open tables; stationed: +30% house edge & VIP tips.',
  },
  chef: {
    label: 'Executive Chef',
    hireCost: 1100,
    wagePerDay: 420,
    requiredTier: 3,
    requiredTech: 'unlock_restaurant',
    perkSummary: 'Michelin dining, Sushi Bars & specialty restaurants — opens fine dining and boosts kitchen revenue & Happiness.',
  },
  waiter: {
    label: 'Waiter',
    hireCost: 650,
    wagePerDay: 250,
    requiredTier: 1,
    perkSummary: 'Hireable from Day 1 — food/service spend at Michelin & specialty restaurants; optional drink spend on Slot Floors, Pool Deck & Blackjack.',
  },
  medic: {
    label: 'Ship Medic',
    hireCost: 950,
    wagePerDay: 380,
    requiredTier: 3,
    requiredTech: 'unlock_medbay',
    perkSummary: 'Medical Bay only — required to open Medbay; boosts Health & stops plagues.',
  },
};

export const STAFF_NAME_POOL: Record<StaffRole, string[]> = {
  janitor: ['Carl', 'Brenda', 'Mop-Top Eddie', 'Svetlana', 'Gus', 'Doris', 'Tito', 'Marge'],
  housekeeping: ['Rosa', 'Mei', 'Harper', 'Imani', 'Lucia', 'Owen', 'Priya', 'Sam'],
  short_order_cook: ['Timmy', 'Scooter', 'Lina', 'Paco', 'Devon', 'Kiki'],
  bartender: ['Marisol', 'Finn', 'Zara', 'Tony', 'Quinn', 'Bea'],
  entertainer: ['Mysterio Mike', 'Lola Lights', 'The Great Gary', 'Imani Sparks', 'Sal the Comic', 'Nico Nova'],
  builder: ['Big Al', 'Rivet Rita', 'Foreman June', 'Mack', 'Tess', 'Weldon'],
  mechanic: ['Greasepaint Gabe', 'Torque Tina', 'Manny Wrench', 'Jae', 'Petra', 'Boiler Bob'],
  chef: ['Chef Pierre', 'Chef Gordon', 'Chef Nona', 'Chef Kenji', 'Chef Marcel'],
  waiter: ['Jules', 'Sophia', 'Mateo', 'Clara', 'Andre', 'Nina'],
  dealer: ['Rico', 'Velvet Vanessa', 'Slick Sal', 'Nadia', 'Vegas Vinny', 'Chloe'],
  medic: ['Dr. Barnacle', 'Nurse Priya', 'Doc Holiday', 'Dr. Chen', 'Medic Maya'],
};
