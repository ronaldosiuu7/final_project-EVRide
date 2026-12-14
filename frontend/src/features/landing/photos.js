const STATION_PHOTOS = [
  '/images/stations/station-1.jpg',
  '/images/stations/station-2.jpg',
  '/images/stations/station-3.jpg',
  '/images/stations/station-4.jpg',
  '/images/stations/station-5.jpg',
  '/images/stations/station-6.jpg',
  '/images/stations/station-7.jpg',
];

const STATION_NAME_MAP = [
  ['hoan kiem', STATION_PHOTOS[0]],
  ['ho tay', STATION_PHOTOS[1]],
  ['van mieu', STATION_PHOTOS[2]],
  ['pho co', STATION_PHOTOS[3]],
  ['de la thanh', STATION_PHOTOS[4]],
  ['cau giay', STATION_PHOTOS[5]],
  ['my dinh', STATION_PHOTOS[6]],
];

export const CITY_VEHICLE_PHOTOS = [
  '/images/vehicles/city-1.jpg',
  '/images/vehicles/city-2.jpg',
];

export const LONG_RANGE_VEHICLE_PHOTOS = [
  '/images/vehicles/long-range-1.jpg',
  '/images/vehicles/long-range-2.jpg',
];

export const VEHICLE_PHOTOS = [
  ...CITY_VEHICLE_PHOTOS,
  ...LONG_RANGE_VEHICLE_PHOTOS,
];

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .trim();
}

function photoFor(id, photos) {
  const sum = String(id ?? '').split('').reduce((total, char) => total + char.charCodeAt(0), 0);
  return photos[sum % photos.length];
}

export function photoForStation(stationOrId) {
  if (stationOrId && typeof stationOrId === 'object') {
    const normalizedName = normalizeText(stationOrId.name);
    const matched = STATION_NAME_MAP.find(([keyword]) => normalizedName.includes(keyword));
    if (matched) return matched[1];
    return photoFor(stationOrId.id, STATION_PHOTOS);
  }
  return photoFor(stationOrId, STATION_PHOTOS);
}

export function photoForVehicle(vehicleOrId) {
  if (vehicleOrId && typeof vehicleOrId === 'object') {
    const modelCode = String(vehicleOrId.model_code || vehicleOrId.model || '').toUpperCase();
    if (modelCode.includes('LONG')) {
      return photoFor(vehicleOrId.id, LONG_RANGE_VEHICLE_PHOTOS);
    }
    if (modelCode.includes('CITY')) {
      return photoFor(vehicleOrId.id, CITY_VEHICLE_PHOTOS);
    }
    return photoFor(vehicleOrId.id, VEHICLE_PHOTOS);
  }
  return photoFor(vehicleOrId, VEHICLE_PHOTOS);
}
