import type { Project, ProjectGroup } from '../types';

export type ProjectActionResult = { success: boolean; error?: string };
export type ProjectEdit = (project: Project) => Project;
export type GroupChanges = Partial<Pick<ProjectGroup, 'name' | 'color'>>;
export type ProjectBoard = { projects: Project[]; groups: ProjectGroup[] };

export interface ProjectsLoadResponse {
  success: boolean;
  isConfigured: boolean;
  projects?: Project[];
  groups?: ProjectGroup[];
  error?: string;
}

export interface ProjectsServerActions {
  getProjects: (userId: string) => Promise<ProjectsLoadResponse>;
  saveProject: (project: Project, userId: string) => Promise<ProjectActionResult>;
  deleteProject: (projectId: string, userId: string) => Promise<ProjectActionResult>;
  saveGroup: (group: ProjectGroup, userId: string) => Promise<ProjectActionResult>;
  deleteGroup: (groupId: string, userId: string) => Promise<ProjectActionResult>;
}

export interface ProjectBoardCoordinatorOptions {
  cacheWriteDelayMs?: number;
}

const LOCAL_KEY = 'zenith_projects_v1';
const DEFAULT_CACHE_WRITE_DELAY_MS = 50;

export function getProjectsStorageKey(uid?: string): string {
  return uid ? `zenith_projects_v1_${uid}` : LOCAL_KEY;
}

function normalizeProject(p: Project): Project {
  return {
    ...p,
    group_id: p.group_id ?? null,
  };
}

export function readCachedProjectsBoard(userId: string): ProjectBoard | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const rawStr = localStorage.getItem(getProjectsStorageKey(userId));
    if (!rawStr) return null;
    const raw = JSON.parse(rawStr);
    if (Array.isArray(raw)) {
      return {
        projects: raw.map((p: Project) => normalizeProject(p)),
        groups: [],
      };
    }
    if (raw && typeof raw === 'object' && Array.isArray(raw.projects)) {
      return {
        projects: raw.projects.map((p: Project) => normalizeProject(p)),
        groups: Array.isArray(raw.groups) ? raw.groups : [],
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedProjectsBoard(userId: string, board: ProjectBoard): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getProjectsStorageKey(userId), JSON.stringify(board));
  } catch {
    // Ignore storage quota or serialization errors.
  }
}

type ResultResolver = (result: ProjectActionResult) => void;

interface ProjectInFlight {
  kind: 'add' | 'save' | 'delete';
  project?: Project;
  edits?: ProjectEdit[];
  groupId: string | null;
  waitingOnGroupDeleteId: string | null;
  waiters: ResultResolver[];
  stepPromise: Promise<void>;
}

type ProjectPending =
  | { kind: 'update'; edits: ProjectEdit[]; waiters: ResultResolver[] }
  | { kind: 'delete'; waiters: ResultResolver[] };

interface ProjectLane {
  inFlight: ProjectInFlight | null;
  pending: ProjectPending | null;
  tailPromise: Promise<void> | null;
  resolveTail: (() => void) | null;
}

interface GroupInFlight {
  kind: 'add' | 'save' | 'delete';
  group?: ProjectGroup;
  changes?: GroupChanges;
  waiters: ResultResolver[];
  stepPromise: Promise<void>;
}

type GroupPending =
  | { kind: 'update'; changes: GroupChanges; waiters: ResultResolver[] }
  | { kind: 'delete'; waiters: ResultResolver[] };

interface GroupLane {
  inFlight: GroupInFlight | null;
  pending: GroupPending | null;
  tailPromise: Promise<void> | null;
  resolveTail: (() => void) | null;
}

function applyProjectEdits(base: Project, edits: ProjectEdit[]): Project {
  return edits.reduce((current, edit) => edit(current), base);
}

function createDeferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

export class ProjectBoardCoordinator {
  private readonly userId: string;
  private readonly cacheWriteDelayMs: number;
  private readonly confirmedProjects = new Map<string, Project>();
  private readonly confirmedGroups = new Map<string, ProjectGroup>();
  private readonly projectLanes = new Map<string, ProjectLane>();
  private readonly groupLanes = new Map<string, GroupLane>();
  private readonly listeners = new Set<(board: ProjectBoard) => void>();
  private readonly entityLastMutatedEpoch = new Map<string, number>();

  private epoch = 0;
  private initialized = false;
  private cacheWriteTimer: ReturnType<typeof setTimeout> | null = null;
  private cacheWriteDirty = false;
  private currentBoard: ProjectBoard = { projects: [], groups: [] };

