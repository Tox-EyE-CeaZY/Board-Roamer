/* Colour themes: [id, label, mode, preview ground, default accent hue].
   The matching tokens live in css/style.css under :root[data-theme=id]; keep both in step. */
export const THEME_GROUPS = [
  ['Dark', [
    ['night', 'Night Survey', 'dark', 'oklch(.155 .018 205)', 128],
    ['violet', 'Ultraviolet', 'dark', 'oklch(.14 .035 295)', 335],
    ['midnight', 'Midnight', 'dark', 'oklch(0.15 0.03 262)', 250],
    ['abyss', 'Abyss', 'dark', 'oklch(0.145 0.035 232)', 200],
    ['glacier', 'Glacier', 'dark', 'oklch(0.2 0.022 235)', 215],
    ['slate', 'Slate', 'dark', 'oklch(0.19 0.012 255)', 265],
    ['forest', 'Deep Forest', 'dark', 'oklch(0.15 0.03 155)', 140],
    ['swamp', 'Toxic Swamp', 'dark', 'oklch(0.15 0.035 125)', 105],
    ['terminal', 'Terminal', 'dark', 'oklch(0.12 0.03 150)', 145],
    ['ember', 'Ember', 'dark', 'oklch(0.15 0.03 40)', 55],
    ['mocha', 'Mocha', 'dark', 'oklch(0.17 0.022 62)', 70],
    ['crimson', 'Crimson', 'dark', 'oklch(0.14 0.04 18)', 20],
    ['rosewood', 'Rosewood', 'dark', 'oklch(0.16 0.035 5)', 355],
    ['dusk', 'Dusk', 'dark', 'oklch(0.16 0.04 345)', 45],
    ['neon', 'Neon Grid', 'dark', 'oklch(0.12 0.05 285)', 190],
    ['gold', 'Obsidian Gold', 'dark', 'oklch(0.14 0.015 85)', 85],
    ['amoled', 'Pure Black', 'dark', 'oklch(0.02 0.004 200)', 128],
  ]],
  ['Light', [
    ['paper', 'Paper Chart', 'light', 'oklch(.935 .028 85)', 35],
    ['daylight', 'Daylight', 'light', 'oklch(0.97 0.006 250)', 255],
    ['concrete', 'Concrete', 'light', 'oklch(0.93 0.008 240)', 230],
    ['sakura', 'Sakura', 'light', 'oklch(0.955 0.025 5)', 355],
    ['peach', 'Peach', 'light', 'oklch(0.95 0.035 50)', 40],
    ['sand', 'Sand', 'light', 'oklch(0.93 0.035 75)', 60],
    ['butter', 'Butter', 'light', 'oklch(0.965 0.05 98)', 85],
    ['sage', 'Sage', 'light', 'oklch(0.93 0.025 140)', 150],
    ['mint', 'Mint', 'light', 'oklch(0.955 0.03 165)', 160],
    ['sky', 'Sky', 'light', 'oklch(0.955 0.025 230)', 235],
    ['lavender', 'Lavender', 'light', 'oklch(0.945 0.03 300)', 295],
  ]],
  ['High contrast', [
    ['hc-dark', 'High Contrast', 'dark', 'oklch(0 0 0)', 100],
    ['hc-light', 'High Contrast Light', 'light', 'oklch(1 0 0)', 260],
  ]],
];
export const THEMES = THEME_GROUPS.flatMap(([, list]) => list);
export const themeInfo = (id) => THEMES.find((t) => t[0] === id) || THEMES[0];
