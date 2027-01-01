/** The sounds of the game. scripts/make-sounds.mjs makes the files, all but the witch. */

const file = (name: string) => `/assets/sounds/sfx_${name}.mp3`;

export const SOUND_FILES = {
  dice_roll: [1, 2, 3, 4].map((n) => file(`dice_roll_${n}`)),

  your_turn: file('your_turn'),
  timer_warning: file('timer_warning'),
  discard: file('discard'),

  road_place: file('road_place'),
  settlement_place: file('settlement_place'),
  city_place: file('city_place'),
  undo: file('undo'),

  card: [1, 2, 3].map((n) => file(`card_${n}`)),
  trade_proposed: file('trade_proposed'),
  trade_accepted: file('trade_accepted'),

  devcard_bought: file('devcard_bought'),
  devcard_used: file('devcard_used'),
  year_of_plenty: file('year_of_plenty'),
  monopoly: file('monopoly'),
  knight: file('knight'),
  // The robber looks like a witch, so she laughs
  witch: file('witch'),
  steal: file('card_snatch'),

  achievement: file('achievement'),
  longest_road: file('longest_road'),
  largest_army: file('largest_army'),
  victory: file('victory'),

  game_start: file('game_start'),
  player_joined: file('player_joined'),
  player_left: file('player_left'),
  chat_message: file('chat_message'),
  click: file('click'),
  error: file('error'),
} satisfies Record<string, string | string[]>;

export type SoundEffect = keyof typeof SOUND_FILES;

/** Every file, for loading them ahead */
export function getAllSoundPaths(): string[] {
  return Object.values(SOUND_FILES).flat();
}

export function getSoundPath(sound: SoundEffect): string | string[] {
  return SOUND_FILES[sound];
}

/** The file to play; some sounds have several, so they don't get tiring */
export function getRandomSoundPath(sound: SoundEffect): string {
  const files = [SOUND_FILES[sound]].flat();
  return files[Math.floor(Math.random() * files.length)];
}
