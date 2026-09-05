import { Button } from "@ibt-his-platform/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@ibt-his-platform/ui/components/dropdown-menu";
import { Eye, MoreVertical, Pencil, Trash2 } from "lucide-react";

/**
 * Acciones de una fila de atención.
 *
 * Van en un menú y no en tres iconos sueltos porque la fila entera ya navega al
 * detalle: tener «ver», «editar» y «eliminar» siempre visibles pone un botón de
 * borrado permanente a un píxel del gesto más frecuente de la pantalla.
 */
export function EncounterRowMenu({
  onDelete,
  onEdit,
  onView,
}: {
  onDelete: () => void;
  onEdit: () => void;
  onView: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label="Acciones de la atención"
            // La fila navega al hacer clic; el menú no debe abrir el detalle.
            onClick={(event) => event.stopPropagation()}
            size="icon-xs"
            variant="ghost"
          >
            <MoreVertical size={15} />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem
          onClick={(event) => {
            event.stopPropagation();
            onView();
          }}
        >
          <Eye size={14} />
          Ver detalle
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={(event) => {
            event.stopPropagation();
            onEdit();
          }}
        >
          <Pencil size={14} />
          Editar atención
        </DropdownMenuItem>
        <DropdownMenuItem
          className="text-destructive"
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
        >
          <Trash2 size={14} />
          Eliminar atención
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
