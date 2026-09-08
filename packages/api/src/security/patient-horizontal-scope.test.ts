import { describe, expect, test } from "bun:test";

import type { ActorAccessContext } from "./access-context";
import type { PatientCareSiteLink } from "./patient-horizontal-scope";
import {
  actorIsPatientPortalOnly,
  patientMatchesActorHorizontalScope,
} from "./patient-horizontal-scope";
import { CLINICAL_ROLES } from "./permissions";

const ORG = "org-1";
const OTHER_ORG = "org-2";
const SITE_A = "site-a";
const SITE_B = "site-b";

function actor(
  overrides: Partial<ActorAccessContext> = {}
): ActorAccessContext {
  return {
    accessChannel: "orpc",
    clinicalRoleCodes: [CLINICAL_ROLES.RECEPTION],
    hashedIp: null,
    impersonatedByUserId: null,
    isImpersonating: false,
    organizationId: ORG,
    permissions: new Set<string>(),
    practitionerId: null,
    siteScope: { kind: "sites", siteIds: [SITE_A] },
    userAgent: null,
    userId: "user-1",
    ...overrides,
  } as ActorAccessContext;
}

const orgWide = (organizationId: string | null = ORG) =>
  actor({ organizationId, siteScope: { kind: "organization-wide" } });

const linkAt = (siteId: string, organizationId = ORG): PatientCareSiteLink => ({
  organizationId,
  siteId,
});

describe("patientMatchesActorHorizontalScope", () => {
  describe("paciente sin citas ni atenciones", () => {
    /**
     * El vínculo con la sede nace de la primera cita. Exigirlo antes de crearla
     * cerraba el círculo: Admisión registraba al paciente y no podía agendarle.
     */
    test("un actor ligado a una sede alcanza al paciente recién creado", () => {
      expect(patientMatchesActorHorizontalScope(actor(), [])).toBe(true);
    });

    test("un actor con alcance de organización también lo alcanza", () => {
      expect(patientMatchesActorHorizontalScope(orgWide(), [])).toBe(true);
    });

    test("el portal del paciente no lo alcanza", () => {
      const portal = actor({
        clinicalRoleCodes: [CLINICAL_ROLES.PATIENT_PORTAL],
      });
      expect(patientMatchesActorHorizontalScope(portal, [])).toBe(false);
    });
  });

  describe("paciente con atención en alguna sede", () => {
    test("alcanza al paciente de su propia sede", () => {
      expect(
        patientMatchesActorHorizontalScope(actor(), [linkAt(SITE_A)])
      ).toBe(true);
    });

    /** El caso que el alcance horizontal existe para impedir. */
    test("NO alcanza al paciente atendido solo en otra sede", () => {
      expect(
        patientMatchesActorHorizontalScope(actor(), [linkAt(SITE_B)])
      ).toBe(false);
    });

    test("basta una sede coincidente entre varias", () => {
      expect(
        patientMatchesActorHorizontalScope(actor(), [
          linkAt(SITE_B),
          linkAt(SITE_A),
        ])
      ).toBe(true);
    });

    test("el portal del paciente sigue sin alcanzarlo", () => {
      const portal = actor({
        clinicalRoleCodes: [CLINICAL_ROLES.PATIENT_PORTAL],
      });
      expect(patientMatchesActorHorizontalScope(portal, [linkAt(SITE_A)])).toBe(
        false
      );
    });
  });

  describe("alcance de organización", () => {
    test("alcanza cualquier sede de su organización", () => {
      expect(
        patientMatchesActorHorizontalScope(orgWide(), [linkAt(SITE_B)])
      ).toBe(true);
    });

    test("NO alcanza al paciente de otra organización", () => {
      expect(
        patientMatchesActorHorizontalScope(orgWide(), [
          linkAt(SITE_B, OTHER_ORG),
        ])
      ).toBe(false);
    });

    /**
     * Actor con alcance de organización pero sin organización resuelta: solo
     * puede ver pacientes que aún no tienen atención en ninguna parte.
     */
    test("sin organización resuelta, solo alcanza pacientes sin atención", () => {
      expect(patientMatchesActorHorizontalScope(orgWide(null), [])).toBe(true);
      expect(
        patientMatchesActorHorizontalScope(orgWide(null), [linkAt(SITE_A)])
      ).toBe(false);
    });
  });
});

describe("actorIsPatientPortalOnly", () => {
  test("una cuenta de portal ligada a una sede sigue siendo de portal", () => {
    /*
      Es el caso que causo la fuga: el usuario de portal esta ligado a una sede
      —la tabla de roles es la misma que la del personal— y cualquier alcance
      por sede lo trataba como si trabajara alli. Veia los diez pacientes de la
      sede y la atencion completa de cualquiera.
    */
    expect(
      actorIsPatientPortalOnly(
        actor({
          clinicalRoleCodes: [CLINICAL_ROLES.PATIENT_PORTAL],
          siteScope: { kind: "sites", siteIds: [SITE_A] },
        })
      )
    ).toBe(true);
  });

  test("quien además tiene un rol asistencial no es solo portal", () => {
    // Un profesional que también usa el portal como paciente conserva su
    // alcance clínico: la regla cierra la puerta al portal puro, no a quien
    // trabaja aquí.
    expect(
      actorIsPatientPortalOnly(
        actor({
          clinicalRoleCodes: [
            CLINICAL_ROLES.PATIENT_PORTAL,
            CLINICAL_ROLES.PHYSICIAN,
          ],
        })
      )
    ).toBe(false);
  });

  test("sin ningún rol clínico no se considera portal", () => {
    // Ausencia de roles no es lo mismo que el rol de portal, y confundirlos
    // haria que un actor sin configurar recibiera un mensaje que no le toca.
    expect(actorIsPatientPortalOnly(actor({ clinicalRoleCodes: [] }))).toBe(
      false
    );
  });

  test("y no alcanza a ningún paciente, tenga o no vínculos de sede", () => {
    const portal = actor({
      clinicalRoleCodes: [CLINICAL_ROLES.PATIENT_PORTAL],
    });
    expect(patientMatchesActorHorizontalScope(portal, [])).toBe(false);
    expect(patientMatchesActorHorizontalScope(portal, [linkAt(SITE_A)])).toBe(
      false
    );
  });
});
