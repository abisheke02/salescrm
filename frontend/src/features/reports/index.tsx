/**
 * features/reports/ - Reporting.
 *
 * Aggregation happens server-side (see mocks/server.ts pipelineReport /
 * sourceReport). Never fetch raw records and aggregate in the browser - it is
 * slow and it hands the client rows their RBAC scope should have excluded.
 *
 * Reports are config-driven too: a new entity gets pipeline and source reports
 * automatically, because both are derived from its config.
 */

import { useEffect, useState } from 'react';
import { humanize } from '../../components/DynamicForm';
import { api, errorMessage } from '../../services/api';
import type { EntityConfig } from '../../types';

interface StageRow {
  stage: string;
  label: string;
  count: number;
}

export default function ReportsPage() {
  const [configs, setConfigs] = useState<EntityConfig[]>([]);
  const [selected, setSelected] = useState('');
  const [stages, setStages] = useState<StageRow[]>([]);
  const [sources, setSources] = useState<{ source: string; count: number }[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listEntities()
      .then((list) => {
        setConfigs(list);
        setSelected((current) => current || list[0]?.key || '');
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    if (!selected) return;
    setError(null);
    // Both counts come from one entity; show whichever arrives, and say so if
    // either fails rather than leaving a half-empty page with no explanation.
    Promise.all([api.pipelineReport(selected), api.sourceReport(selected)])
      .then(([stageRows, sourceRows]) => {
        setStages(stageRows);
        setSources(sourceRows);
      })
      .catch((err) => {
        setStages([]);
        setSources([]);
        setError(errorMessage(err));
      });
  }, [selected]);

  const config = configs.find((c) => c.key === selected);
  const total = stages.reduce((sum, row) => sum + row.count, 0);
  const terminalWon = config?.pipeline.stages.find(
    (s) => s.terminal && s.color === 'green',
  );
  const won = stages.find((s) => s.stage === terminalWon?.value)?.count ?? 0;
  const maxStage = Math.max(1, ...stages.map((s) => s.count));
  const maxSource = Math.max(1, ...sources.map((s) => s.count));

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Reports</h1>
          <p>Aggregated server-side and filtered by your RBAC scope.</p>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      <div className="toolbar">
        {configs.map((entity) => (
          <button
            key={entity.key}
            className={`btn btn-sm${entity.key === selected ? ' btn-primary' : ''}`}
            onClick={() => setSelected(entity.key)}
          >
            {entity.labelPlural}
          </button>
        ))}
      </div>

      <div className="stat-row">
        <div className="stat">
          <div className="n">{total}</div>
          <div className="k">Total</div>
        </div>
        <div className="stat">
          <div className="n">{won}</div>
          <div className="k">{terminalWon?.label ?? 'Won'}</div>
        </div>
        <div className="stat">
          <div className="n">{total ? Math.round((won / total) * 100) : 0}%</div>
          <div className="k">Conversion</div>
        </div>
        <div className="stat">
          <div className="n">{sources.length}</div>
          <div className="k">Active sources</div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <div className="card card-pad">
          <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>Pipeline by stage</h3>
          {stages.map((row) => (
            <div className="bar-row" key={row.stage}>
              <span>{row.label}</span>
              <span className="bar">
                <i style={{ width: `${(row.count / maxStage) * 100}%` }} />
              </span>
              <span className="n">{row.count}</span>
            </div>
          ))}
        </div>

        <div className="card card-pad">
          <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>Leads by source</h3>
          {sources.length === 0 ? (
            <div className="muted" style={{ fontSize: 12.5 }}>
              No records in scope.
            </div>
          ) : (
            sources.map((row) => (
              <div className="bar-row" key={row.source}>
                <span>{humanize(row.source)}</span>
                <span className="bar">
                  <i style={{ width: `${(row.count / maxSource) * 100}%` }} />
                </span>
                <span className="n">{row.count}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
