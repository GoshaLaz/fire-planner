// All tunable constants live here.
// Тут зібрано всі параметри, які можна налаштувати.

/**
 * Default grid size in cells.
 * Розмір сітки за замовчуванням, у клітинках.
 */
export const GRID_W = 200;
export const GRID_H = 200;

/**
 * Cell side length in metres.
 * Довжина сторони клітинки в метрах.
 */
export const CELL = 10;

/**
 * Wind: direction the wind blows towards (0 = north, clockwise), speed in m/s.
 * Вітер: напрямок, куди дме вітер (0 = північ, за годинниковою стрілкою), швидкість у м/с.
 */
export const DEFAULT_WIND = { dirDeg: 90, speed: 5 };
export const WIND_SPEED_MAX = 15;

/**
 * Crew walking speed (m/min), departure delay (min) and strip building rate (m of strip per min).
 * Швидкість ходьби бригади (м/хв), затримка виїзду (хв) і темп прокладання смуги (м смуги за хв).
 */
export const DEFAULT_CREW = { speed: 50, delay: 30, buildRate: 10 };

/**
 * Auto firebreak: how many times to re-plan when the crew cannot finish the strip before the fire.
 * Автосмуга: скільки разів переплановувати, якщо бригада не встигає добудувати смугу до вогню.
 */
export const MAX_FIREBREAK_ITERATIONS = 10;

/**
 * Base rate of fire spread without wind, m/min, indexed by terrain (0 = does not burn).
 * Базова швидкість поширення вогню без вітру, м/хв, за типом місцевості (0 = не горить).
 */
export const BASE_ROS = [3, 1, 0, 0]; // grass, forest, water, road
// трава, ліс, вода, дорога

/**
 * Head fire speed-up per m/s of wind: Rhead = R0 * (1 + WIND_K * V).
 * Прискорення фронту вогню на кожен м/с вітру: Rhead = R0 * (1 + WIND_K * V).
 */
export const WIND_K = 0.3;
/**
 * Fire ellipse length-to-breadth growth per m/s of wind: LB = 1 + LB_K * V.
 * Зростання відношення довжини еліпса вогню до ширини на кожен м/с вітру: LB = 1 + LB_K * V.
 */
export const LB_K = 0.2;

/**
 * Timeline playback: the whole fire plays in this many seconds.
 * Відтворення таймлайну: вся пожежа програється за стільки секунд.
 */
export const PLAYBACK_SECONDS = 10;
/**
 * Cells that caught fire within this many minutes before the current time are drawn as the burning front.
 * Клітинки, що загорілися не раніше ніж за стільки хвилин до поточного часу, малюються як фронт вогню.
 */
export const FIRE_FRONT_MIN = 20;

/**
 * Values of the `terrain` layer. Water and road never burn.
 * Значення шару `terrain`. Вода й дорога ніколи не горять.
 */
export const Terrain = {
  Grass: 0,
  Forest: 1,
  Water: 2,
  Road: 3,
} as const;
export type Terrain = (typeof Terrain)[keyof typeof Terrain];

/**
 * Values of the `zone` layer. Fire burns in both; crews work only in accessible cells.
 * Значення шару `zone`. Вогонь горить в обох; бригади працюють лише в доступних клітинках.
 */
export const Zone = {
  Accessible: 0,
  Inaccessible: 1,
} as const;
export type Zone = (typeof Zone)[keyof typeof Zone];
