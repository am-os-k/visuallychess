// Glicko-2 rating update for one game (Glickman 2012), with Lichess-style limits.
const TAU = 0.75, SCALE = 173.7178, EPS = 1e-6;
const RD_MIN = 45, RD_MAX = 500, VOL_MAX = 0.1;

/** player {r, rd, vol}, opponent {r, rd}, score 1 = win, 0 = loss → new {r, rd, vol} */
export function glicko2(player, opp, score) {
  const mu = (player.r - 1500) / SCALE, phi = player.rd / SCALE, sigma = player.vol;
  const muj = (opp.r - 1500) / SCALE, phij = opp.rd / SCALE;
  const g = 1 / Math.sqrt(1 + 3 * phij * phij / (Math.PI * Math.PI));
  const E = 1 / (1 + Math.exp(-g * (mu - muj)));
  const v = 1 / (g * g * E * (1 - E));
  const delta = v * g * (score - E);
  const a = Math.log(sigma * sigma);
  const f = (x) => {
    const ex = Math.exp(x), d = phi * phi + v + ex;
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * d * d) - (x - a) / (TAU * TAU);
  };
  let A = a, B;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else { let k = 1; while (f(a - k * TAU) < 0) k++; B = a - k * TAU; }
  let fA = f(A), fB = f(B);
  for (let i = 0; i < 100 && Math.abs(B - A) > EPS; i++) {
    const C = A + ((A - B) * fA) / (fB - fA), fC = f(C);
    if (fC * fB <= 0) { A = B; fA = fB; } else fA /= 2;
    B = C; fB = fC;
  }
  const sigmaNew = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi * phi + sigmaNew * sigmaNew);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * g * (score - E);
  return {
    r: 1500 + SCALE * muNew,
    rd: Math.min(RD_MAX, Math.max(RD_MIN, SCALE * phiNew)),
    vol: Math.min(VOL_MAX, sigmaNew),
  };
}
