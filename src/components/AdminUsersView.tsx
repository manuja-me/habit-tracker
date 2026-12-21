'use client';

import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { format, formatDistanceToNow, parseISO } from 'date-fns';
import {
  AlertOctagon,
  AlertTriangle,
  Clock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  adminDeleteUserAction,
  AdminUserRecord,
  getAdminUsersAction,
} from '../lib/server/actions';
import { ModalShell } from './ui/ModalShell';

interface AdminUsersViewProps {
  onOpenInvite?: () => void;
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function formatDateSafe(dateStr: string | null | undefined, pattern: string): string {
  if (!dateStr) return 'Unknown';
  try {
    const parsed = parseISO(dateStr);
    if (isNaN(parsed.getTime())) return dateStr;
    return format(parsed, pattern);
  } catch {
    return dateStr;
  }
}

export function AdminUsersView({ onOpenInvite }: AdminUsersViewProps) {
  const searchInputId = useId();
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [userToDelete, setUserToDelete] = useState<AdminUserRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [nowTimestamp, setNowTimestamp] = useState(() => Date.now());

  const fetchUsers = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setErrorMsg(null);

    try {
      const res = await getAdminUsersAction();
      if (res.success && res.users) {
        setUsers(res.users);
        setNowTimestamp(Date.now());
      } else {
        setErrorMsg(res.error || 'Could not load member accounts.');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message || 'Network error while loading member accounts.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let ignore = false;
    getAdminUsersAction()
      .then((res) => {
        if (ignore) return;
        if (res.success && res.users) {
          setUsers(res.users);
          setNowTimestamp(Date.now());
        } else {
          setErrorMsg(res.error || 'Could not load member accounts.');
        }
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (ignore) return;
        const message = err instanceof Error ? err.message : String(err);
        setErrorMsg(message || 'Network error while loading member accounts.');
        setIsLoading(false);
      });

    return () => {
      ignore = true;
    };
  }, []);

  const isUserInactive30Days = useCallback(
    (u: AdminUserRecord) => {
      if (u.role === 'owner' || u.deactivated_at) return false;
      const rawDate = u.last_login_at || u.created_at;
      if (!rawDate) return false;
      const timestamp = new Date(rawDate).getTime();
      if (isNaN(timestamp)) return false;
      return nowTimestamp - timestamp >= THIRTY_DAYS_MS;
    },
    [nowTimestamp]
  );

  const getDeactivationStatus = (deactivatedAt: string | null | undefined) => {
    if (!deactivatedAt) return null;
    const deactTime = new Date(deactivatedAt).getTime();
    if (isNaN(deactTime)) return null;
    const remainingMs = SEVEN_DAYS_MS - (nowTimestamp - deactTime);
    if (remainingMs <= 0) {
      return 'Purge overdue';
    }
    const days = Math.floor(remainingMs / (1000 * 60 * 60 * 24));
    const hours = Math.floor((remainingMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));
    if (days > 0) return `Purges in ${days}d ${hours}h`;
    if (hours > 0) return `Purges in ${hours}h ${minutes}m`;
    return `Purges in ${Math.max(1, minutes)}m`;
  };

  const formatLastLogin = (dateStr: string | null) => {
    if (!dateStr) return { text: 'No sign-in recorded', detail: null, isRecent: false };
    try {
      const parsed = parseISO(dateStr);
      if (isNaN(parsed.getTime())) return { text: dateStr, detail: null, isRecent: false };
      const diffMs = nowTimestamp - parsed.getTime();
      const isRecent = diffMs < 1000 * 60 * 30;
      return {
        text: formatDistanceToNow(parsed, { addSuffix: true }),
        detail: format(parsed, 'MMM d, yyyy, h:mm a'),
        isRecent,
      };
    } catch {
      return { text: dateStr, detail: null, isRecent: false };
    }
  };

  const handleConfirmDelete = async () => {
    if (!userToDelete || isDeleting) return;
    const target = userToDelete;
    setIsDeleting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await adminDeleteUserAction(target.id);
      if (res.success) {
        setUserToDelete(null);
        setUsers((prev) => prev.filter((u) => u.id !== target.id));
        setSuccessMsg(`Deleted ${target.username} and all associated habits and logs.`);
        await fetchUsers(true);
      } else {
        setErrorMsg(res.error || 'Could not delete member account.');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message || 'Network error while deleting member account.');
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return users;
    return users.filter(
      (u) =>
        u.username.toLowerCase().includes(query) ||
        u.role.toLowerCase().includes(query)
    );
  }, [users, searchQuery]);