  constructor(userId: string, options: ProjectBoardCoordinatorOptions = {}) {
    this.userId = userId;
    this.cacheWriteDelayMs = options.cacheWriteDelayMs ?? DEFAULT_CACHE_WRITE_DELAY_MS;
  }

  private bumpEntityEpoch(laneKey: string): number {
    this.epoch += 1;
    this.entityLastMutatedEpoch.set(laneKey, this.epoch);
    return this.epoch;
  }

  private isGroupDeleting(groupId: string): boolean {
    const lane = this.groupLanes.get(groupId);
    if (!lane) return false;
    return lane.inFlight?.kind === 'delete' || lane.pending?.kind === 'delete';
  }

  private getDeletingGroupIds(): Set<string> {
    const deleting = new Set<string>();
    for (const [id, lane] of this.groupLanes) {
      if (lane.inFlight?.kind === 'delete' || lane.pending?.kind === 'delete') {
        deleting.add(id);
      }
    }
    return deleting;
  }

  private computeBoard(): ProjectBoard {
    const deletingGroupIds = this.getDeletingGroupIds();

    // Compute effective groups
    const groups: ProjectGroup[] = [];
    const seenGroupIds = new Set<string>();

    for (const [id, confirmed] of this.confirmedGroups) {
      seenGroupIds.add(id);
      const lane = this.groupLanes.get(id);
      if (lane?.inFlight?.kind === 'delete' || lane?.pending?.kind === 'delete') {
        continue;
      }
      let next = confirmed;
      if (lane?.inFlight?.kind === 'save' && lane.inFlight.changes) {
        next = { ...next, ...lane.inFlight.changes };
      }
      if (lane?.pending?.kind === 'update') {
        next = { ...next, ...lane.pending.changes };
      }
      groups.push(next);
    }

    for (const [id, lane] of this.groupLanes) {
      if (seenGroupIds.has(id)) continue;
      if (lane.inFlight?.kind === 'delete' || lane.pending?.kind === 'delete') {
        continue;
      }
      if (lane.inFlight?.kind === 'add' && lane.inFlight.group) {
        let next = lane.inFlight.group;
        if (lane.pending?.kind === 'update') {
          next = { ...next, ...lane.pending.changes };
        }
        groups.push(next);
      }
    }

    // Compute effective projects
    const projects: Project[] = [];
    const seenProjectIds = new Set<string>();

    const projectWithDeletedGroupsCleared = (p: Project): Project => {
      if (p.group_id && deletingGroupIds.has(p.group_id)) {
        return { ...p, group_id: null };
      }
      return p;
    };

    for (const [id, confirmed] of this.confirmedProjects) {
      seenProjectIds.add(id);
      const lane = this.projectLanes.get(id);
      if (lane?.inFlight?.kind === 'delete' || lane?.pending?.kind === 'delete') {
        continue;
      }
      let next = confirmed;
      if (lane?.inFlight?.kind === 'save' && lane.inFlight.edits) {
        next = applyProjectEdits(next, lane.inFlight.edits);
      }
      if (lane?.pending?.kind === 'update') {
        next = applyProjectEdits(next, lane.pending.edits);
      }
      projects.push(projectWithDeletedGroupsCleared(next));
    }

    for (const [id, lane] of this.projectLanes) {
      if (seenProjectIds.has(id)) continue;
      if (lane.inFlight?.kind === 'delete' || lane.pending?.kind === 'delete') {
        continue;
      }
      if (lane.inFlight?.kind === 'add' && lane.inFlight.project) {
        let next = lane.inFlight.project;
        if (lane.pending?.kind === 'update') {
          next = applyProjectEdits(next, lane.pending.edits);
        }
        projects.push(projectWithDeletedGroupsCleared(next));
      }
    }

    return { projects, groups };
  }

  private getConfirmedBoard(): ProjectBoard {
    return {
      projects: [...this.confirmedProjects.values()],
      groups: [...this.confirmedGroups.values()],
    };
  }

  private emit(): void {
    this.currentBoard = this.computeBoard();
    for (const listener of this.listeners) {
      listener(this.currentBoard);
    }
  }

  public getBoard(): ProjectBoard {
    return this.currentBoard;
  }

