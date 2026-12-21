import { apiRequest } from '../integrations/apiClient.js';

// Ba API phân tích doanh thu & tài chính thật từ backend
export function getRevenueReport({ from_date, to_date } = {}, { signal } = {}) {
  return apiRequest('/analytics/revenue', {
    query: { from_date, to_date },
    signal,
  });
}

export function getFinancialSummary({ from_date, to_date } = {}, { signal } = {}) {
  return apiRequest('/analytics/financial-summary', {
    query: { from_date, to_date },
    signal,
  });
}

export function getRevenueDetails({ from_date, to_date, page = 1, page_size = 20 } = {}, { signal } = {}) {
  return apiRequest('/analytics/revenue-details', {
    query: { from_date, to_date, page, page_size },
    signal,
  });
}

export function getOperationsReport({ from_date, to_date } = {}, { signal } = {}) {
  return apiRequest('/analytics/operations', {
    query: { from_date, to_date },
    signal,
  });
}
