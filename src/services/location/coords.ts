/** The decimals a stored coordinate keeps: 5 is about 1 metre, as precise as a user's place (`userinfo.lat`, `lon`, `geom`) needs to be and no more. */
export const COORD_DECIMALS = 5;

/** A coordinate cut to `COORD_DECIMALS` decimals (rounded, not truncated). */
export const roundCoord = (n: number): number => Math.round(n * 10 ** COORD_DECIMALS) / 10 ** COORD_DECIMALS;
