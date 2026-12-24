// scripts/build-ideas.mjs
//
// Builds the two small JSON feeds used by the K & A launcher's right-hand card:
//   data/picks.json    - what to watch (TV shows + movies)
//   data/recipes.json  - vegan things to make
//
// Everything is generated off the TV, once a day, by .github/workflows/ideas.yml.
// No API keys are needed:
//   - TVmaze (keyless)        -> well-rated, still-running TV shows
//   - Apple iTunes RSS (keyless) -> top movies, with poster art
//   - TheMealDB (public test key) -> Vegan category recipes, with photos
//   - a small curated vegan list  -> fills out the recipe rotation
//
// The selection is shuffled with a date-based seed, so a normal daily run
// produces a fresh order/subset, while re-running on the same day is
// deterministic (and therefore usually produces no git diff).
//
// Run locally with: npm run ideas

import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const UA = 'tv-photos-ideas/1.0 (+https://github.com/andrew-deltoro/tv-photos)';
const SHOW_PAGES = [0, 1, 2, 3, 4, 5, 6, 7];
const SHOW_MIN_RATING = 7.5;
const SHOW_MIN_YEAR = 2005;
const SHOW_COUNT = 12;
const MOVIE_COUNT = 12;
const RECIPE_COUNT = 24;

export const CURATED_RECIPES = [
  { title: 'Chickpea & spinach curry', why: 'Creamy coconut curry with chickpeas and wilted spinach.', time: '30 min', tags: ['curry', 'one-pot'] },
  { title: 'Crispy tofu stir-fry', why: 'Golden tofu with crunchy vegetables and a ginger-soy glaze.', time: '20 min', tags: ['tofu', 'quick'] },
  { title: 'Lentil bolognese', why: 'Hearty lentil sauce for pasta — good for a batch cook.', time: '40 min', tags: ['pasta', 'batch'] },
  { title: 'Black bean tacos', why: 'Smoky spiced black beans, avocado and quick pickled onion.', time: '20 min', tags: ['tacos', 'quick'] },
  { title: 'Roasted cauliflower tahini bowl', why: 'Charred cauliflower, grains and lemony tahini sauce.', time: '35 min', tags: ['bowl', 'roasting'] },
  { title: 'Miso glazed eggplant', why: 'Sticky, savoury miso glaze on roasted eggplant.', time: '30 min', tags: ['eggplant', 'umami'] },
  { title: 'Coconut chickpea soup', why: 'Cosy coconut and tomato broth with chickpeas and greens.', time: '25 min', tags: ['soup', 'cozy'] },
  { title: 'Cashew mac & cheese', why: 'Blended cashew sauce, nutritional yeast and smoked paprika.', time: '30 min', tags: ['comfort', 'pasta'] },
  { title: 'Falafel wraps with tahini', why: 'Crispy chickpea falafel, salad and garlicky tahini in flatbread.', time: '35 min', tags: ['wrap', 'chickpea'] },
  { title: 'Peanut noodles with edamame', why: 'Fast noodles in a peanut-lime sauce with edamame and cucumber.', time: '15 min', tags: ['noodles', 'quick'] },
  { title: 'Sweet potato & black bean chili', why: 'Smoky, filling chili that gets better the next day.', time: '45 min', tags: ['chili', 'batch'] },
  { title: 'Mushroom stroganoff', why: 'Mushrooms in a creamy mustard-paprika sauce over noodles.', time: '35 min', tags: ['mushroom', 'comfort'] },
  { title: 'Tofu scramble breakfast burrito', why: 'Turmeric tofu scramble, beans and salsa wrapped in a tortilla.', time: '15 min', tags: ['breakfast', 'tofu'] },
  { title: 'Quinoa tabbouleh bowl', why: 'Herby quinoa, cucumber, tomato and lemon — good cold.', time: '25 min', tags: ['salad', 'grain'] },
  { title: 'Red lentil dal', why: 'Soft red lentils simmered with cumin, turmeric and garlic.', time: '30 min', tags: ['dal', 'one-pot'] },
  { title: 'Pesto pasta with peas', why: 'Basil-spinach pesto tossed with pasta and sweet peas.', time: '20 min', tags: ['pasta', 'basil'] },
  { title: 'Crispy smashed potatoes', why: 'Crushed baby potatoes roasted until crisp, with herb aioli.', time: '40 min', tags: ['side', 'potatoes'] },
  { title: 'Thai green curry vegetables', why: 'Coconut green curry with aubergine, peppers and basil.', time: '30 min', tags: ['curry', 'coconut'] },
  { title: 'Stuffed bell peppers', why: 'Rice, black beans and corn baked in sweet peppers.', time: '45 min', tags: ['bake', 'meal-prep'] },
  { title: 'Banana oat pancakes', why: 'Fluffy banana-oat pancakes with maple syrup.', time: '15 min', tags: ['breakfast', 'sweet'] },
  { title: 'Mediterranean chickpea salad', why: 'Chickpeas, cucumber, olives and herbs with lemon dressing.', time: '15 min', tags: ['no-cook', 'salad'] },
  { title: 'Jackfruit BBQ sandwiches', why: 'Shredded jackfruit in smoky BBQ sauce on toasted buns.', time: '35 min', tags: ['sandwich', 'bbq'] },
  { title: 'Butternut squash risotto', why: 'Creamy roasted squash risotto with sage.', time: '40 min', tags: ['risotto', 'cozy'] },
  { title: 'Chocolate avocado mousse', why: 'Silky dessert whizzed from avocado, cocoa and maple.', time: '10 min', tags: ['dessert', 'easy'] },
  { title: 'Veggie sushi bowls', why: 'Seasoned rice, avocado, cucumber, carrot and sesame.', time: '30 min', tags: ['bowl', 'rice'] },
  { title: 'White bean & kale stew', why: 'Rustic white bean stew with kale and rosemary.', time: '35 min', tags: ['stew', 'greens'] },
  { title: 'Crispy chickpea pita', why: 'Spiced roasted chickpeas, salad and garlic sauce in warm pita.', time: '25 min', tags: ['pita', 'chickpea'] },
  { title: 'Tofu shakshuka', why: 'Cumin-tomato sauce with crumbled tofu — brunch sorted.', time: '25 min', tags: ['brunch', 'tomato'] },
  { title: 'Mango black bean salsa', why: 'Bright mango, bean and lime salsa for chips or tacos.', time: '10 min', tags: ['salsa', 'no-cook'] },
  { title: 'Slow-cooker veggie curry', why: 'Throw vegetables, chickpeas and coconut milk in and walk away.', time: '4 hr', tags: ['slow-cooker', 'curry'] }
];

