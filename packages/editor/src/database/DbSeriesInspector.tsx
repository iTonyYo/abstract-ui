/**
 * Single-series Keynote-style refinement drawer inside `DbDataFieldEditor`.
 * Continuous sliders (lineWidth, fillAlpha) use local 60fps optimistic preview and commit once on pointerup/blur.
 */

import { useState } from 'react';
import type { DbChartSeriesConfig, DbTrendType } from '@qipao/markdown';
import { DB_COLOR_SWATCHES } from './db-palettes.ts';
import { IconChevronLeft } from './DbIcons.tsx';

export interface DbSeriesInspectorProps {
  series: DbChartSeriesConfig;
  defaultLabel: string;
  defaultColor: string;
  onPatch: (patch: Partial<DbChartSeriesConfig>, opts?: { undoKind?: 'typing' | 'boundary'; coalesceKey?: string }) => void;
  onPreviewWidth?: (lineWidth: number | null) => void;
  onPreviewAlpha?: (fillAlpha: number | null) => void;
  onClose: () => void;
  blockKeyPrefix: string;
}

export function DbSeriesInspector({
  series,
  defaultLabel,
  defaultColor,
  onPatch,
  onPreviewWidth,
  onPreviewAlpha,
  onClose,
  blockKeyPrefix,
}: DbSeriesInspectorProps) {
  const [draftWidth, setDraftWidth] = useState<number | null>(null);
  const [draftAlpha, setDraftAlpha] = useState<number | null>(null);

  const curColor = series.color || defaultColor;
  const curWidth = draftWidth ?? series.lineWidth ?? 2;
  const curAlpha = draftAlpha ?? series.fillAlpha ?? 0.2;

  return (
    <div className="qe-db-series-drawer" data-db-ui="">
      <div className="qe-db-sub-head">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <button type="button" className="qe-db-icon-btn" aria-label="返回" onClick={onClose}>
            <span className="qe-db-back-chevron" style={{ display: 'inline-flex' }}>
              <IconChevronLeft size={12} />
            </span>
          </button>
          <span>系列精修 · {series.label || defaultLabel}</span>
        </span>
        <button type="button" className="qe-db-link-btn" onClick={onClose}>
          完成
        </button>
      </div>

      <div className="qe-db-field-grid">
        <label className="qe-db-field">
          <span>显示别名</span>
          <input
            type="text"
            className="qe-db-input"
            data-db-local-input=""
            value={series.label ?? ''}
            placeholder={defaultLabel}
            onChange={(ev) =>
              onPatch(
                { label: ev.currentTarget.value },
                { undoKind: 'typing', coalesceKey: `${blockKeyPrefix}:s:${series.col}:label` },
              )
            }
          />
        </label>

        <label className="qe-db-field">
          <span>单位</span>
          <input
            type="text"
            className="qe-db-input"
            data-db-local-input=""
            value={series.unit ?? ''}
            placeholder="mmHg / bpm / %"
            onChange={(ev) =>
              onPatch(
                { unit: ev.currentTarget.value },
                { undoKind: 'typing', coalesceKey: `${blockKeyPrefix}:s:${series.col}:unit` },
              )
            }
          />
        </label>

        <label className="qe-db-field">
          <span>小数位</span>
          <select
            className="qe-db-select"
            value={series.decimals ?? ''}
            onChange={(ev) => {
              const raw = ev.currentTarget.value;
              onPatch({ decimals: raw === '' ? undefined : Number(raw) });
            }}
          >
            <option value="">自动</option>
            {[0, 1, 2, 3, 4].map((d) => (
              <option key={d} value={d}>
                {d} 位
              </option>
            ))}
          </select>
        </label>

        <label className="qe-db-field">
          <span>Y 轴归属</span>
          <select
            className="qe-db-select"
            value={series.axis ?? 'left'}
            onChange={(ev) =>
              onPatch({ axis: ev.currentTarget.value === 'right' ? 'right' : 'left' })
            }
          >
            <option value="left">左 Y 轴</option>
            <option value="right">右 Y 轴</option>
          </select>
        </label>
      </div>

      <div className="qe-db-field">
        <span>配色</span>
        <div className="qe-db-swatches">
          {DB_COLOR_SWATCHES.map((sw) => (
            <button
              key={sw.hex}
              type="button"
              className={`qe-db-swatch-btn${curColor.toLowerCase() === sw.hex.toLowerCase() ? ' is-active' : ''}`}
              style={{ background: sw.hex }}
              title={sw.label}
              aria-label={sw.label}
              onClick={() => onPatch({ color: sw.hex })}
            />
          ))}
          <input
            type="color"
            className="qe-db-color-picker"
            aria-label="自定义系列颜色"
            value={/^#[0-9a-fA-F]{6}$/.test(curColor) ? curColor : '#6aa8f8'}
            onChange={(ev) => onPatch({ color: ev.currentTarget.value }, { undoKind: 'typing', coalesceKey: `${blockKeyPrefix}:s:${series.col}:color` })}
          />
        </div>
      </div>

      <div className="qe-db-field-grid">
        <label className="qe-db-field">
          <span>线型</span>
          <select
            className="qe-db-select"
            value={series.lineStyle ?? 'solid'}
            onChange={(ev) =>
              onPatch({ lineStyle: ev.currentTarget.value as DbChartSeriesConfig['lineStyle'] })
            }
          >
            <option value="solid">实线</option>
            <option value="dashed">虚线</option>
            <option value="dotted">点线</option>
          </select>
        </label>

        <label className="qe-db-field">
          <span>趋势辅助线</span>
          <select
            className="qe-db-select"
            value={series.trend ?? 'none'}
            onChange={(ev) => onPatch({ trend: ev.currentTarget.value as DbTrendType })}
          >
            <option value="none">无</option>
            <option value="ma3">3 期均线</option>
            <option value="ma7">7 期均线</option>
            <option value="linear">线性趋势</option>
          </select>
        </label>
      </div>

      <label className="qe-db-field">
        <span>线宽 ({curWidth.toFixed(1)} px)</span>
        <input
          type="range"
          min={1}
          max={5}
          step={0.2}
          value={curWidth}
          onChange={(ev) => {
            const v = Number(ev.currentTarget.value);
            setDraftWidth(v);
            onPreviewWidth?.(v);
          }}
          onPointerUp={(ev) => {
            const v = Number(ev.currentTarget.value);
            setDraftWidth(null);
            onPreviewWidth?.(null);
            onPatch({ lineWidth: Math.round(v * 10) / 10 });
          }}
          onKeyUp={(ev) => {
            const v = Number(ev.currentTarget.value);
            setDraftWidth(null);
            onPreviewWidth?.(null);
            onPatch({ lineWidth: Math.round(v * 10) / 10 });
          }}
        />
      </label>

      <label className="qe-db-field">
        <span>面积透明度 ({Math.round(curAlpha * 100)}%)</span>
        <input
          type="range"
          min={0}
          max={0.5}
          step={0.02}
          value={curAlpha}
          onChange={(ev) => {
            const v = Number(ev.currentTarget.value);
            setDraftAlpha(v);
            onPreviewAlpha?.(v);
          }}
          onPointerUp={(ev) => {
            const v = Number(ev.currentTarget.value);
            setDraftAlpha(null);
            onPreviewAlpha?.(null);
            onPatch({ fillAlpha: Math.round(v * 100) / 100 });
          }}
          onKeyUp={(ev) => {
            const v = Number(ev.currentTarget.value);
            setDraftAlpha(null);
            onPreviewAlpha?.(null);
            onPatch({ fillAlpha: Math.round(v * 100) / 100 });
          }}
        />
      </label>

      <div className="qe-db-toggles">
        <label className="qe-db-check-row">
          <input
            type="checkbox"
            checked={Boolean(series.showPoints)}
            onChange={(ev) => onPatch({ showPoints: ev.currentTarget.checked })}
          />
          <span>显示数据点</span>
        </label>
        <label className="qe-db-check-row">
          <input
            type="checkbox"
            checked={Boolean(series.showValueLabels)}
            onChange={(ev) => onPatch({ showValueLabels: ev.currentTarget.checked })}
          />
          <span>显示数值标签</span>
        </label>
        <label className="qe-db-check-row">
          <input
            type="checkbox"
            checked={Boolean(series.hidden)}
            onChange={(ev) => onPatch({ hidden: ev.currentTarget.checked })}
          />
          <span>隐藏此系列</span>
        </label>
      </div>
    </div>
  );
}
