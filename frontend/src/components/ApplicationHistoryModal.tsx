'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertBanner, EmptyState, Modal, StatusBadge, TableSkeleton } from '@/components/ui';
import { ApiError, getApplicationHistory } from '@/lib/api';
import type { ApplicationEvent } from '@/types/domain';

interface ApplicationHistoryModalProps {
  applicationId: string | null;
  subtitle?: string;
  onClose: () => void;
}

export function ApplicationHistoryModal({ applicationId, subtitle, onClose }: ApplicationHistoryModalProps) {
  const [events, setEvents] = useState<ApplicationEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadHistory = useCallback(async (id: string, signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const data = await getApplicationHistory(id, signal);
      if (!signal?.aborted) setEvents(data);
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof ApiError ? err.message : 'Unable to load application history.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!applicationId) {
      setEvents([]);
      setError('');
      return;
    }
    const controller = new AbortController();
    loadHistory(applicationId, controller.signal);
    return () => controller.abort();
  }, [applicationId, loadHistory]);

  return (
    <Modal
      open={Boolean(applicationId)}
      title="Application status history"
      onClose={onClose}
      size="lg"
      footer={
        <button type="button" className="btn secondary" onClick={onClose}>
          Close
        </button>
      }
    >
      {subtitle && (
        <p className="muted" style={{ margin: 0 }}>
          {subtitle}
        </p>
      )}

      {error && (
        <div className="stack" style={{ gap: 10 }}>
          <AlertBanner kind="error" message={error} />
          {applicationId && (
            <div>
              <button type="button" className="btn secondary sm" onClick={() => loadHistory(applicationId)}>
                Retry
              </button>
            </div>
          )}
        </div>
      )}

      {loading && <TableSkeleton rows={3} />}

      {!loading && !error && events.length === 0 && (
        <EmptyState title="No status events recorded" description="Status changes will appear here chronologically." />
      )}

      {!loading && !error && events.length > 0 && (
        <ol className="timeline-list" aria-label="Status history timeline">
          {events.map((ev, index) => (
            <li key={`${ev.at}-${ev.to}-${index}`} className="timeline-item">
              <div className="row-between">
                <div className="row">
                  {ev.from ? (
                    <>
                      <StatusBadge status={ev.from} />
                      <span className="muted mono">-&gt;</span>
                    </>
                  ) : (
                    <span className="muted mono">Initial</span>
                  )}
                  <StatusBadge status={ev.to} />
                  {ev.isOverride && <span className="role-chip">Admin override</span>}
                </div>
                <span className="muted mono" style={{ fontSize: 12 }}>
                  {new Date(ev.at).toLocaleString()}
                </span>
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                By <strong>{ev.actorName}</strong> ({ev.actorRole})
              </div>
              {ev.note && <p style={{ margin: 0, fontSize: 13 }}>{ev.note}</p>}
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}