export const FALLBACK_PICKS = [
  { title: 'The Bear', year: 2022, kind: 'TV series', cast: 'FX', why: 'Fast, funny, pressure-cooker kitchen drama.', tags: ['comedy', 'drama'] },
  { title: 'Paddington 2', year: 2017, kind: 'Movie', cast: '', why: 'A warm, endlessly rewatchable family film.', tags: ['family', 'comedy'] },
  { title: 'Severance', year: 2022, kind: 'TV series', cast: 'Apple TV+', why: 'Strange, stylish workplace thriller.', tags: ['drama', 'mystery'] },
  { title: 'Spirited Away', year: 2001, kind: 'Movie', cast: '', why: 'A hand-drawn animated classic for all ages.', tags: ['animation', 'family'] },
  { title: 'Somebody Somewhere', year: 2022, kind: 'TV series', cast: 'HBO', why: 'Gentle, funny slice-of-life comedy.', tags: ['comedy', 'drama'] },
  { title: 'Everything Everywhere All at Once', year: 2022, kind: 'Movie', cast: '', why: 'Wild multiverse adventure with a big heart.', tags: ['sci-fi', 'comedy'] },
  { title: 'Taskmaster', year: 2015, kind: 'TV series', cast: 'Channel 4', why: 'Comedians solve silly tasks — easy comfort viewing.', tags: ['comedy', 'game show'] },
  { title: 'Little Women', year: 2019, kind: 'Movie', cast: '', why: 'Lush, warm adaptation of the classic novel.', tags: ['drama', 'family'] }
];

