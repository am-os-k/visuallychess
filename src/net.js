// Network switch shared by all modules: in offline mode the app never contacts other sites.
export const net = { offline: false };
export function assertOnline() {
  if (net.offline) throw new Error('offline mode is on (Settings → Privacy)');
}
