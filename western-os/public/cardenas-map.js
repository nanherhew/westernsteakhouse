export const cardenasCenter = [17.985819,-93.3890702];
export const cardenasBounds = [[17.89,-93.47],[18.10,-93.23]];

export function inCardenas(point) {
  const [[south,west],[north,east]]=cardenasBounds;
  const [lat,lng]=point;
  return lat>=south && lat<=north && lng>=west && lng<=east;
}
