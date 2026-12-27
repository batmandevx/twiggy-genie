import { FOOD, queryTerms, singular } from '../domain/catalog.ts';
import { normaliseAllergens, type Diet } from '../domain/policy.ts';

/**
 * Deterministic reading of what the user typed (English and Hinglish). Consent, spending limits, allergens and
 * "is this too vague to act on" are decided here, not by a language model, because mistakes on those cost money or health.
 */
const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, dozen: 12,
  ek: 1, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5,
};
const NUM = `\\d{1,2}|${Object.keys(NUMBERS).join('|')}`;
const toNumber = (s: string) => NUMBERS[s] ?? Number(s);

const words = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}₹\s-]/gu, ' ').split(/\s+/).filter(Boolean);

const YES = new Set('yes yep yeah yup ya y haan han haa ha hanji ok okay sure confirm confirmed proceed bilkul theek thik'.split(' '));
const YES_PHRASES = /\b(go ahead|do it|place (it|the order|order|my order)|order it|order (kar|kr) (do|de)|kar (do|de)|laga do|mangwa do|book it)\b/;
const YES_FILLER = new Set('please pls it the order my that thats now ji bhai yaar hai kar kr do de go ahead place placed looks look good great perfect fine all this i am im to with and thanks thank you laga mangwa book'.split(' '));
const NO = new Set('no nope nah n not nahi nahin mat cancel stop dont'.split(' '));
const NO_FILLER = new Set('please thanks thank you it that this the order place not now wait ji bhai karo kar rehne do leave never mind abhi'.split(' '));

/** True only for a plain yes. "Yes but make it two" is an edit, so it must not buy anything. */
export function isYes(text: string): boolean {
  const w = words(text);
  if (!w.length || w.length > 10 || /\?/.test(text)) return false;
  // "do" is Hindi for two. "Kar do" is a yes, but "do kar do" means "make it two".
  if (w.some((x, i) => x === 'do' && !['kar', 'kr', 'laga', 'mangwa'].includes(w[i - 1] ?? '') && w[i + 1] !== 'it')) return false;
  const phrase = YES_PHRASES.test(w.join(' '));
  return (phrase || w.some((x) => YES.has(x))) && w.every((x) => YES.has(x) || YES_FILLER.has(x));
}
export function isNo(text: string): boolean {
  const w = words(text);
  return w.length > 0 && w.length <= 8 && w.some((x) => NO.has(x)) && w.every((x) => NO.has(x) || NO_FILLER.has(x));
}

const ALLERGEN_WORD =
  '(?:tree[ -]?nuts?|peanuts?|groundnuts?|nuts?|cashews?|kaju|almonds?|badam|dairy|milk|doodh|lactose|gluten|wheat|soya?|eggs?|anda|shellfish|prawns?|shrimps?|crabs?|seafood|fish|sesame|mustard|moongphali)';
const LIST = `${ALLERGEN_WORD}(?:\\s*(?:,|and|or|&|aur|\\/)\\s*(?:no\\s+)?${ALLERGEN_WORD})*`;
const AVOID = [
  new RegExp(`\\b(?:allergic to|allergy to|allergies?:?|intolerant to|no|not any|without|avoid|avoiding|stop (?:eating|having)|quit|bina|skip the|free of|(?:cant|cannot|dont) (?:have|eat|want))\\s+(?:any\\s+|the\\s+)?(${LIST})\\b`, 'g'),
  new RegExp(`\\b(?:rash|hives|sick|ill|swell\\w*|react\\w*|itch\\w*)\\b.{0,20}\\b(?:eat|have|touch|from|to|with)\\s+(${LIST})\\b`, 'g'),
  new RegExp(`\\b(${LIST})\\s+(?:can|could|will|might|would)?\\s*(?:kills?|hurts?|makes? me (?:sick|ill)|gives? me (?:hives|a rash|a reaction))(?: me)?\\b`, 'g'),
  new RegExp(`\\b(${ALLERGEN_WORD})[ -]?(?:free|allergy|allergic|intoleran\\w+|se allergy|nahi|mat)\\b`, 'g'),
];

