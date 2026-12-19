/*
 * TV Photos - defaults.
 *
 * Preview query overrides:
 *   ?interval=6000&refresh=60000&fade=800&shuffle=0&kenburns=0
 *   &retry=5000&cacheSize=4&preload=2&hud=2000&manifest=<url>
 *
 * The manifest is public, so no token or secret belongs here (or anywhere
 * else in this repo).
 */
window.TV_PHOTOS_CONFIG = {
  manifestUrl: 'https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/photos.json',

  // Slideshow
  intervalMs: 12000,      // time each photo stays on screen
  fadeMs: 1400,           // cross-fade duration
  shuffle: true,          // false = follow the manifest order (newest first)
  kenBurns: true,         // slow zoom/drift on the visible photo
  hudMs: 2800,            // how long the remote-control HUD stays visible

  // Sync and robustness
  refreshMs: 300000,      // re-read the manifest every 5 minutes
  bootRetryMs: 10000,     // retry quickly while there is nothing to show
  imageTimeoutMs: 25000,  // give up on a single image after this long

  // Preload/cache: keep decoded images for the current photo, the next
  // `preload` photos and the previous photo.
  preload: 2,
  cacheSize: 4
};
