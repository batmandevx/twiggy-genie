/**
 * Diet and allergen rules. This is the only place that decides whether a user may have a dish.
 * Search, cart, preview and order placement all call checkDish, so no route can skip it.
 */
export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];
export type VegType = 'veg' | 'egg' | 'nonveg';

/** Allergens the dataset labels. Anything else can only be matched against dish names. */
export const LABELLED_ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const;

export interface Constraints {
  /** Every listed diet must be satisfied, so adding one can only make the rules stricter. */
  diets: Diet[];
  allergens: string[];
}
export interface BlockReason {
  code: 'DIET' | 'ALLERGEN';
  message: string;
}
export interface PolicyDish {
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
}

const DIET_ALIASES: Record<string, Diet> = {
  vegetarian: 'veg', 'pure veg': 'veg', veggie: 'veg', jains: 'jain', egg: 'eggetarian', eggitarian: 'eggetarian',
  'non-veg': 'nonveg', 'non veg': 'nonveg', non_veg: 'nonveg', 'non-vegetarian': 'nonveg', any: 'nonveg',
};
export function normaliseDiet(input: string): Diet | null {
  const s = input.trim().toLowerCase();
  return (DIETS as readonly string[]).includes(s) ? (s as Diet) : (DIET_ALIASES[s] ?? null);
}

const ALLERGEN_ALIASES: Record<string, string[]> = {
  dairy: ['dairy', 'milk', 'lactose', 'cheese', 'paneer', 'butter', 'curd', 'cream', 'ghee', 'doodh'],
  gluten: ['gluten', 'wheat', 'maida', 'atta'],
  soy: ['soy', 'soya', 'soybean', 'tofu'],
  peanut: ['peanut', 'groundnut', 'moongphali', 'mungfali'],
  tree_nut: ['tree nut', 'treenut', 'cashew', 'kaju', 'almond', 'badam', 'walnut', 'pistachio', 'pista'],
  egg: ['egg', 'anda'],
  shellfish: ['shellfish', 'prawn', 'shrimp', 'crab', 'lobster', 'crustacean', 'jhinga'],
};
/** Turns "Peanuts", "tree nuts", "lactose" or "nuts" into dataset labels. Unknown words are kept as typed. */
export function normaliseAllergens(input: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const s = raw.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').replace(/([^s])s$/, '$1');
    if (!s || s === 'none') continue;
    if (s === 'nut') { out.add('peanut').add('tree_nut'); continue; }
    if (s === 'seafood') { out.add('shellfish').add('fish'); continue; }
    const hit = Object.entries(ALLERGEN_ALIASES).find(([, words]) => words.includes(s));
    out.add(hit ? hit[0] : raw.trim().toLowerCase());
  }
  return [...out];
}
export const isLabelled = (a: string) => (LABELLED_ALLERGENS as readonly string[]).includes(a);
export const allergenLabel = (a: string) => a.replace(/_/g, ' ');

/** Words in a dish name that give an allergen away even if its label were missing. */
const NAME_HINTS: Record<string, RegExp> = {
  dairy: /\b(paneer|butter|makhani|rasmalai|cheese|custard)\b/i,
  peanut: /\bpeanut\b/i,
  egg: /\begg\b/i,
  shellfish: /\b(prawn|shrimp|crab|lobster)\b/i,
};
function containsAllergen(dish: PolicyDish, allergen: string): boolean {
  if (dish.allergens.includes(allergen)) return true;
  const hint = NAME_HINTS[allergen];
  if (hint) return hint.test(dish.name);
  return !isLabelled(allergen) && dish.name.toLowerCase().includes(allergen);
}

const DIET_RULES: Record<Diet, (d: PolicyDish) => boolean> = {
  veg: (d) => d.veg_type === 'veg',
  jain: (d) => d.veg_type === 'veg' && d.jain_friendly,
  eggetarian: (d) => d.veg_type !== 'nonveg',
  nonveg: () => true,
};
const CONTAINS: Record<VegType, string> = { veg: 'root vegetables, onion or garlic', egg: 'egg', nonveg: 'meat or fish' };

export function checkDish(dish: PolicyDish, c: Constraints): BlockReason[] {
  const reasons: BlockReason[] = [];
  for (const diet of new Set(c.diets)) {
    if (DIET_RULES[diet](dish)) continue;
    const why = diet === 'jain' && dish.veg_type === 'veg' ? 'is not marked Jain-friendly' : `contains ${CONTAINS[dish.veg_type]}`;
    reasons.push({ code: 'DIET', message: `${dish.name} ${why}, which does not fit a ${diet} diet` });
  }
  for (const a of new Set(c.allergens)) {
    if (containsAllergen(dish, a)) reasons.push({ code: 'ALLERGEN', message: `${dish.name} contains ${allergenLabel(a)}, which the user must avoid` });
  }
  return reasons;
}

export function mergeConstraints(...list: Constraints[]): Constraints {
  return { diets: [...new Set(list.flatMap((c) => c.diets))], allergens: [...new Set(list.flatMap((c) => c.allergens))] };
}