export function hashString(s) {
  s = String(s);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function shuffled(items, seed) {
  const arr = items.slice();
  const rnd = mulberry32(hashString(seed));
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

export function stripHtml(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#(?:x27|39);/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function shortText(text, max = 150) {
  const clean = stripHtml(text);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (at > max * 0.5) return cut.slice(0, at + 1);
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : cut) + '\u2026';
}

function yearOf(value) {
  const m = /(\d{4})/.exec(String(value || ''));
  return m ? Number(m[1]) : null;
}

// ---------- shaping ----------

export function shapeShows(shows, seed) {
  const seen = new Set();
  const clean = [];
  for (const show of shows || []) {
    if (!show || !show.name) continue;
    const rating = show.rating && show.rating.average;
    const year = yearOf(show.premiered);
    if (show.status !== 'Running' || !rating || rating < SHOW_MIN_RATING) continue;
    if (!year || year < SHOW_MIN_YEAR) continue;
    if (!show.image || !(show.image.medium || show.image.original)) continue;
    const key = `${show.name}|${year}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(show);
  }
  clean.sort((a, b) => (b.rating.average - a.rating.average) || String(a.name).localeCompare(String(b.name)));
  // Take a pool of the best-rated shows, then pick a date-seeded spread.
  const pool = clean.slice(0, Math.max(SHOW_COUNT * 3, SHOW_COUNT));
  const picked = shuffled(pool, `${seed}:shows`).slice(0, SHOW_COUNT);
  return picked.map((show) => {
    const genres = (show.genres || []).filter(Boolean);
    const network = (show.network && show.network.name) || (show.webChannel && show.webChannel.name) || '';
    const runtime = show.averageRuntime || show.runtime;
    const why = `${show.rating.average}/10 on TVmaze` +
      (genres.length ? ` \u00b7 ${genres.slice(0, 2).join(' / ')}` : '') +
      (runtime ? ` \u00b7 ~${runtime} min` : '');
    return {
      title: show.name,
      year: yearOf(show.premiered),
      kind: 'TV series',
      cast: network,
      why,
      tags: genres.slice(0, 2),
      img: show.image.medium || show.image.original
    };
  });
}

function itunesValue(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.length ? itunesValue(value[value.length - 1]) : '';
  if (typeof value === 'object') {
    if (value.label != null) return String(value.label);
    if (value.attributes && value.attributes.label != null) return String(value.attributes.label);
    if (value.attributes && value.attributes.term != null) return String(value.attributes.term);
    return '';
  }
  return String(value);
}

export function shapeMovies(entries, seed) {
  const seen = new Set();
  const clean = [];
  for (const entry of entries || []) {
    if (!entry) continue;
    const title = itunesValue(entry['im:name']).trim().replace(/\s*\(\d{4}\)$/, '');
    if (!title) continue;
    if (seen.has(title.toLowerCase())) continue;
    const contentType = itunesValue(entry['im:contentType']);
    if (contentType && !/movie/i.test(contentType)) continue;
    seen.add(title.toLowerCase());
    const category = itunesValue(entry.category).trim();
    const summary = itunesValue(entry.summary);
    const images = Array.isArray(entry['im:image']) ? entry['im:image'] : [];
    let img = '';
    if (images.length) {
      const label = itunesValue(images[images.length - 1]);
      // Ask Apple for a crisp poster size instead of the 115x170 thumbnail.
      img = label.replace(/\/\d+x\d+bb\./, '/300x450bb.');
    }
    clean.push({
      title,
      year: yearOf(itunesValue(entry['im:releaseDate'])) || yearOf(entry['im:releaseDate'] && entry['im:releaseDate'].attributes && entry['im:releaseDate'].attributes.label),
      kind: 'Movie',
      cast: '',
      why: summary ? shortText(summary, 150) : (category ? `${category} movie in the Apple TV top movies.` : 'In the Apple TV top movies.'),
      tags: category ? [category] : [],
      img
    });
  }
  return shuffled(clean, `${seed}:movies`).slice(0, MOVIE_COUNT);
}

export function shapeMeals(meals) {
  const out = [];
  for (const meal of meals || []) {
    if (!meal || !meal.strMeal) continue;
    const area = meal.strArea ? String(meal.strArea) : '';
    out.push({
      title: meal.strMeal,
      why: area ? `Plant-based ${area} recipe from TheMealDB.` : 'Plant-based recipe from TheMealDB.',
      time: '',
      tags: [area, 'Vegan'].filter(Boolean),
      img: meal.strMealThumb || ''
    });
  }
  return out;
}

export function shapeCuratedRecipes(seed) {
  const picked = shuffled(CURATED_RECIPES, `${seed}:curated-recipes`).slice(0, RECIPE_COUNT);
  return picked.map((r) => ({
    title: r.title,
    why: r.why,
    time: r.time,
    tags: r.tags.slice()
  }));
}

export function buildPicks({ shows = [], movies = [], date = '1970-01-01' }) {
  const showItems = shapeShows(shows, date);
  const movieItems = shapeMovies(movies, date);
  const items = [];
  const n = Math.max(showItems.length, movieItems.length);
  for (let i = 0; i < n; i++) {
    if (showItems[i]) items.push(showItems[i]);
    if (movieItems[i]) items.push(movieItems[i]);
  }
  if (!items.length) {
    // Both live sources failed: keep the card useful with a small static set.
    for (const p of FALLBACK_PICKS) items.push({ ...p, tags: p.tags.slice() });
  }
  return { generatedFor: date, items };
}

export function buildRecipes({ meals = [], date = '1970-01-01' }) {
  const fresh = shapeMeals(meals);
  const curated = shapeCuratedRecipes(date);
  let items = fresh.concat(curated);
  if (items.length > RECIPE_COUNT) items = items.slice(0, RECIPE_COUNT);
  // The API recipes have photos, so shuffle everything but keep a date-seeded order.
  items = shuffled(items, `${date}:recipes`);
  return { generatedFor: date, items };
}

// ---------- network ----------

async function fetchJson(url, timeoutMs = 20000) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function fetchTvmazeShows() {
  const results = await Promise.allSettled(SHOW_PAGES.map((page) =>
    fetchJson(`https://api.tvmaze.com/shows?page=${page}`)
  ));
  const shows = [];
  for (const r of results) if (r.status === 'fulfilled' && Array.isArray(r.value)) shows.push(...r.value);
  if (!shows.length) throw new Error('TVmaze returned no shows');
  return shows;
}

