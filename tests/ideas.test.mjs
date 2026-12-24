import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURATED_RECIPES,
  FALLBACK_PICKS,
  shuffled,
  stripHtml,
  shapeShows,
  shapeMovies,
  shapeMeals,
  buildPicks,
  buildRecipes
} from '../scripts/build-ideas.mjs';

function tvShow(overrides = {}) {
  return {
    name: 'Test Show',
    status: 'Running',
    premiered: '2020-01-01',
    rating: { average: 8.4 },
    genres: ['Drama', 'Comedy'],
    averageRuntime: 45,
    network: { name: 'BBC One' },
    image: { medium: 'https://example.test/show-medium.jpg', original: 'https://example.test/show.jpg' },
    ...overrides
  };
}

function movieEntry(overrides = {}) {
  return {
    'im:name': { label: 'Test Movie (2024)' },
    'im:releaseDate': { label: '2024-05-01T00:00:00-07:00' },
    category: { attributes: { label: 'Drama' } },
    summary: { label: 'A short summary of the film that is long enough to display nicely on the card.' },
    'im:image': [
      { label: 'https://is1-ssl.mzstatic.com/image/thumb/x/115x170bb.jpg' },
      { label: 'https://is1-ssl.mzstatic.com/image/thumb/x/115x170bb.jpg' }
    ],
    ...overrides
  };
}

test('shuffled is deterministic, a permutation, and does not mutate input', () => {
  const input = Array.from({ length: 12 }, (_, i) => `x${i}`);
  const copy = input.slice();
  assert.deepEqual(shuffled(input, 'seed'), shuffled(input, 'seed'));
  assert.deepEqual(shuffled(input, 'seed').slice().sort(), copy.slice().sort());
  assert.deepEqual(input, copy);
  assert.notDeepEqual(shuffled(input, 'a'), shuffled(input, 'b'));
});

test('stripHtml removes tags and decodes common entities', () => {
  assert.equal(stripHtml('<p>Tom &amp; Jerry&#x27;s&nbsp;day</p>'), "Tom & Jerry's day");
});

test('shapeShows keeps only running, well-rated, illustrated modern shows', () => {
  const shows = [
    tvShow({ name: 'Good Show' }),
    tvShow({ name: 'Ended Show', status: 'Ended' }),
    tvShow({ name: 'Low Rated', rating: { average: 5.1 } }),
    tvShow({ name: 'No Image', image: null }),
    tvShow({ name: 'Too Old', premiered: '1990-01-01' }),
    tvShow({ name: 'No Rating', rating: null })
  ];
  const items = shapeShows(shows, '2026-01-01');
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Good Show');
  assert.equal(items[0].year, 2020);
  assert.equal(items[0].kind, 'TV series');
  assert.equal(items[0].cast, 'BBC One');
  assert.match(items[0].why, /8\.4\/10/);
  assert.match(items[0].why, /Drama \/ Comedy/);
  assert.equal(items[0].img, 'https://example.test/show-medium.jpg');
  assert.deepEqual(items[0].tags, ['Drama', 'Comedy']);
});

test('shapeMovies parses the iTunes RSS shape and upgrades poster size', () => {
  const items = shapeMovies([movieEntry()], '2026-01-01');
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Test Movie');
  assert.equal(items[0].year, 2024);
  assert.equal(items[0].kind, 'Movie');
  assert.deepEqual(items[0].tags, ['Drama']);
  assert.equal(items[0].img, 'https://is1-ssl.mzstatic.com/image/thumb/x/300x450bb.jpg');
  assert.match(items[0].why, /short summary/);
});

test('shapeMovies drops duplicates and non-movie content', () => {
  const items = shapeMovies([
    movieEntry(),
    movieEntry(),
    movieEntry({ 'im:name': { label: 'A Song' }, 'im:contentType': { attributes: { term: 'Music' } } })
  ], '2026-01-01');
  assert.equal(items.length, 1);
});

test('shapeMeals turns TheMealDB vegan details into card items', () => {
  const items = shapeMeals([
    { strMeal: 'Vegan Lasagna', strArea: 'Italian', strMealThumb: 'https://example.test/lasagna.jpg' },
    { strMeal: '', strArea: 'X' }
  ]);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], {
    title: 'Vegan Lasagna',
    why: 'Plant-based Italian recipe from TheMealDB.',
    time: '',
    tags: ['Italian', 'Vegan'],
    img: 'https://example.test/lasagna.jpg'
  });
});

test('buildPicks interleaves shows and movies and uses the fallback when both sources are empty', () => {
  const shows = Array.from({ length: 15 }, (_, i) => tvShow({ name: `Show ${i}`, rating: { average: 8 + i * 0.05 } }));
  const movies = Array.from({ length: 15 }, (_, i) => movieEntry({ 'im:name': { label: `Movie ${i} (2024)` } }));
  const picks = buildPicks({ shows, movies, date: '2026-01-01' });
  assert.equal(picks.generatedFor, '2026-01-01');
  assert.equal(picks.items.length, 24);
  assert.equal(picks.items.filter((x) => x.kind === 'TV series').length, 12);
  assert.equal(picks.items.filter((x) => x.kind === 'Movie').length, 12);
  for (let i = 0; i < 24; i += 2) {
    assert.equal(picks.items[i].kind, 'TV series');
    assert.equal(picks.items[i + 1].kind, 'Movie');
  }
  assert.deepEqual(buildPicks({ shows, movies, date: '2026-01-01' }), picks);

  const fallback = buildPicks({ shows: [], movies: [], date: '2026-01-01' });
  assert.equal(fallback.items.length, FALLBACK_PICKS.length);
  assert.ok(fallback.items.every((x) => x.title && x.kind));
});

test('buildRecipes mixes photo recipes with curated vegan ideas', () => {
  const meals = [
    { strMeal: 'Vegan Banh Mi', strArea: 'Vietnamese', strMealThumb: 'https://example.test/banhmi.jpg' },
    { strMeal: 'Vegan Lasagna', strArea: 'Italian', strMealThumb: 'https://example.test/lasagna.jpg' }
  ];
  const recipes = buildRecipes({ meals, date: '2026-01-01' });
  assert.equal(recipes.generatedFor, '2026-01-01');
  assert.equal(recipes.items.length, 24);
  assert.equal(recipes.items.filter((x) => x.img).length, 2);
  assert.equal(recipes.items.filter((x) => !x.img).length, 22);
  assert.ok(recipes.items.filter((x) => !x.img).every((x) => CURATED_RECIPES.some((c) => c.title === x.title)));
  assert.ok(recipes.items.every((x) => x.title && x.why && Array.isArray(x.tags)));
  assert.deepEqual(buildRecipes({ meals, date: '2026-01-01' }), recipes);
  // No live recipes at all still yields a full curated card feed.
  assert.equal(buildRecipes({ meals: [], date: '2026-01-01' }).items.length, 24);
});
