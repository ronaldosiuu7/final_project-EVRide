// Facade only: implementation lives in transport.js (HTTP), session.js
// (rolling sessions + cross-tab sync), idempotency.js (intent store) and
// endpoints.js (domain routes). All existing `lib/api.js` import paths and
// names keep working unchanged.

export { ApiError, setTransportForTests } from './transport.js';
export {
  applyUser,
  captureIdentity,
  clearSession,
  getSnapshot,
  isSameIdentity,
  subscribe,
} from './session.js';
export { api } from './endpoints.js';
