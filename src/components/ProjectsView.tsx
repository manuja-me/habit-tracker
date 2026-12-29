'use client';

import React, {
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  createContext,
} from 'react';
import {
  Plus,
  Trash2,
  X,
  Building2,
  User,
  ChevronDown,
  ChevronRight,
  Check,
  Settings,
  Pencil,
  RotateCcw,
} from 'lucide-react';
import { Project, ProjectGroup, ProjectGroupKind, ProjectStatus, ProjectTask } from '../lib/types';
import { generateId } from '../lib/utils/storage';
import { COLOR_PALETTES } from '../lib/utils/icons';
import {
  getProjectsAction,
  saveProjectAction,
  deleteProjectAction,
  saveProjectGroupAction,
  deleteProjectGroupAction,
} from '../lib/server/actions';
import { ModalShell } from './ui/ModalShell';
import { scheduleFocusFirstAvailable } from './ui/focusManagement';
import { Select, type SelectItem } from './ui/Select';

const STAGE_OPTIONS: SelectItem[] = [
  { value: 'active', label: 'Ongoing (active)' },
  { value: 'planned', label: 'Planned (future)' },
];

const GROUP_KIND_OPTIONS: SelectItem[] = [
  { value: 'org', label: 'Organization' },
  { value: 'person', label: 'Person' },
];

const LOCAL_KEY = 'zenith_projects_v1';
const getProjectsStorageKey = (uid?: string) => (uid ? `zenith_projects_v1_${uid}` : LOCAL_KEY);
const DEFAULT_GROUP_COLOR = COLOR_PALETTES[0]?.hex || '#FE8019';

const SessionExpiredContext = createContext<(() => void) | undefined>(undefined);

function isAuthError(err?: string | null): boolean {
  if (!err) return false;
  return (
    err.includes('Unauthorized') ||
    err.includes('Valid session required') ||
    err.includes('signed-in account changed')
  );
}

function getSwatchCheckColor(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#161513';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.58 ? '#161513' : '#FAF8F4';
}

type Result = { success: boolean; error?: string };
type ProjectEdit = (project: Project) => Project;
type GroupChanges = Partial<Pick<ProjectGroup, 'name' | 'color'>>;
type FilterTab = 'all' | 'active' | 'planned';

type PendingDelete =
  | { type: 'project'; project: Project }
  | { type: 'group'; group: ProjectGroup; projectCount: number }
  | null;

type ProjectBoard = { projects: Project[]; groups: ProjectGroup[] };
type BoardEdit = (board: ProjectBoard) => ProjectBoard;
const boardWrites = new Map<string, Promise<void>>();