const NOT_SPICY = /\b(?:not|dont|doesnt|didnt|cant|cannot|wont|shouldnt|never|avoids?|hates?|dislikes?|without)(?: (?:make|it|get|give|me|eat|eating|like|want|have|having|take|handle|tolerate|be|anything|any|something|too|very|so|really|much|that|food|dishes|stuff|to))* (?:spicy|spice|spices|hot|fiery|chilli|chili|teekha|tikha|mirchi)\b(?: food| dishes| stuff)?|\b(?:zyada |jyada |bahut |itna )?(?:spicy|hot|mirchi|chilli) (?:nahi|nahin|mat)\b/g;
const NAMED_FOOD = `(?:${[...FOOD].join('|')})(?:e?s)?`;
/** "No chicken today", "anything but dosa", "biryani nahi". The food named here is unwanted, so it must never become the search. */
const NOT_WANTED = [
  new RegExp(`(?<!\\bwhy )\\b(?:anything but|anything except|everything but|except(?: for)?|other than|no|no more|not|without|avoid|sick of|tired of|bored of|fed up of|hates?|dislikes?|(?:not|dont feel) in the mood for|(?:dont|doesnt|didnt|cant|cannot|wont|not) (?:really )?(?:want|like|eat|have|feel like|need))(?: (?:any|a|an|the|more|another|to eat|eating))* (${NAMED_FOOD}(?:(?: |, | or | and )${NAMED_FOOD})*)\\b`, 'g'),
  new RegExp(`\\b(${NAMED_FOOD}(?: ${NAMED_FOOD})*) (?:nahi|nahin|mat|ke alawa|chhod ?kar)\\b`, 'g'),
];
const LESS = /\b(less|not (?:so|too|that)|nothing(?= (?:too )?(?:spicy|hot|teekha))(?: too)?|kam|milder|mild|lighter)\s*(spicy|hot|teekha|tikha|spice)?\b/;
const HINGLISH = /\b(kuch|mujhe|chahiye|chaiye|teekha|tikha|meetha|khana|bhook|bhukh|karo|kar do|hatao|aur|nahi|haan|bhai|yaar|mangao|mangwa|wala|wali|mein|ke andar|se kam|jaldi|sasta|kya|hai|bina|accha|acha)\b/i;

const HINDI_FOOD: [RegExp, string][] = [[/\bmeetha\b/g, 'dessert'], [/\bchawal\b/g, 'rice'], [/\bmachh?li\b/g, 'fish'], [/\bteekha|tikha\b/g, 'spicy'], [/\bsasta\b/g, 'cheap'], [/\bjaldi\b/g, 'fast']];

const STOP = new Set(
  ('i id im ill me my we us our you your u it its is are am be a an the this that these those and or but so if then of on in at to for from with without by as ' +
   'please pls plz thanks thank hi hello hey hii namaste yo ok okay yes no not nope can could would will shall should may might do does did have has had get got give gimme order ' +
   'ordering want wanna need like love craving feel feeling mood eat eating food foods meal meals dish dishes lunch dinner breakfast brunch snack snacks tonight today now tomorrow evening morning night ' +
   'something anything some any few more less very really nice good great best tasty delicious yummy yum popular whatever recommend recommended recommendation suggest suggestion they them ' +
   'under below within max maximum upto up budget rs inr rupees rupee total price cost cheap cheaper cheapest expensive fast faster quick quickly soon minute minutes min mins arrive arrives arriving deliver delivered delivery time ' +
   'spicy hot fiery mild milder light lighter heavy veg vegetarian nonveg non jain eggetarian vegan friendly free only pure allergic allergy diet add added also another extra make making made put remove delete drop swap replace change switch ' +
   'cart basket checkout track status where cancel usual same again last previous one two three four five six seven eight nine ten dozen people person persons plate plates portion portions serving servings office team family friends friend ' +
   'just about around maybe let lets see show what whats which who how much many hungry starving surprise pick choose decide restaurant restaurants place places near nearby open menu ' +
   'kuch mujhe chahiye chaiye khana bhook bhukh lagi hai karo kar do de hatao aur nahi haan bhai yaar mangao mangwa wala wali mein ke ki ka andar se kam kya bina accha acha sa ek teen char paanch mat ho ji liye kaam dikhao bhi khila khilao bhej bhejo lao dijiye wale abhi jaldi find looking look search bring send know anyway actually instead town city party guests right confirm confirmation ask asking lose rid keep forget scrap never mind bucks buck spend spending rather than tuesday yesterday mood stuff wait today tak chalega chalegi milega milegi jayega jaisa').split(' '),
);

