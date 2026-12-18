// Runs first, in <head>, before anything shows: other names of the app (www, .com, typos) and the
// old address with nothing stored go to visuallychess.org (src/address.js). window.__vcLeaving tells
// app.js not to start on a page that is on its way out.
import { leaveFor } from './address.js';

const to = leaveFor(location);
if (to) {
  window.__vcLeaving = true;
  location.replace(to);
}
