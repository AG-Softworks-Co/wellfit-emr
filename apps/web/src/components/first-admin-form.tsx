import { Button } from "@ibt-his-platform/ui/components/button";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import z from "zod";

import { authClient } from "@/lib/auth-client";
import { client, queryClient } from "@/utils/orpc";

export default function FirstAdminForm() {
  const navigate = useNavigate({ from: "/" });

  const form = useForm({
    defaultValues: {
      email: "",
      name: "",
      password: "",
    },
    onSubmit: async ({ value }) => {
      try {
        const created = await client.bootstrap.createFirstAdmin({
          email: value.email,
          name: value.name,
          password: value.password,
        });

        await authClient.signIn.email(
          {
            email: created.user.email,
            password: value.password,
          },
          {
            onError: (error) => {
              toast.error(
                error.error.message ||
                  error.error.statusText ||
                  "El administrador fue creado, pero no se pudo iniciar sesión."
              );
            },
            onSuccess: () => {
              queryClient.invalidateQueries();
              toast.success("Administrador inicial creado");
              navigate({ to: "/" });
            },
          }
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "No se pudo crear el administrador inicial";
        toast.error(message);
      }
    },
    validators: {
      onSubmit: z.object({
        email: z.email("Correo electrónico inválido"),
        name: z.string().min(2, "El nombre debe tener al menos 2 caracteres"),
        password: z
          .string()
          .min(8, "La contraseña debe tener al menos 8 caracteres"),
      }),
    },
  });

  return (
    <div className="w-full max-w-sm">
      <div className="mb-4 flex size-10 items-center justify-center rounded-sm bg-teal-800 text-white shadow-md">
        <ShieldCheck size={20} strokeWidth={2.5} />
      </div>
      <h1 className="mb-2 text-left font-bold text-2xl tracking-tight">
        Crear primer administrador
      </h1>
      <p className="mb-6 text-left text-muted-foreground text-sm">
        Configura la cuenta inicial con permisos de administración de seguridad.
      </p>

      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          form.handleSubmit();
        }}
      >
        <form.Field name="name">
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor={field.name}>Nombre completo</Label>
              <Input
                id={field.name}
                name={field.name}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                placeholder="Administrador principal"
                value={field.state.value}
              />
              {field.state.meta.errors.map((error) => (
                <p className="text-destructive text-xs" key={error?.message}>
                  {error?.message}
                </p>
              ))}
            </div>
          )}
        </form.Field>

        <form.Field name="email">
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor={field.name}>Correo electrónico</Label>
              <Input
                id={field.name}
                name={field.name}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                placeholder="admin@institucion.com"
                type="email"
                value={field.state.value}
              />
              {field.state.meta.errors.map((error) => (
                <p className="text-destructive text-xs" key={error?.message}>
                  {error?.message}
                </p>
              ))}
            </div>
          )}
        </form.Field>

        <form.Field name="password">
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor={field.name}>Contraseña</Label>
              <Input
                id={field.name}
                name={field.name}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                placeholder="••••••••"
                type="password"
                value={field.state.value}
              />
              {field.state.meta.errors.map((error) => (
                <p className="text-destructive text-xs" key={error?.message}>
                  {error?.message}
                </p>
              ))}
            </div>
          )}
        </form.Field>

        <form.Subscribe
          selector={(state) => ({
            canSubmit: state.canSubmit,
            isSubmitting: state.isSubmitting,
          })}
        >
          {({ canSubmit, isSubmitting }) => (
            <Button
              className="w-full shadow-md"
              disabled={!canSubmit || isSubmitting}
              type="submit"
            >
              {isSubmitting
                ? "Creando administrador..."
                : "Crear administrador"}
            </Button>
          )}
        </form.Subscribe>
      </form>
    </div>
  );
}