function AddForm({
  onAdd,
  onCancel,
  children,
  className,
}: {
  onAdd: (name: string) => Promise<Result>;
  onCancel?: () => void;
  children: React.ReactNode;
  className: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const onSessionExpired = useContext(SessionExpiredContext);

  const submit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const input = event.currentTarget.elements.namedItem('name') as HTMLInputElement | null;
    if (!input) return;
    const trimmed = input.value.trim();
    if (!trimmed) {
      setError('Enter a name first.');
      input.focus();
      return;
    }
    setPending(true);
    setError('');
    try {
      const result = await onAdd(trimmed);
      if (result.success) input.value = '';
      else setError(result.error || 'Could not save. Try again.');
    } catch {
      setError('Could not save. Try again.');
    } finally {
      setPending(false);
      if (input.isConnected) {
        input.focus();
      }
    }
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={
        onCancel
          ? (event) => {
              if (event.key === 'Escape' && !pending) {
                event.preventDefault();
                onCancel();
              }
            }
          : undefined
      }
      noValidate
    >
      <fieldset disabled={pending} aria-busy={pending} className={className}>
        {children}
      </fieldset>
      {error ? (
        <div
          role="alert"
          className="mt-2 flex flex-wrap items-center gap-2 text-xs text-destructive"
        >
          <span>{isAuthError(error) ? 'Session expired. Sign in to save changes.' : error}</span>
          {isAuthError(error) && onSessionExpired ? (
            <button
              type="button"
              onClick={onSessionExpired}
              className="underline font-medium hover:text-main"
            >
              Sign in
            </button>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

function GroupIcon({
  kind,
  className = 'h-3.5 w-3.5',
}: {
  kind: ProjectGroupKind;
  className?: string;
}) {
  return kind === 'org' ? (
    <Building2 className={className} aria-hidden="true" />
  ) : (
    <User className={className} aria-hidden="true" />
  );
}

function GroupColorSwatch({ color, size = 'sm' }: { color: string; size?: 'sm' | 'xs' }) {
  const dim = size === 'sm' ? 'h-2.5 w-2.5' : 'h-2 w-2';
  return (
    <span
      aria-hidden="true"
      className={`${dim} shrink-0 rounded-[3px] border border-black/15`}
      style={{ backgroundColor: color }}
    />
  );
}

function TaskTitleEditor({
  task,
  onSave,
  onClose,
}: {
  task: ProjectTask;
  onSave: (title: string) => Promise<Result>;
  onClose: () => void;
}) {
  const inputId = useId();
  const [value, setValue] = useState(task.title);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);

  const commit = async () => {
    if (saving.current) return;
    const title = value.trim();
    if (!title) {
      setError('Task title cannot be empty.');
      return;
    }
    if (title === task.title) {
      onClose();
      return;
    }
    saving.current = true;
    setPending(true);
    setError('');
    try {
      const res = await onSave(title);
      if (res.success) onClose();
      else setError(res.error || 'Could not save task.');
    } catch {
      setError('Could not save task.');
    } finally {
      saving.current = false;
      setPending(false);
    }
  };

  return (
    <form
      className="flex-1 min-w-0 space-y-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        void commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !saving.current) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <label htmlFor={inputId} className="block text-xs font-medium text-sub">
        Edit task
      </label>
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0">
        <input
          id={inputId}
          autoFocus
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError('');
          }}
          readOnly={pending}
          maxLength={200}
          className="input-editorial min-w-[160px] flex-1 py-2 text-sm"
        />
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="submit"
            disabled={pending}
            aria-label={`Save task "${task.title}"`}
            className="btn-primary min-h-[44px] sm:min-h-[36px] px-3 text-xs"
          >
            Save
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onClose}
            aria-label="Cancel editing"
            className="btn-ghost min-h-[44px] sm:min-h-[36px] px-2.5 text-xs"
          >
            Cancel
          </button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function buildGroupSelectOptions(groups: ProjectGroup[]): SelectItem[] {
  const orgs = groups.filter((g) => g.kind === 'org');
  const people = groups.filter((g) => g.kind === 'person');
  const items: SelectItem[] = [{ value: '', label: 'Unassigned' }];
  if (orgs.length > 0) {
    items.push({
      label: 'Organizations',
      options: orgs.map((g) => ({ value: g.id, label: g.name })),
    });
  }
  if (people.length > 0) {
    items.push({
      label: 'People',
      options: people.map((g) => ({ value: g.id, label: g.name })),
    });
  }
  return items;
}

function ConfirmDeleteModal({
  target,
  onClose,
  onConfirm,
}: {
  target: PendingDelete;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [pending, setPending] = useState(false);

  const isProject = target?.type === 'project';
  const title = isProject ? 'Delete project' : 'Delete group';
  const description = target
    ? target.type === 'project'
      ? `Permanently delete "${target.project.title}" and all of its tasks and notes?`
      : target.projectCount > 0
        ? `Delete "${target.group.name}"? Its ${target.projectCount} ${target.projectCount === 1 ? 'project' : 'projects'} will become Unassigned.`
        : `Delete "${target.group.name}" from your organizations and people list?`
    : '';

  const handleConfirm = async () => {
    if (pending) return;
    setPending(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setPending(false);
    }
  };

  return (
    <ModalShell
      isOpen={Boolean(target)}
      onClose={pending ? () => {} : onClose}
      title={title}
      description={description}
      maxWidth="sm"
      footer={
        <>
          <button
            type="button"
            disabled={pending}
            onClick={onClose}
            className="btn-secondary min-h-[44px] sm:min-h-[40px]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => void handleConfirm()}
            className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-2 rounded-[8px] bg-destructive px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {pending ? 'Deleting...' : isProject ? 'Delete project' : 'Delete group'}
          </button>
        </>
      }
    >
      <p className="text-sm text-sub leading-relaxed">
        {isProject
          ? 'This cannot be undone.'
          : 'Projects stay intact and will simply move to Unassigned.'}
      </p>
    </ModalShell>
  );
}

function ProjectSettingsModal({
  project,
  groups,
  isOpen,
  onClose,
  onChange,
  onRequestDelete,
}: {
  project: Project;
  groups: ProjectGroup[];
  isOpen: boolean;
  onClose: () => void;
  onChange: (edit: ProjectEdit) => Promise<Result>;
  onRequestDelete: () => void;
}) {
  const titleId = useId();
  const groupId = useId();
  const statusId = useId();
  const notesId = useId();
  const newTaskId = useId();

  const [titleDraft, setTitleDraft] = useState(project.title);
  const [notesDraft, setNotesDraft] = useState(project.notes);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);

  const flushDetails = useCallback(() => {
    const cleanTitle = titleDraft.trim();
    const titleChanged = Boolean(cleanTitle && cleanTitle !== project.title);
    const notesChanged = notesDraft !== project.notes;
    if (titleChanged || notesChanged) {
      void onChange((current) => ({
        ...current,
        title: titleChanged ? cleanTitle : current.title,
        notes: notesChanged ? notesDraft : current.notes,
      }));
    }
  }, [titleDraft, notesDraft, project.title, project.notes, onChange]);

  const handleClose = () => {
    flushDetails();
    onClose();
  };

  const handleAddSubtask = (title: string) => {
    const task: ProjectTask = { id: generateId(), title, done: false };
    return onChange((current) => ({ ...current, tasks: [...current.tasks, task] }));
  };

  const handleRemoveSubtask = (taskId: string) => {
    if (editingTaskId === taskId) setEditingTaskId(null);
    void onChange((current) => ({
      ...current,
      tasks: current.tasks.filter((t) => t.id !== taskId),
    }));
  };

  const completedCount = project.tasks.filter((t) => t.done).length;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={handleClose}
      title="Edit project"
      description={project.title}
      maxWidth="lg"
      footer={
        <button
          type="button"
          onClick={handleClose}
          className="btn-primary min-h-[44px] sm:min-h-[40px]"
        >
          Done
        </button>
      }
    >
      <div className="space-y-5">
        <div className="space-y-1.5">
          <label htmlFor={titleId} className="block text-xs font-medium text-sub">
            Project title
          </label>
          <input
            id={titleId}
            value={titleDraft}
            maxLength={200}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => {
              const clean = titleDraft.trim();
              if (!clean) {
                setTitleDraft(project.title);
                return;
              }
              if (clean !== project.title) {
                void onChange((current) => ({ ...current, title: clean }));
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            className="input-editorial"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor={groupId} className="block text-xs font-medium text-sub">
              Organization or person
            </label>
            <Select
              id={groupId}
              value={project.group_id ?? ''}
              onChange={(val) =>
                void onChange((current) => ({ ...current, group_id: val || null }))
              }
              options={buildGroupSelectOptions(groups)}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor={statusId} className="block text-xs font-medium text-sub">
              Stage
            </label>
            <Select
              id={statusId}
              value={project.status}
              onChange={(val) =>
                void onChange((current) => ({
                  ...current,
                  status: val as ProjectStatus,
                }))
              }
              options={STAGE_OPTIONS}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor={notesId} className="block text-xs font-medium text-sub">
            Notes
          </label>
          <textarea
            id={notesId}
            value={notesDraft}
            rows={3}
            onChange={(e) => setNotesDraft(e.target.value)}
            onBlur={() => {
              if (notesDraft !== project.notes) {
                void onChange((current) => ({ ...current, notes: notesDraft }));
              }
            }}
            placeholder={
              project.status === 'active'
                ? 'Context, decisions, or next steps'
                : 'Goals, scope, or prerequisites'
            }
            className="input-editorial resize-y leading-relaxed"
          />
        </div>

        <div className="space-y-3 pt-1">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-medium text-main">Tasks</h3>
            <span className="font-mono text-xs text-muted tabular-nums">
              {completedCount}/{project.tasks.length} done
            </span>
          </div>

          {project.tasks.length > 0 ? (
            <ul className="divide-y divide-subtle border-y border-subtle">
              {project.tasks.map((t) => {
                const isEditing = editingTaskId === t.id;
                return (
                  <li key={t.id} className="flex items-center gap-2 py-2 min-w-0">
                    {isEditing ? (
                      <TaskTitleEditor
                        task={t}
                        onSave={(title) =>
                          onChange((current) => ({
                            ...current,
                            tasks: current.tasks.map((item) =>
                              item.id === t.id ? { ...item, title } : item
                            ),
                          }))
                        }
                        onClose={() => setEditingTaskId(null)}
                      />
                    ) : (
                      <>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={t.done}
                          aria-label={
                            t.done ? `Mark "${t.title}" incomplete` : `Mark "${t.title}" complete`
                          }
                          onClick={() =>
                            void onChange((current) => ({
                              ...current,
                              tasks: current.tasks.map((item) =>
                                item.id === t.id ? { ...item, done: !item.done } : item
                              ),
                            }))
                          }
                          className="flex h-11 w-11 sm:h-9 sm:w-9 -ml-2 shrink-0 items-center justify-center rounded-[8px] hover:bg-subtle transition-colors"
                        >
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded-[5px] border transition-colors ${
                              t.done
                                ? 'border-transparent bg-positive text-positive-fg'
                                : 'border-strong bg-input'
                            }`}
                          >
                            {t.done ? (
                              <Check className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />
                            ) : null}
                          </span>
                        </button>
                        <span
                          className={`flex-1 min-w-0 wrap-break-word text-sm leading-snug ${
                            t.done ? 'line-through text-muted' : 'text-main'
                          }`}
                        >
                          {t.title}
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingTaskId(t.id)}
                          aria-label={`Edit task "${t.title}"`}
                          className="flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-[8px] text-sub hover:bg-subtle hover:text-main transition-colors"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveSubtask(t.id)}
                          aria-label={`Remove task "${t.title}"`}
                          className="flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-[8px] text-sub hover:bg-destructive-soft hover:text-destructive transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-xs text-muted py-1">No tasks added yet.</p>
          )}

          <AddForm onAdd={handleAddSubtask} className="space-y-1.5">
            <label htmlFor={newTaskId} className="block text-xs font-medium text-sub">
              Add task
            </label>
            <div className="flex items-center gap-2">
              <input
                id={newTaskId}
                name="name"
                maxLength={200}
                placeholder="Write a next step"
                className="input-editorial min-w-0 flex-1"
              />
              <button type="submit" className="btn-secondary min-h-[44px] shrink-0">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add
              </button>
            </div>
          </AddForm>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-main">
          <div className="min-w-0">
            <p className="text-sm font-medium text-main">Delete project</p>
            <p className="text-xs text-muted">Removes this project and all of its tasks.</p>
          </div>
          <button
            type="button"
            onClick={() => {
              flushDetails();
              onClose();
              onRequestDelete();
            }}
            className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-[8px] border border-main px-3.5 py-2 text-sm font-medium text-destructive hover:bg-destructive-soft transition-colors"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Delete project
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

function GlobalProjectSettingsModal({
  isOpen,
  onClose,
  groups,
  onSaveGroup,
  onUpdateGroup,
  onRequestDeleteGroup,
}: {
  isOpen: boolean;
  onClose: () => void;
  groups: ProjectGroup[];
  onSaveGroup: (g: ProjectGroup) => Promise<Result>;
  onUpdateGroup: (id: string, changes: GroupChanges) => Promise<Result>;
  onRequestDeleteGroup: (g: ProjectGroup) => void;
}) {
  const nameId = useId();
  const kindId = useId();
  const [kind, setKind] = useState<ProjectGroupKind>('org');
  const [color, setColor] = useState(DEFAULT_GROUP_COLOR);

  const handleAdd = (name: string) => onSaveGroup({ id: generateId(), name, kind, color });

  const sortedGroups = [...groups].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)
  );

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="Organizations and people"
      description="Group projects by team, client, or collaborator."
      maxWidth="lg"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="btn-primary min-h-[44px] sm:min-h-[40px]"
        >
          Done
        </button>
      }
    >
      <div className="space-y-6">
        <AddForm onAdd={handleAdd} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_160px] gap-3">
            <div className="space-y-1.5 min-w-0">
              <label htmlFor={nameId} className="block text-xs font-medium text-sub">
                Name
              </label>
              <input
                id={nameId}
                name="name"
                maxLength={100}
                placeholder="e.g. Client X or Alex"
                className="input-editorial"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={kindId} className="block text-xs font-medium text-sub">
                Type
              </label>
              <Select
                id={kindId}
                value={kind}
                onChange={(val) => setKind(val as ProjectGroupKind)}
                options={GROUP_KIND_OPTIONS}
              />
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-sub">Color swatch</legend>
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_PALETTES.map((c) => {
                const selected = color.toLowerCase() === c.hex.toLowerCase();
                return (
                  <button
                    type="button"
                    key={c.hex}
                    onClick={() => setColor(c.hex)}
                    aria-label={c.name}
                    aria-pressed={selected}
                    title={c.name}
                    className={`flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-[6px] border transition-transform ${
                      selected
                        ? 'border-strong ring-2 ring-offset-2 ring-offset-[var(--bg-card)] ring-[var(--accent)] scale-105'
                        : 'border-black/15 opacity-85 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  >
                    {selected ? (
                      <Check
                        className="h-4 w-4 stroke-[2.5]"
                        style={{ color: getSwatchCheckColor(c.hex) }}
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div>
            <button type="submit" className="btn-secondary min-h-[44px] sm:min-h-[40px]">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add group
            </button>
          </div>
        </AddForm>

        <div className="space-y-3 pt-4 border-t border-main">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-medium text-main">Saved groups</h3>
            <span className="font-mono text-xs text-muted tabular-nums">{groups.length}</span>
          </div>

          {sortedGroups.length === 0 ? (
            <p className="py-4 text-sm text-muted">No organizations or people added yet.</p>
          ) : (
            <ul className="divide-y divide-subtle border-y border-subtle">
              {sortedGroups.map((g) => {
                const groupColor = g.color || DEFAULT_GROUP_COLOR;
                const inputId = `group-name-${g.id}`;
                return (
                  <li key={g.id} className="py-3.5 space-y-2.5">
                    <div className="flex items-end gap-2 min-w-0">
                      <div className="min-w-0 flex-1 space-y-1">
                        <label
                          htmlFor={inputId}
                          className="flex items-center gap-2 text-xs font-medium text-sub"
                        >
                          <GroupColorSwatch color={groupColor} />
                          <GroupIcon kind={g.kind} className="h-3.5 w-3.5 shrink-0 text-sub" />
                          <span>{g.kind === 'org' ? 'Organization' : 'Person'} name</span>
                        </label>
                        <input
                          id={inputId}
                          defaultValue={g.name}
                          maxLength={100}
                          onBlur={(e) => {
                            const trimmed = e.target.value.trim();
                            if (trimmed && trimmed !== g.name) {
                              void onUpdateGroup(g.id, { name: trimmed });
                            } else {
                              e.target.value = g.name;
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.blur();
                            }
                          }}
                          className="input-editorial py-2 text-sm"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => onRequestDeleteGroup(g)}
                        aria-label={`Delete ${g.name}`}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] text-sub hover:bg-destructive-soft hover:text-destructive transition-colors"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>

                    <fieldset className="flex flex-wrap items-center gap-1.5">
                      <legend className="mr-2 text-xs text-muted">Color</legend>
                      {COLOR_PALETTES.map((c) => {
                        const selected = groupColor.toLowerCase() === c.hex.toLowerCase();
                        return (
                          <button
                            key={c.hex}
                            type="button"
                            onClick={() => void onUpdateGroup(g.id, { color: c.hex })}
                            aria-label={`Set ${g.name} color to ${c.name}`}
                            aria-pressed={selected}
                            title={c.name}
                            className={`flex h-9 w-9 sm:h-7 sm:w-7 items-center justify-center rounded-[5px] border transition-transform ${
                              selected
                                ? 'border-strong ring-2 ring-offset-1 ring-offset-[var(--bg-card)] ring-[var(--accent)] scale-105'
                                : 'border-black/15 opacity-75 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: c.hex }}
                          >
                            {selected ? (
                              <Check
                                className="h-3.5 w-3.5 stroke-[2.5]"
                                style={{ color: getSwatchCheckColor(c.hex) }}
                                aria-hidden="true"
                              />
                            ) : null}
                          </button>
                        );
                      })}
                    </fieldset>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </ModalShell>
  );
}

function ProjectRow({
  project,
  groups,
  defaultExpanded,
  onChange,
  onRequestDelete,
}: {
  project: Project;
  groups: ProjectGroup[];
  defaultExpanded: boolean;
  onChange: (edit: ProjectEdit) => Promise<Result>;
  onRequestDelete: () => void;
}) {
  const panelId = useId();
  const quickTaskId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [addingTask, setAddingTask] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const checkboxButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const editButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const addTaskButtonRef = useRef<HTMLButtonElement>(null);

  const doneCount = project.tasks.filter((t) => t.done).length;
  const totalCount = project.tasks.length;

  const closeTaskEditor = (taskId: string) => {
    setEditingTaskId(null);
    scheduleFocusFirstAvailable([
      () => editButtonRefs.current.get(taskId) ?? null,
      () => checkboxButtonRefs.current.get(taskId) ?? null,
      addTaskButtonRef,
    ]);
  };

  const closeAddTask = () => {
    setAddingTask(false);
    scheduleFocusFirstAvailable([addTaskButtonRef]);
  };

  const updateTask = (id: string, changes: Partial<ProjectTask>) =>
    onChange((current) => ({
      ...current,
      tasks: current.tasks.map((item) => (item.id === id ? { ...item, ...changes } : item)),
    }));

  const addTask = (title: string) => {
    const task: ProjectTask = { id: generateId(), title, done: false };
    return onChange((current) => ({ ...current, tasks: [...current.tasks, task] }));
  };

  const removeTask = (taskId: string) => {
    const index = project.tasks.findIndex((item) => item.id === taskId);
    const nextTaskId = index >= 0 ? project.tasks[index + 1]?.id : undefined;
    const prevTaskId = index > 0 ? project.tasks[index - 1]?.id : undefined;

    if (editingTaskId === taskId) setEditingTaskId(null);
    void onChange((current) => ({
      ...current,
      tasks: current.tasks.filter((item) => item.id !== taskId),
    }));
    scheduleFocusFirstAvailable([
      () => (nextTaskId ? (checkboxButtonRefs.current.get(nextTaskId) ?? null) : null),
      () => (prevTaskId ? (checkboxButtonRefs.current.get(prevTaskId) ?? null) : null),
      addTaskButtonRef,
    ]);
  };

  return (
    <>
      <div className="border-b border-subtle last:border-b-0">
        <div className="flex items-center gap-1.5 py-1.5 min-w-0">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={() => setExpanded((prev) => !prev)}
            className="flex min-h-[44px] flex-1 min-w-0 items-center gap-2.5 rounded-[8px] px-1.5 -ml-1.5 py-2 text-left hover:bg-subtle/60 transition-colors"
          >
            {expanded ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
            )}
            <span className="flex-1 min-w-0 truncate text-[15px] font-medium text-main">
              {project.title}
            </span>
            {totalCount > 0 ? (
              <span className="shrink-0 font-mono text-xs text-sub tabular-nums">
                {doneCount}/{totalCount}
              </span>
            ) : project.notes ? (
              <span className="shrink-0 text-xs text-muted">Note</span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            aria-label={`Project Settings for ${project.title}`}
            title="Project Settings"
            className="flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-[8px] text-sub hover:bg-subtle hover:text-main transition-colors"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {expanded ? (
          <div id={panelId} className="pl-7 sm:pl-8 pr-1 pb-4 pt-1 space-y-3 min-w-0">
            {project.notes ? (
              <p className="border-l-2 border-main pl-3 text-sm text-sub whitespace-pre-wrap leading-relaxed wrap-break-word">
                {project.notes}
              </p>
            ) : null}

            {project.tasks.length > 0 ? (
              <ul className="space-y-0.5">
                {project.tasks.map((t) => {
                  const isEditing = editingTaskId === t.id;
                  return (
                    <li key={t.id} className="group/task flex items-center gap-1 min-w-0 py-0.5">
                      {isEditing ? (
                        <TaskTitleEditor
                          task={t}
                          onSave={(title) => updateTask(t.id, { title })}
                          onClose={() => closeTaskEditor(t.id)}
                        />
                      ) : (
                        <>
                          <button
                            ref={(el) => {
                              if (el) {
                                checkboxButtonRefs.current.set(t.id, el);
                              } else {
                                checkboxButtonRefs.current.delete(t.id);
                              }
                            }}
                            type="button"
                            role="checkbox"
                            aria-checked={t.done}
                            aria-label={
                              t.done ? `Mark "${t.title}" incomplete` : `Mark "${t.title}" complete`
                            }
                            onClick={() => void updateTask(t.id, { done: !t.done })}
                            className="flex h-11 w-11 sm:h-9 sm:w-9 -ml-2.5 shrink-0 items-center justify-center rounded-[8px] hover:bg-subtle/60 transition-colors"
                          >
                            <span
                              className={`flex h-[18px] w-[18px] items-center justify-center rounded-[5px] border transition-colors ${
                                t.done
                                  ? 'border-transparent bg-positive text-positive-fg'
                                  : 'border-strong bg-input'
                              }`}
                            >
                              {t.done ? (
                                <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                              ) : null}
                            </span>
                          </button>
                          <span
                            className={`flex-1 min-w-0 wrap-break-word text-sm leading-snug ${
                              t.done ? 'line-through text-muted' : 'text-main'
                            }`}
                          >
                            {t.title}
                          </span>
                          <div className="flex items-center shrink-0">
                            <button
                              ref={(el) => {
                                if (el) {
                                  editButtonRefs.current.set(t.id, el);
                                } else {
                                  editButtonRefs.current.delete(t.id);
                                }
                              }}
                              type="button"
                              onClick={() => setEditingTaskId(t.id)}
                              aria-label={`Edit task "${t.title}"`}
                              title="Edit task"
                              className="flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-[8px] text-sub hover:bg-subtle hover:text-main transition-colors sm:opacity-0 sm:group-hover/task:opacity-100 sm:focus-visible:opacity-100"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeTask(t.id)}
                              aria-label={`Delete task "${t.title}"`}
                              title="Delete task"
                              className="flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-[8px] text-sub hover:bg-destructive-soft hover:text-destructive transition-colors sm:opacity-0 sm:group-hover/task:opacity-100 sm:focus-visible:opacity-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : !project.notes ? (
              <p className="text-xs text-muted">No tasks or notes yet.</p>
            ) : null}

            {addingTask ? (
              <AddForm
                onAdd={async (title) => {
                  const res = await addTask(title);
                  if (res.success) closeAddTask();
                  return res;
                }}
                onCancel={closeAddTask}
                className="space-y-1.5 pt-1"
              >
                <label htmlFor={quickTaskId} className="block text-xs font-medium text-sub">
                  New task
                </label>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                  <input
                    id={quickTaskId}
                    name="name"
                    autoFocus
                    maxLength={200}
                    placeholder="Add a task"
                    className="input-editorial min-w-[180px] flex-1"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button type="submit" className="btn-secondary min-h-[44px]">
                      Add
                    </button>
                    <button type="button" onClick={closeAddTask} className="btn-ghost min-h-[44px]">
                      Cancel
                    </button>
                  </div>
                </div>
              </AddForm>
            ) : (
              <div>
                <button
                  ref={addTaskButtonRef}
                  type="button"
                  onClick={() => setAddingTask(true)}
                  className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-[8px] px-2 -ml-2 text-xs font-medium text-sub hover:bg-subtle hover:text-main transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add task
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>

      {isSettingsOpen ? (
        <ProjectSettingsModal
          key={project.id}
          project={project}
          groups={groups}
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          onChange={onChange}
          onRequestDelete={onRequestDelete}
        />
      ) : null}
    </>
  );
}

function CreateProjectRow({
  groups,
  label,
  placeholder,
  inputRef,
  onAdd,
}: {
  groups: ProjectGroup[];
  label: string;
  placeholder: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onAdd: (title: string, groupId: string | null) => Promise<Result>;
}) {
  const titleId = useId();
  const ownerId = useId();
  const [owner, setOwner] = useState<string>('');
  const selectedOwner = groups.some((group) => group.id === owner) ? owner : '';

  return (
    <AddForm
      onAdd={async (title) => {
        const res = await onAdd(title, selectedOwner || null);
        if (res.success) setOwner('');
        return res;
      }}
      className="grid grid-cols-1 sm:grid-cols-[1fr_180px_auto] gap-2.5 items-end"
    >
      <div className="space-y-1 min-w-0">
        <label htmlFor={titleId} className="block text-xs font-medium text-sub">
          {label}
        </label>
        <input
          ref={inputRef}
          id={titleId}
          name="name"
          maxLength={200}
          placeholder={placeholder}
          className="input-editorial"
        />
      </div>

      <div className="space-y-1 min-w-0">
        <label htmlFor={ownerId} className="block text-xs font-medium text-sub">
          Group
        </label>
        <Select
          id={ownerId}
          value={selectedOwner}
          onChange={setOwner}
          options={buildGroupSelectOptions(groups)}
        />
      </div>

      <button type="submit" className="btn-secondary min-h-[44px] sm:w-auto w-full shrink-0">
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add
      </button>
    </AddForm>
  );
}

function ProjectStatusSection({
  status,
  heading,
  sub,
  addLabel,
  placeholder,
  isFirstVisible,
  projects,
  totalProjectCount,
  sortedGroups,
  activeTab,
  inputRef,
  onFocusFirstAddInput,
  onViewAll,
  onCreateProject,
  onUpdateProject,
  onRequestDeleteProject,
}: {
  status: ProjectStatus;
  heading: string;
  sub: string;
  addLabel: string;
  placeholder: string;
  isFirstVisible: boolean;
  projects: Project[];
  totalProjectCount: number;
  sortedGroups: ProjectGroup[];
  activeTab: FilterTab;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onFocusFirstAddInput: () => void;
  onViewAll: () => void;
  onCreateProject: (
    title: string,
    status: ProjectStatus,
    groupId: string | null
  ) => Promise<Result>;
  onUpdateProject: (id: string, edit: ProjectEdit) => Promise<Result>;
  onRequestDeleteProject: (project: Project) => void;
}) {
  const ownerOf = (p: Project) =>
    sortedGroups.some((g) => g.id === p.group_id) ? p.group_id : null;
  const list = projects.filter((p) => p.status === status).sort((a, b) => a.order - b.order);
  const buckets = [...sortedGroups, null]
    .map((g) => ({ g, items: list.filter((p) => ownerOf(p) === (g?.id ?? null)) }))
    .filter((b) => b.items.length > 0);

  return (
    <section className="space-y-5 min-w-0" aria-label={heading}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-main">
        <div className="min-w-0">
          <h3 className="font-serif text-xl sm:text-[22px] font-medium tracking-[-0.015em] text-main">
            {heading}
          </h3>
          <p className="text-xs text-sub mt-0.5">{sub}</p>
        </div>
        <span className="font-mono text-xs text-muted tabular-nums shrink-0">
          {list.length} {list.length === 1 ? 'project' : 'projects'}
        </span>
      </div>

      <CreateProjectRow
        groups={sortedGroups}
        label={addLabel}
        placeholder={placeholder}
        inputRef={inputRef}
        onAdd={(title, gid) => onCreateProject(title, status, gid)}
      />

      {buckets.length === 0 ? (
        totalProjectCount === 0 && isFirstVisible ? (
          <div className="border-t border-subtle py-8 text-center space-y-2.5">
            <p className="font-serif text-lg text-main">No projects yet</p>
            <p className="text-sm text-sub max-w-md mx-auto">
              Add your first project above to track milestones, notes, and group work by team or
              person.
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={onFocusFirstAddInput}
                className="btn-primary min-h-[44px] sm:min-h-[40px]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Create first project
              </button>
            </div>
          </div>
        ) : activeTab !== 'all' ? (
          <div className="border-t border-subtle py-8 text-center space-y-2.5">
            <p className="font-serif text-lg text-main">
              {status === 'active' ? 'No ongoing projects' : 'No planned projects'}
            </p>
            <p className="text-sm text-sub max-w-md mx-auto">
              {status === 'active'
                ? 'Add an active project above or switch back to see planned work.'
                : 'Add a future initiative above or switch back to see ongoing work.'}
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={onViewAll}
                className="btn-secondary min-h-[44px] sm:min-h-[40px]"
              >
                View all projects
              </button>
            </div>
          </div>
        ) : (
          <p className="pt-1 text-xs text-muted">
            {status === 'active' ? 'No ongoing projects yet.' : 'No planned projects yet.'}
          </p>
        )
      ) : (
        <div className="space-y-7 pt-1">
          {buckets.map(({ g, items }, idx) => {
            const groupColor = g?.color || DEFAULT_GROUP_COLOR;
            return (
              <div
                key={g?.id ?? 'unassigned'}
                className={`min-w-0 ${idx > 0 ? 'pt-5 border-t border-main' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
                  <h4 className="flex items-center gap-2 text-xs font-medium text-sub min-w-0">
                    {g ? (
                      <>
                        <GroupColorSwatch color={groupColor} />
                        <GroupIcon kind={g.kind} className="h-3.5 w-3.5 shrink-0 text-sub" />
                        <span className="truncate text-main font-medium text-sm">{g.name}</span>
                        <span className="text-xs text-muted shrink-0">
                          {g.kind === 'org' ? 'Organization' : 'Person'}
                        </span>
                      </>
                    ) : (
                      <span className="text-main font-medium text-sm">Unassigned</span>
                    )}
                  </h4>
                  <span className="font-mono text-xs text-muted tabular-nums shrink-0">
                    {items.length}
                  </span>
                </div>

                <div className="border-t border-subtle">
                  {items.map((p) => (
                    <ProjectRow
                      key={p.id}
                      project={p}
                      groups={sortedGroups}
                      defaultExpanded={
                        p.status === 'active' && (p.tasks.length > 0 || Boolean(p.notes))
                      }
                      onChange={(edit) => onUpdateProject(p.id, edit)}
                      onRequestDelete={() => onRequestDeleteProject(p)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function ProjectsView({
  userId,
  onSessionExpired,
}: {
  userId: string;
  onSessionExpired?: () => void;
}) {
  const [board, setBoard] = useState<ProjectBoard>({ projects: [], groups: [] });
  const { projects, groups } = board;
  const saved = useRef(board);
  const pending = useRef<BoardEdit[]>([]);
  const firstAddInputRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [isCloud, setIsCloud] = useState(true);
  const [loading, setLoading] = useState(true);
  const [hasLoadedData, setHasLoadedData] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [isGlobalSettingsOpen, setIsGlobalSettingsOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>(null);

  const tablistId = useId();

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setLoadFailed(false);
      setError('');
      try {
        await boardWrites.get(userId);
        if (!active) return;
        const res = await getProjectsAction(userId);
        if (!active) return;
        if (!res.success) throw new Error(res.error || 'Failed to load projects');
        let initial: ProjectBoard = { projects: res.projects || [], groups: res.groups || [] };
        if (!res.isConfigured) {
          const raw = JSON.parse(localStorage.getItem(getProjectsStorageKey(userId)) || '{}');
          const local = Array.isArray(raw) ? { projects: raw, groups: [] } : raw;
          initial = {
            projects: (local.projects || []).map((p: Project) => ({
              ...p,
              group_id: p.group_id ?? null,
            })),
            groups: local.groups || [],
          };
        } else {
          localStorage.setItem(getProjectsStorageKey(userId), JSON.stringify(initial));
        }
        saved.current = initial;
        setBoard(initial);
        setIsCloud(res.isConfigured);
        setHasLoadedData(true);
        setLoadFailed(false);
        setLoading(false);
      } catch (err) {
        if (!active) return;
        let recoveredFromCache = false;
        try {
          const raw = JSON.parse(localStorage.getItem(getProjectsStorageKey(userId)) || '{}');
          const local = Array.isArray(raw) ? { projects: raw, groups: [] } : raw;
          if (local.projects && local.projects.length > 0) {
            const normalized: ProjectBoard = {
              projects: local.projects.map((p: Project) => ({
                ...p,
                group_id: p.group_id ?? null,
              })),
              groups: local.groups || [],
            };
            saved.current = normalized;
            setBoard(normalized);
            setHasLoadedData(true);
            recoveredFromCache = true;
          }
        } catch {
          // Ignore malformed localStorage cache.
        }
        const msg = err instanceof Error ? err.message : 'Failed to load projects';
        if (isAuthError(msg)) {
          onSessionExpired?.();
        }
        setError(msg);
        setLoadFailed(!recoveredFromCache);
        setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [userId, onSessionExpired, reloadTick]);

  // Replay pending edits over confirmed data so one failed save only rolls back its own change.
  const apply = useCallback(
    (op: (next: ProjectBoard) => Promise<Result>, edit: BoardEdit): Promise<Result> => {
      pending.current.push(edit);
      setBoard(edit);
      setError('');
      const write = (boardWrites.get(userId) ?? Promise.resolve()).then(async () => {
        let result: Result;
        try {
          const next = edit(saved.current);
          result = isCloud ? await op(next) : { success: true };
          if (result.success) {
            saved.current = next;
            localStorage.setItem(getProjectsStorageKey(userId), JSON.stringify(next));
          }
        } catch {
          result = { success: false, error: 'Could not save changes. Try again.' };
        }
        pending.current.shift();
        setBoard(pending.current.reduce((state, change) => change(state), saved.current));
        if (!result.success) {
          setError(result.error || 'Save failed');
          if (isAuthError(result.error)) {
            onSessionExpired?.();
          }
        }
        return result;
      });
      const settled = write.then(
        () => {},
        () => {}
      );
      boardWrites.set(userId, settled);
      void settled.then(() => {
        if (boardWrites.get(userId) === settled) boardWrites.delete(userId);
      });
      return write;
    },
    [userId, isCloud, onSessionExpired]
  );

  const addProject = (p: Project) =>
    apply(
      () => saveProjectAction(p, userId),
      (state) => ({
        ...state,
        projects: [...state.projects, p],
      })
    );

  const updateProject = useCallback(
    (id: string, edit: ProjectEdit) =>
      apply(
        async (next) => {
          const project = next.projects.find((item) => item.id === id);
          return project
            ? saveProjectAction(project, userId)
            : { success: false, error: 'Project no longer exists.' };
        },
        (state) => ({
          ...state,
          projects: state.projects.map((p) => (p.id === id ? edit(p) : p)),
        })
      ),
    [apply, userId]
  );

  const removeProject = (id: string) =>
    apply(
      () => deleteProjectAction(id, userId),
      (state) => ({
        ...state,
        projects: state.projects.filter((x) => x.id !== id),
      })
    );

  const createProject = (title: string, status: ProjectStatus, group_id: string | null) =>
    addProject({
      id: generateId(),
      title,
      notes: '',
      status,
      group_id,
      tasks: [],
      order: projects.reduce((m, p) => Math.max(m, p.order), 0) + 1,
      created_at: new Date().toISOString(),
    });

  const saveGroup = (g: ProjectGroup) =>
    apply(
      () => saveProjectGroupAction(g, userId),
      (state) => ({
        ...state,
        groups: [...state.groups, g],
      })
    );

  const updateGroup = (id: string, changes: GroupChanges) =>
    apply(
      async (next) => {
        const group = next.groups.find((item) => item.id === id);
        return group
          ? saveProjectGroupAction(group, userId)
          : { success: false, error: 'Organization or person no longer exists.' };
      },
      (state) => ({
        ...state,
        groups: state.groups.map((group) => (group.id === id ? { ...group, ...changes } : group)),
      })
    );

  const removeGroupConfirmed = (g: ProjectGroup) =>
    apply(
      () => deleteProjectGroupAction(g.id, userId),
      (state) => ({
        projects: state.projects.map((p) => (p.group_id === g.id ? { ...p, group_id: null } : p)),
        groups: state.groups.filter((x) => x.id !== g.id),
      })
    );

  const requestDeleteGroup = (g: ProjectGroup) => {
    const projectCount = projects.filter((p) => p.group_id === g.id).length;
    setPendingDelete({ type: 'group', group: g, projectCount });
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    if (pendingDelete.type === 'project') {
      await removeProject(pendingDelete.project.id);
    } else {
      await removeGroupConfirmed(pendingDelete.group);
    }
  };

  const sortedGroups = [...groups].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)
  );

  const activeProjects = projects.filter((p) => p.status === 'active');
  const plannedProjects = projects.filter((p) => p.status === 'planned');

  const tabs: { id: FilterTab; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: projects.length },
    { id: 'active', label: 'Ongoing', count: activeProjects.length },
    { id: 'planned', label: 'Planned', count: plannedProjects.length },
  ];

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = -1;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex === -1) return;
    e.preventDefault();
    setActiveTab(tabs[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  const focusFirstAddInput = () => {
    firstAddInputRef.current?.focus();
    firstAddInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const showActive = activeTab === 'all' || activeTab === 'active';
  const showPlanned = activeTab === 'all' || activeTab === 'planned';

  return (
    <SessionExpiredContext value={onSessionExpired}>
      <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 pb-10 min-w-0 space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-3 pt-1 pb-4 border-b border-main">
          <div className="min-w-0">
            <h2 className="font-serif text-[28px] sm:text-[32px] font-medium tracking-[-0.02em] leading-[1.15] text-main">
              Projects
            </h2>
            <p className="mt-1 text-sm text-sub">
              Ongoing work and future plans, organized cleanly on one sheet.
            </p>
          </div>

          <button
            type="button"
            disabled={loading && !hasLoadedData}
            onClick={() => setIsGlobalSettingsOpen(true)}
            className="btn-secondary min-h-[44px] sm:min-h-[40px] shrink-0"
          >
            <Settings className="h-4 w-4 text-sub" aria-hidden="true" />
            <span>Organizations &amp; people</span>
          </button>
        </header>

        {error && !loadFailed ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-main bg-destructive-soft px-3.5 py-2.5 text-sm text-destructive"
          >
            <span className="min-w-0 wrap-break-word">
              {isAuthError(error) ? 'Session expired. Valid session required.' : error}
            </span>
            <div className="flex items-center gap-3 shrink-0">
              {isAuthError(error) && onSessionExpired ? (
                <button
                  type="button"
                  onClick={onSessionExpired}
                  className="text-xs font-medium underline hover:text-main"
                >
                  Sign in
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setError('')}
                aria-label="Dismiss error"
                className="flex h-8 w-8 items-center justify-center rounded-[6px] text-destructive hover:bg-subtle transition-colors"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}

        {loading && !hasLoadedData ? (
          <div role="status" aria-live="polite" className="py-10 space-y-3">
            <p className="text-sm text-sub">Loading projects...</p>
            <div className="space-y-2.5 pt-2" aria-hidden="true">
              <div className="h-px w-full bg-[var(--border-subtle)]" />
              <div className="h-5 w-48 rounded-[4px] bg-subtle" />
              <div className="h-px w-full bg-[var(--border-subtle)]" />
              <div className="h-5 w-64 rounded-[4px] bg-subtle" />
              <div className="h-px w-full bg-[var(--border-subtle)]" />
            </div>
          </div>
        ) : loadFailed ? (
          <div role="alert" className="border-y border-main py-8 space-y-3">
            <h3 className="font-serif text-xl font-medium text-main">Could not load projects</h3>
            <p className="text-sm text-destructive wrap-break-word">
              {isAuthError(error) ? 'Session expired. Valid session required.' : error}
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setReloadTick((n) => n + 1)}
                className="btn-secondary min-h-[44px] sm:min-h-[40px]"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Try again
              </button>
              {isAuthError(error) && onSessionExpired ? (
                <button
                  type="button"
                  onClick={onSessionExpired}
                  className="btn-primary min-h-[44px] sm:min-h-[40px]"
                >
                  Sign in
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <div
              role="tablist"
              aria-label="Filter projects by stage"
              className="flex items-center gap-1 border-b border-subtle overflow-x-auto"
            >
              {tabs.map((tab, index) => {
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[index] = el;
                    }}
                    id={`${tablistId}-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-controls={`${tablistId}-panel`}
                    tabIndex={isSelected ? 0 : -1}
                    onClick={() => setActiveTab(tab.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, index)}
                    className={`relative inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 text-sm transition-colors ${
                      isSelected
                        ? 'border-accent font-medium text-main'
                        : 'border-transparent text-sub hover:text-main'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="font-mono text-xs text-muted tabular-nums">{tab.count}</span>
                  </button>
                );
              })}
            </div>

            <div
              id={`${tablistId}-panel`}
              role="tabpanel"
              aria-labelledby={`${tablistId}-tab-${activeTab}`}
              className="space-y-10 pt-2 min-w-0"
            >
              {showActive ? (
                <ProjectStatusSection
                  status="active"
                  heading="Ongoing Projects"
                  sub="In progress right now"
                  addLabel="Add ongoing project"
                  placeholder="Name of an active project"
                  isFirstVisible
                  projects={projects}
                  totalProjectCount={projects.length}
                  sortedGroups={sortedGroups}
                  activeTab={activeTab}
                  inputRef={firstAddInputRef}
                  onFocusFirstAddInput={focusFirstAddInput}
                  onViewAll={() => setActiveTab('all')}
                  onCreateProject={createProject}
                  onUpdateProject={updateProject}
                  onRequestDeleteProject={(project) =>
                    setPendingDelete({ type: 'project', project })
                  }
                />
              ) : null}
              {showPlanned ? (
                <ProjectStatusSection
                  status="planned"
                  heading="Future Projects"
                  sub="Plan before you start"
                  addLabel="Add future project"
                  placeholder="Name of a planned project"
                  isFirstVisible={!showActive}
                  projects={projects}
                  totalProjectCount={projects.length}
                  sortedGroups={sortedGroups}
                  activeTab={activeTab}
                  inputRef={!showActive ? firstAddInputRef : undefined}
                  onFocusFirstAddInput={focusFirstAddInput}
                  onViewAll={() => setActiveTab('all')}
                  onCreateProject={createProject}
                  onUpdateProject={updateProject}
                  onRequestDeleteProject={(project) =>
                    setPendingDelete({ type: 'project', project })
                  }
                />
              ) : null}
            </div>
          </>
        )}

        <GlobalProjectSettingsModal
          isOpen={isGlobalSettingsOpen}
          onClose={() => setIsGlobalSettingsOpen(false)}
          groups={groups}
          onSaveGroup={saveGroup}
          onUpdateGroup={updateGroup}
          onRequestDeleteGroup={requestDeleteGroup}
        />

        <ConfirmDeleteModal
          target={pendingDelete}
          onClose={() => setPendingDelete(null)}
          onConfirm={confirmDelete}
        />
      </div>
    </SessionExpiredContext>
  );
}
