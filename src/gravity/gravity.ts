import type { GravityResult, MarketSnapshot, OptionPoint, Vector3Value } from "../core/types";

export function calculatePointMass(point: OptionPoint): number {
  const openInterest = finitePositive(point.openInterest);
  const gamma = finitePositive(point.gamma);
  const volume = finitePositive(point.volume);
  const callPremium = finitePositive(point.callPremium);
  const putPremium = finitePositive(point.putPremium);
  const baseMass = Math.max(0, openInterest * gamma * volume);
  if (baseMass > 0) return baseMass;

  const premiumEnergy = Math.max(0, callPremium + putPremium);
  const liquidityEnergy = Math.max(0, openInterest + volume);
  const derivedMass = premiumEnergy * Math.max(gamma, 0.000001) * Math.max(liquidityEnergy, 1);
  return derivedMass > 0 ? derivedMass : 0;
}

export function calculateGravity(snapshot: MarketSnapshot): GravityResult {
  let totalMass = 0;
  const weighted = { x: 0, y: 0, z: 0 };

  snapshot.points.forEach((point) => {
    const mass = calculatePointMass(point);
    totalMass += mass;
    weighted.x += point.expirationDays * mass;
    weighted.y += point.price * mass;
    weighted.z += ((finitePositive(point.callPremium) + finitePositive(point.putPremium)) / 2) * mass;
  });

  return {
    totalMass,
    centerOfMass:
      totalMass === 0
        ? { x: 0, y: 0, z: 0 }
        : {
            x: weighted.x / totalMass,
            y: weighted.y / totalMass,
            z: weighted.z / totalMass
          }
  };
}

function finitePositive(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function calculateGravityMotion(snapshots: MarketSnapshot[]): GravityResult {
  if (snapshots.length === 0) {
    throw new Error("Cannot calculate gravity motion without snapshots.");
  }

  const gravityFrames = snapshots.map(calculateGravity);
  const latest = gravityFrames[gravityFrames.length - 1];
  const velocity =
    gravityFrames.length >= 2
      ? subtract(latest.centerOfMass, gravityFrames[gravityFrames.length - 2].centerOfMass)
      : undefined;
  const acceleration =
    gravityFrames.length >= 3 && velocity
      ? subtract(velocity, subtract(gravityFrames[gravityFrames.length - 2].centerOfMass, gravityFrames[gravityFrames.length - 3].centerOfMass))
      : undefined;

  return {
    ...latest,
    velocity,
    acceleration
  };
}

function subtract(a: Vector3Value, b: Vector3Value): Vector3Value {
  return {
    x: a.x - b.x,
    y: a.y - b.y,
    z: a.z - b.z
  };
}
