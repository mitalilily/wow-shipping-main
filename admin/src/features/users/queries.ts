import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { usersApi } from "./api";
import type {
  ListUsersResponse,
  UserListItem,
  UserSummary,
  ListTeamMembersResponse,
  CreateTeamMemberPayload,
} from "./types";
import type { UpdateCompanyProfilePayload } from "./api";

export const USERS_KEY = ["users"] as const;

export function useUsers(filters?: {
  search?: string;
  onboardingComplete?: string;
  isVerified?: string;
  isActive?: string;
  plan?: string;
  kycStatus?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
  sortField?: string;
  sortOrder?: string;
}, options?: { enabled?: boolean }) {
  return useQuery<ListUsersResponse>({
    queryKey: [...USERS_KEY, filters],
    queryFn: () => usersApi.list(filters),
    enabled: options?.enabled ?? true,
    // Switching tabs changes the key, so without this the whole response —
    // rows *and* the stats the tab badges are built from — is undefined until
    // the new request lands, and every count blinks out of the tab strip.
    placeholderData: keepPreviousData,
  });
}

export function useUser(id: string) {
  return useQuery<{ user: UserListItem }>({
    queryKey: [...USERS_KEY, id],
    queryFn: () => usersApi.getById(id),
    enabled: !!id,
  });
}

export function useToggleUserActive() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => usersApi.toggleActive(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: USERS_KEY });
    },
  });
}

export function useUpdateUserPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, plan }: { id: string; plan: string }) =>
      usersApi.updatePlan(id, plan),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: USERS_KEY });
    },
  });
}

export function useUpdateUserCompanyProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateCompanyProfilePayload }) =>
      usersApi.updateCompanyProfile(id, payload),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: USERS_KEY });
      qc.invalidateQueries({ queryKey: [...USERS_KEY, variables.id] });
    },
  });
}

// ── Team members ──

export const TEAM_MEMBERS_KEY = ["users", "team-members"] as const;

export function useUserTeamMembers(userId: string) {
  return useQuery<ListTeamMembersResponse>({
    queryKey: [...TEAM_MEMBERS_KEY, userId],
    queryFn: () => usersApi.listTeamMembers(userId),
    enabled: !!userId,
  });
}

export function useCreateUserTeamMember(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateTeamMemberPayload) =>
      usersApi.createTeamMember(userId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...TEAM_MEMBERS_KEY, userId] });
    },
  });
}

export function useDeleteUserTeamMember(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memberId: string) =>
      usersApi.deleteTeamMember(userId, memberId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...TEAM_MEMBERS_KEY, userId] });
    },
  });
}

export function useUpdateUserTeamMemberPermissions(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ memberId, permissions }: { memberId: string; permissions: string[] }) =>
      usersApi.updateTeamMemberPermissions(userId, memberId, { permissions }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...TEAM_MEMBERS_KEY, userId] });
    },
  });
}

export function useResetUserPassword() {
  return useMutation({
    mutationFn: (userId: string) => usersApi.resetPassword(userId),
  });
}

// ── Summary ──

export const USER_SUMMARY_KEY = ["users", "summary"] as const;

export function useUserSummary(userId: string) {
  return useQuery<UserSummary>({
    queryKey: [...USER_SUMMARY_KEY, userId],
    queryFn: () => usersApi.getSummary(userId),
    enabled: !!userId,
  });
}