const HUNDREDS: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, dedh: 1.5, dhai: 2.5 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, pachas: 50 };
const AMOUNT = new RegExp(`\\b(?:(${Object.keys(HUNDREDS).join('|')}|\\d{1,2}(?:\\.5)?) )(hundred|sau|thousand|hazaa?r)(?: (?:and )?(${Object.keys(TENS).join('|')}))?\\b`, 'g');
/** "two hundred and fifty", "dhai sau", "2 thousand" become digits, so a limit in words is never read as a quantity. */
export const digits = (s: string) =>
  s.replace(AMOUNT, (_m, n: string, unit: string, tens?: string) => String((HUNDREDS[n] ?? Number(n)) * (unit === 'hundred' || unit === 'sau' ? 100 : 1000) + (tens ? TENS[tens]! : 0)))
    .replace(new RegExp(`\\b(one|two|three|four|five|six|seven|eight|nine) (${Object.keys(TENS).slice(0, 8).join('|')})\\b`, 'g'), (_m, a: string, b: string) => String(HUNDREDS[a]! * 100 + TENS[b]!))
    .replace(/\bhalf a dozen\b/g, '6').replace(/\b(?:a )?couple(?: of)?\b/g, '2');

/** "me and two friends" is three plates. */
const withMe = (s: string) => s.replace(new RegExp(`\\b(?:me|myself) and (?:my )?(${NUM})\\b`, 'g'), (_m, n: string) => `for ${toNumber(n) + 1}`);

export interface Parsed {
  text: string;
  hinglish: boolean;
  terms: string[];
  /** Content words we do not recognise, e.g. "pizza". Only kept when nothing else says what the user wants. */
  unknown: string[];
  restaurant?: string;
  quantity?: number;
  maxTotal?: number;
  perItem: boolean;
  dropLimit: boolean;
  maxEta?: number;
  spicy: boolean;
  lessSpicy: boolean;
  light: boolean;
  cheap: boolean;
  fast: boolean;
  diet?: Diet;
  avoid: string[];
  /** Dishes or ingredients the user is not in the mood for. A wish, not an allergy, so asking for one later lifts it. */
  notWanted: string[];
  additive: boolean;
  /** "Forget that, I want X": permission to drop what is in the cart. */
  startOver: boolean;
  /** Only states a limit ("keep it below 250"), so it is about what is already in the cart. */
  limitOnly: boolean;
  command?: 'greet' | 'cart' | 'track' | 'cancel_order' | 'clear' | 'usual' | 'checkout';
  edit?: { kind: 'set' | 'more' | 'fewer' | 'double' | 'remove' | 'swap'; quantity?: number; target: string[]; want?: string };
  /** Asks for food but gives nothing to choose by. */
  vague: boolean;
}

const foodTerms = (s: string) => queryTerms(s).terms.filter((t) => FOOD.has(t));

