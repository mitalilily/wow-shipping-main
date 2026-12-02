import { and, desc, eq, or } from "drizzle-orm";
import { db } from "../config/db.js";
import { users } from "../db/schema.js";
import type { IUser } from "../models/User.js";
import { UserRole, TeamRole } from "../models/User.js";
import { AppError } from "../utils/AppError.js";
import { hashPassword } from "./auth.js";
import logger from "../config/logger.js";

export class TeamMemberError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "TeamMemberError";
  }
}

export interface TeamMemberDto {
  id: string;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  teamRole: TeamRole;
  parentUserId: string | null;
  permissions: string[];
  isActive: boolean;
  lastLogin: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function toDto(doc: IUser): TeamMemberDto {
  return {
    id: doc.id,
    name: doc.name ?? null,
    firstName: doc.firstName ?? null,
    lastName: doc.lastName ?? null,
    email: doc.email ?? null,
    phone: doc.phone ?? null,
    teamRole: (doc.teamRole as TeamRole | null | undefined) ?? TeamRole.MEMBER,
    parentUserId: doc.parentUserId ?? null,
    permissions: Array.isArray(doc.permissions) ? doc.permissions : [],
    isActive: doc.isActive ?? true,
    lastLogin: doc.lastLogin ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export interface CreateTeamMemberInput {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  password: string;
  permissions?: string[];
}

export interface UpdateTeamMemberPermissionsInput {
  permissions?: string[];
}

const SELLER_TEAM_PERMISSION_KEYS = new Set([
  "orders.view",
  "orders.create",
  "orders.manage",
  "orders.b2b",
  "orders.b2c",
  "channels.view",
  "analytics.view",
  "reports.view",
  "wallet.view",
  "cod.view",
  "billing.view",
  "ndr.view",
  "rto.view",
  "tools.view",
  "support.view",
  "settings.view",
]);

function sanitizePermissions(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return [...new Set(input)]
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter((value) => SELLER_TEAM_PERMISSION_KEYS.has(value));
}

/**
 * Lists all team members under the given owner. The owner is *not* included
 * in the result — only sub-accounts.
 */
export async function listTeamMembers(ownerId: string): Promise<TeamMemberDto[]> {
  const docs = await db
    .select()
    .from(users)
    .where(eq(users.parentUserId, ownerId))
    .orderBy(desc(users.createdAt));
  return docs.map(toDto);
}

/**
 * Creates a new team member under `ownerId`. The new user inherits role:user
 * and gets `parentUserId = ownerId`, `teamRole = "member"`.
 *
 * Throws 409 if the email/phone already belongs to another user.
 */
export async function createTeamMember(
  ownerId: string,
  input: CreateTeamMemberInput,
): Promise<TeamMemberDto> {
  // Verify the owner exists and is itself an owner (not a member)
  const owner = await db.query.users.findFirst({ where: eq(users.id, ownerId) });
  if (!owner) throw new TeamMemberError(404, "Owner account not found");
  if (owner.parentUserId) {
    throw new TeamMemberError(403, "Team members cannot create other team members");
  }

  const email = input.email.toLowerCase().trim();
  const phone = input.phone?.trim();

  const conflictClause = phone
    ? or(eq(users.email, email), eq(users.phone, phone))
    : eq(users.email, email);

  const conflict = await db.query.users.findFirst({ where: conflictClause });
  if (conflict) {
    throw new TeamMemberError(409, "A user with that email or phone already exists");
  }

  const passwordHash = await hashPassword(input.password);

  const [member] = await db
    .insert(users)
    .values({
      email,
      phone: phone ?? null,
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      name: `${input.firstName.trim()} ${input.lastName.trim()}`.trim(),
      role: UserRole.USER,
      parentUserId: ownerId,
      teamRole: TeamRole.MEMBER,
      passwordHash,
      isVerified: true,
      onboardingComplete: true,
      isActive: true,
      permissions: sanitizePermissions(input.permissions),
    })
    .returning();

  logger.info(`[TeamMember] Created member ${member.id} under owner ${ownerId}`);
  return toDto(member);
}

/**
 * Removes a team member. Caller must be the parent owner (or an admin acting
 * on behalf of the owner).
 */
export async function deleteTeamMember(
  ownerId: string,
  memberId: string,
): Promise<void> {
  const member = await db.query.users.findFirst({ where: eq(users.id, memberId) });
  if (!member) throw new TeamMemberError(404, "Team member not found");

  if (!member.parentUserId || member.parentUserId !== ownerId) {
    throw new TeamMemberError(403, "This user is not a member of the specified team");
  }

  await db.delete(users).where(eq(users.id, member.id));
  logger.info(`[TeamMember] Deleted member ${memberId} from owner ${ownerId}`);
}

/**
 * Toggles the isActive flag on a team member. Returns the updated DTO.
 */
export async function toggleTeamMemberActive(
  ownerId: string,
  memberId: string,
): Promise<TeamMemberDto> {
  const member = await db.query.users.findFirst({ where: eq(users.id, memberId) });
  if (!member) throw new TeamMemberError(404, "Team member not found");

  if (!member.parentUserId || member.parentUserId !== ownerId) {
    throw new TeamMemberError(403, "This user is not a member of the specified team");
  }

  const newActive = !member.isActive;
  const [updated] = await db
    .update(users)
    .set({ isActive: newActive, updatedAt: new Date() })
    .where(eq(users.id, member.id))
    .returning();

  logger.info(
    `[TeamMember] Toggled member ${memberId} isActive → ${updated.isActive} (owner ${ownerId})`,
  );
  return toDto(updated);
}

/**
 * Updates only the seller-panel permission/visibility scope for an existing
 * member. The same ownership guard as reset/toggle keeps one seller from
 * changing another seller's team.
 */
export async function updateTeamMemberPermissions(
  ownerId: string,
  memberId: string,
  input: UpdateTeamMemberPermissionsInput,
): Promise<TeamMemberDto> {
  const member = await db.query.users.findFirst({ where: eq(users.id, memberId) });
  if (!member) throw new TeamMemberError(404, "Team member not found");

  if (!member.parentUserId || member.parentUserId !== ownerId) {
    throw new TeamMemberError(403, "This user is not a member of the specified team");
  }

  const [updated] = await db
    .update(users)
    .set({
      permissions: sanitizePermissions(input.permissions),
      updatedAt: new Date(),
    })
    .where(eq(users.id, member.id))
    .returning();

  logger.info(`[TeamMember] Updated permissions for member ${memberId} (owner ${ownerId})`);
  return toDto(updated);
}
