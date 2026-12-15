# EVRide

Domain language shared across the EVRide frontend: landing, map, customer portal and admin all speak these terms.

## Language

**Status vocabulary**:
The canonical label and tone for every badge-rendered status (rental, wallet transaction, document, ticket, vehicle), pinned to the backend status constraints. One home for all status wording.
_Avoid_: status map, label map

**Billing derivation**:
The pure fare maths that mirrors the server quote — first-30-minutes flat fee plus per-minute charge beyond it, minus discount — including invoice and quote breakdowns derived from pricing snapshots. Display estimates only; the server always quotes the real settlement.
_Avoid_: fare helper, pricing util