export function parse(text: string): Parsed {
  let s = text.toLowerCase().replace(/[’']/g, '').replace(/₹\s*/g, 'rs ').replace(/\brs\.\s*/g, 'rs ').replace(/(\d),(\d{3})\b/g, '$1$2').replace(/\s+/g, ' ').trim();
  s = s.replace(/\bhalf an hour\b|\baadhe ghante\b/g, '30 minutes').replace(/\b(?:an|one|1) hour\b/g, '60 minutes');
  s = withMe(digits(s)).replace(/\b(?:go |be )?(?:easy|light) on the (?:chill?i(?:es)?|spices?|masala|heat|mirchi?)\b|\bnot (?:too )?much (?:chill?i|spice|mirchi?)\b/g, 'less spicy');
  for (const [re, w] of HINDI_FOOD) s = s.replace(re, w);
  const hinglish = HINGLISH.test(text);

  const avoid: string[] = [];
  let rest = s;
  for (const re of AVOID) {
    rest = rest.replace(re, (_m, list: string) => {
      avoid.push(...list.split(/\s*(?:,|\band\b|\bor\b|&|\baur\b|\/)\s*(?:no\s+)?/).filter(Boolean));
      return ' ';
    });
  }
  // "She does not eat anything too spicy" asks for mild food. Only small words may sit between, so "not oily, but spicy" is left alone.
  rest = rest.replace(NOT_SPICY, 'less spicy');
  const notWanted: string[] = [];
  for (const re of NOT_WANTED) rest = rest.replace(re, (_m, food: string) => { notWanted.push(...foodTerms(food)); return ' '; });
  let diet: Diet | undefined;
  const mentionsMeat = /\b(non[ -]?veg\w*|chicken|mutton|fish|prawns?|crab)\b/.test(rest);
  if (/\bjain\b/.test(rest)) diet = 'jain';
  else if (/\begg?etarian\b/.test(rest)) diet = 'eggetarian';
  else if (/\bvegan\b/.test(rest)) { diet = 'veg'; avoid.push('dairy', 'egg'); }
  else if (!mentionsMeat && /\b(vegetarian|pure veg|veg only|only veg|(?:i am|im) veg)\b/.test(rest)) diet = 'veg';

  const eta = rest.match(/(\d{1,3})\s*(?:min|mins|minutes?|minat)\b/);
  rest = rest.replace(/(?:\b(?:in|within|under|by|less than)\s+)?\d{1,3}\s*(?:min|mins|minutes?|minat)\b/g, ' ');

  const cap =
    rest.match(/\b(?:under|below|within|less than|max(?:imum)?(?: of)?|up ?to|(?:not?|wont|dont|doesnt|shouldnt)(?: \w+){0,2} more than|budget(?: is| of|:)?|at most)\s*(?:rs|inr|rupees)?\s*(\d{2,6})\b/) ??
    rest.match(/\b(?:rs )?(\d{2,6})\s*(?:rs|rupees|rupaye)?\s*(?:se kam|ke andar|ke niche|tak|max)\b/) ??
    // Any other sum of money is read as a limit, unless the user asked to go above it. Tighter is the safe mistake.
    (/\b(over|above|more than|at least|minimum|zyada)\b/.test(rest) ? null : rest.match(/\b(\d{2,6})\s*(?:bucks?|rs|rupees?|rupaye|rupay)\b|\brs (\d{2,6})\b|\b(?:only|just) (?:have|got) (\d{2,6})\b|\bhave (?:only|just) (?:got )?(\d{2,6})\b/));
  const perItem = !!cap && /\b(each|per (?:plate|person|dish|head|item))\b/.test(rest);
  if (cap) rest = rest.replace(cap[0], ' ');

  const restaurant = rest.match(/\b(?:from|at|menu (?:of|for|at))\s+(?:the\s+)?([a-z]+(?: [a-z]+){0,2} \d{1,3})\b/)?.[1];
  if (restaurant) rest = rest.replace(restaurant, ' ');

  const p: Parsed = {
    text, hinglish, terms: [], unknown: [], restaurant, avoid: normaliseAllergens(avoid), notWanted: [...new Set(notWanted)], diet, perItem,
    maxTotal: cap ? Number(cap.slice(1).find(Boolean)) : undefined,
    dropLimit: /\b(ignore|forget|drop|no|remove|exceed|go over|over|above)\b.{0,12}\b(budget|limit)\b/.test(rest) && !cap,
    maxEta: eta ? Number(eta[1]) : undefined,
    lessSpicy: LESS.test(rest) && !/\blighter\b/.test(rest),
    spicy: /\b(spicy|hot|fiery)\b/.test(rest) && !LESS.test(rest),
    light: /\b(light|lighter)\b/.test(rest),
    cheap: /\b(cheap|cheaper|cheapest)\b/.test(rest),
    fast: /\b(fast|faster|fastest|quick|quickly|asap)\b/.test(rest),
    additive: /\b(add|also|along with|aur|extra)\b/.test(rest),
    startOver: /\b(forget (that|it|about)|scrap (that|it)|never ?mind|instead|start over|rehne do|not that one|no wait|wait no)\b|\bnot (?:that|this|it)(?=,|\.|$)/.test(rest),
    limitOnly: false,
    vague: false,
  };
  p.terms = [...new Set(foodTerms(rest))];
  p.unknown = words(rest).filter((w) => !/^\d+$/.test(w) && w !== 'rs' && !STOP.has(w) && !FOOD.has(singular(w)) && !FOOD.has(queryTerms(w).terms[0] ?? ''));

  // Edits -------------------------------------------------------------------------------------------
  const set =
    rest.match(new RegExp(`\\b(?:make|change|update)\\s+(?:it|that|this|them|the [a-z ]+?)\\s+(?:to\\s+|into\\s+)?(?:for\\s+)?(${NUM})\\b`)) ??
    rest.match(new RegExp(`^(?:just |only |ok |actually )*(${NUM}|do)(?: plates?)?(?: of (?:them|those|that|it|these))?(?: kar do| please| kardo| karo)?$`));
  const more = rest.match(new RegExp(`\\b(?:(${NUM}) more|another (${NUM})?|ek aur|once more)\\b`));
  const fewer = rest.match(new RegExp(`\\b(${NUM}) (?:less|fewer)\\b(?! than| spicy)|\\bek kam\\b`));
  const swap = rest.match(/\b(?:swap|replace|switch|change|badal\w*)\s+(?:the\s+|my\s+)?(.+?)\s+(?:for|with|to|se)\s+(.+)$/);
  if (/\b(clear|empty|reset)\b.{0,10}\b(cart|everything|basket|all)\b|\bstart over\b/.test(rest)) p.command = 'clear';
  else if (set) p.edit = { kind: 'set', quantity: set[1] === 'do' ? 2 : toNumber(set[1]!), target: p.terms };
  else if (swap) p.edit = { kind: 'swap', target: foodTerms(swap[1]!), want: swap[2]! };
  else if (/\b(remove|delete|take out|lose|get rid of|hatao|hata do|nikal\w*|drop)\b/.test(rest)) p.edit = { kind: 'remove', target: p.terms };
  else if (/\bdouble (it|that)\b/.test(rest)) p.edit = { kind: 'double', target: [] };
  else if (fewer) p.edit = { kind: 'fewer', quantity: toNumber(fewer[1] ?? '1'), target: p.terms };
  else if (more) p.edit = { kind: 'more', quantity: toNumber(more[1] ?? more[2] ?? '1'), target: p.terms };
  else if (!p.terms.length && /\b(less spicy|milder|kam spicy|kam teekha|cheaper|faster|something else|kuch aur)\b/.test(rest)) p.edit = { kind: 'swap', target: [], want: rest };

  // Quantity: "10 paneer biryanis", "for two", "do plate dosa" ------------------------------------------
  const count = rest.match(new RegExp(`\\bfor (${NUM})\\b(?! (?:min|rs|rupees))`)) ?? rest.match(new RegExp(`\\b(${NUM})\\s+(?:plates?|portions?|servings?|[a-z]+)`));
  const hindiTwo = /\bdo (?:plates?|biryani|dosa|idli|vada|thali|roll)/.test(rest);
  if (hindiTwo) p.quantity = 2;
  else if (count && !/^(one|1|ek)$/.test(count[1]!)) p.quantity = toNumber(count[1]!);

  // Commands ------------------------------------------------------------------------------------------
  if (!p.command && !p.edit) {
    if (/\bcancel\b.{0,20}\border\b|\border\b.{0,12}\bcancel\b/.test(rest)) p.command = 'cancel_order';
    else if (/\b(track|where(s| is)? (my|the) (order|food)|order status|status of|kahan)\b/.test(rest)) p.command = 'track';
    else if (/\b(usual|same as (last|before)|last order|reorder)\b/.test(rest)) p.command = 'usual';
    else if (/\b(checkout|check out|place (the |my )?order|order it|preview)\b/.test(rest) && !p.terms.length) p.command = 'checkout';
    else if (/\b(cart|basket)\b/.test(rest) && !p.terms.length) p.command = 'cart';
    else if (!p.terms.length && /^(hi+|hello|hey|namaste|yo|help|what can you do|good (morning|evening|afternoon))\b/.test(rest) && words(rest).length <= 5) p.command = 'greet';
  }

  const selector = p.terms.length || p.unknown.length || p.restaurant || p.spicy || p.lessSpicy || p.light || p.cheap || p.fast || p.diet || p.avoid.length || p.notWanted.length || p.maxTotal || p.maxEta;
  // "Mutton biryani for a party": once a dish is known, other words are talk, not part of its name.
  if (p.terms.length || p.spicy || p.lessSpicy || p.light || p.cheap || p.fast || p.maxEta || p.maxTotal || p.avoid.length || p.notWanted.length) p.unknown = [];
  p.limitOnly = !!(p.maxTotal || p.maxEta) && !p.terms.length && !p.unknown.length && !p.spicy && !p.light && !p.edit && !p.command &&
    !/\b(something|anything|some|want|order|get|find|hungry|kuch|chahiye|khana|food|lunch|dinner|snack)\b/.test(rest);
  p.vague = !p.command && !p.edit && !selector;
  return p;
}
