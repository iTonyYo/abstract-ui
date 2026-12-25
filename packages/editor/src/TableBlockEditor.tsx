import {
  addTableColumn,
  addTableRow,
  parsePipeTable,
  removeTableColumn,
  removeTableRow,
  serializePipeTable,
  updateTableCell,
} from '@qipao/markdown';
import { DEFAULT_EDITOR_LABELS, type EditorLabels } from './types.ts';

export interface TableBlockEditorProps {
  raw: string;
  readOnly?: boolean;
  labels?: EditorLabels;
  onChange: (nextRaw: string) => void;
}

export function TableBlockEditor({
  raw,
  readOnly = false,
  labels = DEFAULT_EDITOR_LABELS,
  onChange,
}: TableBlockEditorProps) {
  const table = parsePipeTable(raw);
  if (!table) {
    return <pre className="qe-code-pre">{raw}</pre>;
  }

  return (
    <div className="qe-table-wrap" data-md-table="">
      <table className="qe-table">
        <thead>
          <tr>
            {table.headers.map((header, ci) => (
              <th
                key={ci}
                style={{ textAlign: table.alignments[ci] ?? 'start' }}
              >
                <input
                  type="text"
                  className="qe-table-input"
                  value={header}
                  readOnly={readOnly}
                  aria-label={`表头 ${ci + 1}`}
                  style={{ textAlign: table.alignments[ci] ?? 'start' }}
                  onChange={(ev) =>
                    onChange(
                      serializePipeTable(
                        updateTableCell(table, -1, ci, ev.target.value),
                      ),
                    )
                  }
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr key={ri}>
              {row.map((cell, ci) => (
                <td key={ci}>
                  <input
                    type="text"
                    className="qe-table-input"
                    value={cell}
                    readOnly={readOnly}
                    aria-label={`第 ${ri + 1} 行第 ${ci + 1} 列`}
                    style={{ textAlign: table.alignments[ci] ?? 'start' }}
                    onChange={(ev) =>
                      onChange(
                        serializePipeTable(
                          updateTableCell(table, ri, ci, ev.target.value),
                        ),
                      )
                    }
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!readOnly && (
        <div className="qe-table-controls" role="toolbar" aria-label="表格操作">
          <button
            type="button"
            className="qe-table-icon-btn"
            aria-label={labels.addRow}
            title={labels.addRow}
            onClick={() => onChange(serializePipeTable(addTableRow(table)))}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="2" y="2.5" width="12" height="4.2" rx="1.1" fill="currentColor" fillOpacity="0.18" />
              <path d="M8 9.2v4.3M5.85 11.35h4.3" strokeWidth="1.6" />
            </svg>
          </button>
          <button
            type="button"
            className="qe-table-icon-btn"
            aria-label={labels.addColumn}
            title={labels.addColumn}
            onClick={() =>
              onChange(serializePipeTable(addTableColumn(table, `列 ${table.headers.length + 1}`)))
            }
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="2.5" y="2" width="4.2" height="12" rx="1.1" fill="currentColor" fillOpacity="0.18" />
              <path d="M11.35 5.85v4.3M9.2 8h4.3" strokeWidth="1.6" />
            </svg>
          </button>
          {(table.rows.length > 0 || table.headers.length > 1) && (
            <span className="qe-table-sep" aria-hidden="true" />
          )}
          {table.rows.length > 0 && (
            <button
              type="button"
              className="qe-table-icon-btn is-danger"
              aria-label={labels.removeRow}
              title={labels.removeRow}
              onClick={() =>
                onChange(serializePipeTable(removeTableRow(table, table.rows.length - 1)))
              }
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="2.5" width="12" height="4.2" rx="1.1" fill="currentColor" fillOpacity="0.18" />
                <path d="M5.6 11.35h4.8" strokeWidth="1.7" />
              </svg>
            </button>
          )}
          {table.headers.length > 1 && (
            <button
              type="button"
              className="qe-table-icon-btn is-danger"
              aria-label={labels.removeColumn}
              title={labels.removeColumn}
              onClick={() =>
                onChange(
                  serializePipeTable(removeTableColumn(table, table.headers.length - 1)),
                )
              }
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2.5" y="2" width="4.2" height="12" rx="1.1" fill="currentColor" fillOpacity="0.18" />
                <path d="M9.1 8h4.8" strokeWidth="1.7" />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
