import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, captureIdentity, isSameIdentity, subscribe } from '../../lib/api.js';
import { RETURN_CHECKLIST_STEPS } from './rentalLifecycle.js';

function sessionKey() {
  return JSON.stringify(captureIdentity());
}

function initialState(scope) {
  return {
    scope,
    checklist: RETURN_CHECKLIST_STEPS.map(() => false),
    confirmOpen: false,
    confirmStationId: null,
    stationId: null,
    request: null,
    quote: null,
    quoteError: null,
  };
}

export function useReturnFlow({ rental, stations, nearestStations, onQuote }) {
  const owner = useSyncExternalStore(subscribe, sessionKey);
  const active = rental?.status === 'IN_RENT';
  const scope = active ? `${owner}:${rental.id}` : null;
  const [state, setState] = useState(() => initialState(scope));
  if (state.scope !== scope) setState(initialState(scope));

  const latest = useRef(null);
  useLayoutEffect(() => () => { latest.current = null; }, [scope]);

  const checklistDone = state.checklist.every(Boolean);
  const confirmStation = nearestStations.find(({ station }) => station.id === state.confirmStationId)?.station
    ?? nearestStations[0]?.station;
  const selectedStation = stations.find((station) => station.id === state.stationId) ?? null;
  const canConfirmReturn = active && checklistDone && Boolean(confirmStation);

  function update(changes) {
    setState((current) => ({ ...current, ...changes }));
  }

  function pickStation(station) {
    update({ stationId: station.id, request: null, quote: null, quoteError: null });
  }

  function confirmReturnStation() {
    if (!canConfirmReturn || sessionKey() !== owner) return;
    pickStation(confirmStation);
    update({ confirmOpen: false });
  }

  async function askQuote() {
    if (!active || !selectedStation || state.request || sessionKey() !== owner) return;
    const request = captureIdentity();
    const stationId = String(selectedStation.id);
    latest.current = request;
    update({ request, quote: null, quoteError: null });
    let quote = null;
    let quoteError = null;
    try {
      const { data } = await api.requestReturnQuote(rental.id, { return_station_id: stationId });
      if (String(data?.rental_id) !== String(rental.id) || String(data?.return_station_id) !== stationId) {
        throw new Error('Báo giá không khớp với chuyến đi hoặc trạm trả xe.');
      }
      quote = data;
    } catch (error) {
      quoteError = Object.values(error?.fieldErrors ?? {}).join(' ') || error?.message || 'Không lấy được báo giá.';
    }
    if (latest.current !== request || !isSameIdentity(request)) return;
    // A station change discards the displayed quote but still reconciles the rental.
    setState((current) => current.request === request
      ? { ...current, request: null, quote, quoteError }
      : current);
    if (quote) onQuote?.(quote);
  }

  return {
    checklist: state.checklist,
    checklistDone,
    toggleChecklist: (index) => setState((current) => ({
      ...current,
      checklist: current.checklist.map((done, i) => i === index ? !done : done),
    })),
    confirmOpen: state.confirmOpen,
    confirmStation,
    canConfirmReturn,
    openConfirm: () => update({ confirmOpen: true, confirmStationId: state.stationId }),
    closeConfirm: () => update({ confirmOpen: false }),
    selectConfirmStation: (confirmStationId) => update({ confirmStationId }),
    confirmReturnStation,
    selectedStation,
    pickStation,
    quote: selectedStation ? state.quote : null,
    quoteBusy: Boolean(state.request),
    quoteError: state.quoteError,
    askQuote,
  };
}
