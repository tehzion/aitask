import React from 'react';

interface ChartLegendProps {
  payload?: ReadonlyArray<{ value?: React.ReactNode; color?: string }>;
}

/** Same look as the chart library's legend, without the English "legend icon" it reads to screen readers. */
const ChartLegend: React.FC<ChartLegendProps> = ({ payload = [] }) => (
  <ul className="recharts-default-legend" style={{ padding: 0, margin: 0, textAlign: 'center' }}>
    {payload.map((entry, index) => (
      <li key={index} className="recharts-legend-item" style={{ display: 'inline-block', marginRight: 10 }}>
        <svg aria-hidden="true" width={14} height={14} viewBox="0 0 32 32" style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: 4 }}>
          <circle cx={16} cy={16} r={16} fill={entry.color} />
        </svg>
        <span className="recharts-legend-item-text" style={{ color: entry.color }}>{entry.value}</span>
      </li>
    ))}
  </ul>
);

export default ChartLegend;
