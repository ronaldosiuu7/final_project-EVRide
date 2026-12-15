import React from 'react';

// Frame-only shell for admin tables: callers keep building every row
// (cells, badges, empty state) exactly as before; only the wrapper,
// table and header row are shared. Classes stay on admin.css (.data-table).
export default function AdminTable({ headers, children }) {
  return (
    <div className="data-table-wrapper">
      <table className="data-table">
        <thead>
          <tr>
            {headers.map((header) => <th key={header}>{header}</th>)}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
