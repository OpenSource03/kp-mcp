// Ids KP retired, with the id that replaced them. Used by validateScope for a precise message.

export interface RetiredCategory { replacementId: number; note: string }

export const RETIRED_CATEGORIES: Record<number, RetiredCategory> = {
  2013: {
    replacementId: 2919,
    note: "cars are categoryId 2919 (Automobili); the make is the groupId, for example 2985 Volkswagen",
  },
};

/** Old group id -> current group id. */
export const RETIRED_GROUPS: Record<number, number> = {
  185: 183,
  272: 3094, 273: 3094,
  1156: 3098, 1392: 3098,
  1393: 3090, 1400: 3090,
  1394: 3091, 1401: 3091,
  1396: 3096, 1403: 3096,
  1397: 3097, 1402: 3097,
  1398: 3093, 1405: 3093,
  1399: 3095, 1404: 3095,
  171: 3045,
  2019: 2922, 2022: 2925, 2029: 2932, 2033: 2935, 2037: 2938, 2038: 2939, 2043: 2944, 2051: 2948,
  2052: 2949, 2053: 2950, 2064: 2958, 2066: 2959, 2068: 2962, 2071: 2964, 2073: 2966, 2074: 2967,
  2076: 2969, 2079: 2970, 2081: 2971, 2091: 2978, 2100: 2985, 2101: 2986, 2161: 2988, 2168: 3047,
  2724: 2981, 2997: 3004,
};