async function fetchItunesMovies() {
  const data = await fetchJson('https://itunes.apple.com/us/rss/topmovies/limit=50/json');
  const entries = data && data.feed && data.feed.entry;
  if (!Array.isArray(entries) || !entries.length) throw new Error('iTunes returned no movies');
  return entries;
}

async function fetchVeganMeals() {
  const data = await fetchJson('https://www.themealdb.com/api/json/v1/1/filter.php?c=Vegan');
  const list = (data && data.meals) || [];
  const details = await Promise.allSettled(list.slice(0, 30).map((meal) =>
    fetchJson(`https://www.themealdb.com/api/json/v1/1/lookup.php?i=${encodeURIComponent(meal.idMeal)}`)
  ));
  const meals = [];
  for (const r of details) {
    if (r.status === 'fulfilled' && r.value && Array.isArray(r.value.meals) && r.value.meals[0]) meals.push(r.value.meals[0]);
  }
  return meals;
}

// ---------- main ----------

export async function generate({ date, root } = {}) {
  const day = date || new Date().toISOString().slice(0, 10);
  const dir = resolve(root || process.cwd());

  const [showsRes, moviesRes, mealsRes] = await Promise.allSettled([
    fetchTvmazeShows(),
    fetchItunesMovies(),
    fetchVeganMeals()
  ]);
  const shows = showsRes.status === 'fulfilled' ? showsRes.value : [];
  const movies = moviesRes.status === 'fulfilled' ? moviesRes.value : [];
  const meals = mealsRes.status === 'fulfilled' ? mealsRes.value : [];

  const warnings = [];
  if (showsRes.status === 'rejected') warnings.push(`shows: ${showsRes.reason && showsRes.reason.message ? showsRes.reason.message : showsRes.reason}`);
  if (moviesRes.status === 'rejected') warnings.push(`movies: ${moviesRes.reason && moviesRes.reason.message ? moviesRes.reason.message : moviesRes.reason}`);
  if (mealsRes.status === 'rejected') warnings.push(`recipes: ${mealsRes.reason && mealsRes.reason.message ? mealsRes.reason.message : mealsRes.reason}`);

  const picks = buildPicks({ shows, movies, date: day });
  const recipes = buildRecipes({ meals, date: day });

  mkdirSync(join(dir, 'data'), { recursive: true });
  writeFileSync(join(dir, 'data', 'picks.json'), JSON.stringify(picks, null, 2) + '\n');
  writeFileSync(join(dir, 'data', 'recipes.json'), JSON.stringify(recipes, null, 2) + '\n');

  const showCount = picks.items.filter((x) => x.kind === 'TV series').length;
  const movieCount = picks.items.filter((x) => x.kind === 'Movie').length;
  const mealCount = recipes.items.filter((x) => x.img).length;
  return {
    date: day,
    picks: picks.items.length,
    shows: showCount,
    movies: movieCount,
    recipes: recipes.items.length,
    apiRecipes: mealCount,
    warnings
  };
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  generate({ date: process.env.IDEAS_DATE, root }).then((report) => {
    console.log(`ideas for ${report.date}: ${report.picks} picks (${report.shows} shows, ${report.movies} movies), ` +
      `${report.recipes} recipes (${report.apiRecipes} with photos from TheMealDB)`);
    for (const w of report.warnings) console.warn(`warning: ${w} (using fallback/curated items)`);
  }, (err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
}
