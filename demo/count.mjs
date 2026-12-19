// Count strictly positive finite numbers. Non-numbers never count.
export const countPositive = (xs) => xs.filter((x) => Number.isFinite(x) && x > 0).length
