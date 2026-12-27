import {
  Activity,
  FileText,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  adminToggleUserStatus,
  deleteOfficeDocument,
  fetchAdminDashboardData,
  formatBytes,
  formatTimestamp,
  logSystemEvent,
} from '../../lib/officeApi';
import type {
  OfficeDocumentRecord,
  OfficeUserProfile,
  SystemLogRecord,
} from '../../types';

export function AdminDashboardPanel({
  currentProfile,
  onDocumentDeleted,
}: {
  currentProfile: OfficeUserProfile;
  onDocumentDeleted: (docId: string) => void;
}) {
  const [tab, setTab] = useState<'users' | 'documents' | 'logs'>('users');
  const [users, setUsers] = useState<OfficeUserProfile[]>([]);
  const [documents, setDocuments] = useState<OfficeDocumentRecord[]>([]);
  const [logs, setLogs] = useState<SystemLogRecord[]>([]);
  const [logFilter, setLogFilter] = useState<'all' | 'error' | 'success' | 'info'>('all');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const data = await fetchAdminDashboardData();
      setUsers(data.users);
      setDocuments(data.documents);
      setLogs(data.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load administrator telemetry.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (currentProfile.role === 'admin') {
      void loadAll();
    }
  }, [currentProfile.role]);

  async function handleToggleUser(u: OfficeUserProfile) {
    if (u.uid === currentProfile.uid) return;
    setBusyId(u.uid);
    setError('');
    try {
      const updated = await adminToggleUserStatus(u);
      setUsers((prev) => prev.map((item) => (item.uid === updated.uid ? updated : item)));
      await logSystemEvent({
        action: 'ADMIN_USER_STATUS',
        stage: updated.status,
        status: 'info',
        message: `Admin ${updated.status === 'suspended' ? 'suspended' : 'reactivated'} user ${updated.email}.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update user status.');
    } finally {
      setBusyId('');
    }
  }

  async function handleDeleteDoc(d: OfficeDocumentRecord) {
    setBusyId(d.id);
    setError('');
    try {
      await deleteOfficeDocument(d);
      setDocuments((prev) => prev.filter((item) => item.id !== d.id));
      onDocumentDeleted(d.id);
      await logSystemEvent({
        action: 'ADMIN_DELETE_DOCUMENT',
        stage: d.format,
        status: 'info',
        documentId: d.id,
        message: `Admin removed document "${d.fileName}".`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete document.');
    } finally {
      setBusyId('');
    }
  }

  const totalStorage = useMemo(
    () => documents.reduce((sum, d) => sum + (d.sizeBytes || 0), 0),
    [documents],
  );
  const errorCount = useMemo(
    () => logs.filter((l) => l.status === 'error').length,
    [logs],
  );
  const filteredLogs = useMemo(
    () => (logFilter === 'all' ? logs : logs.filter((l) => l.status === logFilter)),
    [logs, logFilter],
  );

  if (currentProfile.role !== 'admin') {
    return (
      <div className="obsidian-surface rounded-2xl p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-rose-400" />
        <h2 className="mt-3 font-editorial text-2xl font-semibold text-[#fffaf0]">
          Executive Admin Access Required
        </h2>
        <p className="mt-2 text-[13px] text-[#c8d3e3]">
          This suite is restricted to authorized corporate administrators.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Summary Strip */}
      <div className="obsidian-surface rounded-2xl p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-[11.5px] font-semibold tracking-[0.14em] text-[#fbd47c] uppercase">
              Executive Suite · Administrator Control
            </p>
            <h2 className="mt-1 font-editorial text-2xl font-semibold text-[#fffaf0]">
              Corporate Operations, Users &amp; AI Telemetry
            </h2>
          </div>

          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#f5c768]/28 bg-[#0b1d3e] px-3.5 py-2 text-[12.5px] font-medium text-[#fffaf0] hover:border-[#fbd47c]/60 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#fbd47c] ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Data</span>
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 tabular-nums">
          <div className="rounded-xl border border-[#f5c768]/20 bg-[#081734]/90 p-4">
            <div className="flex items-center justify-between text-[12px] text-[#c8d3e3]">
              <span>Registered Accounts</span>
              <Users className="h-4 w-4 text-[#fbd47c]" />
            </div>
            <p className="mt-2 font-heading text-2xl font-semibold text-[#fffaf0]">{users.length}</p>
          </div>
          <div className="rounded-xl border border-[#f5c768]/20 bg-[#081734]/90 p-4">
            <div className="flex items-center justify-between text-[12px] text-[#c8d3e3]">
              <span>Vault Documents</span>
              <FileText className="h-4 w-4 text-[#93c5fd]" />
            </div>
            <p className="mt-2 font-heading text-2xl font-semibold text-[#fffaf0]">
              {documents.length}
            </p>
          </div>
          <div className="rounded-xl border border-[#f5c768]/20 bg-[#081734]/90 p-4">
            <div className="flex items-center justify-between text-[12px] text-[#c8d3e3]">
              <span>Managed Storage</span>
              <HardDrive className="h-4 w-4 text-[#34d399]" />
            </div>
            <p className="mt-2 font-heading text-2xl font-semibold text-[#fffaf0]">
              {formatBytes(totalStorage)}
            </p>
          </div>
          <div className="rounded-xl border border-[#f5c768]/20 bg-[#081734]/90 p-4">
            <div className="flex items-center justify-between text-[12px] text-[#c8d3e3]">
              <span>System Errors</span>
              <Activity className="h-4 w-4 text-rose-300" />
            </div>
            <p className="mt-2 font-heading text-2xl font-semibold text-[#fffaf0]">{errorCount}</p>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          {(
            [
              { id: 'users', label: `Users (${users.length})` },
              { id: 'documents', label: `Documents & Storage (${documents.length})` },
              { id: 'logs', label: `Activity & Logs (${logs.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-xl px-4 py-2 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                tab === t.id
                  ? 'gold-cta-btn font-semibold'
                  : 'border border-[#f5c768]/20 bg-[#081734] text-[#c8d3e3] hover:text-[#fffaf0]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-400/35 bg-rose-500/12 px-4 py-2.5 text-[12.5px] text-rose-200">
            {error}
          </div>
        )}
      </div>

      {loading ? (
        <div className="obsidian-soft flex items-center justify-center gap-2 rounded-2xl p-10 text-[13px] text-[#c8d3e3]">
          <Loader2 className="h-5 w-5 animate-spin text-[#fbd47c]" />
          <span>Loading corporate operations data…</span>
        </div>
      ) : tab === 'users' ? (
        <div className="obsidian-surface overflow-x-auto rounded-2xl p-5">
          <table className="w-full min-w-[680px] text-left text-[13px]">
            <thead className="border-b border-[#f5c768]/20 text-[11.5px] uppercase tracking-wider text-[#9aa9c0]">
              <tr>
                <th className="pb-3 pr-4">Employee / Member</th>
                <th className="pb-3 pr-4">Role</th>
                <th className="pb-3 pr-4">Status</th>
                <th className="pb-3 pr-4">Docs / Storage</th>
                <th className="pb-3 pr-4">Last Active</th>
                <th className="pb-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f5c768]/10 tabular-nums">
              {users.map((u) => {
                const isSelf = u.uid === currentProfile.uid;
                return (
                  <tr key={u.uid} className="hover:bg-[#0b1d3e]/65">
                    <td className="py-3 pr-4">
                      <p className="font-medium text-[#fffaf0]">{u.displayName}</p>
                      <p className="text-[12px] text-[#9aa9c0]">{u.email}</p>
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium ${
                          u.role === 'admin'
                            ? 'bg-[#f5c768]/18 text-[#fbd47c]'
                            : 'bg-[#081734] text-[#d7e0ed]'
                        }`}
                      >
                        {u.role === 'admin' && <ShieldCheck className="h-3 w-3" />}
                        {u.role}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11.5px] font-medium ${
                          u.status === 'active'
                            ? 'bg-[#10b981]/18 text-[#6ee7b7]'
                            : 'bg-rose-500/18 text-rose-300'
                        }`}
                      >
                        {u.status}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-[#d7e0ed]">
                      {u.documentCount || 0} docs · {formatBytes(u.storageBytesUsed || 0)}
                    </td>
                    <td className="py-3 pr-4 text-[#9aa9c0]">
                      {formatTimestamp(u.lastActiveAt)}
                    </td>
                    <td className="py-3 text-right">
                      {isSelf ? (
                        <span className="text-[11.5px] text-[#9aa9c0]">Current Admin</span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === u.uid}
                          onClick={() => void handleToggleUser(u)}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                            u.status === 'active'
                              ? 'border border-rose-400/35 bg-rose-500/12 text-rose-200 hover:bg-rose-500/22'
                              : 'border border-[#34d399]/35 bg-[#10b981]/18 text-[#6ee7b7] hover:bg-[#10b981]/28'
                          }`}
                        >
                          {u.status === 'active' ? (
                            <>
                              <UserX className="h-3.5 w-3.5" />
                              <span>Suspend</span>
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5" />
                              <span>Reactivate</span>
                            </>
                          )}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : tab === 'documents' ? (
        <div className="obsidian-surface overflow-x-auto rounded-2xl p-5">
          <table className="w-full min-w-[720px] text-left text-[13px]">
            <thead className="border-b border-[#f5c768]/20 text-[11.5px] uppercase tracking-wider text-[#9aa9c0]">
              <tr>
                <th className="pb-3 pr-4">Document</th>
                <th className="pb-3 pr-4">Format / Engine</th>
                <th className="pb-3 pr-4">Size</th>
                <th className="pb-3 pr-4">Mistakes</th>
                <th className="pb-3 pr-4">Status</th>
                <th className="pb-3 pr-4">Uploaded</th>
                <th className="pb-3 text-right">Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f5c768]/10 tabular-nums">
              {documents.map((d) => (
                <tr key={d.id} className="hover:bg-[#0b1d3e]/65">
                  <td className="py-3 pr-4">
                    <p className="max-w-[240px] truncate font-medium text-[#fffaf0]">{d.fileName}</p>
                    <p className="font-mono-tabular text-[11px] text-[#9aa9c0]">
                      Owner: {(d.userId || 'unknown').slice(0, 12)}…
                    </p>
                  </td>
                  <td className="py-3 pr-4 text-[#d7e0ed]">
                    .{(d.format || 'txt').toUpperCase()} · {d.extractionMethod || 'Extractor'}
                  </td>
                  <td className="py-3 pr-4 text-[#d7e0ed]">{formatBytes(d.sizeBytes)}</td>
                  <td className="py-3 pr-4 text-rose-300">{d.mistakeCount}</td>
                  <td className="py-3 pr-4">
                    <span className="rounded-md bg-[#10b981]/18 px-2 py-0.5 text-[11.5px] text-[#6ee7b7]">
                      {d.status}
                    </span>
                  </td>
                  <td className="py-3 pr-4 text-[#9aa9c0]">{formatTimestamp(d.createdAt)}</td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      disabled={busyId === d.id}
                      onClick={() => void handleDeleteDoc(d)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-400/35 bg-rose-500/12 px-2.5 py-1.5 text-[12px] text-rose-200 hover:bg-rose-500/22 disabled:opacity-40 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Remove</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="obsidian-surface rounded-2xl p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-[#f8f5ee]">
              Live Pipeline &amp; Security Audit Trail
            </p>
            <div className="flex items-center gap-1.5">
              {(['all', 'success', 'error', 'info'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setLogFilter(f)}
                  className={`rounded-lg px-2.5 py-1 text-[11.5px] capitalize whitespace-nowrap shrink-0 ${
                    logFilter === f
                      ? 'gold-cta-btn font-semibold'
                      : 'border border-[#f5c768]/18 bg-[#081734] text-[#c8d3e3] hover:text-[#fffaf0]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-[#9aa9c0]">No log entries found.</p>
          ) : (
            <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
              {filteredLogs.map((l) => (
                <div
                  key={l.id}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-[#f5c768]/16 bg-[#081734]/90 px-4 py-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10.5px] font-semibold uppercase ${
                          l.status === 'error'
                            ? 'bg-rose-500/20 text-rose-300'
                            : l.status === 'success'
                              ? 'bg-[#10b981]/20 text-[#6ee7b7]'
                              : 'bg-sky-500/20 text-sky-300'
                        }`}
                      >
                        {l.status}
                      </span>
                      <span className="font-mono-tabular font-semibold text-[#fffaf0]">
                        {l.action}
                      </span>
                      <span className="text-[#c8d3e3]">· {l.stage}</span>
                      <span className="text-[#9aa9c0]">· {l.userEmail}</span>
                    </div>
                    <p className="mt-1 text-[12.5px] text-[#d7e0ed]">{l.message}</p>
                  </div>
                  <span className="shrink-0 font-mono-tabular text-[11.5px] text-[#9aa9c0]">
                    {formatTimestamp(l.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
