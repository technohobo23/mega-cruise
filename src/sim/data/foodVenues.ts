import type { FoodVenueId, RoomDef, RoomTypeId } from '@/sim/types';

export const FOOD_VENUE_IDS: readonly FoodVenueId[] = [
  'hot_dog_stand', 'pizza_stand', 'sushi_bar', 'bar', 'hibachi', 'steakhouse',
  'mexican_restaurant', 'italian_restaurant', 'thai_restaurant', 'chinese_restaurant',
];

export const SPECIALTY_RESTAURANT_IDS: readonly FoodVenueId[] = [
  'hibachi', 'steakhouse', 'mexican_restaurant', 'italian_restaurant', 'thai_restaurant', 'chinese_restaurant',
];

const venueIds = new Set<RoomTypeId>(FOOD_VENUE_IDS);
const restaurantIds = new Set<RoomTypeId>(SPECIALTY_RESTAURANT_IDS);
export function isFoodVenue(type: RoomTypeId): type is FoodVenueId { return venueIds.has(type); }
export function isSpecialtyRestaurant(type: RoomTypeId): boolean { return restaurantIds.has(type); }

/** Standalone dining choices share the existing food, crew and per-cell economy. */
function venue(id: FoodVenueId, name: string, shortLabel: string, color: number, accentColor: number,
  cost: number, spendPerRoom: number, description: string): RoomDef {
  const restaurant = restaurantIds.has(id);
  const bar = id === 'bar';
  const sushi = id === 'sushi_bar';
  const stand = id === 'hot_dog_stand' || id === 'pizza_stand';
  const kitchenOps = restaurant || sushi;
  return {
    id, name, shortLabel, category: 'food', cost,
    costPerCell: restaurant ? 480 : sushi ? 340 : 230,
    upkeepPerDay: restaurant ? 145 : bar ? 85 : 65,
    color, accentColor, countMode: 'per_cell', capacity: 0,
    appeal: restaurant ? 6 : sushi ? 5 : 4,
    staffCapacity: 0, servePerCell: 2, minCells: 1,
    hungerRelief: bar ? 0.8 : restaurant ? 5 : 3,
    boredomRelief: bar ? 2.6 : id === 'hibachi' ? 2 : 0.7,
    healthRelief: sushi || id === 'thai_restaurant' ? 0.3 : 0,
    happinessBonus: restaurant ? 1.8 : bar ? 1.2 : 0.6,
    spendPerRoom, messRate: restaurant ? 2.5 : 1.9, requiredTier: restaurant ? 2 : 1,
    preferredRole: bar ? 'bartender' : 'short_order_cook',
    operatingRoles: bar
      ? ['bartender']
      : kitchenOps
        ? ['short_order_cook', 'chef']
        : ['short_order_cook'],
    ...(restaurant
      ? { spendRoles: ['waiter'] as const, spendStaffBonus: 1.12 }
      : {}),
    unstaffedMultiplier: 0,
    strictCoverageThroughput: true,
    cellsPerStaff: 4,
    description: `${description} ${
      bar
        ? 'Needs Bartenders (1 per 4 cells) — throughput scales with coverage (none → closed).'
        : kitchenOps
          ? 'Needs Short Order Cooks or Executive Chefs (1 per 4 cells) — Fed scales with coverage (none → closed).'
          : 'Needs Short Order Cooks (1 per 4 cells) — Fed scales with coverage (none → closed).'
    }${
      restaurant
        ? ' Station a Waiter for service spend (+12%). Uncovered filthy kitchens go non-op after ~1 voyage day.'
        : bar || sushi
          ? ' Uncovered filthy venues go non-op after ~1 voyage day.'
          : ''
    } Janitor optional for dirt${stand ? ' (stands stay open when filthy)' : ''}.`,
    chaosHint: 'Start with one compact kiosk; expand the zone to grow a connected kitchen and matching dining space.',
  };
}

export const FOOD_VENUES: Record<FoodVenueId, RoomDef> = {
  hot_dog_stand: venue('hot_dog_stand', 'Hot Dog Stand', 'HOT DOGS', 0xc74737, 0xffd273, 550, 60,
    'Striped canopy, roller grill, fresh buns, condiments and a chilled drinks cabinet.'),
  pizza_stand: venue('pizza_stand', 'Pizza Stand', 'PIZZA', 0xb94932, 0xf1c56d, 850, 75,
    'Brick pizza oven, tiled serving counter, pepperoni pizzas and takeaway boxes.'),
  sushi_bar: venue('sushi_bar', 'Sushi Bar', 'SUSHI', 0x287b75, 0xb6d8bb, 1800, 110,
    'Glass sushi display, nigiri and maki, bamboo slats, noren curtains and counter stools.'),
  bar: venue('bar', 'Bar', 'BAR', 0x304f66, 0xe1b768, 1100, 90,
    'Brass beer taps, illuminated bottle shelves, cocktail glasses and upholstered bar stools.'),
  hibachi: venue('hibachi', 'Hibachi Restaurant', 'HIBACHI', 0x9c4d36, 0xf5bb66, 3600, 145,
    'Teppanyaki grills with extraction hoods, an onion volcano, chef tools and grill-side seating.'),
  steakhouse: venue('steakhouse', 'Steak House', 'STEAK', 0x673b36, 0xd0ae79, 4200, 160,
    'Charbroiler kitchen, copper hood, wine racks, leather chairs and plated steaks.'),
  mexican_restaurant: venue('mexican_restaurant', 'Mexican Restaurant', 'MEXICAN', 0xbd6939, 0x75bcb0, 2800, 115,
    'Talavera-style tiles, a tortilla griddle, taco platters, salsa bowls and papel picado.'),
  italian_restaurant: venue('italian_restaurant', 'Italian Restaurant', 'ITALIAN', 0x57724e, 0xe8bc84, 3200, 130,
    'A stone pizza oven, pasta preparation, red gingham tables, wine and fresh basil.'),
  thai_restaurant: venue('thai_restaurant', 'Thai Restaurant', 'THAI', 0x926d31, 0x9bc696, 3000, 125,
    'A wok range, curry pots, carved wood screens, golden details and orchid centerpieces.'),
  chinese_restaurant: venue('chinese_restaurant', 'Chinese Restaurant', 'CHINESE', 0xa83933, 0xf1ca73, 3000, 125,
    'A wok kitchen, stacked bamboo steamers, red lanterns and round lazy Susan tables.'),
};
