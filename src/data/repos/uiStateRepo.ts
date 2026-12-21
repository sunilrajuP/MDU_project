import { metaRepo } from './metaRepo';

/** Per-surveyor, per-job working context that is not survey data: open section, selected floor, open checklist groups. */
export interface RunbookUiState {
  expanded: string | null;
  selectedFloor: string;
  preflightOpen: Record<string, boolean>;
}

const key = (userId: string, jobRef: string) => `ui:runbook:${userId}:${jobRef}`;

export const uiStateRepo = {
  getRunbook: (userId: string, jobRef: string) => metaRepo.get<RunbookUiState>(key(userId, jobRef)),
  setRunbook: (userId: string, jobRef: string, state: RunbookUiState) => metaRepo.set(key(userId, jobRef), state),
};
