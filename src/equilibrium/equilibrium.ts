import type { EquilibriumPoint, MarketSnapshot, OptionPoint } from "../core/types";

export function calculateEquilibriumCurve(snapshot: MarketSnapshot): EquilibriumPoint[] {
  return snapshot.expirations.flatMap((expirationDays, timeIndex) => {
    const slice = snapshot.points.filter(
      (point) => point.expirationDays === expirationDays && Number.isFinite(point.callPremium) && point.callPremium > 0 && Number.isFinite(point.putPremium) && point.putPremium > 0
    );
    if (!slice.length) return [];

    const valley = findValleyPoint(slice);
    return {
      expirationDays,
      timeIndex,
      price: valley.price,
      distance: Math.abs(valley.callPremium - valley.putPremium)
    };
  });
}

export function findValleyPoint(points: OptionPoint[]): OptionPoint {
  if (points.length === 0) {
    throw new Error("Cannot calculate equilibrium for an empty option slice.");
  }

  return points.reduce((best, point) => {
    const bestDistance = Math.abs(best.callPremium - best.putPremium);
    const distance = Math.abs(point.callPremium - point.putPremium);
    return distance < bestDistance ? point : best;
  });
}
