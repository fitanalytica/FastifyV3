// docs/data/api.md section 1b and server.md ("Setup stages"). `userlogin.stage` says how far the user has come in the first-run journey. **Only `SETUP_DONE` has a meaning to the server: compare with `===`, never `>=`**
// (the gaps are room for steps that may come later; the old app also wrote 4 for a finished journey). What the screens are, and in what order, is the app's: it works the screen out from the profile it reads.
/** The install: `downloads.stage` once the first call (`POST /download`) succeeded. */
export const STAGE_INSTALLED = 1;
/** Signed in: `userlogin.stage` when the login row is made (its `userinfo` row is made with it). */
export const STAGE_LOGGED_IN = 2;
/** The journey is finished (the success screen): the user is restored and goes on to the app. */
export const SETUP_DONE = 4;
