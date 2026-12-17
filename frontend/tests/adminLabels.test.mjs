import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  STATUS_CONFIG,
  getStatusLabel,
  getStatusOptions,
} from '../src/utils/statusConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_SRC = path.resolve(__dirname, '../src');

const EXEMPT_IDENTICAL_CODES = new Set(['CCCD']);

test('every STATUS_CONFIG domain label is non-empty Vietnamese without raw enum codes', () => {
  for (const [domain, entries] of Object.entries(STATUS_CONFIG)) {
    for (const [code, meta] of Object.entries(entries)) {
      assert.equal(typeof meta.label, 'string', `${domain}.${code} label must be a string`);
      assert.ok(meta.label.trim().length > 0, `${domain}.${code} label must be non-empty`);
      assert.equal(getStatusLabel(domain, code), meta.label);
      if (!EXEMPT_IDENTICAL_CODES.has(code)) {
        assert.equal(
          meta.label.includes(code),
          false,
          `${domain}.${code} label "${meta.label}" must not leak raw enum code`
        );
      }
    }

    const opts = getStatusOptions(domain);
    assert.equal(opts.length, Object.keys(entries).length);
    for (const opt of opts) {
      assert.equal(opt.label, entries[opt.value].label);
    }
  }
});

test('admin modals do not display raw enum codes or technical snake_case field names', () => {
  const targetFiles = [
    'features/admin/StationFormModal.jsx',
    'features/admin/VehicleMoveModal.jsx',
    'features/admin/VehicleFormModal.jsx',
    'features/admin/AdminStationList.jsx',
    'features/checkins/CheckInActionModal.jsx',
    'features/tickets/TicketCreateModal.jsx',
    'features/maintenance/MaintenanceCreateModal.jsx',
    'features/maintenance/MaintenanceActionModal.jsx',
    'features/incidents/IncidentActionModals.jsx',
    'features/incidents/IncidentIntakeModal.jsx',
    'features/users/StaffCreateModal.jsx',
    'features/users/UserDetailPage.jsx',
    'features/promotions/PromotionCreateModal.jsx',
    'features/promotions/AdminPromotionList.jsx',
    'features/prices/PriceCreateModal.jsx',
    'features/documents/AdminDocumentVerifyPage.jsx',
  ];

  const forbiddenPatterns = [
    /\((?:ACTIVE|INACTIVE|CONTINUE_RENTAL|NO_ANSWER|ESCALATE|PERCENTAGE|FIXED_AMOUNT|INTACT|REPAIRABLE|UNREPAIRABLE|NOT_REQUIRED|AGREED|AUTHORITY_DECISION|CLOSED|AVAILABLE|COMPLETED|STAFF|MANAGER)\)/,
    /Maintenance Order/,
    /\(next_check_at/,
    /\(expected_rent_amount\)/,
    /\(payment_method/,
    /\(payment_reference/,
    /<code>(?:OPEN|IN_PROGRESS|COMPLETED|AVAILABLE|CUSTOMER|STAFF|SYSTEM|ABANDONMENT|CLOSED_INCIDENT|MAINTENANCE|SUSPECTED_STOLEN|INVESTIGATING|IN_RENT|STOLEN|incident_id)<\/code>/,
  ];

  for (const rel of targetFiles) {
    const content = fs.readFileSync(path.join(FRONTEND_SRC, rel), 'utf8');
    for (const pattern of forbiddenPatterns) {
      assert.equal(
        pattern.test(content),
        false,
        `${rel} still contains forbidden raw enum/field text matching ${pattern}`
      );
    }
  }
});
