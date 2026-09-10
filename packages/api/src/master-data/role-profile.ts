/**
 * Role / profile / professional-type catalog loader (v0).
 * YAML SSOT under `config/master-data/`.
 *
 * `AUTH_ROLE != UX_PROFILE != PROFESSIONAL_TYPE` — the three axes stay
 * separate on purpose; collapsing them would blur authorization boundaries.
 *
 * The YAML files are external input read from disk, so each is validated with
 * Zod at the boundary and the exported types are derived from the schemas —
 * same contract as `@ibt-his-platform/env` and `./facilities`. Cross-file
 * referential integrity is enforced on first load, not offered as an optional
 * check: a catalog that points at a missing role must never reach the seed.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { YAML } from "bun";
import { z } from "zod";
import { isClinicalRole } from "../security/permissions";

const nonEmpty = z.string().min(1);

const platformRoleCodeSchema = nonEmpty.refine(isClinicalRole, {
  message: "not a clinical role declared in security/permissions.ts",
});

export const canonicalAuthRoleSchema = z.object({
  canonical_name: nonEmpty,
  description: nonEmpty.nullish(),
  display_name: nonEmpty,
  ibt_web_role: nonEmpty.nullish(),
  legacy_aliases: z.array(nonEmpty).default([]),
  notes: nonEmpty.nullish(),
  platform_role_code: platformRoleCodeSchema.nullish(),
  professional_type_ids: z.array(nonEmpty).default([]),
  role_id: nonEmpty,
  scope: nonEmpty,
  source: nonEmpty.nullish(),
  status: nonEmpty,
  ux_profile_ids: z.array(nonEmpty).default([]),
});

export const uxProfileSchema = z.object({
  canonical_name: nonEmpty,
  default_landing: nonEmpty,
  default_modules: z.array(nonEmpty).default([]),
  display_name: nonEmpty,
  legacy_aliases: z.array(nonEmpty).default([]),
  navigation_scope: nonEmpty,
  notes: nonEmpty.nullish(),
  profile_id: nonEmpty,
  status: nonEmpty,
});

export const professionalTypeSchema = z.object({
  canonical_name: nonEmpty,
  clinical_scope: nonEmpty,
  display_name: nonEmpty,
  ibt_web_profession: nonEmpty.nullish(),
  legacy_aliases: z.array(nonEmpty).default([]),
  notes: nonEmpty.nullish(),
  /**
   * Colegio que habilita esta profesion (`CMP`, `CEP`, `CQFP`...).
   *
   * Estaba en el YAML desde el principio y zod lo descartaba, asi que no habia
   * forma de comprobar que un enfermero llevara CEP y no CMP. La siembra
   * escribia `CMP` a todo el mundo y nadie lo veia.
   */
  professional_college: nonEmpty.nullish(),
  /** Si el codigo del colegio esta confirmado o pendiente de revision. */
  college_code_status: nonEmpty.nullish(),
  professional_type_id: nonEmpty,
  requires_professional_registry: z.boolean(),
  status: nonEmpty,
});

export const demoUserMappingSchema = z.object({
  auth_role_ids: z.array(nonEmpty).min(1),
  demo_user_id: nonEmpty,
  email: z.email(),
  facility_scope: nonEmpty,
  login_label: nonEmpty,
  notes: nonEmpty.nullish(),
  platform_role_codes: z.array(platformRoleCodeSchema).default([]),
  professional_type_id: nonEmpty.nullish(),
  source: nonEmpty.nullish(),
  ux_profile_id: nonEmpty,
});

export const roleCapabilityRuleSchema = z.object({
  capabilities: z.array(
    z.object({
      capability: nonEmpty,
      decision: z.enum(["ALLOW", "DENY", "CONDITIONAL"]),
      scope: nonEmpty,
      source: nonEmpty.nullish(),
    })
  ),
  role_id: nonEmpty,
});

export const roleGapSchema = z.object({
  affected_flow: nonEmpty,
  blocking: z.boolean(),
  question: nonEmpty,
  role_gap_id: nonEmpty,
  who_should_validate: nonEmpty,
  why_it_matters: nonEmpty,
});

const authRolesDocSchema = z.object({
  auth_roles: z.array(canonicalAuthRoleSchema).min(1),
  version: nonEmpty,
});
const uxProfilesDocSchema = z.object({
  ux_profiles: z.array(uxProfileSchema).min(1),
  version: nonEmpty,
});
const professionalTypesDocSchema = z.object({
  professional_types: z.array(professionalTypeSchema).min(1),
  version: nonEmpty,
});
const demoUsersDocSchema = z.object({
  demo_users: z.array(demoUserMappingSchema).min(1),
  version: nonEmpty,
});
const roleCapabilitiesDocSchema = z.object({
  capability_rules: z.array(roleCapabilityRuleSchema).default([]),
  version: nonEmpty,
});
const roleGapsDocSchema = z.object({
  role_gaps: z.array(roleGapSchema).default([]),
  version: nonEmpty,
});