  public subscribe(listener: (board: ProjectBoard) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public hasActiveLanes(): boolean {
    return this.projectLanes.size > 0 || this.groupLanes.size > 0;
  }

  public async waitForActiveLanes(): Promise<void> {
    const promises: Promise<void>[] = [];
    for (const lane of this.projectLanes.values()) {
      if (lane.tailPromise) promises.push(lane.tailPromise);
    }
    for (const lane of this.groupLanes.values()) {
      if (lane.tailPromise) promises.push(lane.tailPromise);
    }
    if (promises.length > 0) {
      await Promise.all(promises);
    }
  }

  public scheduleCacheWrite(): void {
    this.cacheWriteDirty = true;
    if (this.cacheWriteTimer !== null) {
      clearTimeout(this.cacheWriteTimer);
    }
    this.cacheWriteTimer = setTimeout(() => {
      this.cacheWriteTimer = null;
      this.flushCacheWrite();
    }, this.cacheWriteDelayMs);
  }

  public flushCacheWrite(): boolean {
    if (this.cacheWriteTimer !== null) {
      clearTimeout(this.cacheWriteTimer);
      this.cacheWriteTimer = null;
    }
    if (!this.cacheWriteDirty) return false;
    this.cacheWriteDirty = false;
    writeCachedProjectsBoard(this.userId, this.getConfirmedBoard());
    return true;
  }

  private seedConfirmedBoard(board: ProjectBoard): void {
    this.confirmedProjects.clear();
    for (const p of board.projects) {
      this.confirmedProjects.set(p.id, normalizeProject(p));
    }
    this.confirmedGroups.clear();
    for (const g of board.groups) {
      this.confirmedGroups.set(g.id, g);
    }
    this.initialized = true;
    this.emit();
  }

  /**
   * Immediately hydrates from in-memory coordinator state (if already active/initialized)
   * or from localStorage cache if valid cached data exists.
   * Returns the hydrated board or null if no cached/in-memory state exists.
   */
  public hydrateFromCache(): ProjectBoard | null {
    if (this.initialized || this.hasActiveLanes()) {
      this.currentBoard = this.computeBoard();
      return this.currentBoard;
    }
    const cached = readCachedProjectsBoard(this.userId);
    if (!cached) return null;
    this.seedConfirmedBoard(cached);
    return this.currentBoard;
  }

  /**
   * Waits for currently active lanes to settle, fetches server state via getProjectsAction,
   * and merges server state without overwriting entities mutated during the reload.
   */
  public async reconcile(
    actions: Pick<ProjectsServerActions, 'getProjects'>
  ): Promise<{ isConfigured: boolean; board: ProjectBoard }> {
    await this.waitForActiveLanes();
    const loadEpoch = this.epoch;
    const res = await actions.getProjects(this.userId);
    if (!res.success) {
      throw new Error(res.error || 'Failed to load projects');
    }

    if (!res.isConfigured) {
      const local = readCachedProjectsBoard(this.userId) ?? { projects: [], groups: [] };
      this.mergeBoardAtEpoch(local, loadEpoch);
      return { isConfigured: false, board: this.currentBoard };
    }

    const serverBoard: ProjectBoard = {
      projects: (res.projects || []).map(normalizeProject),
      groups: res.groups || [],
    };
    this.mergeBoardAtEpoch(serverBoard, loadEpoch);
    this.scheduleCacheWrite();
    return { isConfigured: true, board: this.currentBoard };
  }

  private mergeBoardAtEpoch(incoming: ProjectBoard, loadEpoch: number): void {
    const incomingProjectsById = new Map<string, Project>();
    for (const p of incoming.projects) {
      incomingProjectsById.set(p.id, normalizeProject(p));
    }

    const incomingGroupsById = new Map<string, ProjectGroup>();
    for (const g of incoming.groups) {
      incomingGroupsById.set(g.id, g);
    }

    const isEntityNewerOrActive = (laneKey: string, isActive: boolean): boolean => {
      if (isActive) return true;
      const lastMutated = this.entityLastMutatedEpoch.get(laneKey) ?? 0;
      return lastMutated > loadEpoch;
    };

    // Merge groups preserving incoming order first, then any locally newer confirmed groups
    const nextConfirmedGroups = new Map<string, ProjectGroup>();
    for (const [id, serverGroup] of incomingGroupsById) {
      if (isEntityNewerOrActive(`group:${id}`, this.groupLanes.has(id))) {
        const localGroup = this.confirmedGroups.get(id);
        if (localGroup) {
          nextConfirmedGroups.set(id, localGroup);
        }
        // If localGroup is absent and it was deleted after loadEpoch, keep it deleted.
      } else {
        nextConfirmedGroups.set(id, serverGroup);
      }
    }
    for (const [id, localGroup] of this.confirmedGroups) {
      if (nextConfirmedGroups.has(id) || incomingGroupsById.has(id)) continue;
      if (isEntityNewerOrActive(`group:${id}`, this.groupLanes.has(id))) {
        nextConfirmedGroups.set(id, localGroup);
      }
    }

    // Merge projects preserving incoming order first, then any locally newer confirmed projects
    const nextConfirmedProjects = new Map<string, Project>();
    for (const [id, serverProject] of incomingProjectsById) {
      if (isEntityNewerOrActive(`project:${id}`, this.projectLanes.has(id))) {
        const localProject = this.confirmedProjects.get(id);
        if (localProject) {
          nextConfirmedProjects.set(id, localProject);
        }
      } else {
        nextConfirmedProjects.set(id, serverProject);
      }
    }
    for (const [id, localProject] of this.confirmedProjects) {
      if (nextConfirmedProjects.has(id) || incomingProjectsById.has(id)) continue;
      if (isEntityNewerOrActive(`project:${id}`, this.projectLanes.has(id))) {
        nextConfirmedProjects.set(id, localProject);
      }
    }

    this.confirmedGroups.clear();
    for (const [id, g] of nextConfirmedGroups) {
      this.confirmedGroups.set(id, g);
    }
    this.confirmedProjects.clear();
    for (const [id, p] of nextConfirmedProjects) {
      this.confirmedProjects.set(id, p);
    }
    this.initialized = true;
    this.emit();
  }

  private getOrCreateProjectLane(id: string): ProjectLane {
    let lane = this.projectLanes.get(id);
    if (!lane) {
      const deferred = createDeferred<void>();
      lane = {
        inFlight: null,
        pending: null,
        tailPromise: deferred.promise,
        resolveTail: deferred.resolve,
      };
      this.projectLanes.set(id, lane);
    }
    return lane;
  }

  private finishProjectLaneIfIdle(id: string, lane: ProjectLane): void {
    if (!lane.inFlight && !lane.pending) {
      this.projectLanes.delete(id);
      lane.resolveTail?.();
    }
  }

  private getOrCreateGroupLane(id: string): GroupLane {
    let lane = this.groupLanes.get(id);
    if (!lane) {
      const deferred = createDeferred<void>();
      lane = {
        inFlight: null,
        pending: null,
        tailPromise: deferred.promise,
        resolveTail: deferred.resolve,
      };
      this.groupLanes.set(id, lane);
    }
    return lane;
  }

  private finishGroupLaneIfIdle(id: string, lane: GroupLane): void {
    if (!lane.inFlight && !lane.pending) {
      this.groupLanes.delete(id);
      lane.resolveTail?.();
    }
  }

  public addProject(
    project: Project,
    actions: Pick<ProjectsServerActions, 'saveProject' | 'deleteProject'>,
    isCloud: boolean
  ): Promise<ProjectActionResult> {
    const normalized = normalizeProject(project);
    this.initialized = true;
    this.bumpEntityEpoch(`project:${normalized.id}`);

    if (!isCloud) {
      this.confirmedProjects.set(normalized.id, normalized);
      this.emit();
      this.scheduleCacheWrite();
      return Promise.resolve({ success: true });
    }

    const deferred = createDeferred<ProjectActionResult>();
    const lane = this.getOrCreateProjectLane(normalized.id);
    this.startProjectAdd(normalized.id, lane, normalized, [deferred.resolve], actions);
    this.emit();
    return deferred.promise;
  }

  public updateProject(
    id: string,
    edit: ProjectEdit,
    actions: Pick<ProjectsServerActions, 'saveProject' | 'deleteProject'>,
    isCloud: boolean
  ): Promise<ProjectActionResult> {
    this.initialized = true;
    this.bumpEntityEpoch(`project:${id}`);

    if (!isCloud) {
      const existing = this.confirmedProjects.get(id);
      if (!existing) {
        return Promise.resolve({ success: false, error: 'Project no longer exists.' });
      }
      this.confirmedProjects.set(id, normalizeProject(edit(existing)));
      this.emit();
      this.scheduleCacheWrite();
      return Promise.resolve({ success: true });
    }

    const deferred = createDeferred<ProjectActionResult>();
    const lane = this.getOrCreateProjectLane(id);

    if (!lane.inFlight) {
      this.startProjectSave(id, lane, [edit], [deferred.resolve], actions);
    } else if (lane.pending?.kind === 'update') {
      lane.pending.edits.push(edit);
      lane.pending.waiters.push(deferred.resolve);
    } else if (lane.pending?.kind === 'delete') {
      // A delete is already pending for this project.
      deferred.resolve({ success: false, error: 'Project no longer exists.' });
      return deferred.promise;
    } else {
      lane.pending = {
        kind: 'update',
        edits: [edit],
        waiters: [deferred.resolve],
      };
    }

    this.emit();
    return deferred.promise;
  }

  public removeProject(
    id: string,
    actions: Pick<ProjectsServerActions, 'saveProject' | 'deleteProject'>,
    isCloud: boolean
  ): Promise<ProjectActionResult> {
    this.initialized = true;
    this.bumpEntityEpoch(`project:${id}`);

    if (!isCloud) {
      this.confirmedProjects.delete(id);
      this.emit();
      this.scheduleCacheWrite();
      return Promise.resolve({ success: true });
    }

    const deferred = createDeferred<ProjectActionResult>();
    const lane = this.getOrCreateProjectLane(id);

    // Cancel any pending coalesced updates so no extra saveProjectAction fires before delete.
    if (lane.pending?.kind === 'update') {
      const cancelledWaiters = lane.pending.waiters;
      lane.pending = null;
      for (const resolve of cancelledWaiters) {
        resolve({ success: true });
      }
    }

    if (!lane.inFlight) {
      this.startProjectDelete(id, lane, [deferred.resolve], actions);
    } else if (lane.pending?.kind === 'delete') {
      lane.pending.waiters.push(deferred.resolve);
    } else {
      lane.pending = {
        kind: 'delete',
        waiters: [deferred.resolve],
      };
    }

    this.emit();
    return deferred.promise;
  }

  private startProjectAdd(
    id: string,
    lane: ProjectLane,
    project: Project,
    waiters: ResultResolver[],
    actions: Pick<ProjectsServerActions, 'saveProject' | 'deleteProject'>
  ): void {
    const stepDeferred = createDeferred<void>();
    const inFlight: ProjectInFlight = {
      kind: 'add',
      project,
      groupId: project.group_id,
      waitingOnGroupDeleteId: null,
      waiters,
      stepPromise: stepDeferred.promise,
    };
    lane.inFlight = inFlight;

    void (async () => {
      let result: ProjectActionResult;
      try {
        let payload = project;
        const targetGroupId = payload.group_id;
        if (targetGroupId) {
          const groupLane = this.groupLanes.get(targetGroupId);
          if (groupLane) {
            const groupDeleting =
              groupLane.inFlight?.kind === 'delete' || groupLane.pending?.kind === 'delete';
            if (groupDeleting) {
              inFlight.waitingOnGroupDeleteId = targetGroupId;
              await groupLane.tailPromise;
              inFlight.waitingOnGroupDeleteId = null;
              if (!this.confirmedGroups.has(targetGroupId)) {
                payload = { ...payload, group_id: null };
                inFlight.groupId = null;
              }
            } else if (groupLane.inFlight) {
              await groupLane.inFlight.stepPromise;
            }
          }
        }
        result = await actions.saveProject(payload, this.userId);
        if (result.success) {
          this.confirmedProjects.set(id, payload);
          this.scheduleCacheWrite();
        }
      } catch {
        result = { success: false, error: 'Could not save changes. Try again.' };
      }

      lane.inFlight = null;
      stepDeferred.resolve();
      for (const resolve of waiters) {
        resolve(result);
      }

      this.drainProjectLane(id, lane, actions);
      this.emit();
    })();
  }

  private startProjectSave(
    id: string,
    lane: ProjectLane,
    edits: ProjectEdit[],
    waiters: ResultResolver[],
    actions: Pick<ProjectsServerActions, 'saveProject' | 'deleteProject'>
  ): void {
    const basePreview = this.confirmedProjects.get(id);
    const previewNext = basePreview
      ? normalizeProject(applyProjectEdits(basePreview, edits))
      : null;

    const stepDeferred = createDeferred<void>();
    const inFlight: ProjectInFlight = {
      kind: 'save',
      edits,
      groupId: previewNext?.group_id ?? basePreview?.group_id ?? null,
      waitingOnGroupDeleteId: null,
      waiters,
      stepPromise: stepDeferred.promise,
    };
    lane.inFlight = inFlight;

    void (async () => {
      let result: ProjectActionResult;
      try {
        // Check if our target group has an active lane (creation, update, or deletion)
        let currentBase = this.confirmedProjects.get(id);
        let nextProject = currentBase
          ? normalizeProject(applyProjectEdits(currentBase, edits))
          : null;
        const targetGroupId = nextProject?.group_id ?? null;
        if (targetGroupId) {
          const groupLane = this.groupLanes.get(targetGroupId);
          if (groupLane) {
            const groupDeleting =
              groupLane.inFlight?.kind === 'delete' || groupLane.pending?.kind === 'delete';
            if (groupDeleting) {
              inFlight.waitingOnGroupDeleteId = targetGroupId;
              await groupLane.tailPromise;
              inFlight.waitingOnGroupDeleteId = null;
              // Recompute from updated confirmed state (group_id may now be null if delete succeeded)
              currentBase = this.confirmedProjects.get(id);
              nextProject = currentBase
                ? normalizeProject(applyProjectEdits(currentBase, edits))
                : null;
              if (
                nextProject &&
                nextProject.group_id === targetGroupId &&
                !this.confirmedGroups.has(targetGroupId)
              ) {
                nextProject = { ...nextProject, group_id: null };
              }
              inFlight.groupId = nextProject?.group_id ?? null;
            } else if (groupLane.inFlight) {
              await groupLane.inFlight.stepPromise;
              currentBase = this.confirmedProjects.get(id);
              nextProject = currentBase
                ? normalizeProject(applyProjectEdits(currentBase, edits))
                : null;
              inFlight.groupId = nextProject?.group_id ?? null;
            }
          }
        }

        if (!nextProject) {
          result = { success: false, error: 'Project no longer exists.' };
        } else {
          result = await actions.saveProject(nextProject, this.userId);
          if (result.success) {
            this.confirmedProjects.set(id, nextProject);
            this.scheduleCacheWrite();
          }
        }
      } catch {
        result = { success: false, error: 'Could not save changes. Try again.' };
      }

      lane.inFlight = null;
      stepDeferred.resolve();
      for (const resolve of waiters) {
        resolve(result);
      }

      this.drainProjectLane(id, lane, actions);
      this.emit();
    })();
  }

  private startProjectDelete(
    id: string,
    lane: ProjectLane,
    waiters: ResultResolver[],
    actions: Pick<ProjectsServerActions, 'saveProject' | 'deleteProject'>
  ): void {
    const stepDeferred = createDeferred<void>();
    const inFlight: ProjectInFlight = {
      kind: 'delete',
      groupId: null,
      waitingOnGroupDeleteId: null,
      waiters,
      stepPromise: stepDeferred.promise,
    };
    lane.inFlight = inFlight;

    void (async () => {
      let result: ProjectActionResult;
      try {
        result = await actions.deleteProject(id, this.userId);
        if (result.success) {
          this.confirmedProjects.delete(id);
          this.scheduleCacheWrite();
        }
      } catch {
        result = { success: false, error: 'Could not save changes. Try again.' };
      }

      lane.inFlight = null;
      stepDeferred.resolve();
      for (const resolve of waiters) {
        resolve(result);
      }

      this.drainProjectLane(id, lane, actions);
      this.emit();
    })();
  }

  private drainProjectLane(
    id: string,
    lane: ProjectLane,
    actions: Pick<ProjectsServerActions, 'saveProject' | 'deleteProject'>
  ): void {
    const pending = lane.pending;
    if (!pending) {
      this.finishProjectLaneIfIdle(id, lane);
      return;
    }
    lane.pending = null;
    if (pending.kind === 'update') {
      this.startProjectSave(id, lane, pending.edits, pending.waiters, actions);
    } else {
      this.startProjectDelete(id, lane, pending.waiters, actions);
    }
  }

  public saveGroup(
    group: ProjectGroup,
    actions: Pick<ProjectsServerActions, 'saveGroup' | 'deleteGroup'>,
    isCloud: boolean
  ): Promise<ProjectActionResult> {
    this.initialized = true;
    this.bumpEntityEpoch(`group:${group.id}`);

    if (!isCloud) {
      this.confirmedGroups.set(group.id, group);
      this.emit();
      this.scheduleCacheWrite();
      return Promise.resolve({ success: true });
    }

    const deferred = createDeferred<ProjectActionResult>();
    const lane = this.getOrCreateGroupLane(group.id);
    this.startGroupAdd(group.id, lane, group, [deferred.resolve], actions);
    this.emit();
    return deferred.promise;
  }

  public updateGroup(
    id: string,
    changes: GroupChanges,
    actions: Pick<ProjectsServerActions, 'saveGroup' | 'deleteGroup'>,
    isCloud: boolean
  ): Promise<ProjectActionResult> {
    this.initialized = true;
    this.bumpEntityEpoch(`group:${id}`);

    if (!isCloud) {
      const existing = this.confirmedGroups.get(id);
      if (!existing) {
        return Promise.resolve({
          success: false,
          error: 'Organization or person no longer exists.',
        });
      }
      this.confirmedGroups.set(id, { ...existing, ...changes });
      this.emit();
      this.scheduleCacheWrite();
      return Promise.resolve({ success: true });
    }

    const deferred = createDeferred<ProjectActionResult>();
    const lane = this.getOrCreateGroupLane(id);

    if (!lane.inFlight) {
      this.startGroupSave(id, lane, { ...changes }, [deferred.resolve], actions);
    } else if (lane.pending?.kind === 'update') {
      lane.pending.changes = { ...lane.pending.changes, ...changes };
      lane.pending.waiters.push(deferred.resolve);
    } else if (lane.pending?.kind === 'delete') {
      deferred.resolve({
        success: false,
        error: 'Organization or person no longer exists.',
      });
      return deferred.promise;
    } else {
      lane.pending = {
        kind: 'update',
        changes: { ...changes },
        waiters: [deferred.resolve],
      };
    }

    this.emit();
    return deferred.promise;
  }

  public removeGroupConfirmed(
    group: ProjectGroup,
    actions: Pick<ProjectsServerActions, 'saveGroup' | 'deleteGroup'>,
    isCloud: boolean
  ): Promise<ProjectActionResult> {
    const id = group.id;
    this.initialized = true;
    this.bumpEntityEpoch(`group:${id}`);

    if (!isCloud) {
      this.confirmedGroups.delete(id);
      for (const [pid, proj] of this.confirmedProjects) {
        if (proj.group_id === id) {
          this.confirmedProjects.set(pid, { ...proj, group_id: null });
          this.bumpEntityEpoch(`project:${pid}`);
        }
      }
      this.emit();
      this.scheduleCacheWrite();
      return Promise.resolve({ success: true });
    }

    const deferred = createDeferred<ProjectActionResult>();
    const lane = this.getOrCreateGroupLane(id);

    if (lane.pending?.kind === 'update') {
      const cancelledWaiters = lane.pending.waiters;
      lane.pending = null;
      for (const resolve of cancelledWaiters) {
        resolve({ success: true });
      }
    }

    if (!lane.inFlight) {
      this.startGroupDelete(id, lane, [deferred.resolve], actions);
    } else if (lane.pending?.kind === 'delete') {
      lane.pending.waiters.push(deferred.resolve);
    } else {
      lane.pending = {
        kind: 'delete',
        waiters: [deferred.resolve],
      };
    }

    this.emit();
    return deferred.promise;
  }

  private startGroupAdd(
    id: string,
    lane: GroupLane,
    group: ProjectGroup,
    waiters: ResultResolver[],
    actions: Pick<ProjectsServerActions, 'saveGroup' | 'deleteGroup'>
  ): void {
    const stepDeferred = createDeferred<void>();
    lane.inFlight = {
      kind: 'add',
      group,
      waiters,
      stepPromise: stepDeferred.promise,
    };

    void (async () => {
      let result: ProjectActionResult;
      try {
        result = await actions.saveGroup(group, this.userId);
        if (result.success) {
          this.confirmedGroups.set(id, group);
          this.scheduleCacheWrite();
        }
      } catch {
        result = { success: false, error: 'Could not save changes. Try again.' };
      }

      lane.inFlight = null;
      stepDeferred.resolve();
      for (const resolve of waiters) {
        resolve(result);
      }

      this.drainGroupLane(id, lane, actions);
      this.emit();
    })();
  }

  private startGroupSave(
    id: string,
    lane: GroupLane,
    changes: GroupChanges,
    waiters: ResultResolver[],
    actions: Pick<ProjectsServerActions, 'saveGroup' | 'deleteGroup'>
  ): void {
    const stepDeferred = createDeferred<void>();
    lane.inFlight = {
      kind: 'save',
      changes,
      waiters,
      stepPromise: stepDeferred.promise,
    };

    void (async () => {
      let result: ProjectActionResult;
      try {
        const current = this.confirmedGroups.get(id);
        if (!current) {
          result = { success: false, error: 'Organization or person no longer exists.' };
        } else {
          const nextGroup: ProjectGroup = { ...current, ...changes };
          result = await actions.saveGroup(nextGroup, this.userId);
          if (result.success) {
            this.confirmedGroups.set(id, nextGroup);
            this.scheduleCacheWrite();
          }
        }
      } catch {
        result = { success: false, error: 'Could not save changes. Try again.' };
      }

      lane.inFlight = null;
      stepDeferred.resolve();
      for (const resolve of waiters) {
        resolve(result);
      }

      this.drainGroupLane(id, lane, actions);
      this.emit();
    })();
  }

  private startGroupDelete(
    id: string,
    lane: GroupLane,
    waiters: ResultResolver[],
    actions: Pick<ProjectsServerActions, 'saveGroup' | 'deleteGroup'>
  ): void {
    const stepDeferred = createDeferred<void>();
    lane.inFlight = {
      kind: 'delete',
      waiters,
      stepPromise: stepDeferred.promise,
    };

    void (async () => {
      let result: ProjectActionResult;
      try {
        // Wait for any currently in-flight project lanes referencing this group
        // (excluding lanes that are themselves waiting on this group deletion).
        const affectedPromises: Promise<void>[] = [];
        for (const [pid, pLane] of this.projectLanes) {
          const pInFlight = pLane.inFlight;
          if (!pInFlight) continue;
          if (pInFlight.waitingOnGroupDeleteId === id) continue;
          const confirmedGroupId = this.confirmedProjects.get(pid)?.group_id ?? null;
          if (pInFlight.groupId === id || confirmedGroupId === id) {
            affectedPromises.push(pInFlight.stepPromise);
          }
        }
        if (affectedPromises.length > 0) {
          await Promise.all(affectedPromises);
        }

        result = await actions.deleteGroup(id, this.userId);
        if (result.success) {
          this.confirmedGroups.delete(id);
          for (const [pid, proj] of this.confirmedProjects) {
            if (proj.group_id === id) {
              this.confirmedProjects.set(pid, { ...proj, group_id: null });
              this.bumpEntityEpoch(`project:${pid}`);
            }
          }
          this.scheduleCacheWrite();
        }
      } catch {
        result = { success: false, error: 'Could not save changes. Try again.' };
      }

      lane.inFlight = null;
      stepDeferred.resolve();
      for (const resolve of waiters) {
        resolve(result);
      }

      this.drainGroupLane(id, lane, actions);
      this.emit();
    })();
  }

  private drainGroupLane(
    id: string,
    lane: GroupLane,
    actions: Pick<ProjectsServerActions, 'saveGroup' | 'deleteGroup'>
  ): void {
    const pending = lane.pending;
    if (!pending) {
      this.finishGroupLaneIfIdle(id, lane);
      return;
    }
    lane.pending = null;
    if (pending.kind === 'update') {
      this.startGroupSave(id, lane, pending.changes, pending.waiters, actions);
    } else {
      this.startGroupDelete(id, lane, pending.waiters, actions);
    }
  }
}

const coordinators = new Map<string, ProjectBoardCoordinator>();
let lifecycleListenersRegistered = false;

export function flushAllProjectCacheWrites(): void {
  for (const coordinator of coordinators.values()) {
    coordinator.flushCacheWrite();
  }
}

function ensureProjectCacheLifecycleListeners(): void {
  if (typeof window === 'undefined' || lifecycleListenersRegistered) return;
  if (typeof window.addEventListener !== 'function') return;
  lifecycleListenersRegistered = true;

  window.addEventListener('pagehide', flushAllProjectCacheWrites);
  window.addEventListener('beforeunload', flushAllProjectCacheWrites);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushAllProjectCacheWrites();
      }
    });
  }
}

export function getProjectBoardCoordinator(
  userId: string,
  options?: ProjectBoardCoordinatorOptions
): ProjectBoardCoordinator {
  ensureProjectCacheLifecycleListeners();
  let coordinator = coordinators.get(userId);
  if (!coordinator) {
    coordinator = new ProjectBoardCoordinator(userId, options);
    coordinators.set(userId, coordinator);
  }
  return coordinator;
}

export function resetProjectBoardCoordinators(): void {
  for (const coordinator of coordinators.values()) {
    coordinator.flushCacheWrite();
  }
  coordinators.clear();
}
