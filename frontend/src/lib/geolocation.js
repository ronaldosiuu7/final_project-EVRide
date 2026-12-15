// One-shot browser geolocation: resolves [latitude, longitude], rejects
// with the original GeolocationPositionError (code 1 = denied, 2 =
// unavailable, 3 = timeout) or an Error with code 'GEO_UNSUPPORTED' when
// the API does not exist. Callers own their error copy per surface.
export function getPositionOnce({ timeout = 8000, enableHighAccuracy = true, maximumAge = 60000 } = {}) {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    const error = new Error('Geolocation is not supported by this browser.');
    error.code = 'GEO_UNSUPPORTED';
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve([position.coords.latitude, position.coords.longitude]),
      reject,
      { enableHighAccuracy, timeout, maximumAge },
    );
  });
}