export type CanonicalAuthRole = z.infer<typeof canonicalAuthRoleSchema>;
export type UxProfile = z.infer<typeof uxProfileSchema>;
export type ProfessionalType = z.infer<typeof professionalTypeSchema>;
export type DemoUserMapping = z.infer<typeof demoUserMappingSchema>;
export type RoleCapabilityRule = z.infer<typeof roleCapabilityRuleSchema>;
export type RoleGap = z.infer<typeof roleGapSchema>;

export interface RoleProfileCatalog {
  authRoles: CanonicalAuthRole[];
  capabilityRules: RoleCapabilityRule[];
  demoUsers: DemoUserMapping[];
  professionalTypes: ProfessionalType[];
  roleGaps: RoleGap[];
  uxProfiles: UxProfile[];
}

const MASTER_DATA_DIR = join(import.meta.dir, "../../../../config/master-data");

function parseDoc<T extends z.ZodType>(
  filename: string,
  schema: T,
  text: string
): z.infer<T> {
  const result = schema.safeParse(YAML.parse(text));
  if (!result.success) {
    throw new Error(
      `Invalid master-data catalog '${filename}': ${z.prettifyError(result.error)}`
    );
  }
  return result.data;
}

function readDoc<T extends z.ZodType>(filename: string, schema: T): z.infer<T> {
  return parseDoc(
    filename,
    schema,
    readFileSync(join(MASTER_DATA_DIR, filename), "utf8")
  );
}

let cached: RoleProfileCatalog | null = null;

/**
 * Cross-file referential integrity. Each YAML is internally valid by the time
 * this runs; what it cannot know alone is whether the ids it points at exist.
 */
function assertReferentialIntegrity(catalog: RoleProfileCatalog): void {
  const errors = collectReferentialErrors(catalog);
  if (errors.length > 0) {
    throw new Error(
      `Inconsistent master-data role/profile catalog:\n- ${errors.join("\n- ")}`
    );
  }
}

function collectAuthRoleErrors(catalog: RoleProfileCatalog): string[] {
  const errors: string[] = [];
  const uxProfileIds = new Set(catalog.uxProfiles.map((p) => p.profile_id));
  const profTypeIds = new Set(
    catalog.professionalTypes.map((t) => t.professional_type_id)
  );
  const seenRoleIds = new Set<string>();
  const aliasOwner = new Map<string, string>();

  for (const role of catalog.authRoles) {
    if (seenRoleIds.has(role.role_id)) {
      errors.push(`duplicate auth role_id ${role.role_id}`);
    }
    seenRoleIds.add(role.role_id);

    const aliases = [role.role_id, role.canonical_name, ...role.legacy_aliases];
    for (const alias of aliases) {
      const key = alias.trim().toLowerCase();
      const owner = aliasOwner.get(key);
      if (owner && owner !== role.role_id) {
        errors.push(
          `alias '${alias}' is claimed by both ${owner} and ${role.role_id}`
        );
      }
      aliasOwner.set(key, role.role_id);
    }

    for (const pid of role.ux_profile_ids) {
      if (!uxProfileIds.has(pid)) {
        errors.push(
          `auth role ${role.role_id} references missing ux profile ${pid}`
        );
      }
    }
    for (const tid of role.professional_type_ids) {
      if (!profTypeIds.has(tid)) {
        errors.push(
          `auth role ${role.role_id} references missing professional type ${tid}`
        );
      }
    }
  }
  return errors;
}

function collectDemoUserErrors(catalog: RoleProfileCatalog): string[] {
  const errors: string[] = [];
  const authRoleIds = new Set(catalog.authRoles.map((r) => r.role_id));
  const uxProfileIds = new Set(catalog.uxProfiles.map((p) => p.profile_id));
  const profTypeIds = new Set(
    catalog.professionalTypes.map((t) => t.professional_type_id)
  );

  for (const user of catalog.demoUsers) {
    for (const rid of user.auth_role_ids) {
      if (!authRoleIds.has(rid)) {
        errors.push(
          `demo user ${user.email} references missing auth role ${rid}`
        );
      }
    }
    if (!uxProfileIds.has(user.ux_profile_id)) {
      errors.push(
        `demo user ${user.email} references missing ux profile ${user.ux_profile_id}`
      );
    }
    if (
      user.professional_type_id &&
      !profTypeIds.has(user.professional_type_id)
    ) {
      errors.push(
        `demo user ${user.email} references missing professional type ${user.professional_type_id}`
      );
    }
  }
  return errors;
}