  const ownerCount = useMemo(
    () => users.filter((u) => u.role === 'owner').length,
    [users]
  );
  const inactiveCount = useMemo(
    () => users.filter(isUserInactive30Days).length,
    [users, isUserInactive30Days]
  );
  const deactivatingCount = useMemo(
    () => users.filter((u) => u.role !== 'owner' && u.deactivated_at != null).length,
    [users]
  );

  const renderStatus = (u: AdminUserRecord) => {
    const deactText = getDeactivationStatus(u.deactivated_at);
    const isInactive30 = isUserInactive30Days(u);

    if (u.deactivated_at) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
          <AlertOctagon className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
          <span>{deactText || 'Pending purge'}</span>
        </span>
      );
    }
    if (isInactive30) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-accent">
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
          <span>Inactive 30+ days</span>
        </span>
      );
    }
    return (
      <span className="text-xs text-positive font-medium">
        Active
      </span>
    );
  };

  return (
    <div className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-subtle">
        <div>
          <h2 className="font-serif text-2xl sm:text-[26px] font-medium tracking-[-0.02em] leading-[1.2] text-main">
            Member accounts
          </h2>
          <p className="text-sm text-sub mt-1">
            Registered accounts, roles, and recent sign-in timestamps.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fetchUsers(true)}
            disabled={isLoading || isRefreshing}
            className="btn-secondary min-h-[44px] sm:min-h-[40px]"
          >
            <RefreshCw
              className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          {onOpenInvite && (
            <button
              type="button"
              onClick={onOpenInvite}
              className="btn-primary min-h-[44px] sm:min-h-[40px]"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              <span>Invite member</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex items-start gap-3 py-3 border-b border-subtle text-sm text-sub">
        <ShieldCheck className="w-4 h-4 text-positive flex-shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          Strict account isolation is enforced. Each member&apos;s habits, logs, and notes stay private, and PINs are salted and hashed with SHA-256. Neither administrators nor queries can view another member&apos;s data or credentials.
        </p>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-[8px] border border-[var(--destructive)]/40 bg-destructive-soft px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <p className="text-sm text-destructive">{errorMsg}</p>
          <button
            type="button"
            onClick={() => fetchUsers(users.length > 0)}
            disabled={isLoading || isRefreshing}
            className="btn-secondary min-h-[44px] sm:min-h-[36px] self-start sm:self-auto"
          >
            Retry
          </button>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="rounded-[8px] border border-[var(--positive)]/40 bg-positive-soft px-4 py-3 text-sm text-positive"
        >
          {successMsg}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-subtle rounded-[12px] border border-main overflow-hidden">
        <div className="p-4 bg-card">
          <div className="text-xs text-muted">Total accounts</div>
          <div className="mt-1 font-serif text-3xl font-medium tabular-nums text-main">
            {isLoading ? '-' : users.length}
          </div>
        </div>
        <div className="p-4 bg-card">
          <div className="text-xs text-muted">Owners</div>
          <div className="mt-1 font-serif text-3xl font-medium tabular-nums text-main">
            {isLoading ? '-' : ownerCount}
          </div>
        </div>
        <div className="p-4 bg-card">
          <div className="text-xs text-muted">Inactive (30+ days)</div>
          <div className="mt-1 font-serif text-3xl font-medium tabular-nums text-accent">
            {isLoading ? '-' : inactiveCount}
          </div>
        </div>
        <div className="p-4 bg-card">
          <div className="text-xs text-muted">Deactivating (7 days)</div>
          <div className="mt-1 font-serif text-3xl font-medium tabular-nums text-destructive">
            {isLoading ? '-' : deactivatingCount}
          </div>
        </div>
      </div>

      <section
        aria-label="Member directory"
        className="bg-card border border-main rounded-[12px] overflow-hidden"
      >
        <div className="p-4 border-b border-subtle flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="w-full sm:max-w-xs">
            <label
              htmlFor={searchInputId}
              className="block text-xs font-medium text-sub mb-1.5"
            >
              Filter members
            </label>
            <input
              id={searchInputId}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by username or role"
              className="input-editorial"
            />
          </div>
          <div className="text-xs font-mono tabular-nums text-muted">
            {isLoading
              ? 'Loading...'
              : `${filteredUsers.length} of ${users.length} shown`}
          </div>
        </div>

        {isLoading ? (
          <div role="status" className="py-12 px-4 text-center text-sm text-sub">
            Loading member accounts...
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-3">
            <p className="text-sm text-sub">
              {users.length === 0
                ? 'No member accounts found.'
                : `No members match "${searchQuery.trim()}".`}
            </p>
            {searchQuery.trim() && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="btn-secondary min-h-[44px] sm:min-h-[36px]"
              >
                Clear filter
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-subtle text-xs font-medium text-muted">
                    <th scope="col" className="py-3 pl-4 pr-3">Member</th>
                    <th scope="col" className="py-3 px-3">Role</th>
                    <th scope="col" className="py-3 px-3">Status</th>
                    <th scope="col" className="py-3 px-3">Joined</th>
                    <th scope="col" className="py-3 px-3">Last sign-in</th>
                    <th scope="col" className="py-3 pl-3 pr-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle">
                  {filteredUsers.map((u) => {
                    const isOwner = u.role === 'owner';
                    const loginInfo = formatLastLogin(u.last_login_at);
                    const createdDate = formatDateSafe(u.created_at, 'MMM d, yyyy');

                    return (
                      <tr key={u.id} className="hover:bg-subtle/30 transition-colors">
                        <th scope="row" className="py-3.5 pl-4 pr-3 font-medium text-sm text-main">
                          {u.username}
                        </th>
                        <td className="py-3.5 px-3 text-xs text-sub">
                          {isOwner ? 'Owner' : 'Member'}
                        </td>
                        <td className="py-3.5 px-3">
                          {renderStatus(u)}
                        </td>
                        <td className="py-3.5 px-3 text-xs font-mono tabular-nums text-sub whitespace-nowrap">
                          {createdDate}
                        </td>
                        <td className="py-3.5 px-3 text-xs text-sub">
                          <div className="flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-muted flex-shrink-0" aria-hidden="true" />
                            <span>{loginInfo.text}</span>
                            {loginInfo.isRecent && (
                              <span className="text-positive font-medium">(recent)</span>
                            )}
                          </div>
                          {loginInfo.detail && (
                            <div className="text-[11px] font-mono tabular-nums text-muted mt-0.5">
                              {loginInfo.detail}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 pl-3 pr-4 text-right">
                          {isOwner ? (
                            <span className="text-xs text-muted">Protected</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setUserToDelete(u);
                                setErrorMsg(null);
                              }}
                              aria-label={`Delete member ${u.username}`}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-[8px] border border-main bg-input text-xs font-medium text-destructive hover:bg-destructive-soft hover:border-[var(--destructive)] transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="md:hidden divide-y divide-subtle">
              {filteredUsers.map((u) => {
                const isOwner = u.role === 'owner';
                const loginInfo = formatLastLogin(u.last_login_at);
                const createdDate = formatDateSafe(u.created_at, 'MMM d, yyyy');

                return (
                  <li key={u.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-base font-medium text-main truncate">
                          {u.username}
                        </div>
                        <div className="text-xs text-muted mt-0.5">
                          {isOwner ? 'Owner' : 'Member'}, joined{' '}
                          <span className="font-mono tabular-nums">{createdDate}</span>
                        </div>
                      </div>
                      <div className="flex-shrink-0">{renderStatus(u)}</div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-subtle">
                      <div className="text-xs text-sub flex items-center gap-1.5 min-w-0">
                        <Clock className="w-3.5 h-3.5 text-muted flex-shrink-0" aria-hidden="true" />
                        <span className="truncate">{loginInfo.text}</span>
                      </div>

                      {!isOwner && (
                        <button
                          type="button"
                          onClick={() => {
                            setUserToDelete(u);
                            setErrorMsg(null);
                          }}
                          aria-label={`Delete member ${u.username}`}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 rounded-[8px] border border-main bg-input text-xs font-medium text-destructive hover:bg-destructive-soft hover:border-[var(--destructive)] transition-colors flex-shrink-0 touch-manipulation"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <ModalShell
        isOpen={userToDelete !== null}
        onClose={() => {
          if (!isDeleting) setUserToDelete(null);
        }}
        title="Delete member account"
        description={
          userToDelete
            ? `Permanently delete ${userToDelete.username} and all associated habits, logs, and notes? This cannot be undone.`
            : undefined
        }
        maxWidth="sm"
        footer={
          <>
            <button
              type="button"
              disabled={isDeleting}
              onClick={() => setUserToDelete(null)}
              className="btn-secondary min-h-[44px] sm:min-h-[40px]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={handleConfirmDelete}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-[40px] px-4 rounded-[8px] bg-destructive text-[var(--destructive-fg)] text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {isDeleting ? 'Deleting...' : 'Delete account'}
            </button>
          </>
        }
      >
        <p className="text-sm text-sub leading-relaxed">
          All habit definitions, completion history, and daily planner notes belonging to{' '}
          <span className="font-medium text-main">{userToDelete?.username}</span> will be removed immediately.
        </p>
      </ModalShell>
    </div>
  );
}