function collectReferentialErrors(catalog: RoleProfileCatalog): string[] {
  const authRoleIds = new Set(catalog.authRoles.map((r) => r.role_id));
  const capabilityErrors = catalog.capabilityRules
    .filter((rule) => !authRoleIds.has(rule.role_id))
    .map((rule) => `capability rule references missing role ${rule.role_id}`);

  return [
    ...collectAuthRoleErrors(catalog),
    ...collectDemoUserErrors(catalog),
    ...capabilityErrors,
  ];
}

export function loadRoleProfileCatalog(): RoleProfileCatalog {
  if (cached) {
    return cached;
  }
  const catalog: RoleProfileCatalog = {
    authRoles: readDoc("auth-roles.v0.yaml", authRolesDocSchema).auth_roles,
    capabilityRules: readDoc(
      "role-capabilities.v0.yaml",
      roleCapabilitiesDocSchema
    ).capability_rules,
    demoUsers: readDoc("demo-users.v0.yaml", demoUsersDocSchema).demo_users,
    professionalTypes: readDoc(
      "professional-types.v0.yaml",
      professionalTypesDocSchema
    ).professional_types,
    roleGaps: readDoc("role-gaps.v0.yaml", roleGapsDocSchema).role_gaps,
    uxProfiles: readDoc("ux-profiles.v0.yaml", uxProfilesDocSchema).ux_profiles,
  };
  assertReferentialIntegrity(catalog);
  cached = catalog;
  return catalog;
}

/** Test helper — clears the memoized catalog. */
export function resetRoleProfileCatalogCache(): void {
  cached = null;
}

/**
 * Referential errors as a list, for tests and diagnostics. The load path
 * throws on these; this only reports them.
 */
export function validateRoleProfileCatalog(): string[] {
  return collectReferentialErrors(loadRoleProfileCatalog());
}

export function listAuthRoles(): CanonicalAuthRole[] {
  return loadRoleProfileCatalog().authRoles;
}

export function getAuthRoleById(roleId: string): CanonicalAuthRole | undefined {
  return listAuthRoles().find((r) => r.role_id === roleId);
}

export function getAuthRoleByPlatformCode(
  platformRoleCode: string
): CanonicalAuthRole | undefined {
  return listAuthRoles().find((r) => r.platform_role_code === platformRoleCode);
}

export function listUxProfiles(): UxProfile[] {
  return loadRoleProfileCatalog().uxProfiles;
}

export function getUxProfileById(profileId: string): UxProfile | undefined {
  return listUxProfiles().find((p) => p.profile_id === profileId);
}

export function listProfessionalTypes(): ProfessionalType[] {
  return loadRoleProfileCatalog().professionalTypes;
}

export function getProfessionalTypeById(
  professionalTypeId: string
): ProfessionalType | undefined {
  return listProfessionalTypes().find(
    (t) => t.professional_type_id === professionalTypeId
  );
}

export function listDemoUsers(): DemoUserMapping[] {
  return loadRoleProfileCatalog().demoUsers;
}

export function getDemoUserByEmail(email: string): DemoUserMapping | undefined {
  const needle = email.trim().toLowerCase();
  return listDemoUsers().find((u) => u.email.toLowerCase() === needle);
}

export function getDemoUserByPlatformRoleCode(
  code: string
): DemoUserMapping | undefined {
  // `platform_role_codes` is narrowed to ClinicalRole by the schema guard, so
  // compare per element rather than widening the array back to string[].
  return listDemoUsers().find((u) =>
    u.platform_role_codes.some((declared) => declared === code)
  );
}

export function listRoleCapabilityRules(): RoleCapabilityRule[] {
  return loadRoleProfileCatalog().capabilityRules;
}

export function listRoleGaps(): RoleGap[] {
  return loadRoleProfileCatalog().roleGaps;
}

export const EXECUTIVO_CITAS_ROLE_ID = "EXECUTIVO_CITAS" as const;
export const CLINICAL_UX_PROFILE_ID = "CLINICAL" as const;
export const ADMISSION_UX_PROFILE_ID = "ADMISSION" as const;

/** Pure parse + validate helpers, split from file IO so failures are testable. */
export function parseAuthRolesDoc(text: string) {
  return parseDoc("auth-roles.v0.yaml", authRolesDocSchema, text);
}

export function parseDemoUsersDoc(text: string) {
  return parseDoc("demo-users.v0.yaml", demoUsersDocSchema, text);
}
